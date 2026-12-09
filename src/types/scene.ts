/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export interface CameraShot {
  time: number;
  name: string;
  position: [number, number, number];
  target: [number, number, number];
  fov?: number;
  duration?: number;
}

export interface LightSpec {
  id: string;
  type: 'directional' | 'point' | 'spot' | 'ambient' | 'hemisphere';
  color: string;
  groundColor?: string;
  intensity: number;
  position?: [number, number, number];
  target?: [number, number, number];
  castShadow?: boolean;
}

export interface ObjectSpec {
  id: string;
  name: string;
  type: 'model' | 'character' | 'mesh' | 'group' | 'particles';
  geometry?: {
    shape: 'box' | 'sphere' | 'cylinder' | 'capsule' | 'plane' | 'torus' | 'bed' | 'humanoid' | 'phone' | 'nightstand' | 'lamp' | 'car' | 'building' | 'terrain' | 'ring';
    args?: number[];
  };
  material?: {
    color: string;
    roughness?: number;
    metalness?: number;
    emissive?: string;
    emissiveIntensity?: number;
    wireframe?: boolean;
    opacity?: number;
    transparent?: boolean;
  };
  position: [number, number, number];
  rotation: [number, number, number];
  scale: [number, number, number];
  castShadow?: boolean;
  receiveShadow?: boolean;
  children?: ObjectSpec[];
}

export interface AnimationKeyframe {
  time: number;
  value: any;
  easing?: 'linear' | 'easeInOutQuad' | 'easeIn' | 'easeOut' | 'bounce';
}

export interface AnimationSpec {
  targetId: string;
  property: 'position' | 'rotation' | 'scale' | 'opacity' | 'lightIntensity' | 'emissiveIntensity' | 'vibrate' | 'action';
  keyframes: AnimationKeyframe[];
}

export interface AudioSpec {
  type: 'ringtone' | 'alarm' | 'ambient' | 'pulse' | 'sub_bass';
  triggerTime: number;
  duration: number;
  description?: string;
}

export type ImportedAssetRole = 'character' | 'environment' | 'vehicle' | 'prop' | string;

export interface ImportedAssetAnimation {
  name: string;
  duration: number;
  source: 'clip' | 'procedural';
}

export interface ImportedAsset {
  id: string;
  name: string;
  role: ImportedAssetRole;
  sourceFilename: string;
  sourceHtmlHash: string;
  sourceSizeBytes: number;
  extractionMode: 'exported_factory' | 'html_script_adapter';
  factoryName: string;
  scriptModuleCode: string;
  animations: ImportedAssetAnimation[];
  placementHints?: {
    boundsSize: [number, number, number];
    boundsMinY: number;
    suggestedFloorY?: number;
    suggestedSpawnPosition?: [number, number, number];
  };
  stats: {
    meshCount: number;
    lightCount: number;
    textureCount: number;
    clipCount: number;
    hasProceduralUpdate: boolean;
  };
  warnings?: string[];
  createdAt: string;
  updatedAt: string;
}

export interface CharacterPlacement {
  position?: [number, number, number];
  rotation?: [number, number, number];
  rotationY?: number;
  scale?: number;
  roomName?: string;
  alignToFloor?: boolean;
}

export interface AssetTransformPlacement {
  position?: [number, number, number];
  rotation?: [number, number, number];
  rotationY?: number;
  scale?: number;
  roomName?: string;
  alignToFloor?: boolean;
}

export interface AssetPlacementConfig extends AssetTransformPlacement {
  environment?: AssetTransformPlacement;
  character?: AssetTransformPlacement;
  characters?: Record<string, AssetTransformPlacement> | AssetTransformPlacement[];
}

export interface SupportingCharacterSpec {
  assetId: string;
  label?: string;
  placement?: CharacterPlacement;
  animationClip?: string;
  isNpc?: boolean;
  outfitVariant?: number;
  shirtColor?: string;
  pantsColor?: string;
  hairColor?: string;
}

export type CameraSpec = {
  type: 'perspective';
  fov: number;
  position: [number, number, number];
  target: [number, number, number];
  shots?: CameraShot[];
};

export type LightingPresetId =
  | 'original'
  | 'natural'
  | 'daylight'
  | 'overcast'
  | 'sunset'
  | 'night'
  | 'dark_cinematic';

export interface LightingOverrideSpec {
  mode: 'original' | 'preset' | 'custom';
  preset: LightingPresetId;
  exposure: number;
  ambientIntensity: number;
  hemisphereIntensity: number;
  directionalIntensity: number;
  pointIntensity: number;
  environmentIntensity: number;
  importedLightsScale: number;
}

export interface SceneSpec {
  id: string;
  title: string;
  description: string;
  duration: number; // in seconds
  fps: number;
  environment: 'studio' | 'night' | 'sunset' | 'cyberpunk' | 'dawn' | 'space';
  lighting?: LightingOverrideSpec;
  characterAsset?: string;
  environmentAsset?: string;
  environmentAssetId?: string;
  characterAssetIds?: string[];
  characterPlacement?: CharacterPlacement;
  environmentPlacement?: AssetTransformPlacement;
  assetPlacement?: AssetPlacementConfig;
  supportingCharacters?: SupportingCharacterSpec[];
  autoNpcs?: number;
  autoVehicles?: boolean;
  vehicleAssets?: string[];
  animationClip?: string;
  background: {
    color: string;
    fog?: {
      color: string;
      near: number;
      far: number;
    };
  };
  camera: CameraSpec;
  lights: LightSpec[];
  objects: ObjectSpec[];
  animations: AnimationSpec[];
  audio?: AudioSpec;
  customJsCode?: string;
  createdAt: string;
  updatedAt: string;
}

export interface SceneControlState {
  sceneId: string;
  isPlaying: boolean;
  currentTime: number;
  speed: number;
  activeCameraName: string | null;
  activeCameraIndex: number;
  revision: number;
  lastAction?: string;
  updatedAt: string;
}

export interface RenderJob {
  id: string;
  sceneId: string;
  status: 'queued' | 'rendering' | 'completed' | 'failed' | 'requires_client_capture';
  progress: number;
  format: 'webm' | 'mp4';
  actualFormat?: 'webm' | 'mp4';
  encoder?: 'ffmpeg' | 'browser_mediarecorder' | 'none';
  fallbackReason?: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  resolution: { width: number; height: number };
  fps: number;
  duration: number;
  videoUrl?: string;
  downloadUrl?: string;
  fileSizeBytes?: number;
  error?: string;
  createdAt: string;
  completedAt?: string;
}

export interface MCPAppPreviewResource {
  uri: string;
  mimeType: 'text/html;profile=mcp-app';
  name: string;
  description: string;
  text: string;
  metadata: {
    sceneId: string;
    title: string;
    duration: number;
    interactiveUrl: string;
    videoExportUrl?: string;
    dimensions: {
      defaultWidth: number;
      defaultHeight: number;
      aspectRatio: string;
    };
  };
}
