/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import path from 'path';
import { EventEmitter } from 'events';
import type {
  SceneSpec,
  RenderJob,
  MCPAppPreviewResource,
  SceneControlState,
  ImportedAsset,
  CharacterPlacement,
  ObjectSpec,
} from '../types/scene.ts';
import { DEFAULT_SCENES } from './defaultScenes.ts';
import { assetStore } from './assetStore.ts';
import { postgresAssetStore, isDatabaseConfigured } from './postgresAssetStore.ts';
import { normalizeSceneSpec } from '../engine/sceneNormalization.ts';
import { normalizeLightingSpec } from '../engine/lightingPresets.ts';

const DATA_DIR = path.resolve(process.cwd(), '.nch-data');
const SCENES_FILE = path.join(DATA_DIR, 'scenes.json');
export const RENDER_CACHE_DIR = path.join(DATA_DIR, 'renders');

export function buildVideoDownloadFilename(sceneTitle: string, ext: string): string {
  const cleanTitle = (sceneTitle || 'nch-scene')
    .trim()
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'nch-scene';
  const cleanExt = ext === 'mp4' ? 'mp4' : 'webm';
  return `${cleanTitle}.${cleanExt}`;
}

export interface ResolvedSupportingCharacter {
  asset: ImportedAsset;
  label?: string;
  isNpc?: boolean;
  outfitVariant?: number;
  placement?: CharacterPlacement;
  animationClip?: string;
  shirtColor?: string;
  pantsColor?: string;
  hairColor?: string;
}

export interface ResolvedSceneAssets {
  character?: ImportedAsset;
  environment?: ImportedAsset;
  supportingCharacters: ResolvedSupportingCharacter[];
  vehicles: ImportedAsset[];
  missing: string[];
}

function buildMatchingAutoVehicles(spec: Partial<SceneSpec>): ObjectSpec[] {
  const envStr = `${spec.environment || ''} ${spec.environmentAsset || ''} ${spec.title || ''} ${spec.description || ''}`.toLowerCase();
  const isCyberNight = /cyber|neon|night|noir|city|street|sci|futur/.test(envStr);
  const isSpace = spec.environment === 'space';
  if (isSpace) return [];

  if (isCyberNight) {
    return [
      {
        id: 'auto-vehicle-1',
        name: 'Neon Cruiser Sedan',
        type: 'group',
        geometry: { shape: 'car', args: [4.3, 1.35, 1.9] },
        material: {
          color: '#0f172a',
          roughness: 0.25,
          metalness: 0.85,
          emissive: '#06b6d4',
          emissiveIntensity: 1.4,
        },
        position: [5.4, 0, 11.8],
        rotation: [0, -0.55, 0],
        scale: [1, 1, 1],
        castShadow: true,
        receiveShadow: true,
      },
      {
        id: 'auto-vehicle-2',
        name: 'City Interceptor Coupe',
        type: 'group',
        geometry: { shape: 'car', args: [4.1, 1.3, 1.85] },
        material: {
          color: '#312e81',
          roughness: 0.3,
          metalness: 0.8,
          emissive: '#ec4899',
          emissiveIntensity: 1.2,
        },
        position: [-6.4, 0, 14.2],
        rotation: [0, 0.35, 0],
        scale: [1, 1, 1],
        castShadow: true,
        receiveShadow: true,
      },
    ];
  }

  return [
    {
      id: 'auto-vehicle-1',
      name: 'Estate Touring Sedan',
      type: 'group',
      geometry: { shape: 'car', args: [4.2, 1.45, 1.9] },
      material: {
        color: '#b91c1c',
        roughness: 0.32,
        metalness: 0.65,
        emissive: '#fef3c7',
        emissiveIntensity: 0.8,
      },
      position: [5.6, 0, 12.2],
      rotation: [0, -0.45, 0],
      scale: [1, 1, 1],
      castShadow: true,
      receiveShadow: true,
    },
  ];
}

class SceneStore {
  private scenes: Map<string, SceneSpec> = new Map();
  private renderJobs: Map<string, RenderJob> = new Map();
  private controlStates: Map<string, SceneControlState> = new Map();
  private videoFiles: Map<
    string,
    { filePath?: string; buffer?: Buffer; mimeType: string; filename: string; fileSizeBytes: number; createdAt: number }
  > = new Map();
  private dbLoaded = false;
  private dbInitPromise: Promise<void> | null = null;
  public readonly events = new EventEmitter();

