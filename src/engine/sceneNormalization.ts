/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type {
  SceneSpec,
  ObjectSpec,
  CameraSpec,
  CameraShot,
  LightSpec,
  AnimationSpec,
  CharacterPlacement,
  AssetTransformPlacement,
  AssetPlacementConfig,
  SupportingCharacterSpec,
} from '../types/scene';
import { normalizeLightingSpec } from './lightingPresets';

/**
 * Robust Vector3 tuple normalizer.
 * Safely converts arrays [x, y, z], objects {x, y, z}, scalar numbers, or null/undefined
 * into a strictly valid, finite [number, number, number] tuple.
 * Eliminates "Spread syntax requires ...iterable not be null or undefined" permanently.
 */
export function toVec3Tuple(
  val: unknown,
  fallback: [number, number, number] = [0, 0, 0]
): [number, number, number] {
  if (Array.isArray(val)) {
    const rawX = val[0];
    const rawY = val[1];
    const rawZ = val[2];
    const x = rawX !== null && rawX !== undefined ? Number(rawX) : NaN;
    const y = rawY !== null && rawY !== undefined ? Number(rawY) : NaN;
    const z = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
    return [
      Number.isFinite(x) ? x : fallback[0],
      Number.isFinite(y) ? y : fallback[1],
      Number.isFinite(z) ? z : fallback[2],
    ];
  }

  if (val && typeof val === 'object') {
    const obj = val as Record<string, unknown>;
    const rawX = obj.x !== undefined ? obj.x : obj[0];
    const rawY = obj.y !== undefined ? obj.y : obj[1];
    const rawZ = obj.z !== undefined ? obj.z : obj[2];
    const x = rawX !== null && rawX !== undefined ? Number(rawX) : NaN;
    const y = rawY !== null && rawY !== undefined ? Number(rawY) : NaN;
    const z = rawZ !== null && rawZ !== undefined ? Number(rawZ) : NaN;
    return [
      Number.isFinite(x) ? x : fallback[0],
      Number.isFinite(y) ? y : fallback[1],
      Number.isFinite(z) ? z : fallback[2],
    ];
  }

  if (typeof val === 'number' && Number.isFinite(val)) {
    return [val, val, val];
  }

  return [fallback[0], fallback[1], fallback[2]];
}

/**
 * Normalizes an individual procedural or primitive 3D object descriptor.
 * Guarantees that position, rotation, and scale are ALWAYS non-null iterable tuples.
 */
