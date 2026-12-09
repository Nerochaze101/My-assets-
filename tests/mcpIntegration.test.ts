/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'assert';
import { execFile } from 'child_process';
import { promisify } from 'util';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { SSEClientTransport } from '@modelcontextprotocol/sdk/client/sse.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import * as THREE from 'three';
import { composeSceneAssets } from '../src/engine/htmlAssetRuntime.ts';

const execFileAsync = promisify(execFile);

const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

/**
 * Strict validator replicating Python Pydantic CallToolResult validation used by ChatGPT
 */
function assertChatGptPydanticCompliance(toolName: string, result: any) {
  // 1. Validate against official MCP SDK Zod CallToolResultSchema
  const parsed = CallToolResultSchema.safeParse(result);
  assert.ok(
    parsed.success,
    `[${toolName}] Failed CallToolResultSchema: ${JSON.stringify(parsed.success ? {} : parsed.error)}`
  );

  // 2. Validate every content block matches strict Pydantic union branches
  assert.ok(Array.isArray(result.content), `[${toolName}] content must be an array`);
  for (let i = 0; i < result.content.length; i++) {
    const item = result.content[i];
    if (item.type === 'text') {
      assert.strictEqual(typeof item.text, 'string', `[${toolName}] content[${i}].text must be string`);
    } else if (item.type === 'resource') {
      assert.ok(item.resource && typeof item.resource === 'object', `[${toolName}] content[${i}].resource missing`);
      assert.strictEqual(typeof item.resource.uri, 'string', `[${toolName}] content[${i}].resource.uri required`);
      const hasText = typeof item.resource.text === 'string' && item.resource.text.length > 0;
      const hasBlob = typeof item.resource.blob === 'string' && item.resource.blob.length > 0;
      assert.ok(
        hasText || hasBlob,
        `[${toolName}] content[${i}].resource must include non-empty 'text' or 'blob' (prevents TextResourceContents/BlobResourceContents ValidationError)`
      );
    } else if (item.type === 'resource_link') {
      assert.strictEqual(typeof item.name, 'string', `[${toolName}] content[${i}].name required`);
      assert.strictEqual(typeof item.uri, 'string', `[${toolName}] content[${i}].uri required`);
    } else {
      assert.fail(`[${toolName}] Unexpected content[${i}].type: ${item.type}`);
    }
  }
}

