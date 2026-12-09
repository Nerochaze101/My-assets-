/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as RealTHREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { CharacterPlacement, ImportedAssetAnimation } from '../types/scene.ts';

export interface ExecutedAssetInstance {
  root: RealTHREE.Group;
  clips: RealTHREE.AnimationClip[];
  mixers: RealTHREE.AnimationMixer[];
  animations: ImportedAssetAnimation[];
  hasProceduralUpdate: boolean;
  update: (delta: number, elapsed: number) => void;
  seek: (time: number) => void;
  environmentMeta: {
    background?: any;
    fog?: RealTHREE.Fog | RealTHREE.FogExp2 | null;
    environment?: any;
  };
  lights: RealTHREE.Light[];
  placementHints: {
    boundsSize: [number, number, number];
    boundsMinY: number;
    suggestedFloorY: number;
    suggestedSpawnPosition: [number, number, number];
  };
  stats: {
    meshCount: number;
    lightCount: number;
    textureCount: number;
    clipCount: number;
    hasProceduralUpdate: boolean;
  };
  dispose: () => void;
}

export interface ComposedSceneResult {
  rootGroup: RealTHREE.Group;
  characterRoot?: RealTHREE.Group;
  environmentRoot?: RealTHREE.Group;
  characterInstance?: ExecutedAssetInstance;
  environmentInstance?: ExecutedAssetInstance;
  mixers: RealTHREE.AnimationMixer[];
  clips: RealTHREE.AnimationClip[];
  environmentMeta: {
    background?: any;
    fog?: RealTHREE.Fog | RealTHREE.FogExp2 | null;
  };
  lights: RealTHREE.Light[];
  update: (delta: number, elapsed: number) => void;
  seek: (time: number) => void;
  dispose: () => void;
}

function createNoopDomElement(tag = 'div'): any {
  const styleTarget: Record<string, string> = {};
  const classListSet = new Set<string>();
  const stub: any = {
    tagName: tag.toUpperCase(),
    style: styleTarget,
    value: '',
    textContent: '',
    innerText: '',
    innerHTML: '',
    width: 512,
    height: 512,
    clientWidth: 1280,
    clientHeight: 720,
    children: [],
    childNodes: [],
    dataset: {},
    classList: {
      add: (...c: string[]) => c.forEach((x) => classListSet.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classListSet.delete(x)),
      toggle: (c: string) => {
        if (classListSet.has(c)) classListSet.delete(c);
        else classListSet.add(c);
      },
      contains: (c: string) => classListSet.has(c),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    setAttribute: () => {},
    getAttribute: () => null,
    removeAttribute: () => {},
    appendChild: (child: any) => child,
    removeChild: (child: any) => child,
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }),
    focus: () => {},
    blur: () => {},
    click: () => {},
    getContext: () => createHeadless2dContext(),
  };
  return stub;
}

function createGradientStub() {
  return {
    addColorStop: () => {},
  };
}

function parseCssColorRgba(color: any): [number, number, number, number] {
  if (typeof color !== 'string') return [200, 200, 200, 255];
  const s = color.trim().toLowerCase();
  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3) {
      return [
        parseInt(hex[0] + hex[0], 16) || 0,
        parseInt(hex[1] + hex[1], 16) || 0,
        parseInt(hex[2] + hex[2], 16) || 0,
        255,
      ];
    }
    if (hex.length >= 6) {
      return [
        parseInt(hex.slice(0, 2), 16) || 0,
        parseInt(hex.slice(2, 4), 16) || 0,
        parseInt(hex.slice(4, 6), 16) || 0,
        hex.length === 8 ? parseInt(hex.slice(6, 8), 16) || 255 : 255,
      ];
    }
  }
  const rgbMatch = s.match(/rgba?\(\s*([\d.]+)\s*,\s*([\d.]+)\s*,\s*([\d.]+)(?:\s*,\s*([\d.]+))?\s*\)/);
  if (rgbMatch) {
    return [
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[1])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[2])))),
      Math.max(0, Math.min(255, Math.round(Number(rgbMatch[3])))),
      rgbMatch[4] !== undefined ? Math.max(0, Math.min(255, Math.round(Number(rgbMatch[4]) * 255))) : 255,
    ];
  }
  const named: Record<string, [number, number, number, number]> = {
    white: [255, 255, 255, 255],
    black: [0, 0, 0, 255],
    red: [220, 38, 38, 255],
    green: [22, 163, 74, 255],
    blue: [37, 99, 235, 255],
    brown: [139, 90, 43, 255],
    gray: [128, 128, 128, 255],
    grey: [128, 128, 128, 255],
    transparent: [0, 0, 0, 0],
  };
  return named[s] || [180, 180, 180, 255];
}

