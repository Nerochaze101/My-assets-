/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type * as THREE from 'three';
import type { LightingOverrideSpec, LightingPresetId } from '../types/scene.ts';

export interface LightingPresetDefinition {
  id: LightingPresetId;
  label: string;
  description: string;
  exposure: number;
  ambientIntensity: number;
  hemisphereIntensity: number;
  directionalIntensity: number;
  pointIntensity: number;
  environmentIntensity: number;
  importedLightsScale: number;
  directionalColor: string;
  hemisphereSkyColor: string;
  hemisphereGroundColor: string;
  ambientColor: string;
  pointWarmColor: string;
  colorBlend: number;
  pointColorBlend: number;
  backgroundColor: string;
  fogColor: string;
  backgroundDimFactor: number;
  emissiveScale: number;
  keepDaylightTextureSky: boolean;
}

export const LIGHTING_PRESETS: Record<LightingPresetId, LightingPresetDefinition> = {
  original: {
    id: 'original',
    label: 'Original',
    description: 'Restore imported environment & scene baseline lighting',
    exposure: 1.0,
    ambientIntensity: 1.0,
    hemisphereIntensity: 1.0,
    directionalIntensity: 1.0,
    pointIntensity: 1.0,
    environmentIntensity: 0.35,
    importedLightsScale: 1.0,
    directionalColor: '#ffffff',
    hemisphereSkyColor: '#dbeafe',
    hemisphereGroundColor: '#1e293b',
    ambientColor: '#ffffff',
    pointWarmColor: '#ffd9a8',
    colorBlend: 0,
    pointColorBlend: 0,
    backgroundColor: '#0f172a',
    fogColor: '#0f172a',
    backgroundDimFactor: 1.0,
    emissiveScale: 1.0,
    keepDaylightTextureSky: true,
  },
  natural: {
    id: 'natural',
    label: 'Natural',
    description: 'Balanced organic contrast without blown-out whites or neon foliage',
    exposure: 0.88,
    ambientIntensity: 0.45,
    hemisphereIntensity: 0.72,
    directionalIntensity: 0.88,
    pointIntensity: 0.85,
    environmentIntensity: 0.28,
    importedLightsScale: 0.72,
    directionalColor: '#fff6ea',
    hemisphereSkyColor: '#d4e7f7',
    hemisphereGroundColor: '#485242',
    ambientColor: '#dce6f2',
    pointWarmColor: '#ffcf96',
    colorBlend: 0.35,
    pointColorBlend: 0.2,
    backgroundColor: '#8eb4d4',
    fogColor: '#acc6db',
    backgroundDimFactor: 0.86,
    emissiveScale: 0.92,
    keepDaylightTextureSky: true,
  },
  daylight: {
    id: 'daylight',
    label: 'Daylight',
    description: 'Crisp sunlit exterior with clean sky bounce',
    exposure: 1.02,
    ambientIntensity: 0.65,
    hemisphereIntensity: 0.9,
    directionalIntensity: 1.15,
    pointIntensity: 0.85,
    environmentIntensity: 0.42,
    importedLightsScale: 0.92,
    directionalColor: '#fffdf5',
    hemisphereSkyColor: '#cfe8ff',
    hemisphereGroundColor: '#56644a',
    ambientColor: '#e2eef8',
    pointWarmColor: '#ffe2b8',
    colorBlend: 0.35,
    pointColorBlend: 0.15,
    backgroundColor: '#9dc8ea',
    fogColor: '#bdd8ec',
    backgroundDimFactor: 1.0,
    emissiveScale: 1.0,
    keepDaylightTextureSky: true,
  },
  overcast: {
    id: 'overcast',
    label: 'Overcast',
    description: 'Diffused cloud-cover sky with softened shadows',
    exposure: 0.82,
    ambientIntensity: 0.75,
    hemisphereIntensity: 0.95,
    directionalIntensity: 0.42,
    pointIntensity: 0.95,
    environmentIntensity: 0.38,
    importedLightsScale: 0.68,
    directionalColor: '#dbe5ef',
    hemisphereSkyColor: '#b7c7d6',
    hemisphereGroundColor: '#475059',
    ambientColor: '#b8c5d1',
    pointWarmColor: '#ffd49e',
    colorBlend: 0.6,
    pointColorBlend: 0.25,
    backgroundColor: '#7a8896',
    fogColor: '#8b99a6',
    backgroundDimFactor: 0.65,
    emissiveScale: 0.95,
    keepDaylightTextureSky: false,
  },
  sunset: {
    id: 'sunset',
    label: 'Sunset',
    description: 'Golden-hour sun warmth with twilight horizon haze',
    exposure: 0.84,
    ambientIntensity: 0.36,
    hemisphereIntensity: 0.56,
    directionalIntensity: 1.05,
    pointIntensity: 1.15,
    environmentIntensity: 0.22,
    importedLightsScale: 0.62,
    directionalColor: '#ff964f',
    hemisphereSkyColor: '#f29f74',
    hemisphereGroundColor: '#292136',
    ambientColor: '#784e5e',
    pointWarmColor: '#ffb066',
    colorBlend: 0.78,
    pointColorBlend: 0.45,
    backgroundColor: '#2d1c33',
    fogColor: '#4c2c3e',
    backgroundDimFactor: 0.42,
    emissiveScale: 1.0,
    keepDaylightTextureSky: false,
  },
  night: {
    id: 'night',
    label: 'Night',
    description: 'Moonlit nocturnal exterior with dark sky and gentle interior accents',
    exposure: 0.45,
    ambientIntensity: 0.16,
    hemisphereIntensity: 0.22,
    directionalIntensity: 0.30,
    pointIntensity: 0.85,
    environmentIntensity: 0.08,
    importedLightsScale: 0.22,
    directionalColor: '#6b8fd4',
    hemisphereSkyColor: '#1d2d52',
    hemisphereGroundColor: '#070a12',
    ambientColor: '#1a2744',
    pointWarmColor: '#ffb86c',
    colorBlend: 0.9,
    pointColorBlend: 0.55,
    backgroundColor: '#070d1f',
    fogColor: '#091126',
    backgroundDimFactor: 0.12,
    emissiveScale: 0.48,
    keepDaylightTextureSky: false,
  },
  dark_cinematic: {
    id: 'dark_cinematic',
    label: 'Dark Cinematic',
    description: 'High-contrast low-key rim light with deep shadow falloff',
    exposure: 0.50,
    ambientIntensity: 0.08,
    hemisphereIntensity: 0.16,
    directionalIntensity: 0.48,
    pointIntensity: 0.80,
    environmentIntensity: 0.09,
    importedLightsScale: 0.22,
    directionalColor: '#9cb8e8',
    hemisphereSkyColor: '#24324a',
    hemisphereGroundColor: '#06070c',
    ambientColor: '#131a29',
    pointWarmColor: '#ffbe78',
    colorBlend: 0.85,
    pointColorBlend: 0.45,
    backgroundColor: '#06080f',
    fogColor: '#080b12',
    backgroundDimFactor: 0.09,
    emissiveScale: 0.55,
    keepDaylightTextureSky: false,
  },
};

