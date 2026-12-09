/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  Play,
  Pause,
  RotateCcw,
  Volume2,
  VolumeX,
  Maximize2,
  Minimize2,
  BookmarkCheck,
  Download,
  ChevronDown,
  AlertTriangle,
  Film,
  FileCode2,
  FileArchive,
  Globe,
  Code2,
  CheckCircle2,
  Loader2,
} from 'lucide-react';
import type { AspectRatio, PreviewSession, SavedSceneSnapshot, SavedVideoRecord } from '../types/preview';

interface SandboxPreviewWidgetProps {
  previewSession?: PreviewSession | null;
  savedScene?: SavedSceneSnapshot | null;
  supportedVideoFormats?: ('mp4' | 'webm')[];
  isMcpEmbed?: boolean;
  onPreviewUpdated?: (session: PreviewSession) => void;
  onSavedSceneCreated?: (savedScene: SavedSceneSnapshot, message: string) => void;
  onOpenSubmitModal?: () => void;
}

function formatClock(seconds: number): string {
  const safe = Number.isFinite(seconds) && seconds > 0 ? seconds : 0;
  const mins = Math.floor(safe / 60);
  const secs = Math.floor(safe % 60);
  return `${String(mins).padStart(2, '0')}:${String(secs).padStart(2, '0')}`;
}

