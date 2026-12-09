/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SceneEngine } from './SceneEngine';

export class LiveInspectionEngine {
  private engine: SceneEngine;
  private sceneId: string;
  private container: HTMLElement;
  private profile: 'light' | 'balanced' | 'intensive' = 'balanced';
  private isEnabled: boolean = true;
  private captureIntervalMs: number = 1000; // balanced default
  private timer: number = 0;
  private frameCounter: number = 0;
  private lastTelemetryPush: number = 0;

  constructor(engine: SceneEngine, sceneId: string, container: HTMLElement, profile: 'light' | 'balanced' | 'intensive' = 'balanced') {
    this.engine = engine;
    this.sceneId = sceneId;
    this.container = container;
    this.profile = profile;
    this.applyProfile(profile);

    if (this.isEnabled) {
      this.startMonitoring();
    }
  }

  public setProfile(profile: 'light' | 'balanced' | 'intensive') {
    this.profile = profile;
    this.applyProfile(profile);
  }

  private applyProfile(profile: 'light' | 'balanced' | 'intensive') {
    if (profile === 'light') {
      this.captureIntervalMs = 2500;
    } else if (profile === 'balanced') {
      this.captureIntervalMs = 1000;
    } else {
      this.captureIntervalMs = 400; // intensive
    }
  }

  public setEnabled(enabled: boolean) {
    this.isEnabled = enabled;
    if (enabled) {
      this.startMonitoring();
    } else {
      this.stopMonitoring();
    }
  }

  private startMonitoring() {
    if (this.timer) return;
    this.timer = window.setInterval(() => {
      this.captureAndSync();
    }, this.captureIntervalMs);
  }

  private stopMonitoring() {
    if (this.timer) {
      clearInterval(this.timer);
      this.timer = 0;
    }
  }

  private captureAndSync() {
    if (!this.isEnabled || !this.engine || !this.container) return;
    const canvas = this.container.querySelector('canvas');
    if (!canvas) return;

    try {
      this.frameCounter++;
      const dataUrl = canvas.toDataURL('image/jpeg', 0.65);
      const currentTime = (this.engine as any).currentTime || 0;
      const duration = (this.engine as any).currentSpec?.duration || 8;
      const fps = 30; // approx

      // Send telemetry and frame to backend
      const payload = {
        timestamp: currentTime,
        frameNumber: this.frameCounter,
        dataUrl,
        isPlaying: (this.engine as any).isPlaying ?? true,
        currentTime,
        duration,
        fps,
        profile: this.profile,
        status: 'Monitoring',
      };

      const now = Date.now();
      if (now - this.lastTelemetryPush > 800) {
        this.lastTelemetryPush = now;
        fetch(`/api/scenes/${encodeURIComponent(this.sceneId)}/live-telemetry`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        }).catch(() => {});
      }
    } catch {}
  }

  public dispose() {
    this.stopMonitoring();
  }
}
