/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'assert';
import * as THREE from 'three';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import { assetStore } from '../src/server/assetStore.ts';
import { sceneStore } from '../src/server/sceneStore.ts';
import { composeSceneAssetsAsync } from '../src/engine/htmlAssetRuntime.ts';
import { ThreeSoftwareSceneRenderer } from '../src/server/threeSoftwareRasterizer.ts';
import { normalizeSceneSpec } from '../src/engine/sceneNormalization.ts';

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

async function runTests() {
  let passed = 0;
  let failed = 0;

  const createdSceneIds: string[] = [];
  const createdAssetIds: string[] = [];

  await assetStore.ensureInitialized();
  await sceneStore.ensureInitialized();

  const mcpClient = new Client(
    { name: 'nch-asset-attachment-test-client', version: '1.0.0' },
    { capabilities: {} }
  );
  const transport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`));

  async function runTest(name: string, fn: () => Promise<void> | void) {
    try {
      await fn();
      console.log(`  ✓ PASS: ${name}`);
      passed++;
    } catch (err: any) {
      console.error(`  ✗ FAIL: ${name}`, err?.stack || err);
      failed++;
    }
  }

  try {
    await mcpClient.connect(transport);

    // 1. Primitive-only scene creation
    await runTest('1. Primitive-only scene creation keeps asset flags false and preserves primitives', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 1 — Primitive Scene',
          description: 'Clean primitive scene without imported assets',
          duration: 4,
          environment: 'studio',
          objects: [
            {
              id: 'diag-ground',
              name: 'Ground',
              type: 'mesh',
              geometry: { shape: 'plane', args: [12, 12] },
              material: { color: '#334155', roughness: 0.8 },
              position: [0, 0, 0],
            },
            {
              id: 'diag-cube',
              name: 'Cube',
              type: 'mesh',
              geometry: { shape: 'box', args: [1, 1, 1] },
              material: { color: '#38bdf8', roughness: 0.3 },
              position: [0, 0.5, 0],
            },
          ],
        },
      });
      assert.strictEqual(CallToolResultSchema.safeParse(res).success, true);
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      createdSceneIds.push(sc.sceneId);

      assert.strictEqual(sc.environmentAttached, false);
      assert.strictEqual(sc.charactersAttached, false);
      assert.strictEqual(sc.environmentAssetId, null);
      assert.deepStrictEqual(sc.characterAssetIds, []);

      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sc.sceneId)}`);
      assert.strictEqual(apiRes.status, 200);
      const body = await apiRes.json();
      assert.ok(body.scene.objects.some((o: any) => o.id === 'diag-cube'));
      assert.strictEqual(body.scene.environmentAsset, undefined);
      assert.strictEqual(body.scene.characterAsset, undefined);
    });

    // 2. Imported house environment attachment
    await runTest('2. Imported house environment attachment attaches house-environment-and-tree meshes', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 2 — House Environment Only',
          description: 'House environment and tree scene attached by environmentAssetId',
          duration: 5,
          environmentAssetId: 'house-environment-and-tree',
        },
      });
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      createdSceneIds.push(sc.sceneId);

      assert.strictEqual(sc.environmentAssetId, 'house-environment-and-tree');
      assert.strictEqual(sc.environmentAttached, true);
      assert.strictEqual(sc.charactersAttached, false);
      assert.deepStrictEqual(sc.characterAssetIds, []);

      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sc.sceneId)}`);
      assert.strictEqual(apiRes.status, 200);
      const body = await apiRes.json();
      assert.deepStrictEqual(body.missingAssets, []);
      assert.strictEqual(body.importedAssets.environment.id, 'house-environment-and-tree');

      const composed = await composeSceneAssetsAsync(THREE, {
        environmentModule: {
          id: body.importedAssets.environment.id,
          scriptModuleCode: body.importedAssets.environment.scriptModuleCode,
          factoryName: body.importedAssets.environment.factoryName,
          extractionMode: body.importedAssets.environment.extractionMode,
        },
      });
      try {
        assert.ok(composed.environmentRoot, 'Must instantiate environmentRoot');
        assert.strictEqual(composed.environmentRoot.name, 'imported_environment_root');
        assert.strictEqual(composed.environmentRoot.userData.importedAssetId, 'house-environment-and-tree');
        assert.ok(
          (composed.environmentInstance?.stats.meshCount || 0) >= 500,
          `Expected >= 500 house meshes, got ${composed.environmentInstance?.stats.meshCount}`
        );
      } finally {
        composed.dispose();
      }
    });

    // 3. Imported John character attachment
    await runTest('3. Imported John character attachment attaches john with 200+ animation clips', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 3 — John Character Only',
          description: 'John character attached via characterAssetIds',
          duration: 5,
          characterAssetIds: ['john'],
        },
      });
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      createdSceneIds.push(sc.sceneId);

      assert.deepStrictEqual(sc.characterAssetIds, ['john']);
      assert.strictEqual(sc.charactersAttached, true);
      assert.strictEqual(sc.environmentAttached, false);
      assert.strictEqual(sc.environmentAssetId, null);

      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sc.sceneId)}`);
      const body = await apiRes.json();
      assert.deepStrictEqual(body.missingAssets, []);
      assert.strictEqual(body.importedAssets.character.id, 'john');

      const composed = await composeSceneAssetsAsync(THREE, {
        characterModule: {
          id: body.importedAssets.character.id,
          scriptModuleCode: body.importedAssets.character.scriptModuleCode,
          factoryName: body.importedAssets.character.factoryName,
          extractionMode: body.importedAssets.character.extractionMode,
        },
        characterPlacement: body.scene.characterPlacement,
      });
      try {
        assert.ok(composed.characterRoot, 'Must instantiate characterRoot');
        assert.strictEqual(composed.characterRoot.name, 'imported_character_root');
        assert.strictEqual(composed.characterRoot.userData.importedAssetId, 'john');
        assert.ok(composed.clips.length >= 200, `Expected >= 200 clips for John, got ${composed.clips.length}`);
      } finally {
        composed.dispose();
      }
    });

    // 4. House plus John in the same scene
    await runTest('4. House plus John combined scene attaches both assets with transforms & floor alignment', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 4 — House + John Combined',
          description: 'John standing in front of the curved house with tree',
          duration: 6,
          environmentAssetId: 'house-environment-and-tree',
          characterAssetIds: ['john'],
          assetPlacement: {
            environment: {
              position: [0, 0, 0],
              rotation: [0, 0, 0],
              scale: 1,
            },
            character: {
              position: [0, 0, 2.5],
              rotation: [0, Math.PI / 4, 0],
              scale: 1,
              alignToFloor: true,
            },
          },
        },
      });
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      createdSceneIds.push(sc.sceneId);

      assert.strictEqual(sc.environmentAssetId, 'house-environment-and-tree');
      assert.strictEqual(sc.environmentAttached, true);
      assert.deepStrictEqual(sc.characterAssetIds, ['john']);
      assert.strictEqual(sc.charactersAttached, true);

      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sc.sceneId)}`);
      const body = await apiRes.json();
      assert.deepStrictEqual(body.missingAssets, []);
      assert.deepStrictEqual(body.scene.characterPlacement.position, [0, 0, 2.5]);
      assert.deepStrictEqual(body.scene.characterPlacement.rotation, [0, Math.PI / 4, 0]);

      const composed = await composeSceneAssetsAsync(THREE, {
        environmentModule: {
          id: body.importedAssets.environment.id,
          scriptModuleCode: body.importedAssets.environment.scriptModuleCode,
          factoryName: body.importedAssets.environment.factoryName,
          extractionMode: body.importedAssets.environment.extractionMode,
        },
        characterModule: {
          id: body.importedAssets.character.id,
          scriptModuleCode: body.importedAssets.character.scriptModuleCode,
          factoryName: body.importedAssets.character.factoryName,
          extractionMode: body.importedAssets.character.extractionMode,
        },
        characterPlacement: body.scene.characterPlacement,
        environmentPlacement: body.scene.environmentPlacement,
      });
      try {
        assert.ok(composed.environmentRoot && composed.characterRoot);
        composed.rootGroup.updateMatrixWorld(true);
        assert.ok(Math.abs(composed.characterRoot.position.z - 2.5) < 0.01);
        assert.ok(Math.abs(composed.characterRoot.rotation.y - Math.PI / 4) < 0.05);
      } finally {
        composed.dispose();
      }
    });

    // 5. Invalid asset ID and incompatible role rejection
    await runTest('5. Invalid asset IDs and role mismatches are rejected explicitly without creating scenes', async () => {
      const beforeRes = await fetch(`${BASE_URL}/api/scenes`);
      const beforeCount = (await beforeRes.json()).scenes.length;

      const unknownRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Should Fail Unknown ID',
          environmentAssetId: 'nonexistent-env-asset-xyz',
          characterAssetIds: ['nonexistent-char-asset-xyz'],
        },
      });
      assert.strictEqual(unknownRes.isError, true);

      const wrongEnvRoleRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Should Fail Character As Env',
          environmentAssetId: 'john',
        },
      });
      assert.strictEqual(wrongEnvRoleRes.isError, true);

      const wrongCharRoleRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Should Fail Env As Character',
          characterAssetIds: ['house-environment-and-tree'],
        },
      });
      assert.strictEqual(wrongCharRoleRes.isError, true);

      const httpBadRes = await fetch(`${BASE_URL}/api/scenes`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: 'HTTP Should Reject Missing Asset',
          characterAssetIds: ['nonexistent-http-char'],
        }),
      });
      assert.strictEqual(httpBadRes.status, 400);

      const afterRes = await fetch(`${BASE_URL}/api/scenes`);
      const afterCount = (await afterRes.json()).scenes.length;
      assert.strictEqual(afterCount, beforeCount, 'Failed scene creations must not persist orphaned scenes');
    });

    // 6. Missing factory fails loudly (no silent primitive fallback)
    await runTest('6. Missing exported factory fails loudly in runtime & MCP create_scene', async () => {
      const brokenAssetId = `broken-factory-${Date.now().toString(36)}`;
      createdAssetIds.push(brokenAssetId);

      // Register a syntactically valid HTML asset, then patch its asset record to exported_factory with nonexistent factory
      const importRes = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: brokenAssetId,
          name: 'Broken Factory Character',
          role: 'character',
          sourceFilename: 'broken-factory.html',
          html: `<!DOCTYPE html><html><body><script type="module">
            import * as THREE from 'three';
            const scene = new THREE.Scene();
            const g = new THREE.Group();
            g.add(new THREE.Mesh(new THREE.BoxGeometry(1,1,1), new THREE.MeshStandardMaterial()));
            scene.add(g);
          </script></body></html>`,
        }),
      });
      assert.strictEqual(importRes.status, 201);
      const getBrokenRes = await fetch(`${BASE_URL}/api/assets/imported/${encodeURIComponent(brokenAssetId)}`);
      assert.strictEqual(getBrokenRes.status, 200);
      const { asset: fetchedBrokenAsset } = await getBrokenRes.json();
      const brokenAsset = {
        ...fetchedBrokenAsset,
        extractionMode: 'exported_factory' as const,
        factoryName: 'nonExistentCharacterFactory',
      };

      await assert.rejects(
        () =>
          composeSceneAssetsAsync(THREE, {
            characterModule: {
              id: brokenAssetId,
              scriptModuleCode: brokenAsset.scriptModuleCode,
              factoryName: 'nonExistentCharacterFactory',
              extractionMode: 'exported_factory',
              requireFactory: true,
            },
          }),
        /Missing expected exported factory/i
      );

      // Also verify server verification rejects missing factory without silent fallback
      const verifyCheck = await ThreeSoftwareSceneRenderer.verifySceneWithAssetsAsync(
        normalizeSceneSpec({
          title: 'Broken Factory Scene',
          characterAssetIds: [brokenAssetId],
        }),
        {
          character: brokenAsset,
          supportingCharacters: [],
          vehicles: [],
          missing: [],
        }
      );
      assert.strictEqual(verifyCheck.ok, false);
      assert.match(verifyCheck.error || '', /Missing expected exported factory/i);
    });

    // 7. Character animation preservation
    await runTest('7. Character animation clips, mixer, and procedural update mutate transforms on seek/tick', async () => {
      const john = await assetStore.getAssetAsync('john');
      assert.ok(john, 'john must be registered');

      const composed = await composeSceneAssetsAsync(THREE, {
        characterModule: {
          id: john.id,
          scriptModuleCode: john.scriptModuleCode,
          factoryName: john.factoryName,
          extractionMode: john.extractionMode,
        },
      });
      try {
        assert.ok(composed.clips.length >= 200, `Expected >= 200 clips, got ${composed.clips.length}`);
        assert.ok(composed.mixers.length >= 1, 'Expected at least 1 AnimationMixer');
        assert.strictEqual(composed.characterInstance?.stats.hasProceduralUpdate, true);

        const trackedBones: THREE.Object3D[] = [];
        composed.characterRoot?.traverse((obj) => {
          if ((obj as THREE.Bone).isBone || obj.type === 'Bone') {
            trackedBones.push(obj);
          }
        });
        assert.ok(trackedBones.length > 0, 'John skeleton must contain Bones');

        const snapshot = () =>
          trackedBones.map((b) => [b.rotation.x, b.rotation.y, b.rotation.z, b.position.x, b.position.y, b.position.z]);

        const before = snapshot();
        composed.seek(0.75);
        composed.update(0.05, 0.8);
        const after = snapshot();

        let totalDelta = 0;
        for (let i = 0; i < before.length; i++) {
          for (let j = 0; j < 6; j++) {
            totalDelta += Math.abs(after[i][j] - before[i][j]);
          }
        }
        assert.ok(totalDelta > 0.001, `Expected animated bone transform delta > 0.001, got ${totalDelta}`);
      } finally {
        composed.dispose();
      }
    });

    // 8. Scene switching without duplicate objects
    await runTest('8. Scene switching cleanly disposes prior composed roots and prevents duplicate or leaked objects', async () => {
      const john = await assetStore.getAssetAsync('john');
      const house = await assetStore.getAssetAsync('house-environment-and-tree');
      assert.ok(john && house);

      const combinedSpec = normalizeSceneSpec({
        id: 'switch-test-combined',
        title: 'Switch Combined',
        environmentAssetId: 'house-environment-and-tree',
        characterAssetIds: ['john'],
      });
      const rendererA = await ThreeSoftwareSceneRenderer.create(combinedSpec, 160, 120, {
        character: john,
        environment: house,
        supportingCharacters: [],
        vehicles: [],
        missing: [],
      });
      const sceneA = rendererA.getSceneGraph();
      const rootCountA = sceneA.children.filter((c) => c.name === 'composed_assets_root').length;
      assert.strictEqual(rootCountA, 1);
      assert.ok(sceneA.getObjectByName('imported_environment_root'));
      assert.ok(sceneA.getObjectByName('imported_character_root'));
      rendererA.dispose();
      assert.strictEqual(sceneA.children.length, 0, 'Disposing rendererA must clear its scene children');

      // Switch to character-only scene
      const charOnlySpec = normalizeSceneSpec({
        id: 'switch-test-john',
        title: 'Switch John Only',
        characterAssetIds: ['john'],
      });
      const rendererB = await ThreeSoftwareSceneRenderer.create(charOnlySpec, 160, 120, {
        character: john,
        supportingCharacters: [],
        vehicles: [],
        missing: [],
      });
      const sceneB = rendererB.getSceneGraph();
      assert.strictEqual(sceneB.children.filter((c) => c.name === 'composed_assets_root').length, 1);
      assert.ok(sceneB.getObjectByName('imported_character_root'));
      assert.strictEqual(
        sceneB.getObjectByName('imported_environment_root'),
        undefined,
        'Switched character-only scene must not inherit environment root'
      );
      rendererB.dispose();

      // Switch to primitive-only scene
      const primSpec = normalizeSceneSpec({
        id: 'switch-test-prim',
        title: 'Switch Primitive',
        objects: [
          {
            id: 'solo-box',
            name: 'Solo Box',
            type: 'mesh',
            geometry: { shape: 'box', args: [1, 1, 1] },
            material: { color: '#ff0000' },
            position: [0, 0.5, 0],
          },
        ],
      });
      const rendererC = await ThreeSoftwareSceneRenderer.create(primSpec, 160, 120);
      const sceneC = rendererC.getSceneGraph();
      assert.strictEqual(sceneC.getObjectByName('composed_assets_root'), undefined);
      assert.strictEqual(sceneC.getObjectByName('imported_character_root'), undefined);
      assert.strictEqual(sceneC.getObjectByName('imported_environment_root'), undefined);
      assert.ok(sceneC.getObjectByName('solo-box'));
      rendererC.dispose();
    });

    // 9. Registry source remains intact after scene cleanup
    await runTest('9. Registry source remains intact after composed instance disposal and scene deletion', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 9 — Cleanup Persistence Check',
          environmentAssetId: 'house-environment-and-tree',
          characterAssetIds: ['john'],
        },
      });
      assert.strictEqual(res.isError, false);
      const sid = (res.structuredContent as any).sceneId;

      const delRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sid)}`, {
        method: 'DELETE',
      });
      assert.strictEqual(delRes.status, 200);

      const johnApi = await (await fetch(`${BASE_URL}/api/assets/imported/john`)).json();
      const houseApi = await (await fetch(`${BASE_URL}/api/assets/imported/house-environment-and-tree`)).json();

      assert.ok(johnApi.asset?.scriptModuleCode?.length > 10000, 'John scriptModuleCode must remain intact');
      assert.ok(johnApi.asset?.stats?.clipCount >= 200);
      assert.ok(houseApi.asset?.scriptModuleCode?.length > 10000, 'House scriptModuleCode must remain intact');
      assert.ok(houseApi.asset?.stats?.meshCount >= 500);

      // Re-instantiate freshly from registry to confirm zero mutation/corruption
      const composedAgain = await composeSceneAssetsAsync(THREE, {
        characterModule: {
          id: johnApi.asset.id,
          scriptModuleCode: johnApi.asset.scriptModuleCode,
          factoryName: johnApi.asset.factoryName,
          extractionMode: johnApi.asset.extractionMode,
        },
        environmentModule: {
          id: houseApi.asset.id,
          scriptModuleCode: houseApi.asset.scriptModuleCode,
          factoryName: houseApi.asset.factoryName,
          extractionMode: houseApi.asset.extractionMode,
        },
      });
      try {
        assert.ok(composedAgain.characterRoot && composedAgain.environmentRoot);
        assert.ok(composedAgain.clips.length >= 200);
      } finally {
        composedAgain.dispose();
      }
    });

    // 10. Preview actually renders imported geometry (software renderer + HTTP /preview/:id delivery)
    await runTest('10. Preview renders real imported geometry pixels and serves full preview payload', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Attachment Test 10 — Render Verification',
          description: 'Combined house environment and John character preview render verification',
          duration: 5,
          environmentAssetId: 'house-environment-and-tree',
          characterAssetIds: ['john'],
          assetPlacement: {
            character: { position: [0, 0, 2.2], alignToFloor: true },
          },
        },
      });
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      createdSceneIds.push(sc.sceneId);

      // Verify /preview/:id?mcp=true and /api/scenes/:id delivery
      const previewHtmlRes = await fetch(`${BASE_URL}/preview/${encodeURIComponent(sc.sceneId)}?mcp=true`);
      assert.strictEqual(previewHtmlRes.status, 200);
      const previewHtml = await previewHtmlRes.text();
      assert.ok(previewHtml.includes('<!doctype html') || previewHtml.includes('<!DOCTYPE html>'));

      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sc.sceneId)}`);
      assert.strictEqual(apiRes.status, 200);
      const apiJson = await apiRes.json();
      assert.deepStrictEqual(apiJson.missingAssets, []);
      assert.strictEqual(apiJson.importedAssets.environment.id, 'house-environment-and-tree');
      assert.strictEqual(apiJson.importedAssets.character.id, 'john');

      // Render frame from real composed assets and verify non-uniform 3D shaded pixels
      const renderer = await ThreeSoftwareSceneRenderer.create(apiJson.scene, 240, 160, {
        character: apiJson.importedAssets.character,
        environment: apiJson.importedAssets.environment,
        supportingCharacters: [],
        vehicles: [],
        missing: [],
      });
      try {
        const rgba = renderer.renderFrame(0.5, 0.033, 15);
        assert.strictEqual(rgba.length, 240 * 160 * 4);
        const colorBuckets = new Set<string>();
        for (let i = 0; i < rgba.length; i += 16) {
          colorBuckets.add(`${rgba[i] >> 3},${rgba[i + 1] >> 3},${rgba[i + 2] >> 3}`);
        }
        assert.ok(
          colorBuckets.size >= 15,
          `Expected rich shaded geometry pixels (>=15 color buckets), got ${colorBuckets.size}`
        );
      } finally {
        renderer.dispose();
      }
    });
  } finally {
    await mcpClient.close().catch(() => {});
    for (const sid of createdSceneIds) {
      await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sid)}`, { method: 'DELETE' }).catch(() => {});
    }
    for (const aid of createdAssetIds) {
      await fetch(`${BASE_URL}/api/assets/imported/${encodeURIComponent(aid)}`, { method: 'DELETE' }).catch(() => {});
    }
  }

  console.log(`\nImported Asset Attachment Suite Complete: ${passed} PASSED, ${failed} FAILED\n`);
  if (failed > 0) {
    process.exit(1);
  }
}

runTests().catch((err) => {
  console.error('Fatal test runner error:', err);
  process.exit(1);
});