async function runTests() {
  const results: Array<{ id: number; name: string; status: 'PASSED' | 'FAILED'; detail: string }> = [];

  async function runStep(id: number, name: string, fn: () => Promise<string>) {
    try {
      const detail = await fn();
      results.push({ id, name, status: 'PASSED', detail });
      console.log(`✅ [${id}/23] ${name}: ${detail}`);
    } catch (err: any) {
      results.push({ id, name, status: 'FAILED', detail: err.message || String(err) });
      console.error(`❌ [${id}/23] ${name}: ${err.stack || err.message || err}`);
      throw err;
    }
  }

  let createdSceneId = '';
  let composedSceneId = '';
  let inlineSceneId = '';
  let realComposedSceneId = '';
  let renderJobIdWebm = '';
  let renderJobIdMp4 = '';
  const testCharId = `test-john-char-${Date.now().toString(36)}`;
  const testEnvId = `test-house-env-${Date.now().toString(36)}`;
  const testB64Id = `test-b64-char-${Date.now().toString(36)}`;
  const testJsId = `test-js-env-${Date.now().toString(36)}`;
  const realJohnId = `real-john-${Date.now().toString(36)}`;
  const realHouseId = `real-house-${Date.now().toString(36)}`;
  const customCatAssetId = `custom-cat-pod-${Date.now().toString(36)}`;

  // Connect official MCP Client via StreamableHTTPClientTransport
  const streamableTransport = new StreamableHTTPClientTransport(new URL(`${BASE_URL}/mcp`));
  const mcpClient = new Client(
    { name: 'nch-integration-test-client', version: '1.0.0' },
    { capabilities: {} }
  );

  try {
    // 1. MCP Server Startup & Health + StreamableHTTP Client Connect
    await runStep(1, 'MCP server startup & official client connect', async () => {
      const healthRes = await fetch(`${BASE_URL}/health`);
      assert.strictEqual(healthRes.status, 200, 'Health endpoint must return 200');
      const health = await healthRes.json();
      assert.strictEqual(health.status, 'ok');

      await mcpClient.connect(streamableTransport);
      return `Connected via StreamableHTTPClientTransport (FFmpeg=${health.ffmpegAvailable})`;
    });

    // 2. Tool Discovery
    await runStep(2, 'Tool discovery & MCP Apps _meta verification', async () => {
      const toolsRes = await mcpClient.listTools();
      const toolNames = toolsRes.tools.map((t) => t.name);
      for (const expected of [
        'create_scene',
        'preview_scene',
        'control_scene',
        'render_video',
        'get_render_status',
        'export_scene',
        'list_scene_assets',
      ]) {
        assert.ok(toolNames.includes(expected), `Missing tool: ${expected}`);
      }
      const createTool = toolsRes.tools.find((t) => t.name === 'create_scene') as any;
      assert.strictEqual(
        createTool?._meta?.ui?.resourceUri,
        'ui://threejs/preview.html',
        'create_scene must declare _meta.ui.resourceUri'
      );
      const serverInstructions = mcpClient.getInstructions() || '';
      assert.ok(
        serverInstructions.includes('import_html_asset') &&
          serverInstructions.includes('htmlBase64') &&
          serverInstructions.includes('render_video'),
        'MCP initialize response must expose server instructions for uploaded files'
      );
      return `Discovered ${toolNames.length} tools; verified UI binding & MCP instructions (${serverInstructions.length} chars)`;
    });

    // 3. Asset Listing
    await runStep(3, 'Asset listing (list_scene_assets)', async () => {
      const res = await mcpClient.callTool({ name: 'list_scene_assets', arguments: {} });
      assertChatGptPydanticCompliance('list_scene_assets', res);
      assert.ok((res.structuredContent as any)?.proceduralGeometries?.length >= 4);
      return `Returned ${(res.structuredContent as any).proceduralGeometries.length} geometry presets`;
    });

    // 4 & 5. Scene Creation & Response Schema Validation
    await runStep(4, 'Scene creation (create_scene via MCP client)', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Integration Test Bedroom Scene',
          description: 'A sleeping character wakes up when his phone rings on the nightstand.',
          duration: 4,
          environment: 'dawn',
        },
      });
      assertChatGptPydanticCompliance('create_scene', res);
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      assert.ok(sc?.sceneId, 'structuredContent.sceneId must be present');
      assert.ok(sc?.previewUrl?.includes(sc.sceneId), 'previewUrl must reference sceneId');
      createdSceneId = sc.sceneId;
      return `Created unique sceneId=${createdSceneId}`;
    });

    await runStep(5, 'Strict CallToolResult schema & Pydantic validation', async () => {
      // Also test direct JSON-RPC POST /mcp as ChatGPT connector may use it
      const rpcRes = await fetch(`${BASE_URL}/mcp`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          jsonrpc: '2.0',
          id: 901,
          method: 'tools/call',
          params: {
            name: 'preview_scene',
            arguments: { sceneId: createdSceneId },
          },
        }),
      });
      assert.strictEqual(rpcRes.status, 200);
      const rpcJson = await rpcRes.json();
      assertChatGptPydanticCompliance('preview_scene_jsonrpc', rpcJson.result);
      return 'Both StreamableHTTP and JSON-RPC POST passed CallToolResultSchema + Pydantic checks';
    });

    // 6. Scene ID Persistence
    await runStep(6, 'Scene ID persistence verification', async () => {
      const apiRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(createdSceneId)}`);
      assert.strictEqual(apiRes.status, 200);
      const body = await apiRes.json();
      assert.strictEqual(body.scene?.id, createdSceneId);
      assert.ok(body.scene.objects.length > 0, 'Persisted scene must contain 3D objects');
      return `Verified persisted scene ${createdSceneId} (${body.scene.objects.length} objects)`;
    });

    // 7. Preview Resource Resolution (resources/list, resources/read, preview_scene, /preview/:id)
    await runStep(7, 'Preview resource resolution (ui:// & threejs://)', async () => {
      const listRes = await mcpClient.listResources();
      const uris = listRes.resources.map((r) => r.uri);
      assert.ok(uris.includes('ui://threejs/preview.html'), 'Missing ui://threejs/preview.html');
      assert.ok(uris.includes(`threejs://scene/${createdSceneId}`), 'Missing created scene resource URI');

      const uiTemplate = await mcpClient.readResource({ uri: 'ui://threejs/preview.html' });
      const uiContent = uiTemplate.contents[0] as any;
      assert.strictEqual(uiContent.mimeType, 'text/html;profile=mcp-app');
      assert.ok(uiContent.text.includes('ui/notifications/tool-result'));

      const sceneRes = await mcpClient.readResource({ uri: `threejs://scene/${createdSceneId}` });
      const sceneContent = sceneRes.contents[0] as any;
      assert.strictEqual(sceneContent.mimeType, 'text/html;profile=mcp-app');
      assert.ok(sceneContent.text.includes(`/preview/${createdSceneId}`));

      const previewHttp = await fetch(`${BASE_URL}/preview/${encodeURIComponent(createdSceneId)}?mcp=true`);
      assert.strictEqual(previewHttp.status, 200);
      return `Resolved ui://threejs/preview.html, threejs://scene/${createdSceneId}, and HTTP /preview/${createdSceneId}`;
    });

    // 8. Scene Controls
    await runStep(8, 'Scene controls (play, pause, restart, seek, switch_camera, set_speed)', async () => {
      const commands: Array<Record<string, any>> = [
        { sceneId: createdSceneId, action: 'pause' },
        { sceneId: createdSceneId, action: 'seek', time: 2.5 },
        { sceneId: createdSceneId, action: 'switch_camera', cameraName: 'Phone Focus' },
        { sceneId: createdSceneId, action: 'set_speed', speed: 1.5 },
        { sceneId: createdSceneId, action: 'play' },
        { sceneId: createdSceneId, action: 'restart' },
      ];

      for (const cmd of commands) {
        const res = await mcpClient.callTool({ name: 'control_scene', arguments: cmd });
        assertChatGptPydanticCompliance(`control_scene:${cmd.action}`, res);
        assert.strictEqual(res.isError, false, `Command ${cmd.action} failed`);
      }

      // Verify control state persisted on server
      const stateRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(createdSceneId)}/state`);
      const stateJson = await stateRes.json();
      assert.strictEqual(stateJson.controlState.revision, 6);
      assert.strictEqual(stateJson.controlState.speed, 1.5);
      assert.strictEqual(stateJson.controlState.isPlaying, true);

      // Verify invalid camera produces isError=true cleanly
      const badCamRes = await mcpClient.callTool({
        name: 'control_scene',
        arguments: { sceneId: createdSceneId, action: 'switch_camera', cameraName: 'nonexistent-cam' },
      });
      assertChatGptPydanticCompliance('control_scene:bad_cam', badCamRes);
      assert.strictEqual(badCamRes.isError, true);

      return 'All 6 control actions updated server state (rev=6) + error case validated';
    });

    // 9. HTML Export
    await runStep(9, 'HTML export (export_scene html_standalone)', async () => {
      const res = await mcpClient.callTool({
        name: 'export_scene',
        arguments: { sceneId: createdSceneId, exportFormat: 'html_standalone' },
      });
      assertChatGptPydanticCompliance('export_scene:html', res);
      const url = (res.structuredContent as any).exportUrl;
      const dl = await fetch(url);
      assert.strictEqual(dl.status, 200);
      const text = await dl.text();
      assert.ok(text.includes('<!DOCTYPE html>') && text.includes(createdSceneId));
      return `Downloaded standalone HTML (${text.length} bytes)`;
    });

    // 10. Source Export
    await runStep(10, 'Source export (export_scene threejs_source)', async () => {
      const res = await mcpClient.callTool({
        name: 'export_scene',
        arguments: { sceneId: createdSceneId, exportFormat: 'threejs_source' },
      });
      assertChatGptPydanticCompliance('export_scene:source', res);
      const url = (res.structuredContent as any).exportUrl;
      const dl = await fetch(url);
      assert.strictEqual(dl.status, 200);
      const text = await dl.text();
      assert.ok(text.includes('export function createThreeScene') && text.includes(createdSceneId));
      return `Downloaded Three.js JS module (${text.length} bytes)`;
    });

    // 11. JSON Export
    await runStep(11, 'JSON export (export_scene scene_json)', async () => {
      const res = await mcpClient.callTool({
        name: 'export_scene',
        arguments: { sceneId: createdSceneId, exportFormat: 'scene_json' },
      });
      assertChatGptPydanticCompliance('export_scene:json', res);
      const url = (res.structuredContent as any).exportUrl;
      const dl = await fetch(url);
      assert.strictEqual(dl.status, 200);
      const json = await dl.json();
      assert.strictEqual(json.id, createdSceneId);
      return `Downloaded valid SceneSpec JSON (${json.objects.length} objects)`;
    });

    // 12. Video Render Submission (WebM + MP4)
    await runStep(12, 'Video render submission (render_video WebM 9:16 & MP4 16:9)', async () => {
      const webmRes = await mcpClient.callTool({
        name: 'render_video',
        arguments: { sceneId: createdSceneId, format: 'webm', aspectRatio: '9:16', fps: 24 },
      });
      assertChatGptPydanticCompliance('render_video:webm', webmRes);
      renderJobIdWebm = (webmRes.structuredContent as any).jobId;
      assert.ok(renderJobIdWebm);

      const mp4Res = await mcpClient.callTool({
        name: 'render_video',
        arguments: { sceneId: createdSceneId, format: 'mp4', aspectRatio: '16:9', fps: 30 },
      });
      assertChatGptPydanticCompliance('render_video:mp4', mp4Res);
      renderJobIdMp4 = (mp4Res.structuredContent as any).jobId;
      assert.ok(renderJobIdMp4);

      return `Submitted WebM job=${renderJobIdWebm} (720x1280) and MP4 job=${renderJobIdMp4} (1280x720)`;
    });

    // 13. Render Status Polling
    await runStep(13, 'Render status polling (get_render_status)', async () => {
      const pollJob = async (jobId: string) => {
        for (let i = 0; i < 40; i++) {
          const statusRes = await mcpClient.callTool({
            name: 'get_render_status',
            arguments: { jobId },
          });
          assertChatGptPydanticCompliance('get_render_status', statusRes);
          const sc = statusRes.structuredContent as any;
          if (sc.status === 'completed' || sc.status === 'failed' || sc.status === 'requires_client_capture') {
            return sc;
          }
          await new Promise((r) => setTimeout(r, 400));
        }
        throw new Error(`Timed out waiting for render job ${jobId}`);
      };

      const webmFinal = await pollJob(renderJobIdWebm);
      const mp4Final = await pollJob(renderJobIdMp4);
      assert.strictEqual(webmFinal.status, 'completed', `WebM job failed: ${webmFinal.error}`);
      assert.strictEqual(mp4Final.status, 'completed', `MP4 job failed: ${mp4Final.error}`);

      return `WebM=${webmFinal.status} (${webmFinal.fileSizeBytes}B), MP4=${mp4Final.status} (${mp4Final.fileSizeBytes}B)`;
    });

    // 14. Download Verification + Legacy SSE Transport Verification
    await runStep(14, 'Video download verification & SSE MCP client check', async () => {
      const dlWebm = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(createdSceneId)}/video-download?jobId=${encodeURIComponent(renderJobIdWebm)}`);
      assert.strictEqual(dlWebm.status, 200);
      assert.ok(dlWebm.headers.get('content-type')?.includes('video/'));
      const webmBuf = Buffer.from(await dlWebm.arrayBuffer());
      assert.ok(webmBuf.length > 1000, 'WebM video file too small');

      const dlMp4 = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(createdSceneId)}/video-download?jobId=${encodeURIComponent(renderJobIdMp4)}`);
      assert.strictEqual(dlMp4.status, 200);
      assert.ok(dlMp4.headers.get('content-type')?.includes('video/'));
      const mp4Buf = Buffer.from(await dlMp4.arrayBuffer());
      assert.ok(mp4Buf.length > 1000, 'MP4 video file too small');

      // Verify video streams with ffprobe
      const tmpMp4 = path.join(os.tmpdir(), `verify-${renderJobIdMp4}.mp4`);
      fs.writeFileSync(tmpMp4, mp4Buf);
      const { stdout: probeOut } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'stream=codec_type,width,height',
        '-of', 'json',
        tmpMp4,
      ]);
      fs.unlinkSync(tmpMp4);
      const probeJson = JSON.parse(probeOut);
      const videoStream = probeJson.streams.find((s: any) => s.codec_type === 'video');
      const audioStream = probeJson.streams.find((s: any) => s.codec_type === 'audio');
      assert.strictEqual(videoStream.width, 1280);
      assert.strictEqual(videoStream.height, 720);
      assert.ok(audioStream, 'MP4 must contain synchronized audio stream');

      // Also verify legacy SSEClientTransport works cleanly
      const sseTransport = new SSEClientTransport(new URL(`${BASE_URL}/mcp/sse`));
      const sseClient = new Client(
        { name: 'nch-sse-test-client', version: '1.0.0' },
        { capabilities: {} }
      );
      await sseClient.connect(sseTransport);
      const sseTools = await sseClient.listTools();
      assert.ok(sseTools.tools.length >= 7);
      await sseClient.close();

      return `Verified WebM (${webmBuf.length}B), MP4 1280x720+audio (${mp4Buf.length}B), and SSEClientTransport`;
    });

    // Self-contained genuine standalone Three.js HTML fixtures for pipeline verification
    const characterHtmlFixture = `<!DOCTYPE html>
