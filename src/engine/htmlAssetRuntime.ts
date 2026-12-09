/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import * as RealTHREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/examples/jsm/environments/RoomEnvironment.js';
import * as BufferGeometryUtils from 'three/examples/jsm/utils/BufferGeometryUtils.js';
import type { AssetTransformPlacement, CharacterPlacement, ImportedAssetAnimation } from '../types/scene.ts';

// IEEE-754 half-precision float polyfill for Node <24 / older runtimes used by packed binary glTF HTML files
if (typeof DataView !== 'undefined' && typeof (DataView.prototype as any).getFloat16 !== 'function') {
  (DataView.prototype as any).getFloat16 = function (byteOffset: number, littleEndian?: boolean): number {
    const bits = this.getUint16(byteOffset, littleEndian);
    const sign = (bits & 0x8000) ? -1 : 1;
    const exp = (bits & 0x7c00) >> 10;
    const frac = bits & 0x03ff;
    if (exp === 0) {
      return sign * Math.pow(2, -14) * (frac / 1024);
    }
    if (exp === 0x1f) {
      return frac ? NaN : sign * Infinity;
    }
    return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
  };
}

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

export interface SupportingCharacterModuleInput {
  id: string;
  scriptModuleCode: string;
  factoryName?: string;
  extractionMode?: 'exported_factory' | 'html_script_adapter';
  requireFactory?: boolean;
  placement?: CharacterPlacement;
  animationClip?: string;
  isNpc?: boolean;
  outfitVariant?: number;
  shirtColor?: string;
  pantsColor?: string;
  hairColor?: string;
}

export interface VehicleModuleInput {
  id: string;
  scriptModuleCode: string;
  factoryName?: string;
  extractionMode?: 'exported_factory' | 'html_script_adapter';
  requireFactory?: boolean;
  position?: [number, number, number];
  rotationY?: number;
  scale?: number;
}

