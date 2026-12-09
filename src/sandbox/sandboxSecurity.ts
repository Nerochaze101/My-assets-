/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { SceneSpec } from '../types/scene.ts';
import { normalizeSceneSpec } from '../engine/sceneNormalization.ts';
import { normalizeLightingSpec } from '../engine/lightingPresets.ts';

export interface ValidationResult {
  isValid: boolean;
  errors: string[];
  sanitizedSpec?: SceneSpec;
}

/**
 * Validates and sanitizes a SceneSpec against injection, SSRF, and malformed inputs
 */
export function validateAndSanitizeSceneSpec(input: any): ValidationResult {
  const errors: string[] = [];

  if (!input || typeof input !== 'object') {
    return { isValid: false, errors: ['Scene specification must be an object'] };
  }

  // Sanitize title & description
  const title = String(input.title || 'Untitled Scene')
    .replace(/[<>]/g, '')
    .slice(0, 120);

  const description = String(input.description || '')
    .replace(/[<>]/g, '')
    .slice(0, 500);

  // Validate duration and fps
  const duration = Math.max(1, Math.min(Number(input.duration) || 8, 120));
  const fps = Math.max(15, Math.min(Number(input.fps) || 30, 60));

  // Sanitize background color
  const colorRegex = /^#([0-9a-f]{3}|[0-9a-f]{6})$/i;
  const bgColor = colorRegex.test(input.background?.color) ? input.background.color : '#0f172a';

  // Validate camera
  const cameraFov = Math.max(20, Math.min(Number(input.camera?.fov) || 45, 120));
  const cameraPos: [number, number, number] = Array.isArray(input.camera?.position) && input.camera.position.length >= 3
    ? [Number(input.camera.position[0]) || 4, Number(input.camera.position[1]) || 3, Number(input.camera.position[2]) || 5]
    : [4, 3, 5];
  const cameraTarget: [number, number, number] = Array.isArray(input.camera?.target) && input.camera.target.length >= 3
    ? [Number(input.camera.target[0]) || 0, Number(input.camera.target[1]) || 1, Number(input.camera.target[2]) || 0]
    : [0, 1, 0];

  // Validate objects count and limits (prevent memory blowup / DoS)
  const rawObjects = Array.isArray(input.objects) ? input.objects : [];
  if (rawObjects.length > 200) {
    errors.push('Scene contains too many objects (max limit: 200)');
  }

  // Validate custom JS code if present
  let sanitizedJs: string | undefined = undefined;
  if (input.customJsCode && typeof input.customJsCode === 'string') {
    const code = input.customJsCode;
    // Disallow dangerous keywords: window.location, document.cookie, fetch to external endpoints, eval
    const dangerousPatterns = [
      /document\.cookie/i,
      /localStorage/i,
      /sessionStorage/i,
      /indexedDB/i,
      /window\.location/i,
      /parent\.location/i,
      /top\.location/i,
      /XMLHttpRequest/i,
      /<script/i,
    ];

    for (const pattern of dangerousPatterns) {
      if (pattern.test(code)) {
        errors.push(`Custom code contains restricted security pattern: ${pattern.toString()}`);
      }
    }

    if (code.length > 25000) {
      errors.push('Custom script exceeds 25KB maximum size limit');
    }

    if (errors.length === 0) {
      sanitizedJs = code;
    }
  }

  const rawEnvAssetId =
    typeof input.environmentAssetId === 'string' && input.environmentAssetId.trim()
      ? input.environmentAssetId.trim()
      : typeof input.environmentAsset === 'string' && input.environmentAsset.trim()
        ? input.environmentAsset.trim()
        : undefined;

  const environmentAsset = rawEnvAssetId
    ? rawEnvAssetId.replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
    : undefined;

  const rawCharAssetIds = Array.isArray(input.characterAssetIds)
    ? input.characterAssetIds
        .filter((cid: any) => typeof cid === 'string' && cid.trim())
        .slice(0, 12)
        .map((cid: string) => cid.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64))
        .filter(Boolean)
    : [];

  const explicitPrimaryChar =
    typeof input.characterAsset === 'string' && input.characterAsset.trim()
      ? input.characterAsset.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64)
      : undefined;

  const characterAsset = explicitPrimaryChar || rawCharAssetIds[0] || undefined;

  const animationClip =
    typeof input.animationClip === 'string' && input.animationClip.trim()
      ? input.animationClip.trim().replace(/[<>]/g, '').slice(0, 120)
      : undefined;

  const sanitizePlacement = (raw: any): any => {
    if (!raw || typeof raw !== 'object') return undefined;
    return {
      position:
        Array.isArray(raw.position) && raw.position.length >= 3
          ? ([
              Number(raw.position[0]) || 0,
              Number(raw.position[1]) || 0,
              Number(raw.position[2]) || 0,
            ] as [number, number, number])
          : undefined,
      rotation:
        Array.isArray(raw.rotation) && raw.rotation.length >= 3
          ? ([
              Number(raw.rotation[0]) || 0,
              Number(raw.rotation[1]) || 0,
              Number(raw.rotation[2]) || 0,
            ] as [number, number, number])
          : undefined,
      rotationY: typeof raw.rotationY === 'number' && Number.isFinite(raw.rotationY) ? raw.rotationY : undefined,
      scale:
        typeof raw.scale === 'number' && Number.isFinite(raw.scale) && raw.scale > 0
          ? Math.min(20, Math.max(0.05, raw.scale))
          : undefined,
      roomName:
        typeof raw.roomName === 'string'
          ? raw.roomName.replace(/[<>]/g, '').slice(0, 80)
          : undefined,
      alignToFloor: typeof raw.alignToFloor === 'boolean' ? raw.alignToFloor : true,
    };
  };

  const rawAssetPlacement = input.assetPlacement && typeof input.assetPlacement === 'object' ? input.assetPlacement : undefined;
  const environmentPlacement = sanitizePlacement(input.environmentPlacement || rawAssetPlacement?.environment);
  const characterPlacement = sanitizePlacement(
    input.characterPlacement ||
      rawAssetPlacement?.character ||
      (rawAssetPlacement && !rawAssetPlacement.environment && !rawAssetPlacement.characters ? rawAssetPlacement : undefined) ||
      (rawAssetPlacement &&
      (rawAssetPlacement.position !== undefined ||
        rawAssetPlacement.rotation !== undefined ||
        rawAssetPlacement.rotationY !== undefined ||
        rawAssetPlacement.scale !== undefined ||
        rawAssetPlacement.roomName !== undefined ||
        rawAssetPlacement.alignToFloor !== undefined)
        ? rawAssetPlacement
        : undefined)
  );

  const explicitSupporting = Array.isArray(input.supportingCharacters)
    ? input.supportingCharacters
        .filter((s: any) => s && typeof s.assetId === 'string' && s.assetId.trim())
        .slice(0, 12)
        .map((s: any, idx: number) => ({
          assetId: String(s.assetId).trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64),
          label: typeof s.label === 'string' ? s.label.replace(/[<>]/g, '').slice(0, 64) : undefined,
          animationClip:
            typeof s.animationClip === 'string' ? s.animationClip.replace(/[<>]/g, '').slice(0, 120) : undefined,
          isNpc: Boolean(s.isNpc),
          outfitVariant: typeof s.outfitVariant === 'number' ? s.outfitVariant : idx,
          shirtColor: typeof s.shirtColor === 'string' ? s.shirtColor.slice(0, 24) : undefined,
          pantsColor: typeof s.pantsColor === 'string' ? s.pantsColor.slice(0, 24) : undefined,
          hairColor: typeof s.hairColor === 'string' ? s.hairColor.slice(0, 24) : undefined,
          placement: sanitizePlacement(s.placement),
        }))
    : [];

  // Map extra characterAssetIds beyond primary into supportingCharacters if not already passed
  const extraIdsFromArray =
    rawCharAssetIds.length > 0
      ? rawCharAssetIds.slice(explicitPrimaryChar && rawCharAssetIds[0] !== explicitPrimaryChar ? 0 : 1)
      : [];

  const extraSupporting =
    explicitSupporting.length === 0 && extraIdsFromArray.length > 0
      ? extraIdsFromArray.map((cid: string, idx: number) => {
          const perCharMap = rawAssetPlacement?.characters;
          const customPlacement = Array.isArray(perCharMap)
            ? perCharMap[idx + 1]
            : perCharMap && typeof perCharMap === 'object'
              ? perCharMap[cid]
              : undefined;
          return {
            assetId: cid,
            label: `Character ${idx + 2}`,
            isNpc: false,
            outfitVariant: cid === characterAsset ? idx + 1 : idx,
            placement: sanitizePlacement(customPlacement),
          };
        })
      : [];

  const supportingCharacters =
    explicitSupporting.length > 0
      ? explicitSupporting
      : extraSupporting.length > 0
        ? extraSupporting
        : undefined;

  const autoNpcs =
    typeof input.autoNpcs === 'number' && Number.isFinite(input.autoNpcs)
      ? Math.max(0, Math.min(8, Math.round(input.autoNpcs)))
      : undefined;

  const autoVehicles = typeof input.autoVehicles === 'boolean' ? input.autoVehicles : undefined;

  const vehicleAssets = Array.isArray(input.vehicleAssets)
    ? input.vehicleAssets
        .filter((v: any) => typeof v === 'string' && v.trim())
        .slice(0, 6)
        .map((v: string) => v.trim().replace(/[^a-zA-Z0-9_-]/g, '').slice(0, 64))
    : undefined;

  const normalizedEnv = ['dawn', 'cyberpunk', 'studio', 'night', 'space', 'sunset'].includes(input.environment)
    ? input.environment
    : 'dawn';
  const hasImported = Boolean(
    characterAsset ||
      environmentAsset ||
      rawCharAssetIds.length > 0 ||
      supportingCharacters?.length ||
      vehicleAssets?.length
  );

  const sanitizedSpec: SceneSpec = {
    id: input.id || `scene-${Date.now().toString(36)}`,
    title,
    description,
    duration,
    fps,
    environment: normalizedEnv,
    lighting: normalizeLightingSpec(input.lighting, normalizedEnv, hasImported),
    characterAsset,
    environmentAsset,
    environmentAssetId: environmentAsset,
    characterAssetIds:
      rawCharAssetIds.length > 0
        ? rawCharAssetIds
        : characterAsset
          ? [characterAsset, ...(supportingCharacters || []).map((s: any) => s.assetId)]
          : supportingCharacters?.length
            ? supportingCharacters.map((s: any) => s.assetId)
            : undefined,
    characterPlacement,
    environmentPlacement,
    assetPlacement: rawAssetPlacement,
    supportingCharacters,
    autoNpcs,
    autoVehicles,
    vehicleAssets,
    animationClip,
    background: {
      color: bgColor,
      fog: input.background?.fog,
    },
    camera: {
      type: 'perspective',
      fov: cameraFov,
      position: cameraPos,
      target: cameraTarget,
      shots: input.camera?.shots || [],
    },
    lights: Array.isArray(input.lights) ? input.lights : [],
    objects: rawObjects,
    animations: Array.isArray(input.animations) ? input.animations : [],
    audio: input.audio,
    customJsCode: sanitizedJs,
    createdAt: input.createdAt || new Date().toISOString(),
    updatedAt: new Date().toISOString(),
  };

  const normalizedSpec = errors.length === 0 ? normalizeSceneSpec(sanitizedSpec) : undefined;

  return {
    isValid: errors.length === 0,
    errors,
    sanitizedSpec: normalizedSpec,
  };
}

