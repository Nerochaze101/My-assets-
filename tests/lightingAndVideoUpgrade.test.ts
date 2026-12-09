/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import assert from 'assert';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { execFile } from 'child_process';
import { promisify } from 'util';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StreamableHTTPClientTransport } from '@modelcontextprotocol/sdk/client/streamableHttp.js';
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js';
import * as THREE from 'three';
import { assetStore } from '../src/server/assetStore.ts';
import { sceneStore } from '../src/server/sceneStore.ts';
import { ThreeSoftwareSceneRenderer } from '../src/server/threeSoftwareRasterizer.ts';
import { buildPresetLightingSpec, LIGHTING_PRESETS } from '../src/engine/lightingPresets.ts';

const execFileAsync = promisify(execFile);
const BASE_URL = process.env.TEST_BASE_URL || 'http://127.0.0.1:3000';

function measureMeanLuminance(rgba: Uint8Array): number {
  let sum = 0;
  const pxCount = rgba.length / 4;
  for (let i = 0; i < rgba.length; i += 4) {
    sum += 0.2126 * rgba[i] + 0.7152 * rgba[i + 1] + 0.0722 * rgba[i + 2];
  }
  return pxCount > 0 ? sum / pxCount : 0;
}

function collectMaterialAndLightStats(scene: THREE.Scene) {
  const lightIntensities = new Map<string, number>();
  const materialSignatures: Array<{
    name: string;
    colorHex: number;
    roughness: number;
    metalness: number;
    hasMap: boolean;
    hasNormalMap: boolean;
  }> = [];

  scene.traverse((obj: any) => {
    if (obj.isLight) {
      const key = `${obj.type}:${obj.name || obj.uuid}`;
      lightIntensities.set(key, obj.intensity);
    }
    if (obj.isMesh && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (materialSignatures.length < 40) {
          materialSignatures.push({
            name: obj.name || m.name || m.uuid,
            colorHex: m.color ? m.color.getHex() : 0,
            roughness: typeof m.roughness === 'number' ? Number(m.roughness.toFixed(4)) : -1,
            metalness: typeof m.metalness === 'number' ? Number(m.metalness.toFixed(4)) : -1,
            hasMap: Boolean(m.map),
            hasNormalMap: Boolean(m.normalMap),
          });
        }
      }
    }
  });

  const bgHex = scene.background instanceof THREE.Color ? scene.background.getHexString() : 'non-color';
  const fogColor = scene.fog instanceof THREE.Fog ? scene.fog.color.getHexString() : 'none';
  return { lightIntensities, materialSignatures, bgHex, fogColor };
}

async function pollRenderCompletion(jobId: string, timeoutMs = 45000) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    const res = await fetch(`${BASE_URL}/api/renders/${encodeURIComponent(jobId)}`);
    assert.strictEqual(res.status, 200, `Expected 200 polling /api/renders/${jobId}`);
    const data = (await res.json()) as any;
    const job = data.job;
    if (job.status === 'completed' || job.status === 'failed' || job.status === 'requires_client_capture') {
      return job;
    }
    await new Promise((r) => setTimeout(r, 300));
  }
  throw new Error(`Render job ${jobId} timed out after ${timeoutMs}ms`);
}