export interface ComposedSceneResult {
  rootGroup: RealTHREE.Group;
  characterRoot?: RealTHREE.Group;
  environmentRoot?: RealTHREE.Group;
  supportingCharacterRoots: RealTHREE.Group[];
  vehicleRoots: RealTHREE.Group[];
  characterInstance?: ExecutedAssetInstance;
  environmentInstance?: ExecutedAssetInstance;
  extraInstances: ExecutedAssetInstance[];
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

const NPC_OUTFIT_PALETTES = [
  { shirt: '#dc2626', pants: '#1e293b', hair: '#261a14', accent: '#f59e0b' },
  { shirt: '#059669', pants: '#334155', hair: '#4a3728', accent: '#38bdf8' },
  { shirt: '#7c3aed', pants: '#0f172a', hair: '#111827', accent: '#f472b6' },
  { shirt: '#d97706', pants: '#1f2937', hair: '#78350f', accent: '#fbbf24' },
  { shirt: '#0284c7', pants: '#374151', hair: '#1c1917', accent: '#34d399' },
  { shirt: '#db2777', pants: '#1e1b4b', hair: '#92400e', accent: '#a78bfa' },
];

export function applyOutfitVariantToCharacterRoot(
  THREE: typeof RealTHREE,
  root: RealTHREE.Object3D,
  variantIndex: number,
  overrides?: { shirtColor?: string; pantsColor?: string; hairColor?: string }
) {
  const palette = NPC_OUTFIT_PALETTES[Math.abs(variantIndex) % NPC_OUTFIT_PALETTES.length];
  const shirtCol = new THREE.Color(overrides?.shirtColor || palette.shirt);
  const pantsCol = new THREE.Color(overrides?.pantsColor || palette.pants);
  const hairCol = new THREE.Color(overrides?.hairColor || palette.hair);
  const accentCol = new THREE.Color(palette.accent);

  let matIndex = 0;
  root.traverse((obj: any) => {
    if (!(obj.isMesh || obj.isSkinnedMesh) || !obj.material) return;
    const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
    const clonedMats = mats.map((m: any) => {
      if (!m || typeof m.clone !== 'function') return m;
      const copy = m.clone();
      const lname = String(copy.name || obj.name || '').toLowerCase();

      // Avoid changing explicit skin tones unless everything uses a single material
      const isSkin = /skin|face|flesh|head|hand/i.test(lname) && !/shirt|cloth|jacket|coat|hair/i.test(lname);
      if (isSkin) return copy;

      if (/hair|beard|brow/i.test(lname)) {
        copy.color?.copy?.(hairCol);
      } else if (/pant|trouser|jean|leg|shoe|boot|short/i.test(lname)) {
        copy.color?.copy?.(pantsCol);
      } else if (/shirt|top|jacket|hoodie|coat|torso|cloth|suit|dress|vest/i.test(lname)) {
        copy.color?.copy?.(shirtCol);
      } else if (matIndex % 3 === 0) {
        // Textured/multi-material characters: multiply base tint slightly with outfit shirt/accent hue
        if (copy.color) {
          copy.color.lerp(shirtCol, copy.map ? 0.52 : 0.72);
        }
      } else if (matIndex % 3 === 1) {
        if (copy.color) {
          copy.color.lerp(pantsCol, copy.map ? 0.48 : 0.72);
        }
      } else if (copy.color) {
        copy.color.lerp(accentCol, copy.map ? 0.35 : 0.55);
      }
      copy.needsUpdate = true;
      matIndex += 1;
      return copy;
    });
    obj.material = Array.isArray(obj.material) ? clonedMats : clonedMats[0];
  });
}

function createNoopDomElement(
  tag = 'div',
  onErrorText?: (txt: string) => void
): any {
  const styleTarget: Record<string, string> = {};
  const classListSet = new Set<string>();
  const childrenArr: any[] = [];
  let innerTextVal = '';

  const stub: any = {
    tagName: tag.toUpperCase(),
    id: '',
    value: '1',
    checked: true,
    innerHTML: '',
    width: 512,
    height: 512,
    clientWidth: 1280,
    clientHeight: 720,
    children: childrenArr,
    childNodes: childrenArr,
    options: childrenArr,
    dataset: {},
    style: styleTarget,
    classList: {
      add: (...c: string[]) => c.forEach((x) => classListSet.add(x)),
      remove: (...c: string[]) => c.forEach((x) => classListSet.delete(x)),
      toggle: (c: string, force?: boolean) => {
        if (typeof force === 'boolean') {
          if (force) classListSet.add(c);
          else classListSet.delete(c);
          return force;
        }
        if (classListSet.has(c)) {
          classListSet.delete(c);
          return false;
        }
        classListSet.add(c);
        return true;
      },
      contains: (c: string) => classListSet.has(c),
    },
    addEventListener: () => {},
    removeEventListener: () => {},
    dispatchEvent: () => true,
    setPointerCapture: () => {},
    releasePointerCapture: () => {},
    closest: () => null,
    setAttribute: () => {},
    getAttribute: () => null,
    removeAttribute: () => {},
    appendChild: (child: any) => {
      if (child) childrenArr.push(child);
      return child;
    },
    append: (...nodes: any[]) => {
      for (const n of nodes) {
        if (n && typeof n === 'object') childrenArr.push(n);
      }
    },
    removeChild: (child: any) => {
      const idx = childrenArr.indexOf(child);
      if (idx >= 0) childrenArr.splice(idx, 1);
      return child;
    },
    remove: () => {},
    querySelector: () => null,
    querySelectorAll: () => [],
    getBoundingClientRect: () => ({ left: 0, top: 0, width: 1280, height: 720, right: 1280, bottom: 720 }),
    focus: () => {},
    blur: () => {},
    click: () => {},
    getContext: () => createHeadless2dContext(),
    get textContent() {
      return innerTextVal;
    },
    set textContent(v: any) {
      innerTextVal = String(v ?? '');
      if (onErrorText && innerTextVal.trim()) {
        onErrorText(innerTextVal);
      }
    },
    get innerText() {
      return innerTextVal;
    },
    set innerText(v: any) {
      innerTextVal = String(v ?? '');
      if (onErrorText && innerTextVal.trim()) {
        onErrorText(innerTextVal);
      }
    },
  };
  return stub;
}

class VirtualPath2D {
  public ops: any[] = [];
  constructor(_path?: any) {}
  moveTo(x: number, y: number) { this.ops.push(['M', x, y]); }
  lineTo(x: number, y: number) { this.ops.push(['L', x, y]); }
  bezierCurveTo(a: number, b: number, c: number, d: number, e: number, f: number) { this.ops.push(['C', a, b, c, d, e, f]); }
  quadraticCurveTo(a: number, b: number, c: number, d: number) { this.ops.push(['Q', a, b, c, d]); }
  arc(x: number, y: number, r: number, sa: number, ea: number, ccw?: boolean) { this.ops.push(['A', x, y, r, sa, ea, ccw]); }
  arcTo(x1: number, y1: number, x2: number, y2: number, r: number) { this.ops.push(['AT', x1, y1, x2, y2, r]); }
  ellipse(x: number, y: number, rx: number, ry: number, rot: number, sa: number, ea: number, ccw?: boolean) {
    this.ops.push(['E', x, y, rx, ry, rot, sa, ea, ccw]);
  }
  rect(x: number, y: number, w: number, h: number) { this.ops.push(['R', x, y, w, h]); }
  roundRect(x: number, y: number, w: number, h: number) { this.ops.push(['RR', x, y, w, h]); }
  closePath() { this.ops.push(['Z']); }
  addPath() {}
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
    fill: (_path?: any) => {},
    stroke: (_path?: any) => {},
    clip: (_path?: any) => {},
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

interface InternalRuntimeHarness {
  getPendingOps: () => number;
  getCapturedError: () => string | null;
  getMeshCount: () => number;
  finalizeInstance: () => ExecutedAssetInstance;
}

function prepareImportedAssetExecution(
  THREE: typeof RealTHREE,
  scriptModuleCode: string,
  options: {
    factoryName?: string;
    extractionMode?: 'exported_factory' | 'html_script_adapter';
    requireFactory?: boolean;
    hostRenderer?: RealTHREE.WebGLRenderer;
    assetOptions?: Record<string, any>;
  } = {}
): InternalRuntimeHarness {
  if (typeof scriptModuleCode !== 'string' || !scriptModuleCode.trim()) {
    throw new Error('Imported asset scriptModuleCode is empty; cannot execute Three.js module.');
  }
  const virtualClockState = { delta: 0.016, elapsed: 0 };
  const trackedMixers: RealTHREE.AnimationMixer[] = [];
  const trackedClips: RealTHREE.AnimationClip[] = [];
  const rafCallbacks: Array<(ts: number) => void> = [];
  const capturedCameras: RealTHREE.Camera[] = [];
  let capturedScriptError: string | null = null;
  let pendingAsyncOps = 0;
  let rafRegistrationActive = true;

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
    public outputEncoding = THREE.SRGBColorSpace;
    public toneMapping = THREE.ACESFilmicToneMapping;
    public toneMappingExposure = 1.0;
    public localClippingEnabled = false;
    public capabilities: any;
    public info = { render: { calls: 0, triangles: 0, frame: 0 }, memory: { geometries: 0, textures: 0 } };
    private _pixelRatio = 1;

    constructor(_params?: any) {
      this.domElement = createCanvasElement();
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
    setRenderTarget() {}
    setAnimationLoop(cb: ((ts: number) => void) | null) {
      if (cb === null) {
        rafCallbacks.length = 0;
        return;
      }
      if (rafRegistrationActive && typeof cb === 'function' && !rafCallbacks.includes(cb)) {
        rafCallbacks.push(cb);
      }
    }
    render() {}
    compile() {}
    dispose() {}
    getContext() {
      return null;
    }
  }

  class VirtualPMREMGenerator {
    constructor(_renderer?: any) {}
    fromEquirectangular(tex?: any) {
      return { texture: tex || new THREE.Texture(), dispose: () => {} };
    }
    fromCubemap(tex?: any) {
      return { texture: tex || new THREE.Texture(), dispose: () => {} };
    }
    fromScene(_scene?: any) {
      return { texture: new THREE.Texture(), dispose: () => {} };
    }
    compileEquirectangularShader() {}
    compileCubemapShader() {}
    dispose() {}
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
    public minDistance = 0;
    public maxDistance = Infinity;
    public enabled = true;
    constructor(_camera?: any, _dom?: any) {}
    update() {}
    addEventListener() {}
    removeEventListener() {}
    dispose() {}
  }

  // Build VirtualTHREE proxy forwarding all real THREE exports cleanly + r128 compatibility
  const VirtualTHREE = new Proxy(THREE, {
    get(target, prop, receiver) {
      if (prop === 'Scene') return VirtualSceneProxy;
      if (prop === 'WebGLRenderer') return VirtualWebGLRenderer;
      if (prop === 'PMREMGenerator') return VirtualPMREMGenerator;
      if (prop === 'Clock') return VirtualClock;
      if (prop === 'PerspectiveCamera') return VirtualPerspectiveCamera;
      if (prop === 'AnimationMixer') return VirtualAnimationMixer;
      if (prop === 'AnimationClip') return VirtualAnimationClip;
      if (prop === 'OrbitControls') return VirtualOrbitControls;
      if (prop === 'sRGBEncoding') return THREE.SRGBColorSpace;
      if (prop === 'LinearEncoding') return THREE.LinearSRGBColorSpace;
      return Reflect.get(target, prop, receiver);
    },
  });

  const realDoc = typeof document !== 'undefined' ? document : undefined;
  const domById = new Map<string, any>();
  const getOrCreateElementById = (idOrSel: string) => {
    const cleanId = idOrSel.replace(/^#/, '');
    if (!domById.has(cleanId)) {
      const el = createNoopDomElement('div', cleanId === 'errors' ? (txt) => { capturedScriptError = txt; } : undefined);
      el.id = cleanId;
      domById.set(cleanId, el);
    }
    return domById.get(cleanId);
  };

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
    getElementById: (id: string) => getOrCreateElementById(id),
    querySelector: (sel: string) => getOrCreateElementById(sel || 'div'),
    querySelectorAll: () => [],
    getElementsByClassName: () => [],
    getElementsByTagName: () => [],
    addEventListener: () => {},
    removeEventListener: () => {},
    cookie: undefined,
  };

  const virtualRaf = (cb: (ts: number) => void) => {
    if (rafRegistrationActive && typeof cb === 'function' && !rafCallbacks.includes(cb)) {
      rafCallbacks.push(cb);
    }
    return rafCallbacks.length;
  };
  const virtualCancelRaf = () => {};
  const virtualSetInterval = () => 0;
  const virtualSetTimeout = (cb?: (...args: any[]) => void, ms?: number) => {
    if (typeof cb === 'function' && (ms === undefined || ms <= 50)) {
      pendingAsyncOps += 1;
      const timer = globalThis.setTimeout(() => {
        try {
          cb();
        } finally {
          pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
        }
      }, Math.max(0, Number(ms) || 0));
      return timer as any;
    }
    return 0;
  };

  // Tracked Blob/URL/Image/Response shims so async gzip + blob textures settle deterministically in Node & browser
  const NativeImage = typeof Image !== 'undefined' ? Image : null;
  const NativeURL = typeof URL !== 'undefined' ? URL : (globalThis as any).URL;
  const NativeResponse = typeof Response !== 'undefined' ? Response : (globalThis as any).Response;
  const NativeBlob = typeof Blob !== 'undefined' ? Blob : (globalThis as any).Blob;
  const blobRegistry = new Map<string, Blob>();
  let blobUrlSeq = 0;

  const VirtualURL = class extends (NativeURL as any) {
    static createObjectURL(obj: any): string {
      let urlStr = '';
      if (NativeURL && typeof NativeURL.createObjectURL === 'function') {
        try {
          urlStr = NativeURL.createObjectURL(obj);
        } catch {
          urlStr = `blob:virtual/${++blobUrlSeq}`;
        }
      } else {
        urlStr = `blob:virtual/${++blobUrlSeq}`;
      }
      if (obj) blobRegistry.set(urlStr, obj);
      return urlStr;
    }
    static revokeObjectURL(u: string) {
      blobRegistry.delete(u);
      if (NativeURL && typeof NativeURL.revokeObjectURL === 'function') {
        try {
          NativeURL.revokeObjectURL(u);
        } catch {
          // ignore
        }
      }
    }
  };

  const VirtualImage = class {
    public width = 64;
    public height = 64;
    public naturalWidth = 64;
    public naturalHeight = 64;
    public complete = false;
    public crossOrigin: string | null = null;
    public onload: (() => void) | null = null;
    public onerror: ((e?: any) => void) | null = null;
    private _src = '';
    private _native: any = null;

    constructor() {
      if (NativeImage) {
        this._native = new NativeImage();
      }
    }
    get src() {
      return this._src;
    }
    set src(val: string) {
      this._src = val;
      if (this._native) {
        pendingAsyncOps += 1;
        this._native.crossOrigin = this.crossOrigin;
        this._native.onload = () => {
          this.width = this._native.width || 64;
          this.height = this._native.height || 64;
          this.naturalWidth = this._native.naturalWidth || this.width;
          this.naturalHeight = this._native.naturalHeight || this.height;
          this.complete = true;
          pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          this.onload?.();
        };
        this._native.onerror = (err: any) => {
          pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          this.onerror?.(err);
        };
        this._native.src = val;
        return;
      }

      // Headless Node image loader: extract dimensions from PNG/JPEG header when available & provide headless buffer
      pendingAsyncOps += 1;
      const blob = blobRegistry.get(val);
      Promise.resolve()
        .then(async () => {
          if (blob && typeof blob.arrayBuffer === 'function') {
            const ab = await blob.arrayBuffer();
            const bytes = new Uint8Array(ab);
            // Parse PNG IHDR dimensions if present
            if (bytes.length >= 24 && bytes[0] === 0x89 && bytes[1] === 0x50) {
              const dv = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
              const w = dv.getUint32(16, false);
              const h = dv.getUint32(20, false);
              if (w > 0 && w <= 8192 && h > 0 && h <= 8192) {
                this.width = this.naturalWidth = w;
                this.height = this.naturalHeight = h;
              }
            }
          }
          this.complete = true;
          pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          this.onload?.();
        })
        .catch((err) => {
          pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          this.onerror?.(err);
        });
    }
  };

  // In real browser returns native <img> when resolved from DOM/Canvas, or wrapped VirtualImage
  const ExportedImageCtor = NativeImage
    ? function (this: any) {
        const im = new NativeImage();
        pendingAsyncOps += 1;
        let settled = false;
        const done = () => {
          if (!settled) {
            settled = true;
            pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          }
        };
        im.addEventListener('load', done, { once: true });
        im.addEventListener('error', done, { once: true });
        return im;
      }
    : VirtualImage;

  const VirtualResponse = NativeResponse
    ? class extends NativeResponse {
        arrayBuffer(): Promise<ArrayBuffer> {
          pendingAsyncOps += 1;
          return super.arrayBuffer().finally(() => {
            pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          });
        }
        text(): Promise<string> {
          pendingAsyncOps += 1;
          return super.text().finally(() => {
            pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          });
        }
        json(): Promise<any> {
          pendingAsyncOps += 1;
          return super.json().finally(() => {
            pendingAsyncOps = Math.max(0, pendingAsyncOps - 1);
          });
        }
      }
    : undefined;

  const virtualWindow: any = {
    innerWidth: 1280,
    innerHeight: 720,
    devicePixelRatio: 1,
    addEventListener: () => {},
    removeEventListener: () => {},
    requestAnimationFrame: virtualRaf,
    cancelAnimationFrame: virtualCancelRaf,
    performance: globalThis.performance,
    THREE: VirtualTHREE,
    OrbitControls: VirtualOrbitControls,
    RoomEnvironment,
    BufferGeometryUtils,
  };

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
    devicePixelRatio: 1,
    innerWidth: 1280,
    innerHeight: 720,
    addEventListener: () => {},
    removeEventListener: () => {},
    performance: globalThis.performance,
    Path2D: typeof Path2D !== 'undefined' ? Path2D : VirtualPath2D,
    Image: ExportedImageCtor,
    URL: VirtualURL,
    Blob: NativeBlob,
    Response: VirtualResponse,
    DecompressionStream: typeof DecompressionStream !== 'undefined' ? DecompressionStream : undefined,
    TextDecoder: typeof TextDecoder !== 'undefined' ? TextDecoder : undefined,
    TextEncoder: typeof TextEncoder !== 'undefined' ? TextEncoder : undefined,
    atob: globalThis.atob,
    btoa: globalThis.btoa,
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
    __requireFactory: Boolean(options.requireFactory || options.extractionMode === 'exported_factory'),
  };

