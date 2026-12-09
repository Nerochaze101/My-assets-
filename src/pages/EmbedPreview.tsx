/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { Loader2, AlertTriangle } from 'lucide-react';
import type { PreviewSession, SavedSceneSnapshot } from '../types/preview';
import { SandboxPreviewWidget } from '../components/SandboxPreviewWidget';

export const EmbedPreview: React.FC = () => {
  const [previewSession, setPreviewSession] = useState<PreviewSession | null>(null);
  const [savedScene, setSavedScene] = useState<SavedSceneSnapshot | null>(null);
  const [videoFormats, setVideoFormats] = useState<('mp4' | 'webm')[]>(['mp4', 'webm']);
  const [loading, setLoading] = useState<boolean>(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    const params = new URLSearchParams(window.location.search);
    const previewId = params.get('previewId');
    const savedSceneId = params.get('savedSceneId');

    // Legacy /preview/:id support
    const pathParts = window.location.pathname.split('/');
    const previewIdx = pathParts.indexOf('preview');
    const pathId = previewIdx !== -1 && pathParts[previewIdx + 1] ? pathParts[previewIdx + 1] : null;

    if (previewId) {
      fetch(`/api/previews/${encodeURIComponent(previewId)}`)
        .then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (!res.ok || !body.preview) {
            throw new Error(body.error || `Preview session "${previewId}" not found.`);
          }
          setPreviewSession(body.preview);
          if (Array.isArray(body.capabilities?.videoFormats)) {
            setVideoFormats(body.capabilities.videoFormats);
          }
        })
        .catch((err: any) => setError(err?.message || 'Failed loading preview session.'))
        .finally(() => setLoading(false));
      return;
    }

    if (savedSceneId) {
      fetch(`/api/saved-scenes/${encodeURIComponent(savedSceneId)}`)
        .then(async (res) => {
          const body = await res.json().catch(() => ({}));
          if (!res.ok || !body.savedScene) {
            throw new Error(body.error || `Saved scene "${savedSceneId}" not found.`);
          }
          setSavedScene(body.savedScene);
          if (Array.isArray(body.capabilities?.videoFormats)) {
            setVideoFormats(body.capabilities.videoFormats);
          }
        })
        .catch((err: any) => setError(err?.message || 'Failed loading saved scene.'))
        .finally(() => setLoading(false));
      return;
    }

    if (pathId) {
      fetch(`/api/previews/${encodeURIComponent(pathId)}`)
        .then(async (res) => {
          if (res.ok) {
            const body = await res.json();
            if (body.preview) {
              setPreviewSession(body.preview);
              return;
            }
          }
          const savedRes = await fetch(`/api/saved-scenes/${encodeURIComponent(pathId)}`);
          if (savedRes.ok) {
            const savedBody = await savedRes.json();
            if (savedBody.savedScene) {
              setSavedScene(savedBody.savedScene);
              return;
            }
          }
          throw new Error(`Preview or saved scene "${pathId}" not found.`);
        })
        .catch((err: any) => setError(err?.message || 'Scene not found.'))
        .finally(() => setLoading(false));
      return;
    }

    setLoading(false);
  }, []);

  if (loading) {
    return (
      <div className="w-screen h-screen bg-[#090b10] flex flex-col items-center justify-center text-slate-400 gap-3">
        <Loader2 className="w-7 h-7 text-cyan-400 animate-spin" />
        <span className="text-xs font-mono">Loading Three.js Preview…</span>
      </div>
    );
  }

  if (error) {
    return (
      <div className="w-screen h-screen bg-[#090b10] flex flex-col items-center justify-center text-rose-300 gap-2 p-6 text-center">
        <AlertTriangle className="w-6 h-6 text-rose-400" />
        <h2 className="text-sm font-semibold">Unable to Load Preview</h2>
        <p className="text-xs text-slate-400 max-w-md font-mono">{error}</p>
      </div>
    );
  }

  return (
    <div className="w-screen h-screen overflow-hidden bg-[#090b10]">
      <SandboxPreviewWidget
        previewSession={previewSession}
        savedScene={savedScene}
        supportedVideoFormats={videoFormats}
        isMcpEmbed={true}
        onPreviewUpdated={(updated) => setPreviewSession(updated)}
      />
    </div>
  );
};