export const LIGHTING_PRESET_LIST: LightingPresetDefinition[] = [
  LIGHTING_PRESETS.original,
  LIGHTING_PRESETS.natural,
  LIGHTING_PRESETS.daylight,
  LIGHTING_PRESETS.overcast,
  LIGHTING_PRESETS.sunset,
  LIGHTING_PRESETS.night,
  LIGHTING_PRESETS.dark_cinematic,
];

export function clampNum(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, n));
}

export function buildPresetLightingSpec(
  presetId: LightingPresetId,
  modeOrOverrides?: 'original' | 'preset' | 'custom' | Partial<LightingOverrideSpec>
): LightingOverrideSpec {
  const def = LIGHTING_PRESETS[presetId] || LIGHTING_PRESETS.natural;
  const isOverrideObj = Boolean(modeOrOverrides && typeof modeOrOverrides === 'object');
  const overrides = isOverrideObj ? (modeOrOverrides as Partial<LightingOverrideSpec>) : undefined;
  const mode: LightingOverrideSpec['mode'] =
    typeof modeOrOverrides === 'string'
      ? modeOrOverrides
      : overrides?.mode || (isOverrideObj ? 'custom' : def.id === 'original' ? 'original' : 'preset');

  const spec: LightingOverrideSpec = {
    mode,
    preset: def.id,
    exposure: def.exposure,
    ambientIntensity: def.ambientIntensity,
    hemisphereIntensity: def.hemisphereIntensity,
    directionalIntensity: def.directionalIntensity,
    pointIntensity: def.pointIntensity,
    environmentIntensity: def.environmentIntensity,
    importedLightsScale: def.importedLightsScale,
  };

  if (!overrides) return spec;
  return normalizeLightingSpec({ ...spec, ...overrides, preset: def.id, mode });
}