function createHeadless2dContext(targetCanvas?: any): any {
  const getBuf = () => {
    const w = Math.max(1, Math.min(512, Number(targetCanvas?.width) || 128));
    const h = Math.max(1, Math.min(512, Number(targetCanvas?.height) || 128));
    if (targetCanvas) {
      if (!targetCanvas.__rgbaBuffer || targetCanvas.__rgbaW !== w || targetCanvas.__rgbaH !== h) {
        targetCanvas.__rgbaW = w;
        targetCanvas.__rgbaH = h;
        targetCanvas.__rgbaBuffer = new Uint8ClampedArray(w * h * 4);
      }
      return { buf: targetCanvas.__rgbaBuffer as Uint8ClampedArray, w, h };
    }
    return null;
  };

  const ctx: any = {
    fillStyle: '#000000',
    strokeStyle: '#000000',
    lineWidth: 1,
    lineCap: 'butt',
    lineJoin: 'miter',
    globalAlpha: 1,
    font: '16px sans-serif',
    textAlign: 'left',
    textBaseline: 'alphabetic',
    shadowColor: 'transparent',
    shadowBlur: 0,
    shadowOffsetX: 0,
    shadowOffsetY: 0,
    save: () => {},
    restore: () => {},
    scale: () => {},
    rotate: () => {},
    translate: () => {},
    transform: () => {},
    setTransform: () => {},
    resetTransform: () => {},
    clearRect: (x = 0, y = 0, rw = 0, rh = 0) => {
      const state = getBuf();
      if (!state) return;
      const x0 = Math.max(0, Math.floor(x));
      const y0 = Math.max(0, Math.floor(y));
      const x1 = Math.min(state.w, Math.ceil(x + rw));
      const y1 = Math.min(state.h, Math.ceil(y + rh));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * state.w + px) * 4;
          state.buf[idx] = 0;
          state.buf[idx + 1] = 0;
          state.buf[idx + 2] = 0;
          state.buf[idx + 3] = 0;
        }
      }
    },
    fillRect: (x = 0, y = 0, rw = 0, rh = 0) => {
      const state = getBuf();
      if (!state) return;
      const [r, g, b, a] = parseCssColorRgba(ctx.fillStyle);
      const scaleX = state.w / Math.max(1, Number(targetCanvas?.width) || state.w);
      const scaleY = state.h / Math.max(1, Number(targetCanvas?.height) || state.h);
      const x0 = Math.max(0, Math.floor(x * scaleX));
      const y0 = Math.max(0, Math.floor(y * scaleY));
      const x1 = Math.min(state.w, Math.ceil((x + rw) * scaleX));
      const y1 = Math.min(state.h, Math.ceil((y + rh) * scaleY));
      for (let py = y0; py < y1; py++) {
        for (let px = x0; px < x1; px++) {
          const idx = (py * state.w + px) * 4;
          state.buf[idx] = r;
          state.buf[idx + 1] = g;
          state.buf[idx + 2] = b;
          state.buf[idx + 3] = a;
        }
      }
    },
    strokeRect: () => {},
    beginPath: () => {},
    closePath: () => {},
    moveTo: () => {},
    lineTo: () => {},
    bezierCurveTo: () => {},
    quadraticCurveTo: () => {},
    arc: () => {},
    arcTo: () => {},
    ellipse: () => {},
    rect: () => {},
    roundRect: () => {},
    fill: () => {},
    stroke: () => {},
    clip: () => {},
    fillText: () => {},
    strokeText: () => {},
    measureText: (t: string) => ({ width: (t || '').length * 8 }),
    drawImage: () => {},
    createImageData: (w = 64, h = 64) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    getImageData: (_x = 0, _y = 0, w = 64, h = 64) => ({ width: w, height: h, data: new Uint8ClampedArray(w * h * 4) }),
    putImageData: (imgData: any, dx = 0, dy = 0) => {
      const state = getBuf();
      if (!state || !imgData?.data) return;
      const iw = imgData.width || 64;
      const ih = imgData.height || 64;
      for (let py = 0; py < ih && dy + py < state.h; py++) {
        for (let px = 0; px < iw && dx + px < state.w; px++) {
          const src = (py * iw + px) * 4;
          const dst = ((dy + py) * state.w + (dx + px)) * 4;
          state.buf[dst] = imgData.data[src];
          state.buf[dst + 1] = imgData.data[src + 1];
          state.buf[dst + 2] = imgData.data[src + 2];
          state.buf[dst + 3] = imgData.data[src + 3];
        }
      }
    },
    createLinearGradient: () => createGradientStub(),
    createRadialGradient: () => createGradientStub(),
    createPattern: () => null,
    setLineDash: () => {},
    getLineDash: () => [],
  };
  return ctx;
}

