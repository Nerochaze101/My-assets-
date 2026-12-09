/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import type { SceneSpec, ImportedAsset, LightingOverrideSpec } from '../types/scene';
import { createObjectFromSpec } from './proceduralModels';
import { audioSynthesizer } from './audioSynthesizer';
import { validateAndSanitizeSceneSpec, executeSandboxedScript } from '../sandbox/sandboxSecurity';
import { composeSceneAssetsAsync, type ComposedSceneResult } from './htmlAssetRuntime';
import { normalizeSceneSpec, toVec3Tuple } from './sceneNormalization';
import {
  applyThreeLightingOverride,
  buildPresetLightingSpec,
  normalizeLightingSpec,
  type AppliedLightingSummary,
  type LightingBaselineState,
} from './lightingPresets';

export interface ImportedAssetsBundle {
  character?: ImportedAsset | null;
  environment?: ImportedAsset | null;
  supportingCharacters?: Array<{ asset: ImportedAsset; isNpc?: boolean; outfitVariant?: number; placement?: any; animationClip?: string }>;
  vehicles?: ImportedAsset[];
}

export interface SceneEngineStats {
  fps: number;
  drawCalls: number;
  triangles: number;
  currentTime: number;
  duration: number;
  activeCameraShot: string;
}

export class SceneEngine {
  private container: HTMLElement;
  public renderer: THREE.WebGLRenderer;
  public scene: THREE.Scene;
  public camera: THREE.PerspectiveCamera;
  public controls: OrbitControls;

  private currentSpec: SceneSpec;
  private importedAssets?: ImportedAssetsBundle;
  private composedAssets: ComposedSceneResult | null = null;
  private objectsMap: Map<string, THREE.Object3D> = new Map();
  private lightsMap: Map<string, THREE.Light> = new Map();
  private lightingBaseline: LightingBaselineState = { background: null, fog: null };
  private appliedLighting: AppliedLightingSummary | null = null;

  // Playback state
  public isPlaying: boolean = true;
  public currentTime: number = 0;
  public playbackSpeed: number = 1.0;
  private lastTime: number = performance.now();
  private frameId: number = 0;
  private audioTriggered: boolean = false;

  // Camera director
  private activeShotIndex: number = -1;
  private cameraTransitionProgress: number = 1.0;
  private cameraStartPos = new THREE.Vector3();
  private cameraTargetPos = new THREE.Vector3();
  private cameraStartLookAt = new THREE.Vector3();
  private cameraTargetLookAt = new THREE.Vector3();

  // Callbacks
  private onStatsUpdate?: (stats: SceneEngineStats) => void;
  private onError?: (error: string) => void;
  private isDisposed: boolean = false;
  private composeGeneration: number = 0;

  // Software GL detection
  private isSoftwareGl: boolean;

  constructor(
    container: HTMLElement,
    spec: SceneSpec,
    onStatsUpdate?: (stats: SceneEngineStats) => void,
    importedAssets?: ImportedAssetsBundle,
    onError?: (error: string) => void
  ) {
    this.container = container;
    this.currentSpec = normalizeSceneSpec(spec);
    this.onStatsUpdate = onStatsUpdate;
    this.importedAssets = importedAssets;
    this.onError = onError;

    this.isSoftwareGl = (() => {
      try {
        const gl = document.createElement('canvas').getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return false;
      }
    })();

    // 1. Initialize Renderer
    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
      preserveDrawingBuffer: true, // required for video recording and snapshots
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = 1.1;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    const width = container.clientWidth || 800;
    const height = container.clientHeight || 500;
    this.renderer.setSize(width, height);
    container.innerHTML = '';
    container.appendChild(this.renderer.domElement);

    // 2. Scene
    this.scene = new THREE.Scene();

    // 3. Environment Reflection Map (Procedural Studio HDR)
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    this.scene.environment = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    pmremGenerator.dispose();

    // 4. Camera (Safely normalized coordinates)
    const camPos = toVec3Tuple(this.currentSpec.camera.position, [4, 3, 5]);
    const camTarget = toVec3Tuple(this.currentSpec.camera.target, [0, 1, 0]);
    this.camera = new THREE.PerspectiveCamera(this.currentSpec.camera.fov || 45, width / height, 0.1, 1000);
    this.camera.position.set(camPos[0], camPos[1], camPos[2]);

    // 5. OrbitControls (Enhanced for Touch / Mobile)
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.05;
    this.controls.target.set(camTarget[0], camTarget[1], camTarget[2]);
    this.controls.touches = {
      ONE: THREE.TOUCH.ROTATE,
      TWO: THREE.TOUCH.DOLLY_PAN,
    };

    // 6. Build Scene Graph
    this.buildScene(this.currentSpec);

    // 7. Event listeners
    window.addEventListener('resize', this.handleResize);

    // 8. Start Loop
    this.lastTime = performance.now();
    this.tick = this.tick.bind(this);
    this.frameId = requestAnimationFrame(this.tick);
  }

