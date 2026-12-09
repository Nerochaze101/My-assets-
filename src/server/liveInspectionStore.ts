/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SceneSpec } from '../types/scene.ts';

export interface InspectionIssue {
  id: string;
  timestamp: number;
  formattedTime: string;
  frameNumber: number;
  character: string;
  animationClip: string;
  severity: 'low' | 'medium' | 'high' | 'critical';
  screenshot: string; // base64 JPEG
  previousFrame?: string;
  subsequentFrame?: string;
  skeletalData?: any;
  runtimeErrors?: string[];
  confidence: number;
  explanation: string;
  status: 'detected' | 'inspecting' | 'repairing' | 'verified_fixed' | 'regression';
}

export interface LivePreviewState {
  sceneId: string;
  isPlaying: boolean;
  currentTime: number;
  duration: number;
  fps: number;
  frameCount: number;
  activeCamera: string;
  activeCharacter: string;
  activeAnimation: string;
  profile: 'light' | 'balanced' | 'intensive';
  isMonitoring: boolean;
  status: 'Connected' | 'Monitoring' | 'Monitoring Paused' | 'Issue Detected' | 'Assistant Inspecting' | 'Repairing' | 'Verification';
  recentFrames: Array<{ timestamp: number; frameNumber: number; dataUrl: string }>;
  issues: InspectionIssue[];
  consoleErrors: string[];
  transactions: Array<{ id: string; timestamp: number; description: string; originalSpec: any; modifiedSpec: any }>;
}

class LiveInspectionStore {
  private states = new Map<string, LivePreviewState>();
  private frameBuffers = new Map<string, Array<{ timestamp: number; frameNumber: number; dataUrl: string }>>();
  private maxBufferSize = 60; // rolling buffer of 60 recent frames

  public getState(sceneId: string): LivePreviewState {
    let state = this.states.get(sceneId);
    if (!state) {
      state = {
        sceneId,
        isPlaying: true,
        currentTime: 0,
        duration: 8,
        fps: 30,
        frameCount: 0,
        activeCamera: 'Master Wide',
        activeCharacter: 'Hero Subject',
        activeAnimation: 'Idle',
        profile: 'balanced',
        isMonitoring: true,
        status: 'Monitoring',
        recentFrames: [],
        issues: [],
        consoleErrors: [],
        transactions: [],
      };
      this.states.set(sceneId, state);
    }
    return state;
  }

  public updateState(sceneId: string, partial: Partial<LivePreviewState>): LivePreviewState {
    const state = this.getState(sceneId);
    Object.assign(state, partial);
    this.states.set(sceneId, state);
    return state;
  }

  public pushFrame(sceneId: string, timestamp: number, frameNumber: number, dataUrl: string) {
    let buf = this.frameBuffers.get(sceneId);
    if (!buf) {
      buf = [];
      this.frameBuffers.set(sceneId, buf);
    }
    buf.push({ timestamp, frameNumber, dataUrl });
    if (buf.length > this.maxBufferSize) {
      buf.shift();
    }
    const state = this.getState(sceneId);
    state.recentFrames = [...buf];
  }

  public getRecentFrames(sceneId: string, count = 10) {
    const buf = this.frameBuffers.get(sceneId) || [];
    return buf.slice(-count);
  }

  public getFrameAtTime(sceneId: string, targetTime: number) {
    const buf = this.frameBuffers.get(sceneId) || [];
    if (buf.length === 0) return null;
    let closest = buf[0];
    let minDiff = Math.abs(closest.timestamp - targetTime);
    for (const f of buf) {
      const diff = Math.abs(f.timestamp - targetTime);
      if (diff < minDiff) {
        minDiff = diff;
        closest = f;
      }
    }
    return closest;
  }

  public addIssue(sceneId: string, issue: Omit<InspectionIssue, 'id' | 'formattedTime'>): InspectionIssue {
    const state = this.getState(sceneId);
    const id = `issue-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const mins = Math.floor(issue.timestamp / 60);
    const secs = issue.timestamp % 60;
    const millis = Math.round((secs % 1) * 1000);
    const formattedTime = `${String(mins).padStart(2, '0')}:${String(Math.floor(secs)).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;

    const fullIssue: InspectionIssue = {
      ...issue,
      id,
      formattedTime,
    };

    state.issues.unshift(fullIssue);
    if (state.issues.length > 50) state.issues.pop();
    state.status = 'Issue Detected';
    return fullIssue;
  }

  public recordTransaction(sceneId: string, description: string, originalSpec: any, modifiedSpec: any) {
    const state = this.getState(sceneId);
    const id = `tx-${Date.now().toString(36)}`;
    state.transactions.unshift({
      id,
      timestamp: Date.now(),
      description,
      originalSpec: JSON.parse(JSON.stringify(originalSpec)),
      modifiedSpec: JSON.parse(JSON.stringify(modifiedSpec)),
    });
    if (state.transactions.length > 20) state.transactions.pop();
    return id;
  }

  public rollbackTransaction(sceneId: string, txId: string) {
    const state = this.getState(sceneId);
    const idx = state.transactions.findIndex((t) => t.id === txId);
    if (idx === -1) return null;
    const tx = state.transactions[idx];
    state.transactions.splice(idx, 1);
    return tx.originalSpec;
  }
}

export const liveInspectionStore = new LiveInspectionStore();