async function runTests() {
  let passed = 0;
  let failed = 0;
  const createdSceneIds: string[] = [];
  const tempFiles: string[] = [];

  await assetStore.ensureInitialized();
  await sceneStore.ensureInitialized();

  const houseAssetBefore = await assetStore.getAssetAsync('house-environment-and-tree');
  const johnAssetBefore = await assetStore.getAssetAsync('john');
  assert.ok(houseAssetBefore, 'Expected house-environment-and-tree asset to be registered');
  assert.ok(johnAssetBefore, 'Expected john asset to be registered');

  const mcpClient = new Client(
    { name: 'nch-lighting-video-upgrade-test', version: '1.0.0' },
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

  let sharedSceneId = '';

  try {
    await mcpClient.connect(transport);

    await runTest('1. Create imported house + John scene via MCP with explicit lighting spec', async () => {
      const res = await mcpClient.callTool({
        name: 'create_scene',
        arguments: {
          title: 'House & John Lighting Upgrade Verification',
          description: 'Verification scene for lighting overrides and MP4/WebM downloads',
          duration: 3,
          environmentAssetId: 'house-environment-and-tree',
          characterAssetIds: ['john'],
          lighting: buildPresetLightingSpec('daylight'),
        },
      });
      assert.strictEqual(CallToolResultSchema.safeParse(res).success, true);
      assert.strictEqual(res.isError, false);
      const sc = res.structuredContent as any;
      sharedSceneId = sc.sceneId;
      createdSceneIds.push(sharedSceneId);
      assert.strictEqual(sc.environmentAttached, true);
      assert.strictEqual(sc.charactersAttached, true);

      const getRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}`);
      assert.strictEqual(getRes.status, 200);
      const body = (await getRes.json()) as any;
      assert.strictEqual(body.scene.lighting?.preset, 'daylight');
    });

    await runTest('2. Night & Dark Cinematic genuinely darken imported house scene without mutating materials', async () => {
      const getRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}`);
      assert.strictEqual(getRes.status, 200);
      const { scene } = (await getRes.json()) as any;
      assert.ok(scene, 'Scene should exist');

      const raster = await ThreeSoftwareSceneRenderer.create(scene, 240, 136, {
        character: johnAssetBefore,
        environment: houseAssetBefore,
      });

      try {
        // Baseline: Original
        raster.applyLightingConfig(buildPresetLightingSpec('original'));
        const origFrame = raster.renderFrame(0.5, 0.05, 1);
        const origLuma = measureMeanLuminance(origFrame);
        const origStats = collectMaterialAndLightStats((raster as any).scene);

        // Daylight
        raster.applyLightingConfig(buildPresetLightingSpec('daylight'));
        const daylightFrame = raster.renderFrame(0.5, 0.05, 2);
        const daylightLuma = measureMeanLuminance(daylightFrame);
        const daylightStats = collectMaterialAndLightStats((raster as any).scene);

        // Night
        raster.applyLightingConfig(buildPresetLightingSpec('night'));
        const nightFrame = raster.renderFrame(0.5, 0.05, 3);
        const nightLuma = measureMeanLuminance(nightFrame);
        const nightStats = collectMaterialAndLightStats((raster as any).scene);

        // Dark Cinematic
        raster.applyLightingConfig(buildPresetLightingSpec('dark_cinematic'));
        const darkCinFrame = raster.renderFrame(0.5, 0.05, 4);
        const darkCinLuma = measureMeanLuminance(darkCinFrame);

        // Sunset
        raster.applyLightingConfig(buildPresetLightingSpec('sunset'));
        const sunsetFrame = raster.renderFrame(0.5, 0.05, 5);
        const sunsetLuma = measureMeanLuminance(sunsetFrame);

        console.log(
          `    Luminance -> Original: ${origLuma.toFixed(1)}, Daylight: ${daylightLuma.toFixed(1)}, Sunset: ${sunsetLuma.toFixed(1)}, Night: ${nightLuma.toFixed(1)}, DarkCinematic: ${darkCinLuma.toFixed(1)}`
        );

        assert.ok(daylightLuma > 60, `Daylight should be well-lit, got ${daylightLuma.toFixed(1)}`);
        assert.ok(
          nightLuma >= 4 && nightLuma < daylightLuma * 0.45 && nightLuma < 56,
          `Night preset must be genuinely dark yet visible (4 <= luma < 56 and <45% daylight), got ${nightLuma.toFixed(1)} vs daylight ${daylightLuma.toFixed(1)}`
        );
        assert.ok(
          darkCinLuma < daylightLuma * 0.55 && darkCinLuma < 65,
          `Dark Cinematic must be dark, got ${darkCinLuma.toFixed(1)}`
        );
        assert.strictEqual(nightStats.bgHex, LIGHTING_PRESETS.night.backgroundColor.slice(1));

        // Verify PBR material signatures (color, roughness, metalness, textures) remained untouched
        assert.deepStrictEqual(nightStats.materialSignatures, origStats.materialSignatures);
        assert.deepStrictEqual(daylightStats.materialSignatures, origStats.materialSignatures);

        // Verify Reset / Original faithfully restores initial imported environment lighting
        raster.applyLightingConfig(buildPresetLightingSpec('original'));
        const restoredFrame = raster.renderFrame(0.5, 0.05, 6);
        const restoredLuma = measureMeanLuminance(restoredFrame);
        const restoredStats = collectMaterialAndLightStats((raster as any).scene);
        assert.ok(
          Math.abs(restoredLuma - origLuma) < 3.0,
          `Reset lighting luminance (${restoredLuma.toFixed(1)}) should match original (${origLuma.toFixed(1)})`
        );
        assert.strictEqual(restoredStats.bgHex, origStats.bgHex);
        assert.strictEqual(restoredStats.fogColor, origStats.fogColor);
        for (const [k, origIntensity] of origStats.lightIntensities.entries()) {
          const restoredIntensity = restoredStats.lightIntensities.get(k);
          assert.ok(
            restoredIntensity !== undefined && Math.abs(restoredIntensity - origIntensity) < 1e-4,
            `Light ${k} intensity mismatch after reset: expected ${origIntensity}, got ${restoredIntensity}`
          );
        }
      } finally {
        raster.dispose();
      }
    });

    await runTest('3. Manual exposure slider overrides measurably brighten/darken frames & leave source assets untouched', async () => {
      const getRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}`);
      assert.strictEqual(getRes.status, 200);
      const { scene } = (await getRes.json()) as any;
      assert.ok(scene);

      const raster = await ThreeSoftwareSceneRenderer.create(scene, 200, 112, {
        character: johnAssetBefore,
        environment: houseAssetBefore,
      });

      try {
        const lowExp = buildPresetLightingSpec('natural', { exposure: 0.25, ambientIntensity: 0.2, directionalIntensity: 0.35 });
        raster.applyLightingConfig(lowExp);
        const darkLuma = measureMeanLuminance(raster.renderFrame(0.5, 0.05, 1));

        const highExp = buildPresetLightingSpec('natural', { exposure: 1.85, ambientIntensity: 1.5, directionalIntensity: 1.8 });
        raster.applyLightingConfig(highExp);
        const brightLuma = measureMeanLuminance(raster.renderFrame(0.5, 0.05, 2));

        console.log(`    Manual exposure -> low(0.25): ${darkLuma.toFixed(1)}, high(1.85): ${brightLuma.toFixed(1)}`);
        assert.ok(brightLuma > darkLuma * 1.8, `Expected high exposure (${brightLuma.toFixed(1)}) >> low (${darkLuma.toFixed(1)})`);
      } finally {
        raster.dispose();
      }

      const houseAfter = await assetStore.getAssetAsync('house-environment-and-tree');
      const johnAfter = await assetStore.getAssetAsync('john');
      assert.strictEqual(houseAfter?.sourceHtmlHash, houseAssetBefore?.sourceHtmlHash);
      assert.strictEqual(johnAfter?.sourceHtmlHash, johnAssetBefore?.sourceHtmlHash);
    });

    await runTest('4. MP4 render -> poll -> HEAD -> repeatable GET + HTTP Range -> ffprobe & frame luminance verification', async () => {
      const nightLighting = buildPresetLightingSpec('night');
      const startRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: 'mp4',
          aspectRatio: '16:9',
          fps: 20,
          lighting: nightLighting,
        }),
      });
      assert.strictEqual(startRes.status, 201);
      const startData = (await startRes.json()) as any;
      const jobId = startData.job?.id;
      assert.ok(jobId, 'Expected render job id');

      const completedJob = await pollRenderCompletion(jobId);
      assert.strictEqual(completedJob.status, 'completed', `Job failed: ${completedJob.error || completedJob.fallbackReason}`);
      assert.strictEqual(completedJob.progress, 100);
      assert.strictEqual(completedJob.actualFormat, 'mp4');

      const downloadPath = `/api/scenes/${encodeURIComponent(sharedSceneId)}/video-download?jobId=${encodeURIComponent(jobId)}`;
      const headRes = await fetch(`${BASE_URL}${downloadPath}`, { method: 'HEAD' });
      assert.strictEqual(headRes.status, 200);
      assert.strictEqual(headRes.headers.get('content-type'), 'video/mp4');
      assert.strictEqual(headRes.headers.get('accept-ranges'), 'bytes');
      const headLength = Number(headRes.headers.get('content-length'));
      assert.ok(headLength > 5000, `Expected non-empty MP4 > 5KB, got ${headLength}`);
      const disp = headRes.headers.get('content-disposition') || '';
      assert.ok(disp.includes('attachment; filename="') && disp.endsWith('.mp4"'), `Unexpected Content-Disposition: ${disp}`);
      assert.ok(disp.toLowerCase().includes('house_john_lighting'), `Expected scene title in filename: ${disp}`);

      // Full GET #1
      const get1 = await fetch(`${BASE_URL}${downloadPath}`);
      assert.strictEqual(get1.status, 200);
      const buf1 = Buffer.from(await get1.arrayBuffer());
      assert.strictEqual(buf1.length, headLength);
      assert.strictEqual(buf1.subarray(4, 8).toString('ascii'), 'ftyp', 'Expected valid MP4 ftyp header');

      // Full GET #2 (repeatable download check)
      const get2 = await fetch(`${BASE_URL}${downloadPath}`);
      assert.strictEqual(get2.status, 200);
      const buf2 = Buffer.from(await get2.arrayBuffer());
      assert.strictEqual(buf2.length, buf1.length);

      // HTTP Range 206 Partial Content check
      const rangeRes = await fetch(`${BASE_URL}${downloadPath}`, {
        headers: { Range: 'bytes=0-1023' },
      });
      assert.strictEqual(rangeRes.status, 206);
      assert.strictEqual(rangeRes.headers.get('content-range'), `bytes 0-1023/${headLength}`);
      const rangeBuf = Buffer.from(await rangeRes.arrayBuffer());
      assert.strictEqual(rangeBuf.length, 1024);
      assert.ok(rangeBuf.equals(buf1.subarray(0, 1024)));

      // Verify stream metadata via ffprobe & confirm Night darkness in rendered MP4 frame
      const tmpMp4 = path.join(os.tmpdir(), `nch-verify-${Date.now()}.mp4`);
      const tmpRawFrame = path.join(os.tmpdir(), `nch-verify-frame-${Date.now()}.rgba`);
      tempFiles.push(tmpMp4, tmpRawFrame);
      fs.writeFileSync(tmpMp4, buf1);

      const { stdout: probeStdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'format=format_name,duration:stream=codec_type,codec_name,width,height',
        '-of', 'json',
        tmpMp4,
      ]);
      const probe = JSON.parse(probeStdout);
      const videoStream = probe.streams.find((s: any) => s.codec_type === 'video');
      assert.ok(videoStream, 'MP4 must contain a video stream');
      assert.strictEqual(videoStream.codec_name, 'h264');
      assert.strictEqual(videoStream.width, 1280);
      assert.strictEqual(videoStream.height, 720);

      await execFileAsync('ffmpeg', [
        '-y',
        '-ss', '0.5',
        '-i', tmpMp4,
        '-vframes', '1',
        '-s', '160x90',
        '-f', 'rawvideo',
        '-pix_fmt', 'rgba',
        tmpRawFrame,
      ]);
      const mp4FrameBytes = fs.readFileSync(tmpRawFrame);
      const mp4Luma = measureMeanLuminance(mp4FrameBytes);
      console.log(`    Rendered Night MP4 -> size=${headLength} bytes, file=${disp}, frameLuma=${mp4Luma.toFixed(1)}`);
      assert.ok(mp4Luma < 58, `Rendered Night MP4 frame should be genuinely dark (<58 luma), got ${mp4Luma.toFixed(1)}`);
    });

    await runTest('5. WebM render -> poll -> HEAD -> GET -> ffprobe VP8/VP9 720x720 check', async () => {
      const startRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: 'webm',
          aspectRatio: '1:1',
          fps: 20,
          lighting: buildPresetLightingSpec('daylight'),
        }),
      });
      assert.strictEqual(startRes.status, 201);
      const { job } = (await startRes.json()) as any;
      const completed = await pollRenderCompletion(job.id);
      assert.strictEqual(completed.status, 'completed', `WebM job failed: ${completed.error || completed.fallbackReason}`);
      assert.strictEqual(completed.actualFormat, 'webm');

      const dlUrl = `${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/video-download?jobId=${encodeURIComponent(job.id)}`;
      const headRes = await fetch(dlUrl, { method: 'HEAD' });
      assert.strictEqual(headRes.status, 200);
      assert.strictEqual(headRes.headers.get('content-type'), 'video/webm');

      const getRes = await fetch(dlUrl);
      assert.strictEqual(getRes.status, 200);
      const buf = Buffer.from(await getRes.arrayBuffer());
      assert.ok(buf.length > 4000);
      // EBML magic bytes for WebM/Matroska
      assert.strictEqual(buf[0], 0x1a);
      assert.strictEqual(buf[1], 0x45);
      assert.strictEqual(buf[2], 0xdf);
      assert.strictEqual(buf[3], 0xa3);

      const tmpWebm = path.join(os.tmpdir(), `nch-verify-${Date.now()}.webm`);
      tempFiles.push(tmpWebm);
      fs.writeFileSync(tmpWebm, buf);

      const { stdout: probeStdout } = await execFileAsync('ffprobe', [
        '-v', 'error',
        '-show_entries', 'stream=codec_type,codec_name,width,height',
        '-of', 'json',
        tmpWebm,
      ]);
      const probe = JSON.parse(probeStdout);
      const videoStream = probe.streams.find((s: any) => s.codec_type === 'video');
      assert.ok(videoStream);
      assert.ok(videoStream.codec_name === 'vp8' || videoStream.codec_name === 'vp9');
      assert.strictEqual(videoStream.width, 1080);
      assert.strictEqual(videoStream.height, 1080);
    });

    await runTest('6. Render failure state prevents download (409) & subsequent Retry completes cleanly', async () => {
      const failRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: 'mp4',
          aspectRatio: '16:9',
          simulateFailure: true,
        }),
      });
      assert.strictEqual(failRes.status, 201);
      const failData = (await failRes.json()) as any;
      assert.strictEqual(failData.job.status, 'failed');
      assert.ok(typeof failData.job.error === 'string' && failData.job.error.length > 0);

      const headFailed = await fetch(
        `${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/video-download?jobId=${encodeURIComponent(failData.job.id)}`,
        { method: 'HEAD' }
      );
      assert.strictEqual(headFailed.status, 409);

      // Retry without failure flag
      const retryRes = await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/render-video`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          format: 'mp4',
          aspectRatio: '16:9',
          lighting: buildPresetLightingSpec('sunset'),
        }),
      });
      assert.strictEqual(retryRes.status, 201);
      const retryData = (await retryRes.json()) as any;
      const completed = await pollRenderCompletion(retryData.job.id);
      assert.strictEqual(completed.status, 'completed');
      const headRetry = await fetch(
        `${BASE_URL}/api/scenes/${encodeURIComponent(sharedSceneId)}/video-download?jobId=${encodeURIComponent(retryData.job.id)}`,
        { method: 'HEAD' }
      );
      assert.strictEqual(headRetry.status, 200);
    });
  } finally {
    try {
      await mcpClient.close();
    } catch {}
    for (const id of createdSceneIds) {
      try {
        await fetch(`${BASE_URL}/api/scenes/${encodeURIComponent(id)}`, { method: 'DELETE' });
      } catch {}
    }
    for (const f of tempFiles) {
      try {
        if (fs.existsSync(f)) fs.unlinkSync(f);
      } catch {}
    }
  }

  console.log(`\nLighting & Video Upgrade Tests Completed: ${passed} passed, ${failed} failed.`);
  process.exit(failed > 0 ? 1 : 0);
}

runTests().catch((err) => {
  console.error('Fatal test failure:', err);
  process.exit(1);
});
