/**
 * End-to-End Acceptance Tests for Lightweight ChatGPT Three.js Preview MCP
 * Verifies:
 * 1. Tool surface strictly exposes the 7 preview/save/download tools (no AI scene generation)
 * 2. Real Three.js code + supporting binary .glb asset submission via preview_threejs_scene
 * 3. Hermetic /vendor/three/ ESM serving and sandboxed iframe HTML construction
 * 4. Iterative preview revisions (update_threejs_preview) without auto-saving snapshots
 * 5. Sequential numbered immutable Save Scene snapshots (Scene 1, Scene 2, ...)
 * 6. Reopening saved scenes cleanly without mutating saved snapshots
 * 7. Genuine exports: Standalone HTML (inline assets), Three.js Source, ZIP package (with README), and Video (FFmpeg MP4 transcode)
 * 8. Security & error rejection cases (empty code, /mnt/data paths, bad extensions, missing sessions, traversal)
 */

import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { promisify } from 'node:util';
import JSZip from 'jszip';

const execFileAsync = promisify(execFile);
const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

/** Builds a minimal valid glTF 2.0 binary (.glb) buffer representing a 1-triangle mesh. */
function buildMinimalValidGlb(): Buffer {
  const positions = new Float32Array([0, 0, 0, 1, 0, 0, 0, 1, 0]);
  const binRaw = Buffer.from(positions.buffer);
  const binPadLen = (4 - (binRaw.length % 4)) % 4;
  const binChunkData = Buffer.concat([binRaw, Buffer.alloc(binPadLen, 0x00)]);

  const gltf = {
    asset: { version: '2.0', generator: 'acceptance-test' },
    scene: 0,
    scenes: [{ nodes: [0] }],
    nodes: [{ mesh: 0, name: 'TestTriangle' }],
    meshes: [{ primitives: [{ attributes: { POSITION: 0 } }] }],
    buffers: [{ byteLength: binRaw.length }],
    bufferViews: [{ buffer: 0, byteOffset: 0, byteLength: binRaw.length, target: 34962 }],
    accessors: [
      {
        bufferView: 0,
        componentType: 5126,
        count: 3,
        type: 'VEC3',
        min: [0, 0, 0],
        max: [1, 1, 0],
      },
    ],
  };

  const jsonRaw = Buffer.from(JSON.stringify(gltf), 'utf8');
  const jsonPadLen = (4 - (jsonRaw.length % 4)) % 4;
  const jsonChunkData = Buffer.concat([jsonRaw, Buffer.alloc(jsonPadLen, 0x20)]);

  const totalLength = 12 + 8 + jsonChunkData.length + 8 + binChunkData.length;
  const header = Buffer.alloc(12);
  header.writeUInt32LE(0x46546c67, 0); // 'glTF'
  header.writeUInt32LE(2, 4); // version 2
  header.writeUInt32LE(totalLength, 8);

  const jsonHeader = Buffer.alloc(8);
  jsonHeader.writeUInt32LE(jsonChunkData.length, 0);
  jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

  const binHeader = Buffer.alloc(8);
  binHeader.writeUInt32LE(binChunkData.length, 0);
  binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

  return Buffer.concat([header, jsonHeader, jsonChunkData, binHeader, binChunkData]);
}

async function rpc(method: string, params: Record<string, unknown> = {}, id = 1) {
  const res = await fetch(`${BASE_URL}/mcp`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ jsonrpc: '2.0', id, method, params }),
  });
  assert.equal(res.status, 200, `MCP HTTP status for ${method} should be 200`);
  const payload = await res.json();
  if (payload.error) {
    throw new Error(`MCP JSON-RPC error on ${method}: ${JSON.stringify(payload.error)}`);
  }
  return payload.result;
}

