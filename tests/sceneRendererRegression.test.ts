/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'assert';
import * as THREE from 'three';
import { normalizeSceneSpec, toVec3Tuple, normalizeObjectSpec, normalizeCameraSpec } from '../src/engine/sceneNormalization.ts';
import { createObjectFromSpec } from '../src/engine/proceduralModels.ts';
import { ThreeSoftwareSceneRenderer } from '../src/server/threeSoftwareRasterizer.ts';
import { sceneStore } from '../src/server/sceneStore.ts';
import { assetStore } from '../src/server/assetStore.ts';
import { validateAndSanitizeSceneSpec } from '../src/sandbox/sandboxSecurity.ts';
import type { SceneSpec } from '../src/types/scene.ts';

console.log('--- Starting NCH Preview Engine Regression Test Suite ---');

async function runAllTests() {
  let passed = 0;
  let failed = 0;

  function runTest(name: string, fn: () => void | Promise<void>) {
    try {
      const res = fn();
      if (res && typeof (res as any).then === 'function') {
        return (res as Promise<void>)
          .then(() => {
            console.log(`  ✓ PASS: ${name}`);
            passed++;
          })
          .catch((err) => {
            console.error(`  ✗ FAIL: ${name}`, err);
            failed++;
          });
      } else {
        console.log(`  ✓ PASS: ${name}`);
        passed++;
        return Promise.resolve();
      }
    } catch (err) {
      console.error(`  ✗ FAIL: ${name}`, err);
      failed++;
      return Promise.resolve();
    }
  }

  // 1. Empty/minimal scene
  await runTest('1. Empty / minimal scene initializes safely with defaults', () => {
    const raw = {};
    const normalized = normalizeSceneSpec(raw);
    assert.ok(normalized.id.startsWith('scene-'));
    assert.strictEqual(normalized.title, 'Untitled 3D Scene');
    assert.deepStrictEqual(normalized.camera.position, [4, 3, 5]);
    assert.deepStrictEqual(normalized.camera.target, [0, 1, 0]);
    assert.ok(Array.isArray(normalized.objects));
    assert.ok(Array.isArray(normalized.lights));
    assert.ok(normalized.lights.length >= 2);

    const check = ThreeSoftwareSceneRenderer.verifyScene(normalized);
    assert.strictEqual(check.ok, true, `Renderer failed: ${check.error}`);
  });

  // 2. Ground + cube + sphere (Test B diagnostic scene reproduction)
  await runTest('2. Ground + cube + sphere (primitive scene with omitted rotation/scale) renders without spread syntax error', () => {
    const primitiveScene: Partial<SceneSpec> = {
      id: 'scene-renderer-diagnostic-clea-mxfsw6a7-g9ff',
      title: 'Renderer Diagnostic — Clean Primitive Scene',
      environment: 'studio',
      camera: {
        type: 'perspective',
        fov: 45,
        position: [4, 3, 5],
        target: [0, 1, 0],
      },
      objects: [
        {
          id: 'ground',
          name: 'Ground Plane',
          type: 'mesh',
          geometry: { shape: 'plane', args: [20, 20] },
          material: { color: '#1e293b', roughness: 0.8 },
          position: [0, 0, 0],
        } as any, // rotation & scale intentionally omitted
        {
          id: 'cube',
          name: 'Diagnostic Cube',
          type: 'mesh',
          geometry: { shape: 'box', args: [1, 1, 1] },
          material: { color: '#38bdf8', roughness: 0.3 },
          position: [0, 0.5, 0],
        } as any, // rotation & scale intentionally omitted
        {
          id: 'sphere',
          name: 'Diagnostic Sphere',
          type: 'mesh',
          geometry: { shape: 'sphere', args: [0.6, 32, 16] },
          material: { color: '#f43f5e', roughness: 0.2 },
          position: [2, 0.6, 0],
        } as any, // rotation & scale intentionally omitted
      ],
    };

    // Verify createObjectFromSpec does not throw "Spread syntax requires ...iterable not be null or undefined"
    for (const rawObj of primitiveScene.objects!) {
      const obj = createObjectFromSpec(rawObj);
      assert.ok(obj instanceof THREE.Object3D);
      assert.ok(Number.isFinite(obj.position.x));
      assert.ok(Number.isFinite(obj.rotation.x));
      assert.ok(Number.isFinite(obj.scale.x));
    }

    // Verify ThreeSoftwareSceneRenderer headless initialization
    const check = ThreeSoftwareSceneRenderer.verifyScene(primitiveScene);
    assert.strictEqual(check.ok, true, `Diagnostic primitive scene failed verification: ${check.error}`);
  });

  // 3. Scene with no character
  await runTest('3. Scene with no character initializes and renders cleanly', () => {
    const scene: Partial<SceneSpec> = {
      title: 'Environment Only Scene',
      characterAsset: undefined,
      objects: [
        {
          id: 'pillar',
          type: 'mesh',
          geometry: { shape: 'cylinder', args: [1, 1, 4, 16] },
          position: [0, 2, 0],
        } as any,
      ],
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.characterAsset, undefined);
    const check = ThreeSoftwareSceneRenderer.verifyScene(norm);
    assert.strictEqual(check.ok, true);
  });

  // 4. Scene with no environment asset
  await runTest('4. Scene with no environment asset initializes and renders cleanly', () => {
    const scene: Partial<SceneSpec> = {
      title: 'Studio Character Only',
      environmentAsset: undefined,
      objects: [
        {
          id: 'stage',
          type: 'mesh',
          geometry: { shape: 'box', args: [4, 0.2, 4] },
          position: [0, 0, 0],
        } as any,
      ],
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.environmentAsset, undefined);
    const check = ThreeSoftwareSceneRenderer.verifyScene(norm);
    assert.strictEqual(check.ok, true);
  });

  // 5. Scene with an imported character
  await runTest('5. Scene with an imported character references registers placement correctly', () => {
    const scene: Partial<SceneSpec> = {
      title: 'Arrival of Character',
      characterAsset: 'test-hero',
      characterPlacement: {
        position: [1.5, 0, 2.5],
        rotationY: Math.PI / 4,
        scale: 1.05,
        alignToFloor: true,
      },
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.characterAsset, 'test-hero');
    assert.deepStrictEqual(norm.characterPlacement?.position, [1.5, 0, 2.5]);
    assert.strictEqual(norm.characterPlacement?.scale, 1.05);
    assert.strictEqual(norm.characterPlacement?.alignToFloor, true);
  });

  // 6. Scene with an imported HTML environment (Test A reproduction)
  await runTest('6. Scene with an imported HTML environment (House & Tree) initializes camera and bounds', () => {
    const scene: Partial<SceneSpec> = {
      id: 'scene-house-tree-cinematic-arr-mxfstrzk-khy1',
      title: 'House & Tree — Cinematic Arrival',
      environmentAsset: 'house-environment',
      characterAsset: 'john-character',
      camera: {
        type: 'perspective',
        fov: 45,
        position: [8, 4, 10],
        target: [0, 1, 0],
      },
      objects: [],
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.id, 'scene-house-tree-cinematic-arr-mxfstrzk-khy1');
    assert.strictEqual(norm.environmentAsset, 'house-environment');
    assert.strictEqual(norm.characterAsset, 'john-character');
    assert.deepStrictEqual(norm.camera.position, [8, 4, 10]);
    assert.deepStrictEqual(norm.camera.target, [0, 1, 0]);

    const check = ThreeSoftwareSceneRenderer.verifyScene(norm);
    assert.strictEqual(check.ok, true, `House & Tree scene check failed: ${check.error}`);
  });

  // 7. Scene with camera shots
  await runTest('7. Scene with camera shots and omitted shot targets normalizes without spread exceptions', () => {
    const scene: any = {
      title: 'Cinematic Camera Tracks',
      camera: {
        position: [5, 3, 5],
        target: [0, 1, 0],
        shots: [
          { time: 0, name: 'Wide Establishing', position: [10, 5, 10] }, // target omitted
          { time: 3, name: 'Close Up', target: [0, 1.5, 0] }, // position omitted
          { time: 6, name: 'Object Format', position: { x: 2, y: 1, z: 3 }, target: { x: 0, y: 1, z: 0 } },
        ],
      },
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.camera.shots?.length, 3);
    assert.deepStrictEqual(norm.camera.shots![0].target, [0, 1, 0]); // defaulted from camera target
    assert.deepStrictEqual(norm.camera.shots![1].position, [5, 3, 5]); // defaulted from camera position
    assert.deepStrictEqual(norm.camera.shots![2].position, [2, 1, 3]); // parsed from {x, y, z}
    assert.deepStrictEqual(norm.camera.shots![2].target, [0, 1, 0]);

    // Headless renderer step camera transitions
    const renderer = new ThreeSoftwareSceneRenderer(norm, 320, 240, undefined, true);
    assert.doesNotThrow(() => {
      (renderer as any).stepScene(0, 0.033, 0);
      (renderer as any).stepScene(1.5, 0.033, 45);
      (renderer as any).stepScene(4.0, 0.033, 120);
    });
  });

  // 8. Scene with animation tracks
  await runTest('8. Scene with animation tracks normalizes keyframe values and vector coordinates', () => {
    const scene: any = {
      title: 'Animated Sphere',
      objects: [
        { id: 'ball', type: 'mesh', geometry: { shape: 'sphere' }, position: [0, 1, 0] },
      ],
      animations: [
        {
          targetId: 'ball',
          property: 'position',
          keyframes: [
            { time: 0, value: [0, 1, 0] },
            { time: 2, value: { x: 0, y: 4, z: 0 } }, // object shaped coordinate
            { time: 4, value: [0, 1, 0] },
          ],
        },
      ],
    };
    const norm = normalizeSceneSpec(scene);
    assert.strictEqual(norm.animations.length, 1);
    assert.deepStrictEqual(norm.animations[0].keyframes[1].value, [0, 4, 0]);
  });

  // 9. Missing optional arrays
  await runTest('9. Missing optional arrays (objects, lights, animations, camera.shots) safely default to arrays', () => {
    const scene: any = {
      title: 'Minimal Sparse Spec',
      camera: { position: [1, 2, 3] }, // no target, no shots
      objects: undefined,
      lights: undefined,
      animations: undefined,
      supportingCharacters: undefined,
      vehicleAssets: undefined,
    };
    const norm = normalizeSceneSpec(scene);
    assert.ok(Array.isArray(norm.objects));
    assert.ok(Array.isArray(norm.lights));
    assert.ok(Array.isArray(norm.animations));
    assert.ok(Array.isArray(norm.camera.shots));
    assert.deepStrictEqual(norm.camera.target, [0, 1, 0]);
    assert.deepStrictEqual(norm.camera.position, [1, 2, 3]);
  });

  // 10. Explicit null fields
  await runTest('10. Explicit null fields (position: null, rotation: null, scale: null) fall back to safe vectors without throwing', () => {
    const rawObj: any = {
      id: 'null-obj',
      type: 'mesh',
      geometry: { shape: 'box' },
      position: null,
      rotation: null,
      scale: null,
    };
    const normObj = normalizeObjectSpec(rawObj);
    assert.deepStrictEqual(normObj.position, [0, 0, 0]);
    assert.deepStrictEqual(normObj.rotation, [0, 0, 0]);
    assert.deepStrictEqual(normObj.scale, [1, 1, 1]);

    const created = createObjectFromSpec(normObj);
    assert.strictEqual(created.position.x, 0);
    assert.strictEqual(created.rotation.x, 0);
    assert.strictEqual(created.scale.x, 1);

    // Vector helper directly with null
    assert.deepStrictEqual(toVec3Tuple(null, [4, 3, 5]), [4, 3, 5]);
    assert.deepStrictEqual(toVec3Tuple(undefined, [1, 2, 3]), [1, 2, 3]);
    assert.deepStrictEqual(toVec3Tuple([null, undefined, NaN], [7, 8, 9]), [7, 8, 9]);
  });

  // 11. Invalid asset references
  await runTest('11. Invalid asset references are handled gracefully without crashing scene creation', async () => {
    const sceneSpec: Partial<SceneSpec> = {
      title: 'Scene with Unregistered Assets',
      characterAsset: 'non-existent-character-xyz',
      environmentAsset: 'non-existent-environment-abc',
      supportingCharacters: [
        { assetId: 'ghost-actor-1', label: 'Actor 1' },
      ],
    };
    const scene = sceneStore.createScene(sceneSpec);
    assert.ok(scene && scene.id);

    const resolved = await sceneStore.resolveSceneAssetsAsync(scene);
    assert.strictEqual(resolved.character, undefined);
    assert.strictEqual(resolved.environment, undefined);
    assert.ok(resolved.missing.length >= 2);
    assert.ok(resolved.missing.some((m) => m.includes('characterAsset')));

    // The scene can still be verified and previewed procedurally
    const check = ThreeSoftwareSceneRenderer.verifyScene(scene);
    assert.strictEqual(check.ok, true);
  });

  // 12. Old persisted scene descriptors
  await runTest('12. Old persisted scene descriptors missing rotation/scale are migrated on retrieval', () => {
    const legacyScene = {
      id: 'legacy-scene-2024',
      title: 'Legacy Scene Format',
      duration: 10,
      fps: 30,
      environment: 'dawn',
      camera: {
        type: 'perspective',
        fov: 45,
        position: [5, 5, 5],
        // target missing in legacy format
      },
      objects: [
        {
          id: 'old-cube',
          type: 'mesh',
          geometry: { shape: 'box' },
          position: [0, 1, 0],
          // rotation and scale missing
        },
      ],
    };

    (sceneStore as any).scenes.set('legacy-scene-2024', legacyScene);

    const retrieved = sceneStore.getScene('legacy-scene-2024');
    assert.ok(retrieved);
    assert.deepStrictEqual(retrieved.camera.target, [0, 1, 0]);
    assert.deepStrictEqual(retrieved.objects[0].rotation, [0, 0, 0]);
    assert.deepStrictEqual(retrieved.objects[0].scale, [1, 1, 1]);
    assert.ok(Array.isArray(retrieved.lights));
    assert.ok(Array.isArray(retrieved.animations));
  });

  // 13. Scene JSON export followed by re-import
  await runTest('13. Scene JSON export followed by re-import preserves all geometries and parameters', () => {
    const original: Partial<SceneSpec> = {
      title: 'Export Re-import Scene',
      duration: 12,
      fps: 60,
      environment: 'cyberpunk',
      objects: [
        {
          id: 'neon-box',
          name: 'Neon Box',
          type: 'mesh',
          geometry: { shape: 'box', args: [2, 3, 2] },
          material: { color: '#06b6d4', roughness: 0.2, metalness: 0.8 },
          position: [1, 1.5, -2],
          rotation: [0, 0.5, 0],
          scale: [1, 1, 1],
        },
      ],
    };

    const created = sceneStore.createScene(original);
    const exportedJson = JSON.stringify(created, null, 2);

    const reimportedRaw = JSON.parse(exportedJson);
    const validated = validateAndSanitizeSceneSpec(reimportedRaw);
    assert.strictEqual(validated.isValid, true);
    assert.ok(validated.sanitizedSpec);

    assert.strictEqual(validated.sanitizedSpec.title, created.title);
    assert.strictEqual(validated.sanitizedSpec.duration, created.duration);
    assert.deepStrictEqual(validated.sanitizedSpec.objects[0].position, [1, 1.5, -2]);
    assert.deepStrictEqual(validated.sanitizedSpec.objects[0].rotation, [0, 0.5, 0]);
    assert.strictEqual(validated.sanitizedSpec.objects[0].material?.color, '#06b6d4');
  });

  // 14. Preview iframe initialization and error handling
  await runTest('14. Preview iframe HTML template includes SEP-1865 handshake and error handling', () => {
    // 1. Create a test scene so getPreviewResource resolves
    const testScene = sceneStore.createScene({
      id: 'test-preview-scene-uniq',
      title: 'Iframe Preview Scene',
    });
    assert.strictEqual(testScene.id, 'test-preview-scene-uniq');

    const previewResource = sceneStore.getPreviewResource('test-preview-scene-uniq', 'http://127.0.0.1:3000');
    assert.ok(previewResource);
    assert.strictEqual(previewResource.uri, 'threejs://scene/test-preview-scene-uniq');
    assert.ok(previewResource.metadata.interactiveUrl.includes('/preview/test-preview-scene-uniq?mcp=true'));

    // 2. Verify universal MCP UI template contains handshake and error handling
    const uiTemplate = sceneStore.getUiTemplateHtml('http://127.0.0.1:3000');
    assert.ok(uiTemplate.includes('ui/initialize'), 'Must perform ui/initialize handshake');
    assert.ok(uiTemplate.includes('ui/notifications/initialized'), 'Must send ui/notifications/initialized');
    assert.ok(uiTemplate.includes('ui/notifications/tool-result'), 'Must listen for tool-result notification');
    assert.ok(uiTemplate.includes('loadPreview'), 'Must have preview loader');
    assert.ok(uiTemplate.includes('fallback-link'), 'Must have fallback link for standalone or missing payloads');
  });

  console.log(`\nRegression Suite Complete: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runAllTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
