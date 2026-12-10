/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import path from 'path';
import crypto from 'crypto';
import { EventEmitter } from 'events';
import { execFile } from 'child_process';
import { promisify } from 'util';
import type {
  AspectRatio,
  PreviewControlState,
  PreviewSession,
  SavedSceneSnapshot,
  SavedVideoRecord,
  SceneAssetInput,
  SceneCodeFormat,
  SceneMetadata,
  StoredAssetMeta,
} from '../types/preview.ts';

const execFileAsync = promisify(execFile);

const DATA_DIR = path.resolve(process.cwd(), '.nch-data');
const BLOBS_DIR = path.resolve(DATA_DIR, 'blobs');
const VIDEOS_DIR = path.resolve(DATA_DIR, 'videos');
const PREVIEWS_FILE = path.resolve(DATA_DIR, 'preview-sessions.json');
const SAVED_SCENES_FILE = path.resolve(DATA_DIR, 'saved-scenes.json');

const MAX_CODE_BYTES = Number.POSITIVE_INFINITY; // No application-level code-size ceiling
const MAX_ASSET_BYTES = Number.POSITIVE_INFINITY; // No application-level per-asset ceiling
const MAX_TOTAL_ASSETS_BYTES = Number.POSITIVE_INFINITY; // No application-level aggregate asset ceiling
const MAX_PREVIEW_SESSIONS = 80;

const ALLOWED_EXTENSIONS = new Set([
  '.glb',
  '.gltf',
  '.bin',
  '.png',
  '.jpg',
  '.jpeg',
  '.webp',
  '.gif',
  '.svg',
  '.hdr',
  '.exr',
  '.mp3',
  '.wav',
  '.ogg',
  '.m4a',
  '.aac',
  '.js',
  '.mjs',
  '.json',
  '.mtl',
  '.obj',
  '.fbx',
  '.ktx2',
  '.wasm',
]);

const EXT_TO_MIME: Record<string, string> = {
  '.glb': 'model/gltf-binary',
  '.gltf': 'model/gltf+json',
  '.bin': 'application/octet-stream',
  '.png': 'image/png',
  '.jpg': 'image/jpeg',
  '.jpeg': 'image/jpeg',
  '.webp': 'image/webp',
  '.gif': 'image/gif',
  '.svg': 'image/svg+xml',
  '.hdr': 'application/octet-stream',
  '.exr': 'application/octet-stream',
  '.mp3': 'audio/mpeg',
  '.wav': 'audio/wav',
  '.ogg': 'audio/ogg',
  '.m4a': 'audio/mp4',
  '.aac': 'audio/aac',
  '.js': 'application/javascript',
  '.mjs': 'application/javascript',
  '.json': 'application/json',
  '.mtl': 'text/plain',
  '.obj': 'text/plain',
  '.fbx': 'application/octet-stream',
  '.ktx2': 'image/ktx2',
  '.wasm': 'application/wasm',
};

function ensureDirectories() {
  for (const dir of [DATA_DIR, BLOBS_DIR, VIDEOS_DIR]) {
    if (!fs.existsSync(dir)) {
      fs.mkdirSync(dir, { recursive: true });
    }
  }
}

function atomicWriteJson(targetFile: string, payload: unknown) {
  ensureDirectories();
  const resolvedTarget = path.resolve(targetFile);
  if (!resolvedTarget.startsWith(DATA_DIR + path.sep)) {
    throw new Error('Refused write outside storage directory.');
  }
  const tmpFile = `${resolvedTarget}.tmp-${process.pid}-${Date.now()}`;
  fs.writeFileSync(tmpFile, JSON.stringify(payload, null, 2), 'utf-8');
  fs.renameSync(tmpFile, resolvedTarget);
}

