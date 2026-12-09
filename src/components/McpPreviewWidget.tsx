/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Camera,
  Video,
  Download,
  Maximize2,
  Minimize2,
  ChevronUp,
  ChevronDown,
  Volume2,
  VolumeX,
  Gauge,
  Film,
  CheckCircle2,
  X,
  Smartphone,
  Sun,
  Moon,
  SlidersHorizontal,
  AlertCircle,
  RefreshCw,
} from 'lucide-react';
import type { LightingOverrideSpec, LightingPresetId, SceneSpec } from '../types/scene';
import { SceneEngine, SceneEngineStats, type ImportedAssetsBundle } from '../engine/SceneEngine';
import { normalizeSceneSpec } from '../engine/sceneNormalization';
import {
  buildPresetLightingSpec,
  LIGHTING_PRESET_LIST,
  LIGHTING_PRESETS,
  normalizeLightingSpec,
} from '../engine/lightingPresets';
import { LiveInspectionEngine } from '../engine/LiveInspectionEngine';
import { LiveInspectionOverlay } from './LiveInspectionOverlay';
import { videoRecorder } from '../services/videoRecorder';
import { audioSynthesizer } from '../engine/audioSynthesizer';

interface McpPreviewWidgetProps {
  scene: SceneSpec;
  importedAssets?: ImportedAssetsBundle;
  assetsLoading?: boolean;
  assetLoadError?: string;
  isMcpEmbed?: boolean;
  onSceneChange?: (sceneId: string) => void;
  onUpdateScene?: (updates: Partial<SceneSpec>) => void;
}

interface VerifiedRenderAsset {
  jobId?: string;
  url: string;
  inlineUrl?: string;
  fileName: string;
  format: 'mp4' | 'webm';
  mimeType: string;
  sizeBytes: number;
  sizeFormatted: string;
  aspectRatio: '16:9' | '9:16' | '1:1';
  duration: number;
  fallbackReason?: string;
  isObjectUrl?: boolean;
}