<html><head><title>Standalone Character HTML</title></head>
<body>
  <div id="hud">Standalone Character Viewer UI</div>
  <script type="module">
    import * as THREE from 'three';
    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    document.body.appendChild(renderer.domElement);

    const canvas = document.createElement('canvas');
    canvas.width = 64; canvas.height = 64;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#3b82f6';
    ctx.fillRect(0, 0, 64, 64);
    const shirtTex = new THREE.CanvasTexture(canvas);

    const charGroup = new THREE.Group();
    charGroup.name = 'JohnRigRoot';
    // Deliberately offset down so Box3 min.y != 0 to test real floor alignment
    charGroup.position.set(0, -1.5, 0);

    const leftLeg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.8, 0.22), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
    leftLeg.position.set(-0.15, 0.4, 0);
    const rightLeg = new THREE.Mesh(new THREE.BoxGeometry(0.22, 0.8, 0.22), new THREE.MeshStandardMaterial({ color: 0x1e293b }));
    rightLeg.position.set(0.15, 0.4, 0);
    const torso = new THREE.Mesh(new THREE.BoxGeometry(0.55, 0.7, 0.3), new THREE.MeshStandardMaterial({ map: shirtTex }));
    torso.position.set(0, 1.15, 0);
    const head = new THREE.Mesh(new THREE.SphereGeometry(0.2, 16, 16), new THREE.MeshStandardMaterial({ color: 0xf1c27d }));
    head.name = 'HeadMesh';
    head.position.set(0, 1.72, 0);
    const rightArm = new THREE.Mesh(new THREE.BoxGeometry(0.16, 0.6, 0.16), new THREE.MeshStandardMaterial({ color: 0x3b82f6 }));
    rightArm.name = 'RightArm';
    rightArm.position.set(0.38, 1.15, 0);

    charGroup.add(leftLeg, rightLeg, torso, head, rightArm);
    scene.add(charGroup);

    const clip = new THREE.AnimationClip('WakeUpWave', 2, [
      new THREE.NumberKeyframeTrack('HeadMesh.rotation[x]', [0, 1, 2], [0, 0.45, 0])
    ]);
    const mixer = new THREE.AnimationMixer(charGroup);
    mixer.clipAction(clip).play();

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      const dt = clock.getDelta();
      mixer.update(dt);
      rightArm.rotation.x = Math.sin(clock.getElapsedTime() * 3.0) * 0.7;
      renderer.render(scene, camera);
    }
    animate();
  </script>