  private handleResize = () => {
    if (this.isDisposed || !this.container) return;
    const width = this.container.clientWidth;
    const height = this.container.clientHeight;
    if (width === 0 || height === 0) return;

    this.camera.aspect = width / height;
    this.camera.updateProjectionMatrix();
    this.renderer.setSize(width, height);
  };

  private disposeObject3D(root: THREE.Object3D) {
    const disposedTextures = new Set<THREE.Texture>();
    const textureKeys = [
      'map',
      'normalMap',
      'roughnessMap',
      'metalnessMap',
      'emissiveMap',
      'aoMap',
      'alphaMap',
      'bumpMap',
    ] as const;

    root.traverse((obj) => {
      const mesh = obj as THREE.Mesh;
      if (mesh.geometry && typeof mesh.geometry.dispose === 'function') {
        mesh.geometry.dispose();
      }
      const mat = (mesh as any).material;
      if (mat) {
        const mats = Array.isArray(mat) ? mat : [mat];
        for (const m of mats) {
          if (!m) continue;
          for (const key of textureKeys) {
            const tex = (m as any)[key];
            if (tex && typeof tex.dispose === 'function' && !disposedTextures.has(tex)) {
              disposedTextures.add(tex);
              tex.dispose();
            }
          }
          if (typeof m.dispose === 'function') {
            m.dispose();
          }
        }
      }
    });
  }

  public loadScene(spec: SceneSpec, importedAssets?: ImportedAssetsBundle) {
    const normalized = normalizeSceneSpec(spec);
    this.currentSpec = normalized;
    this.importedAssets = importedAssets;
    this.currentTime = 0;
    this.audioTriggered = false;
    this.activeShotIndex = -1;
    this.cameraTransitionProgress = 1.0;
    this.composeGeneration += 1;

    if (this.composedAssets) {
      this.composedAssets.dispose();
      this.composedAssets = null;
    }

    // Clear previous objects recursively so no stale geometries/materials/textures linger
    while (this.scene.children.length > 0) {
      const child = this.scene.children[0];
      this.scene.remove(child);
      this.disposeObject3D(child);
    }
    this.objectsMap.clear();
    this.lightsMap.clear();

    this.buildScene(normalized);
  }

