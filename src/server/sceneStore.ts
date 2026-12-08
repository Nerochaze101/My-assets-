/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { SceneSpec, RenderJob, MCPAppPreviewResource } from '../types/scene';
import { DEFAULT_SCENES } from './defaultScenes';

class SceneStore {
  private scenes: Map<string, SceneSpec> = new Map();
  private renderJobs: Map<string, RenderJob> = new Map();

  constructor() {
    for (const scene of DEFAULT_SCENES) {
      this.scenes.set(scene.id, { ...scene });
    }
  }

  public getAllScenes(): SceneSpec[] {
    return Array.from(this.scenes.values());
  }

  public getScene(id: string): SceneSpec | undefined {
    return this.scenes.get(id);
  }

  public createScene(spec: Partial<SceneSpec>): SceneSpec {
    const id = spec.id || `scene-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    const fullScene: SceneSpec = {
      id,
      title: spec.title || 'Untitled 3D Scene',
      description: spec.description || 'Three.js 3D animation created via ChatGPT MCP App',
      duration: spec.duration || 8,
      fps: spec.fps || 30,
      environment: spec.environment || 'studio',
      background: spec.background || { color: '#0f172a' },
      camera: spec.camera || {
        type: 'perspective',
        fov: 45,
        position: [4, 3, 5],
        target: [0, 1, 0],
      },
      lights: spec.lights || [
        {
          id: 'dir-light',
          type: 'directional',
          color: '#ffffff',
          intensity: 2.0,
          position: [5, 6, 4],
          castShadow: true,
        },
        {
          id: 'hemi-light',
          type: 'hemisphere',
          color: '#e2e8f0',
          groundColor: '#334155',
          intensity: 1.0,
        },
      ],
      objects: spec.objects || [
        {
          id: 'ground',
          name: 'Ground Plane',
          type: 'mesh',
          geometry: { shape: 'plane', args: [10, 10] },
          material: { color: '#1e293b', roughness: 0.6 },
          position: [0, 0, 0],
          rotation: [-Math.PI / 2, 0, 0],
          scale: [1, 1, 1],
          receiveShadow: true,
        },
      ],
      animations: spec.animations || [],
      audio: spec.audio,
      customJsCode: spec.customJsCode,
      createdAt: now,
      updatedAt: now,
    };

    this.scenes.set(id, fullScene);
    return fullScene;
  }

  public updateScene(id: string, updates: Partial<SceneSpec>): SceneSpec | undefined {
    const existing = this.scenes.get(id);
    if (!existing) return undefined;

    const updated: SceneSpec = {
      ...existing,
      ...updates,
      updatedAt: new Date().toISOString(),
    };

    this.scenes.set(id, updated);
    return updated;
  }

  public deleteScene(id: string): boolean {
    return this.scenes.delete(id);
  }

  // Video Render Jobs
  public createRenderJob(sceneId: string, options: {
    format?: 'webm' | 'mp4';
    aspectRatio?: '16:9' | '9:16' | '1:1';
    fps?: number;
  }): RenderJob | null {
    const scene = this.scenes.get(sceneId);
    if (!scene) return null;

    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const format = options.format || 'webm';
    const aspectRatio = options.aspectRatio || '16:9';
    const fps = options.fps || 30;

    let resolution = { width: 1280, height: 720 };
    if (aspectRatio === '9:16') {
      resolution = { width: 720, height: 1280 };
    } else if (aspectRatio === '1:1') {
      resolution = { width: 1080, height: 1080 };
    }

    const job: RenderJob = {
      id: jobId,
      sceneId,
      status: 'queued',
      progress: 0,
      format,
      aspectRatio,
      resolution,
      fps,
      duration: scene.duration,
      createdAt: new Date().toISOString(),
    };

    this.renderJobs.set(jobId, job);
    return job;
  }

  public getRenderJob(id: string): RenderJob | undefined {
    return this.renderJobs.get(id);
  }

  public updateRenderJob(id: string, updates: Partial<RenderJob>): RenderJob | undefined {
    const existing = this.renderJobs.get(id);
    if (!existing) return undefined;

    const updated: RenderJob = {
      ...existing,
      ...updates,
    };

    this.renderJobs.set(id, updated);
    return updated;
  }

  public getAllRenderJobs(): RenderJob[] {
    return Array.from(this.renderJobs.values());
  }

  // MCP Preview Resource Generation
  public getPreviewResource(sceneId: string, baseUrl: string): MCPAppPreviewResource | null {
    const scene = this.scenes.get(sceneId);
    if (!scene) return null;

    const interactiveUrl = `${baseUrl}/preview/${sceneId}?mcp=true`;

    return {
      uri: `threejs://scene/${sceneId}`,
      mimeType: 'text/html;profile=mcp-app',
      name: scene.title,
      description: scene.description,
      metadata: {
        sceneId,
        title: scene.title,
        duration: scene.duration,
        interactiveUrl,
        videoExportUrl: `${baseUrl}/api/scenes/${sceneId}/render-video`,
        dimensions: {
          defaultWidth: 800,
          defaultHeight: 500,
          aspectRatio: '16:9',
        },
      },
    };
  }

  // Asset Catalog
  public getAssetCatalog() {
    return {
      proceduralGeometries: [
        { id: 'bedroom', name: 'Master Bed, Nightstand, Smartphone, Night Lamp' },
        { id: 'character', name: 'Articulated Humanoid with Rigged Poses' },
        { id: 'cyberpunk_city', name: 'Reflective Wet Asphalt, Buildings, Neon Signage' },
        { id: 'drone', name: 'Surveillance Drone with Gimbal Searchlight' },
        { id: 'solar_system', name: 'Sun Corona, Planets, Saturn Rings, Starfield' },
        { id: 'particles', name: 'Atmospheric Rain, Steam, Nebula Dust' },
      ],
      lightingPresets: [
        { id: 'dawn', name: 'Dawn Blue Window Moonlight + Warm Table Glow' },
        { id: 'cyberpunk', name: 'Dual Neon Magenta & Cyan with Volumetric Cones' },
        { id: 'studio', name: '3-Point Key, Rim, and Fill Softbox' },
        { id: 'space', name: 'Central Radial Point Star with Infinite Ambient Starfield' },
      ],
      audioPresets: [
        { id: 'ringtone', name: 'Modern Smartphone Marimba & Vibration Hum' },
        { id: 'ambient', name: 'Cyberpunk Synth Drone & Neon Flickering' },
        { id: 'sub_bass', name: 'Deep Cosmic Resonance' },
      ],
    };
  }
}

export const sceneStore = new SceneStore();