  constructor() {
    this.events.setMaxListeners(100);
    // Load defaults first
    for (const scene of DEFAULT_SCENES) {
      this.scenes.set(scene.id, { ...scene });
    }
    // Load any persisted custom scenes from disk
    this.loadFromDisk();
    void this.ensureInitialized();
  }

  public ensureInitialized(): Promise<void> {
    if (this.dbLoaded) return Promise.resolve();
    if (!this.dbInitPromise) {
      this.dbInitPromise = (async () => {
        try {
          if (isDatabaseConfigured()) {
            const dbScenes = await postgresAssetStore.getAllScenes();
            for (const s of dbScenes) {
              if (s && s.id) {
                this.scenes.set(s.id, s);
              }
            }
          }
        } catch (err) {
          console.warn('SceneStore PostgreSQL load warning:', err);
        } finally {
          this.dbLoaded = true;
        }
      })();
    }
    return this.dbInitPromise;
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(SCENES_FILE)) {
        const raw = fs.readFileSync(SCENES_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const scene of parsed) {
            if (scene && scene.id) {
              this.scenes.set(scene.id, scene);
            }
          }
        }
      }
    } catch (err) {
      console.warn('SceneStore: Could not load persisted scenes from disk, using defaults:', err);
    }
  }

  private saveToDisk() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const all = Array.from(this.scenes.values());
      fs.writeFileSync(SCENES_FILE, JSON.stringify(all, null, 2), 'utf-8');
    } catch {
      // Non-fatal in read-only environments
    }
  }

  public async getAllScenesAsync(): Promise<SceneSpec[]> {
    await this.ensureInitialized();
    return Array.from(this.scenes.values()).map((s) => normalizeSceneSpec(s));
  }

  public getAllScenes(): SceneSpec[] {
    return Array.from(this.scenes.values()).map((s) => normalizeSceneSpec(s));
  }

  public async getSceneAsync(id: string): Promise<SceneSpec | undefined> {
    await this.ensureInitialized();
    const s = this.scenes.get(id);
    return s ? normalizeSceneSpec(s) : undefined;
  }

  public getScene(id: string): SceneSpec | undefined {
    const s = this.scenes.get(id);
    return s ? normalizeSceneSpec(s) : undefined;
  }

  public createScene(spec: Partial<SceneSpec>): SceneSpec {
    const slug = (spec.title || 'scene')
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-|-$/g, '')
      .slice(0, 24) || 'scene';

    const id =
      spec.id && !this.scenes.has(spec.id)
        ? spec.id
        : `scene-${slug}-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const now = new Date().toISOString();

    const envAssetId =
      typeof spec.environmentAsset === 'string' && spec.environmentAsset.trim()
        ? spec.environmentAsset.trim()
        : typeof spec.environmentAssetId === 'string' && spec.environmentAssetId.trim()
          ? spec.environmentAssetId.trim()
          : undefined;

    const charAssetIds = Array.isArray(spec.characterAssetIds)
      ? spec.characterAssetIds.filter((c) => typeof c === 'string' && c.trim()).map((c) => c.trim())
      : undefined;

    const primaryCharAsset =
      typeof spec.characterAsset === 'string' && spec.characterAsset.trim()
        ? spec.characterAsset.trim()
        : charAssetIds?.[0];

    const hasImportedAssets = Boolean(
      primaryCharAsset ||
        envAssetId ||
        (charAssetIds && charAssetIds.length > 0) ||
        (spec.supportingCharacters && spec.supportingCharacters.length > 0) ||
        (spec.vehicleAssets && spec.vehicleAssets.length > 0)
    );

    const supportingCharacters = Array.isArray(spec.supportingCharacters)
      ? [...spec.supportingCharacters]
      : [];

    // Automatic NPC cloning with varied outfits from available character assets
    const autoNpcCount = Math.max(0, Math.min(8, Number(spec.autoNpcs) || 0));
    if (autoNpcCount > 0) {
      const allChars = assetStore
        .getAllAssets(false)
        .filter((a) => String(a.role).toLowerCase() === 'character');
      const otherChars = allChars.filter((a) => a.id !== primaryCharAsset);
      const sourcePool =
        otherChars.length > 0
          ? otherChars
          : primaryCharAsset
            ? allChars.filter((a) => a.id === primaryCharAsset)
            : allChars;

      if (sourcePool.length > 0) {
        const envAsset = envAssetId ? assetStore.getAsset(envAssetId) : undefined;
        const baseSpawn = spec.characterPlacement?.position ||
          envAsset?.placementHints?.suggestedSpawnPosition || [0, 0, 5.5];
        const floorY = envAsset?.placementHints?.suggestedFloorY ?? 0;

        for (let i = 0; i < autoNpcCount; i++) {
          const srcChar = sourcePool[i % sourcePool.length];
          const angle = ((i + 1) * Math.PI) / Math.max(2, autoNpcCount + 0.5);
          const radius = 2.1 + (i % 3) * 0.9;
          const nx = Number((baseSpawn[0] + Math.cos(angle) * radius).toFixed(2));
          const nz = Number((baseSpawn[2] + Math.sin(angle) * radius).toFixed(2));
          supportingCharacters.push({
            assetId: srcChar.id,
            label: `NPC ${i + 1} (${srcChar.name})`,
            isNpc: true,
            outfitVariant: i + 1,
            placement: {
              position: [nx, floorY, nz],
              rotationY: Number((angle + Math.PI * 0.75).toFixed(2)),
              scale: Number((0.94 + (i % 3) * 0.04).toFixed(2)),
              alignToFloor: true,
            },
          });
        }
      }
    }

    // Automatic matching vehicles (imported vehicle assets + stylized procedural cars)
    const baseObjects =
      spec.objects && spec.objects.length > 0
        ? [...spec.objects]
        : hasImportedAssets
          ? []
          : [
              {
                id: 'ground',
                name: 'Ground Plane',
                type: 'mesh' as const,
                geometry: { shape: 'plane' as const, args: [10, 10] },
                material: { color: '#1e293b', roughness: 0.6 },
                position: [0, 0, 0] as [number, number, number],
                rotation: [-Math.PI / 2, 0, 0] as [number, number, number],
                scale: [1, 1, 1] as [number, number, number],
                receiveShadow: true,
              },
              {
                id: 'hero-subject',
                name: 'Hero Subject',
                type: 'mesh' as const,
                geometry: { shape: 'box' as const, args: [1.2, 1.2, 1.2] },
                material: { color: '#38bdf8', roughness: 0.3, metalness: 0.6 },
                position: [0, 0.6, 0] as [number, number, number],
                rotation: [0, 0.4, 0] as [number, number, number],
                scale: [1, 1, 1] as [number, number, number],
                castShadow: true,
              },
            ];

    let vehicleAssets = Array.isArray(spec.vehicleAssets) ? [...spec.vehicleAssets] : [];
    if (spec.autoVehicles) {
      if (vehicleAssets.length === 0) {
        const registeredVehicles = assetStore
          .getAllAssets(false)
          .filter((a) => String(a.role).toLowerCase() === 'vehicle')
          .map((a) => a.id);
        if (registeredVehicles.length > 0) {
          vehicleAssets = registeredVehicles.slice(0, 2);
        }
      }
      const alreadyHasCar = baseObjects.some((o) => o.geometry?.shape === 'car');
      if (vehicleAssets.length === 0 && !alreadyHasCar) {
        baseObjects.push(...buildMatchingAutoVehicles({ ...spec, environmentAsset: envAssetId }));
      }
    }

    const fullScene: SceneSpec = {
      id,
      title: spec.title || 'Untitled 3D Scene',
      description: spec.description || 'Three.js 3D animation created via ChatGPT MCP App',
      duration: Math.max(1, Math.min(Number(spec.duration) || 8, 120)),
      fps: Math.max(15, Math.min(Number(spec.fps) || 30, 60)),
      environment: spec.environment || 'studio',
      lighting: spec.lighting,
      characterAsset: primaryCharAsset,
      environmentAsset: envAssetId,
      environmentAssetId: envAssetId,
      characterAssetIds: charAssetIds,
      characterPlacement: spec.characterPlacement,
      environmentPlacement: spec.environmentPlacement,
      assetPlacement: spec.assetPlacement,
      supportingCharacters: supportingCharacters.length > 0 ? supportingCharacters : undefined,
      autoNpcs: autoNpcCount > 0 ? autoNpcCount : undefined,
      autoVehicles: Boolean(spec.autoVehicles) || undefined,
      vehicleAssets: vehicleAssets.length > 0 ? vehicleAssets : undefined,
      animationClip: spec.animationClip,
      background: spec.background || { color: '#0f172a' },
      camera: spec.camera || {
        type: 'perspective',
        fov: 45,
        position: [4, 3, 5],
        target: [0, 1, 0],
      },
      lights:
        spec.lights && spec.lights.length > 0
          ? spec.lights
          : hasImportedAssets
            ? [
                {
                  id: 'dir-light',
                  type: 'directional',
                  color: '#fff7ed',
                  intensity: 1.8,
                  position: [6, 9, 5],
                  castShadow: true,
                },
                {
                  id: 'hemi-light',
                  type: 'hemisphere',
                  color: '#dbeafe',
                  groundColor: '#1e293b',
                  intensity: 0.9,
                },
              ]
            : [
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
      objects: baseObjects,
      animations: spec.animations || [],
      audio: spec.audio,
      customJsCode: spec.customJsCode,
      createdAt: now,
      updatedAt: now,
    };

    const normalizedScene = normalizeSceneSpec(fullScene);
    this.scenes.set(id, normalizedScene);
    this.saveToDisk();
    if (isDatabaseConfigured()) {
      void postgresAssetStore.saveScene(normalizedScene);
    }
    return normalizedScene;
  }

  public resolveSceneAssets(scene: SceneSpec): ResolvedSceneAssets {
    const missing: string[] = [];
    let character: ImportedAsset | undefined;
    let environment: ImportedAsset | undefined;
    const supportingCharacters: ResolvedSupportingCharacter[] = [];
    const vehicles: ImportedAsset[] = [];

    const charId = scene.characterAsset || scene.characterAssetIds?.[0];
    const envId = scene.environmentAsset || scene.environmentAssetId;

    if (charId) {
      const candidate = assetStore.getAsset(charId);
      if (!candidate) {
        missing.push(`characterAsset "${charId}" is not registered`);
      } else if (['environment', 'vehicle'].includes(String(candidate.role).toLowerCase())) {
        missing.push(`characterAsset "${charId}" has incompatible role "${candidate.role}"`);
      } else if (!candidate.scriptModuleCode?.trim()) {
        missing.push(`characterAsset "${charId}" has empty scriptModuleCode`);
      } else {
        character = candidate;
      }
    }
    if (envId) {
      const candidate = assetStore.getAsset(envId);
      if (!candidate) {
        missing.push(`environmentAsset "${envId}" is not registered`);
      } else if (String(candidate.role).toLowerCase() === 'character') {
        missing.push(`environmentAsset "${envId}" has incompatible role "${candidate.role}"`);
      } else if (!candidate.scriptModuleCode?.trim()) {
        missing.push(`environmentAsset "${envId}" has empty scriptModuleCode`);
      } else {
        environment = candidate;
      }
    }
    for (const sup of scene.supportingCharacters || []) {
      const supAsset = assetStore.getAsset(sup.assetId);
      if (!supAsset) {
        missing.push(`supportingCharacter "${sup.assetId}" is not registered`);
      } else if (['environment', 'vehicle'].includes(String(supAsset.role).toLowerCase())) {
        missing.push(`supportingCharacter "${sup.assetId}" has incompatible role "${supAsset.role}"`);
      } else if (!supAsset.scriptModuleCode?.trim()) {
        missing.push(`supportingCharacter "${sup.assetId}" has empty scriptModuleCode`);
      } else {
        supportingCharacters.push({
          asset: supAsset,
          label: sup.label,
          isNpc: sup.isNpc,
          outfitVariant: sup.outfitVariant,
          placement: sup.placement,
          animationClip: sup.animationClip,
          shirtColor: sup.shirtColor,
          pantsColor: sup.pantsColor,
          hairColor: sup.hairColor,
        });
      }
    }
    for (const vid of scene.vehicleAssets || []) {
      const vAsset = assetStore.getAsset(vid);
      if (!vAsset) {
        missing.push(`vehicleAsset "${vid}" is not registered`);
      } else if (!vAsset.scriptModuleCode?.trim()) {
        missing.push(`vehicleAsset "${vid}" has empty scriptModuleCode`);
      } else {
        vehicles.push(vAsset);
      }
    }

    return { character, environment, supportingCharacters, vehicles, missing };
  }

  public async resolveSceneAssetsAsync(scene: SceneSpec): Promise<ResolvedSceneAssets> {
    const missing: string[] = [];
    let character: ImportedAsset | undefined;
    let environment: ImportedAsset | undefined;
    const supportingCharacters: ResolvedSupportingCharacter[] = [];
    const vehicles: ImportedAsset[] = [];

    const charId = scene.characterAsset || scene.characterAssetIds?.[0];
    const envId = scene.environmentAsset || scene.environmentAssetId;

    if (charId) {
      const candidate = await assetStore.getAssetAsync(charId);
      if (!candidate) {
        missing.push(`characterAsset "${charId}" is not registered`);
      } else if (['environment', 'vehicle'].includes(String(candidate.role).toLowerCase())) {
        missing.push(`characterAsset "${charId}" has incompatible role "${candidate.role}"`);
      } else if (!candidate.scriptModuleCode?.trim()) {
        missing.push(`characterAsset "${charId}" has empty scriptModuleCode`);
      } else {
        character = candidate;
      }
    }
    if (envId) {
      const candidate = await assetStore.getAssetAsync(envId);
      if (!candidate) {
        missing.push(`environmentAsset "${envId}" is not registered`);
      } else if (String(candidate.role).toLowerCase() === 'character') {
        missing.push(`environmentAsset "${envId}" has incompatible role "${candidate.role}"`);
      } else if (!candidate.scriptModuleCode?.trim()) {
        missing.push(`environmentAsset "${envId}" has empty scriptModuleCode`);
      } else {
        environment = candidate;
      }
    }
    for (const sup of scene.supportingCharacters || []) {
      const supAsset = await assetStore.getAssetAsync(sup.assetId);
      if (!supAsset) {
        missing.push(`supportingCharacter "${sup.assetId}" is not registered`);
      } else if (['environment', 'vehicle'].includes(String(supAsset.role).toLowerCase())) {
        missing.push(`supportingCharacter "${sup.assetId}" has incompatible role "${supAsset.role}"`);
      } else if (!supAsset.scriptModuleCode?.trim()) {
        missing.push(`supportingCharacter "${sup.assetId}" has empty scriptModuleCode`);
      } else {
        supportingCharacters.push({
          asset: supAsset,
          label: sup.label,
          isNpc: sup.isNpc,
          outfitVariant: sup.outfitVariant,
          placement: sup.placement,
          animationClip: sup.animationClip,
          shirtColor: sup.shirtColor,
          pantsColor: sup.pantsColor,
          hairColor: sup.hairColor,
        });
      }
    }
    for (const vid of scene.vehicleAssets || []) {
      const vAsset = await assetStore.getAssetAsync(vid);
      if (!vAsset) {
        missing.push(`vehicleAsset "${vid}" is not registered`);
      } else if (!vAsset.scriptModuleCode?.trim()) {
        missing.push(`vehicleAsset "${vid}" has empty scriptModuleCode`);
      } else {
        vehicles.push(vAsset);
      }
    }

    return { character, environment, supportingCharacters, vehicles, missing };
  }

  public updateScene(id: string, updates: Partial<SceneSpec>): SceneSpec | undefined {
    const existing = this.scenes.get(id);
    if (!existing) return undefined;

    const hasImported = Boolean(
      existing.characterAsset ||
        existing.environmentAsset ||
        existing.characterAssetIds?.length ||
        existing.supportingCharacters?.length
    );

    const nextLighting =
      updates.lighting !== undefined
        ? normalizeLightingSpec(updates.lighting, updates.environment || existing.environment, hasImported)
        : existing.lighting;

    const updated = normalizeSceneSpec({
      ...existing,
      ...updates,
      lighting: nextLighting,
      id: existing.id,
      createdAt: existing.createdAt,
      updatedAt: new Date().toISOString(),
    });

    this.scenes.set(id, updated);
    this.saveToDisk();
    if (isDatabaseConfigured()) {
      void postgresAssetStore.saveScene(updated);
    }
    return updated;
  }

  public deleteScene(id: string): boolean {
    const ok = this.scenes.delete(id);
    if (ok) {
      this.saveToDisk();
      if (isDatabaseConfigured()) {
        void postgresAssetStore.deleteScene(id);
      }
    }
    return ok;
  }

  // Control State Management
  public getControlState(sceneId: string): SceneControlState {
    const existing = this.controlStates.get(sceneId);
    if (existing) return existing;

    const initial: SceneControlState = {
      sceneId,
      isPlaying: true,
      currentTime: 0,
      speed: 1.0,
      activeCameraName: null,
      activeCameraIndex: 0,
      revision: 0,
      updatedAt: new Date().toISOString(),
    };
    this.controlStates.set(sceneId, initial);
    return initial;
  }

  public applyControlCommand(
    sceneId: string,
    command: {
      action: 'play' | 'pause' | 'restart' | 'seek' | 'switch_camera' | 'set_speed';
      time?: number;
      cameraName?: string;
      speed?: number;
    }
  ): { ok: boolean; error?: string; state?: SceneControlState } {
    const scene = this.scenes.get(sceneId);
    if (!scene) {
      return { ok: false, error: `Scene not found: "${sceneId}"` };
    }

    const state = { ...this.getControlState(sceneId) };
    state.revision += 1;
    state.lastAction = command.action;
    state.updatedAt = new Date().toISOString();

    switch (command.action) {
      case 'play':
        state.isPlaying = true;
        break;
      case 'pause':
        state.isPlaying = false;
        break;
      case 'restart':
        state.currentTime = 0;
        state.isPlaying = true;
        break;
      case 'seek': {
        const t = Number(command.time);
        if (Number.isNaN(t) || t < 0 || t > scene.duration) {
          return {
            ok: false,
            error: `Invalid seek time "${command.time}". Must be between 0 and ${scene.duration}s.`,
          };
        }
        state.currentTime = t;
        break;
      }
      case 'switch_camera': {
        const shots = scene.camera.shots || [];
        if (shots.length === 0) {
          return {
            ok: false,
            error: `Scene "${sceneId}" has no named camera shots defined.`,
          };
        }
        const query = (command.cameraName || '').toLowerCase().trim();
        const idx = shots.findIndex(
          (s) =>
            s.name.toLowerCase() === query ||
            s.name.toLowerCase().includes(query)
        );
        if (idx === -1) {
          return {
            ok: false,
            error: `Camera shot "${command.cameraName}" not found. Available shots: ${shots.map((s) => s.name).join(', ')}`,
          };
        }
        state.activeCameraIndex = idx;
        state.activeCameraName = shots[idx].name;
        break;
      }
      case 'set_speed': {
        const spd = Number(command.speed);
        if (Number.isNaN(spd) || spd < 0.1 || spd > 5.0) {
          return {
            ok: false,
            error: `Invalid playback speed "${command.speed}". Must be between 0.1 and 5.0.`,
          };
        }
        state.speed = spd;
        break;
      }
      default:
        return { ok: false, error: `Unsupported control action: "${command.action}"` };
    }

    this.controlStates.set(sceneId, state);
    this.events.emit(`control:${sceneId}`, { ...command, state });
    return { ok: true, state };
  }

  // Video Render Jobs
  public createRenderJob(
    sceneId: string,
    options: {
      format?: 'webm' | 'mp4';
      aspectRatio?: '16:9' | '9:16' | '1:1';
      fps?: number;
    }
  ): RenderJob | null {
    const scene = this.scenes.get(sceneId);
    if (!scene) return null;

    const jobId = `job-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    const format = options.format === 'mp4' ? 'mp4' : 'webm';
    const aspectRatio =
      options.aspectRatio === '9:16' || options.aspectRatio === '1:1'
        ? options.aspectRatio
        : '16:9';
    const fps = Math.max(15, Math.min(Number(options.fps) || 30, 60));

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

  public saveVideoFile(
    jobId: string,
    filePath: string,
    mimeType: string,
    filename: string,
    fileSizeBytes: number
  ) {
    this.pruneOldRenderFiles();
    this.videoFiles.set(jobId, {
      filePath,
      mimeType,
      filename,
      fileSizeBytes,
      createdAt: Date.now(),
    });
  }

  public saveVideoBlob(jobId: string, buffer: Buffer, mimeType: string, filename: string) {
    this.pruneOldRenderFiles();
    try {
      fs.mkdirSync(RENDER_CACHE_DIR, { recursive: true });
      const ext = mimeType.includes('mp4') ? 'mp4' : 'webm';
      const diskPath = path.join(RENDER_CACHE_DIR, `${jobId}.${ext}`);
      fs.writeFileSync(diskPath, buffer);
      this.videoFiles.set(jobId, {
        filePath: diskPath,
        mimeType,
        filename,
        fileSizeBytes: buffer.length,
        createdAt: Date.now(),
      });
      return;
    } catch {
      // Fall back to memory buffer if directory is read-only
    }
    this.videoFiles.set(jobId, {
      buffer,
      mimeType,
      filename,
      fileSizeBytes: buffer.length,
      createdAt: Date.now(),
    });
  }

  public getVideoFile(jobId: string) {
    const entry = this.videoFiles.get(jobId);
    if (!entry) return undefined;
    if (entry.filePath) {
      if (!fs.existsSync(entry.filePath)) return undefined;
      try {
        const st = fs.statSync(entry.filePath);
        if (!st.isFile() || st.size <= 0) return undefined;
        return { ...entry, fileSizeBytes: st.size };
      } catch {
        return undefined;
      }
    }
    if (entry.buffer && entry.buffer.length > 0) {
      return entry;
    }
    return undefined;
  }

  public getVideoBlob(jobId: string) {
    return this.getVideoFile(jobId);
  }

  private pruneOldRenderFiles() {
    const maxAgeMs = 2 * 60 * 60 * 1000; // Keep rendered files reusable for at least 2 hours
    const now = Date.now();
    for (const [jid, entry] of this.videoFiles.entries()) {
      if (now - entry.createdAt > maxAgeMs) {
        if (entry.filePath) {
          try { fs.rmSync(entry.filePath, { force: true }); } catch {}
        }
        this.videoFiles.delete(jid);
      }
    }
  }

  // MCP Preview Resource Generation
  public getPreviewResource(sceneId: string, baseUrl: string): MCPAppPreviewResource | null {
    const scene = this.scenes.get(sceneId);
    if (!scene) return null;

    const interactiveUrl = `${baseUrl}/preview/${sceneId}?mcp=true`;
    const htmlText = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${scene.title}</title>
</head>
<body style="margin:0;overflow:hidden;background:#0d111a;">
  <iframe src="${interactiveUrl}" style="width:100vw;height:100vh;border:none;" allow="autoplay; fullscreen; xr-spatial-tracking" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"></iframe>
</body>
</html>`;

    return {
      uri: `threejs://scene/${sceneId}`,
      mimeType: 'text/html;profile=mcp-app',
      name: scene.title,
      description: scene.description,
      text: htmlText,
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

  /**
   * Generates the universal SEP-1865 MCP Apps UI template (ui://threejs/preview.html)
   * Listens for both SEP-1865 `ui/notifications/tool-result` and OpenAI `window.openai.toolOutput`
   */
  public getUiTemplateHtml(baseUrl: string): string {
    return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>NCH Three.js Interactive MCP Preview</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; min-height: 460px; background: #020617; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
    #stage { position: relative; width: 100%; height: 100%; min-height: 460px; display: flex; flex-direction: column; }
    #frame { width: 100%; height: 100%; flex: 1; border: none; display: none; }
    #loader { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; }
    .spinner { width: 32px; height: 32px; border: 3px solid #1e293b; border-top-color: #06b6d4; border-radius: 50%; animation: spin 0.9s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .subtitle { font-size: 12px; color: #94a3b8; max-width: 360px; }
    .btn { margin-top: 8px; padding: 8px 14px; background: #0891b2; color: #fff; text-decoration: none; border-radius: 8px; font-size: 12px; font-weight: 600; display: inline-block; }
  </style>
</head>
<body>
  <div id="stage">
    <div id="loader">
      <div class="spinner"></div>
      <div id="status-title" style="font-size:14px;font-weight:600;">Initializing Three.js MCP Preview...</div>
      <div id="status-sub" class="subtitle">Waiting for scene payload from host...</div>
      <a id="fallback-link" class="btn" href="${baseUrl}/preview/bedroom-wakeup?mcp=true" target="_blank" rel="noopener noreferrer" style="display:none;">Open 3D Viewport in New Tab</a>
    </div>
    <iframe id="frame" allow="autoplay; fullscreen; xr-spatial-tracking" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"></iframe>
  </div>
  <script>
    (function () {
      var baseUrl = ${JSON.stringify(baseUrl)};
      var frame = document.getElementById('frame');
      var loader = document.getElementById('loader');
      var statusTitle = document.getElementById('status-title');
      var statusSub = document.getElementById('status-sub');
      var fallbackLink = document.getElementById('fallback-link');
      var loadedUrl = null;

      function loadPreview(url, title) {
        if (!url || url === loadedUrl) return;
        loadedUrl = url;
        statusTitle.textContent = title ? ('Loading ' + title + '...') : 'Loading 3D Scene...';
        fallbackLink.href = url;
        fallbackLink.style.display = 'inline-block';
        frame.src = url;
        frame.style.display = 'block';
        frame.onload = function () {
          loader.style.display = 'none';
        };
      }

      function extractFromPayload(payload) {
        if (!payload) return;
        var sc = payload.structuredContent || payload;
        if (sc && sc.previewUrl) {
          loadPreview(sc.previewUrl, sc.title);
          return true;
        }
        if (sc && sc.sceneId) {
          loadPreview(baseUrl + '/preview/' + encodeURIComponent(sc.sceneId) + '?mcp=true', sc.title);
          return true;
        }
        if (Array.isArray(payload.content)) {
          for (var i = 0; i < payload.content.length; i++) {
            var item = payload.content[i];
            if (item && item.type === 'text' && typeof item.text === 'string') {
              var m = item.text.match(/https?:\\/\\/[^\\s\\)\\"]+\\/preview\\/[^\\s\\)\\"]+/);
              if (m) {
                loadPreview(m[0], '3D Scene');
                return true;
              }
            }
          }
        }
        return false;
      }

      // 1. Check OpenAI Apps SDK toolOutput
      if (window.openai && window.openai.toolOutput) {
        extractFromPayload(window.openai.toolOutput);
      }

      // 2. Listen for SEP-1865 MCP Apps JSON-RPC postMessage notifications & OpenAI globals
      window.addEventListener('message', function (event) {
        var msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ui/notifications/tool-result' && msg.params) {
          extractFromPayload(msg.params);
        } else if (msg.method === 'ui/notifications/tool-input' && msg.params) {
          statusSub.textContent = 'Building 3D scene specification...';
        } else if (msg.structuredContent || msg.sceneId || msg.previewUrl) {
          extractFromPayload(msg);
        }
      });

      // 3. Perform SEP-1865 ui/initialize handshake with parent host
      try {
        window.parent.postMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'nch-threejs-preview', version: '1.0.0' },
            appCapabilities: {},
            protocolVersion: '2026-01-26'
          }
        }, '*');
        window.parent.postMessage({
          jsonrpc: '2.0',
          method: 'ui/notifications/initialized',
          params: {}
        }, '*');
      } catch (e) {}

      // 4. Fallback if opened standalone without tool-result push
      setTimeout(function () {
        if (!loadedUrl) {
          var q = new URLSearchParams(window.location.search);
          var sid = q.get('sceneId');
          if (sid) {
            loadPreview(baseUrl + '/preview/' + encodeURIComponent(sid) + '?mcp=true', sid);
          } else {
            statusSub.textContent = 'No scene result pushed yet. You can open the default scene or pass ?sceneId=...';
            fallbackLink.style.display = 'inline-block';
          }
        }
      }, 2500);
    })();
  </script>
</body>
</html>`;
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
