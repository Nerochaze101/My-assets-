/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile, spawn } from 'child_process';
import fs from 'fs';
import path from 'path';
import { promisify } from 'util';
import type { LightingOverrideSpec, RenderJob, SceneSpec } from '../types/scene.ts';
import { buildVideoDownloadFilename, RENDER_CACHE_DIR, sceneStore } from './sceneStore.ts';
import { ThreeSoftwareSceneRenderer } from './threeSoftwareRasterizer.ts';
import { normalizeLightingSpec } from '../engine/lightingPresets.ts';

const execFileAsync = promisify(execFile);

let cachedFfmpegAvailable: boolean | null = null;
let cachedEncoders: { h264: boolean; vp9: boolean; vp8: boolean; aac: boolean; opus: boolean } | null = null;

export async function checkFfmpegCapabilities() {
  if (cachedFfmpegAvailable !== null && cachedEncoders !== null) {
    return { available: cachedFfmpegAvailable, encoders: cachedEncoders };
  }

  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-encoders'], { timeout: 3000 });
    cachedFfmpegAvailable = true;
    cachedEncoders = {
      h264: stdout.includes('libx264'),
      vp9: stdout.includes('libvpx-vp9'),
      vp8: stdout.includes('libvpx'),
      aac: stdout.includes(' aac '),
      opus: stdout.includes('libopus'),
    };
  } catch {
    cachedFfmpegAvailable = false;
    cachedEncoders = { h264: false, vp9: false, vp8: false, aac: false, opus: false };
  }

  return { available: cachedFfmpegAvailable, encoders: cachedEncoders };
}