function formatBytes(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0 KB';
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(2)} MB`;
  return `${Math.max(1, bytes / 1024).toFixed(1)} KB`;
}

function buildClientFilename(title: string, ext: 'mp4' | 'webm'): string {
  const clean =
    (title || 'nch-scene')
      .trim()
      .replace(/[^a-zA-Z0-9_-]+/g, '_')
      .replace(/^_+|_+$/g, '')
      .slice(0, 64) || 'nch-scene';
  return `${clean}.${ext}`;
}

function isMobileSafariBrowser(): boolean {
  if (typeof navigator === 'undefined') return false;
  const ua = navigator.userAgent || '';
  const isIOS = /iPad|iPhone|iPod/.test(ua);
  const isSafari = /Safari/.test(ua) && !/CriOS|FxiOS|EdgiOS|Chrome|Android/.test(ua);
  return isIOS && isSafari;
}

export const McpPreviewWidget: React.FC<McpPreviewWidgetProps> = ({
  scene,
  importedAssets,
  assetsLoading = false,
  assetLoadError,
  isMcpEmbed = false,
  onUpdateScene,
}) => {
  const normalizedScene = React.useMemo(() => normalizeSceneSpec(scene), [scene]);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);
  const renderPollAbortRef = useRef<{ aborted: boolean }>({ aborted: false });
  const lightingSyncTimerRef = useRef<number | null>(null);
  const latestObjectUrlRef = useRef<string | null>(null);

  // Playback & viewport UI state
  const [isPlaying, setIsPlaying] = useState(true);
  const [currentTime, setCurrentTime] = useState(0);
  const [playbackSpeed, setPlaybackSpeed] = useState(1.0);
  const [isMuted, setIsMuted] = useState(false);
  const [isDockCollapsed, setIsDockCollapsed] = useState(false);
  const [isFullscreen, setIsFullscreen] = useState(false);
  const [activeShot, setActiveShot] = useState<string>('Master');
  const [engineError, setEngineError] = useState<string | null>(null);
  const [stats, setStats] = useState<SceneEngineStats>({
    fps: 60,
    drawCalls: 12,
    triangles: 4200,
    currentTime: 0,
    duration: normalizedScene.duration,
    activeCameraShot: 'Master Wide',
  });

  // Lighting override UI state
  const hasAnyImported = Boolean(
    normalizedScene.characterAsset ||
      normalizedScene.environmentAsset ||
      normalizedScene.characterAssetIds?.length ||
      normalizedScene.supportingCharacters?.length
  );
  const [lightingConfig, setLightingConfig] = useState<LightingOverrideSpec>(() =>
    normalizeLightingSpec(normalizedScene.lighting, normalizedScene.environment, hasAnyImported)
  );
  const [showLightingPanel, setShowLightingPanel] = useState(false);

  // Video render & download UI state (always accessible in preview controls)
  const [recordAspectRatio, setRecordAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [recordFormat, setRecordFormat] = useState<'mp4' | 'webm'>('mp4');
  const [isRendering, setIsRendering] = useState(false);
  const [renderProgress, setRenderProgress] = useState(0);
  const [renderStatusText, setRenderStatusText] = useState<string>('Ready to render');
  const [renderError, setRenderError] = useState<string | null>(null);
  const [verifiedVideo, setVerifiedVideo] = useState<VerifiedRenderAsset | null>(null);
  const [lightingDirtySinceRender, setLightingDirtySinceRender] = useState(false);
  const [showVideoPlayerModal, setShowVideoPlayerModal] = useState(false);
  const [safariHint, setSafariHint] = useState<string | null>(null);

  // Keep lighting state synced when switching scenes
  useEffect(() => {
    const next = normalizeLightingSpec(normalizedScene.lighting, normalizedScene.environment, hasAnyImported);
    setLightingConfig(next);
    if (engineRef.current) {
      engineRef.current.applyLightingConfig(next);
    }
  }, [normalizedScene.id]);

  // Reset render state cleanly when switching scenes
  useEffect(() => {
    renderPollAbortRef.current.aborted = true;
    if (latestObjectUrlRef.current) {
      URL.revokeObjectURL(latestObjectUrlRef.current);
      latestObjectUrlRef.current = null;
    }
    setIsRendering(false);
    setRenderProgress(0);
    setRenderStatusText('Ready to render');
    setRenderError(null);
    setVerifiedVideo(null);
    setLightingDirtySinceRender(false);
    setShowVideoPlayerModal(false);
    setSafariHint(null);
  }, [normalizedScene.id]);

  // Helper to apply lighting immediately + persist without remounting WebGL
  const commitLightingUpdate = useCallback(
    (nextLighting: LightingOverrideSpec, immediatePersist = false) => {
      setLightingConfig(nextLighting);
      setLightingDirtySinceRender(Boolean(verifiedVideo));
      if (engineRef.current) {
        engineRef.current.applyLightingConfig(nextLighting);
      }

      if (lightingSyncTimerRef.current) {
        window.clearTimeout(lightingSyncTimerRef.current);
        lightingSyncTimerRef.current = null;
      }

      const persistNow = () => {
        onUpdateScene?.({ lighting: nextLighting });
        fetch(`/api/scenes/${encodeURIComponent(normalizedScene.id)}`, {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ lighting: nextLighting }),
        }).catch(() => {});
      };

      if (immediatePersist) {
        persistNow();
      } else {
        lightingSyncTimerRef.current = window.setTimeout(persistNow, 260);
      }
    },
    [normalizedScene.id, onUpdateScene, verifiedVideo]
  );

  const handleSelectLightingPreset = (presetId: LightingPresetId) => {
    const mode = presetId === 'original' ? 'original' : 'preset';
    const next = buildPresetLightingSpec(presetId, mode);
    commitLightingUpdate(next, true);
  };

  const handleLightingSliderChange = (field: keyof LightingOverrideSpec, value: number) => {
    const next: LightingOverrideSpec = {
      ...lightingConfig,
      mode: 'custom',
      [field]: value,
    };
    commitLightingUpdate(next, false);
  };

  const handleResetLighting = () => {
    const original = buildPresetLightingSpec('original', 'original');
    commitLightingUpdate(original, true);
  };

  // Client WebGL fallback recording (used when server lacks FFmpeg or for ?autoRecord=true capture)
  const runClientWebGlRecording = useCallback(
    async (uploadJobId?: string, existingFallbackReason?: string) => {
      if (!engineRef.current) {
        throw new Error('3D viewport engine is not initialized yet.');
      }
      setRenderStatusText('Capturing live WebGL frames...');
      setRenderProgress(10);

      const result = await videoRecorder.recordScene(engineRef.current, normalizedScene.duration, {
        fps: 30,
        format: recordFormat,
        aspectRatio: recordAspectRatio,
        onProgress: (p) => setRenderProgress(Math.max(10, p.percent)),
      });

      if (!result.blob || result.blob.size === 0) {
        throw new Error('Recorded video buffer is empty.');
      }

      const friendlyName = buildClientFilename(normalizedScene.title, result.format);

      if (uploadJobId) {
        setRenderStatusText('Uploading rendered video...');
        const upRes = await fetch(`/api/renders/${encodeURIComponent(uploadJobId)}/upload`, {
          method: 'POST',
          headers: {
            'Content-Type': result.blob.type || (result.format === 'mp4' ? 'video/mp4' : 'video/webm'),
          },
          body: result.blob,
        });
        if (upRes.ok) {
          const downloadUrl = `/api/scenes/${encodeURIComponent(normalizedScene.id)}/video-download?jobId=${encodeURIComponent(uploadJobId)}`;
          const headRes = await fetch(downloadUrl, { method: 'HEAD' });
          if (headRes.ok) {
            URL.revokeObjectURL(result.url);
            const len = Number(headRes.headers.get('content-length') || result.sizeBytes) || result.sizeBytes;
            setVerifiedVideo({
              jobId: uploadJobId,
              url: downloadUrl,
              inlineUrl: `${downloadUrl}&inline=1`,
              fileName: friendlyName,
              format: result.format,
              mimeType: result.blob.type || (result.format === 'mp4' ? 'video/mp4' : 'video/webm'),
              sizeBytes: len,
              sizeFormatted: formatBytes(len),
              aspectRatio: recordAspectRatio,
              duration: normalizedScene.duration,
              fallbackReason: existingFallbackReason || result.fallbackReason,
              isObjectUrl: false,
            });
            setRenderProgress(100);
            setRenderStatusText(`${result.format.toUpperCase()} Ready (${formatBytes(len)})`);
            return;
          }
        }
      }

      if (latestObjectUrlRef.current) {
        URL.revokeObjectURL(latestObjectUrlRef.current);
      }
      latestObjectUrlRef.current = result.url;
      setVerifiedVideo({
        url: result.url,
        inlineUrl: result.url,
        fileName: friendlyName,
        format: result.format,
        mimeType: result.blob.type || (result.format === 'mp4' ? 'video/mp4' : 'video/webm'),
        sizeBytes: result.sizeBytes,
        sizeFormatted: result.sizeFormatted,
        aspectRatio: recordAspectRatio,
        duration: normalizedScene.duration,
        fallbackReason: existingFallbackReason || result.fallbackReason,
        isObjectUrl: true,
      });
      setRenderProgress(100);
      setRenderStatusText(`${result.format.toUpperCase()} Ready (${result.sizeFormatted})`);
    },
    [normalizedScene.duration, normalizedScene.id, normalizedScene.title, recordAspectRatio, recordFormat]
  );

  // Unified real render pipeline: server FFmpeg render + HEAD verification + client WebGL fallback
  const handleStartRender = useCallback(
    async (explicitJobId?: string) => {
      if (isRendering) return;

      renderPollAbortRef.current.aborted = true;
      const pollToken = { aborted: false };
      renderPollAbortRef.current = pollToken;

      setIsRendering(true);
      setRenderError(null);
      setSafariHint(null);
      setRenderProgress(5);
      setRenderStatusText(`Preparing ${recordFormat.toUpperCase()} render...`);
      setLightingDirtySinceRender(false);

      // Invalidate old unverified/stale asset before rendering a new one
      if (latestObjectUrlRef.current) {
        URL.revokeObjectURL(latestObjectUrlRef.current);
        latestObjectUrlRef.current = null;
      }
      setVerifiedVideo(null);

      try {
        // Explicit autoRecord client capture mode when launched with ?autoRecord=true&jobId=...
        if (explicitJobId) {
          await runClientWebGlRecording(explicitJobId);
          return;
        }

        // Persist latest lighting before dispatching server render
        const latestLighting = engineRef.current ? engineRef.current.getLightingConfig() : lightingConfig;
        const createRes = await fetch(`/api/scenes/${encodeURIComponent(normalizedScene.id)}/render-video`, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            format: recordFormat,
            aspectRatio: recordAspectRatio,
            fps: 30,
            lighting: latestLighting,
          }),
        });

        const createBody = await createRes.json().catch(() => ({}));
        if (!createRes.ok || !createBody?.job?.id) {
          throw new Error(createBody?.error || `Render request failed (HTTP ${createRes.status})`);
        }

        let job = createBody.job;
        setRenderProgress(Math.max(8, Number(job.progress) || 10));

        if (job.status === 'requires_client_capture') {
          await runClientWebGlRecording(job.id, job.fallbackReason);
          return;
        }

        setRenderStatusText(`Rendering ${(job.actualFormat || recordFormat).toUpperCase()} (${job.progress || 10}%)...`);

        // Poll server render status until terminal status
        const startedAt = Date.now();
        const maxWaitMs = 120_000;
        while (!pollToken.aborted && (job.status === 'queued' || job.status === 'rendering')) {
          if (Date.now() - startedAt > maxWaitMs) {
            throw new Error('Video render timed out after 120 seconds. Please retry.');
          }
          await new Promise((r) => setTimeout(r, 420));
          if (pollToken.aborted) return;

          const statusRes = await fetch(`/api/renders/${encodeURIComponent(job.id)}`);
          const statusBody = await statusRes.json().catch(() => ({}));
          if (!statusRes.ok || !statusBody?.job) {
            throw new Error(statusBody?.error || 'Lost render job status while polling.');
          }
          job = statusBody.job;
          const pct = Math.max(10, Math.min(99, Number(job.progress) || 10));
          setRenderProgress(pct);
          if (job.status === 'rendering') {
            setRenderStatusText(`Encoding ${(job.actualFormat || recordFormat).toUpperCase()} (${pct}%)...`);
          }
        }

        if (pollToken.aborted) return;

        if (job.status === 'requires_client_capture') {
          await runClientWebGlRecording(job.id, job.fallbackReason);
          return;
        }

        if (job.status === 'failed') {
          throw new Error(job.error || 'Video encoding failed on server.');
        }

        if (job.status !== 'completed') {
          throw new Error(`Unexpected render status: ${job.status}`);
        }

        // Verify downloadable file actually exists and is non-empty via HEAD before enabling Download Video
        const downloadUrl = `/api/scenes/${encodeURIComponent(normalizedScene.id)}/video-download?jobId=${encodeURIComponent(job.id)}`;
        setRenderStatusText('Verifying video file...');
        const headRes = await fetch(downloadUrl, { method: 'HEAD' });
        if (!headRes.ok) {
          throw new Error(`Rendered file verification failed (HTTP ${headRes.status}).`);
        }

        const actualFmt: 'mp4' | 'webm' = job.actualFormat === 'webm' ? 'webm' : 'mp4';
        const mimeType = headRes.headers.get('content-type') || (actualFmt === 'mp4' ? 'video/mp4' : 'video/webm');
        const contentLen = Number(headRes.headers.get('content-length') || job.fileSizeBytes || 0);
        if (contentLen <= 0) {
          throw new Error('Rendered video file is 0 bytes.');
        }

        const disposition = headRes.headers.get('content-disposition') || '';
        const fnMatch = /filename="([^"]+)"/.exec(disposition);
        const fileName = fnMatch?.[1] || buildClientFilename(normalizedScene.title, actualFmt);

        setVerifiedVideo({
          jobId: job.id,
          url: downloadUrl,
          inlineUrl: `${downloadUrl}&inline=1`,
          fileName,
          format: actualFmt,
          mimeType,
          sizeBytes: contentLen,
          sizeFormatted: formatBytes(contentLen),
          aspectRatio: job.aspectRatio || recordAspectRatio,
          duration: job.duration || normalizedScene.duration,
          fallbackReason: job.fallbackReason,
          isObjectUrl: false,
        });
        setRenderProgress(100);
        setRenderStatusText(`${actualFmt.toUpperCase()} Ready (${formatBytes(contentLen)})`);
      } catch (err: any) {
        const msg = err?.message || 'Failed to render video.';
        setRenderError(msg);
        setRenderProgress(0);
        setRenderStatusText('Render failed');
      } finally {
        setIsRendering(false);
      }
    },
    [
      isRendering,
      lightingConfig,
      normalizedScene.duration,
      normalizedScene.id,
      normalizedScene.title,
      recordAspectRatio,
      recordFormat,
      runClientWebGlRecording,
    ]
  );

  // Reusable verified download handler (desktop + mobile Safari compatible, no window.open/alert)
  const handleDownloadVideo = async () => {
    if (!verifiedVideo || isRendering) return;

    try {
      // Double check server file availability before initiating download (unless local Blob)
      if (!verifiedVideo.isObjectUrl) {
        const check = await fetch(verifiedVideo.url, { method: 'HEAD' });
        if (!check.ok) {
          setRenderError('Rendered video file is no longer available. Please render again.');
          setVerifiedVideo(null);
          return;
        }
      }

      if (isMobileSafariBrowser()) {
        // Mobile Safari treats <a download> unpredictably across contexts; open inline player modal with direct Save link
        setShowVideoPlayerModal(true);
        setSafariHint('iOS Safari: Use the Share button inside the player or tap Download Link below to save to Files.');
        return;
      }

      const anchor = document.createElement('a');
      anchor.href = verifiedVideo.url;
      anchor.download = verifiedVideo.fileName;
      anchor.rel = 'noopener noreferrer';
      anchor.style.display = 'none';
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
    } catch (err: any) {
      setRenderError(err?.message || 'Unable to download rendered video.');
    }
  };

  // Initialize Three.js SceneEngine
  useEffect(() => {
    if (!containerRef.current) return;

    if (assetLoadError) {
      setEngineError(assetLoadError);
      try {
        window.parent.postMessage(
          {
            type: 'NCH_PREVIEW_ERROR',
            sceneId: normalizedScene.id,
            error: assetLoadError,
          },
          '*'
        );
      } catch {}
      return;
    }

    if (assetsLoading) {
      setEngineError(null);
      return;
    }

    setEngineError(null);

    let engine: SceneEngine;
    const handleEngineError = (errMsg: string) => {
      setEngineError(errMsg);
      try {
        window.parent.postMessage(
          {
            type: 'NCH_PREVIEW_ERROR',
            sceneId: normalizedScene.id,
            error: errMsg,
          },
          '*'
        );
      } catch {}
    };

    try {
      engine = new SceneEngine(
        containerRef.current,
        normalizedScene,
        (newStats) => {
          setStats(newStats);
          setCurrentTime(newStats.currentTime);
        },
        importedAssets,
        handleEngineError
      );

      // Report actual initialization success to parent window
      try {
        window.parent.postMessage(
          {
            type: 'NCH_PREVIEW_INITIALIZED',
            sceneId: normalizedScene.id,
            status: 'ready',
          },
          '*'
        );
      } catch {}
    } catch (err: any) {
      const errMsg = err?.message || 'Failed to initialize Three.js scene engine.';
      handleEngineError(errMsg);
      return;
    }

    engineRef.current = engine;
    const liveInspector = new LiveInspectionEngine(engine, normalizedScene.id, containerRef.current, 'balanced');

    const handleParentMessage = (event: MessageEvent) => {
      const data = event.data;
      if (!data || typeof data !== 'object') return;

      switch (data.type) {
        case 'MCP_PLAY':
          engine.play();
          setIsPlaying(true);
          break;
        case 'MCP_PAUSE':
          engine.pause();
          setIsPlaying(false);
          break;
        case 'MCP_SEEK':
          if (typeof data.time === 'number') {
            engine.seek(data.time);
            setCurrentTime(data.time);
          }
          break;
        case 'MCP_CAMERA_SHOT':
          if (typeof data.shotIndex === 'number') {
            engine.setCameraShot(data.shotIndex);
          }
          break;
        case 'MCP_RECORD_VIDEO':
          void handleStartRender();
          break;
      }
    };

    window.addEventListener('message', handleParentMessage);

    let eventSource: EventSource | null = null;
    try {
      eventSource = new EventSource(`/api/scenes/${encodeURIComponent(scene.id)}/events`);
      eventSource.onmessage = (evt) => {
        try {
          const payload = JSON.parse(evt.data);
          if (payload.type === 'control' && engineRef.current) {
            const cmd = payload;
            if (cmd.action === 'play') {
              engineRef.current.play();
              setIsPlaying(true);
            } else if (cmd.action === 'pause') {
              engineRef.current.pause();
              setIsPlaying(false);
            } else if (cmd.action === 'restart') {
              engineRef.current.restart();
              setIsPlaying(true);
              setCurrentTime(0);
            } else if (cmd.action === 'seek' && typeof cmd.time === 'number') {
              engineRef.current.seek(cmd.time);
              setCurrentTime(cmd.time);
            } else if (cmd.action === 'set_speed' && typeof cmd.speed === 'number') {
              engineRef.current.setSpeed(cmd.speed);
              setPlaybackSpeed(cmd.speed);
            } else if (cmd.action === 'switch_camera' && cmd.state?.activeCameraIndex !== undefined) {
              engineRef.current.setCameraShot(cmd.state.activeCameraIndex);
              if (cmd.state.activeCameraName) {
                setActiveShot(cmd.state.activeCameraName);
              }
            }
          }
        } catch {
          // ignore malformed SSE event
        }
      };
    } catch {
      // SSE optional
    }

    const params = new URLSearchParams(window.location.search);
    if (params.get('autoRecord') === 'true') {
      const ar = params.get('aspectRatio');
      const fmt = params.get('format');
      if (ar === '9:16' || ar === '1:1' || ar === '16:9') {
        setRecordAspectRatio(ar);
      }
      if (fmt === 'mp4' || fmt === 'webm') {
        setRecordFormat(fmt);
      }
      setTimeout(() => {
        void handleStartRender(params.get('jobId') || undefined);
      }, 600);
    }

    return () => {
      window.removeEventListener('message', handleParentMessage);
      if (eventSource) eventSource.close();
      liveInspector.dispose();
      engine.dispose();
      engineRef.current = null;
    };
  }, [
    scene.id,
    scene.updatedAt,
    importedAssets?.character?.sourceHtmlHash,
    importedAssets?.environment?.sourceHtmlHash,
    importedAssets?.supportingCharacters?.length,
    importedAssets?.vehicles?.length,
    assetsLoading,
    assetLoadError,
  ]);

  // Cleanup timers and URLs on unmount
  useEffect(() => {
    return () => {
      renderPollAbortRef.current.aborted = true;
      if (lightingSyncTimerRef.current) {
        window.clearTimeout(lightingSyncTimerRef.current);
      }
      if (latestObjectUrlRef.current) {
        URL.revokeObjectURL(latestObjectUrlRef.current);
      }
    };
  }, []);

  // Sync mute state
  useEffect(() => {
    audioSynthesizer.setMuted(isMuted);
  }, [isMuted]);

  // Playback handlers
  const handleTogglePlay = () => {
    if (!engineRef.current) return;
    if (isPlaying) {
      engineRef.current.pause();
      setIsPlaying(false);
    } else {
      engineRef.current.play();
      setIsPlaying(true);
    }
  };

  const handleRestart = () => {
    if (!engineRef.current) return;
    engineRef.current.restart();
    setIsPlaying(true);
    setCurrentTime(0);
  };

  const handleSeek = (e: React.ChangeEvent<HTMLInputElement>) => {
    const val = parseFloat(e.target.value);
    if (!engineRef.current) return;
    engineRef.current.seek(val);
    setCurrentTime(val);
  };

  const handleSpeedChange = (speed: number) => {
    if (!engineRef.current) return;
    setPlaybackSpeed(speed);
    engineRef.current.setSpeed(speed);
  };

  const handleShotSelect = (index: number, name: string) => {
    if (!engineRef.current) return;
    engineRef.current.setCameraShot(index);
    setActiveShot(name);
  };

  // Sync fullscreen change events
  useEffect(() => {
    const handleFullscreenChange = () => {
      const isNativeFs = !!(
        document.fullscreenElement ||
        (document as any).webkitFullscreenElement ||
        (document as any).mozFullScreenElement
      );
      if (!isNativeFs && isFullscreen) {
        setIsFullscreen(false);
      }
      setTimeout(() => {
        window.dispatchEvent(new Event('resize'));
      }, 100);
    };

    document.addEventListener('fullscreenchange', handleFullscreenChange);
    document.addEventListener('webkitfullscreenchange', handleFullscreenChange);
    return () => {
      document.removeEventListener('fullscreenchange', handleFullscreenChange);
      document.removeEventListener('webkitfullscreenchange', handleFullscreenChange);
    };
  }, [isFullscreen]);

  const handleToggleFullscreen = () => {
    const el = widgetRef.current || containerRef.current?.parentElement;
    const isCurrentlyFs =
      isFullscreen ||
      !!document.fullscreenElement ||
      !!(document as any).webkitFullscreenElement;

    if (!isCurrentlyFs) {
      const requestFn =
        el &&
        (typeof el.requestFullscreen === 'function'
          ? el.requestFullscreen
          : typeof (el as any).webkitRequestFullscreen === 'function'
            ? (el as any).webkitRequestFullscreen
            : typeof (el as any).mozRequestFullScreen === 'function'
              ? (el as any).mozRequestFullScreen
              : null);

      if (requestFn && el) {
        try {
          const res = requestFn.call(el);
          if (res && typeof res.then === 'function') {
            res.then(() => setIsFullscreen(true)).catch(() => setIsFullscreen(true));
          } else {
            setIsFullscreen(true);
          }
        } catch {
          setIsFullscreen(true);
        }
      } else {
        setIsFullscreen(true);
      }
    } else {
      const exitFn =
        typeof document.exitFullscreen === 'function'
          ? document.exitFullscreen
          : typeof (document as any).webkitExitFullscreen === 'function'
            ? (document as any).webkitExitFullscreen
            : typeof (document as any).mozCancelFullScreen === 'function'
              ? (document as any).mozCancelFullScreen
              : null;

      if (exitFn && (document.fullscreenElement || (document as any).webkitFullscreenElement)) {
        try {
          const res = exitFn.call(document);
          if (res && typeof res.then === 'function') {
            res.catch(() => {});
          }
        } catch {}
      }
      setIsFullscreen(false);
    }

    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 120);
  };

  const formatTimecode = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
  };

  const activePresetLabel = LIGHTING_PRESETS[lightingConfig.preset]?.label || 'Natural';
  const isDarkLighting = lightingConfig.preset === 'night' || lightingConfig.preset === 'dark_cinematic';

  return (
    <div
      ref={widgetRef}
      className={`relative w-full h-full min-h-[460px] bg-slate-950 flex flex-col select-none overflow-hidden font-sans text-slate-100 ${
        isFullscreen ? '!fixed !inset-0 !z-50 !w-screen !h-screen !max-w-none !m-0 !rounded-none' : ''
      }`}
    >
      {/* 3D WebGL Canvas Container */}
      <div
        ref={containerRef}
        className="absolute inset-0 w-full h-full cursor-grab active:cursor-grabbing touch-none"
      />

      <LiveInspectionOverlay
        scene={normalizedScene}
        currentTime={currentTime}
        isPlaying={isPlaying}
        onSeek={(t) => engineRef.current?.seek(t)}
      />

      {/* Top Header HUD (Zero center occlusion, clean wrap for narrow mobile screens) */}
      <div className="absolute top-3 left-3 right-3 flex flex-wrap items-center justify-between gap-2 pointer-events-none z-20">
        <div className="flex items-center gap-2 pointer-events-auto bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-800 shadow-xl max-w-full">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400 shrink-0">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span className="hidden xs:inline">3D PREVIEW</span>
          </div>
          <span className="text-slate-600 hidden xs:inline">|</span>
          <span className="text-xs font-medium text-slate-200 truncate max-w-[160px] sm:max-w-[300px]">
            {scene.title}
          </span>
          {isMcpEmbed && (
            <span className="hidden sm:inline-block px-1.5 py-0.5 bg-blue-500/20 text-blue-400 text-[10px] rounded font-mono uppercase">
              Embed
            </span>
          )}
        </div>

        {/* Top-Right Quick Controls */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          {/* Lighting Toggle */}
          <button
            type="button"
            onClick={() => {
              setShowLightingPanel((prev) => !prev);
              if (isDockCollapsed) setIsDockCollapsed(false);
            }}
            className={`flex items-center gap-1.5 px-2.5 py-1.5 min-h-[36px] rounded-lg text-xs font-medium border backdrop-blur-sm transition-colors ${
              showLightingPanel
                ? 'bg-amber-500/25 border-amber-400/60 text-amber-200'
                : 'bg-slate-900/85 hover:bg-slate-800 border-slate-800 text-slate-200'
            }`}
            title="Lighting & Exposure Overrides"
          >
            {isDarkLighting ? (
              <Moon className="w-3.5 h-3.5 text-indigo-300" />
            ) : (
              <Sun className="w-3.5 h-3.5 text-amber-300" />
            )}
            <span>Lighting: {activePresetLabel}</span>
          </button>

          {/* Audio Mute */}
          <button
            type="button"
            onClick={() => setIsMuted(!isMuted)}
            className="p-2 min-h-[36px] bg-slate-900/85 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg backdrop-blur-sm transition-colors"
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          </button>

          {/* Fullscreen */}
          <button
            type="button"
            onClick={handleToggleFullscreen}
            className="p-2 min-h-[36px] bg-slate-900/85 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg backdrop-blur-sm transition-colors"
            title="Toggle Fullscreen"
          >
            {isFullscreen ? <Minimize2 className="w-4 h-4" /> : <Maximize2 className="w-4 h-4" />}
          </button>
        </div>
      </div>

      {/* Hydrating imported scene assets */}
      {assetsLoading && !engineError && (
        <div className="absolute inset-0 z-30 bg-slate-950/85 flex flex-col items-center justify-center p-6 text-center gap-3">
          <span className="w-8 h-8 rounded-full border-2 border-slate-800 border-t-cyan-500 animate-spin" />
          <span className="text-xs font-mono text-slate-300">
            Loading imported scene assets...
          </span>
        </div>
      )}

      {/* Engine initialization / missing asset error state */}
      {engineError && (
        <div className="absolute inset-0 z-30 bg-slate-950/90 flex flex-col items-center justify-center p-6 text-center gap-2">
          <div className="px-3 py-1 bg-rose-500/20 border border-rose-500/40 text-rose-300 text-xs font-mono rounded">
            ASSET / ENGINE ERROR
          </div>
          <h3 className="text-sm font-bold text-white max-w-md">{engineError}</h3>
          <p className="text-xs text-slate-400 max-w-md">
            Import the required HTML character or environment assets before previewing this scene.
          </p>
        </div>
      )}

      {/* Stats overlay (Top Left below header) */}
      <div className="absolute top-14 left-3 pointer-events-none z-10 hidden md:flex items-center gap-2 bg-slate-950/70 border border-slate-800/80 px-2.5 py-1 rounded text-[11px] font-mono text-slate-400 backdrop-blur-sm">
        <Gauge className="w-3 h-3 text-cyan-400" />
        <span>{stats.fps} FPS</span>
        <span className="text-slate-700">•</span>
        <span>{stats.triangles.toLocaleString()} TRIS</span>
        <span className="text-slate-700">•</span>
        <span className="text-amber-400">{stats.activeCameraShot}</span>
        {(normalizedScene.characterAsset || normalizedScene.environmentAsset || normalizedScene.characterAssetIds?.length) && (
          <>
            <span className="text-slate-700">•</span>
            <span className="text-emerald-400">
              {[
                ...(normalizedScene.characterAssetIds && normalizedScene.characterAssetIds.length > 0
                  ? normalizedScene.characterAssetIds
                  : normalizedScene.characterAsset
                    ? [normalizedScene.characterAsset]
                    : []),
                normalizedScene.environmentAsset || normalizedScene.environmentAssetId,
              ]
                .filter(Boolean)
                .join(' + ')}
            </span>
          </>
        )}
      </div>

      {/* Special Scene Context Banner for Bedroom Awakening */}
      {scene.id.includes('bedroom') && currentTime >= 3.0 && (
        <div className="absolute top-14 right-3 pointer-events-none z-10 flex items-center gap-2 bg-amber-950/80 border border-amber-600/50 text-amber-200 px-3 py-1.5 rounded-lg text-xs shadow-xl backdrop-blur-sm">
          <Smartphone className="w-4 h-4 text-amber-400" />
          <span>Incoming Call: Phone Ringing & Vibrating... Character waking up</span>
        </div>
      )}

      {/* Unified Bottom Control Dock (Lighting drawer + Playback + Render & Download Video) */}
      <div
        className={`absolute bottom-3 left-1/2 -translate-x-1/2 w-[96%] max-w-4xl z-20 transition-all duration-300 ${
          isDockCollapsed ? 'translate-y-[calc(100%-30px)]' : 'translate-y-0'
        }`}
      >
        {/* Collapse Toggle Tab */}
        <div className="flex justify-center -mb-2">
          <button
            type="button"
            onClick={() => setIsDockCollapsed(!isDockCollapsed)}
            className="flex items-center gap-1 px-3 py-1 bg-slate-900/95 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-slate-300 hover:text-white rounded-t-lg backdrop-blur-md shadow-lg transition-colors cursor-pointer"
          >
            {isDockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Show Controls</span>
                {isRendering && <span className="ml-1 text-cyan-400 font-mono">({renderProgress}%)</span>}
                {!isRendering && verifiedVideo && <span className="ml-1 text-emerald-400 font-mono">(Video Ready)</span>}
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Hide Controls</span>
              </>
            )}
          </button>
        </div>

        {/* Collapsible Lighting & Exposure Panel */}
        {showLightingPanel && !isDockCollapsed && (
          <div className="mb-2 bg-slate-900/95 border border-slate-700/80 rounded-xl p-3 shadow-2xl backdrop-blur-md flex flex-col gap-3 max-h-[45vh] overflow-y-auto">
            <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <SlidersHorizontal className="w-4 h-4 text-amber-400" />
                <span className="text-xs font-semibold text-white">Cinematic Lighting & Exposure Override</span>
                <span className="text-[11px] font-mono text-slate-400">
                  ({lightingConfig.mode === 'original' ? 'Original Env' : activePresetLabel})
                </span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  type="button"
                  onClick={handleResetLighting}
                  className="flex items-center gap-1 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-md text-xs font-medium transition-colors"
                  title="Restore imported environment's original lighting"
                >
                  <RotateCcw className="w-3.5 h-3.5" />
                  <span>Reset Lighting</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowLightingPanel(false)}
                  className="p-1 text-slate-400 hover:text-white rounded"
                  aria-label="Close lighting panel"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>

            {/* Preset Buttons */}
            <div className="flex flex-wrap items-center gap-1.5">
              {LIGHTING_PRESET_LIST.map((preset) => {
                const isActive = lightingConfig.preset === preset.id;
                return (
                  <button
                    key={preset.id}
                    type="button"
                    onClick={() => handleSelectLightingPreset(preset.id)}
                    title={preset.description}
                    className={`px-2.5 py-1.5 min-h-[34px] rounded-lg text-xs font-medium border transition-colors ${
                      isActive
                        ? preset.id === 'night' || preset.id === 'dark_cinematic'
                          ? 'bg-indigo-500/25 border-indigo-400 text-indigo-200'
                          : 'bg-amber-500/25 border-amber-400 text-amber-200'
                        : 'bg-slate-950/70 border-slate-800 text-slate-300 hover:bg-slate-800'
                    }`}
                  >
                    {preset.label}
                  </button>
                );
              })}
            </div>

            {/* Manual Intensity & Exposure Sliders */}
            <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-3 text-xs">
              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Brightness / Exposure</span>
                  <span className="font-mono text-amber-300">{lightingConfig.exposure.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0.15"
                  max="2.2"
                  step="0.02"
                  value={lightingConfig.exposure}
                  onChange={(e) => handleLightingSliderChange('exposure', parseFloat(e.target.value))}
                  className="w-full accent-amber-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Directional / Sun</span>
                  <span className="font-mono text-cyan-300">{lightingConfig.directionalIntensity.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="3.0"
                  step="0.05"
                  value={lightingConfig.directionalIntensity}
                  onChange={(e) => handleLightingSliderChange('directionalIntensity', parseFloat(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Ambient Light</span>
                  <span className="font-mono text-cyan-300">{lightingConfig.ambientIntensity.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2.5"
                  step="0.05"
                  value={lightingConfig.ambientIntensity}
                  onChange={(e) => handleLightingSliderChange('ambientIntensity', parseFloat(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Hemisphere Sky/Ground</span>
                  <span className="font-mono text-cyan-300">{lightingConfig.hemisphereIntensity.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2.5"
                  step="0.05"
                  value={lightingConfig.hemisphereIntensity}
                  onChange={(e) => handleLightingSliderChange('hemisphereIntensity', parseFloat(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Point & Interior Lights</span>
                  <span className="font-mono text-cyan-300">{lightingConfig.pointIntensity.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="3.0"
                  step="0.05"
                  value={lightingConfig.pointIntensity}
                  onChange={(e) => handleLightingSliderChange('pointIntensity', parseFloat(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1">
                <div className="flex justify-between text-slate-300">
                  <span>Environment Reflection</span>
                  <span className="font-mono text-cyan-300">{lightingConfig.environmentIntensity.toFixed(2)}</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="1.5"
                  step="0.02"
                  value={lightingConfig.environmentIntensity}
                  onChange={(e) => handleLightingSliderChange('environmentIntensity', parseFloat(e.target.value))}
                  className="w-full accent-cyan-400 cursor-pointer"
                />
              </label>

              <label className="flex flex-col gap-1 sm:col-span-2">
                <div className="flex justify-between text-slate-300">
                  <span>Imported Asset Lights Dimmer</span>
                  <span className="font-mono text-emerald-300">{lightingConfig.importedLightsScale.toFixed(2)}x</span>
                </div>
                <input
                  type="range"
                  min="0"
                  max="2.0"
                  step="0.05"
                  value={lightingConfig.importedLightsScale}
                  onChange={(e) => handleLightingSliderChange('importedLightsScale', parseFloat(e.target.value))}
                  className="w-full accent-emerald-400 cursor-pointer"
                />
              </label>
            </div>
          </div>
        )}

        {/* Main Dock Surface */}
        <div className="bg-slate-900/95 border border-slate-800 rounded-xl p-3 shadow-2xl backdrop-blur-md flex flex-col gap-2.5">
          {/* Timeline Scrubber */}
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-cyan-400 w-14 text-right font-medium shrink-0">
              {formatTimecode(currentTime)}
            </span>
            <input
              type="range"
              min="0"
              max={scene.duration}
              step="0.01"
              value={currentTime}
              onChange={handleSeek}
              className="w-full h-1.5 bg-slate-800 rounded-lg appearance-none cursor-pointer accent-cyan-500 hover:accent-cyan-400"
            />
            <span className="text-xs font-mono text-slate-500 w-14 font-medium shrink-0">
              {formatTimecode(scene.duration)}
            </span>
          </div>

          {/* Playback + Camera Shots Row */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
            {/* Playback Transport Buttons */}
            <div className="flex items-center gap-1.5">
              <button
                type="button"
                onClick={handleRestart}
                className="p-2 min-h-[36px] text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
                title="Restart (0:00)"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                type="button"
                onClick={handleTogglePlay}
                className="p-2 min-h-[36px] bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg shadow-md transition-all active:scale-95"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              </button>

              {/* Playback Speed Controls */}
              <div className="flex items-center bg-slate-950/80 rounded-lg p-0.5 border border-slate-800 text-[11px] font-mono ml-1">
                {[0.5, 1.0, 2.0].map((spd) => (
                  <button
                    key={spd}
                    type="button"
                    onClick={() => handleSpeedChange(spd)}
                    className={`px-2 py-1 rounded transition-colors ${
                      playbackSpeed === spd
                        ? 'bg-cyan-500/20 text-cyan-400 font-semibold'
                        : 'text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {spd}x
                  </button>
                ))}
              </div>
            </div>

            {/* Camera Shot Selector */}
            {scene.camera.shots && scene.camera.shots.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto max-w-full sm:max-w-md py-0.5 no-scrollbar">
                <span className="text-[10px] uppercase font-semibold text-slate-500 flex items-center gap-1 mr-1 shrink-0">
                  <Camera className="w-3 h-3" /> Shots:
                </span>
                {scene.camera.shots.map((shot, idx) => (
                  <button
                    key={shot.name}
                    type="button"
                    onClick={() => handleShotSelect(idx, shot.name)}
                    className={`px-2.5 py-1 rounded-md text-[11px] whitespace-nowrap transition-all ${
                      stats.activeCameraShot === shot.name
                        ? 'bg-amber-500/20 text-amber-300 border border-amber-500/40 font-medium'
                        : 'bg-slate-800/60 text-slate-400 hover:text-slate-200 hover:bg-slate-800'
                    }`}
                  >
                    {shot.name.split('-')[0].trim()}
                  </button>
                ))}
              </div>
            )}
          </div>

          {/* Direct Video Render & Download Controls Strip */}
          <div className="flex flex-col gap-2 pt-2 border-t border-slate-800/80">
            <div className="flex flex-wrap items-center justify-between gap-2">
              {/* Format & Aspect Ratio */}
              <div className="flex flex-wrap items-center gap-2">
                <div className="flex items-center bg-slate-950/90 rounded-lg p-0.5 border border-slate-800 text-[11px] font-mono">
                  {(['mp4', 'webm'] as const).map((fmt) => (
                    <button
                      key={fmt}
                      type="button"
                      disabled={isRendering}
                      onClick={() => setRecordFormat(fmt)}
                      className={`px-2.5 py-1 min-h-[30px] rounded transition-colors uppercase ${
                        recordFormat === fmt
                          ? 'bg-rose-500/25 text-rose-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      } disabled:opacity-50`}
                    >
                      {fmt}
                    </button>
                  ))}
                </div>

                <div className="flex items-center bg-slate-950/90 rounded-lg p-0.5 border border-slate-800 text-[11px] font-mono">
                  {(['16:9', '9:16', '1:1'] as const).map((ar) => (
                    <button
                      key={ar}
                      type="button"
                      disabled={isRendering}
                      onClick={() => setRecordAspectRatio(ar)}
                      className={`px-2 py-1 min-h-[30px] rounded transition-colors ${
                        recordAspectRatio === ar
                          ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                          : 'text-slate-400 hover:text-slate-200'
                      } disabled:opacity-50`}
                    >
                      {ar}
                    </button>
                  ))}
                </div>

                <button
                  type="button"
                  onClick={() => setShowLightingPanel((p) => !p)}
                  className="flex items-center gap-1 px-2.5 py-1.5 min-h-[34px] bg-slate-800/80 hover:bg-slate-800 border border-slate-700 text-slate-200 rounded-lg text-xs font-medium transition-colors"
                >
                  <SlidersHorizontal className="w-3.5 h-3.5 text-amber-300" />
                  <span>Lighting</span>
                </button>
              </div>

              {/* Render Video + Accessible Download Video Action Buttons */}
              <div className="flex flex-wrap items-center gap-2 w-full sm:w-auto justify-end">
                <button
                  type="button"
                  onClick={() => void handleStartRender()}
                  disabled={isRendering || assetsLoading}
                  className="flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-semibold shadow-md transition-all active:scale-95 disabled:opacity-50 disabled:cursor-not-allowed"
                >
                  {isRendering ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5 animate-spin" />
                      <span>Rendering {renderProgress}%</span>
                    </>
                  ) : renderError ? (
                    <>
                      <RefreshCw className="w-3.5 h-3.5" />
                      <span>Retry Render</span>
                    </>
                  ) : (
                    <>
                      <Video className="w-3.5 h-3.5" />
                      <span>Render Video</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() => void handleDownloadVideo()}
                  disabled={isRendering || !verifiedVideo}
                  className={`flex-1 sm:flex-initial flex items-center justify-center gap-1.5 px-3.5 py-2 min-h-[38px] rounded-lg text-xs font-semibold shadow-md transition-all ${
                    !isRendering && verifiedVideo
                      ? 'bg-emerald-600 hover:bg-emerald-500 text-white active:scale-95 cursor-pointer'
                      : 'bg-slate-800 text-slate-500 border border-slate-700/70 cursor-not-allowed opacity-70'
                  }`}
                  title={
                    verifiedVideo
                      ? `Download ${verifiedVideo.fileName}`
                      : 'Render video first to enable download'
                  }
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download Video</span>
                </button>

                {verifiedVideo && !isRendering && (
                  <button
                    type="button"
                    onClick={() => setShowVideoPlayerModal(true)}
                    className="p-2 min-h-[38px] bg-slate-800 hover:bg-slate-700 border border-slate-700 text-slate-200 rounded-lg text-xs transition-colors"
                    title="Preview Rendered Video"
                  >
                    <Film className="w-4 h-4 text-cyan-300" />
                  </button>
                )}
              </div>
            </div>

            {/* Render Status, Progress Bar & Error Feedback */}
            {(isRendering || verifiedVideo || renderError || renderStatusText !== 'Ready to render') && (
              <div className="flex flex-col gap-1.5">
                {isRendering && (
                  <div className="w-full bg-slate-800 h-1.5 rounded-full overflow-hidden">
                    <div
                      className="bg-gradient-to-r from-rose-500 to-cyan-400 h-full transition-all duration-200"
                      style={{ width: `${renderProgress}%` }}
                    />
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px]">
                  {renderError ? (
                    <div className="flex items-center gap-1.5 text-rose-300 bg-rose-950/40 border border-rose-700/50 px-2.5 py-1 rounded-md w-full justify-between">
                      <span className="flex items-center gap-1.5">
                        <AlertCircle className="w-3.5 h-3.5 shrink-0" />
                        <span>{renderError}</span>
                      </span>
                      <button
                        type="button"
                        onClick={() => void handleStartRender()}
                        className="px-2 py-0.5 bg-rose-600 hover:bg-rose-500 text-white rounded text-[11px] font-medium shrink-0"
                      >
                        Retry
                      </button>
                    </div>
                  ) : (
                    <div className="flex flex-wrap items-center gap-2 text-slate-300 font-mono">
                      {verifiedVideo ? (
                        <CheckCircle2 className="w-3.5 h-3.5 text-emerald-400 shrink-0" />
                      ) : null}
                      <span>{renderStatusText}</span>
                      {verifiedVideo && (
                        <span className="text-slate-400 truncate max-w-[260px]">
                          • {verifiedVideo.fileName}
                        </span>
                      )}
                      {verifiedVideo?.fallbackReason && (
                        <span className="text-amber-300">({verifiedVideo.fallbackReason})</span>
                      )}
                      {lightingDirtySinceRender && verifiedVideo && (
                        <span className="text-amber-300">• Lighting changed — click Render Video to update export</span>
                      )}
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Rendered Video Playback & Mobile Safari Save Drawer */}
      {showVideoPlayerModal && verifiedVideo && (
        <div className="absolute inset-0 bg-slate-950/85 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-5 w-full max-w-lg shadow-2xl flex flex-col gap-3 text-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Film className="w-5 h-5 text-cyan-400" />
                <h3 className="text-sm font-bold text-white truncate max-w-[280px]">{verifiedVideo.fileName}</h3>
              </div>
              <button
                type="button"
                onClick={() => setShowVideoPlayerModal(false)}
                className="p-1.5 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {safariHint && (
              <div className="text-xs text-cyan-200 bg-cyan-950/50 border border-cyan-700/50 px-3 py-2 rounded-lg">
                {safariHint}
              </div>
            )}

            <div className="bg-slate-950 rounded-lg overflow-hidden border border-slate-800 aspect-video relative flex items-center justify-center">
              <video
                src={verifiedVideo.inlineUrl || verifiedVideo.url}
                controls
                playsInline
                autoPlay
                loop
                className="w-full h-full object-contain"
              />
            </div>

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2 text-[11px] font-mono text-slate-400 bg-slate-950/70 p-2.5 rounded-lg border border-slate-800">
              <div>Format: <span className="text-white uppercase">{verifiedVideo.format}</span></div>
              <div>Duration: <span className="text-white">{verifiedVideo.duration}s</span></div>
              <div>Size: <span className="text-white">{verifiedVideo.sizeFormatted}</span></div>
              <div>Ratio: <span className="text-white">{verifiedVideo.aspectRatio}</span></div>
            </div>

            <div className="flex flex-wrap gap-2">
              <a
                href={verifiedVideo.url}
                download={verifiedVideo.fileName}
                className="flex-1 flex items-center justify-center gap-2 py-2.5 px-4 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-xs font-semibold shadow-lg transition-all"
              >
                <Download className="w-4 h-4" />
                <span>Save Video ({verifiedVideo.fileName})</span>
              </a>
              <a
                href={verifiedVideo.inlineUrl || verifiedVideo.url}
                target="_blank"
                rel="noopener noreferrer"
                className="flex items-center justify-center gap-1.5 py-2.5 px-3 bg-slate-800 hover:bg-slate-700 text-slate-200 rounded-lg text-xs font-medium"
              >
                <span>Open Direct File</span>
              </a>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
