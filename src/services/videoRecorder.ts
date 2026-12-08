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
  format: 'webm' | 'mp4';
  aspectRatio: string;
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

    const fps = options.fps || 30;
    const requestedFormat = options.format || 'webm';
    const aspectRatio = options.aspectRatio || '16:9';

    // 1. Determine best supported mimeType
    let mimeType = 'video/webm;codecs=vp9,opus';
    let chosenFormat: 'webm' | 'mp4' = 'webm';

    if (requestedFormat === 'mp4' && MediaRecorder.isTypeSupported('video/mp4;codecs=avc1.42E01E,mp4a.40.2')) {
      mimeType = 'video/mp4;codecs=avc1.42E01E,mp4a.40.2';
      chosenFormat = 'mp4';
    } else if (requestedFormat === 'mp4' && MediaRecorder.isTypeSupported('video/mp4')) {
      mimeType = 'video/mp4';
      chosenFormat = 'mp4';
    } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp9,opus')) {
      mimeType = 'video/webm;codecs=vp9,opus';
      chosenFormat = 'webm';
    } else if (MediaRecorder.isTypeSupported('video/webm;codecs=vp8,opus')) {
      mimeType = 'video/webm;codecs=vp8,opus';
      chosenFormat = 'webm';
    } else if (MediaRecorder.isTypeSupported('video/webm')) {
      mimeType = 'video/webm';
      chosenFormat = 'webm';
    }

    // 2. Prepare canvas stream
    const canvas = engine.renderer.domElement;
    const canvasStream = canvas.captureStream(fps);

    // 3. Attach audio stream from synthesizer if available
    const audioTrack = audioSynthesizer.getAudioStream();
    if (audioTrack) {
      canvasStream.addTrack(audioTrack);
    }

    // 4. Initialize MediaRecorder
    this.recordedChunks = [];
    this.isRecording = true;

    return new Promise<VideoRecordingResult>((resolve, reject) => {
      try {
        this.mediaRecorder = new MediaRecorder(canvasStream, {
          mimeType,
          videoBitsPerSecond: 8000000, // 8 Mbps high quality
        });

        this.mediaRecorder.ondataavailable = (event) => {
          if (event.data && event.data.size > 0) {
            this.recordedChunks.push(event.data);
          }
        };

        this.mediaRecorder.onstop = () => {
          this.isRecording = false;
          const blob = new Blob(this.recordedChunks, { type: mimeType });
          const url = URL.createObjectURL(blob);
          const sizeBytes = blob.size;
          const sizeFormatted = sizeBytes > 1024 * 1024
            ? `${(sizeBytes / (1024 * 1024)).toFixed(2)} MB`
            : `${(sizeBytes / 1024).toFixed(1)} KB`;

          const timestamp = new Date().toISOString().replace(/[:.]/g, '-').slice(0, 19);
          const fileName = `threejs-mcp-${timestamp}.${chosenFormat}`;

          resolve({
            blob,
            url,
            format: chosenFormat,
            aspectRatio,
            duration: durationSec,
            sizeBytes,
            sizeFormatted,
            fileName,
          });
        };

        this.mediaRecorder.onerror = (e) => {
          this.isRecording = false;
          reject(new Error(`MediaRecorder error: ${(e as any).error || 'Unknown'}`));
        };

        // 5. Run recording loop from t=0 to t=durationSec
        engine.seek(0);
        engine.play();
        this.mediaRecorder.start(100); // 100ms slice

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