  private buildScene(spec: SceneSpec) {
    // Background and Fog
    if (spec.background.color) {
      this.scene.background = new THREE.Color(spec.background.color);
    }
    if (spec.background.fog) {
      this.scene.fog = new THREE.Fog(
        spec.background.fog.color,
        spec.background.fog.near,
        spec.background.fog.far
      );
    } else {
      this.scene.fog = null;
    }

    // Lights
    for (const lightSpec of spec.lights) {
      let light: THREE.Light;
      const color = new THREE.Color(lightSpec.color);

      switch (lightSpec.type) {
        case 'directional':
          light = new THREE.DirectionalLight(color, lightSpec.intensity);
          if (lightSpec.position) {
            const lp = toVec3Tuple(lightSpec.position, [5, 10, 5]);
            light.position.set(lp[0], lp[1], lp[2]);
          }
          if (lightSpec.castShadow && !this.isSoftwareGl) {
            light.castShadow = true;
            (light as THREE.DirectionalLight).shadow.mapSize.width = 1024;
            (light as THREE.DirectionalLight).shadow.mapSize.height = 1024;
            (light as THREE.DirectionalLight).shadow.camera.near = 0.5;
            (light as THREE.DirectionalLight).shadow.camera.far = 30;
            const d = 6;
            (light as THREE.DirectionalLight).shadow.camera.left = -d;
            (light as THREE.DirectionalLight).shadow.camera.right = d;
            (light as THREE.DirectionalLight).shadow.camera.top = d;
            (light as THREE.DirectionalLight).shadow.camera.bottom = -d;
            (light as THREE.DirectionalLight).shadow.bias = -0.0005;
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
          if (lightSpec.castShadow && !this.isSoftwareGl) light.castShadow = true;
          break;
        case 'spot':
          light = new THREE.SpotLight(color, lightSpec.intensity, 20, Math.PI / 6, 0.3);
          if (lightSpec.position) {
            const lp = toVec3Tuple(lightSpec.position, [5, 10, 5]);
            light.position.set(lp[0], lp[1], lp[2]);
          }
          if (lightSpec.castShadow && !this.isSoftwareGl) light.castShadow = true;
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

    // Objects
    for (const objSpec of spec.objects) {
      const obj = createObjectFromSpec(objSpec);
      this.scene.add(obj);
      this.objectsMap.set(objSpec.id, obj);
    }

    // Capture baseline scene sky/fog and apply configured lighting override immediately
    this.lightingBaseline = {
      background: this.scene.background,
      fog: this.scene.fog,
    };
    this.applyLightingConfig(this.currentSpec.lighting);

    // Compose real imported HTML character / environment / supporting / vehicle assets asynchronously
    const requestedCharId = spec.characterAsset || spec.characterAssetIds?.[0];
    const requestedEnvId = spec.environmentAsset || spec.environmentAssetId;
    const requestedSupporting = Boolean(
      (spec.supportingCharacters && spec.supportingCharacters.length > 0) ||
      (spec.characterAssetIds && spec.characterAssetIds.length > 1)
    );
    const requestedVehicles = Boolean(spec.vehicleAssets && spec.vehicleAssets.length > 0);
    const hasAttachedSupporting = Boolean(this.importedAssets?.supportingCharacters?.length);
    const hasAttachedVehicles = Boolean(this.importedAssets?.vehicles?.length);

    if (
      requestedCharId ||
      requestedEnvId ||
      requestedSupporting ||
      requestedVehicles ||
      hasAttachedSupporting ||
      hasAttachedVehicles
    ) {
      const charAsset = requestedCharId ? this.importedAssets?.character : undefined;
      const envAsset = requestedEnvId ? this.importedAssets?.environment : undefined;

      if (requestedCharId && !charAsset) {
        throw new Error(`Missing required characterAsset "${requestedCharId}". Placeholder fallback is disabled.`);
      }
      if (requestedEnvId && !envAsset) {
        throw new Error(`Missing required environmentAsset "${requestedEnvId}". Placeholder fallback is disabled.`);
      }
      if (requestedSupporting && !hasAttachedSupporting) {
        throw new Error('Missing required supporting character assets. Placeholder fallback is disabled.');
      }
      if (requestedVehicles && !hasAttachedVehicles) {
        throw new Error('Missing required vehicle assets. Placeholder fallback is disabled.');
      }

      const gen = ++this.composeGeneration;
      const supModules = (this.importedAssets?.supportingCharacters || []).map((sc, idx) => ({
        id: sc.asset.id,
        scriptModuleCode: sc.asset.scriptModuleCode,
        factoryName: sc.asset.factoryName,
        extractionMode: sc.asset.extractionMode,
        isNpc: sc.isNpc,
        outfitVariant: sc.outfitVariant ?? idx,
        placement: sc.placement,
        animationClip: sc.animationClip,
      }));
      const vehModules = (this.importedAssets?.vehicles || []).map((v, idx) => ({
        id: v.id,
        scriptModuleCode: v.scriptModuleCode,
        factoryName: v.factoryName,
        extractionMode: v.extractionMode,
        position: [idx === 0 ? 5.2 : -5.5 - idx * 2, 0, 12.5] as [number, number, number],
      }));

      void composeSceneAssetsAsync(THREE, {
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
        environmentPlacement: spec.environmentPlacement || spec.assetPlacement?.environment,
        animationClip: spec.animationClip,
        hostRenderer: this.renderer,
      })
        .then((composed) => {
          if (this.isDisposed || gen !== this.composeGeneration) {
            composed.dispose();
            return;
          }
          if (charAsset && !composed.characterRoot) {
            composed.dispose();
            throw new Error(`Character asset "${charAsset.id}" did not produce a valid character root.`);
          }
          if (envAsset && !composed.environmentRoot) {
            composed.dispose();
            throw new Error(`Environment asset "${envAsset.id}" did not produce a valid environment root.`);
          }
          this.composedAssets = composed;
          this.scene.add(composed.rootGroup);

          if (composed.environmentRoot) {
            this.objectsMap.set('imported_environment', composed.environmentRoot);
          }
          if (composed.characterRoot) {
            this.objectsMap.set('imported_character', composed.characterRoot);
            if (!spec.camera.shots || spec.camera.shots.length === 0) {
              const charCenter = new THREE.Vector3();
              new THREE.Box3().setFromObject(composed.characterRoot).getCenter(charCenter);
              if (Number.isFinite(charCenter.y)) {
                this.controls.target.copy(charCenter);
                this.controls.update();
              }
            }
          }
          if (composed.environmentMeta.background) {
            this.lightingBaseline.background = composed.environmentMeta.background;
          }
          if (composed.environmentMeta.fog) {
            this.lightingBaseline.fog = composed.environmentMeta.fog;
          }
          // Apply lighting override non-destructively onto composed imported environment + character lights
          this.applyLightingConfig(this.currentSpec.lighting);
        })
        .catch((err) => {
          const errMsg = err?.message || String(err);
          console.error('Failed composing imported Three.js HTML assets in viewport:', err);
          if (!this.isDisposed && gen === this.composeGeneration) {
            this.onError?.(errMsg);
          }
        });
    }

    // Default Camera
    const camPos = toVec3Tuple(spec.camera.position, [4, 3, 5]);
    const camTarget = toVec3Tuple(spec.camera.target, [0, 1, 0]);
    this.camera.position.set(camPos[0], camPos[1], camPos[2]);
    this.controls.target.set(camTarget[0], camTarget[1], camTarget[2]);
    this.controls.update();

    // Sandboxed Custom Procedural Script (if provided)
    if (spec.customJsCode) {
      const check = validateAndSanitizeSceneSpec(spec);
      if (check.isValid && check.sanitizedSpec?.customJsCode) {
        executeSandboxedScript(check.sanitizedSpec.customJsCode, {
          THREE,
          scene: this.scene,
          camera: this.camera,
          renderer: this.renderer,
        }).then((res) => {
          if (!res.success) {
            console.warn('Sandboxed customJsCode warning:', res.error);
          }
        });
      }
    }
  }

  public getComposedAssetInfo() {
    if (!this.composedAssets) return null;
    return {
      hasCharacter: Boolean(this.composedAssets.characterInstance),
      hasEnvironment: Boolean(this.composedAssets.environmentInstance),
      characterStats: this.composedAssets.characterInstance?.stats || null,
      environmentStats: this.composedAssets.environmentInstance?.stats || null,
      clipNames: this.composedAssets.clips.map((c) => c.name),
      mixerCount: this.composedAssets.mixers.length,
    };
  }

  public getSceneGraphSummary() {
    return {
      childNames: this.scene.children.map((c) => c.name || c.type),
      objectMapKeys: Array.from(this.objectsMap.keys()),
      hasComposedAssets: Boolean(this.composedAssets),
      characterRootName: this.composedAssets?.characterRoot?.name || null,
      environmentRootName: this.composedAssets?.environmentRoot?.name || null,
    };
  }

  public getLightingConfig(): LightingOverrideSpec {
    return normalizeLightingSpec(
      this.currentSpec.lighting,
      this.currentSpec.environment,
      Boolean(this.composedAssets?.environmentRoot || this.currentSpec.environmentAsset || this.currentSpec.characterAsset)
    );
  }

  public applyLightingConfig(lighting?: LightingOverrideSpec): AppliedLightingSummary {
    const hasImportedEnv = Boolean(
      this.composedAssets?.environmentRoot ||
        this.currentSpec.environmentAsset ||
        this.currentSpec.environmentAssetId
    );
    const hasAnyImported = Boolean(
      hasImportedEnv ||
        this.composedAssets?.characterRoot ||
        this.currentSpec.characterAsset ||
        this.currentSpec.characterAssetIds?.length
    );
    const normalized = normalizeLightingSpec(lighting, this.currentSpec.environment, hasAnyImported);
    this.currentSpec.lighting = normalized;

    const summary = applyThreeLightingOverride(THREE, this.scene, normalized, this.lightingBaseline, {
      hasImportedEnvironment: hasImportedEnv,
      renderer: this.renderer,
      fallbackBackgroundColor: this.currentSpec.background?.color,
      fallbackFog: this.currentSpec.background?.fog || null,
    });
    this.appliedLighting = summary;
    if (!this.isPlaying && !this.isDisposed) {
      this.renderer.render(this.scene, this.camera);
    }
    return summary;
  }

  public resetLighting(): LightingOverrideSpec {
    const original = buildPresetLightingSpec('original', 'original');
    this.applyLightingConfig(original);
    return original;
  }

  // Camera Shot Selection
  public setCameraShot(shotIndex: number) {
    if (!this.currentSpec.camera.shots || !this.currentSpec.camera.shots[shotIndex]) return;
    const shot = this.currentSpec.camera.shots[shotIndex];
    this.activeShotIndex = shotIndex;
    this.cameraStartPos.copy(this.camera.position);
    this.cameraStartLookAt.copy(this.controls.target);
    const sp = toVec3Tuple(shot.position, [this.camera.position.x, this.camera.position.y, this.camera.position.z]);
    const st = toVec3Tuple(shot.target, [this.controls.target.x, this.controls.target.y, this.controls.target.z]);
    this.cameraTargetPos.set(sp[0], sp[1], sp[2]);
    this.cameraTargetLookAt.set(st[0], st[1], st[2]);
    this.cameraTransitionProgress = 0.0;
  }

  // Animation Update
  public updateSceneToTime(t: number, fromTick: boolean = false) {
    this.currentTime = Math.max(0, Math.min(t, this.currentSpec.duration));
    if (!fromTick && this.composedAssets) {
      this.composedAssets.seek(this.currentTime);
    }

    // 1. Audio Trigger
    if (this.currentSpec.audio) {
      if (
        this.currentTime >= this.currentSpec.audio.triggerTime &&
        this.currentTime <= this.currentSpec.audio.triggerTime + 0.15 &&
        !this.audioTriggered
      ) {
        audioSynthesizer.triggerSound(this.currentSpec.audio);
        this.audioTriggered = true;
      }
      if (this.currentTime < this.currentSpec.audio.triggerTime) {
        this.audioTriggered = false;
      }
    }

    // 2. Update Keyframe Tracks
    for (const anim of this.currentSpec.animations) {
      const targetObj = this.objectsMap.get(anim.targetId);
      const targetLight = this.lightsMap.get(anim.targetId);

      if (anim.property === 'lightIntensity' && targetLight) {
        const val = this.interpolateNumber(anim.keyframes, this.currentTime);
        const lcfg = this.currentSpec.lighting;
        let mult = 1.0;
        if (lcfg) {
          if (targetLight instanceof THREE.AmbientLight) mult = lcfg.ambientIntensity;
          else if (targetLight instanceof THREE.HemisphereLight) mult = lcfg.hemisphereIntensity;
          else if (targetLight instanceof THREE.DirectionalLight) mult = lcfg.directionalIntensity;
          else if (targetLight instanceof THREE.PointLight || targetLight instanceof THREE.SpotLight) mult = lcfg.pointIntensity;
        }
        targetLight.intensity = Math.max(0, val * mult);
      } else if (anim.property === 'vibrate' && targetObj) {
        const factor = this.interpolateNumber(anim.keyframes, this.currentTime);
        if (factor > 0) {
          targetObj.position.x = -1.6 + (Math.random() - 0.5) * 0.04 * factor;
          targetObj.position.z = 0.4 + (Math.random() - 0.5) * 0.04 * factor;
        } else {
          targetObj.position.x = -1.6;
          targetObj.position.z = 0.4;
        }
      } else if (anim.property === 'emissiveIntensity' && targetObj) {
        const val = this.interpolateNumber(anim.keyframes, this.currentTime);
        const eScale = this.appliedLighting?.emissiveScale ?? 1.0;
        targetObj.traverse((child) => {
          if ((child as THREE.Mesh).isMesh && (child as THREE.Mesh).material) {
            const mat = (child as THREE.Mesh).material as THREE.MeshStandardMaterial;
            if (mat.emissive) mat.emissiveIntensity = val * eScale;
          }
        });
      } else if (anim.property === 'action' && targetObj) {
        // Articulated Character awakening kinematics
        this.animateCharacterPose(targetObj, anim.keyframes, this.currentTime);
      } else if (anim.property === 'position' && targetObj) {
        const pos = this.interpolateVector3(anim.keyframes, this.currentTime);
        targetObj.position.copy(pos);
      } else if (anim.property === 'rotation' && targetObj) {
        const rot = this.interpolateVector3(anim.keyframes, this.currentTime);
        targetObj.rotation.set(rot.x, rot.y, rot.z);
      }
    }

    // 3. Dynamic Rain Particles
    const rain = this.scene.getObjectByName('rain_particles') as THREE.Points;
    if (rain && rain.geometry) {
      const posAttr = rain.geometry.getAttribute('position') as THREE.BufferAttribute;
      const velAttr = rain.geometry.getAttribute('velocity') as THREE.BufferAttribute;
      const count = posAttr.count;
      for (let i = 0; i < count; i++) {
        let y = posAttr.getY(i);
        const vel = velAttr.getX(i);
        y -= vel * 0.016;
        if (y < 0) y = 12;
        posAttr.setY(i, y);
      }
      posAttr.needsUpdate = true;
    }

    // 4. Camera Shots Director (automatic track if not manually locked)
    if (this.currentSpec.camera.shots && this.currentSpec.camera.shots.length > 0) {
      // Find current shot by timestamp
      let currentShotIdx = 0;
      for (let i = this.currentSpec.camera.shots.length - 1; i >= 0; i--) {
        if (this.currentTime >= this.currentSpec.camera.shots[i].time) {
          currentShotIdx = i;
          break;
        }
      }

      if (currentShotIdx !== this.activeShotIndex) {
        this.setCameraShot(currentShotIdx);
      }

      // Smooth camera transition
      if (this.cameraTransitionProgress < 1.0) {
        this.cameraTransitionProgress += 0.035;
        const alpha = Math.min(1.0, this.cameraTransitionProgress);
        const ease = 0.5 - Math.cos(alpha * Math.PI) / 2; // smooth cosine ease
        this.camera.position.lerpVectors(this.cameraStartPos, this.cameraTargetPos, ease);
        this.controls.target.lerpVectors(this.cameraStartLookAt, this.cameraTargetLookAt, ease);
      }
    }
  }

  private animateCharacterPose(charGroup: THREE.Object3D, keyframes: any[], time: number) {
    const torsoPivot = charGroup.getObjectByName('char_torso_pivot');
    const headPivot = charGroup.getObjectByName('char_head_pivot');
    const rightArmPivot = charGroup.getObjectByName('char_right_arm_pivot');
    const forearmPivot = charGroup.getObjectByName('char_forearm_pivot');

    if (!torsoPivot || !headPivot || !rightArmPivot || !forearmPivot) return;

    // Find nearest keyframes
    let k0 = keyframes[0];
    let k1 = keyframes[keyframes.length - 1];

    for (let i = 0; i < keyframes.length - 1; i++) {
      if (time >= keyframes[i].time && time <= keyframes[i + 1].time) {
        k0 = keyframes[i];
        k1 = keyframes[i + 1];
        break;
      }
    }

    const tNorm = (time - k0.time) / (Math.max(0.001, k1.time - k0.time));
    const ease = Math.min(1, Math.max(0, tNorm));

    const headPitch = (1 - ease) * k0.value.headPitch + ease * k1.value.headPitch;
    const torsoPitch = (1 - ease) * k0.value.torsoPitch + ease * k1.value.torsoPitch;
    const armReach = (1 - ease) * k0.value.armReach + ease * k1.value.armReach;

    // Apply rotation transforms
    torsoPivot.rotation.x = torsoPitch;
    torsoPivot.rotation.y = -armReach * 0.35; // torso slightly turns toward nightstand

    headPivot.rotation.x = headPitch;
    headPivot.rotation.y = -armReach * 0.65; // head turns to look at phone

    // Right arm reaching out
    rightArmPivot.rotation.x = 0.3 + armReach * 0.9;
    rightArmPivot.rotation.y = 0.2 + armReach * 0.8;
    rightArmPivot.rotation.z = 0.2 - armReach * 0.5;

    forearmPivot.rotation.x = -armReach * 0.7;
  }

  private interpolateNumber(keyframes: any[], time: number): number {
    if (keyframes.length === 0) return 0;
    if (time <= keyframes[0].time) return keyframes[0].value;
    if (time >= keyframes[keyframes.length - 1].time) return keyframes[keyframes.length - 1].value;

    for (let i = 0; i < keyframes.length - 1; i++) {
      if (time >= keyframes[i].time && time <= keyframes[i + 1].time) {
        const k0 = keyframes[i];
        const k1 = keyframes[i + 1];
        const ratio = (time - k0.time) / (k1.time - k0.time);
        return k0.value + (k1.value - k0.value) * ratio;
      }
    }
    return keyframes[0].value;
  }

  private interpolateVector3(keyframes: any[], time: number): THREE.Vector3 {
    if (keyframes.length === 0) return new THREE.Vector3();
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
        const ratio = (time - k0.time) / (k1.time - k0.time);
        const v0 = parse(k0.value);
        const v1 = parse(k1.value);
        return v0.lerp(v1, ratio);
      }
    }
    return parse(keyframes[0].value);
  }

  private tick = (timestamp: number) => {
    if (this.isDisposed) return;

    const delta = (timestamp - this.lastTime) / 1000;
    this.lastTime = timestamp;

    if (this.isPlaying) {
      const scaledDelta = Math.min(delta, 0.1) * this.playbackSpeed;
      let nextTime = this.currentTime + scaledDelta;
      if (nextTime > this.currentSpec.duration) {
        nextTime = 0; // loop playback
      }
      this.updateSceneToTime(nextTime, true);
      if (this.composedAssets) {
        this.composedAssets.update(scaledDelta, this.currentTime);
      }
    }

    this.controls.update();
    this.renderer.render(this.scene, this.camera);

    // Report stats
    if (this.onStatsUpdate && Math.random() < 0.25) {
      const activeShot =
        this.currentSpec.camera.shots && this.currentSpec.camera.shots[this.activeShotIndex]
          ? this.currentSpec.camera.shots[this.activeShotIndex].name
          : 'Free Orbit Camera';

      this.onStatsUpdate({
        fps: Math.round(1 / Math.max(0.001, delta)),
        drawCalls: this.renderer.info.render.calls,
        triangles: this.renderer.info.render.triangles,
        currentTime: this.currentTime,
        duration: this.currentSpec.duration,
        activeCameraShot: activeShot,
      });
    }

    this.frameId = requestAnimationFrame(this.tick);
  };

  public play() {
    this.isPlaying = true;
    this.lastTime = performance.now();
  }

  public pause() {
    this.isPlaying = false;
  }

  public seek(time: number) {
    this.currentTime = Math.max(0, Math.min(time, this.currentSpec.duration));
    this.updateSceneToTime(this.currentTime);
  }

  public restart() {
    this.seek(0);
    this.play();
  }

  public setSpeed(speed: number) {
    this.playbackSpeed = speed;
  }

  public dispose() {
    this.isDisposed = true;
    cancelAnimationFrame(this.frameId);
    window.removeEventListener('resize', this.handleResize);

    if (this.composedAssets) {
      this.composedAssets.dispose();
      this.composedAssets = null;
    }

    this.controls.dispose();
    this.renderer.dispose();

    while (this.scene.children.length > 0) {
      const obj = this.scene.children[0];
      this.scene.remove(obj);
      this.disposeObject3D(obj);
    }
    this.objectsMap.clear();
    this.lightsMap.clear();
    if (this.container && this.renderer.domElement.parentElement === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
