/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import type { ImportedAsset, LightingOverrideSpec, SceneSpec } from '../types/scene.ts';
import { createObjectFromSpec } from '../engine/proceduralModels.ts';
import { composeSceneAssets, composeSceneAssetsAsync, type ComposedSceneResult, type SupportingCharacterModuleInput, type VehicleModuleInput } from '../engine/htmlAssetRuntime.ts';
import { normalizeSceneSpec, toVec3Tuple } from '../engine/sceneNormalization.ts';
import {
  applyThreeLightingOverride,
  LIGHTING_PRESETS,
  normalizeLightingSpec,
  type AppliedLightingSummary,
  type LightingBaselineState,
} from '../engine/lightingPresets.ts';

interface ClipVertex {
  x: number;
  y: number;
  z: number;
  w: number;
  u: number;
  v: number;
}

interface LightInfo {
  type: 'ambient' | 'hemisphere' | 'directional' | 'point' | 'spot';
  r: number;
  g: number;
  b: number;
  groundR: number;
  groundG: number;
  groundB: number;
  intensity: number;
  px: number;
  py: number;
  pz: number;
}

const SRGB_TO_LINEAR = new Float32Array(256);
for (let i = 0; i < 256; i++) {
  const s = i / 255;
  SRGB_TO_LINEAR[i] = s <= 0.04045 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
}

function clampByte(v: number): number {
  return v < 0 ? 0 : v > 255 ? 255 : v | 0;
}

function interpolateNumber(keyframes: any[], time: number): number {
  if (!keyframes || keyframes.length === 0) return 0;
  if (time <= keyframes[0].time) return Number(keyframes[0].value) || 0;
  if (time >= keyframes[keyframes.length - 1].time) return Number(keyframes[keyframes.length - 1].value) || 0;
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (time >= keyframes[i].time && time <= keyframes[i + 1].time) {
      const k0 = keyframes[i];
      const k1 = keyframes[i + 1];
      const ratio = (time - k0.time) / Math.max(0.0001, k1.time - k0.time);
      return Number(k0.value) + (Number(k1.value) - Number(k0.value)) * ratio;
    }
  }
  return Number(keyframes[0].value) || 0;
}

function interpolateVector3(keyframes: any[], time: number): THREE.Vector3 {
  if (!keyframes || keyframes.length === 0) return new THREE.Vector3();
  const parse = (v: any) => {
    const t = toVec3Tuple(v, [0, 0, 0]);
    return new THREE.Vector3(t[0], t[1], t[2]);
  };
  if (time <= keyframes[0].time) return parse(keyframes[0].value);
  if (time >= keyframes[keyframes.length - 1].time) return parse(keyframes[keyframes.length - 1].value);
  for (let i = 0; i < keyframes.length - 1; i++) {
    if (time >= keyframes[i].time && time <= keyframes[i + 1].time) {
      const k0 = keyframes[i];
      const k1 = keyframes[i + 1];
      const ratio = (time - k0.time) / Math.max(0.0001, k1.time - k0.time);
      return parse(k0.value).lerp(parse(k1.value), ratio);
    }
  }
  return parse(keyframes[0].value);
}

/**
 * Clips a polygon in clip-space against the near plane (z + w >= 0) using Sutherland-Hodgman.
 */
function clipPolygonNear(poly: ClipVertex[]): ClipVertex[] {
  if (poly.length === 0) return [];
  const out: ClipVertex[] = [];
  for (let i = 0; i < poly.length; i++) {
    const cur = poly[i];
    const nxt = poly[(i + 1) % poly.length];
    const dCur = cur.z + cur.w;
    const dNxt = nxt.z + nxt.w;
    const curIn = dCur >= 0;
    const nxtIn = dNxt >= 0;

    if (curIn && nxtIn) {
      out.push(nxt);
    } else if (curIn && !nxtIn) {
      const t = dCur / Math.max(1e-6, dCur - dNxt);
      out.push({
        x: cur.x + (nxt.x - cur.x) * t,
        y: cur.y + (nxt.y - cur.y) * t,
        z: cur.z + (nxt.z - cur.z) * t,
        w: cur.w + (nxt.w - cur.w) * t,
        u: cur.u + (nxt.u - cur.u) * t,
        v: cur.v + (nxt.v - cur.v) * t,
      });
    } else if (!curIn && nxtIn) {
      const t = dCur / Math.max(1e-6, dCur - dNxt);
      out.push({
        x: cur.x + (nxt.x - cur.x) * t,
        y: cur.y + (nxt.y - cur.y) * t,
        z: cur.z + (nxt.z - cur.z) * t,
        w: cur.w + (nxt.w - cur.w) * t,
        u: cur.u + (nxt.u - cur.u) * t,
        v: cur.v + (nxt.v - cur.v) * t,
      });
      out.push(nxt);
    }
  }
  return out;
}

/**
 * Headless Three.js scene graph & 3D software rasterizer for real MP4/WebM server rendering.
 * Rasterizes real Three.js meshes, imported character/house modules, textures, lights, and camera shots.
 */
function toSupportingModules(raw?: any[]): SupportingCharacterModuleInput[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  return raw.map((sc, idx) => ({
    id: sc.asset ? sc.asset.id : sc.id || `sc-${idx + 1}`,
    scriptModuleCode: sc.asset ? sc.asset.scriptModuleCode : sc.scriptModuleCode || '',
    factoryName: sc.asset ? sc.asset.factoryName : sc.factoryName,
    extractionMode: sc.asset ? sc.asset.extractionMode : sc.extractionMode,
    label: sc.label,
    isNpc: sc.isNpc,
    outfitVariant: sc.outfitVariant,
    placement: sc.placement,
    animationClip: sc.animationClip,
    shirtColor: sc.shirtColor,
    pantsColor: sc.pantsColor,
    hairColor: sc.hairColor,
  }));
}