export function sanitizeSlug(raw: string, fallback = 'scene'): string {
  const s = String(raw || '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-|-$/g, '')
    .slice(0, 48);
  return s || fallback;
}

export function buildDownloadSlug(title: string, sceneNumber?: number): string {
  const cleanTitle = String(title || 'scene')
    .replace(/[^a-zA-Z0-9_-]+/g, '_')
    .replace(/^_+|_+$/g, '')
    .slice(0, 64) || 'scene';
  return sceneNumber !== undefined ? `Scene_${sceneNumber}_${cleanTitle}` : cleanTitle;
}

export function sanitizeAssetFilename(rawName: string): string {
  const raw = String(rawName || '').trim().replace(/\\/g, '/');
  if (!raw || raw.includes('\0')) {
    throw new Error('Asset filename is required.');
  }
  if (/^\/mnt\/data\//i.test(raw) || /^[a-z]:\//i.test(raw)) {
    throw new Error(
      `Local filesystem path "${raw}" cannot be read directly from the server. Read the file bytes in Python/client and pass base64 via "dataBase64".`
    );
  }
  const segments = raw
    .split('/')
    .map((seg) => seg.trim())
    .filter((seg) => seg && seg !== '.');
  if (segments.length === 0 || segments.some((seg) => seg === '..')) {
    throw new Error(`Invalid asset filename "${rawName}".`);
  }
  const cleaned = segments
    .map((seg) => seg.replace(/[^a-zA-Z0-9._-]/g, '_'))
    .join('/');
  const ext = path.extname(cleaned).toLowerCase();
  if (!ext || !ALLOWED_EXTENSIONS.has(ext)) {
    throw new Error(
      `Unsupported asset format "${ext || cleaned}". Allowed formats: ${Array.from(ALLOWED_EXTENSIONS).join(', ')}.`
    );
  }
  return cleaned.slice(0, 140);
}

export function detectCodeFormat(code: string, explicitFormat?: string): SceneCodeFormat {
  if (explicitFormat === 'html' || explicitFormat === 'js') {
    return explicitFormat;
  }
  const trimmed = code.trim();
  if (
    /^<!doctype\s+html/i.test(trimmed) ||
    /<html[\s>]/i.test(trimmed) ||
    (/<script[\s>]/i.test(trimmed) && (/<body[\s>]/i.test(trimmed) || /<head[\s>]/i.test(trimmed) || /<canvas[\s>]/i.test(trimmed) || /<\/script>/i.test(trimmed)))
  ) {
    return 'html';
  }
  return 'js';
}

export function normalizeAspectRatio(raw?: unknown): AspectRatio {
  if (raw === undefined || raw === null || raw === '') return '16:9';
  if (raw === '16:9' || raw === '9:16' || raw === '1:1') return raw;
  throw new Error(`Invalid aspectRatio "${String(raw)}". Must be "16:9", "9:16", or "1:1".`);
}

function normalizeMetadata(raw: unknown): SceneMetadata {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { duration: 10, fps: 30 };
  }
  const src = raw as Record<string, unknown>;
  const durationNum = Number(src.duration);
  const fpsNum = Number(src.fps);
  return {
    ...src,
    duration: Number.isFinite(durationNum) && durationNum > 0 ? Math.min(300, Math.max(1, durationNum)) : 10,
    fps: Number.isFinite(fpsNum) && fpsNum > 0 ? Math.min(60, Math.max(12, Math.round(fpsNum))) : 30,
    notes: typeof src.notes === 'string' ? src.notes.slice(0, 1000) : undefined,
  };
}

let cachedFfmpegInfo: { available: boolean; h264: boolean; vp8: boolean; vp9: boolean; aac: boolean; opus: boolean } | null = null;

export async function getVideoCapabilities() {
  if (cachedFfmpegInfo) return cachedFfmpegInfo;
  try {
    const { stdout } = await execFileAsync('ffmpeg', ['-encoders'], { timeout: 3000 });
    cachedFfmpegInfo = {
      available: true,
      h264: stdout.includes('libx264'),
      vp8: stdout.includes('libvpx'),
      vp9: stdout.includes('libvpx-vp9'),
      aac: stdout.includes(' aac '),
      opus: stdout.includes('libopus'),
    };
  } catch {
    cachedFfmpegInfo = {
      available: false,
      h264: false,
      vp8: false,
      vp9: false,
      aac: false,
      opus: false,
    };
  }
  return cachedFfmpegInfo;
}

class PreviewStore {
  private previews = new Map<string, PreviewSession>();
  private savedScenes = new Map<string, SavedSceneSnapshot>();
  private controlStates = new Map<string, PreviewControlState>();
  private nextSceneNumber = 1;
  private initialized = false;
  public readonly events = new EventEmitter();

  constructor() {
    this.loadFromDisk();
  }

  public ensureInitialized() {
    if (!this.initialized) {
      this.loadFromDisk();
    }
  }