function escapeDrawtext(text: string): string {
  return text
    .replace(/\\/g, '\\\\')
    .replace(/:/g, '\\:')
    .replace(/'/g, "\\'")
    .replace(/%/g, '\\%')
    .slice(0, 64);
}

export interface ServerRenderOptions {
  lighting?: Partial<LightingOverrideSpec>;
  simulateFailure?: boolean;
}

/**
 * Starts an asynchronous server-side video render job using FFmpeg + headless Three.js 3D rasterizer.
 * Streams frames to disk in RENDER_CACHE_DIR and supports both MP4 (H.264/AAC) and WebM (VP8/VP9/Opus).
 */
export async function startServerVideoRender(
  job: RenderJob,
  scene: SceneSpec,
  options?: ServerRenderOptions
): Promise<RenderJob> {
  if (options?.simulateFailure) {
    const updated = sceneStore.updateRenderJob(job.id, {
      status: 'failed',
      progress: 0,
      encoder: 'ffmpeg',
      error: 'Simulated encoder failure triggered for retry verification.',
    });
    return updated || job;
  }

  const caps = await checkFfmpegCapabilities();

  if (!caps.available) {
    const updated = sceneStore.updateRenderJob(job.id, {
      status: 'requires_client_capture',
      progress: 0,
      encoder: 'none',
      fallbackReason:
        'Server-side FFmpeg encoder is not installed in this environment. Open the interactive preview URL (?autoRecord=true) to capture actual WebGL frames in the browser via MediaRecorder.',
    });
    return updated || job;
  }

  // Decide target format and check encoder support
  let targetFormat: 'mp4' | 'webm' = job.format;
  let fallbackReason: string | undefined;

  if (targetFormat === 'mp4' && !caps.encoders.h264) {
    if (caps.encoders.vp8 || caps.encoders.vp9) {
      targetFormat = 'webm';
      fallbackReason = 'libx264 (MP4) encoder is unavailable on this host; fell back to WebM (VP8/VP9).';
    } else {
      const updated = sceneStore.updateRenderJob(job.id, {
        status: 'failed',
        progress: 0,
        encoder: 'ffmpeg',
        error: 'Neither H.264 (MP4) nor VP8/VP9 (WebM) encoders are available in FFmpeg.',
      });
      return updated || job;
    }
  }

  const hasImported = Boolean(
    scene.characterAsset ||
      scene.environmentAsset ||
      scene.characterAssetIds?.length ||
      scene.supportingCharacters?.length
  );
  const renderScene: SceneSpec = options?.lighting
    ? {
        ...scene,
        lighting: normalizeLightingSpec(
          { ...(scene.lighting || {}), ...options.lighting },
          scene.environment,
          hasImported
        ),
      }
    : scene;

  sceneStore.updateRenderJob(job.id, {
    status: 'rendering',
    progress: 10,
    encoder: 'ffmpeg',
    actualFormat: targetFormat,
    fallbackReason,
  });

  // Launch async 3D render without blocking tool invocation
  void runFfmpegRender(job, renderScene, targetFormat, caps.encoders);

  return sceneStore.getRenderJob(job.id) || job;
}

async function runFfmpegRender(
  job: RenderJob,
  scene: SceneSpec,
  targetFormat: 'mp4' | 'webm',
  encoders: { h264: boolean; vp9: boolean; vp8: boolean; aac: boolean; opus: boolean }
) {
  fs.mkdirSync(RENDER_CACHE_DIR, { recursive: true });
  const ext = targetFormat;
  const outFile = path.join(RENDER_CACHE_DIR, `${job.id}.${ext}`);
  let rasterizer: ThreeSoftwareSceneRenderer | null = null;

  try {
    sceneStore.updateRenderJob(job.id, { progress: 18 });

    const { width, height } = job.resolution;
    const duration = Math.max(1, Math.min(scene.duration || 5, 30));
    const fps = Math.max(15, Math.min(job.fps || 30, 60));
    const renderFps = Math.min(fps, 20);

    // Compute balanced internal 3D raster dimensions (even width/height) and upscale cleanly via FFmpeg
    const scaleDown = Math.max(1, Math.max(width / 480, height / 480));
    const renderW = Math.max(240, Math.round(width / scaleDown / 2) * 2);
    const renderH = Math.max(240, Math.round(height / scaleDown / 2) * 2);
    const totalFrames = Math.max(1, Math.round(duration * renderFps));

    const resolvedAssets = await sceneStore.resolveSceneAssetsAsync(scene);
    rasterizer = await ThreeSoftwareSceneRenderer.create(scene, renderW, renderH, {
      character: resolvedAssets.character,
      environment: resolvedAssets.environment,
      supportingCharacters: resolvedAssets.supportingCharacters,
      vehicles: resolvedAssets.vehicles,
    });

    const titleText = escapeDrawtext(scene.title);
    const triggerTime = scene.audio?.triggerTime ?? 3.0;
    const progressBar = `drawbox=x='w*(t/${duration}-1)':y=h-6:w=${width}:h=6:color=0x22d3ee:t=fill`;
    const headerOverlay = `drawtext=text='${titleText}':fontcolor=white@0.85:fontsize=${Math.round(height * 0.032)}:x=24:y=22`;
    const vf = `scale=${width}:${height}:flags=bicubic,${headerOverlay},${progressBar}`;

    // Synthesize audio matching scene.audio
    const audioFilter =
      scene.audio?.type === 'ringtone'
        ? `sine=frequency=523.25:duration=${duration},volume='if(gte(t,${triggerTime}),0.35*abs(sin(t*8)),0.02)':eval=frame`
        : `sine=frequency=110:duration=${duration},volume=0.08`;

    const args: string[] = [
      '-y',
      '-f', 'rawvideo',
      '-pixel_format', 'rgba',
      '-video_size', `${renderW}x${renderH}`,
      '-framerate', String(renderFps),
      '-i', 'pipe:0',
      '-f', 'lavfi',
      '-i', audioFilter,
      '-vf', vf,
      '-r', String(fps),
      '-t', String(duration),
    ];

    if (targetFormat === 'mp4') {
      args.push(
        '-c:v', 'libx264',
        '-preset', 'ultrafast',
        '-pix_fmt', 'yuv420p',
        '-c:a', encoders.aac ? 'aac' : 'mp3',
        '-movflags', '+faststart'
      );
    } else {
      args.push(
        '-c:v', encoders.vp8 ? 'libvpx' : 'libvpx-vp9',
        '-pix_fmt', 'yuv420p',
        '-b:v', '1200k',
        '-deadline', 'realtime',
        '-cpu-used', '8',
        '-c:a', encoders.opus ? 'libopus' : 'libvorbis'
      );
    }

    args.push(outFile);

    await new Promise<void>((resolve, reject) => {
      const ff = spawn('ffmpeg', args, { stdio: ['pipe', 'ignore', 'pipe'] });
      let stderrTail = '';
      let finished = false;
      ff.stderr.on('data', (chunk: Buffer) => {
        stderrTail = (stderrTail + chunk.toString()).slice(-1500);
      });
      ff.stdin.on('error', (err: NodeJS.ErrnoException) => {
        if (err.code !== 'EPIPE' && !finished) {
          finished = true;
          reject(err);
        }
      });
      ff.on('error', (err) => {
        if (!finished) {
          finished = true;
          reject(err);
        }
      });
      ff.on('close', (code) => {
        if (finished) return;
        finished = true;
        if (code === 0) resolve();
        else reject(new Error(`FFmpeg exited with code ${code}: ${stderrTail}`));
      });

      const dt = 1 / renderFps;
      let frameIdx = 0;

      const writeNext = () => {
        try {
          if (finished || ff.stdin.destroyed || ff.stdin.writableEnded) return;
          if (frameIdx >= totalFrames) {
            ff.stdin.end();
            return;
          }

          const t = (frameIdx / totalFrames) * duration;
          const frameBytes = rasterizer!.renderFrame(t, dt, frameIdx);
          frameIdx += 1;

          if (frameIdx % Math.max(1, Math.floor(totalFrames / 8)) === 0) {
            const pct = 20 + Math.round((frameIdx / totalFrames) * 70);
            sceneStore.updateRenderJob(job.id, { progress: Math.min(92, pct) });
          }

          const canContinue = ff.stdin.write(frameBytes);
          if (canContinue) {
            setImmediate(writeNext);
          } else {
            ff.stdin.once('drain', writeNext);
          }
        } catch (err) {
          if (!finished) {
            finished = true;
            try { ff.kill('SIGKILL'); } catch {}
            reject(err);
          }
        }
      };

      setImmediate(writeNext);
    });

    const stat = fs.statSync(outFile);
    if (!stat.isFile() || stat.size <= 0) {
      throw new Error('Rendered video file is missing or empty.');
    }
    const mimeType = targetFormat === 'mp4' ? 'video/mp4' : 'video/webm';
    const filename = buildVideoDownloadFilename(scene.title, ext);

    sceneStore.saveVideoFile(job.id, outFile, mimeType, filename, stat.size);
    sceneStore.updateRenderJob(job.id, {
      status: 'completed',
      progress: 100,
      actualFormat: targetFormat,
      fileSizeBytes: stat.size,
      completedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    try {
      fs.rmSync(outFile, { force: true });
    } catch {
      // ignore partial file cleanup error
    }
    sceneStore.updateRenderJob(job.id, {
      status: 'failed',
      progress: 0,
      error: err?.message || 'FFmpeg 3D video encoding failed',
    });
  } finally {
    if (rasterizer) {
      rasterizer.dispose();
      rasterizer = null;
    }
  }
}