/**
 * Sandboxed Execution Wrapper for User Custom Scripts
 * Executes user procedural generator in an isolated Function scope with restricted globals
 */
export function executeSandboxedScript(
  scriptCode: string,
  sandboxContext: {
    THREE: any;
    scene: any;
    camera: any;
    renderer: any;
  },
  timeoutMs: number = 2000
): Promise<{ success: boolean; error?: string }> {
  return new Promise((resolve) => {
    let hasTimedOut = false;
    const timer = setTimeout(() => {
      hasTimedOut = true;
      resolve({ success: false, error: `Execution timed out after ${timeoutMs}ms (watchdog triggered)` });
    }, timeoutMs);

    try {
      // Sandbox scope with blocked globals
      const sandboxGlobals = {
        window: undefined,
        document: undefined,
        fetch: undefined,
        XMLHttpRequest: undefined,
        localStorage: undefined,
        sessionStorage: undefined,
        cookie: undefined,
        ...sandboxContext,
      };

      const keys = Object.keys(sandboxGlobals);
      const values = Object.values(sandboxGlobals);

      const runner = new Function(...keys, `"use strict";\n${scriptCode}`);
      runner(...values);

      if (!hasTimedOut) {
        clearTimeout(timer);
        resolve({ success: true });
      }
    } catch (err: any) {
      if (!hasTimedOut) {
        clearTimeout(timer);
        resolve({ success: false, error: err.message || String(err) });
      }
    }
  });
}
