/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SceneEngine } from '../engine/SceneEngine';
import { audioSynthesizer } from '../engine/audioSynthesizer';

export interface VideoRecordingOptions {
  fps?: number;
  format?: 'webm' | 'mp4';
  aspectRatio?: '16:9' | '9:16' | '1:1';
  onProgress?: (progress: { currentSec: number; totalSec: number; percent: number }) => void;
}

export interface VideoRecordingResult {
  blob: Blob;
  url: string;
  requestedFormat: 'webm' | 'mp4';
  format: 'webm' | 'mp4';
  fallbackReason?: string;
  aspectRatio: string;
  resolution: { width: number; height: number };
  duration: number;
  sizeBytes: number;
  sizeFormatted: string;
  fileName: string;
}

export class VideoRecorder {
  private mediaRecorder: MediaRecorder | null = null;
  private recordedChunks: Blob[] = [];
  private isRecording: boolean = false;

  public async recordScene(
    engine: SceneEngine,
    durationSec: number,
    options: VideoRecordingOptions = {}
  ): Promise<VideoRecordingResult> {
    if (this.isRecording) {
      throw new Error('Recording already in progress');
    }

    const fps = Math.max(15, Math.min(options.fps || 30, 60));
    const requestedFormat = options.format === 'mp4' ? 'mp4' : 'webm';
    const aspectRatio = options.aspectRatio || '16:9';

    let targetWidth = 1280;
    let targetHeight = 720;
    if (aspectRatio === '9:16') {
      targetWidth = 720;
      targetHeight = 1280;
    } else if (aspectRatio === '1:1') {
      targetWidth = 1080;
      targetHeight = 1080;
    }

    // 1. Determine best supported mimeType
    let mimeType = 'video/webm';
    let chosenFormat: 'webm' | 'mp4' = 'webm';
    let fallbackReason: string | undefined;

    if (
      requestedFormat === 'mp4' &&
      typeof MediaRecorder !== 'undefined' &&
      MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2')
    ) {
      mimeType = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
      chosenFormat = 'mp4';
    } else if (
      requestedFormat === 'mp4' &&
      typeof MediaRecorder !== 'undefined' &&
      MediaRecorder.isTypeSupported('video/mp4')
    ) {
      mimeType = 'video/mp4';
      chosenFormat = 'mp4';
    } else {
      if (requestedFormat === 'mp4') {
        fallbackReason =
          'Browser MediaRecorder does not support native MP4 encoding; captured WebM (VP9/VP8) instead.';
      }
      if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
        mimeType = 'video/webm;codecs=vp9,opus';
      } else if (typeof MediaRecorder !== 'undefined' && MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
        mimeType = 'video/webm;codecs=vp8,opus';
      } else {
        mimeType = 'video/webm';
      }
      chosenFormat = 'webm';
    }

    // 2. Temporarily configure renderer & camera aspect to requested export resolution
    const canvas = engine.renderer.domElement;
    const prevWidth = canvas.clientWidth || 800;
    const prevHeight = canvas.clientHeight || 500;
    const prevPixelRatio = engine.renderer.getPixelRatio();

    engine.renderer.setPixelRatio(1);
    engine.renderer.setSize(targetWidth, targetHeight, false);
    engine.camera.aspect = targetWidth / targetHeight;
    engine.camera.updateProjectionMatrix();

    // 3. Prepare canvas stream & audio track
    const canvasStream = canvas.captureStream(fps);
    const audioTrack = audioSynthesizer.getAudioStream();
    if (audioTrack) {
      canvasStream.addTrack(audioTrack);
    }

    // 4. Initialize MediaRecorder
    this.recordedChunks = [];
    this.isRecording = true;

    const restoreCanvas = () => {
      engine.renderer.setPixelRatio(prevPixelRatio);
      engine.renderer.setSize(prevWidth, prevHeight, false);
      engine.camera.aspect = prevWidth / Math.max(1, prevHeight);
      engine.camera.updateProjectionMatrix();
    };

    return new Promise<VideoRecordingResult>((resolve, reject) => {
      try {
        this.mediaRecorder = new MediaRecorder(canvasStream, {
          mimeType,
          videoBitsPerSecond: 6000000,
        });

        this.mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            this.recordedChunks.push(event.data);
          }
        };

        this.mediaRecorder.onstop = () => {
          this.isRecording = false;
          restoreCanvas();

          const blob = new Blob(this.recordedChunks, { type: mimeType });
          const url = URL.createObjectURL(blob);
          const sizeBytes = blob.size;
          const sizeFormatted =
            sizeBytes > 1024 * 1024
              ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
              : `${(sizeBytes / 1024).toFixed(1)} KB`;

          const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const fileName = `threejs-mcp-${timestamp}.${chosenFormat}`;

          resolve({
            blob,
            url,
            requestedFormat,
            format: chosenFormat,
            fallbackReason,
            aspectRatio,
            resolution: { width: targetWidth, height: targetHeight },
            duration: durationSec,
            sizeBytes,
            sizeFormatted,
            fileName,
          });
        };

        this.mediaRecorder.onerror = (e) => {
          this.isRecording = false;
          restoreCanvas();
          reject(new Error(`MediaRecorder error: ${(e as any).error || 'Unknown'}`));
        };

        // 5. Run deterministic recording from t=0
        engine.seek(0);
        engine.play();
        this.mediaRecorder.start(100);

        const startTime = performance.now();
        const intervalId = window.setInterval(() => {
          const elapsed = (performance.now() - startTime) / 1000;
          const progressPercent = Math.min(100, Math.round((elapsed / durationSec) * 100));

          if (options.onProgress) {
            options.onProgress({
              currentSec: Math.min(elapsed, durationSec),
              totalSec: durationSec,
              percent: progressPercent,
            });
          }

          if (elapsed >= durationSec) {
            clearInterval(intervalId);
            if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
              this.mediaRecorder.stop();
            }
          }
        }, 100);
      } catch (err: any) {
        this.isRecording = false;
        restoreCanvas();
        reject(err);
      }
    });
  }

  public stopRecording() {
    if (this.mediaRecorder && this.mediaRecorder.state !== 'inactive') {
      this.mediaRecorder.stop();
      this.isRecording = false;
    }
  }

  public getIsRecording(): boolean {
    return this.isRecording;
  }
}

export const videoRecorder = new VideoRecorder();