function toVehicleModules(raw?: any[]): VehicleModuleInput[] | undefined {
  if (!Array.isArray(raw) || raw.length === 0) return undefined;
  return raw.map((v, idx) => ({
    id: v.id || `veh-${idx + 1}`,
    scriptModuleCode: v.scriptModuleCode || '',
    factoryName: v.factoryName,
    extractionMode: v.extractionMode,
    position: toVec3Tuple(v.position, [idx === 0 ? 5.2 : -5.5 - idx * 2, 0, 12.5]),
    rotationY: v.rotationY,
    scale: v.scale,
  }));
}

export class ThreeSoftwareSceneRenderer {
  private spec: SceneSpec;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private objectsMap = new Map<string, THREE.Object3D>();
  private lightsMap = new Map<string, THREE.Light>();
  private lightingBaseline: LightingBaselineState = { background: null, fog: null };
  private appliedLighting: AppliedLightingSummary | null = null;
  private composedAssets: ComposedSceneResult | null = null;
  private cameraLookAt = new THREE.Vector3();
  private activeShotIdx = -1;
  private width: number;
  private height: number;
  private rgba: Uint8Array;
  private zbuf: Float32Array;

  constructor(
    rawSpec: SceneSpec,
    width: number,
    height: number,
    resolvedAssets?: {
      character?: ImportedAsset;
      environment?: ImportedAsset;
      supportingCharacters?: any[];
      vehicles?: any[];
      missing?: string[];
    },
    skipSyncCompose = false
  ) {
    const spec = normalizeSceneSpec(rawSpec);
    this.spec = spec;
    this.width = width;
    this.height = height;
    this.rgba = new Uint8Array(width * height * 4);
    this.zbuf = new Float32Array(width * height);

    this.scene = new THREE.Scene();
    if (spec.background?.color) {
      this.scene.background = new THREE.Color(spec.background.color);
    } else {
      this.scene.background = new THREE.Color('#0d111a');
    }
    if (spec.background?.fog) {
      this.scene.fog = new THREE.Fog(spec.background.fog.color, spec.background.fog.near, spec.background.fog.far);
    }

    const camPos = toVec3Tuple(spec.camera?.position, [4, 3, 5]);
    const camTarget = toVec3Tuple(spec.camera?.target, [0, 1, 0]);
    this.camera = new THREE.PerspectiveCamera(spec.camera?.fov || 45, width / height, 0.1, 1000);
    this.camera.position.set(camPos[0], camPos[1], camPos[2]);
    this.cameraLookAt.set(camTarget[0], camTarget[1], camTarget[2]);

    // Build lights
    for (const lightSpec of spec.lights || []) {
      let light: THREE.Light;
      const color = new THREE.Color(lightSpec.color);
      switch (lightSpec.type) {
        case 'directional':
          light = new THREE.DirectionalLight(color, lightSpec.intensity);
          if (lightSpec.position) {
            const lp = toVec3Tuple(lightSpec.position, [5, 10, 5]);
            light.position.set(lp[0], lp[1], lp[2]);
          }
          break;
        case 'hemisphere':
          light = new THREE.HemisphereLight(color, lightSpec.groundColor || '#0f172a', lightSpec.intensity);
          break;
        case 'point':
          light = new THREE.PointLight(color, lightSpec.intensity, 15);
          if (lightSpec.position) {
            const lp = toVec3Tuple(lightSpec.position, [5, 10, 5]);
            light.position.set(lp[0], lp[1], lp[2]);
          }
          break;
        case 'spot':
          light = new THREE.SpotLight(color, lightSpec.intensity, 20, Math.PI / 6, 0.3);
          if (lightSpec.position) {
            const lp = toVec3Tuple(lightSpec.position, [5, 10, 5]);
            light.position.set(lp[0], lp[1], lp[2]);
          }
          break;
        case 'ambient':
        default:
          light = new THREE.AmbientLight(color, lightSpec.intensity);
          break;
      }
      light.name = lightSpec.id;
      this.scene.add(light);
      this.lightsMap.set(lightSpec.id, light);
    }

    // Build procedural objects
    for (const objSpec of spec.objects || []) {
      const obj = createObjectFromSpec(objSpec);
      this.scene.add(obj);
      this.objectsMap.set(objSpec.id, obj);
    }

    this.lightingBaseline = {
      background: this.scene.background,
      fog: this.scene.fog,
    };
    this.applyLightingConfig(this.spec.lighting);

    const supModules = toSupportingModules(resolvedAssets?.supportingCharacters);
    const vehModules = toVehicleModules(resolvedAssets?.vehicles);

    // Compose imported character/environment Three.js modules synchronously if requested
    if (
      !skipSyncCompose &&
      (spec.characterAsset || spec.environmentAsset || supModules?.length || vehModules?.length)
    ) {
      const charAsset = resolvedAssets?.character;
      const envAsset = resolvedAssets?.environment;
      if (spec.characterAsset && !charAsset) {
        throw new Error(`Missing required characterAsset "${spec.characterAsset}" during scene instantiation.`);
      }
      if (spec.environmentAsset && !envAsset) {
        throw new Error(`Missing required environmentAsset "${spec.environmentAsset}" during scene instantiation.`);
      }
      this.applyComposedAssets(
        composeSceneAssets(THREE, {
          characterModule: charAsset
            ? {
                id: charAsset.id,
                scriptModuleCode: charAsset.scriptModuleCode,
                factoryName: charAsset.factoryName,
                extractionMode: charAsset.extractionMode,
              }
            : undefined,
          environmentModule: envAsset
            ? {
                id: envAsset.id,
                scriptModuleCode: envAsset.scriptModuleCode,
                factoryName: envAsset.factoryName,
                extractionMode: envAsset.extractionMode,
              }
            : undefined,
          supportingCharacterModules: supModules,
          vehicleModules: vehModules,
          characterPlacement: spec.characterPlacement,
          environmentPlacement: spec.environmentPlacement,
          animationClip: spec.animationClip,
        })
      );
    }
  }