  private loadFromDisk() {
    ensureDirectories();
    try {
      if (fs.existsSync(PREVIEWS_FILE)) {
        const raw = JSON.parse(fs.readFileSync(PREVIEWS_FILE, 'utf-8'));
        if (Array.isArray(raw)) {
          this.previews.clear();
          for (const item of raw) {
            if (item && typeof item.previewId === 'string') {
              this.previews.set(item.previewId, item);
            }
          }
        }
      }
    } catch (err) {
      console.warn('PreviewStore: Failed reading preview-sessions.json:', err);
    }

    try {
      if (fs.existsSync(SAVED_SCENES_FILE)) {
        const raw = JSON.parse(fs.readFileSync(SAVED_SCENES_FILE, 'utf-8'));
        this.savedScenes.clear();
        const items: SavedSceneSnapshot[] = Array.isArray(raw) ? raw : Array.isArray(raw?.scenes) ? raw.scenes : [];
        let maxNum = 0;
        for (const s of items) {
          if (s && typeof s.id === 'string' && typeof s.sceneNumber === 'number') {
            this.savedScenes.set(s.id, s);
            if (s.sceneNumber > maxNum) maxNum = s.sceneNumber;
          }
        }
        const persistedNext = typeof raw?.nextSceneNumber === 'number' ? raw.nextSceneNumber : maxNum + 1;
        this.nextSceneNumber = Math.max(maxNum + 1, persistedNext, 1);
      }
    } catch (err) {
      console.warn('PreviewStore: Failed reading saved-scenes.json:', err);
    }

    this.initialized = true;
  }