function createCanvasElement(realDocument?: Document): any {
  if (realDocument && typeof realDocument.createElement === 'function') {
    return realDocument.createElement('canvas');
  }
  const el = createNoopDomElement('canvas');
  el.width = 256;
  el.height = 256;
  const ctx = createHeadless2dContext(el);
  el.getContext = (type: string) => (type === '2d' ? ctx : null);
  el.toDataURL = () => 'data:image/png;base64,';
  return el;
}

/**
 * Executes an extracted Three.js HTML module inside an isolated host adapter.
 * Ensures zero duplicate WebGLRenderers, zero duplicate RAF loops, zero DOM UI leaks,
 * and shared use of the host Three.js instance.
 */
export function executeImportedAssetModule(
  THREE: typeof RealTHREE,
  scriptModuleCode: string,
  options: {
    factoryName?: string;
    hostRenderer?: RealTHREE.WebGLRenderer;
    assetOptions?: Record<string, any>;
  } = {}
): ExecutedAssetInstance {
  const virtualClockState = { delta: 0.016, elapsed: 0 };
  const trackedMixers: RealTHREE.AnimationMixer[] = [];
  const trackedClips: RealTHREE.AnimationClip[] = [];
  const rafCallbacks: Array<(ts: number) => void> = [];
  const capturedCameras: RealTHREE.Camera[] = [];

  class VirtualSceneGroup extends THREE.Group {
    public background: any = null;
    public fog: RealTHREE.Fog | RealTHREE.FogExp2 | null = null;
    public environment: any = null;
    public overrideMaterial: RealTHREE.Material | null = null;
    public backgroundBlurriness = 0;
    public backgroundIntensity = 1;
    public isScene = true;

    constructor() {
      super();
      this.name = 'imported_virtual_scene';
    }
  }

  let primaryVirtualScene: VirtualSceneGroup | null = null;
  const setPrimaryVirtualScene = (s: VirtualSceneGroup) => {
    if (!primaryVirtualScene) primaryVirtualScene = s;
  };
  const getPrimaryVirtualScene = (): VirtualSceneGroup | null => primaryVirtualScene;

  class VirtualSceneProxy extends VirtualSceneGroup {
    constructor() {
      super();
      setPrimaryVirtualScene(this);
    }
  }

  class VirtualClock {
    public autoStart = true;
    public startTime = 0;
    public oldTime = 0;
    public elapsedTime = 0;
    public running = true;

    public start() {
      this.running = true;
    }
    public stop() {
      this.running = false;
    }
    public getElapsedTime(): number {
      this.elapsedTime = virtualClockState.elapsed;
      return virtualClockState.elapsed;
    }
    public getDelta(): number {
      const dt = Math.max(0, virtualClockState.delta);
      this.elapsedTime = virtualClockState.elapsed;
      return dt;
    }
  }

  class VirtualWebGLRenderer {
    public domElement: any;
    public shadowMap = { enabled: true, type: THREE.PCFSoftShadowMap, autoUpdate: true };
    public outputColorSpace = THREE.SRGBColorSpace;
    public toneMapping = THREE.ACESFilmicToneMapping;
    public toneMappingExposure = 1.0;
    public capabilities: any;
    public info = { render: { calls: 0, triangles: 0, frame: 0 }, memory: { geometries: 0, textures: 0 } };
    private _pixelRatio = 1;

    constructor(_params?: any) {
      this.domElement = createNoopDomElement('canvas');
      this.capabilities = options.hostRenderer?.capabilities || {
        getMaxAnisotropy: () => 4,
        isWebGL2: true,
      };
    }
    setSize() {}
    setPixelRatio(ratio: number) { this._pixelRatio = ratio || 1; }
    get devicePixelRatio() { return this._pixelRatio; }
    set devicePixelRatio(v: number) { this._pixelRatio = v || 1; }
    getPixelRatio() { return this._pixelRatio; }
    setClearColor() {}
    setClearAlpha() {}
    setViewport() {}
    setScissor() {}
    setScissorTest() {}
    render() {}
    compile() {}
    dispose() {}
    getContext() {
      return null;
    }
  }

  class VirtualPerspectiveCamera extends THREE.PerspectiveCamera {
    constructor(fov?: number, aspect?: number, near?: number, far?: number) {
      super(fov, aspect, near, far);
      capturedCameras.push(this);
    }
  }

  class VirtualAnimationMixer extends THREE.AnimationMixer {
    constructor(root: RealTHREE.Object3D) {
      super(root);
      trackedMixers.push(this);
    }
  }

  class VirtualAnimationClip extends THREE.AnimationClip {
    constructor(name?: string, duration?: number, tracks?: RealTHREE.KeyframeTrack[]) {
      super(name, duration, tracks);
      trackedClips.push(this);
    }
  }

  class VirtualOrbitControls {
    public target = new THREE.Vector3();
    public enableDamping = true;
    public dampingFactor = 0.05;
    public enabled = true;
    constructor(_camera?: any, _dom?: any) {}
    update() {}
    addEventListener() {}
    removeEventListener() {}
    dispose() {}
  }

  // Build VirtualTHREE proxy forwarding all real THREE exports cleanly
  const VirtualTHREE = new Proxy(THREE, {
    get(target, prop, receiver) {
      if (prop === 'Scene') return VirtualSceneProxy;
      if (prop === 'WebGLRenderer') return VirtualWebGLRenderer;
      if (prop === 'Clock') return VirtualClock;
      if (prop === 'PerspectiveCamera') return VirtualPerspectiveCamera;
      if (prop === 'AnimationMixer') return VirtualAnimationMixer;
      if (prop === 'AnimationClip') return VirtualAnimationClip;
      if (prop === 'OrbitControls') return VirtualOrbitControls;
      return Reflect.get(target, prop, receiver);
    },
  });

  const realDoc = typeof document !== 'undefined' ? document : undefined;
  const virtualBody = createNoopDomElement('body');
  const virtualDocument: any = {
    body: virtualBody,
    head: createNoopDomElement('head'),
    documentElement: createNoopDomElement('html'),
    createElement: (tag: string) => {
      if (String(tag).toLowerCase() === 'canvas') {
        return createCanvasElement(realDoc);
      }
      return createNoopDomElement(tag);
    },
    createElementNS: (_ns: string, tag: string) => {
      if (String(tag).toLowerCase() === 'canvas') {
        return createCanvasElement(realDoc);
      }
      return createNoopDomElement(tag);
    },
    getElementById: () => createNoopDomElement('div'),
    querySelector: () => createNoopDomElement('div'),
    querySelectorAll: () => [],
    getElementsByClassName: () => [],
    getElementsByTagName: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    cookie: undefined,
  };

  const virtualWindow: any = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: (cb: (ts: number) => void) => {
      if (typeof cb === 'function' && !rafCallbacks.includes(cb)) {
        rafCallbacks.push(cb);
      }
      return rafCallbacks.length;
    },
    cancelAnimationFrame: () => {},
    THREE: VirtualTHREE,
    OrbitControls: VirtualOrbitControls,
    RoomEnvironment,
    BufferGeometryUtils,
  };

  let rafRegistrationActive = true;
  const virtualRaf = (cb: (ts: number) => void) => {
    if (rafRegistrationActive && typeof cb === 'function' && !rafCallbacks.includes(cb)) {
      rafCallbacks.push(cb);
    }
    return rafCallbacks.length;
  };
  const virtualCancelRaf = () => {};
  const virtualSetInterval = () => 0;
  const virtualSetTimeout = () => 0;

  // Execute module code safely with host THREE & virtual adapter
  const moduleContext: Record<string, any> = {
    THREE: VirtualTHREE,
    OrbitControls: VirtualOrbitControls,
    RoomEnvironment,
    BufferGeometryUtils,
    mergeGeometries: BufferGeometryUtils.mergeGeometries,
    document: virtualDocument,
    window: virtualWindow,
    self: virtualWindow,
    globalThis: virtualWindow,
    requestAnimationFrame: virtualRaf,
    cancelAnimationFrame: virtualCancelRaf,
    setInterval: virtualSetInterval,
    setTimeout: virtualSetTimeout,
    fetch: undefined,
    XMLHttpRequest: undefined,
    localStorage: undefined,
    sessionStorage: undefined,
    indexedDB: undefined,
    __assetOptions: options.assetOptions || {},
    __requestedFactory: options.factoryName || '',
  };

  const keys = Object.keys(moduleContext);
  const values = Object.values(moduleContext);

  // Provide any named functions on a local registry inside the runner if needed
  const runnerCode = `
    "use strict";
    const __exported = {};
    ${scriptModuleCode}
    if (typeof createJohnCharacter === 'function') __exported.createJohnCharacter = createJohnCharacter;
    if (typeof createHouseEnvironment === 'function') __exported.createHouseEnvironment = createHouseEnvironment;
    if (typeof createAsset === 'function') __exported.createAsset = createAsset;
    if (__requestedFactory && typeof __exported[__requestedFactory] === 'function') {
      return __exported[__requestedFactory](THREE, __assetOptions);
    }
    if (__exported.createJohnCharacter) return __exported.createJohnCharacter(THREE, __assetOptions);
    if (__exported.createHouseEnvironment) return __exported.createHouseEnvironment(THREE, __assetOptions);
    if (__exported.createAsset) return __exported.createAsset(THREE, __assetOptions);
    return null;
  `;

  let factoryOutput: any = null;
  try {
    const runner = new Function(...keys, runnerCode);
    factoryOutput = runner(...values);
  } catch (err: any) {
    throw new Error(`Failed executing imported Three.js module: ${err?.message || String(err)}`);
  } finally {
    // Prevent initial RAF registrations from duplicating endlessly during runtime ticks
    rafRegistrationActive = false;
  }

  // Extract root group, update callback, and clips from either factoryOutput or VirtualSceneProxy
  let root: RealTHREE.Group;
  let explicitUpdate: ((delta: number, elapsed: number) => void) | undefined;

  if (factoryOutput && (factoryOutput as any).isObject3D) {
    if ((factoryOutput as any).isGroup) {
      root = factoryOutput as RealTHREE.Group;
    } else {
      root = new THREE.Group();
      root.name = 'imported_asset_root';
      root.add(factoryOutput);
    }
  } else if (factoryOutput && typeof factoryOutput === 'object' && factoryOutput.root?.isObject3D) {
    root = factoryOutput.root.isGroup
      ? factoryOutput.root
      : (() => {
          const g = new THREE.Group();
          g.add(factoryOutput.root);
          return g;
        })();
    if (typeof factoryOutput.update === 'function') {
      explicitUpdate = factoryOutput.update;
    }
    if (Array.isArray(factoryOutput.clips)) {
      for (const c of factoryOutput.clips) {
        if (c && !trackedClips.includes(c)) trackedClips.push(c);
      }
    }
    if (factoryOutput.mixer && !trackedMixers.includes(factoryOutput.mixer)) {
      trackedMixers.push(factoryOutput.mixer);
    }
  } else if (getPrimaryVirtualScene()) {
    root = getPrimaryVirtualScene()!;
  } else {
    throw new Error(
      'Imported HTML script did not construct a THREE.Scene, THREE.Group, or return a valid THREE.Object3D.'
    );
  }

  // Also collect clips attached via root.animations or descendant .animations
  root.traverse((obj: any) => {
    if (Array.isArray(obj.animations)) {
      for (const clip of obj.animations) {
        if (clip && !trackedClips.includes(clip)) {
          trackedClips.push(clip);
        }
      }
    }
  });

  // If clips exist and no AnimationMixer was created by the source, create a host AnimationMixer
  let hostCreatedMixer: RealTHREE.AnimationMixer | null = null;
  if (trackedClips.length > 0 && trackedMixers.length === 0) {
    hostCreatedMixer = new THREE.AnimationMixer(root);
    const firstClip = trackedClips[0];
    hostCreatedMixer.clipAction(firstClip).play();
    trackedMixers.push(hostCreatedMixer);
  }

  // Inspect constructed scene graph metrics (meshes, lights, textures)
  let meshCount = 0;
  let lightCount = 0;
  const uniqueTextures = new Set<RealTHREE.Texture>();
  const lights: RealTHREE.Light[] = [];

  const hintTracker: { floorY: number | null; bedroomPos: [number, number, number] | null } = {
    floorY: null,
    bedroomPos: null,
  };

  root.updateMatrixWorld(true);

  root.traverse((obj: any) => {
    if (obj.isMesh || obj.isSkinnedMesh || obj.isInstancedMesh) {
      meshCount += 1;
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const mat of mats) {
        if (!mat) continue;
        for (const key of ['map', 'normalMap', 'roughnessMap', 'metalnessMap', 'aoMap', 'emissiveMap']) {
          if (mat[key] && mat[key].isTexture) {
            uniqueTextures.add(mat[key]);
          }
        }
      }

      const lname = String(obj.name || '').toLowerCase();
      if (lname.includes('bedroom_floor') || lname === 'floor' || lname.includes('room_floor')) {
        const b = new THREE.Box3().setFromObject(obj);
        if (Number.isFinite(b.max.y)) {
          hintTracker.floorY = b.max.y;
        }
      }
      if (lname.includes('bedroom') || lname.includes('bed')) {
        const b = new THREE.Box3().setFromObject(obj);
        const center = new THREE.Vector3();
        b.getCenter(center);
        if (Number.isFinite(center.x) && Number.isFinite(center.z)) {
          hintTracker.bedroomPos = [
            Number((center.x + 1.1).toFixed(2)),
            Number(b.min.y.toFixed(2)),
            Number(center.z.toFixed(2)),
          ];
        }
      }
    }
    if (obj.isLight) {
      lightCount += 1;
      lights.push(obj as RealTHREE.Light);
    }
  });

  if (meshCount === 0) {
    throw new Error(
      'Imported HTML script executed without creating any Three.js meshes. Placeholder fallback is disabled.'
    );
  }

  const box = new THREE.Box3().setFromObject(root);
  const size = new THREE.Vector3();
  box.getSize(size);

  const boundsSize: [number, number, number] = [
    Number((Number.isFinite(size.x) ? size.x : 0).toFixed(3)),
    Number((Number.isFinite(size.y) ? size.y : 0).toFixed(3)),
    Number((Number.isFinite(size.z) ? size.z : 0).toFixed(3)),
  ];
  const boundsMinY = Number((Number.isFinite(box.min.y) ? box.min.y : 0).toFixed(3));
  const resolvedFloorY = hintTracker.floorY !== null ? Number(hintTracker.floorY.toFixed(3)) : Math.max(0, boundsMinY);

  const hasProceduralUpdate = Boolean(explicitUpdate || rafCallbacks.length > 0);
  const animations: ImportedAssetAnimation[] = trackedClips.map((c) => ({
    name: c.name || 'Clip',
    duration: Number((c.duration || 0).toFixed(3)),
    source: 'clip' as const,
  }));
  if (hasProceduralUpdate) {
    animations.push({
      name: 'procedural_loop',
      duration: 0,
      source: 'procedural' as const,
    });
  }

  // Unified update driver invoked by host SceneEngine loop
  const update = (delta: number, elapsed: number) => {
    virtualClockState.delta = delta;
    virtualClockState.elapsed = elapsed;

    if (explicitUpdate) {
      try {
        explicitUpdate(delta, elapsed);
      } catch {
        // Guard runtime frame errors
      }
    }

    if (rafCallbacks.length > 0) {
      for (const cb of rafCallbacks) {
        try {
          cb(elapsed * 1000);
        } catch {
          // Guard standalone RAF step errors
        }
      }
    } else if (hostCreatedMixer) {
      hostCreatedMixer.update(delta);
    } else if (!explicitUpdate) {
      for (const m of trackedMixers) {
        m.update(delta);
      }
    }
  };

  const seek = (time: number) => {
    virtualClockState.delta = 0;
    virtualClockState.elapsed = time;
    for (const m of trackedMixers) {
      m.setTime(time);
    }
    if (explicitUpdate) {
      try {
        explicitUpdate(0, time);
      } catch {
        // ignore
      }
    }
    if (rafCallbacks.length > 0) {
      for (const cb of rafCallbacks) {
        try {
          cb(time * 1000);
        } catch {
          // ignore
        }
      }
    }
  };

  const dispose = () => {
    for (const m of trackedMixers) {
      m.stopAllAction();
      m.uncacheRoot(root);
    }
    uniqueTextures.forEach((tex) => tex.dispose());
    root.traverse((obj: any) => {
      if (obj.geometry) obj.geometry.dispose();
      if (obj.material) {
        const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
        mats.forEach((mat: RealTHREE.Material) => mat?.dispose?.());
      }
    });
  };

  const activePrimaryScene = getPrimaryVirtualScene();
  const environmentMeta = activePrimaryScene
    ? {
        background: activePrimaryScene.background,
        fog: activePrimaryScene.fog,
        environment: activePrimaryScene.environment,
      }
    : {};

  return {
    root,
    clips: trackedClips,
    mixers: trackedMixers,
    animations,
    hasProceduralUpdate,
    update,
    seek,
    environmentMeta,
    lights,
    placementHints: {
      boundsSize,
      boundsMinY,
      suggestedFloorY: resolvedFloorY,
      suggestedSpawnPosition: hintTracker.bedroomPos || [0, resolvedFloorY, 0],
    },
    stats: {
      meshCount,
      lightCount,
      textureCount: uniqueTextures.size,
      clipCount: trackedClips.length,
      hasProceduralUpdate,
    },
    dispose,
  };
}

