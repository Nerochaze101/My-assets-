/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

export type AspectRatio = '16:9' | '9:16' | '1:1';
export type SceneCodeFormat = 'html' | 'js';
export type DownloadFormat = 'html' | 'source' | 'zip' | 'video';

export interface SceneAssetInput {
  name?: string;
  filename?: string;
  mimeType?: string;
  dataBase64?: string;
  dataUrl?: string;
  content?: string;
  url?: string;
}

export interface StoredAssetMeta {
  id: string;
  filename: string;
  mimeType: string;
  sizeBytes: number;
  blobHash?: string;
  externalUrl?: string;
  sha256: string;
  url: string;
}

export interface SceneMetadata {
  duration?: number;
  fps?: number;
  notes?: string;
  cameraPreset?: string;
  hasAudio?: boolean;
  tags?: string[];
  [key: string]: unknown;
}

export interface SavedVideoRecord {
  id: string;
  format: 'webm' | 'mp4';
  mimeType: string;
  filename: string;
  sizeBytes: number;
  createdAt: string;
  url: string;
}

export interface PreviewSession {
  previewId: string;
  revision: number;
  title: string;
  code: string;
  codeFormat: SceneCodeFormat;
  assets: StoredAssetMeta[];
  aspectRatio: AspectRatio;
  metadata: SceneMetadata;
  sourceSavedSceneId?: string;
  sourceSavedSceneNumber?: number;
  videoAsset?: SavedVideoRecord;
  createdAt: string;
  updatedAt: string;
  lastError?: string | null;
}

export interface SavedSceneSnapshot {
  id: string;
  sceneNumber: number;
  title: string;
  code: string;
  codeFormat: SceneCodeFormat;
  assets: StoredAssetMeta[];
  aspectRatio: AspectRatio;
  metadata: SceneMetadata;
  thumbnailDataUrl?: string | null;
  sourcePreviewId?: string;
  sourceRevision?: number;
  videoAsset?: SavedVideoRecord;
  savedAt: string;
}

export interface PreviewControlState {
  previewId: string;
  isPlaying: boolean;
  currentTime: number;
  speed: number;
  muted: boolean;
  aspectRatio: AspectRatio;
  revision: number;
  updatedAt: string;
}