</body></html>`;

    const environmentHtmlFixture = `<!DOCTYPE html>
<html><head><title>House Bedroom & Tree Environment</title></head>
<body>
  <div id="controls-ui">Environment Controls UI</div>
  <script type="module">
    import * as THREE from 'three';
    const scene = new THREE.Scene();
    scene.background = new THREE.Color('#132033');
    scene.fog = new THREE.Fog('#132033', 10, 40);
    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);

    const texCanvas = document.createElement('canvas');
    texCanvas.width = 64; texCanvas.height = 64;
    const ctx = texCanvas.getContext('2d');
    ctx.fillStyle = '#8b5a2b';
    ctx.fillRect(0, 0, 64, 64);
    const woodTex = new THREE.CanvasTexture(texCanvas);

    const floor = new THREE.Mesh(
      new THREE.BoxGeometry(10, 0.2, 10),
      new THREE.MeshStandardMaterial({ map: woodTex })
    );
    floor.name = 'bedroom_floor';
    floor.position.set(0, 0.1, 0); // Floor top surface sits at y = 0.2

    const bed = new THREE.Mesh(
      new THREE.BoxGeometry(1.8, 0.5, 2.2),
      new THREE.MeshStandardMaterial({ color: 0x334155 })
    );
    bed.name = 'bedroom';
    bed.position.set(-1.5, 0.45, 0);

    const trunk = new THREE.Mesh(
      new THREE.CylinderGeometry(0.25, 0.35, 2.4, 12),
      new THREE.MeshStandardMaterial({ color: 0x5c4033 })
    );
    trunk.name = 'TreeTrunk';
    trunk.position.set(4.0, 1.4, -3.5);

    const foliage = new THREE.Mesh(
      new THREE.SphereGeometry(1.2, 12, 12),
      new THREE.MeshStandardMaterial({ color: 0x15803d })
    );
    foliage.name = 'TreeCanopy';
    foliage.position.set(4.0, 3.0, -3.5);

    const sun = new THREE.DirectionalLight(0xfff1d6, 1.6);
    sun.position.set(6, 10, 4);
    scene.add(floor, bed, trunk, foliage, sun);
  </script>