  const keys = Object.keys(moduleContext);
  const values = Object.values(moduleContext);

  const safeRequestedFactory =
    options.factoryName && /^[a-zA-Z_$][a-zA-Z0-9_$]*$/.test(options.factoryName)
      ? options.factoryName
      : '';

  const runnerCode = `
    "use strict";
    const __exported = {};
    ${scriptModuleCode}
    if (typeof createJohnCharacter === 'function') __exported.createJohnCharacter = createJohnCharacter;
    if (typeof createHouseEnvironment === 'function') __exported.createHouseEnvironment = createHouseEnvironment;
    if (typeof createAsset === 'function') __exported.createAsset = createAsset;
    ${safeRequestedFactory ? `if (typeof ${safeRequestedFactory} === 'function') __exported[${JSON.stringify(safeRequestedFactory)}] = ${safeRequestedFactory};` : ''}
    if (__requireFactory) {
      if (!__requestedFactory || typeof __exported[__requestedFactory] !== 'function') {
        throw new Error('Missing expected exported factory "' + (__requestedFactory || 'unknown') + '" in imported Three.js module.');
      }
      return __exported[__requestedFactory](THREE, __assetOptions);
    }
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
  }

  const countCurrentMeshes = (): number => {
    const candidateRoot =
      factoryOutput && (factoryOutput as any).isObject3D
        ? factoryOutput
        : factoryOutput?.root?.isObject3D
          ? factoryOutput.root
          : getPrimaryVirtualScene();
    if (!candidateRoot) return 0;
    let count = 0;
    candidateRoot.traverse((obj: any) => {
      if (obj.isMesh || obj.isSkinnedMesh || obj.isInstancedMesh) count += 1;
    });
    return count;
  };

  const finalizeInstance = (): ExecutedAssetInstance => {
    // Prevent initial RAF registrations from duplicating endlessly during runtime ticks
    rafRegistrationActive = false;

    if (capturedScriptError) {
      throw new Error(`Imported Three.js script runtime error: ${capturedScriptError.split('\n')[0]}`);
    }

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

    // Collect clips attached via root.animations or descendant .animations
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
  };

  return {
    getPendingOps: () => pendingAsyncOps,
    getCapturedError: () => capturedScriptError,
    getMeshCount: countCurrentMeshes,
    finalizeInstance,
  };
}

/**
 * Synchronous execution path for standard Three.js scripts
 */
export function executeImportedAssetModule(
  THREE: typeof RealTHREE,
  scriptModuleCode: string,
  options: {
    factoryName?: string;
    extractionMode?: 'exported_factory' | 'html_script_adapter';
    requireFactory?: boolean;
    hostRenderer?: RealTHREE.WebGLRenderer;
    assetOptions?: Record<string, any>;
  } = {}
): ExecutedAssetInstance {
  const harness = prepareImportedAssetExecution(THREE, scriptModuleCode, options);
  return harness.finalizeInstance();
}

/**
 * Async execution path supporting async HTML scripts (e.g. gzip-packed character data & async blob Image decoding)
 */
export async function executeImportedAssetModuleAsync(
  THREE: typeof RealTHREE,
  scriptModuleCode: string,
  options: {
    factoryName?: string;
    extractionMode?: 'exported_factory' | 'html_script_adapter';
    requireFactory?: boolean;
    hostRenderer?: RealTHREE.WebGLRenderer;
    assetOptions?: Record<string, any>;
    timeoutMs?: number;
  } = {}
): Promise<ExecutedAssetInstance> {
  const harness = prepareImportedAssetExecution(THREE, scriptModuleCode, options);
  const timeoutMs = options.timeoutMs ?? 15000;
  const startedAt = Date.now();

  // Yield microtasks first so immediately-settled scripts finish in 0ms
  await Promise.resolve();
  await Promise.resolve();

  let stableCountTicks = 0;
  let lastMeshes = harness.getMeshCount();

  while (Date.now() - startedAt < timeoutMs) {
    if (harness.getCapturedError()) {
      break;
    }

    const pending = harness.getPendingOps();
    const meshes = harness.getMeshCount();

    if (pending === 0 && meshes > 0) {
      if (meshes === lastMeshes) {
        stableCountTicks += 1;
        // Require a couple of quiet ticks when script ran async work, or immediate return on sync
        if (stableCountTicks >= 2) {
          break;
        }
      } else {
        lastMeshes = meshes;
        stableCountTicks = 0;
      }
    } else {
      lastMeshes = meshes;
      stableCountTicks = 0;
    }

    await new Promise((r) => setTimeout(r, 15));
  }

  return harness.finalizeInstance();
}

/**
 * Hides viewer-only preview turntable discs/grids when placing an imported character into an environment
 */
function stripStandaloneCharacterBackdrop(characterRoot: RealTHREE.Group) {
  let hasSkinnedOrNamedChar = false;
  characterRoot.traverse((obj: any) => {
    if (obj.isSkinnedMesh || /convertedcharacter|rig/i.test(String(obj.name || ''))) {
      hasSkinnedOrNamedChar = true;
    }
  });
  if (!hasSkinnedOrNamedChar) return;

  for (const child of [...characterRoot.children]) {
    if ((child as any).isGridHelper) {
      characterRoot.remove(child);
      (child as any).geometry?.dispose?.();
    } else if (
      (child as any).isMesh &&
      (child as any).geometry?.type === 'CircleGeometry' &&
      Math.abs(child.position.y) < 0.05
    ) {
      characterRoot.remove(child);
      (child as any).geometry?.dispose?.();
    }
  }
}

function positionCharacterInEnvironment(
  THREE: typeof RealTHREE,
  characterInstance: ExecutedAssetInstance,
  environmentInstance: ExecutedAssetInstance | undefined,
  environmentRoot: RealTHREE.Group | undefined,
  placement: CharacterPlacement = {},
  animationClip?: string
) {
  const characterRoot = characterInstance.root;
  const scale = typeof placement.scale === 'number' && placement.scale > 0 ? placement.scale : 1;
  characterRoot.scale.setScalar(scale);

  if (Array.isArray(placement.rotation) && placement.rotation.length >= 3) {
    characterRoot.rotation.set(
      Number(placement.rotation[0]) || 0,
      Number(placement.rotation[1]) || 0,
      Number(placement.rotation[2]) || 0
    );
  } else if (typeof placement.rotationY === 'number') {
    characterRoot.rotation.y = placement.rotationY;
  }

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

  const targetPos = Array.isArray(placement.position) && placement.position.length >= 3 ? placement.position : defaultSpawn;
  characterRoot.position.x = Number(targetPos[0]) || 0;
  characterRoot.position.z = Number(targetPos[2]) || 0;

  if (placement.alignToFloor !== false && Number.isFinite(charBox.min.y)) {
    const floorY = Array.isArray(placement.position) && placement.position.length >= 3 ? Number(placement.position[1]) || 0 : targetFloorY;
    characterRoot.position.y = floorY - charBox.min.y;
  } else {
    characterRoot.position.y = Number(targetPos[1]) || 0;
  }
  characterRoot.updateMatrixWorld(true);

  if (animationClip && characterInstance.mixers.length > 0 && characterInstance.clips.length > 0) {
    const matched =
      THREE.AnimationClip.findByName(characterInstance.clips, animationClip) ||
      characterInstance.clips.find((c) => c.name.toLowerCase().includes(animationClip.toLowerCase()));
    if (matched) {
      const m = characterInstance.mixers[0];
      m.stopAllAction();
      m.clipAction(matched).play();
    }
  }
}

function applyEnvironmentPlacementTransform(
  THREE: typeof RealTHREE,
  environmentInstance: ExecutedAssetInstance,
  environmentRoot: RealTHREE.Group,
  placement?: AssetTransformPlacement
) {
  if (!placement) return;
  if (typeof placement.scale === 'number' && placement.scale > 0) {
    environmentRoot.scale.multiplyScalar(placement.scale);
  }
  if (Array.isArray(placement.rotation) && placement.rotation.length >= 3) {
    environmentRoot.rotation.set(
      Number(placement.rotation[0]) || 0,
      Number(placement.rotation[1]) || 0,
      Number(placement.rotation[2]) || 0
    );
  } else if (typeof placement.rotationY === 'number') {
    environmentRoot.rotation.y += placement.rotationY;
  }
  if (Array.isArray(placement.position) && placement.position.length >= 3) {
    environmentRoot.position.set(
      Number(placement.position[0]) || 0,
      Number(placement.position[1]) || 0,
      Number(placement.position[2]) || 0
    );
    environmentInstance.placementHints.suggestedFloorY = Number(
      (environmentInstance.placementHints.suggestedFloorY + (Number(placement.position[1]) || 0)).toFixed(3)
    );
    const sp = environmentInstance.placementHints.suggestedSpawnPosition;
    environmentInstance.placementHints.suggestedSpawnPosition = [
      Number((sp[0] + (Number(placement.position[0]) || 0)).toFixed(3)),
      Number((sp[1] + (Number(placement.position[1]) || 0)).toFixed(3)),
      Number((sp[2] + (Number(placement.position[2]) || 0)).toFixed(3)),
    ];
  }
  environmentRoot.updateMatrixWorld(true);
  const envBox = new THREE.Box3().setFromObject(environmentRoot);
  if (Number.isFinite(envBox.min.y)) {
    environmentInstance.placementHints.boundsMinY = Number(envBox.min.y.toFixed(3));
  }
}

export interface ComposeSceneAssetsParams {
  characterModule?: {
    id?: string;
    scriptModuleCode: string;
    factoryName?: string;
    extractionMode?: 'exported_factory' | 'html_script_adapter';
    requireFactory?: boolean;
  };
  environmentModule?: {
    id?: string;
    scriptModuleCode: string;
    factoryName?: string;
    extractionMode?: 'exported_factory' | 'html_script_adapter';
    requireFactory?: boolean;
  };
  supportingCharacterModules?: SupportingCharacterModuleInput[];
  vehicleModules?: VehicleModuleInput[];
  characterPlacement?: CharacterPlacement;
  environmentPlacement?: AssetTransformPlacement;
  animationClip?: string;
  hostRenderer?: RealTHREE.WebGLRenderer;
}

/**
 * Builds the composed result synchronously (used by synchronous unit paths).
 */
export function composeSceneAssets(
  THREE: typeof RealTHREE,
  params: ComposeSceneAssetsParams
): ComposedSceneResult {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'composed_assets_root';

  let environmentInstance: ExecutedAssetInstance | undefined;
  let characterInstance: ExecutedAssetInstance | undefined;
  let environmentRoot: RealTHREE.Group | undefined;
  let characterRoot: RealTHREE.Group | undefined;
  const supportingCharacterRoots: RealTHREE.Group[] = [];
  const vehicleRoots: RealTHREE.Group[] = [];
  const extraInstances: ExecutedAssetInstance[] = [];

  const mixers: RealTHREE.AnimationMixer[] = [];
  const clips: RealTHREE.AnimationClip[] = [];
  const lights: RealTHREE.Light[] = [];
  let environmentMeta: { background?: any; fog?: RealTHREE.Fog | RealTHREE.FogExp2 | null } = {};

  if (params.environmentModule) {
    environmentInstance = executeImportedAssetModule(THREE, params.environmentModule.scriptModuleCode, {
      factoryName: params.environmentModule.factoryName,
      extractionMode: params.environmentModule.extractionMode,
      requireFactory: params.environmentModule.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    environmentRoot = environmentInstance.root;
    environmentRoot.name = 'imported_environment_root';
    environmentRoot.userData = {
      ...environmentRoot.userData,
      importedAssetId: params.environmentModule.id,
      assetRole: 'environment',
    };
    applyEnvironmentPlacementTransform(THREE, environmentInstance, environmentRoot, params.environmentPlacement);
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
      extractionMode: params.characterModule.extractionMode,
      requireFactory: params.characterModule.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    characterRoot = characterInstance.root;
    characterRoot.name = 'imported_character_root';
    characterRoot.userData = {
      ...characterRoot.userData,
      importedAssetId: params.characterModule.id,
      assetRole: 'character',
    };
    if (environmentInstance) stripStandaloneCharacterBackdrop(characterRoot);
    positionCharacterInEnvironment(
      THREE,
      characterInstance,
      environmentInstance,
      environmentRoot,
      params.characterPlacement,
      params.animationClip
    );
    rootGroup.add(characterRoot);
    mixers.push(...characterInstance.mixers);
    clips.push(...characterInstance.clips);
    lights.push(...characterInstance.lights);
  }

  for (let i = 0; i < (params.supportingCharacterModules || []).length; i++) {
    const sup = params.supportingCharacterModules![i];
    const inst = executeImportedAssetModule(THREE, sup.scriptModuleCode, {
      factoryName: sup.factoryName,
      extractionMode: sup.extractionMode,
      requireFactory: sup.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    if (environmentInstance) stripStandaloneCharacterBackdrop(inst.root);
    applyOutfitVariantToCharacterRoot(THREE, inst.root, sup.outfitVariant ?? i, {
      shirtColor: sup.shirtColor,
      pantsColor: sup.pantsColor,
      hairColor: sup.hairColor,
    });
    const angle = ((i + 1) * Math.PI) / 3;
    const defaultPos: [number, number, number] = [
      Number((Math.cos(angle) * (2.1 + i * 0.75)).toFixed(2)),
      environmentInstance?.placementHints.suggestedFloorY ?? 0,
      Number((Math.sin(angle) * (2.1 + i * 0.75) + 4.5).toFixed(2)),
    ];
    positionCharacterInEnvironment(
      THREE,
      inst,
      environmentInstance,
      environmentRoot,
      {
        alignToFloor: true,
        scale: sup.isNpc ? 0.94 + (i % 3) * 0.05 : 1,
        rotationY: (i + 1) * 0.85,
        position: sup.placement?.position || defaultPos,
        ...sup.placement,
      },
      sup.animationClip
    );
    inst.root.name = sup.isNpc ? `npc_clone_${i + 1}` : `supporting_character_${i + 1}`;
    inst.root.userData = {
      ...inst.root.userData,
      importedAssetId: sup.id,
      assetRole: 'character',
    };
    rootGroup.add(inst.root);
    supportingCharacterRoots.push(inst.root);
    extraInstances.push(inst);
    mixers.push(...inst.mixers);
    clips.push(...inst.clips);
    lights.push(...inst.lights);
  }

  for (let i = 0; i < (params.vehicleModules || []).length; i++) {
    const veh = params.vehicleModules![i];
    const inst = executeImportedAssetModule(THREE, veh.scriptModuleCode, {
      factoryName: veh.factoryName,
      extractionMode: veh.extractionMode,
      requireFactory: veh.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    if (veh.position) inst.root.position.set(...veh.position);
    if (typeof veh.rotationY === 'number') inst.root.rotation.y = veh.rotationY;
    if (typeof veh.scale === 'number') inst.root.scale.setScalar(veh.scale);
    inst.root.userData = {
      ...inst.root.userData,
      importedAssetId: veh.id,
      assetRole: 'vehicle',
    };
    rootGroup.add(inst.root);
    vehicleRoots.push(inst.root);
    extraInstances.push(inst);
    mixers.push(...inst.mixers);
    clips.push(...inst.clips);
    lights.push(...inst.lights);
  }

  const update = (delta: number, elapsed: number) => {
    environmentInstance?.update(delta, elapsed);
    characterInstance?.update(delta, elapsed);
    for (const ex of extraInstances) ex.update(delta, elapsed);
  };

  const seek = (time: number) => {
    environmentInstance?.seek(time);
    characterInstance?.seek(time);
    for (const ex of extraInstances) ex.seek(time);
  };

  const dispose = () => {
    environmentInstance?.dispose();
    characterInstance?.dispose();
    for (const ex of extraInstances) ex.dispose();
    rootGroup.clear();
  };

  return {
    rootGroup,
    characterRoot,
    environmentRoot,
    supportingCharacterRoots,
    vehicleRoots,
    characterInstance,
    environmentInstance,
    extraInstances,
    mixers,
    clips,
    environmentMeta,
    lights,
    update,
    seek,
    dispose,
  };
}

/**
 * Async scene composer supporting gzip/async HTML assets (such as John.html) + multi-characters + NPCs + vehicles
 */
export async function composeSceneAssetsAsync(
  THREE: typeof RealTHREE,
  params: ComposeSceneAssetsParams
): Promise<ComposedSceneResult> {
  const rootGroup = new THREE.Group();
  rootGroup.name = 'composed_assets_root';

  let environmentInstance: ExecutedAssetInstance | undefined;
  let characterInstance: ExecutedAssetInstance | undefined;
  let environmentRoot: RealTHREE.Group | undefined;
  let characterRoot: RealTHREE.Group | undefined;
  const supportingCharacterRoots: RealTHREE.Group[] = [];
  const vehicleRoots: RealTHREE.Group[] = [];
  const extraInstances: ExecutedAssetInstance[] = [];

  const mixers: RealTHREE.AnimationMixer[] = [];
  const clips: RealTHREE.AnimationClip[] = [];
  const lights: RealTHREE.Light[] = [];
  let environmentMeta: { background?: any; fog?: RealTHREE.Fog | RealTHREE.FogExp2 | null } = {};

  if (params.environmentModule) {
    environmentInstance = await executeImportedAssetModuleAsync(THREE, params.environmentModule.scriptModuleCode, {
      factoryName: params.environmentModule.factoryName,
      extractionMode: params.environmentModule.extractionMode,
      requireFactory: params.environmentModule.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    environmentRoot = environmentInstance.root;
    environmentRoot.name = 'imported_environment_root';
    environmentRoot.userData = {
      ...environmentRoot.userData,
      importedAssetId: params.environmentModule.id,
      assetRole: 'environment',
    };
    applyEnvironmentPlacementTransform(THREE, environmentInstance, environmentRoot, params.environmentPlacement);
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
    characterInstance = await executeImportedAssetModuleAsync(THREE, params.characterModule.scriptModuleCode, {
      factoryName: params.characterModule.factoryName,
      extractionMode: params.characterModule.extractionMode,
      requireFactory: params.characterModule.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    characterRoot = characterInstance.root;
    characterRoot.name = 'imported_character_root';
    characterRoot.userData = {
      ...characterRoot.userData,
      importedAssetId: params.characterModule.id,
      assetRole: 'character',
    };
    if (environmentInstance) stripStandaloneCharacterBackdrop(characterRoot);
    positionCharacterInEnvironment(
      THREE,
      characterInstance,
      environmentInstance,
      environmentRoot,
      params.characterPlacement,
      params.animationClip
    );
    rootGroup.add(characterRoot);
    mixers.push(...characterInstance.mixers);
    clips.push(...characterInstance.clips);
    lights.push(...characterInstance.lights);
  }

  for (let i = 0; i < (params.supportingCharacterModules || []).length; i++) {
    const sup = params.supportingCharacterModules![i];
    const inst = await executeImportedAssetModuleAsync(THREE, sup.scriptModuleCode, {
      factoryName: sup.factoryName,
      extractionMode: sup.extractionMode,
      requireFactory: sup.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    if (environmentInstance) stripStandaloneCharacterBackdrop(inst.root);
    applyOutfitVariantToCharacterRoot(THREE, inst.root, sup.outfitVariant ?? i, {
      shirtColor: sup.shirtColor,
      pantsColor: sup.pantsColor,
      hairColor: sup.hairColor,
    });
    const angle = ((i + 1) * Math.PI) / 3;
    const defaultPos: [number, number, number] = [
      Number((Math.cos(angle) * (2.1 + i * 0.75)).toFixed(2)),
      environmentInstance?.placementHints.suggestedFloorY ?? 0,
      Number((Math.sin(angle) * (2.1 + i * 0.75) + 4.5).toFixed(2)),
    ];
    positionCharacterInEnvironment(
      THREE,
      inst,
      environmentInstance,
      environmentRoot,
      {
        alignToFloor: true,
        scale: sup.isNpc ? 0.94 + (i % 3) * 0.05 : 1,
        rotationY: (i + 1) * 0.85,
        position: sup.placement?.position || defaultPos,
        ...sup.placement,
      },
      sup.animationClip
    );
    inst.root.name = sup.isNpc ? `npc_clone_${i + 1}` : `supporting_character_${i + 1}`;
    inst.root.userData = {
      ...inst.root.userData,
      importedAssetId: sup.id,
      assetRole: 'character',
    };
    rootGroup.add(inst.root);
    supportingCharacterRoots.push(inst.root);
    extraInstances.push(inst);
    mixers.push(...inst.mixers);
    clips.push(...inst.clips);
    lights.push(...inst.lights);
  }

  for (let i = 0; i < (params.vehicleModules || []).length; i++) {
    const veh = params.vehicleModules![i];
    const inst = await executeImportedAssetModuleAsync(THREE, veh.scriptModuleCode, {
      factoryName: veh.factoryName,
      extractionMode: veh.extractionMode,
      requireFactory: veh.requireFactory,
      hostRenderer: params.hostRenderer,
    });
    if (veh.position) inst.root.position.set(...veh.position);
    if (typeof veh.rotationY === 'number') inst.root.rotation.y = veh.rotationY;
    if (typeof veh.scale === 'number') inst.root.scale.setScalar(veh.scale);
    inst.root.userData = {
      ...inst.root.userData,
      importedAssetId: veh.id,
      assetRole: 'vehicle',
    };
    rootGroup.add(inst.root);
    vehicleRoots.push(inst.root);
    extraInstances.push(inst);
    mixers.push(...inst.mixers);
    clips.push(...inst.clips);
    lights.push(...inst.lights);
  }

  const update = (delta: number, elapsed: number) => {
    environmentInstance?.update(delta, elapsed);
    characterInstance?.update(delta, elapsed);
    for (const ex of extraInstances) ex.update(delta, elapsed);
  };

  const seek = (time: number) => {
    environmentInstance?.seek(time);
    characterInstance?.seek(time);
    for (const ex of extraInstances) ex.seek(time);
  };

  const dispose = () => {
    environmentInstance?.dispose();
    characterInstance?.dispose();
    for (const ex of extraInstances) ex.dispose();
    rootGroup.clear();
  };

  return {
    rootGroup,
    characterRoot,
    environmentRoot,
    supportingCharacterRoots,
    vehicleRoots,
    characterInstance,
    environmentInstance,
    extraInstances,
    mixers,
    clips,
    environmentMeta,
    lights,
    update,
    seek,
    dispose,
  };
}