  public static async create(
    rawSpec: SceneSpec,
    width: number,
    height: number,
    resolvedAssets?: {
      character?: ImportedAsset;
      environment?: ImportedAsset;
      supportingCharacters?: any[];
      vehicles?: any[];
      missing?: string[];
    }
  ): Promise<ThreeSoftwareSceneRenderer> {
    const spec = normalizeSceneSpec(rawSpec);
    const renderer = new ThreeSoftwareSceneRenderer(spec, width, height, resolvedAssets, true);
    const supModules = toSupportingModules(resolvedAssets?.supportingCharacters);
    const vehModules = toVehicleModules(resolvedAssets?.vehicles);

    if (
      spec.characterAsset ||
      spec.environmentAsset ||
      supModules?.length ||
      vehModules?.length
    ) {
      const charAsset = resolvedAssets?.character;
      const envAsset = resolvedAssets?.environment;
      if (spec.characterAsset && !charAsset) {
        renderer.dispose();
        throw new Error(`Missing required characterAsset "${spec.characterAsset}" during scene instantiation.`);
      }
      if (spec.environmentAsset && !envAsset) {
        renderer.dispose();
        throw new Error(`Missing required environmentAsset "${spec.environmentAsset}" during scene instantiation.`);
      }
      const composed = await composeSceneAssetsAsync(THREE, {
        characterModule: charAsset
          ? {
              id: charAsset.id,
              scriptModuleCode: charAsset.scriptModuleCode,
              factoryName: charAsset.factoryName,
              extractionMode: charAsset.extractionMode,
            }
          : undefined,
        environmentModule: envAsset
          ? {
              id: envAsset.id,
              scriptModuleCode: envAsset.scriptModuleCode,
              factoryName: envAsset.factoryName,
              extractionMode: envAsset.extractionMode,
            }
          : undefined,
        supportingCharacterModules: supModules,
        vehicleModules: vehModules,
        characterPlacement: spec.characterPlacement,
        environmentPlacement: spec.environmentPlacement,
        animationClip: spec.animationClip,
      });
      renderer.applyComposedAssets(composed);
    }
    return renderer;
  }