/**
 * Composes an imported character asset and an imported environment asset into a unified THREE.Group,
 * preserving coordinate scale, aligning the character cleanly onto the environment floor,
 * and unifying animation mixers and procedural updaters.
 */
export function composeSceneAssets(
  THREE: typeof RealTHREE,
  params: {
    characterModule?: { scriptModuleCode: string; factoryName?: string };
    environmentModule?: { scriptModuleCode: string; factoryName?: string };
    characterPlacement?: CharacterPlacement;
    animationClip?: string;
    hostRenderer?: RealTHREE.WebGLRenderer;
  }
): ComposedSceneResult {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'composed_assets_root';

  let environmentInstance: ExecutedAssetInstance | undefined;
  let characterInstance: ExecutedAssetInstance | undefined;
  let environmentRoot: RealTHREE.Group | undefined;
  let characterRoot: RealTHREE.Group | undefined;

  const mixers: RealTHREE.AnimationMixer[] = [];
  const clips: RealTHREE.AnimationClip[] = [];
  const lights: RealTHREE.Light[] = [];
  let environmentMeta: { background?: any; fog?: RealTHREE.Fog | RealTHREE.FogExp2 | null } = {};

  if (params.environmentModule) {
    environmentInstance = executeImportedAssetModule(THREE, params.environmentModule.scriptModuleCode, {
      factoryName: params.environmentModule.factoryName,
      hostRenderer: params.hostRenderer,
    });
    environmentRoot = environmentInstance.root;
    environmentRoot.name = 'imported_environment_root';
    rootGroup.add(environmentRoot);
    mixers.push(...environmentInstance.mixers);
    clips.push(...environmentInstance.clips);
    lights.push(...environmentInstance.lights);
    environmentMeta = {
      background: environmentInstance.environmentMeta.background,
      fog: environmentInstance.environmentMeta.fog,
    };
  }

  if (params.characterModule) {
    characterInstance = executeImportedAssetModule(THREE, params.characterModule.scriptModuleCode, {
      factoryName: params.characterModule.factoryName,
      hostRenderer: params.hostRenderer,
    });
    characterRoot = characterInstance.root;
    characterRoot.name = 'imported_character_root';

    const placement = params.characterPlacement || {};
    const scale = typeof placement.scale === 'number' && placement.scale > 0 ? placement.scale : 1;
    characterRoot.scale.setScalar(scale);

    if (typeof placement.rotationY === 'number') {
      characterRoot.rotation.y = placement.rotationY;
    }

    // Reset characterRoot transform before measuring base bounding box for floor alignment
    characterRoot.position.set(0, 0, 0);
    characterRoot.updateMatrixWorld(true);
    const charBox = new THREE.Box3().setFromObject(characterRoot);

    let roomSpawn: [number, number, number] | null = null;
    if (placement.roomName && environmentRoot) {
      const q = placement.roomName.toLowerCase();
      environmentRoot.traverse((obj: any) => {
        if (!roomSpawn && obj.name && String(obj.name).toLowerCase().includes(q)) {
          const b = new THREE.Box3().setFromObject(obj);
          const center = new THREE.Vector3();
          b.getCenter(center);
          if (Number.isFinite(center.x) && Number.isFinite(center.z)) {
            roomSpawn = [Number(center.x.toFixed(2)), Number(b.min.y.toFixed(2)), Number(center.z.toFixed(2))];
          }
        }
      });
    }

    const defaultSpawn = roomSpawn || environmentInstance?.placementHints.suggestedSpawnPosition || [0, 0, 0];
    const targetFloorY = environmentInstance?.placementHints.suggestedFloorY ?? 0;

    const targetPos = placement.position || defaultSpawn;
    characterRoot.position.x = targetPos[0];
    characterRoot.position.z = targetPos[2];

    if (placement.alignToFloor !== false) {
      const floorY = placement.position ? placement.position[1] : targetFloorY;
      characterRoot.position.y = floorY - charBox.min.y;
    } else {
      characterRoot.position.y = targetPos[1];
    }

    // Activate selected animation clip if specified
    if (params.animationClip && characterInstance.mixers.length > 0 && characterInstance.clips.length > 0) {
      const matched = THREE.AnimationClip.findByName(characterInstance.clips, params.animationClip);
      if (matched) {
        const m = characterInstance.mixers[0];
        m.stopAllAction();
        m.clipAction(matched).play();
      }
    }

    rootGroup.add(characterRoot);
    mixers.push(...characterInstance.mixers);
    clips.push(...characterInstance.clips);
    lights.push(...characterInstance.lights);
  }

  const update = (delta: number, elapsed: number) => {
    environmentInstance?.update(delta, elapsed);
    characterInstance?.update(delta, elapsed);
  };

  const seek = (time: number) => {
    environmentInstance?.seek(time);
    characterInstance?.seek(time);
  };

  const dispose = () => {
    environmentInstance?.dispose();
    characterInstance?.dispose();
  };

  return {
    rootGroup,
    characterRoot,
    environmentRoot,
    characterInstance,
    environmentInstance,
    mixers,
    clips,
    environmentMeta,
    lights,
    update,
    seek,
    dispose,
  };
}