export function getDefaultLightingSpec(
  environment?: string,
  hasImportedAssets?: boolean
): LightingOverrideSpec {
  if (environment === 'night') {
    return buildPresetLightingSpec('night', 'preset');
  }
  if (environment === 'sunset') {
    return buildPresetLightingSpec('sunset', 'preset');
  }
  if (hasImportedAssets) {
    return buildPresetLightingSpec('natural', 'preset');
  }
  return buildPresetLightingSpec('original', 'original');
}

export function normalizeLightingSpec(
  raw: any,
  environment?: string,
  hasImportedAssets?: boolean
): LightingOverrideSpec {
  if (!raw || typeof raw !== 'object') {
    return getDefaultLightingSpec(environment, hasImportedAssets);
  }

  const allowedPresets: LightingPresetId[] = [
    'original',
    'natural',
    'daylight',
    'overcast',
    'sunset',
    'night',
    'dark_cinematic',
  ];
  const preset: LightingPresetId = allowedPresets.includes(raw.preset)
    ? raw.preset
    : environment === 'night'
      ? 'night'
      : environment === 'sunset'
        ? 'sunset'
        : hasImportedAssets
          ? 'natural'
          : 'original';

  const base = LIGHTING_PRESETS[preset] || LIGHTING_PRESETS.original;
  const allowedModes = ['original', 'preset', 'custom'];
  const mode: LightingOverrideSpec['mode'] = allowedModes.includes(raw.mode)
    ? raw.mode
    : preset === 'original'
      ? 'original'
      : 'preset';

  return {
    mode,
    preset,
    exposure: clampNum(raw.exposure, 0.1, 2.5, base.exposure),
    ambientIntensity: clampNum(raw.ambientIntensity, 0, 3.0, base.ambientIntensity),
    hemisphereIntensity: clampNum(raw.hemisphereIntensity, 0, 3.0, base.hemisphereIntensity),
    directionalIntensity: clampNum(raw.directionalIntensity, 0, 4.0, base.directionalIntensity),
    pointIntensity: clampNum(raw.pointIntensity, 0, 4.0, base.pointIntensity),
    environmentIntensity: clampNum(raw.environmentIntensity, 0, 2.0, base.environmentIntensity),
    importedLightsScale: clampNum(raw.importedLightsScale, 0, 2.5, base.importedLightsScale),
  };
}

type LightRole = 'environment' | 'character' | 'vehicle' | 'scene';

interface LightBaseline {
  intensity: number;
  colorHex: number;
  groundColorHex?: number;
  role: LightRole;
}

export interface LightingBaselineState {
  background: any;
  fog: any;
}

function inferLightRole(light: any): LightRole {
  let cur: any = light;
  while (cur) {
    const name = String(cur.name || '');
    const role = String(cur.userData?.assetRole || '');
    if (name === 'imported_environment_root' || role === 'environment') return 'environment';
    if (
      name === 'imported_character_root' ||
      name.startsWith('supporting_character_') ||
      name.startsWith('npc_clone_') ||
      role === 'character'
    ) {
      return 'character';
    }
    if (role === 'vehicle') return 'vehicle';
    cur = cur.parent;
  }
  return 'scene';
}

function isAutoGeneratedDefaultLight(light: any): boolean {
  const id = String(light?.name || '');
  return id === 'dir-light' || id === 'hemi-light' || id === 'dir-key' || id === 'hemi-fill';
}

export interface AppliedLightingSummary {
  preset: LightingPresetId;
  mode: LightingOverrideSpec['mode'];
  effectiveExposure: number;
  effectiveEnvIntensity: number;
  ambientFloor: number;
  emissiveScale: number;
  backgroundDimFactor: number;
  skyExposureFactor: number;
}

/**
 * Applies non-destructive lighting, exposure, environment IBL, sky background,
 * and fog overrides across both WebGL SceneEngine and headless ThreeSoftwareSceneRenderer.
 * Never mutates source ImportedAsset records or material textures/roughness/metalness/normal maps.
 */
