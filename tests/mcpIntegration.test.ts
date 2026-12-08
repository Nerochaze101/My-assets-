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
      console.log(`✅ [${id}/14] ${name}: ${detail}`);
    } catch (err: any) {
      results.push({ id, name, status: 'FAILED', detail: err.message || String(err) });
      console.error(`❌ [${id}/14] ${name}: ${err.stack || err.message || err}`);
      throw err;
    }
  }

  let createdSceneId = '';
  let renderJobIdWebm = '';
  let renderJobIdMp4 = '';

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
      return `Discovered ${toolNames.length} tools; verified UI template binding ${createTool._meta.ui.resourceUri}`;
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
  } finally {
    await mcpClient.close().catch(() => {});
    if (createdSceneId) {
      await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(createdSceneId)}`, {
        method: 'DELETE',
      }).catch(() => {});
    }
  }

  console.log('\n🎉 ALL 14 END-TO-END MCP INTEGRATION TESTS PASSED!');
}

runTests().catch((err) => {
  console.error('\n💥 Integration test suite failed:', err);
  process.exit(1);
});
