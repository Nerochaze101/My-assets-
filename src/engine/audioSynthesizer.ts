/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { AudioSpec } from '../types/scene';

class AudioSynthesizer {
  private ctx: AudioContext | null = null;
  private streamDestination: MediaStreamAudioDestinationNode | null = null;
  private isMuted: boolean = false;

  private initContext() {
    if (!this.ctx && typeof window !== 'undefined') {
      const AudioCtx = window.AudioContext || (window as any).webkitAudioContext;
      if (AudioCtx) {
        this.ctx = new AudioCtx();
        this.streamDestination = this.ctx.createMediaStreamDestination();
      }
    }
    if (this.ctx && this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  public getAudioStream(): MediaStreamTrack | null {
    this.initContext();
    return this.streamDestination ? this.streamDestination.stream.getAudioTracks()[0] || null : null;
  }

  public setMuted(muted: boolean) {
    this.isMuted = muted;
  }

  public triggerSound(spec: AudioSpec) {
    if (this.isMuted) return;
    this.initContext();
    if (!this.ctx) return;

    const now = this.ctx.currentTime;

    switch (spec.type) {
      case 'ringtone':
        this.playModernRingtone(now);
        break;
      case 'ambient':
        this.playAmbientHum(now, spec.duration || 5);
        break;
      case 'sub_bass':
        this.playSubBass(now, spec.duration || 5);
        break;
      default:
        this.playBeep(now);
    }
  }

  private playModernRingtone(startTime: number) {
    if (!this.ctx) return;

    // Upbeat Marimba chime sequence (Notes: C5, E5, G5, B5, C6)
    const notes = [523.25, 659.25, 783.99, 987.77, 1046.5];
    const duration = 0.16;

    notes.forEach((freq, idx) => {
      const noteTime = startTime + idx * 0.14;
      const osc = this.ctx!.createOscillator();
      const gain = this.ctx!.createGain();

      osc.type = 'sine';
      osc.frequency.setValueAtTime(freq, noteTime);

      gain.gain.setValueAtTime(0.001, noteTime);
      gain.gain.exponentialRampToValueAtTime(0.25, noteTime + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.001, noteTime + duration);

      osc.connect(gain);
      gain.connect(this.ctx!.destination);
      if (this.streamDestination) gain.connect(this.streamDestination);

      osc.start(noteTime);
      osc.stop(noteTime + duration + 0.05);
    });

    // Vibration haptic hum
    const vibOsc = this.ctx.createOscillator();
    const vibGain = this.ctx.createGain();
    vibOsc.type = 'square';
    vibOsc.frequency.setValueAtTime(85, startTime);

    vibGain.gain.setValueAtTime(0.08, startTime);
    vibGain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.8);

    vibOsc.connect(vibGain);
    vibGain.connect(this.ctx.destination);
    if (this.streamDestination) vibGain.connect(this.streamDestination);

    vibOsc.start(startTime);
    vibOsc.stop(startTime + 0.85);
  }

  private playAmbientHum(startTime: number, duration: number) {
    if (!this.ctx) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();
    const filter = this.ctx.createBiquadFilter();

    osc.type = 'sawtooth';
    osc.frequency.setValueAtTime(55, startTime); // Low A1

    filter.type = 'lowpass';
    filter.frequency.setValueAtTime(220, startTime);

    gain.gain.setValueAtTime(0.01, startTime);
    gain.gain.linearRampToValueAtTime(0.12, startTime + 1.5);
    gain.gain.linearRampToValueAtTime(0.01, startTime + duration);

    osc.connect(filter);
    filter.connect(gain);
    gain.connect(this.ctx.destination);
    if (this.streamDestination) gain.connect(this.streamDestination);

    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  private playSubBass(startTime: number, duration: number) {
    if (!this.ctx) return;

    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(42, startTime);

    gain.gain.setValueAtTime(0.01, startTime);
    gain.gain.linearRampToValueAtTime(0.18, startTime + 1.0);
    gain.gain.linearRampToValueAtTime(0.01, startTime + duration);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    if (this.streamDestination) gain.connect(this.streamDestination);

    osc.start(startTime);
    osc.stop(startTime + duration);
  }

  private playBeep(startTime: number) {
    if (!this.ctx) return;
    const osc = this.ctx.createOscillator();
    const gain = this.ctx.createGain();

    osc.type = 'sine';
    osc.frequency.setValueAtTime(440, startTime);
    gain.gain.setValueAtTime(0.1, startTime);
    gain.gain.exponentialRampToValueAtTime(0.001, startTime + 0.2);

    osc.connect(gain);
    gain.connect(this.ctx.destination);
    osc.start(startTime);
    osc.stop(startTime + 0.25);
  }
}

export const audioSynthesizer = new AudioSynthesizer();