function triggerFileDownload(url: string, filename?: string) {
  const a = document.createElement('a');
  a.href = url;
  if (filename) a.download = filename;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const SandboxPreviewWidget: React.FC<SandboxPreviewWidgetProps> = ({
  previewSession,
  savedScene,
  supportedVideoFormats = ['mp4', 'webm'],
  isMcpEmbed = false,
  onPreviewUpdated,
  onSavedSceneCreated,
  onOpenSubmitModal,
}) => {
  const stageWrapperRef = useRef<HTMLDivElement>(null);
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const pendingThumbResolverRef = useRef<((thumb: string | null) => void) | null>(null);
  const latestThumbRef = useRef<string | null>(null);
  const autoRecordTriggeredRef = useRef<boolean>(false);

  const activeTargetId = previewSession?.previewId || savedScene?.id || '';
  const activeRevision = previewSession ? previewSession.revision : 1;
  const activeTitle = previewSession?.title || savedScene?.title || '';
  const activeFormat = previewSession?.codeFormat || savedScene?.codeFormat || 'js';
  const activeAssets = previewSession?.assets || savedScene?.assets || [];
  const activeMetadata = previewSession?.metadata || savedScene?.metadata || {};
  const sessionKey = previewSession
    ? `${previewSession.previewId}:${previewSession.revision}`
    : savedScene
      ? `saved:${savedScene.id}`
      : '';

  const [sandboxHtml, setSandboxHtml] = useState<string>('');
  const [sandboxLoading, setSandboxLoading] = useState<boolean>(false);
  const [previewReady, setPreviewReady] = useState<boolean>(false);
  const [sandboxError, setSandboxError] = useState<string | null>(null);

  const [isPlaying, setIsPlaying] = useState<boolean>(true);
  const [currentTime, setCurrentTime] = useState<number>(0);
  const [duration, setDuration] = useState<number>(Number(activeMetadata?.duration) || 10);
  const [speed, setSpeed] = useState<number>(1);
  const [muted, setMuted] = useState<boolean>(false);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>(
    previewSession?.aspectRatio || savedScene?.aspectRatio || '16:9'
  );
  const [isFullscreen, setIsFullscreen] = useState<boolean>(false);

  const [saving, setSaving] = useState<boolean>(false);
  const [saveNotice, setSaveNotice] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  const [downloadMenuOpen, setDownloadMenuOpen] = useState<boolean>(false);
  const [recordingState, setRecordingState] = useState<'idle' | 'recording' | 'transcoding'>('idle');
  const [recordedVideo, setRecordedVideo] = useState<SavedVideoRecord | undefined>(
    previewSession?.videoAsset || savedScene?.videoAsset
  );
  const [downloadError, setDownloadError] = useState<string | null>(null);

  const prefersMp4 = useMemo(() => supportedVideoFormats.includes('mp4'), [supportedVideoFormats]);

  // Sync aspect ratio, video record, duration when switching scenes
  useEffect(() => {
    setAspectRatio(previewSession?.aspectRatio || savedScene?.aspectRatio || '16:9');
    setDuration(Number(previewSession?.metadata?.duration || savedScene?.metadata?.duration) || 10);
    setRecordedVideo(previewSession?.videoAsset || savedScene?.videoAsset);
    setSaveNotice(null);
    setDownloadError(null);
    setCurrentTime(0);
    setIsPlaying(true);
    autoRecordTriggeredRef.current = false;
  }, [activeTargetId, activeRevision, previewSession?.aspectRatio, savedScene?.aspectRatio]);

  // Fetch isolated sandbox HTML from server whenever sessionKey changes
  useEffect(() => {
    if (!activeTargetId || !sessionKey) {
      setSandboxHtml('');
      setPreviewReady(false);
      setSandboxError(null);
      return;
    }

    let cancelled = false;
    setSandboxLoading(true);
    setPreviewReady(false);
    setSandboxError(null);
    latestThumbRef.current = null;

    const endpoint = previewSession
      ? `/api/previews/${encodeURIComponent(previewSession.previewId)}/sandbox?rev=${previewSession.revision}`
      : `/api/saved-scenes/${encodeURIComponent(savedScene!.id)}/sandbox`;

    fetch(endpoint)
      .then(async (res) => {
        if (!res.ok) {
          const msg = await res.text().catch(() => '');
          throw new Error(msg || `Failed loading sandboxed scene (HTTP ${res.status}).`);
        }
        return res.text();
      })
      .then((html) => {
        if (!cancelled) {
          setSandboxHtml(html);
        }
      })
      .catch((err: any) => {
        if (!cancelled) {
          setSandboxError(err?.message || 'Failed loading sandbox HTML.');
        }
      })
      .finally(() => {
        if (!cancelled) {
          setSandboxLoading(false);
        }
      });

    return () => {
      cancelled = true;
    };
  }, [sessionKey, activeTargetId, previewSession?.previewId, previewSession?.revision, savedScene?.id]);

  // Subscribe to SSE updates when an active preview session is updated by ChatGPT via update_threejs_preview
  useEffect(() => {
    if (!previewSession?.previewId) return;
    const es = new EventSource(`/api/previews/${encodeURIComponent(previewSession.previewId)}/events`);
    es.onmessage = (evt) => {
      try {
        const msg = JSON.parse(evt.data);
        if (msg.type === 'preview_updated' && msg.revision && msg.revision !== previewSession.revision) {
          fetch(`/api/previews/${encodeURIComponent(previewSession.previewId)}`)
            .then((r) => (r.ok ? r.json() : null))
            .then((data) => {
              if (data?.preview && onPreviewUpdated) {
                onPreviewUpdated(data.preview);
              }
            })
            .catch(() => {});
        }
      } catch {
        // ignore keepalive/malformed
      }
    };
    return () => {
      es.close();
    };
  }, [previewSession?.previewId, previewSession?.revision, onPreviewUpdated]);

  // Handle sandbox postMessage events
  useEffect(() => {
    const onMessage = (evt: MessageEvent) => {
      const data = evt.data;
      if (!data || typeof data !== 'object' || data.source !== 'threejs-sandbox') return;
      if (data.sessionKey !== sessionKey) return;

      switch (data.type) {
        case 'PREVIEW_READY':
          setPreviewReady(true);
          setSandboxError(null);
          if (typeof data.duration === 'number' && data.duration > 0) {
            setDuration(data.duration);
          }
          break;

        case 'PREVIEW_ERROR':
          setPreviewReady(false);
          setSandboxError(String(data.message || 'Scene execution failed inside sandbox.'));
          if (previewSession?.previewId) {
            fetch(`/api/previews/${encodeURIComponent(previewSession.previewId)}/error`, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ message: data.message }),
            }).catch(() => {});
          }
          break;

        case 'PREVIEW_TICK':
          if (typeof data.currentTime === 'number') setCurrentTime(data.currentTime);
          if (typeof data.duration === 'number' && data.duration > 0) setDuration(data.duration);
          if (typeof data.isPlaying === 'boolean') setIsPlaying(data.isPlaying);
          break;

        case 'PREVIEW_THUMBNAIL':
          if (typeof data.dataUrl === 'string' && data.dataUrl.startsWith('data:image/')) {
            latestThumbRef.current = data.dataUrl;
          }
          if (pendingThumbResolverRef.current) {
            const resolve = pendingThumbResolverRef.current;
            pendingThumbResolverRef.current = null;
            resolve(typeof data.dataUrl === 'string' ? data.dataUrl : latestThumbRef.current);
          }
          break;

        case 'RECORDING_ERROR':
          setRecordingState('idle');
          setDownloadError(String(data.message || 'Browser video capture failed.'));
          break;

        case 'RECORDING_COMPLETE': {
          const buf = data.buffer as ArrayBuffer | undefined;
          const mimeType = typeof data.mimeType === 'string' ? data.mimeType : 'video/webm';
          if (!buf || buf.byteLength === 0 || !activeTargetId) {
            setRecordingState('idle');
            setDownloadError('Captured video contained zero bytes.');
            return;
          }
          setRecordingState('transcoding');
          const outFormat = prefersMp4 ? 'mp4' : 'webm';
          fetch(`/api/videos/upload?targetId=${encodeURIComponent(activeTargetId)}&format=${outFormat}`, {
            method: 'POST',
            headers: { 'Content-Type': mimeType },
            body: buf,
          })
            .then(async (res) => {
              const body = await res.json().catch(() => ({}));
              if (!res.ok || !body.video) {
                throw new Error(body.error || 'Video upload/transcode failed.');
              }
              setRecordedVideo(body.video);
              triggerFileDownload(body.video.url, body.video.filename);
            })
            .catch((err: any) => {
              setDownloadError(err?.message || 'Failed finalizing video export.');
            })
            .finally(() => {
              setRecordingState('idle');
            });
          break;
        }
      }
    };

    window.addEventListener('message', onMessage);
    return () => window.removeEventListener('message', onMessage);
  }, [sessionKey, activeTargetId, prefersMp4, previewSession?.previewId]);

  // Honor ?autoRecord=mp4|webm query parameter once ready
  useEffect(() => {
    if (!previewReady || autoRecordTriggeredRef.current || !activeTargetId) return;
    const params = new URLSearchParams(window.location.search);
    const autoRec = params.get('autoRecord');
    if (autoRec === 'mp4' || autoRec === 'webm') {
      autoRecordTriggeredRef.current = true;
      handleStartVideoExport();
    }
  }, [previewReady, activeTargetId]);

  useEffect(() => {
    const onFsChange = () => {
      setIsFullscreen(Boolean(document.fullscreenElement));
    };
    document.addEventListener('fullscreenchange', onFsChange);
    return () => document.removeEventListener('fullscreenchange', onFsChange);
  }, []);

  const sendCommand = (msg: Record<string, unknown>) => {
    const win = iframeRef.current?.contentWindow;
    if (win) {
      win.postMessage(msg, '*');
    }
  };

  const handlePlayPause = () => {
    const next = !isPlaying;
    setIsPlaying(next);
    sendCommand({ type: next ? 'PLAY' : 'PAUSE' });
  };

  const handleRestart = () => {
    setIsPlaying(true);
    setCurrentTime(0);
    sendCommand({ type: 'RESTART' });
  };

  const handleSeek = (timeSec: number) => {
    setCurrentTime(timeSec);
    sendCommand({ type: 'SEEK', time: timeSec });
  };

  const handleSpeedChange = (nextSpeed: number) => {
    setSpeed(nextSpeed);
    sendCommand({ type: 'SET_SPEED', speed: nextSpeed });
  };

  const handleToggleMute = () => {
    const nextMuted = !muted;
    setMuted(nextMuted);
    sendCommand({ type: 'SET_MUTED', muted: nextMuted });
  };

  const handleAspectRatioChange = (nextRatio: AspectRatio) => {
    setAspectRatio(nextRatio);
    if (previewSession?.previewId) {
      fetch(`/api/previews/${encodeURIComponent(previewSession.previewId)}`, {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ aspectRatio: nextRatio }),
      })
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.preview && onPreviewUpdated) {
            onPreviewUpdated(d.preview);
          }
        })
        .catch(() => {});
    }
  };

  const handleToggleFullscreen = async () => {
    try {
      if (!document.fullscreenElement && stageWrapperRef.current) {
        await stageWrapperRef.current.requestFullscreen();
      } else if (document.fullscreenElement) {
        await document.exitFullscreen();
      }
    } catch {
      // Fullscreen unavailable in nested sandbox
    }
  };

  const captureThumbnailFromSandbox = (): Promise<string | null> => {
    return new Promise((resolve) => {
      if (!iframeRef.current?.contentWindow) {
        resolve(latestThumbRef.current);
        return;
      }
      const timer = setTimeout(() => {
        if (pendingThumbResolverRef.current) {
          pendingThumbResolverRef.current = null;
          resolve(latestThumbRef.current);
        }
      }, 450);

      pendingThumbResolverRef.current = (url) => {
        clearTimeout(timer);
        resolve(url || latestThumbRef.current);
      };
      sendCommand({ type: 'CAPTURE_THUMBNAIL', requestId: Date.now() });
    });
  };

  const handleSaveScene = async () => {
    if (!activeTargetId || saving) return;
    setSaving(true);
    setSaveNotice(null);

    try {
      const thumbnailDataUrl = await captureThumbnailFromSandbox();
      let targetPreviewId = previewSession?.previewId;

      if (!targetPreviewId && savedScene) {
        const openRes = await fetch(`/api/saved-scenes/${encodeURIComponent(savedScene.id)}/open`, {
          method: 'POST',
        });
        const openData = await openRes.json().catch(() => ({}));
        if (!openRes.ok || !openData?.previewSession?.previewId) {
          throw new Error(openData.error || 'Failed preparing scene snapshot.');
        }
        targetPreviewId = openData.previewSession.previewId;
      }

      const res = await fetch('/api/saved-scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          previewId: targetPreviewId,
          thumbnailDataUrl,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.savedScene) {
        throw new Error(data.error || 'Failed saving scene snapshot.');
      }

      const msgText = `${data.message || `Scene ${data.savedScene.sceneNumber} Saved Successfully`} — ${data.savedScene.title}`;
      setSaveNotice({ type: 'success', text: msgText });
      if (onSavedSceneCreated) {
        onSavedSceneCreated(data.savedScene, msgText);
      }
    } catch (err: any) {
      setSaveNotice({
        type: 'error',
        text: err?.message || 'Could not save scene snapshot.',
      });
    } finally {
      setSaving(false);
    }
  };

  const handleDownloadFormat = (format: 'html' | 'source' | 'zip') => {
    setDownloadMenuOpen(false);
    setDownloadError(null);
    if (!activeTargetId) return;
    triggerFileDownload(`/api/export/${encodeURIComponent(activeTargetId)}?format=${format}`);
  };

  const handleStartVideoExport = () => {
    setDownloadMenuOpen(false);
    setDownloadError(null);
    if (!activeTargetId) return;

    if (recordedVideo) {
      triggerFileDownload(recordedVideo.url, recordedVideo.filename);
      return;
    }

    if (!previewReady) {
      setDownloadError('Wait for the Three.js WebGL preview to finish initializing before capturing video.');
      return;
    }

    const captureMs = Math.round(Math.min(Math.max(duration || 6, 3), 20) * 1000);
    setRecordingState('recording');
    sendCommand({ type: 'RESTART' });
    sendCommand({ type: 'START_RECORDING', fps: 30, durationMs: captureMs });
  };

  const handleStopRecordingEarly = () => {
    sendCommand({ type: 'STOP_RECORDING' });
  };

  // Close download menu on outside click
  useEffect(() => {
    if (!downloadMenuOpen) return;
    const onDocClick = () => setDownloadMenuOpen(false);
    const id = setTimeout(() => document.addEventListener('click', onDocClick), 0);
    return () => {
      clearTimeout(id);
      document.removeEventListener('click', onDocClick);
    };
  }, [downloadMenuOpen]);

  // Empty Onboarding State (never synthesizes or fakes a Three.js scene)
  if (!activeTargetId) {
    return (
      <div className="flex flex-col items-center justify-center h-full w-full bg-[#090b10] px-6 text-center">
        <div className="max-w-lg border border-[#1e2433] bg-[#111520] rounded-xl p-8 flex flex-col items-center gap-4">
          <div className="w-12 h-12 rounded-lg bg-[#0d1422] border border-[#1e2433] flex items-center justify-center text-cyan-400">
            <Code2 className="w-6 h-6" />
          </div>
          <div className="space-y-1.5">
            <h2 className="text-lg font-semibold text-slate-50 tracking-tight">
              No Three.js Scene Active
            </h2>
            <p className="text-sm text-slate-400 leading-relaxed">
              Send Three.js HTML or JavaScript code and uploaded assets from ChatGPT via{' '}
              <code className="font-mono text-cyan-300 text-xs">preview_threejs_scene</code>, or paste code directly to preview it in the isolated WebGL sandbox.
            </p>
          </div>
          {onOpenSubmitModal && (
            <button
              onClick={onOpenSubmitModal}
              className="mt-2 inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-sm whitespace-nowrap shrink-0 transition-colors"
            >
              <Code2 className="w-4 h-4" />
              <span>Submit Scene Code</span>
            </button>
          )}
        </div>
      </div>
    );
  }

  const aspectFrameClass =
    aspectRatio === '9:16'
      ? 'h-full max-h-full aspect-[9/16] max-w-full'
      : aspectRatio === '1:1'
        ? 'h-full max-h-full aspect-square max-w-full'
        : 'w-full max-w-full aspect-video max-h-full';

  return (
    <div
      ref={stageWrapperRef}
      className="flex flex-col h-full w-full bg-[#090b10] text-slate-100 overflow-hidden"
    >
      {/* Top Scene Metadata & Action Bar */}
      <div className="h-12 border-b border-[#1e2433] bg-[#111520] px-4 flex items-center justify-between gap-3 flex-shrink-0">
        <div className="min-w-0 flex items-center gap-3">
          <h2 className="text-sm font-semibold text-slate-50 truncate">
            {savedScene ? `Scene ${savedScene.sceneNumber} — ${activeTitle}` : activeTitle}
          </h2>
          <span className="hidden md:inline text-xs text-slate-400 font-mono whitespace-nowrap">
            {previewSession ? `Rev ${previewSession.revision}` : 'Saved Snapshot'}
            {' · '}
            {activeFormat.toUpperCase()}
            {' · '}
            {aspectRatio}
            {' · '}
            {activeAssets.length} asset{activeAssets.length === 1 ? '' : 's'}
          </span>
        </div>

        <div className="flex items-center gap-2 shrink-0">
          {/* Save Scene CTA */}
          <button
            onClick={handleSaveScene}
            disabled={saving || Boolean(sandboxError)}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-emerald-500 hover:bg-emerald-400 disabled:bg-slate-800 disabled:text-slate-500 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
          >
            {saving ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <BookmarkCheck className="w-3.5 h-3.5" />}
            <span>{savedScene && !previewSession ? 'Save as New Scene' : 'Save Scene'}</span>
          </button>

          {/* Download Dropdown */}
          <div className="relative" onClick={(e) => e.stopPropagation()}>
            <button
              onClick={() => setDownloadMenuOpen((o) => !o)}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] text-slate-100 font-medium text-xs whitespace-nowrap shrink-0 transition-colors"
            >
              <Download className="w-3.5 h-3.5 text-cyan-400" />
              <span>Download</span>
              <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
            </button>

            {downloadMenuOpen && (
              <div className="absolute right-0 mt-1.5 w-60 rounded-xl bg-[#111520] border border-[#2a3349] shadow-2xl py-1.5 z-50">
                <button
                  onClick={() => handleDownloadFormat('html')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#1a2133] flex items-start gap-2.5 transition-colors"
                >
                  <Globe className="w-4 h-4 text-cyan-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">Standalone HTML</div>
                    <div className="text-[11px] text-slate-400">Self-contained .html with bundled assets</div>
                  </div>
                </button>

                <button
                  onClick={() => handleDownloadFormat('source')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#1a2133] flex items-start gap-2.5 transition-colors"
                >
                  <FileCode2 className="w-4 h-4 text-emerald-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">Three.js Source</div>
                    <div className="text-[11px] text-slate-400">Exact submitted .{activeFormat} code</div>
                  </div>
                </button>

                <button
                  onClick={() => handleDownloadFormat('zip')}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#1a2133] flex items-start gap-2.5 transition-colors"
                >
                  <FileArchive className="w-4 h-4 text-amber-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">ZIP Package</div>
                    <div className="text-[11px] text-slate-400">HTML, scene.js, assets/ &amp; README</div>
                  </div>
                </button>

                <div className="my-1 border-t border-[#1e2433]" />

                <button
                  onClick={handleStartVideoExport}
                  disabled={recordingState !== 'idle'}
                  className="w-full px-3.5 py-2 text-left hover:bg-[#1a2133] disabled:opacity-50 flex items-start gap-2.5 transition-colors"
                >
                  <Film className="w-4 h-4 text-purple-400 mt-0.5 shrink-0" />
                  <div>
                    <div className="text-xs font-semibold text-slate-100">
                      {recordedVideo
                        ? `Download Video (${recordedVideo.format.toUpperCase()})`
                        : `Record & Export Video (${prefersMp4 ? 'MP4' : 'WebM'})`}
                    </div>
                    <div className="text-[11px] text-slate-400">
                      {recordedVideo ? 'Saved capture ready' : 'Real browser WebGL capture'}
                    </div>
                  </div>
                </button>
              </div>
            )}
          </div>
        </div>
      </div>

      {/* Confirmation or Export Error Toast Row (non-blocking, keeps playback undisturbed) */}
      {(saveNotice || downloadError || recordingState !== 'idle') && (
        <div className="border-b border-[#1e2433] bg-[#0e121c] px-4 py-2 flex items-center justify-between gap-3 text-xs flex-shrink-0">
          {recordingState !== 'idle' ? (
            <div className="flex items-center gap-2 text-cyan-300">
              <Loader2 className="w-3.5 h-3.5 animate-spin shrink-0" />
              <span>
                {recordingState === 'recording'
                  ? 'Recording WebGL canvas frames…'
                  : `Encoding ${prefersMp4 ? 'MP4' : 'WebM'} video…`}
              </span>
              {recordingState === 'recording' && (
                <button
                  onClick={handleStopRecordingEarly}
                  className="ml-2 px-2 py-0.5 rounded bg-[#1e2433] hover:bg-[#2b344a] text-slate-200 font-medium"
                >
                  Stop Now
                </button>
              )}
            </div>
          ) : saveNotice ? (
            <div
              className={`flex items-center gap-2 ${
                saveNotice.type === 'success' ? 'text-emerald-300' : 'text-rose-300'
              }`}
            >
              {saveNotice.type === 'success' ? (
                <CheckCircle2 className="w-4 h-4 shrink-0" />
              ) : (
                <AlertTriangle className="w-4 h-4 shrink-0" />
              )}
              <span className="font-medium">{saveNotice.text}</span>
            </div>
          ) : (
            <div className="flex items-center gap-2 text-rose-300">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{downloadError}</span>
            </div>
          )}

          {(saveNotice || downloadError) && (
            <button
              onClick={() => {
                setSaveNotice(null);
                setDownloadError(null);
              }}
              className="text-slate-400 hover:text-slate-200 text-[11px] whitespace-nowrap shrink-0"
            >
              Dismiss
            </button>
          )}
        </div>
      )}

      {/* Central Aspect-Ratio Sandboxed Viewport Stage */}
      <div className="flex-1 min-h-0 flex items-center justify-center p-3 sm:p-5 bg-[#06080d] relative overflow-hidden">
        <div
          className={`relative ${aspectFrameClass} bg-[#090b10] border border-[#1e2433] rounded-lg overflow-hidden shadow-2xl flex items-center justify-center`}
        >
          {sandboxHtml && !sandboxError && (
            <iframe
              ref={iframeRef}
              key={sessionKey}
              title={activeTitle || 'Three.js Sandboxed Scene'}
              srcDoc={sandboxHtml}
              sandbox="allow-scripts"
              allow="autoplay; fullscreen"
              className="w-full h-full border-0 block"
            />
          )}

          {(sandboxLoading || (!previewReady && !sandboxError && sandboxHtml)) && (
            <div className="absolute inset-0 bg-[#090b10]/90 flex flex-col items-center justify-center gap-2.5 p-6 text-center pointer-events-none">
              <Loader2 className="w-6 h-6 text-cyan-400 animate-spin" />
              <div className="text-xs font-medium text-slate-300">
                Initializing Three.js scene in sandbox…
              </div>
            </div>
          )}

          {sandboxError && (
            <div className="absolute inset-0 bg-[#090b10] flex flex-col items-center justify-center gap-3 p-6 text-center">
              <div className="w-10 h-10 rounded-lg bg-rose-500/10 border border-rose-500/30 flex items-center justify-center text-rose-400">
                <AlertTriangle className="w-5 h-5" />
              </div>
              <div className="space-y-1 max-w-md">
                <h3 className="text-sm font-semibold text-rose-200">
                  Preview Failed to Render
                </h3>
                <p className="text-xs font-mono text-rose-300/90 break-words bg-[#111520] border border-[#242c3f] rounded-lg p-3">
                  {sandboxError}
                </p>
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Playback & Viewport Control Bar */}
      <div className="h-12 border-t border-[#1e2433] bg-[#111520] px-3 sm:px-4 flex items-center justify-between gap-3 flex-shrink-0">
        {/* Left: Transport + Timecode */}
        <div className="flex items-center gap-2 shrink-0">
          <button
            onClick={handlePlayPause}
            aria-label={isPlaying ? 'Pause' : 'Play'}
            className="w-8 h-8 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] flex items-center justify-center text-slate-100 transition-colors"
          >
            {isPlaying ? <Pause className="w-3.5 h-3.5" /> : <Play className="w-3.5 h-3.5" />}
          </button>

          <button
            onClick={handleRestart}
            aria-label="Restart"
            title="Restart playback"
            className="w-8 h-8 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          >
            <RotateCcw className="w-3.5 h-3.5" />
          </button>

          <span className="text-xs font-mono text-slate-300 tabular-nums pl-1 whitespace-nowrap">
            {formatClock(currentTime)} <span className="text-slate-500">/</span> {formatClock(duration)}
          </span>
        </div>

        {/* Center: Timeline Scrubber */}
        <div className="flex-1 max-w-md hidden sm:flex items-center">
          <input
            type="range"
            min={0}
            max={Math.max(1, duration)}
            step={0.05}
            value={Math.min(currentTime, Math.max(1, duration))}
            onChange={(e) => handleSeek(parseFloat(e.target.value))}
            aria-label="Timeline seek"
            className="w-full accent-cyan-400 h-1.5 bg-[#1e2433] rounded-lg cursor-pointer"
          />
        </div>

        {/* Right: Speed, Mute, Aspect Ratio, Fullscreen */}
        <div className="flex items-center gap-2 shrink-0">
          <div className="flex items-center border border-[#242c3f] rounded-lg overflow-hidden bg-[#0b0e16]">
            {[0.5, 1, 2].map((s) => (
              <button
                key={s}
                onClick={() => handleSpeedChange(s)}
                className={`px-2 py-1 text-[11px] font-mono tabular-nums whitespace-nowrap transition-colors ${
                  speed === s
                    ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {s}x
              </button>
            ))}
          </div>

          <button
            onClick={handleToggleMute}
            aria-label={muted ? 'Unmute audio' : 'Mute audio'}
            title={muted ? 'Unmute audio' : 'Mute audio'}
            className="w-8 h-8 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] flex items-center justify-center text-slate-300 hover:text-white transition-colors"
          >
            {muted ? <VolumeX className="w-3.5 h-3.5 text-rose-400" /> : <Volume2 className="w-3.5 h-3.5" />}
          </button>

          <div className="hidden md:flex items-center border border-[#242c3f] rounded-lg overflow-hidden bg-[#0b0e16]">
            {(['16:9', '9:16', '1:1'] as AspectRatio[]).map((ratio) => (
              <button
                key={ratio}
                onClick={() => handleAspectRatioChange(ratio)}
                className={`px-2 py-1 text-[11px] font-mono whitespace-nowrap transition-colors ${
                  aspectRatio === ratio
                    ? 'bg-cyan-500/20 text-cyan-300 font-semibold'
                    : 'text-slate-400 hover:text-slate-200'
                }`}
              >
                {ratio}
              </button>
            ))}
          </div>

          {!isMcpEmbed && (
            <button
              onClick={handleToggleFullscreen}
              aria-label={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              title={isFullscreen ? 'Exit fullscreen' : 'Fullscreen'}
              className="w-8 h-8 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] flex items-center justify-center text-slate-300 hover:text-white transition-colors"
            >
              {isFullscreen ? <Minimize2 className="w-3.5 h-3.5" /> : <Maximize2 className="w-3.5 h-3.5" />}
            </button>
          )}
        </div>
      </div>
    </div>
  );
};