</body></html>`;

    // 15. Negative asset validation & strict rejection (no silent fallback)
    await runStep(15, 'Negative validation: reject invalid HTML & missing asset refs', async () => {
      const badImport = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: '<html><body><h1>Not a Three.js file</h1></body></html>',
          role: 'character',
          id: 'bad-asset',
        }),
      });
      assert.strictEqual(badImport.status, 400, 'Non-Three.js HTML must return HTTP 400');

      const missingRefCreate = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Should Fail Missing Asset',
          characterAsset: 'nonexistent-john-id',
          environmentAsset: 'nonexistent-house-id',
        },
      });
      assertChatGptPydanticCompliance('create_scene:missing_asset', missingRefCreate);
      assert.strictEqual(missingRefCreate.isError, true, 'Missing asset reference must fail explicitly with isError=true');
      return 'Rejected non-Three.js HTML (HTTP 400) and unregistered asset references (isError=true)';
    });

    // 16. Import real standalone Three.js HTML assets via REST & MCP
    await runStep(16, 'HTML asset import & verification (REST + MCP import_html_asset)', async () => {
      const envRes = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: testEnvId,
          name: 'Test House & Tree Environment',
          role: 'environment',
          sourceFilename: 'test-house.html',
          html: environmentHtmlFixture,
        }),
      });
      assert.strictEqual(envRes.status, 201, 'Environment HTML import must return 201');
      const envJson = await envRes.json();
      assert.strictEqual(envJson.asset.stats.meshCount, 4);
      assert.strictEqual(envJson.asset.stats.textureCount, 1);
      assert.strictEqual(envJson.asset.stats.lightCount, 1);

      const charMcpRes = await mcpClient.callTool({
        name: 'import_html_asset',
        arguments: {
          id: testCharId,
          name: 'Test John Character',
          role: 'character',
          sourceFilename: 'test-john.html',
          html: characterHtmlFixture,
        },
      });
      assertChatGptPydanticCompliance('import_html_asset', charMcpRes);
      assert.strictEqual(charMcpRes.isError, false);
      const charSc = charMcpRes.structuredContent as any;
      assert.strictEqual(charSc.stats.meshCount, 5);
      assert.strictEqual(charSc.stats.textureCount, 1);
      assert.strictEqual(charSc.stats.clipCount, 1);
      assert.strictEqual(charSc.stats.hasProceduralUpdate, true);

      const listAssetsRes = await mcpClient.callTool({ name: 'list_scene_assets', arguments: {} });
      const importedIds = ((listAssetsRes.structuredContent as any).importedAssets || []).map((a: any) => a.id);
      assert.ok(importedIds.includes(testCharId) && importedIds.includes(testEnvId));
      return `Imported char=${testCharId} (5 meshes, 1 clip+loop) & env=${testEnvId} (4 meshes, 1 texture, 1 light)`;
    });

    // 17. Real Three.js composition, Box3 floor alignment, & animation driver verification
    await runStep(17, 'Three.js composition, Box3 floor alignment, & animation tick/seek', async () => {
      const charFetched = await (await fetch(`${BASE_URL}/api/assets/imported/${encodeURIComponent(testCharId)}`)).json();
      const envFetched = await (await fetch(`${BASE_URL}/api/assets/imported/${encodeURIComponent(testEnvId)}`)).json();

      const composed = composeSceneAssets(THREE, {
        characterModule: {
          scriptModuleCode: charFetched.asset.scriptModuleCode,
          factoryName: charFetched.asset.factoryName,
        },
        environmentModule: {
          scriptModuleCode: envFetched.asset.scriptModuleCode,
          factoryName: envFetched.asset.factoryName,
        },
        characterPlacement: {
          roomName: 'bedroom',
          alignToFloor: true,
        },
      });

      assert.ok(composed.environmentRoot && composed.characterRoot, 'Both roots must instantiate together');
      assert.ok(composed.environmentMeta.background, 'Environment background must be preserved');
      assert.ok(composed.environmentMeta.fog, 'Environment fog must be preserved');

      composed.rootGroup.updateMatrixWorld(true);
      const charWorldBox = new THREE.Box3().setFromObject(composed.characterRoot);
      const floorTopY = envFetched.asset.placementHints.suggestedFloorY;
      assert.ok(
        Math.abs(charWorldBox.min.y - floorTopY) < 0.02,
        `Character feet (${charWorldBox.min.y}) must align cleanly to bedroom floor (${floorTopY})`
      );

      const arm = composed.characterRoot.getObjectByName('RightArm')!;
      const head = composed.characterRoot.getObjectByName('HeadMesh')!;
      const initialArmRot = arm.rotation.x;
      const initialHeadRot = head.rotation.x;

      composed.update(0.5, 0.5);
      assert.notStrictEqual(arm.rotation.x, initialArmRot, 'Procedural animation tick must drive RightArm rotation');

      composed.seek(1.0);
      assert.ok(Math.abs(head.rotation.x - initialHeadRot) > 0.1, 'AnimationMixer seek must drive HeadMesh clip rotation');

      composed.dispose();
      return `Composed both assets; feet aligned at y=${charWorldBox.min.y.toFixed(2)}==floor(${floorTopY}); anim tick+seek verified`;
    });

    // 18. End-to-end MCP create_scene, preview, export, and render with imported assets
    await runStep(18, 'MCP composed scene create, preview, export, & render resolution', async () => {
      const createRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'John Wakes Up Composed Integration Test',
          description: 'Composed scene using imported characterAsset and environmentAsset',
          duration: 3,
          environment: 'dawn',
          characterAsset: testCharId,
          environmentAsset: testEnvId,
          animationClip: 'WakeUpWave',
          characterPlacement: { roomName: 'bedroom', alignToFloor: true },
        },
      });
      assertChatGptPydanticCompliance('create_scene:composed', createRes);
      assert.strictEqual(createRes.isError, false);
      const sc = createRes.structuredContent as any;
      composedSceneId = sc.sceneId;
      assert.strictEqual(sc.characterAsset, testCharId);
      assert.strictEqual(sc.environmentAsset, testEnvId);

      const sceneApi = await (await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(composedSceneId)}`)).json();
      assert.strictEqual(sceneApi.missingAssets.length, 0);
      assert.strictEqual(sceneApi.importedAssets.character.id, testCharId);
      assert.strictEqual(sceneApi.importedAssets.environment.id, testEnvId);

      const previewRes = await mcpClient.callTool({
        name: 'preview_scene',
        arguments: { sceneId: composedSceneId },
      });
      assertChatGptPydanticCompliance('preview_scene:composed', previewRes);
      assert.strictEqual(previewRes.isError, false);

      const exportHtml = await (await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(composedSceneId)}/export?format=html_standalone`)).text();
      assert.ok(exportHtml.includes('JohnRigRoot') && exportHtml.includes('bedroom_floor'), 'Exported HTML must bundle real imported asset modules');

      const renderRes = await mcpClient.callTool({
        name: 'render_video',
        arguments: { sceneId: composedSceneId, format: 'mp4', aspectRatio: '16:9', fps: 12 },
      });
      assertChatGptPydanticCompliance('render_video:composed', renderRes);
      assert.strictEqual(renderRes.isError, false);
      const composedJobId = (renderRes.structuredContent as any).jobId;
      assert.ok(composedJobId);

      // Poll composed 3D scene video render to completion and verify non-uniform rendered 3D frame
      let composedFinal: any;
      for (let i = 0; i < 60; i++) {
        const statusRes = await mcpClient.callTool({
          name: 'get_render_status',
          arguments: { jobId: composedJobId },
        });
        assertChatGptPydanticCompliance('get_render_status:composed', statusRes);
        const scStatus = statusRes.structuredContent as any;
        if (scStatus.status === 'completed' || scStatus.status === 'failed') {
          composedFinal = scStatus;
          break;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      assert.strictEqual(composedFinal?.status, 'completed', `Composed MP4 failed: ${composedFinal?.error}`);

      const dlComposed = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(composedSceneId)}/video-download?jobId=${encodeURIComponent(composedJobId)}`);
      assert.strictEqual(dlComposed.status, 200);
      const composedMp4Buf = Buffer.from(await dlComposed.arrayBuffer());
      const tmpComposedMp4 = path.join(os.tmpdir(), `verify-composed-${composedJobId}.mp4`);
      fs.writeFileSync(tmpComposedMp4, composedMp4Buf);
      const { stdout: frameHexBuf } = await execFileAsync(
        'ffmpeg',
        ['-v', 'error', '-ss', '1.0', '-i', tmpComposedMp4, '-vframes', '1', '-f', 'rawvideo', '-pix_fmt', 'rgb24', 'pipe:1'],
        { encoding: 'buffer', maxBuffer: 16 * 1024 * 1024 }
      );
      fs.unlinkSync(tmpComposedMp4);
      const frameBytes = frameHexBuf as unknown as Buffer;
      assert.ok(frameBytes.length > 1000, 'Extracted frame must contain pixels');
      const uniqueColors = new Set<string>();
      for (let p = 0; p < frameBytes.length; p += 36) {
        uniqueColors.add(`${frameBytes[p] >> 3},${frameBytes[p + 1] >> 3},${frameBytes[p + 2] >> 3}`);
      }
      assert.ok(
        uniqueColors.size >= 8,
        `Composed 3D render must contain diverse shaded 3D colors (found ${uniqueColors.size})`
      );

      return `Composed scene=${composedSceneId}, bundled export (${exportHtml.length}B), & verified 3D MP4 (${composedMp4Buf.length}B, ${uniqueColors.size} color buckets)`;
    });

    // 19. ChatGPT upload formats (htmlBase64, jsCode, and /mnt/data path rejection)
    await runStep(19, 'ChatGPT upload formats (base64, jsCode, & sandbox path rejection)', async () => {
      const mntReject = await mcpClient.callTool({
        name: 'import_html_asset',
        arguments: {
          role: 'character',
          html: '/mnt/data/John(1).html',
        },
      });
      assertChatGptPydanticCompliance('import_html_asset:mnt_reject', mntReject);
      assert.strictEqual(mntReject.isError, true, 'Sandbox path /mnt/data/... must be rejected with instructions');

      const b64Html = Buffer.from(characterHtmlFixture, 'utf8').toString('base64');
      const b64Res = await mcpClient.callTool({
        name: 'import_html_asset',
        arguments: {
          id: testB64Id,
          role: 'character',
          sourceFilename: 'John(1).html',
          htmlBase64: b64Html,
        },
      });
      assertChatGptPydanticCompliance('import_html_asset:base64', b64Res);
      assert.strictEqual(b64Res.isError, false);
      assert.strictEqual((b64Res.structuredContent as any).assetId, testB64Id);

      const jsMatch = environmentHtmlFixture.match(/<script[^>]*>([\s\S]*?)<\/script>/i);
      assert.ok(jsMatch?.[1]);
      const jsRes = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: testJsId,
          role: 'environment',
          sourceFilename: 'house.js',
          jsCode: jsMatch[1],
        }),
      });
      assert.strictEqual(jsRes.status, 201);
      return `Rejected /mnt/data path; verified htmlBase64 (${testB64Id}) & jsCode (${testJsId})`;
    });

    // 20. Inline characterHtml + environmentHtml directly inside create_scene
    await runStep(20, 'Inline characterHtml & environmentHtml auto-import in create_scene', async () => {
      const inlineRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Inline Upload Scene',
          description: 'Created directly from ChatGPT-passed inline HTML sources',
          duration: 3,
          environment: 'dawn',
          characterHtml: characterHtmlFixture,
          environmentHtml: environmentHtmlFixture,
        },
      });
      assertChatGptPydanticCompliance('create_scene:inline_html', inlineRes);
      assert.strictEqual(inlineRes.isError, false);
      const sc = inlineRes.structuredContent as any;
      inlineSceneId = sc.sceneId;
      assert.strictEqual(sc.characterAsset, 'john-character');
      assert.strictEqual(sc.environmentAsset, 'house-environment');
      return `Auto-imported john-character & house-environment into scene=${inlineSceneId}`;
    });

    // 21. Real user files (~9.54MB John_fa53b27b.html & house_environment_and_tree__7bb4a871.html) upload via REST API
    await runStep(21, 'Real user files upload (John_fa53b27b.html ~9.54MB & house_environment_and_tree__7bb4a871.html)', async () => {
      const johnPath = path.resolve(process.cwd(), 'public/assets/aistudio/John_fa53b27b.html');
      const housePath = path.resolve(process.cwd(), 'public/assets/aistudio/house_environment_and_tree__7bb4a871.html');
      assert.ok(fs.existsSync(johnPath), 'Real John_fa53b27b.html must exist in workspace');
      assert.ok(fs.existsSync(housePath), 'Real house_environment_and_tree__7bb4a871.html must exist in workspace');

      const johnHtml = fs.readFileSync(johnPath, 'utf-8');
      const houseHtml = fs.readFileSync(housePath, 'utf-8');

      const johnRes = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: realJohnId,
          name: 'John Real Character',
          role: 'character',
          sourceFilename: 'John_fa53b27b.html',
          html: johnHtml,
        }),
      });
      assert.strictEqual(johnRes.status, 201, `Real John upload failed: HTTP ${johnRes.status}`);
      const johnJson = await johnRes.json();
      assert.ok(johnJson.asset.stats.clipCount >= 200, `Expected 200+ clips on John, got ${johnJson.asset.stats.clipCount}`);

      const houseRes = await fetch(`${BASE_URL}/api/assets/import`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          id: realHouseId,
          name: 'Curved Cottage House & Trees',
          role: 'environment',
          sourceFilename: 'house_environment_and_tree__7bb4a871.html',
          html: houseHtml,
        }),
      });
      assert.strictEqual(houseRes.status, 201, `Real House upload failed: HTTP ${houseRes.status}`);
      const houseJson = await houseRes.json();
      assert.ok(houseJson.asset.stats.meshCount >= 500, `Expected 500+ meshes in house env, got ${houseJson.asset.stats.meshCount}`);

      return `Uploaded real John (${(johnHtml.length / (1024 * 1024)).toFixed(2)}MB, ${johnJson.asset.stats.clipCount} clips) & Curved Cottage (${houseJson.asset.stats.meshCount} meshes, ${houseJson.asset.stats.textureCount} textures)`;
    });

    // 22. Custom category creation & grouped list_scene_assets check
    await runStep(22, 'Custom category creation & grouped list_scene_assets metadata', async () => {
      const customCatName = `sci-fi-pod-${Date.now().toString(36)}`;
      const customRes = await mcpClient.callTool({
        name: 'import_html_asset',
        arguments: {
          id: customCatAssetId,
          name: 'Hover Pod',
          role: customCatName,
          sourceFilename: 'pod.html',
          html: environmentHtmlFixture,
        },
      });
      assertChatGptPydanticCompliance('import_html_asset:custom_category', customRes);
      assert.strictEqual(customRes.isError, false);
      const sc = customRes.structuredContent as any;
      assert.strictEqual(sc.role, customCatName);
      assert.strictEqual(sc.categoryCreated, true);
      assert.ok(Array.isArray(sc.categories) && sc.categories.includes(customCatName));

      const listRes = await mcpClient.callTool({ name: 'list_scene_assets', arguments: {} });
      const listSc = listRes.structuredContent as any;
      assert.ok(listSc.categories.includes(customCatName));
      assert.ok(listSc.characters.some((c: any) => c.id === realJohnId));
      assert.ok(listSc.environments.some((e: any) => e.id === realHouseId));
      return `Created category "${customCatName}" and verified grouped characters & environments`;
    });

    // 23. Multi-character selection + automatic outfit-varied NPCs + automatic matching cars
    await runStep(23, 'Real assets + supportingCharacters + varied-outfit NPCs + matching cars', async () => {
      const createRes = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'Real John + House + NPCs + Matching Car',
          description: 'Composed scene with real John, Curved Cottage house, supporting char, varied NPCs, and car',
          duration: 3,
          environment: 'dawn',
          characterAsset: realJohnId,
          environmentAsset: realHouseId,
          supportingCharacters: [{ assetId: testCharId, label: 'Friend Avatar' }],
          autoNpcs: 2,
          autoVehicles: true,
        },
      });
      assertChatGptPydanticCompliance('create_scene:real_multi', createRes);
      assert.strictEqual(createRes.isError, false);
      const sc = createRes.structuredContent as any;
      realComposedSceneId = sc.sceneId;
      assert.strictEqual(sc.autoNpcs, 2);
      assert.strictEqual(sc.autoVehicles, true);
      assert.strictEqual(sc.supportingCharactersCount, 3); // 1 selected + 2 auto NPCs

      const sceneApi = await (await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(realComposedSceneId)}`)).json();
      assert.strictEqual(sceneApi.missingAssets.length, 0);
      assert.strictEqual(sceneApi.importedAssets.supportingCharacters.length, 3);
      assert.ok(
        sceneApi.scene.objects.some((o: any) => o.geometry?.shape === 'car'),
        'autoVehicles=true must inject a matching car object into scene.objects'
      );

      // Verify render_video completes cleanly with composed real assets + NPCs + car
      const renderRes = await mcpClient.callTool({
        name: 'render_video',
        arguments: { sceneId: realComposedSceneId, format: 'mp4', aspectRatio: '16:9', fps: 12 },
      });
      assertChatGptPydanticCompliance('render_video:real_multi', renderRes);
      const jobId = (renderRes.structuredContent as any).jobId;
      let finalStatus: any;
      for (let i = 0; i < 90; i++) {
        const st = await mcpClient.callTool({ name: 'get_render_status', arguments: { jobId } });
        const stSc = st.structuredContent as any;
        if (stSc.status === 'completed' || stSc.status === 'failed') {
          finalStatus = stSc;
          break;
        }
        await new Promise((r) => setTimeout(r, 400));
      }
      assert.strictEqual(finalStatus?.status, 'completed', `Real composed MP4 failed: ${finalStatus?.error}`);
      return `Composed real John + Curved Cottage + 3 supporting/NPCs (varied outfits) + auto car -> MP4 (${finalStatus.fileSizeBytes}B)`;
    });
  } finally {
    await mcpClient.close().catch(() => {});
    for (const sid of [createdSceneId, composedSceneId, inlineSceneId, realComposedSceneId]) {
      if (sid) {
        await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sid)}`, {
          method: 'DELETE',
        }).catch(() => {});
      }
    }
    for (const aid of [
      testCharId,
      testEnvId,
      testB64Id,
      testJsId,
      realJohnId,
      realHouseId,
      customCatAssetId,
      'john-character',
      'house-environment',
    ]) {
      await fetch(`${BASE_URL}/api/assets/imported/${encodeURIComponent(aid)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  }

  console.log('\n🎉 ALL 23 END-TO-END MCP INTEGRATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('\n💥 Integration test suite failed:', err);
  process.exit(1);
});
