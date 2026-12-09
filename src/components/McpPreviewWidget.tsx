/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useRef, useState } from 'react';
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
  Sparkles,
  Layers,
  CheckCircle2,
  X,
  Smartphone,
} from 'lucide-react';
import type { SceneSpec } from '../types/scene';
import { SceneEngine, SceneEngineStats, type ImportedAssetsBundle } from '../engine/SceneEngine';
import { normalizeSceneSpec } from '../engine/sceneNormalization';
import { LiveInspectionEngine } from '../engine/LiveInspectionEngine';
import { LiveInspectionOverlay } from './LiveInspectionOverlay';
import { videoRecorder, VideoRecordingResult } from '../services/videoRecorder';
import { audioSynthesizer } from '../engine/audioSynthesizer';

interface McpPreviewWidgetProps {
  scene: SceneSpec;
  importedAssets?: ImportedAssetsBundle;
  assetsLoading?: boolean;
  assetLoadError?: string;
  isMcpEmbed?: boolean;
  onSceneChange?: (sceneId: string) => void;
}

export const McpPreviewWidget: React.FC<McpPreviewWidgetProps> = ({
  scene,
  importedAssets,
  assetsLoading = false,
  assetLoadError,
  isMcpEmbed = false,
}) => {
  const normalizedScene = React.useMemo(() => normalizeSceneSpec(scene), [scene]);
  const containerRef = useRef<HTMLDivElement>(null);
  const widgetRef = useRef<HTMLDivElement>(null);
  const engineRef = useRef<SceneEngine | null>(null);

  // UI state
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

  // Video recording modal & state
  const [isRecording, setIsRecording] = useState(false);
  const [recordProgress, setRecordProgress] = useState(0);
  const [recordingResult, setRecordingResult] = useState<VideoRecordingResult | null>(null);
  const [showVideoModal, setShowVideoModal] = useState(false);
  const [recordAspectRatio, setRecordAspectRatio] = useState<'16:9' | '9:16' | '1:1'>('16:9');
  const [recordFormat, setRecordFormat] = useState<'webm' | 'mp4'>('webm');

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

    // Listen for postMessage from parent iframe (ChatGPT host)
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
          handleStartRecording();
          break;
      }
    };

    window.addEventListener('message', handleParentMessage);

    // Subscribe to live server-side control_scene SSE commands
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

    // Check if launched with ?autoRecord=true&jobId=...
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
        handleStartRecording(params.get('jobId') || undefined);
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

  // Sync mute state
  useEffect(() => {
    audioSynthesizer.setMuted(isMuted);
  }, [isMuted]);

  // Handlers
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
      // Attempt native fullscreen if supported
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
            res
              .then(() => setIsFullscreen(true))
              .catch(() => {
                // If rejected (e.g. inside iframe without allow="fullscreen"), fallback to CSS fullscreen
                setIsFullscreen(true);
              });
          } else {
            setIsFullscreen(true);
          }
        } catch {
          setIsFullscreen(true);
        }
      } else {
        // Fallback for browsers like iOS Safari where Element.prototype.requestFullscreen does not exist
        setIsFullscreen(true);
      }
    } else {
      // Exit fullscreen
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
        } catch {
          // ignore
        }
      }
      setIsFullscreen(false);
    }

    setTimeout(() => {
      window.dispatchEvent(new Event('resize'));
    }, 120);
  };

  // Video recording handler
  const handleStartRecording = async (uploadJobId?: string) => {
    if (!engineRef.current) return;
    setIsRecording(true);
    setRecordProgress(0);
    setRecordingResult(null);
    setShowVideoModal(true);

    try {
      const result = await videoRecorder.recordScene(engineRef.current, scene.duration, {
        fps: 30,
        format: recordFormat,
        aspectRatio: recordAspectRatio,
        onProgress: (p) => setRecordProgress(p.percent),
      });

      setRecordingResult(result);

      if (uploadJobId) {
        await fetch(`/api/renders/${encodeURIComponent(uploadJobId)}/upload`, {
          method: 'POST',
          headers: {
            'Content-Type': result.blob.type || (result.format === 'mp4' ? 'video/mp4' : 'video/webm'),
          },
          body: result.blob,
        }).catch(() => {});
      }
    } catch (err: any) {
      console.error('Recording failed:', err);
    } finally {
      setIsRecording(false);
    }
  };

  // Time formatter (00:03.45)
  const formatTimecode = (sec: number) => {
    const m = Math.floor(sec / 60);
    const s = Math.floor(sec % 60);
    const ms = Math.floor((sec % 1) * 100);
    return `${String(m).padStart(2, '0')}:${String(s).padStart(2, '0')}.${String(ms).padStart(2, '0')}`;
  };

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

      {/* Top Header HUD (Minimal & sleek, zero center occlusion) */}
      <div className="absolute top-3 left-3 right-3 flex items-center justify-between pointer-events-none z-20">
        <div className="flex items-center gap-2 pointer-events-auto bg-slate-900/90 backdrop-blur-md px-3 py-1.5 rounded-lg border border-slate-800 shadow-xl">
          <div className="flex items-center gap-1.5 text-xs font-semibold text-emerald-400">
            <span className="w-2 h-2 rounded-full bg-emerald-500" />
            <span>MCP APP 3D PREVIEW</span>
          </div>
          <span className="text-slate-600">|</span>
          <span className="text-xs font-medium text-slate-200 truncate max-w-[200px] sm:max-w-[340px]">
            {scene.title}
          </span>
          {isMcpEmbed && (
            <span className="hidden sm:inline-block px-1.5 py-0.5 bg-blue-500/20 text-blue-400 text-[10px] rounded font-mono uppercase">
              ChatGPT Embed
            </span>
          )}
        </div>

        {/* Top-Right Tools */}
        <div className="flex items-center gap-1.5 pointer-events-auto">
          {/* Audio Mute */}
          <button
            onClick={() => setIsMuted(!isMuted)}
            className="p-2 bg-slate-900/85 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg backdrop-blur-sm transition-colors"
            title={isMuted ? 'Unmute Audio' : 'Mute Audio'}
          >
            {isMuted ? <VolumeX className="w-4 h-4 text-rose-400" /> : <Volume2 className="w-4 h-4 text-emerald-400" />}
          </button>

          {/* Record Video Button */}
          <button
            onClick={() => handleStartRecording()}
            disabled={isRecording}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-xs font-medium shadow-lg transition-all active:scale-95 disabled:opacity-50"
          >
            <Video className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Render Video</span>
          </button>

          {/* Fullscreen */}
          <button
            onClick={handleToggleFullscreen}
            className="p-2 bg-slate-900/85 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-white rounded-lg backdrop-blur-sm transition-colors"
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
        <div className="absolute top-14 right-3 pointer-events-none z-10 flex items-center gap-2 bg-amber-950/80 border border-amber-600/50 text-amber-200 px-3 py-1.5 rounded-lg text-xs shadow-xl animate-fade-in backdrop-blur-sm">
          <Smartphone className="w-4 h-4 text-amber-400 animate-bounce" />
          <span>Incoming Call: Phone Ringing & Vibrating... Character waking up</span>
        </div>
      )}

      {/* Unified Bottom Control Dock (Following threejs skill: bottom center, collapsible, zero center occlusion) */}
      <div className={`absolute bottom-3 left-1/2 -translate-x-1/2 w-[95%] max-w-3xl z-20 transition-all duration-300 ${
        isDockCollapsed ? 'translate-y-[calc(100%-28px)]' : 'translate-y-0'
      }`}>
        {/* Collapse Toggle Tab */}
        <div className="flex justify-center -mb-2">
          <button
            onClick={() => setIsDockCollapsed(!isDockCollapsed)}
            className="flex items-center gap-1 px-3 py-1 bg-slate-900/90 hover:bg-slate-800 border border-slate-800 text-[11px] font-medium text-slate-400 hover:text-slate-200 rounded-t-lg backdrop-blur-md shadow-lg transition-colors cursor-pointer"
          >
            {isDockCollapsed ? (
              <>
                <ChevronUp className="w-3.5 h-3.5" />
                <span>Show Controls (H)</span>
              </>
            ) : (
              <>
                <ChevronDown className="w-3.5 h-3.5" />
                <span>Hide Controls</span>
              </>
            )}
          </button>
        </div>

        {/* Main Dock Surface */}
        <div className="bg-slate-900/95 border border-slate-800 rounded-xl p-3 shadow-2xl backdrop-blur-md flex flex-col gap-2.5">
          {/* Timeline Scrubber */}
          <div className="flex items-center gap-3">
            <span className="text-xs font-mono text-cyan-400 w-16 text-right font-medium">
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
            <span className="text-xs font-mono text-slate-500 w-16 font-medium">
              {formatTimecode(scene.duration)}
            </span>
          </div>

          {/* Lower Control Bar */}
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1 border-t border-slate-800/80">
            {/* Playback Transport Buttons */}
            <div className="flex items-center gap-1.5">
              <button
                onClick={handleRestart}
                className="p-1.5 text-slate-400 hover:text-white hover:bg-slate-800 rounded-lg transition-colors"
                title="Restart (0:00)"
              >
                <RotateCcw className="w-4 h-4" />
              </button>
              <button
                onClick={handleTogglePlay}
                className="p-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg shadow-md transition-all active:scale-95"
                title={isPlaying ? 'Pause' : 'Play'}
              >
                {isPlaying ? <Pause className="w-4 h-4" /> : <Play className="w-4 h-4 fill-current" />}
              </button>

              {/* Playback Speed Pill */}
              <div className="flex items-center bg-slate-950/80 rounded-lg p-0.5 border border-slate-800 text-[11px] font-mono ml-1">
                {[0.5, 1.0, 2.0].map((spd) => (
                  <button
                    key={spd}
                    onClick={() => handleSpeedChange(spd)}
                    className={`px-2 py-0.5 rounded transition-colors ${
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

            {/* Camera Shot Director Pills */}
            {scene.camera.shots && scene.camera.shots.length > 0 && (
              <div className="flex items-center gap-1 overflow-x-auto max-w-[280px] sm:max-w-md py-0.5 no-scrollbar">
                <span className="text-[10px] uppercase font-semibold text-slate-500 flex items-center gap-1 mr-1">
                  <Camera className="w-3 h-3" /> Shots:
                </span>
                {scene.camera.shots.map((shot, idx) => (
                  <button
                    key={shot.name}
                    onClick={() => handleShotSelect(idx, shot.name)}
                    className={`px-2 py-1 rounded-md text-[11px] whitespace-nowrap transition-all ${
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
        </div>
      </div>

      {/* Video Export Modal / Live Rendering Pipeline */}
      {showVideoModal && (
        <div className="absolute inset-0 bg-slate-950/80 backdrop-blur-md z-50 flex items-center justify-center p-4">
          <div className="bg-slate-900 border border-slate-800 rounded-2xl p-6 w-full max-w-md shadow-2xl flex flex-col gap-4 text-slate-100">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Film className="w-5 h-5 text-rose-400" />
                <h3 className="text-base font-bold text-white">Three.js Video Recording Pipeline</h3>
              </div>
              <button
                onClick={() => setShowVideoModal(false)}
                className="p-1 text-slate-400 hover:text-white rounded-lg"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {isRecording ? (
              <div className="flex flex-col items-center py-6 gap-3">
                <div className="relative w-16 h-16 flex items-center justify-center">
                  <span className="w-16 h-16 rounded-full border-4 border-slate-800 border-t-rose-500 animate-spin absolute" />
                  <span className="text-xs font-mono font-bold">{recordProgress}%</span>
                </div>
                <div className="text-center">
                  <p className="text-sm font-semibold text-slate-200">Capturing Canvas Animation</p>
                  <p className="text-xs text-slate-400">
                    Recording deterministic frames with Web Audio sync ({scene.duration}s)...
                  </p>
                </div>
                <div className="w-full bg-slate-800 h-2 rounded-full overflow-hidden mt-2">
                  <div
                    className="bg-rose-500 h-full transition-all duration-200"
                    style={{ width: `${recordProgress}%` }}
                  />
                </div>
              </div>
            ) : recordingResult ? (
              <div className="flex flex-col gap-3">
                <div className="flex items-center gap-2 text-emerald-400 text-xs font-medium bg-emerald-950/40 border border-emerald-800/60 p-2.5 rounded-lg">
                  <CheckCircle2 className="w-4 h-4 flex-shrink-0" />
                  <span>Video successfully rendered and ready for playback or download!</span>
                </div>

                {recordingResult.fallbackReason && (
                  <div className="text-amber-300 text-[11px] bg-amber-950/40 border border-amber-700/50 p-2 rounded-lg">
                    {recordingResult.fallbackReason}
                  </div>
                )}

                <div className="bg-slate-950 rounded-lg overflow-hidden border border-slate-800 aspect-video relative flex items-center justify-center">
                  <video
                    src={recordingResult.url}
                    controls
                    autoPlay
                    loop
                    className="w-full h-full object-contain"
                  />
                </div>

                <div className="grid grid-cols-2 gap-2 text-xs font-mono text-slate-400 bg-slate-950/60 p-2.5 rounded-lg border border-slate-800">
                  <div>Format: <span className="text-white">{recordingResult.format.toUpperCase()}</span></div>
                  <div>Duration: <span className="text-white">{recordingResult.duration}s</span></div>
                  <div>Size: <span className="text-white">{recordingResult.sizeFormatted}</span></div>
                  <div>Ratio: <span className="text-white">{recordingResult.aspectRatio}</span></div>
                </div>

                <a
                  href={recordingResult.url}
                  download={recordingResult.fileName}
                  className="flex items-center justify-center gap-2 w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-lg text-sm font-semibold shadow-lg transition-all"
                >
                  <Download className="w-4 h-4" />
                  <span>Download Video ({recordingResult.fileName})</span>
                </a>
              </div>
            ) : (
              <div className="flex flex-col gap-3">
                <p className="text-xs text-slate-300">
                  Select export settings to capture this real-time Three.js scene into an actual standalone video file:
                </p>

                {/* Aspect ratio */}
                <div>
                  <label className="text-xs text-slate-400 font-medium block mb-1.5">Aspect Ratio</label>
                  <div className="grid grid-cols-3 gap-2">
                    {[
                      { id: '16:9', label: '16:9 Landscape' },
                      { id: '9:16', label: '9:16 Vertical' },
                      { id: '1:1', label: '1:1 Square' },
                    ].map((opt) => (
                      <button
                        key={opt.id}
                        type="button"
                        onClick={() => setRecordAspectRatio(opt.id as any)}
                        className={`p-2 rounded-lg text-xs font-medium border text-center transition-all ${
                          recordAspectRatio === opt.id
                            ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                            : 'bg-slate-800/40 border-slate-700 text-slate-400 hover:bg-slate-800'
                        }`}
                      >
                        {opt.label}
                      </button>
                    ))}
                  </div>
                </div>

                {/* Video format */}
                <div>
                  <label className="text-xs text-slate-400 font-medium block mb-1.5">Codec / Container</label>
                  <div className="grid grid-cols-2 gap-2">
                    {[
                      { id: 'webm', label: 'WebM (VP9/Opus, Universal)' },
                      { id: 'mp4', label: 'MP4 (H.264/AAC)' },
                    ].map((fmt) => (
                      <button
                        key={fmt.id}
                        type="button"
                        onClick={() => setRecordFormat(fmt.id as any)}
                        className={`p-2 rounded-lg text-xs font-medium border text-center transition-all ${
                          recordFormat === fmt.id
                            ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                            : 'bg-slate-800/40 border-slate-700 text-slate-400 hover:bg-slate-800'
                        }`}
                      >
                        {fmt.label}
                      </button>
                    ))}
                  </div>
                </div>

                <button
                  onClick={() => handleStartRecording()}
                  className="mt-2 flex items-center justify-center gap-2 w-full py-2.5 bg-rose-600 hover:bg-rose-500 text-white rounded-lg text-sm font-semibold shadow-lg transition-all"
                >
                  <Video className="w-4 h-4" />
                  <span>Start Video Render ({scene.duration}s @ 30 FPS)</span>
                </button>
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
};
