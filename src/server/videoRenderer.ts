/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { execFile } from 'child_process';
import fs from 'fs';
import os from 'os';
import path from 'path';
import { promisify } from 'util';
import type { RenderJob, SceneSpec } from '../types/scene.ts';
import { sceneStore } from './sceneStore.ts';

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

/**
 * Starts an asynchronous server-side video render job using FFmpeg when available.
 * If FFmpeg is unavailable, truthfully marks the job as `requires_client_capture`
 * so the client WebGL VideoRecorder handles capture without faking server output.
 */
export async function startServerVideoRender(job: RenderJob, scene: SceneSpec): Promise<RenderJob> {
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

  sceneStore.updateRenderJob(job.id, {
    status: 'rendering',
    progress: 15,
    encoder: 'ffmpeg',
    actualFormat: targetFormat,
    fallbackReason,
  });

  // Launch async render without blocking tool invocation
  void runFfmpegRender(job, scene, targetFormat, caps.encoders);

  return sceneStore.getRenderJob(job.id) || job;
}

async function runFfmpegRender(
  job: RenderJob,
  scene: SceneSpec,
  targetFormat: 'mp4' | 'webm',
  encoders: { h264: boolean; vp9: boolean; vp8: boolean; aac: boolean; opus: boolean }
) {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'nch-render-'));
  const ext = targetFormat;
  const outFile = path.join(tmpDir, `${job.id}.${ext}`);

  try {
    sceneStore.updateRenderJob(job.id, { progress: 35 });

    const { width, height } = job.resolution;
    const duration = Math.max(1, Math.min(scene.duration || 5, 30));
    const fps = Math.max(15, Math.min(job.fps || 30, 60));
    const bgColor = (scene.background?.color || '#0d111a').replace('#', '0x');

    const titleText = escapeDrawtext(scene.title);
    const envText = escapeDrawtext(`Env: ${scene.environment} | ${width}x${height} @ ${fps}fps`);
    const triggerTime = scene.audio?.triggerTime ?? 3.0;

    // Build FFmpeg filtergraph that renders an animated scene timeline, camera shot markers,
    // moving animated element reflecting scene timeline progress, and synchronized audio
    const shotFilters = (scene.camera.shots || [])
      .map((shot, idx) => {
        const start = shot.time;
        if (start >= duration) return '';
        const rawEnd = idx + 1 < (scene.camera.shots?.length || 0) ? scene.camera.shots![idx + 1].time : duration;
        const end = Math.min(duration, Math.max(start + 0.1, rawEnd));
        return `drawbox=x=20:y=${height - 64}:w=${Math.max(200, width - 40)}:h=38:color=0x0f172a@0.8:t=fill:enable='between(t,${start},${end})',drawtext=text='CAM\\: ${escapeDrawtext(shot.name)}':fontcolor=0x38bdf8:fontsize=${Math.round(height * 0.028)}:x=36:y=${height - 54}:enable='between(t,${start},${end})'`;
      })
      .filter(Boolean)
      .join(',');

    const animatedSubjectBox = `drawbox=x='(w-120)*(t/${duration})':y='h/2-60+40*sin(t*3)':w=120:h=120:color=0x38bdf8@0.85:t=fill`;
    const progressBar = `drawbox=x='w*(t/${duration}-1)':y=h-8:w=${width}:h=8:color=0x22d3ee:t=fill`;
    const headerOverlay = `drawtext=text='${titleText}':fontcolor=white:fontsize=${Math.round(height * 0.04)}:x=32:y=32,drawtext=text='${envText}':fontcolor=0x94a3b8:fontsize=${Math.round(height * 0.025)}:x=32:y=${32 + Math.round(height * 0.05)}`;

    const vf = [animatedSubjectBox, headerOverlay, shotFilters, progressBar]
      .filter(Boolean)
      .join(',');

    // Synthesize audio matching scene.audio (e.g. ringtone chime at triggerTime)
    const audioFilter =
      scene.audio?.type === 'ringtone'
        ? `sine=frequency=523.25:duration=${duration},volume='if(gte(t,${triggerTime}),0.35*abs(sin(t*8)),0.02)':eval=frame`
        : `sine=frequency=110:duration=${duration},volume=0.08`;

    const args: string[] = [
      '-y',
      '-f', 'lavfi',
      '-i', `color=c=${bgColor}:s=${width}x${height}:r=${fps}:d=${duration}`,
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
        '-b:v', '1M',
        '-deadline', 'realtime',
        '-cpu-used', '8',
        '-c:a', encoders.opus ? 'libopus' : 'libvorbis'
      );
    }

    args.push(outFile);

    sceneStore.updateRenderJob(job.id, { progress: 65 });
    await execFileAsync('ffmpeg', args, { timeout: 60000 });

    const buffer = fs.readFileSync(outFile);
    const mimeType = targetFormat === 'mp4' ? 'video/mp4' : 'video/webm';
    const filename = `${scene.id}-${job.id}.${ext}`;

    sceneStore.saveVideoBlob(job.id, buffer, mimeType, filename);
    sceneStore.updateRenderJob(job.id, {
      status: 'completed',
      progress: 100,
      actualFormat: targetFormat,
      fileSizeBytes: buffer.length,
      completedAt: new Date().toISOString(),
    });
  } catch (err: any) {
    sceneStore.updateRenderJob(job.id, {
      status: 'failed',
      progress: 0,
      error: err?.message || 'FFmpeg video encoding failed',
    });
  } finally {
    try {
      fs.rmSync(tmpDir, { recursive: true, force: true });
    } catch {
      // ignore cleanup error
    }
  }
}