async function runAcceptanceTests() {
  const createdSavedSceneIds: string[] = [];
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'threejs-mcp-test-'));

  try {
    console.log('1. Checking /health, discovery manifest, and exact 7-tool MCP contract...');
    const healthRes = await fetch(`${BASE_URL}/health`);
    assert.equal(healthRes.status, 200);
    const health = await healthRes.json();
    assert.equal(health.status, 'ok');

    const toolsList = await rpc('tools/list');
    const toolNames: string[] = toolsList.tools.map((t: any) => t.name);
    const expectedTools = [
      'preview_threejs_scene',
      'preview_threejs_scene_from_url',
      'update_threejs_preview',
      'save_threejs_scene',
      'list_saved_scenes',
      'open_saved_scene',
      'download_threejs_scene',
      'export_scene_video',
    ];
    assert.deepEqual(
      [...toolNames].sort(),
      [...expectedTools].sort(),
      `Unexpected MCP tools: ${toolNames.join(', ')}`
    );

    // Ensure vendor Three.js ESM files are served reliably
    const vendorThreeRes = await fetch(`${BASE_URL}/vendor/three/three.module.js`);
    assert.equal(vendorThreeRes.status, 200, 'three.module.js must be served from /vendor/three/');
    const vendorGltfRes = await fetch(`${BASE_URL}/vendor/three/addons/loaders/GLTFLoader.js`);
    assert.equal(vendorGltfRes.status, 200, 'GLTFLoader.js must be served from /vendor/three/addons/');

    console.log('2. Testing URL-based import for large standalone HTML without inline MCP payload...'); 
    const urlImportRes = await rpc('tools/call', {
      name: 'preview_threejs_scene_from_url',
      arguments: {
        title: 'Large HTML URL Import Acceptance',
        sourceUrl: 'https://raw.githubusercontent.com/Nerochaze101/My-assets-/main/public/assets/aistudio/John_fa53b27b.html',
        aspectRatio: '9:16',
      },
    });
    assert.equal(urlImportRes.isError, false);
    const urlImport = urlImportRes.structuredContent;
    assert.ok(urlImport.previewId);
    assert.ok(urlImport.sourceBytes > 9 * 1024 * 1024, 'Large HTML must be fetched and retained above 9 MiB');
    const urlImportSandbox = await fetch(`${BASE_URL}/api/previews/${encodeURIComponent(urlImport.previewId)}/sandbox`);
    assert.equal(urlImportSandbox.status, 200, 'Fetched large HTML must be previewable');
    const urlImportSandboxText = await urlImportSandbox.text();
    assert.ok(urlImportSandboxText.includes('META_GZ'), 'Imported HTML content must remain in preview sandbox');
    assert.equal(urlImport.isPermanentSavedScene, false, 'URL import remains a temporary preview');

    console.log('2. Testing preview_threejs_scene with ChatGPT-authored Three.js code + binary hero.glb...');
    const heroGlbBuffer = buildMinimalValidGlb();
    const initialSavedCount = (await rpc('tools/call', { name: 'list_saved_scenes', arguments: {} }))
      .structuredContent.count as number;

    const rev1Code = `import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';

const scene = new THREE.Scene();
scene.background = new THREE.Color('#101622');
const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(0, 1.5, 4);
const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
document.body.appendChild(renderer.domElement);

const loader = new GLTFLoader();
loader.load('hero.glb', (gltf) => {
  scene.add(gltf.scene);
});
function animate() {
  requestAnimationFrame(animate);
  renderer.render(scene, camera);
}
animate();`;

    const preview1Res = await rpc('tools/call', {
      name: 'preview_threejs_scene',
      arguments: {
        title: 'Hero Arrival',
        code: rev1Code,
        aspectRatio: '16:9',
        assets: [
          {
            filename: 'hero.glb',
            mimeType: 'model/gltf-binary',
            dataBase64: heroGlbBuffer.toString('base64'),
          },
          {
            filename: 'helper.js',
            mimeType: 'application/javascript',
            content: 'export const HERO_SCALE = 1.0;',
          },
        ],
        metadata: { duration: 6, fps: 30 },
      },
    });

    assert.equal(preview1Res.isError, false);
    const p1 = preview1Res.structuredContent;
    assert.ok(p1.previewId, 'preview_threejs_scene must return previewId');
    assert.equal(p1.revision, 1);
    assert.equal(p1.isPermanentSavedScene, false);
    assert.equal(p1.assetsCount, 2);

    // Temporary preview must NOT create a saved scene
    const afterPreviewSavedCount = (await rpc('tools/call', { name: 'list_saved_scenes', arguments: {} }))
      .structuredContent.count as number;
    assert.equal(afterPreviewSavedCount, initialSavedCount, 'Temporary preview must not auto-save');

    // Verify binary hero.glb is accessible and byte-identical
    const glbAssetRes = await fetch(
      `${BASE_URL}/api/previews/${encodeURIComponent(p1.previewId)}/assets/hero.glb`
    );
    assert.equal(glbAssetRes.status, 200);
    assert.equal(glbAssetRes.headers.get('content-type'), 'model/gltf-binary');
    const fetchedGlbBuf = Buffer.from(await glbAssetRes.arrayBuffer());
    assert.ok(fetchedGlbBuf.equals(heroGlbBuffer), 'Served GLB bytes must match uploaded GLB bytes');

    // Verify sandbox HTML construction
    const sandboxRes = await fetch(
      `${BASE_URL}/api/previews/${encodeURIComponent(p1.previewId)}/sandbox`
    );
    assert.equal(sandboxRes.status, 200);
    const sandboxHtml = await sandboxRes.text();
    assert.ok(sandboxHtml.includes('Content-Security-Policy'), 'Sandbox HTML must include strict CSP');
    assert.ok(sandboxHtml.includes('/vendor/three/three.module.js'), 'Sandbox HTML must map local Three.js ESM');
    assert.ok(sandboxHtml.includes('new GLTFLoader()'), 'Sandbox HTML must execute exact submitted code');
    assert.ok(sandboxHtml.includes('hero.glb'), 'Sandbox HTML must map hero.glb asset URL');

    console.log('3. Testing update_threejs_preview (iterative refinement before saving)...');
    const rev2Code = rev1Code.replace('#101622', '#1c2541');
    const updateRes = await rpc('tools/call', {
      name: 'update_threejs_preview',
      arguments: {
        previewId: p1.previewId,
        code: rev2Code,
        aspectRatio: '9:16',
      },
    });
    assert.equal(updateRes.isError, false);
    assert.equal(updateRes.structuredContent.revision, 2);
    assert.equal(updateRes.structuredContent.aspectRatio, '9:16');

    const sandboxRev2 = await (
      await fetch(`${BASE_URL}/api/previews/${encodeURIComponent(p1.previewId)}/sandbox?rev=2`)
    ).text();
    assert.ok(sandboxRev2.includes('#1c2541'), 'Updated sandbox HTML must serve Rev 2 code');

    console.log('4. Testing sequential numbered save_threejs_scene snapshots and immutability...');
    const fakeThumb =
      'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mNk+M9QDwADhgGAWjR9awAAAABJRU5ErkJggg==';
    const save1Res = await rpc('tools/call', {
      name: 'save_threejs_scene',
      arguments: {
        previewId: p1.previewId,
        thumbnailDataUrl: fakeThumb,
      },
    });
    assert.equal(save1Res.isError, false);
    const s1 = save1Res.structuredContent;
    createdSavedSceneIds.push(s1.savedSceneId);
    assert.equal(s1.message, `Scene ${s1.sceneNumber} Saved Successfully`);

    // Make a Rev 3 edit and save as second sequential snapshot
    const rev3Code = rev2Code.replace('#1c2541', '#0f3d3e');
    await rpc('tools/call', {
      name: 'update_threejs_preview',
      arguments: {
        previewId: p1.previewId,
        title: 'Hero Arrival — Alternate Grading',
        code: rev3Code,
        aspectRatio: '1:1',
      },
    });
    const save2Res = await rpc('tools/call', {
      name: 'save_threejs_scene',
      arguments: { previewId: p1.previewId },
    });
    assert.equal(save2Res.isError, false);
    const s2 = save2Res.structuredContent;
    createdSavedSceneIds.push(s2.savedSceneId);
    assert.equal(s2.sceneNumber, s1.sceneNumber + 1, 'Scene numbers must increment sequentially');
    assert.equal(s2.message, `Scene ${s2.sceneNumber} Saved Successfully`);

    // Verify Scene 1 remained immutable despite Rev 3 and Save 2
    const scene1Detail = await (
      await fetch(`${BASE_URL}/api/saved-scenes/${encodeURIComponent(s1.savedSceneId)}`)
    ).json();
    assert.equal(scene1Detail.savedScene.aspectRatio, '9:16');
    assert.ok(scene1Detail.savedScene.code.includes('#1c2541'));
    assert.ok(!scene1Detail.savedScene.code.includes('#0f3d3e'), 'Scene 1 code must remain immutable');

    console.log('5. Testing open_saved_scene spawns isolated preview without mutating Scene 1...');
    const open1Res = await rpc('tools/call', {
      name: 'open_saved_scene',
      arguments: { sceneNumber: s1.sceneNumber },
    });
    assert.equal(open1Res.isError, false);
    const reopenedPreviewId = open1Res.structuredContent.previewId;
    assert.notEqual(reopenedPreviewId, p1.previewId);

    await rpc('tools/call', {
      name: 'update_threejs_preview',
      arguments: {
        previewId: reopenedPreviewId,
        code: '// temporary fork edit\n' + rev3Code,
      },
    });
    const scene1Recheck = await (
      await fetch(`${BASE_URL}/api/saved-scenes/${encodeURIComponent(s1.savedSceneId)}`)
    ).json();
    assert.ok(!scene1Recheck.savedScene.code.includes('temporary fork edit'));

    console.log('6. Testing downloads: Standalone HTML, Three.js Source, and ZIP Package...');
    // Standalone HTML
    const htmlExportRes = await fetch(
      `${BASE_URL}/api/export/${encodeURIComponent(s2.savedSceneId)}?format=html`
    );
    assert.equal(htmlExportRes.status, 200);
    const htmlExportText = await htmlExportRes.text();
    assert.ok(htmlExportText.includes('#0f3d3e'), 'Standalone HTML must contain Scene 2 code');
    assert.ok(
      htmlExportText.includes(`data:model/gltf-binary;base64,${heroGlbBuffer.toString('base64')}`),
      'Standalone HTML must inline compatible assets as base64 data URIs'
    );

    // Three.js Source
    const srcExportRes = await fetch(
      `${BASE_URL}/api/export/${encodeURIComponent(s2.savedSceneId)}?format=source`
    );
    assert.equal(srcExportRes.status, 200);
    assert.equal(await srcExportRes.text(), rev3Code, 'Source export must equal exact submitted code');

    // ZIP Package
    const zipExportRes = await fetch(
      `${BASE_URL}/api/export/${encodeURIComponent(s2.savedSceneId)}?format=zip`
    );
    assert.equal(zipExportRes.status, 200);
    assert.equal(zipExportRes.headers.get('content-type'), 'application/zip');
    const zipBuf = Buffer.from(await zipExportRes.arrayBuffer());
    const zipPath = path.join(tmpDir, 'scene2.zip');
    fs.writeFileSync(zipPath, zipBuf);

    // Verify ZIP archive integrity with unzip -t AND inspect contents via JSZip
    await execFileAsync('unzip', ['-t', zipPath]);
    const parsedZip = await JSZip.loadAsync(zipBuf);
    assert.ok(parsedZip.file('index.html'), 'ZIP must contain index.html');
    assert.ok(parsedZip.file('scene.js'), 'ZIP must contain scene.js');
    assert.ok(parsedZip.file('README.md'), 'ZIP must contain README.md');
    const zipGlbFile = parsedZip.file('assets/hero.glb');
    assert.ok(zipGlbFile, 'ZIP must contain assets/hero.glb');
    const zipGlbBytes = await zipGlbFile!.async('nodebuffer');
    assert.ok(zipGlbBytes.equals(heroGlbBuffer), 'ZIP hero.glb must be byte-identical to original GLB');

    console.log('7. Testing real Video upload + FFmpeg H.264 MP4 transcode & download...');
    // Unrecorded scene returns honest requires_browser_capture status, never fake video
    const unrecordedVidRes = await rpc('tools/call', {
      name: 'export_scene_video',
      arguments: { savedSceneId: s1.savedSceneId, format: 'mp4' },
    });
    assert.equal(unrecordedVidRes.structuredContent.status, 'requires_browser_capture');
    assert.equal(unrecordedVidRes.structuredContent.downloadUrl, null);

    // Generate a genuine tiny WebM clip using ffmpeg and upload to /api/videos/upload
    const sampleWebmPath = path.join(tmpDir, 'capture.webm');
    await execFileAsync('ffmpeg', [
      '-y',
      '-f',
      'lavfi',
      '-i',
      'testsrc=duration=1:size=320x180:rate=15',
      '-c:v',
      'libvpx',
      sampleWebmPath,
    ]);
    const webmBytes = fs.readFileSync(sampleWebmPath);
    const uploadRes = await fetch(
      `${BASE_URL}/api/videos/upload?targetId=${encodeURIComponent(s1.savedSceneId)}&format=mp4`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'video/webm' },
        body: webmBytes,
      }
    );
    assert.equal(uploadRes.status, 201, 'Video upload & FFmpeg transcode should succeed');
    const uploadBody = await uploadRes.json();
    assert.equal(uploadBody.video.format, 'mp4', 'FFmpeg with libx264 should transcode capture to MP4');

    const vidDownloadRes = await fetch(
      `${BASE_URL}/api/export/${encodeURIComponent(s1.savedSceneId)}?format=video`
    );
    assert.equal(vidDownloadRes.status, 200);
    assert.equal(vidDownloadRes.headers.get('content-type'), 'video/mp4');
    const downloadedMp4Path = path.join(tmpDir, 'downloaded.mp4');
    fs.writeFileSync(downloadedMp4Path, Buffer.from(await vidDownloadRes.arrayBuffer()));
    const { stdout: probeOut } = await execFileAsync('ffprobe', [
      '-v',
      'error',
      '-select_streams',
      'v:0',
      '-show_entries',
      'stream=codec_name,width,height',
      '-of',
      'default=noprint_wrappers=1',
      downloadedMp4Path,
    ]);
    assert.ok(probeOut.includes('codec_name=h264'), `Expected valid H.264 stream, got: ${probeOut}`);

    console.log('8. Testing error & security rejection handling...');
    const emptyCodeRes = await rpc('tools/call', {
      name: 'preview_threejs_scene',
      arguments: { title: 'Empty', code: '   ' },
    });
    assert.equal(emptyCodeRes.isError, true, 'Empty scene code must return error');

    const badPathRes = await rpc('tools/call', {
      name: 'preview_threejs_scene',
      arguments: {
        title: 'Bad Path',
        code: rev1Code,
        assets: [{ filename: '/mnt/data/hero.glb', dataBase64: 'AAAA' }],
      },
    });
    assert.equal(badPathRes.isError, true, '/mnt/data/ asset paths must be rejected');

    const badExtRes = await rpc('tools/call', {
      name: 'preview_threejs_scene',
      arguments: {
        title: 'Bad Ext',
        code: rev1Code,
        assets: [{ filename: 'malware.exe', dataBase64: 'AAAA' }],
      },
    });
    assert.equal(badExtRes.isError, true, 'Unsupported extensions must be rejected');

    const traversalRes = await fetch(
      `${BASE_URL}/api/saved-scenes/${encodeURIComponent(s1.savedSceneId)}/assets/%2e%2e/%2e%2e/etc/passwd`
    );
    assert.ok(traversalRes.status >= 400, `Path traversal asset request must be rejected (got ${traversalRes.status})`);

    const collapsedTraversalRes = await fetch(
      `${BASE_URL}/api/saved-scenes/${encodeURIComponent(s1.savedSceneId)}/assets/../../etc/passwd`
    );
    assert.equal(collapsedTraversalRes.status, 404, 'Normalized unmatched /api/* path must return 404 JSON');

    console.log('ALL ACCEPTANCE TESTS PASSED!');
  } finally {
    // Clean up test saved scenes & temporary disk files
    for (const id of createdSavedSceneIds) {
      await fetch(`${BASE_URL}/api/saved-scenes/${encodeURIComponent(id)}`, { method: 'DELETE' }).catch(
        () => {}
      );
    }
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

runAcceptanceTests().catch((err) => {
  console.error('ACCEPTANCE TEST FAILED:', err);
  process.exit(1);
});