  public static verifyScene(rawSpec: any): { ok: boolean; error?: string; normalizedSpec: SceneSpec } {
    try {
      const normalized = normalizeSceneSpec(rawSpec);
      for (const objSpec of normalized.objects) {
        const obj = createObjectFromSpec(objSpec);
        if (!obj) throw new Error(`Failed to instantiate procedural object "${objSpec.id}"`);
      }
      return { ok: true, normalizedSpec: normalized };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || String(err),
        normalizedSpec: normalizeSceneSpec(rawSpec),
      };
    }
  }

  public static async verifySceneWithAssetsAsync(
    rawSpec: any,
    resolvedAssets?: {
      character?: ImportedAsset;
      environment?: ImportedAsset;
      supportingCharacters?: any[];
      vehicles?: any[];
      missing?: string[];
    }
  ): Promise<{
    ok: boolean;
    error?: string;
    normalizedSpec: SceneSpec;
    environmentAttached: boolean;
    charactersAttached: boolean;
    warnings: string[];
    environmentMeshes: number;
    characterMeshes: number;
    characterClips: number;
  }> {
    const baseCheck = ThreeSoftwareSceneRenderer.verifyScene(rawSpec);
    const warnings: string[] = [];
    if (!baseCheck.ok) {
      return {
        ok: false,
        error: baseCheck.error,
        normalizedSpec: baseCheck.normalizedSpec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    }

    const spec = baseCheck.normalizedSpec;
    const missing = resolvedAssets?.missing || [];
    if (missing.length > 0) {
      return {
        ok: false,
        error: missing.join('; '),
        normalizedSpec: spec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    }

    const supModules = toSupportingModules(resolvedAssets?.supportingCharacters);
    const vehModules = toVehicleModules(resolvedAssets?.vehicles);

    const expectsEnv = Boolean(spec.environmentAsset || spec.environmentAssetId);
    const expectsChar = Boolean(
      spec.characterAsset ||
        (spec.characterAssetIds && spec.characterAssetIds.length > 0) ||
        (supModules && supModules.length > 0)
    );

    if (!expectsEnv && !expectsChar && !(vehModules && vehModules.length > 0)) {
      return {
        ok: true,
        normalizedSpec: spec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    }

    if (expectsEnv && !resolvedAssets?.environment) {
      return {
        ok: false,
        error: `Environment asset "${spec.environmentAsset}" could not be resolved.`,
        normalizedSpec: spec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    }
    if (spec.characterAsset && !resolvedAssets?.character) {
      return {
        ok: false,
        error: `Character asset "${spec.characterAsset}" could not be resolved.`,
        normalizedSpec: spec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    }

    let composed: ComposedSceneResult | null = null;
    try {
      const charAsset = resolvedAssets?.character;
      const envAsset = resolvedAssets?.environment;
      composed = await composeSceneAssetsAsync(THREE, {
        characterModule: charAsset
          ? {
              id: charAsset.id,
              scriptModuleCode: charAsset.scriptModuleCode,
              factoryName: charAsset.factoryName,
              extractionMode: charAsset.extractionMode,
            }
          : undefined,
        environmentModule: envAsset
          ? {
              id: envAsset.id,
              scriptModuleCode: envAsset.scriptModuleCode,
              factoryName: envAsset.factoryName,
              extractionMode: envAsset.extractionMode,
            }
          : undefined,
        supportingCharacterModules: supModules,
        vehicleModules: vehModules,
        characterPlacement: spec.characterPlacement,
        environmentPlacement: spec.environmentPlacement,
        animationClip: spec.animationClip,
      });

      const environmentAttached = Boolean(
        !expectsEnv ||
          (composed.environmentInstance &&
            composed.environmentRoot &&
            composed.environmentInstance.stats.meshCount > 0)
      );
      if (expectsEnv && !environmentAttached) {
        throw new Error(`Environment asset "${spec.environmentAsset}" produced 0 meshes.`);
      }

      const expectedSupportingCount = supModules?.length || 0;
      const primaryCharOk = Boolean(
        !spec.characterAsset ||
          (composed.characterInstance &&
            composed.characterRoot &&
            composed.characterInstance.stats.meshCount > 0)
      );
      const supportingOk = composed.supportingCharacterRoots.length === expectedSupportingCount;
      const charactersAttached = Boolean(expectsChar && primaryCharOk && supportingOk);
      if (expectsChar && !charactersAttached) {
        throw new Error(`Character attachment failed for "${spec.characterAsset || spec.characterAssetIds?.join(', ')}".`);
      }

      if (spec.animationClip && composed.clips.length > 0) {
        const q = spec.animationClip.toLowerCase();
        const found = composed.clips.some((c) => c.name.toLowerCase() === q || c.name.toLowerCase().includes(q));
        if (!found) {
          warnings.push(
            `Requested animationClip "${spec.animationClip}" was not found on attached character(s); using default clip.`
          );
        }
      }

      return {
        ok: true,
        normalizedSpec: spec,
        environmentAttached: expectsEnv ? environmentAttached : false,
        charactersAttached: expectsChar ? charactersAttached : false,
        warnings,
        environmentMeshes: composed.environmentInstance?.stats.meshCount || 0,
        characterMeshes: composed.characterInstance?.stats.meshCount || 0,
        characterClips: composed.clips.length,
      };
    } catch (err: any) {
      return {
        ok: false,
        error: err?.message || String(err),
        normalizedSpec: spec,
        environmentAttached: false,
        charactersAttached: false,
        warnings,
        environmentMeshes: 0,
        characterMeshes: 0,
        characterClips: 0,
      };
    } finally {
      composed?.dispose();
    }
  }

  public applyLightingConfig(lighting?: LightingOverrideSpec): AppliedLightingSummary {
    const hasImportedEnv = Boolean(
      this.composedAssets?.environmentRoot ||
        this.spec.environmentAsset ||
        this.spec.environmentAssetId
    );
    const hasAnyImported = Boolean(
      hasImportedEnv ||
        this.composedAssets?.characterRoot ||
        this.spec.characterAsset ||
        this.spec.characterAssetIds?.length
    );
    const normalized = normalizeLightingSpec(lighting, this.spec.environment, hasAnyImported);
    this.spec.lighting = normalized;
    const summary = applyThreeLightingOverride(THREE, this.scene, normalized, this.lightingBaseline, {
      hasImportedEnvironment: hasImportedEnv,
      fallbackBackgroundColor: this.spec.background?.color,
      fallbackFog: this.spec.background?.fog || null,
    });
    this.appliedLighting = summary;
    return summary;
  }

  private applyComposedAssets(composed: ComposedSceneResult) {
    this.composedAssets = composed;
    this.scene.add(composed.rootGroup);
    if (composed.environmentRoot) {
      this.objectsMap.set('imported_environment', composed.environmentRoot);
    }
    if (composed.characterRoot) {
      this.objectsMap.set('imported_character', composed.characterRoot);
    }
    if (composed.environmentMeta.background) {
      this.lightingBaseline.background = composed.environmentMeta.background;
    }
    if (composed.environmentMeta.fog) {
      this.lightingBaseline.fog = composed.environmentMeta.fog;
    }
    this.applyLightingConfig(this.spec.lighting);
    if (composed.characterRoot && (!this.spec.camera?.shots || this.spec.camera.shots.length === 0)) {
      const center = new THREE.Vector3();
      new THREE.Box3().setFromObject(composed.characterRoot).getCenter(center);
      if (Number.isFinite(center.y)) {
        this.cameraLookAt.copy(center);
      }
    }
  }

  private animateCharacterPose(charGroup: THREE.Object3D, keyframes: any[], time: number) {
    const torsoPivot = charGroup.getObjectByName('char_torso_pivot');
    const headPivot = charGroup.getObjectByName('char_head_pivot');
    const rightArmPivot = charGroup.getObjectByName('char_right_arm_pivot');
    const forearmPivot = charGroup.getObjectByName('char_forearm_pivot');
    if (!torsoPivot || !headPivot || !rightArmPivot || !forearmPivot) return;

    let k0 = keyframes[0];
    let k1 = keyframes[keyframes.length - 1];
    for (let i = 0; i < keyframes.length - 1; i++) {
      if (time >= keyframes[i].time && time <= keyframes[i + 1].time) {
        k0 = keyframes[i];
        k1 = keyframes[i + 1];
        break;
      }
    }
    const tNorm = (time - k0.time) / Math.max(0.001, k1.time - k0.time);
    const ease = Math.min(1, Math.max(0, tNorm));
    const headPitch = (1 - ease) * k0.value.headPitch + ease * k1.value.headPitch;
    const torsoPitch = (1 - ease) * k0.value.torsoPitch + ease * k1.value.torsoPitch;
    const armReach = (1 - ease) * k0.value.armReach + ease * k1.value.armReach;

    torsoPivot.rotation.x = torsoPitch;
    torsoPivot.rotation.y = -armReach * 0.35;
    headPivot.rotation.x = headPitch;
    headPivot.rotation.y = -armReach * 0.65;
    rightArmPivot.rotation.x = 0.3 + armReach * 0.9;
    rightArmPivot.rotation.y = 0.2 + armReach * 0.8;
    rightArmPivot.rotation.z = 0.2 - armReach * 0.5;
    forearmPivot.rotation.x = -armReach * 0.7;
  }

  private stepScene(time: number, dt: number, frameIndex: number) {
    if (this.composedAssets) {
      if (frameIndex === 0) {
        this.composedAssets.seek(time);
      } else {
        this.composedAssets.update(dt, time);
      }
    }

    for (const anim of this.spec.animations || []) {
      const targetObj = this.objectsMap.get(anim.targetId);
      const targetLight = this.lightsMap.get(anim.targetId);
      if (anim.property === 'lightIntensity' && targetLight) {
        targetLight.intensity = interpolateNumber(anim.keyframes, time);
      } else if (anim.property === 'emissiveIntensity' && targetObj) {
        const val = interpolateNumber(anim.keyframes, time);
        targetObj.traverse((child: any) => {
          if (child.isMesh && child.material?.emissive) {
            child.material.emissiveIntensity = val;
          }
        });
      } else if (anim.property === 'action' && targetObj) {
        this.animateCharacterPose(targetObj, anim.keyframes, time);
      } else if (anim.property === 'position' && targetObj) {
        targetObj.position.copy(interpolateVector3(anim.keyframes, time));
      } else if (anim.property === 'rotation' && targetObj) {
        const rot = interpolateVector3(anim.keyframes, time);
        targetObj.rotation.set(rot.x, rot.y, rot.z);
      }
    }

    // Rain particle drift
    const rain = this.scene.getObjectByName('rain_particles') as THREE.Points | undefined;
    if (rain && rain.geometry) {
      const posAttr = rain.geometry.getAttribute('position') as THREE.BufferAttribute;
      const velAttr = rain.geometry.getAttribute('velocity') as THREE.BufferAttribute;
      if (posAttr && velAttr) {
        for (let i = 0; i < posAttr.count; i++) {
          let y = posAttr.getY(i) - velAttr.getX(i) * dt;
          if (y < 0) y = 12;
          posAttr.setY(i, y);
        }
      }
    }

    // Camera shot timeline transitions
    const shots = this.spec.camera?.shots || [];
    if (shots.length > 0) {
      let targetIdx = 0;
      for (let i = shots.length - 1; i >= 0; i--) {
        if (time >= shots[i].time) {
          targetIdx = i;
          break;
        }
      }
      const curShot = shots[targetIdx];
      const nextShot = targetIdx + 1 < shots.length ? shots[targetIdx + 1] : null;
      if (this.activeShotIdx !== targetIdx) {
        this.activeShotIdx = targetIdx;
      }
      const curPos = toVec3Tuple(curShot.position, [this.camera.position.x, this.camera.position.y, this.camera.position.z]);
      const curTgt = toVec3Tuple(curShot.target, [this.cameraLookAt.x, this.cameraLookAt.y, this.cameraLookAt.z]);
      const shotPos = new THREE.Vector3(curPos[0], curPos[1], curPos[2]);
      const shotTarget = new THREE.Vector3(curTgt[0], curTgt[1], curTgt[2]);
      if (nextShot) {
        const span = Math.max(0.2, nextShot.time - curShot.time);
        const alpha = Math.max(0, Math.min(1, (time - curShot.time) / span));
        const smooth = alpha * alpha * (3 - 2 * alpha) * 0.35;
        const nxtPos = toVec3Tuple(nextShot.position, curPos);
        const nxtTgt = toVec3Tuple(nextShot.target, curTgt);
        shotPos.lerp(new THREE.Vector3(nxtPos[0], nxtPos[1], nxtPos[2]), smooth);
        shotTarget.lerp(new THREE.Vector3(nxtTgt[0], nxtTgt[1], nxtTgt[2]), smooth);
      }
      this.camera.position.copy(shotPos);
      this.cameraLookAt.copy(shotTarget);
    } else if (frameIndex > 0) {
      // Gentle orbital sweep if no camera shots specified
      const angle = dt * 0.35;
      const offset = this.camera.position.clone().sub(this.cameraLookAt);
      offset.applyAxisAngle(new THREE.Vector3(0, 1, 0), angle);
      this.camera.position.copy(this.cameraLookAt).add(offset);
    }

    this.camera.lookAt(this.cameraLookAt);
    this.scene.updateMatrixWorld(true);
    this.camera.updateMatrixWorld(true);
  }

  public renderFrame(time: number, dt: number, frameIndex: number): Uint8Array {
    this.stepScene(time, dt, frameIndex);

    const W = this.width;
    const H = this.height;
    const rgba = this.rgba;
    const zbuf = this.zbuf;

    // 1. Clear framebuffer to background color/sky & reset z-buffer
    const applied = this.appliedLighting || this.applyLightingConfig(this.spec.lighting);
    const presetDef = LIGHTING_PRESETS[applied.preset] || LIGHTING_PRESETS.original;
    let bgColor: THREE.Color;
    let usingBaselineBg = false;
    if (this.scene.background instanceof THREE.Color) {
      bgColor = this.scene.background;
      usingBaselineBg = this.scene.background === this.lightingBaseline.background;
    } else if (applied.preset !== 'original') {
      bgColor = new THREE.Color(presetDef.backgroundColor);
    } else {
      bgColor = new THREE.Color(this.composedAssets?.environmentRoot ? '#8db4d4' : (this.spec.background?.color || '#0d111a'));
      usingBaselineBg = true;
    }
    const bgSrgb = new THREE.Color();
    bgColor.getRGB(bgSrgb, THREE.SRGBColorSpace);
    const bgScale = (usingBaselineBg ? applied.backgroundDimFactor : 1.0) * applied.skyExposureFactor;
    const bgR = clampByte(bgSrgb.r * bgScale * 255);
    const bgG = clampByte(bgSrgb.g * bgScale * 255);
    const bgB = clampByte(bgSrgb.b * bgScale * 255);

    const isDarkSky = (bgR + bgG + bgB) / 3 < 45;
    for (let y = 0; y < H; y++) {
      const skyShade = 1.0 + (1 - y / H) * (isDarkSky ? 0.06 : 0.14);
      const rr = clampByte(bgR * skyShade);
      const gg = clampByte(bgG * skyShade);
      const bb = clampByte(bgB * skyShade);
      const rowOffset = y * W;
      for (let x = 0; x < W; x++) {
        const p = rowOffset + x;
        zbuf[p] = 1.0;
        const i = p * 4;
        rgba[i] = rr;
        rgba[i + 1] = gg;
        rgba[i + 2] = bb;
        rgba[i + 3] = 255;
      }
    }

    // 2. Collect world-space lights
    const lights: LightInfo[] = [];
    const tmpPos = new THREE.Vector3();
    this.scene.traverse((obj: any) => {
      if (!obj.visible || !obj.isLight) return;
      obj.getWorldPosition(tmpPos);
      const c = obj.color instanceof THREE.Color ? obj.color : new THREE.Color(0xffffff);
      const gc = obj.groundColor instanceof THREE.Color ? obj.groundColor : new THREE.Color(0x1e293b);
      let ltype: LightInfo['type'] = 'ambient';
      if (obj.isDirectionalLight) ltype = 'directional';
      else if (obj.isHemisphereLight) ltype = 'hemisphere';
      else if (obj.isPointLight) ltype = 'point';
      else if (obj.isSpotLight) ltype = 'spot';
      lights.push({
        type: ltype,
        r: c.r,
        g: c.g,
        b: c.b,
        groundR: gc.r,
        groundG: gc.g,
        groundB: gc.b,
        intensity: obj.intensity ?? 1,
        px: tmpPos.x,
        py: tmpPos.y,
        pz: tmpPos.z,
      });
    });

    if (lights.length === 0) {
      lights.push(
        { type: 'ambient', r: 0.4, g: 0.45, b: 0.55, groundR: 0, groundG: 0, groundB: 0, intensity: 1, px: 0, py: 0, pz: 0 },
        { type: 'directional', r: 1, g: 0.96, b: 0.9, groundR: 0, groundG: 0, groundB: 0, intensity: 1.4, px: 6, py: 9, pz: 5 }
      );
    }

    const viewProj = new THREE.Matrix4().multiplyMatrices(this.camera.projectionMatrix, this.camera.matrixWorldInverse);
    const fogObj = this.scene.fog instanceof THREE.Fog ? this.scene.fog : null;
    const fogSrgb = new THREE.Color();
    if (fogObj) fogObj.color.getRGB(fogSrgb, THREE.SRGBColorSpace);
    const fogR = fogObj ? fogSrgb.r * 255 : bgR;
    const fogG = fogObj ? fogSrgb.g * 255 : bgG;
    const fogB = fogObj ? fogSrgb.b * 255 : bgB;
    const fogNear = fogObj ? fogObj.near : 9999;
    const fogFar = fogObj ? fogObj.far : 9999;

    const halfW = W * 0.5;
    const halfH = H * 0.5;

    const va = new THREE.Vector3();
    const vb = new THREE.Vector3();
    const vc = new THREE.Vector3();
    const edge1 = new THREE.Vector3();
    const edge2 = new THREE.Vector3();
    const faceN = new THREE.Vector3();
    const triCenter = new THREE.Vector3();
    const lightDir = new THREE.Vector3();
    const mvp = new THREE.Matrix4();

    // 3. Rasterize all Three.js meshes
    this.scene.traverse((obj: any) => {
      if (!obj.visible) return;

      if (obj.isPoints && obj.geometry) {
        const pos = obj.geometry.getAttribute('position');
        if (!pos) return;
        mvp.multiplyMatrices(viewProj, obj.matrixWorld);
        const me = mvp.elements;
        const pCol = obj.material?.color instanceof THREE.Color ? obj.material.color : new THREE.Color('#38bdf8');
        const pr = clampByte(pCol.r * 255);
        const pg = clampByte(pCol.g * 255);
        const pb = clampByte(pCol.b * 255);
        const step = Math.max(1, Math.floor(pos.count / 450));
        for (let i = 0; i < pos.count; i += step) {
          const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
          const cw = me[3] * x + me[7] * y + me[11] * z + me[15];
          if (cw <= 0.1) continue;
          const cx = (me[0] * x + me[4] * y + me[8] * z + me[12]) / cw;
          const cy = (me[1] * x + me[5] * y + me[9] * z + me[13]) / cw;
          const cz = (me[2] * x + me[6] * y + me[10] * z + me[14]) / cw;
          if (cz < -1 || cz > 1) continue;
          const sx = Math.round((cx + 1) * halfW);
          const sy = Math.round((1 - cy) * halfH);
          if (sx >= 1 && sx < W - 1 && sy >= 1 && sy < H - 1) {
            const zN = (cz + 1) * 0.5;
            const p = sy * W + sx;
            if (zN < zbuf[p]) {
              zbuf[p] = zN;
              const idx = p * 4;
              rgba[idx] = pr;
              rgba[idx + 1] = pg;
              rgba[idx + 2] = pb;
            }
          }
        }
        return;
      }

      if (!obj.isMesh || !obj.geometry) return;
      const geo = obj.geometry as THREE.BufferGeometry;
      const posAttr = geo.getAttribute('position');
      if (!posAttr) return;

      const uvAttr = geo.getAttribute('uv');
      const indexAttr = geo.getIndex();
      const totalIndices = indexAttr ? indexAttr.count : posAttr.count;
      const matList: any[] = Array.isArray(obj.material) ? obj.material : [obj.material];
      const matGroups =
        Array.isArray(obj.material) && geo.groups && geo.groups.length > 0
          ? geo.groups
          : [{ start: 0, count: totalIndices, materialIndex: 0 }];

      mvp.multiplyMatrices(viewProj, obj.matrixWorld);
      const mw = obj.matrixWorld.elements;
      const me = mvp.elements;

      for (const grp of matGroups) {
        const mat = matList[grp.materialIndex ?? 0] || matList[0];
        if (mat && mat.visible === false) continue;

        const baseColor = mat?.color instanceof THREE.Color ? mat.color : new THREE.Color(0x94a3b8);
        const emissive = mat?.emissive instanceof THREE.Color ? mat.emissive : new THREE.Color(0x000000);
        const emissiveInt = Number(mat?.emissiveIntensity ?? 0);
        const opacity = mat?.transparent ? Number(mat?.opacity ?? 1) : 1;
        if (opacity < 0.08) continue;

        const mapImg = mat?.map?.image;
        const texBuf: Uint8ClampedArray | undefined = mapImg?.__rgbaBuffer;
        const texW: number = mapImg?.__rgbaW || 0;
        const texH: number = mapImg?.__rgbaH || 0;
        const hasTex = Boolean(texBuf && texW > 0 && texH > 0 && uvAttr);
        const doubleSided = mat?.side === THREE.DoubleSide;

        const startTri = Math.floor((grp.start || 0) / 3);
        const maxTri = Math.floor(totalIndices / 3);
        const endTri = Math.min(maxTri, Math.floor(((grp.start || 0) + (grp.count || 0)) / 3));

        for (let t = startTri; t < endTri; t++) {
          const ia = indexAttr ? indexAttr.getX(t * 3) : t * 3;
          const ib = indexAttr ? indexAttr.getX(t * 3 + 1) : t * 3 + 1;
          const ic = indexAttr ? indexAttr.getX(t * 3 + 2) : t * 3 + 2;

        const ax = posAttr.getX(ia), ay = posAttr.getY(ia), az = posAttr.getZ(ia);
        const bx = posAttr.getX(ib), by = posAttr.getY(ib), bz = posAttr.getZ(ib);
        const cx = posAttr.getX(ic), cy = posAttr.getY(ic), cz = posAttr.getZ(ic);

        // World positions for accurate lighting
        va.set(
          mw[0] * ax + mw[4] * ay + mw[8] * az + mw[12],
          mw[1] * ax + mw[5] * ay + mw[9] * az + mw[13],
          mw[2] * ax + mw[6] * ay + mw[10] * az + mw[14]
        );
        vb.set(
          mw[0] * bx + mw[4] * by + mw[8] * bz + mw[12],
          mw[1] * bx + mw[5] * by + mw[9] * bz + mw[13],
          mw[2] * bx + mw[6] * by + mw[10] * bz + mw[14]
        );
        vc.set(
          mw[0] * cx + mw[4] * cy + mw[8] * cz + mw[12],
          mw[1] * cx + mw[5] * cy + mw[9] * cz + mw[13],
          mw[2] * cx + mw[6] * cy + mw[10] * cz + mw[14]
        );

        edge1.subVectors(vb, va);
        edge2.subVectors(vc, va);
        faceN.crossVectors(edge1, edge2);
        const nLen = faceN.length();
        if (nLen < 1e-8) continue;
        faceN.multiplyScalar(1 / nLen);

        triCenter.copy(va).add(vb).add(vc).multiplyScalar(1 / 3);

        // Clip coordinates
        const cPoly: ClipVertex[] = [
          {
            x: me[0] * ax + me[4] * ay + me[8] * az + me[12],
            y: me[1] * ax + me[5] * ay + me[9] * az + me[13],
            z: me[2] * ax + me[6] * ay + me[10] * az + me[14],
            w: me[3] * ax + me[7] * ay + me[11] * az + me[15],
            u: uvAttr ? uvAttr.getX(ia) : 0,
            v: uvAttr ? uvAttr.getY(ia) : 0,
          },
          {
            x: me[0] * bx + me[4] * by + me[8] * bz + me[12],
            y: me[1] * bx + me[5] * by + me[9] * bz + me[13],
            z: me[2] * bx + me[6] * by + me[10] * bz + me[14],
            w: me[3] * bx + me[7] * by + me[11] * bz + me[15],
            u: uvAttr ? uvAttr.getX(ib) : 0,
            v: uvAttr ? uvAttr.getY(ib) : 0,
          },
          {
            x: me[0] * cx + me[4] * cy + me[8] * cz + me[12],
            y: me[1] * cx + me[5] * cy + me[9] * cz + me[13],
            z: me[2] * cx + me[6] * cy + me[10] * cz + me[14],
            w: me[3] * cx + me[7] * cy + me[11] * cz + me[15],
            u: uvAttr ? uvAttr.getX(ic) : 0,
            v: uvAttr ? uvAttr.getY(ic) : 0,
          },
        ];

        const clipped = clipPolygonNear(cPoly);
        if (clipped.length < 3) continue;

        // Compute triangle lighting once per triangle
        let lr = applied.ambientFloor;
        let lg = applied.ambientFloor;
        let lb = applied.ambientFloor * 1.1;
        for (let li = 0; li < lights.length; li++) {
          const L = lights[li];
          if (L.type === 'ambient') {
            const k = L.intensity * 0.45;
            lr += L.r * k;
            lg += L.g * k;
            lb += L.b * k;
          } else if (L.type === 'hemisphere') {
            const up = faceN.y * 0.5 + 0.5;
            const k = L.intensity * 0.55;
            lr += (L.r * up + L.groundR * (1 - up)) * k;
            lg += (L.g * up + L.groundG * (1 - up)) * k;
            lb += (L.b * up + L.groundB * (1 - up)) * k;
          } else if (L.type === 'directional') {
            lightDir.set(L.px, L.py, L.pz).normalize();
            const ndl = Math.max(0.12, faceN.dot(lightDir));
            const k = L.intensity * ndl * 0.55;
            lr += L.r * k;
            lg += L.g * k;
            lb += L.b * k;
          } else {
            lightDir.set(L.px - triCenter.x, L.py - triCenter.y, L.pz - triCenter.z);
            const distSq = Math.max(0.5, lightDir.lengthSq());
            lightDir.normalize();
            const ndl = Math.max(0, faceN.dot(lightDir));
            const k = (L.intensity * ndl) / (1 + distSq * 0.09);
            lr += L.r * k;
            lg += L.g * k;
            lb += L.b * k;
          }
        }

        const expScale = applied.effectiveExposure;
        const fogDist = fogObj ? triCenter.distanceTo(this.camera.position) : 0;
        const fogMix = fogObj ? Math.max(0, Math.min(1, (fogDist - fogNear) / Math.max(0.1, fogFar - fogNear))) : 0;

        // Triangulate clipped polygon (fan)
        for (let k = 1; k < clipped.length - 1; k++) {
          const p0 = clipped[0];
          const p1 = clipped[k];
          const p2 = clipped[k + 1];

          const invW0 = 1 / Math.max(1e-5, p0.w);
          const invW1 = 1 / Math.max(1e-5, p1.w);
          const invW2 = 1 / Math.max(1e-5, p2.w);

          const x0 = (p0.x * invW0 + 1) * halfW;
          const y0 = (1 - p0.y * invW0) * halfH;
          const z0 = (p0.z * invW0 + 1) * 0.5;

          const x1 = (p1.x * invW1 + 1) * halfW;
          const y1 = (1 - p1.y * invW1) * halfH;
          const z1 = (p1.z * invW1 + 1) * 0.5;

          const x2 = (p2.x * invW2 + 1) * halfW;
          const y2 = (1 - p2.y * invW2) * halfH;
          const z2 = (p2.z * invW2 + 1) * 0.5;

          const area = (x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0);
          if (Math.abs(area) < 0.25) continue;
          if (!doubleSided && area > 0) continue; // screen y is flipped: CCW in NDC has area < 0

          const invArea = 1 / area;
          const minX = Math.max(0, Math.floor(Math.min(x0, x1, x2)));
          const maxX = Math.min(W - 1, Math.ceil(Math.max(x0, x1, x2)));
          const minY = Math.max(0, Math.floor(Math.min(y0, y1, y2)));
          const maxY = Math.min(H - 1, Math.ceil(Math.max(y0, y1, y2)));
          if (minX > maxX || minY > maxY) continue;

          // Filmic exposure scaling + linear-to-sRGB output encoding matching WebGLRenderer SRGBColorSpace
          const toneChannel = (lin: number) => {
            const x = Math.max(0, lin * expScale);
            const toned = Math.min(1, (x * 1.18) / (1.0 + 0.45 * x));
            return Math.pow(toned, 1 / 2.2);
          };

          // Flat material color precomputed when untextured
          const flatR = clampByte(
            (toneChannel(baseColor.r * lr + emissive.r * emissiveInt) * 255) * (1 - fogMix) + fogR * fogMix
          );
          const flatG = clampByte(
            (toneChannel(baseColor.g * lg + emissive.g * emissiveInt) * 255) * (1 - fogMix) + fogG * fogMix
          );
          const flatB = clampByte(
            (toneChannel(baseColor.b * lb + emissive.b * emissiveInt) * 255) * (1 - fogMix) + fogB * fogMix
          );

          for (let py = minY; py <= maxY; py++) {
            const pY = py + 0.5;
            for (let px = minX; px <= maxX; px++) {
              const pX = px + 0.5;
              const w0 = ((x1 - pX) * (y2 - pY) - (y1 - pY) * (x2 - pX)) * invArea;
              if (w0 < -0.001) continue;
              const w1 = ((x2 - pX) * (y0 - pY) - (y2 - pY) * (x0 - pX)) * invArea;
              if (w1 < -0.001) continue;
              const w2 = 1 - w0 - w1;
              if (w2 < -0.001) continue;

              const z = w0 * z0 + w1 * z1 + w2 * z2;
              if (z < 0 || z > 1) continue;

              const bufIdx = py * W + px;
              if (z < zbuf[bufIdx]) {
                zbuf[bufIdx] = z;
                const rgbaIdx = bufIdx * 4;
                if (hasTex && texBuf) {
                  const u = (w0 * p0.u + w1 * p1.u + w2 * p2.u) % 1;
                  const v = (w0 * p0.v + w1 * p1.v + w2 * p2.v) % 1;
                  const tx = ((u < 0 ? u + 1 : u) * (texW - 1)) | 0;
                  const ty = (((1 - (v < 0 ? v + 1 : v)) % 1) * (texH - 1)) | 0;
                  const tIdx = (Math.max(0, Math.min(texH - 1, ty)) * texW + Math.max(0, Math.min(texW - 1, tx))) * 4;
                  const tr = SRGB_TO_LINEAR[texBuf[tIdx]] * baseColor.r;
                  const tg = SRGB_TO_LINEAR[texBuf[tIdx + 1]] * baseColor.g;
                  const tb = SRGB_TO_LINEAR[texBuf[tIdx + 2]] * baseColor.b;
                  rgba[rgbaIdx] = clampByte((toneChannel(tr * lr + emissive.r * emissiveInt) * 255) * (1 - fogMix) + fogR * fogMix);
                  rgba[rgbaIdx + 1] = clampByte((toneChannel(tg * lg + emissive.g * emissiveInt) * 255) * (1 - fogMix) + fogG * fogMix);
                  rgba[rgbaIdx + 2] = clampByte((toneChannel(tb * lb + emissive.b * emissiveInt) * 255) * (1 - fogMix) + fogB * fogMix);
                } else {
                  rgba[rgbaIdx] = flatR;
                  rgba[rgbaIdx + 1] = flatG;
                  rgba[rgbaIdx + 2] = flatB;
                }
                rgba[rgbaIdx + 3] = 255;
              }
            }
          }
        }
      }
      }
    });

    return rgba;
  }

  public getSceneGraph(): THREE.Scene {
    return this.scene;
  }

  public dispose() {
    if (this.composedAssets) {
      this.composedAssets.dispose();
      this.composedAssets = null;
    }
    this.scene.traverse((obj: any) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((m: any) => m?.dispose?.());
      }
    });
    this.scene.clear();
    this.objectsMap.clear();
    this.lightsMap.clear();
  }
}