export function applyThreeLightingOverride(
  THREE_LIB: typeof THREE,
  scene: THREE.Scene,
  rawLighting: LightingOverrideSpec | undefined,
  baseline: LightingBaselineState,
  options: {
    hasImportedEnvironment: boolean;
    renderer?: THREE.WebGLRenderer;
    fallbackBackgroundColor?: string;
    fallbackFog?: { color: string; near: number; far: number } | null;
  }
): AppliedLightingSummary {
  const lighting = rawLighting || getDefaultLightingSpec(undefined, options.hasImportedEnvironment);
  const presetDef = LIGHTING_PRESETS[lighting.preset] || LIGHTING_PRESETS.original;
  const isOriginalAtmosphere = lighting.preset === 'original';

  // 1. Snapshot baseline values once per light and per emissive material
  let envLightsCount = 0;
  const allLights: any[] = [];

  scene.traverse((obj: any) => {
    if (obj.isLight) {
      if (!obj.userData.__lightBaseline) {
        const bl: LightBaseline = {
          intensity: typeof obj.intensity === 'number' ? obj.intensity : 1,
          colorHex: obj.color?.isColor ? obj.color.getHex() : 0xffffff,
          groundColorHex: obj.groundColor?.isColor ? obj.groundColor.getHex() : undefined,
          role: inferLightRole(obj),
        };
        obj.userData.__lightBaseline = bl;
      }
      if (obj.userData.__lightBaseline.role === 'environment') {
        envLightsCount += 1;
      }
      allLights.push(obj);
    }

    if ((obj.isMesh || obj.isSkinnedMesh) && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        if (m.userData && m.userData.__emissiveBaseline === undefined && typeof m.emissiveIntensity === 'number') {
          m.userData.__emissiveBaseline = m.emissiveIntensity;
        }
      }
    }
  });

  // 2. Apply exposure & scene IBL (RoomEnvironment) intensity
  const effectiveExposure = lighting.exposure;
  const effectiveEnvIntensity = isOriginalAtmosphere
    ? options.hasImportedEnvironment
      ? Math.min(lighting.environmentIntensity, 0.35)
      : lighting.mode === 'original'
        ? 1.0
        : lighting.environmentIntensity
    : lighting.environmentIntensity;

  if (options.renderer) {
    options.renderer.toneMapping = THREE_LIB.ACESFilmicToneMapping;
    options.renderer.toneMappingExposure = effectiveExposure;
  }
  if ('environmentIntensity' in scene) {
    (scene as any).environmentIntensity = effectiveEnvIntensity;
  }

  const skyExposureFactor = isOriginalAtmosphere
    ? lighting.mode === 'custom'
      ? Math.min(1.25, Math.max(0.25, Math.pow(effectiveExposure, 0.65)))
      : 1.0
    : Math.min(1.3, Math.max(0.22, Math.pow(effectiveExposure / Math.max(0.2, presetDef.exposure), 0.65)));

  // 3. Update background & fog without overwriting baseline reference
  if (isOriginalAtmosphere) {
    if (baseline.background) {
      scene.background = baseline.background;
    } else if (options.fallbackBackgroundColor) {
      scene.background = new THREE_LIB.Color(options.fallbackBackgroundColor);
    }
    if ('backgroundIntensity' in scene) {
      (scene as any).backgroundIntensity = skyExposureFactor;
    }
    scene.fog = baseline.fog || null;
  } else {
    const canKeepTextureBg =
      presetDef.keepDaylightTextureSky &&
      baseline.background &&
      baseline.background.isTexture;

    if (canKeepTextureBg) {
      scene.background = baseline.background;
      if ('backgroundIntensity' in scene) {
        (scene as any).backgroundIntensity = presetDef.backgroundDimFactor * skyExposureFactor;
      }
    } else {
      scene.background = new THREE_LIB.Color(presetDef.backgroundColor);
      if ('backgroundIntensity' in scene) {
        (scene as any).backgroundIntensity = skyExposureFactor;
      }
    }

    const baseFog = baseline.fog;
    if (baseFog && baseFog.isFog) {
      scene.fog = new THREE_LIB.Fog(presetDef.fogColor, baseFog.near, baseFog.far);
    } else if (baseFog && baseFog.isFogExp2) {
      scene.fog = new THREE_LIB.FogExp2(presetDef.fogColor, baseFog.density);
    } else if (options.fallbackFog) {
      scene.fog = new THREE_LIB.Fog(
        presetDef.fogColor,
        options.fallbackFog.near,
        options.fallbackFog.far
      );
    } else if (
      options.hasImportedEnvironment ||
      presetDef.id === 'night' ||
      presetDef.id === 'dark_cinematic' ||
      presetDef.id === 'sunset'
    ) {
      scene.fog = new THREE_LIB.Fog(presetDef.fogColor, 32, 125);
    } else {
      scene.fog = null;
    }
  }

  // 4. Update all lights using immutable baseline + type multipliers + role balancing
  const dirTint = new THREE_LIB.Color(presetDef.directionalColor);
  const hemiSkyTint = new THREE_LIB.Color(presetDef.hemisphereSkyColor);
  const hemiGroundTint = new THREE_LIB.Color(presetDef.hemisphereGroundColor);
  const ambTint = new THREE_LIB.Color(presetDef.ambientColor);
  const pointTint = new THREE_LIB.Color(presetDef.pointWarmColor);

  for (const light of allLights) {
    const bl: LightBaseline = light.userData.__lightBaseline;
    const role = bl.role;

    let typeMultiplier = 1.0;
    if (light.isAmbientLight) typeMultiplier = lighting.ambientIntensity;
    else if (light.isHemisphereLight) typeMultiplier = lighting.hemisphereIntensity;
    else if (light.isDirectionalLight) typeMultiplier = lighting.directionalIntensity;
    else if (light.isPointLight || light.isSpotLight) typeMultiplier = lighting.pointIntensity;

    let roleScale = 1.0;
    if (role === 'environment') {
      roleScale = lighting.importedLightsScale;
    } else if (role === 'character') {
      if (options.hasImportedEnvironment) {
        // Standalone character files like John bundle high-intensity studio rigs (e.g. 2.6 + 2.0 + 1.1)
        // Attenuate them when placed inside a full environment so they blend instead of glowing.
        const envBlendCap =
          presetDef.id === 'night' || presetDef.id === 'dark_cinematic' ? 0.08 : 0.22;
        roleScale = lighting.importedLightsScale * envBlendCap;
      } else {
        roleScale = lighting.importedLightsScale;
      }
    } else if (role === 'scene') {
      if (options.hasImportedEnvironment && envLightsCount > 0 && isAutoGeneratedDefaultLight(light)) {
        // Avoid additive double-lighting on top of imported environment lights
        roleScale = isOriginalAtmosphere ? 0.0 : 0.16;
      }
    }

    const baseIntensity =
      role === 'environment' && (light.isPointLight || light.isSpotLight) && !isOriginalAtmosphere
        ? Math.max(bl.intensity, 0.12)
        : bl.intensity;

    light.intensity = Math.max(0, baseIntensity * typeMultiplier * roleScale);

    // Restore or tint light color non-destructively
    if (light.color?.isColor) {
      light.color.setHex(bl.colorHex);
      if (!isOriginalAtmosphere && presetDef.colorBlend > 0) {
        if (light.isDirectionalLight) {
          light.color.lerp(dirTint, presetDef.colorBlend);
        } else if (light.isHemisphereLight) {
          light.color.lerp(hemiSkyTint, presetDef.colorBlend);
        } else if (light.isAmbientLight) {
          light.color.lerp(ambTint, presetDef.colorBlend);
        } else if ((light.isPointLight || light.isSpotLight) && presetDef.pointColorBlend > 0) {
          light.color.lerp(pointTint, presetDef.pointColorBlend);
        }
      }
    }
    if (light.isHemisphereLight && light.groundColor?.isColor && bl.groundColorHex !== undefined) {
      light.groundColor.setHex(bl.groundColorHex);
      if (!isOriginalAtmosphere && presetDef.colorBlend > 0) {
        light.groundColor.lerp(hemiGroundTint, presetDef.colorBlend);
      }
    }
  }

  // 5. Gently attenuate excessive emissive materials in Night / Dark Cinematic while restoring 100% on reset
  const emissiveScale = isOriginalAtmosphere ? 1.0 : presetDef.emissiveScale;
  scene.traverse((obj: any) => {
    if ((obj.isMesh || obj.isSkinnedMesh) && obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (m && typeof m.userData?.__emissiveBaseline === 'number') {
          m.emissiveIntensity = m.userData.__emissiveBaseline * emissiveScale;
        }
      }
    }
  });

  const ambientFloor = isOriginalAtmosphere
    ? 0.06 * Math.max(0.1, effectiveExposure)
    : Math.max(0.004, 0.05 * Math.min(1, lighting.ambientIntensity) * Math.max(0.15, effectiveExposure));

  return {
    preset: lighting.preset,
    mode: lighting.mode,
    effectiveExposure,
    effectiveEnvIntensity,
    ambientFloor,
    emissiveScale,
    backgroundDimFactor: isOriginalAtmosphere ? 1.0 : presetDef.backgroundDimFactor,
    skyExposureFactor,
  };
}