  private persistPreviews() {
    // Keep only newest MAX_PREVIEW_SESSIONS
    const all = Array.from(this.previews.values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
    if (all.length > MAX_PREVIEW_SESSIONS) {
      for (const stale of all.slice(MAX_PREVIEW_SESSIONS)) {
        this.previews.delete(stale.previewId);
      }
    }
    atomicWriteJson(PREVIEWS_FILE, Array.from(this.previews.values()));
  }

  private persistSavedScenes() {
    const ordered = Array.from(this.savedScenes.values()).sort((a, b) => a.sceneNumber - b.sceneNumber);
    atomicWriteJson(SAVED_SCENES_FILE, {
      nextSceneNumber: this.nextSceneNumber,
      scenes: ordered,
    });
  }

  private writeBlob(buffer: Buffer): string {
    ensureDirectories();
    if (buffer.length > MAX_ASSET_BYTES) {
      throw new Error(`Asset exceeds maximum allowed size (${Math.round(MAX_ASSET_BYTES / (1024 * 1024))} MB).`);
    }
    const hash = crypto.createHash('sha256').update(buffer).digest('hex');
    const target = path.resolve(BLOBS_DIR, `${hash}.bin`);
    if (!target.startsWith(BLOBS_DIR + path.sep)) {
      throw new Error('Invalid blob storage path.');
    }
    if (!fs.existsSync(target)) {
      fs.writeFileSync(target, buffer);
    }
    return hash;
  }

  public getBlobBuffer(blobHash: string): Buffer | null {
    if (!/^[a-f0-9]{64}$/.test(blobHash)) return null;
    const target = path.resolve(BLOBS_DIR, `${blobHash}.bin`);
    if (!target.startsWith(BLOBS_DIR + path.sep)) return null;
    if (!fs.existsSync(target)) return null;
    return fs.readFileSync(target);
  }

  public ingestAssets(
    ownerType: 'preview' | 'saved',
    ownerId: string,
    rawAssets?: SceneAssetInput[]
  ): StoredAssetMeta[] {
    if (!Array.isArray(rawAssets) || rawAssets.length === 0) return [];
    let totalBytes = 0;
    const out: StoredAssetMeta[] = [];

    for (const item of rawAssets) {
      if (!item || typeof item !== 'object') {
        throw new Error('Each supporting asset entry must be an object.');
      }
      const rawName = item.filename || item.name || '';
      const filename = sanitizeAssetFilename(rawName);
      const ext = path.extname(filename).toLowerCase();
      const mimeType =
        (typeof item.mimeType === 'string' && item.mimeType.trim()) ||
        EXT_TO_MIME[ext] ||
        'application/octet-stream';

      if (typeof item.url === 'string' && item.url.trim()) {
        const refUrl = item.url.trim();
        if (/^\/mnt\/data\//i.test(refUrl)) {
          throw new Error(
            `Asset URL "${refUrl}" points to a local sandbox path. Encode file bytes via "dataBase64".`
          );
        }
        const isHttp = /^https?:\/\//i.test(refUrl);
        const isLocalAsset = refUrl.startsWith('/api/previews/') || refUrl.startsWith('/api/saved-scenes/');
        if (!isHttp && !isLocalAsset) {
          throw new Error(`Unsupported asset URL scheme for "${filename}". Use HTTPS URLs or dataBase64.`);
        }
        out.push({
          id: `asset-${crypto.randomBytes(6).toString('hex')}`,
          filename,
          mimeType,
          sizeBytes: 0,
          externalUrl: refUrl,
          sha256: crypto.createHash('sha256').update(refUrl).digest('hex'),
          url: refUrl,
        });
        continue;
      }

      let buf: Buffer | null = null;
      if (typeof item.dataBase64 === 'string' && item.dataBase64.trim()) {
        const cleanB64 = item.dataBase64.trim().replace(/^data:[^;]+;base64,/i, '');
        buf = Buffer.from(cleanB64, 'base64');
      } else if (typeof item.dataUrl === 'string' && item.dataUrl.trim()) {
        const m = /^data:([^;]+);base64,(.+)$/i.exec(item.dataUrl.trim());
        if (!m) {
          throw new Error(`Invalid dataUrl format for asset "${filename}". Expected base64 data URI.`);
        }
        buf = Buffer.from(m[2], 'base64');
      } else if (typeof item.content === 'string') {
        buf = Buffer.from(item.content, 'utf-8');
      }

      if (!buf || buf.length === 0) {
        throw new Error(
          `Supporting asset "${filename}" has no content. Provide "dataBase64", "dataUrl", "content", or "url".`
        );
      }

      totalBytes += buf.length;
      if (totalBytes > MAX_TOTAL_ASSETS_BYTES) {
        throw new Error(`Combined supporting assets exceed ${Math.round(MAX_TOTAL_ASSETS_BYTES / (1024 * 1024))} MB limit.`);
      }

      const blobHash = this.writeBlob(buf);
      const routeBase = ownerType === 'preview' ? '/api/previews' : '/api/saved-scenes';
      out.push({
        id: `asset-${crypto.randomBytes(6).toString('hex')}`,
        filename,
        mimeType,
        sizeBytes: buf.length,
        blobHash,
        sha256: blobHash,
        url: `${routeBase}/${encodeURIComponent(ownerId)}/assets/${filename.split('/').map(encodeURIComponent).join('/')}`,
      });
    }

    return out;
  }

  private rebindAssetsOwner(
    assets: StoredAssetMeta[],
    ownerType: 'preview' | 'saved',
    ownerId: string
  ): StoredAssetMeta[] {
    const routeBase = ownerType === 'preview' ? '/api/previews' : '/api/saved-scenes';
    return assets.map((a) => ({
      ...a,
      url: a.externalUrl
        ? a.externalUrl
        : `${routeBase}/${encodeURIComponent(ownerId)}/assets/${a.filename.split('/').map(encodeURIComponent).join('/')}`,
    }));
  }

  public createPreviewSession(input: {
    previewId?: string;
    title?: string;
    code: string;
    codeFormat?: SceneCodeFormat;
    assets?: SceneAssetInput[];
    aspectRatio?: AspectRatio;
    metadata?: SceneMetadata;
    sourceSavedSceneId?: string;
    sourceSavedSceneNumber?: number;
  }): PreviewSession {
    this.ensureInitialized();
    const code = typeof input.code === 'string' ? input.code : '';
    if (!code.trim()) {
      throw new Error('Scene code cannot be empty. Provide valid Three.js HTML or JavaScript code.');
    }
    if (Buffer.byteLength(code, 'utf-8') > MAX_CODE_BYTES) {
      throw new Error(`Scene code exceeds ${Math.round(MAX_CODE_BYTES / (1024 * 1024))} MB maximum size limit.`);
    }

    const title = String(input.title || 'Untitled Three.js Preview').replace(/[<>]/g, '').trim().slice(0, 120) || 'Untitled Three.js Preview';
    const previewId =
      typeof input.previewId === 'string' && /^[a-zA-Z0-9_-]{4,64}$/.test(input.previewId.trim())
        ? input.previewId.trim()
        : `prev-${sanitizeSlug(title, 'scene').slice(0, 20)}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;

    const codeFormat = detectCodeFormat(code, input.codeFormat);
    const aspectRatio = normalizeAspectRatio(input.aspectRatio);
    const metadata = normalizeMetadata(input.metadata);
    const assets = this.ingestAssets('preview', previewId, input.assets);
    const existing = this.previews.get(previewId);
    const now = new Date().toISOString();

    const session: PreviewSession = {
      previewId,
      revision: existing ? existing.revision + 1 : 1,
      title,
      code,
      codeFormat,
      assets,
      aspectRatio,
      metadata,
      sourceSavedSceneId: input.sourceSavedSceneId,
      sourceSavedSceneNumber: input.sourceSavedSceneNumber,
      createdAt: existing?.createdAt || now,
      updatedAt: now,
      lastError: null,
    };

    this.previews.set(previewId, session);
    this.persistPreviews();

    this.controlStates.set(previewId, {
      previewId,
      isPlaying: true,
      currentTime: 0,
      speed: 1.0,
      muted: false,
      aspectRatio,
      revision: session.revision,
      updatedAt: now,
    });

    this.events.emit(`preview:${previewId}`, {
      type: 'preview_updated',
      session,
    });
    return session;
  }

  public updatePreviewSession(
    previewId: string,
    updates: {
      title?: string;
      code?: string;
      codeFormat?: SceneCodeFormat;
      assets?: SceneAssetInput[];
      mergeAssets?: boolean;
      aspectRatio?: AspectRatio;
      metadata?: SceneMetadata;
    }
  ): PreviewSession {
    this.ensureInitialized();
    const existing = this.previews.get(previewId);
    if (!existing) {
      throw new Error(`Preview session "${previewId}" not found.`);
    }

    const nextCode = typeof updates.code === 'string' ? updates.code : existing.code;
    if (!nextCode.trim()) {
      throw new Error('Updated scene code cannot be empty.');
    }
    if (Buffer.byteLength(nextCode, 'utf-8') > MAX_CODE_BYTES) {
      throw new Error(`Scene code exceeds ${Math.round(MAX_CODE_BYTES / (1024 * 1024))} MB maximum size limit.`);
    }

    const nextTitle =
      typeof updates.title === 'string' && updates.title.trim()
        ? updates.title.replace(/[<>]/g, '').trim().slice(0, 120)
        : existing.title;

    const nextFormat =
      typeof updates.code === 'string'
        ? detectCodeFormat(nextCode, updates.codeFormat)
        : updates.codeFormat || existing.codeFormat;

    const nextAspectRatio =
      updates.aspectRatio !== undefined ? normalizeAspectRatio(updates.aspectRatio) : existing.aspectRatio;

    const nextMetadata = updates.metadata
      ? normalizeMetadata({ ...existing.metadata, ...updates.metadata })
      : { ...existing.metadata };

    let nextAssets = existing.assets;
    if (Array.isArray(updates.assets)) {
      const ingested = this.ingestAssets('preview', previewId, updates.assets);
      if (updates.mergeAssets) {
        const merged = new Map<string, StoredAssetMeta>();
        for (const a of existing.assets) merged.set(a.filename, a);
        for (const a of ingested) merged.set(a.filename, a);
        nextAssets = Array.from(merged.values());
      } else {
        nextAssets = ingested;
      }
    }

    const now = new Date().toISOString();
    const updated: PreviewSession = {
      ...existing,
      revision: existing.revision + 1,
      title: nextTitle,
      code: nextCode,
      codeFormat: nextFormat,
      assets: nextAssets,
      aspectRatio: nextAspectRatio,
      metadata: nextMetadata,
      videoAsset: undefined, // Clear stale video capture when source changes
      updatedAt: now,
      lastError: null,
    };

    this.previews.set(previewId, updated);
    this.persistPreviews();

    const prevCtrl = this.controlStates.get(previewId);
    this.controlStates.set(previewId, {
      previewId,
      isPlaying: prevCtrl?.isPlaying ?? true,
      currentTime: 0,
      speed: prevCtrl?.speed ?? 1.0,
      muted: prevCtrl?.muted ?? false,
      aspectRatio: nextAspectRatio,
      revision: updated.revision,
      updatedAt: now,
    });

    this.events.emit(`preview:${previewId}`, {
      type: 'preview_updated',
      session: updated,
    });
    return updated;
  }

  public getPreviewSession(previewId: string): PreviewSession | undefined {
    this.ensureInitialized();
    return this.previews.get(previewId);
  }

  public getAllPreviewSessions(): PreviewSession[] {
    this.ensureInitialized();
    return Array.from(this.previews.values()).sort(
      (a, b) => Date.parse(b.updatedAt) - Date.parse(a.updatedAt)
    );
  }

  public reportPreviewError(previewId: string, errorMessage: string): void {
    const existing = this.previews.get(previewId);
    if (!existing) return;
    existing.lastError = String(errorMessage || 'Unknown preview error').slice(0, 1000);
    this.persistPreviews();
  }

  /**
   * Creates an immutable numbered snapshot (Scene 1, Scene 2, ...) of the exact current preview revision.
   * Never modifies the running preview session and never overwrites earlier saved scenes unless explicitly asked.
   */
  public saveSceneFromPreview(input: {
    previewId: string;
    title?: string;
    thumbnailDataUrl?: string | null;
    overwriteSavedSceneId?: string;
  }): { savedScene: SavedSceneSnapshot; message: string } {
    this.ensureInitialized();
    const preview = this.previews.get(input.previewId);
    if (!preview) {
      throw new Error(`Cannot save scene: preview session "${input.previewId}" not found.`);
    }
    if (!preview.code || !preview.code.trim()) {
      throw new Error('Cannot save scene: preview has empty scene code.');
    }

    let validThumbnail: string | null = null;
    if (typeof input.thumbnailDataUrl === 'string' && input.thumbnailDataUrl.startsWith('data:image/')) {
      if (input.thumbnailDataUrl.length <= 2 * 1024 * 1024) {
        validThumbnail = input.thumbnailDataUrl;
      }
    }

    const overrideTarget = input.overwriteSavedSceneId ? this.getSavedScene(input.overwriteSavedSceneId) : undefined;
    if (input.overwriteSavedSceneId && !overrideTarget) {
      throw new Error(`Cannot overwrite saved scene "${input.overwriteSavedSceneId}": not found.`);
    }

    const sceneNumber = overrideTarget ? overrideTarget.sceneNumber : this.nextSceneNumber;
    const snapshotTitle =
      typeof input.title === 'string' && input.title.trim()
        ? input.title.replace(/[<>]/g, '').trim().slice(0, 120)
        : preview.title;

    const id = overrideTarget
      ? overrideTarget.id
      : `scene-${sceneNumber}-${sanitizeSlug(snapshotTitle, 'scene').slice(0, 24)}-${Date.now().toString(36)}`;

    const snapshot: SavedSceneSnapshot = {
      id,
      sceneNumber,
      title: snapshotTitle,
      code: preview.code,
      codeFormat: preview.codeFormat,
      assets: this.rebindAssetsOwner(
        preview.assets.map((a) => ({ ...a })),
        'saved',
        id
      ),
      aspectRatio: preview.aspectRatio,
      metadata: JSON.parse(JSON.stringify(preview.metadata || {})),
      thumbnailDataUrl: validThumbnail ?? overrideTarget?.thumbnailDataUrl ?? null,
      sourcePreviewId: preview.previewId,
      sourceRevision: preview.revision,
      videoAsset: preview.videoAsset ? { ...preview.videoAsset } : undefined,
      savedAt: new Date().toISOString(),
    };

    if (!overrideTarget) {
      this.nextSceneNumber += 1;
    }
    this.savedScenes.set(snapshot.id, snapshot);

    try {
      this.persistSavedScenes();
    } catch (err: any) {
      if (!overrideTarget) {
        this.savedScenes.delete(snapshot.id);
        this.nextSceneNumber = Math.max(1, this.nextSceneNumber - 1);
      }
      throw new Error(`Failed persisting saved scene to disk: ${err?.message || String(err)}`);
    }

    this.events.emit('saved_scenes_changed', { savedScene: snapshot });
    return {
      savedScene: snapshot,
      message: `Scene ${snapshot.sceneNumber} Saved Successfully`,
    };
  }

  public listSavedScenes(): SavedSceneSnapshot[] {
    this.ensureInitialized();
    return Array.from(this.savedScenes.values()).sort((a, b) => a.sceneNumber - b.sceneNumber);
  }

  public getSavedScene(idOrNumber: string | number): SavedSceneSnapshot | undefined {
    this.ensureInitialized();
    const raw = String(idOrNumber || '').trim();
    if (!raw) return undefined;
    if (this.savedScenes.has(raw)) {
      return this.savedScenes.get(raw);
    }
    const numMatch = /^(?:scene\s*)?(\d+)$/i.exec(raw);
    if (numMatch) {
      const targetNum = parseInt(numMatch[1], 10);
      for (const s of this.savedScenes.values()) {
        if (s.sceneNumber === targetNum) return s;
      }
    }
    return undefined;
  }

  public deleteSavedScene(idOrNumber: string | number): boolean {
    const existing = this.getSavedScene(idOrNumber);
    if (!existing) return false;
    this.savedScenes.delete(existing.id);
    this.persistSavedScenes();
    this.events.emit('saved_scenes_changed', { deletedId: existing.id });
    return true;
  }

  /**
   * Opens a previously saved scene into an isolated working preview session so reviewing
   * or requesting subsequent revisions never mutates the immutable saved snapshot.
   */
  public openSavedSceneInPreview(idOrNumber: string | number): {
    savedScene: SavedSceneSnapshot;
    previewSession: PreviewSession;
  } {
    const saved = this.getSavedScene(idOrNumber);
    if (!saved) {
      throw new Error(`Saved scene "${idOrNumber}" not found.`);
    }

    const previewId = `prev-scene-${saved.sceneNumber}-${Date.now().toString(36)}-${crypto.randomBytes(2).toString('hex')}`;
    const now = new Date().toISOString();
    const previewSession: PreviewSession = {
      previewId,
      revision: 1,
      title: saved.title,
      code: saved.code,
      codeFormat: saved.codeFormat,
      assets: this.rebindAssetsOwner(
        saved.assets.map((a) => ({ ...a })),
        'preview',
        previewId
      ),
      aspectRatio: saved.aspectRatio,
      metadata: JSON.parse(JSON.stringify(saved.metadata || {})),
      sourceSavedSceneId: saved.id,
      sourceSavedSceneNumber: saved.sceneNumber,
      videoAsset: saved.videoAsset ? { ...saved.videoAsset } : undefined,
      createdAt: now,
      updatedAt: now,
      lastError: null,
    };

    this.previews.set(previewId, previewSession);
    this.persistPreviews();

    this.controlStates.set(previewId, {
      previewId,
      isPlaying: true,
      currentTime: 0,
      speed: 1.0,
      muted: false,
      aspectRatio: saved.aspectRatio,
      revision: 1,
      updatedAt: now,
    });

    return { savedScene: saved, previewSession };
  }

  public resolvePreviewOrSaved(targetId: string): {
    kind: 'saved' | 'preview';
    id: string;
    sceneNumber?: number;
    title: string;
    code: string;
    codeFormat: SceneCodeFormat;
    assets: StoredAssetMeta[];
    aspectRatio: AspectRatio;
    metadata: SceneMetadata;
    thumbnailDataUrl?: string | null;
    videoAsset?: SavedVideoRecord;
    timestamp: string;
  } | null {
    const saved = this.getSavedScene(targetId);
    if (saved) {
      return {
        kind: 'saved',
        id: saved.id,
        sceneNumber: saved.sceneNumber,
        title: saved.title,
        code: saved.code,
        codeFormat: saved.codeFormat,
        assets: saved.assets,
        aspectRatio: saved.aspectRatio,
        metadata: saved.metadata,
        thumbnailDataUrl: saved.thumbnailDataUrl,
        videoAsset: saved.videoAsset,
        timestamp: saved.savedAt,
      };
    }

    const preview = this.getPreviewSession(targetId);
    if (preview) {
      return {
        kind: 'preview',
        id: preview.previewId,
        title: preview.title,
        code: preview.code,
        codeFormat: preview.codeFormat,
        assets: preview.assets,
        aspectRatio: preview.aspectRatio,
        metadata: preview.metadata,
        videoAsset: preview.videoAsset,
        timestamp: preview.updatedAt,
      };
    }

    return null;
  }

  public getAssetBlobForOwner(
    ownerType: 'preview' | 'saved',
    ownerId: string,
    requestedFilename: string
  ): { meta: StoredAssetMeta; buffer: Buffer } | null {
    const assets =
      ownerType === 'saved'
        ? this.getSavedScene(ownerId)?.assets
        : this.getPreviewSession(ownerId)?.assets;
    if (!assets) return null;

    const cleanReq = requestedFilename.replace(/^\/+/, '');
    const meta = assets.find((a) => a.filename === cleanReq || path.basename(a.filename) === cleanReq);
    if (!meta || !meta.blobHash) return null;
    const buffer = this.getBlobBuffer(meta.blobHash);
    if (!buffer) return null;
    return { meta, buffer };
  }

  public async saveCapturedVideo(params: {
    targetId: string;
    rawBuffer: Buffer;
    sourceMimeType: string;
    requestedFormat?: 'webm' | 'mp4';
  }): Promise<SavedVideoRecord> {
    this.ensureInitialized();
    const target = this.resolvePreviewOrSaved(params.targetId);
    if (!target) {
      throw new Error(`Target scene or preview "${params.targetId}" not found.`);
    }
    if (!params.rawBuffer || params.rawBuffer.length === 0) {
      throw new Error('Captured video buffer is empty.');
    }

    const caps = await getVideoCapabilities();
    const wantsMp4 = params.requestedFormat === 'mp4';
    const videoId = `vid-${Date.now().toString(36)}-${crypto.randomBytes(3).toString('hex')}`;
    const slug = buildDownloadSlug(target.title, target.sceneNumber);

    let actualFormat: 'webm' | 'mp4' = 'webm';
    let finalPath = path.resolve(VIDEOS_DIR, `${videoId}.webm`);
    let mimeType = params.sourceMimeType.includes('mp4') ? 'video/mp4' : 'video/webm';

    if (params.sourceMimeType.includes('mp4')) {
      actualFormat = 'mp4';
      finalPath = path.resolve(VIDEOS_DIR, `${videoId}.mp4`);
      fs.writeFileSync(finalPath, params.rawBuffer);
    } else if (wantsMp4 && caps.available && caps.h264) {
      const tmpIn = path.resolve(VIDEOS_DIR, `${videoId}-src.webm`);
      const mp4Out = path.resolve(VIDEOS_DIR, `${videoId}.mp4`);
      fs.writeFileSync(tmpIn, params.rawBuffer);
      try {
        await execFileAsync(
          'ffmpeg',
          [
            '-y',
            '-i',
            tmpIn,
            '-c:v',
            'libx264',
            '-preset',
            'fast',
            '-pix_fmt',
            'yuv420p',
            '-vf',
            'scale=trunc(iw/2)*2:trunc(ih/2)*2',
            '-movflags',
            '+faststart',
            '-an',
            mp4Out,
          ],
          { timeout: 60000 }
        );
        if (fs.existsSync(mp4Out) && fs.statSync(mp4Out).size > 0) {
          actualFormat = 'mp4';
          mimeType = 'video/mp4';
          finalPath = mp4Out;
        } else {
          fs.writeFileSync(finalPath, params.rawBuffer);
        }
      } catch {
        fs.writeFileSync(finalPath, params.rawBuffer);
      } finally {
        if (fs.existsSync(tmpIn)) fs.unlinkSync(tmpIn);
      }
    } else {
      fs.writeFileSync(finalPath, params.rawBuffer);
    }

    const stat = fs.statSync(finalPath);
    const filename = `${slug}.${actualFormat}`;
    const record: SavedVideoRecord = {
      id: videoId,
      format: actualFormat,
      mimeType,
      filename,
      sizeBytes: stat.size,
      createdAt: new Date().toISOString(),
      url: `/api/videos/${encodeURIComponent(videoId)}/download?filename=${encodeURIComponent(filename)}`,
    };

    if (target.kind === 'saved') {
      const saved = this.getSavedScene(target.id);
      if (saved) {
        saved.videoAsset = record;
        this.persistSavedScenes();
      }
    } else {
      const preview = this.getPreviewSession(target.id);
      if (preview) {
        preview.videoAsset = record;
        this.persistPreviews();
      }
    }

    return record;
  }

  public getVideoFilePath(videoId: string): { filePath: string; mimeType: string; sizeBytes: number } | null {
    if (!/^vid-[a-zA-Z0-9_-]+$/.test(videoId)) return null;
    for (const ext of ['mp4', 'webm']) {
      const candidate = path.resolve(VIDEOS_DIR, `${videoId}.${ext}`);
      if (!candidate.startsWith(VIDEOS_DIR + path.sep)) continue;
      if (fs.existsSync(candidate)) {
        const st = fs.statSync(candidate);
        if (st.isFile() && st.size > 0) {
          return {
            filePath: candidate,
            mimeType: ext === 'mp4' ? 'video/mp4' : 'video/webm',
            sizeBytes: st.size,
          };
        }
      }
    }
    return null;
  }

  public getControlState(previewId: string): PreviewControlState {
    const existing = this.controlStates.get(previewId);
    if (existing) return existing;
    const initial: PreviewControlState = {
      previewId,
      isPlaying: true,
      currentTime: 0,
      speed: 1.0,
      muted: false,
      aspectRatio: '16:9',
      revision: 1,
      updatedAt: new Date().toISOString(),
    };
    this.controlStates.set(previewId, initial);
    return initial;
  }
}

export const previewStore = new PreviewStore();
