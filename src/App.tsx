/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useCallback, useEffect, useState } from 'react';
import { Box, Code2 } from 'lucide-react';
import type { PreviewSession, SavedSceneSnapshot } from './types/preview';
import { SandboxPreviewWidget } from './components/SandboxPreviewWidget';
import { SavedScenesPanel } from './components/SavedScenesPanel';
import { QuickSubmitDrawer } from './components/QuickSubmitDrawer';
import { McpConnectionGuide } from './components/McpConnectionGuide';
import { EmbedPreview } from './pages/EmbedPreview';

type WorkspaceTab = 'preview' | 'saved' | 'setup';

export default function App() {
  const isEmbedMode =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/preview') ||
      window.location.search.includes('mcp=true'));

  if (isEmbedMode) {
    return <EmbedPreview />;
  }

  const [activeTab, setActiveTab] = useState<WorkspaceTab>('preview');
  const [activePreview, setActivePreview] = useState<PreviewSession | null>(null);
  const [savedScenes, setSavedScenes] = useState<SavedSceneSnapshot[]>([]);
  const [loadingSaved, setLoadingSaved] = useState<boolean>(true);
  const [supportedVideoFormats, setSupportedVideoFormats] = useState<('mp4' | 'webm')[]>(['mp4', 'webm']);
  const [submitModalOpen, setSubmitModalOpen] = useState<boolean>(false);

  const loadWorkspaceData = useCallback(async () => {
    try {
      const [savedRes, previewsRes, healthRes] = await Promise.all([
        fetch('/api/saved-scenes'),
        fetch('/api/previews'),
        fetch('/health'),
      ]);

      if (savedRes.ok) {
        const d = await savedRes.json();
        setSavedScenes(Array.isArray(d.scenes) ? d.scenes : []);
      }
      if (previewsRes.ok) {
        const p = await previewsRes.json();
        if (Array.isArray(p.previews) && p.previews.length > 0) {
          setActivePreview((cur) => cur || p.previews[0]);
        }
      }
      if (healthRes.ok) {
        const h = await healthRes.json();
        if (Array.isArray(h.supportedVideoFormats)) {
          setSupportedVideoFormats(h.supportedVideoFormats);
        }
      }
    } catch {
      // handled in UI states
    } finally {
      setLoadingSaved(false);
    }
  }, []);

  useEffect(() => {
    loadWorkspaceData();

    const es = new EventSource('/api/saved-scenes-events');
    es.onmessage = () => {
      fetch('/api/saved-scenes')
        .then((r) => (r.ok ? r.json() : null))
        .then((d) => {
          if (d?.scenes) setSavedScenes(d.scenes);
        })
        .catch(() => {});
    };
    return () => es.close();
  }, [loadWorkspaceData]);

  const handleOpenSavedScene = async (saved: SavedSceneSnapshot) => {
    try {
      const res = await fetch(`/api/saved-scenes/${encodeURIComponent(saved.id)}/open`, {
        method: 'POST',
      });
      const data = await res.json().catch(() => ({}));
      if (res.ok && data.previewSession) {
        setActivePreview(data.previewSession);
        setActiveTab('preview');
      }
    } catch {
      // keep existing view
    }
  };

  const handleDeleteSavedScene = async (savedSceneId: string) => {
    try {
      const res = await fetch(`/api/saved-scenes/${encodeURIComponent(savedSceneId)}`, {
        method: 'DELETE',
      });
      if (res.ok) {
        setSavedScenes((prev) => prev.filter((s) => s.id !== savedSceneId));
      }
    } catch {
      // ignore
    }
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-[#090b10] text-slate-100 font-sans overflow-hidden">
      {/* Single-Row Top Header Bar (Wordmark · Nav Tabs · Primary CTA) */}
      <header className="h-14 border-b border-[#1e2433] bg-[#0b0e16] px-4 sm:px-6 flex items-center justify-between gap-4 flex-shrink-0 z-30">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-7 h-7 rounded-lg bg-cyan-500 flex items-center justify-center text-slate-950 shrink-0">
            <Box className="w-4 h-4" />
          </div>
          <span className="text-sm font-semibold text-slate-50 tracking-tight truncate">
            Three.js Preview MCP
          </span>
        </div>

        <nav className="flex items-center gap-6 h-full">
          <button
            onClick={() => setActiveTab('preview')}
            className={`h-full inline-flex items-center border-b-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeTab === 'preview'
                ? 'border-cyan-400 text-slate-50'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            Preview
          </button>

          <button
            onClick={() => setActiveTab('saved')}
            className={`h-full inline-flex items-center gap-1.5 border-b-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeTab === 'saved'
                ? 'border-cyan-400 text-slate-50'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            <span>Saved Scenes</span>
            <span className="font-mono text-[11px] text-slate-400 tabular-nums">
              ({savedScenes.length})
            </span>
          </button>

          <button
            onClick={() => setActiveTab('setup')}
            className={`h-full inline-flex items-center border-b-2 text-xs font-medium whitespace-nowrap transition-colors ${
              activeTab === 'setup'
                ? 'border-cyan-400 text-slate-50'
                : 'border-transparent text-slate-400 hover:text-slate-200'
            }`}
          >
            MCP Setup
          </button>
        </nav>

        <button
          onClick={() => setSubmitModalOpen(true)}
          className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs whitespace-nowrap shrink-0 transition-colors"
        >
          <Code2 className="w-3.5 h-3.5" />
          <span>Submit Code</span>
        </button>
      </header>

      {/* Main Content Area */}
      <main className="flex-1 min-h-0 overflow-hidden relative">
        {activeTab === 'preview' && (
          <SandboxPreviewWidget
            previewSession={activePreview}
            supportedVideoFormats={supportedVideoFormats}
            onPreviewUpdated={(updated) => setActivePreview(updated)}
            onSavedSceneCreated={(saved) => {
              setSavedScenes((prev) => {
                const filtered = prev.filter((x) => x.id !== saved.id);
                return [...filtered, saved].sort((a, b) => a.sceneNumber - b.sceneNumber);
              });
            }}
            onOpenSubmitModal={() => setSubmitModalOpen(true)}
          />
        )}

        {activeTab === 'saved' && (
          <div className="h-full w-full overflow-y-auto">
            <SavedScenesPanel
              savedScenes={savedScenes}
              loading={loadingSaved}
              onOpenScene={handleOpenSavedScene}
              onDeleteScene={handleDeleteSavedScene}
            />
          </div>
        )}

        {activeTab === 'setup' && (
          <div className="h-full w-full overflow-y-auto">
            <McpConnectionGuide />
          </div>
        )}
      </main>

      <QuickSubmitDrawer
        open={submitModalOpen}
        activePreviewId={activePreview?.previewId}
        onClose={() => setSubmitModalOpen(false)}
        onPreviewCreated={(session) => {
          setActivePreview(session);
          setActiveTab('preview');
        }}
      />
    </div>
  );
}