export function normalizeObjectSpec(raw: any, index: number = 0): ObjectSpec {
  if (!raw || typeof raw !== 'object') {
    return {
      id: `obj-${index + 1}`,
      name: `Object ${index + 1}`,
      type: 'mesh',
      geometry: { shape: 'box', args: [1, 1, 1] },
      material: { color: '#94a3b8', roughness: 0.5, metalness: 0.1 },
      position: [0, 0, 0],
      rotation: [0, 0, 0],
      scale: [1, 1, 1],
      castShadow: true,
      receiveShadow: true,
    };
  }

  const id = String(raw.id || `obj-${index + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `obj-${index + 1}`;
  const name = typeof raw.name === 'string' ? raw.name.slice(0, 100) : `Object ${index + 1}`;
  const allowedTypes = ['model', 'character', 'mesh', 'group', 'particles'];
  const type: ObjectSpec['type'] = allowedTypes.includes(raw.type) ? raw.type : 'mesh';

  // Geometry
  const allowedShapes = [
    'box',
    'sphere',
    'cylinder',
    'capsule',
    'plane',
    'torus',
    'bed',
    'humanoid',
    'phone',
    'nightstand',
    'lamp',
    'car',
    'building',
    'terrain',
    'ring',
  ];
  const shape =
    raw.geometry && typeof raw.geometry.shape === 'string' && allowedShapes.includes(raw.geometry.shape)
      ? raw.geometry.shape
      : 'box';

  const defaultArgs: Record<string, number[]> = {
    plane: [10, 10],
    box: [1, 1, 1],
    sphere: [1, 32, 16],
    cylinder: [1, 1, 2, 32],
    capsule: [0.5, 1, 4, 16],
    torus: [1, 0.4, 16, 50],
    ring: [1, 2, 32],
    car: [4.2, 1.35, 1.85],
    bed: [2.2, 0.8, 1.6],
    humanoid: [1.8],
    phone: [0.08, 0.16, 0.008],
    nightstand: [0.6, 0.6, 0.5],
    lamp: [0.3, 0.5],
    building: [10, 25, 10],
    terrain: [40, 40, 32, 32],
  };

  const rawArgs = Array.isArray(raw.geometry?.args) ? raw.geometry.args : defaultArgs[shape] || [1, 1, 1];
  const safeArgs = rawArgs.map((v: any, i: number) => {
    const num = Number(v);
    const def = (defaultArgs[shape] && defaultArgs[shape][i]) ?? 1;
    return Number.isFinite(num) ? num : def;
  });

  // Material
  const colorStr = typeof raw.material?.color === 'string' ? raw.material.color : '#94a3b8';
  const roughness = Number.isFinite(Number(raw.material?.roughness))
    ? Math.max(0, Math.min(1, Number(raw.material.roughness)))
    : 0.5;
  const metalness = Number.isFinite(Number(raw.material?.metalness))
    ? Math.max(0, Math.min(1, Number(raw.material.metalness)))
    : 0.1;
  const emissiveStr = typeof raw.material?.emissive === 'string' ? raw.material.emissive : '#000000';
  const emissiveIntensity = Number.isFinite(Number(raw.material?.emissiveIntensity))
    ? Math.max(0, Number(raw.material.emissiveIntensity))
    : 0;

  // Safe vector tuples (position defaults to [0, 0, 0], rotation [0, 0, 0], scale [1, 1, 1])
  const position = toVec3Tuple(raw.position, [0, 0, 0]);
  const rotation = toVec3Tuple(raw.rotation, [0, 0, 0]);
  const scale = toVec3Tuple(raw.scale, [1, 1, 1]);

  const normalized: ObjectSpec = {
    id,
    name,
    type,
    geometry: {
      shape: shape as any,
      args: safeArgs,
    },
    material: {
      color: colorStr,
      roughness,
      metalness,
      emissive: emissiveStr,
      emissiveIntensity,
      wireframe: Boolean(raw.material?.wireframe),
      transparent: Boolean(raw.material?.transparent),
      opacity: Number.isFinite(Number(raw.material?.opacity))
        ? Math.max(0, Math.min(1, Number(raw.material.opacity)))
        : 1.0,
    },
    position,
    rotation,
    scale,
    castShadow: raw.castShadow !== undefined ? Boolean(raw.castShadow) : true,
    receiveShadow: raw.receiveShadow !== undefined ? Boolean(raw.receiveShadow) : true,
  };

  if (Array.isArray(raw.children) && raw.children.length > 0) {
    normalized.children = raw.children.map((child: any, cIdx: number) =>
      normalizeObjectSpec(child, cIdx)
    );
  }

  return normalized;
}

/**
 * Normalizes camera specification and all shot director sequences.
 */
export function normalizeCameraSpec(raw: any): CameraSpec {
  const fovNum = Number(raw?.fov);
  const fov = Number.isFinite(fovNum) ? Math.max(20, Math.min(120, fovNum)) : 45;
  const position = toVec3Tuple(raw?.position, [4, 3, 5]);
  const target = toVec3Tuple(raw?.target, [0, 1, 0]);

  const shots: CameraShot[] = [];
  if (Array.isArray(raw?.shots)) {
    for (let i = 0; i < raw.shots.length; i++) {
      const s = raw.shots[i];
      if (!s || typeof s !== 'object') continue;
      const sPos = toVec3Tuple(s.position, position);
      const sTarget = toVec3Tuple(s.target, target);
      const sTime = Number.isFinite(Number(s.time)) ? Math.max(0, Number(s.time)) : 0;
      const sName = typeof s.name === 'string' && s.name.trim() ? s.name.slice(0, 60) : `Shot ${i + 1}`;
      const sFov = Number.isFinite(Number(s.fov)) ? Math.max(20, Math.min(120, Number(s.fov))) : undefined;

      shots.push({
        name: sName,
        time: sTime,
        position: sPos,
        target: sTarget,
        fov: sFov,
      });
    }
  }

  return {
    type: 'perspective',
    fov,
    position,
    target,
    shots,
  };
}

/**
 * Normalizes light specifications.
 */
export function normalizeLightSpec(raw: any, index: number = 0): LightSpec {
  if (!raw || typeof raw !== 'object') {
    return {
      id: `light-${index + 1}`,
      type: 'directional',
      color: '#ffffff',
      intensity: 1.0,
      position: [5, 10, 5],
      castShadow: true,
    };
  }

  const id = String(raw.id || `light-${index + 1}`).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64) || `light-${index + 1}`;
  const allowedTypes = ['directional', 'ambient', 'point', 'spot', 'hemisphere'];
  const type: LightSpec['type'] = allowedTypes.includes(raw.type) ? raw.type : 'directional';
  const color = typeof raw.color === 'string' ? raw.color : '#ffffff';
  const intensity = Number.isFinite(Number(raw.intensity)) ? Math.max(0, Number(raw.intensity)) : 1.0;

  const normalized: LightSpec = {
    id,
    type,
    color,
    intensity,
  };

  if (raw.position !== undefined && raw.position !== null) {
    normalized.position = toVec3Tuple(raw.position, [5, 10, 5]);
  }
  if (typeof raw.groundColor === 'string') {
    normalized.groundColor = raw.groundColor;
  }
  if (raw.castShadow !== undefined) {
    normalized.castShadow = Boolean(raw.castShadow);
  }

  return normalized;
}

/**
 * Normalizes animation track specifications and keyframe coordinates.
 */
export function normalizeAnimationSpec(raw: any): AnimationSpec | null {
  if (!raw || typeof raw !== 'object' || typeof raw.targetId !== 'string') return null;

  const allowedProps = [
    'position',
    'rotation',
    'scale',
    'opacity',
    'lightIntensity',
    'emissiveIntensity',
    'vibrate',
    'action',
  ];
  if (!allowedProps.includes(raw.property)) return null;

  const keyframes = Array.isArray(raw.keyframes)
    ? raw.keyframes
        .filter((k: any) => k && typeof k === 'object' && Number.isFinite(Number(k.time)))
        .map((k: any) => {
          let val = k.value;
          if (['position', 'rotation', 'scale'].includes(raw.property)) {
            val = toVec3Tuple(val, [0, 0, 0]);
          }
          return {
            time: Math.max(0, Number(k.time)),
            value: val,
            easing: k.easing || 'linear',
          };
        })
        .sort((a: any, b: any) => a.time - b.time)
    : [];

  return {
    targetId: String(raw.targetId).trim(),
    property: raw.property,
    keyframes,
  };
}

/**
 * Master Scene Normalization Layer.
 * Guarantees that every required collection is an array, every 3D coordinate
 * is a valid finite tuple, and all optional assets are cleanly resolved.
 */
export function normalizeSceneSpec(raw: any): SceneSpec {
  const input = raw && typeof raw === 'object' ? raw : {};

  const id = typeof input.id === 'string' && input.id.trim()
    ? input.id.trim()
    : `scene-${Date.now().toString(36)}`;

  const title = typeof input.title === 'string' && input.title.trim()
    ? input.title.trim().slice(0, 120)
    : 'Untitled 3D Scene';

  const description = typeof input.description === 'string'
    ? input.description.slice(0, 500)
    : '';

  const duration = Number.isFinite(Number(input.duration))
    ? Math.max(1, Math.min(120, Number(input.duration)))
    : 8;

  const fps = Number.isFinite(Number(input.fps))
    ? Math.max(15, Math.min(60, Number(input.fps)))
    : 30;

  const allowedEnvs = ['dawn', 'cyberpunk', 'studio', 'night', 'space', 'sunset'];
  const environment = allowedEnvs.includes(input.environment) ? input.environment : 'studio';

  // Camera
  const camera = normalizeCameraSpec(input.camera);

  // Background
  const bgColor = typeof input.background?.color === 'string' ? input.background.color : '#0f172a';
  const background: SceneSpec['background'] = {
    color: bgColor,
    fog: input.background?.fog && typeof input.background.fog === 'object'
      ? {
          color: typeof input.background.fog.color === 'string' ? input.background.fog.color : bgColor,
          near: Number.isFinite(Number(input.background.fog.near)) ? Number(input.background.fog.near) : 10,
          far: Number.isFinite(Number(input.background.fog.far)) ? Number(input.background.fog.far) : 50,
        }
      : undefined,
  };

  // Objects
  const rawObjects = Array.isArray(input.objects) ? input.objects : [];
  const objects = rawObjects.map((obj: any, idx: number) => normalizeObjectSpec(obj, idx));

  // Lights
  const rawLights = Array.isArray(input.lights) ? input.lights : [];
  const lights = rawLights.length > 0
    ? rawLights.map((l: any, idx: number) => normalizeLightSpec(l, idx))
    : [
        normalizeLightSpec({
          id: 'dir-key',
          type: 'directional',
          color: '#ffffff',
          intensity: 1.5,
          position: [5, 10, 5],
          castShadow: true,
        }, 0),
        normalizeLightSpec({
          id: 'hemi-fill',
          type: 'hemisphere',
          color: '#e0f2fe',
          groundColor: '#1e293b',
          intensity: 0.6,
        }, 1),
      ];

  // Animations
  const rawAnims = Array.isArray(input.animations) ? input.animations : [];
  const animations = rawAnims
    .map((a: any) => normalizeAnimationSpec(a))
    .filter((a: any): a is AnimationSpec => a !== null);

  // Assets & Placements
  const rawEnvAsset =
    typeof input.environmentAsset === 'string' && input.environmentAsset.trim()
      ? input.environmentAsset.trim()
      : typeof input.environmentAssetId === 'string' && input.environmentAssetId.trim()
        ? input.environmentAssetId.trim()
        : undefined;

  const environmentAsset = rawEnvAsset;

  const rawCharIds: string[] = Array.isArray(input.characterAssetIds)
    ? input.characterAssetIds
        .filter((c: any) => typeof c === 'string' && c.trim())
        .map((c: string) => c.trim())
    : [];

  const explicitCharacterAsset =
    typeof input.characterAsset === 'string' && input.characterAsset.trim()
      ? input.characterAsset.trim()
      : undefined;

  const characterAsset = explicitCharacterAsset || rawCharIds[0] || undefined;

  const normalizeTransformPlacement = (raw: any): AssetTransformPlacement | undefined => {
    if (!raw || typeof raw !== 'object') return undefined;
    return {
      position: raw.position ? toVec3Tuple(raw.position, [0, 0, 0]) : undefined,
      rotation: raw.rotation ? toVec3Tuple(raw.rotation, [0, 0, 0]) : undefined,
      rotationY: Number.isFinite(Number(raw.rotationY)) ? Number(raw.rotationY) : undefined,
      scale:
        Number.isFinite(Number(raw.scale)) && Number(raw.scale) > 0
          ? Math.max(0.05, Math.min(20, Number(raw.scale)))
          : undefined,
      roomName: typeof raw.roomName === 'string' ? raw.roomName.slice(0, 80) : undefined,
      alignToFloor: raw.alignToFloor !== undefined ? Boolean(raw.alignToFloor) : true,
    };
  };

  const rawAssetPlacement =
    input.assetPlacement && typeof input.assetPlacement === 'object' ? input.assetPlacement : undefined;

  const hasFlatPlacement = Boolean(
    rawAssetPlacement &&
      (rawAssetPlacement.position !== undefined ||
        rawAssetPlacement.rotation !== undefined ||
        rawAssetPlacement.rotationY !== undefined ||
        rawAssetPlacement.scale !== undefined ||
        rawAssetPlacement.roomName !== undefined ||
        rawAssetPlacement.alignToFloor !== undefined)
  );

  const environmentPlacement = normalizeTransformPlacement(
    input.environmentPlacement || rawAssetPlacement?.environment
  );

  const characterPlacement: CharacterPlacement | undefined = normalizeTransformPlacement(
    input.characterPlacement ||
      rawAssetPlacement?.character ||
      (hasFlatPlacement ? rawAssetPlacement : undefined)
  );

  let supportingCharacters: SupportingCharacterSpec[] | undefined = Array.isArray(input.supportingCharacters)
    ? input.supportingCharacters
        .filter((s: any) => s && typeof s.assetId === 'string' && s.assetId.trim())
        .map((s: any, idx: number) => ({
          assetId: String(s.assetId).trim(),
          label: typeof s.label === 'string' ? s.label.slice(0, 60) : `Supporting Character ${idx + 1}`,
          animationClip: typeof s.animationClip === 'string' ? s.animationClip.slice(0, 100) : undefined,
          isNpc: Boolean(s.isNpc),
          outfitVariant: typeof s.outfitVariant === 'number' ? s.outfitVariant : idx,
          shirtColor: typeof s.shirtColor === 'string' ? s.shirtColor : undefined,
          pantsColor: typeof s.pantsColor === 'string' ? s.pantsColor : undefined,
          hairColor: typeof s.hairColor === 'string' ? s.hairColor : undefined,
          placement: normalizeTransformPlacement(s.placement),
        }))
    : undefined;

  // Map extra characterAssetIds into supportingCharacters when not explicitly populated
  const extraCharIds =
    rawCharIds.length > 0
      ? rawCharIds.slice(explicitCharacterAsset && rawCharIds[0] !== explicitCharacterAsset ? 0 : 1)
      : [];

  if ((!supportingCharacters || supportingCharacters.length === 0) && extraCharIds.length > 0) {
    const perCharPlacements = rawAssetPlacement?.characters;
    supportingCharacters = extraCharIds.map((cid, idx) => {
      const customPl = Array.isArray(perCharPlacements)
        ? perCharPlacements[idx + 1]
        : perCharPlacements && typeof perCharPlacements === 'object'
          ? perCharPlacements[cid]
          : undefined;
      return {
        assetId: cid,
        label: `Character ${idx + 2}`,
        isNpc: false,
        outfitVariant: cid === characterAsset ? idx + 1 : idx,
        placement: normalizeTransformPlacement(customPl),
      };
    });
  }

  const normalizedCharIds: string[] | undefined =
    rawCharIds.length > 0
      ? rawCharIds
      : characterAsset
        ? [characterAsset, ...(supportingCharacters || []).map((s) => s.assetId)]
        : supportingCharacters && supportingCharacters.length > 0
          ? supportingCharacters.map((s) => s.assetId)
          : undefined;

  let assetPlacement: AssetPlacementConfig | undefined = undefined;
  if (rawAssetPlacement || environmentPlacement || characterPlacement) {
    const charactersNorm: Record<string, AssetTransformPlacement> | AssetTransformPlacement[] | undefined =
      Array.isArray(rawAssetPlacement?.characters)
        ? rawAssetPlacement.characters
            .map((p: any) => normalizeTransformPlacement(p))
            .filter((p: any): p is AssetTransformPlacement => Boolean(p))
        : rawAssetPlacement?.characters && typeof rawAssetPlacement.characters === 'object'
          ? Object.fromEntries(
              Object.entries(rawAssetPlacement.characters)
                .map(([k, v]) => [k, normalizeTransformPlacement(v)])
                .filter(([, v]) => Boolean(v))
            )
          : undefined;

    assetPlacement = {
      ...(hasFlatPlacement ? normalizeTransformPlacement(rawAssetPlacement) : {}),
      ...(environmentPlacement ? { environment: environmentPlacement } : {}),
      ...(characterPlacement ? { character: characterPlacement } : {}),
      ...(charactersNorm ? { characters: charactersNorm } : {}),
    };
  }

  const vehicleAssets: string[] | undefined = Array.isArray(input.vehicleAssets)
    ? input.vehicleAssets
        .filter((v: any) => typeof v === 'string' && v.trim())
        .map((v: string) => v.trim())
    : undefined;

  const autoNpcs = Number.isFinite(Number(input.autoNpcs)) && Number(input.autoNpcs) > 0
    ? Math.max(0, Math.min(8, Math.round(Number(input.autoNpcs))))
    : undefined;

  const autoVehicles = typeof input.autoVehicles === 'boolean' ? input.autoVehicles : undefined;
  const animationClip = typeof input.animationClip === 'string' && input.animationClip.trim()
    ? input.animationClip.trim()
    : undefined;

  const audio = input.audio && typeof input.audio === 'object' && input.audio.type
    ? {
        type: input.audio.type,
        triggerTime: Number.isFinite(Number(input.audio.triggerTime)) ? Number(input.audio.triggerTime) : 0,
        duration: Number.isFinite(Number(input.audio.duration)) ? Number(input.audio.duration) : 3,
        description: typeof input.audio.description === 'string' ? input.audio.description : undefined,
      }
    : undefined;

  const customJsCode = typeof input.customJsCode === 'string' && input.customJsCode.trim()
    ? input.customJsCode
    : undefined;

  const hasImportedAssets = Boolean(
    characterAsset ||
      environmentAsset ||
      (normalizedCharIds && normalizedCharIds.length > 0) ||
      (supportingCharacters && supportingCharacters.length > 0) ||
      (vehicleAssets && vehicleAssets.length > 0)
  );
  const lighting = normalizeLightingSpec(input.lighting, environment, hasImportedAssets);

  return {
    id,
    title,
    description,
    duration,
    fps,
    environment,
    lighting,
    camera,
    background,
    objects,
    lights,
    animations,
    characterAsset,
    environmentAsset,
    environmentAssetId: environmentAsset,
    characterAssetIds: normalizedCharIds && normalizedCharIds.length > 0 ? normalizedCharIds : undefined,
    characterPlacement,
    environmentPlacement,
    assetPlacement,
    supportingCharacters: supportingCharacters && supportingCharacters.length > 0 ? supportingCharacters : undefined,
    vehicleAssets: vehicleAssets && vehicleAssets.length > 0 ? vehicleAssets : undefined,
    autoNpcs,
    autoVehicles,
    animationClip,
    audio,
    customJsCode,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };
}

