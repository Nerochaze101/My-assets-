/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Play,
  Download,
  Trash2,
  Film,
  Box,
  Globe,
  FileCode2,
  FileArchive,
  ChevronDown,
} from 'lucide-react';
import type { SavedSceneSnapshot } from '../types/preview';

interface SavedScenesPanelProps {
  savedScenes: SavedSceneSnapshot[];
  loading?: boolean;
  onOpenScene: (savedScene: SavedSceneSnapshot) => void;
  onDeleteScene: (savedSceneId: string) => void;
}

function triggerDownload(url: string) {
  const a = document.createElement('a');
  a.href = url;
  a.style.display = 'none';
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
}

export const SavedScenesPanel: React.FC<SavedScenesPanelProps> = ({
  savedScenes,
  loading = false,
  onOpenScene,
  onDeleteScene,
}) => {
  const [openMenuId, setOpenMenuId] = useState<string | null>(null);

  if (loading) {
    return (
      <div className="p-6 max-w-5xl mx-auto text-sm text-slate-400">
        Loading saved scenes…
      </div>
    );
  }

  if (savedScenes.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center h-full p-6 text-center">
        <div className="max-w-md border border-[#1e2433] bg-[#111520] rounded-xl p-8 flex flex-col items-center gap-3">
          <div className="w-11 h-11 rounded-lg bg-[#0b0f18] border border-[#1e2433] flex items-center justify-center text-slate-400">
            <Box className="w-5 h-5" />
          </div>
          <h2 className="text-base font-semibold text-slate-100">No Saved Scenes Yet</h2>
          <p className="text-xs text-slate-400 leading-relaxed">
            Revisions remain temporary until you tap <strong className="text-slate-200">Save Scene</strong> in the preview viewport. Each approved snapshot is saved sequentially as Scene 1, Scene 2, and so on.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="max-w-5xl mx-auto p-6 space-y-5">
      <div className="flex items-baseline justify-between border-b border-[#1e2433] pb-3">
        <div>
          <h2 className="text-lg font-semibold text-slate-50 tracking-tight">Saved Scenes</h2>
          <p className="text-xs text-slate-400 mt-0.5">
            Immutable numbered snapshots preserved alongside their original supporting assets.
          </p>
        </div>
        <span className="text-xs font-mono text-slate-400 tabular-nums">
          {savedScenes.length} saved
        </span>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-3 gap-4">
        {savedScenes.map((scene) => {
          const savedDate = new Date(scene.savedAt).toLocaleString(undefined, {
            month: 'short',
            day: 'numeric',
            hour: '2-digit',
            minute: '2-digit',
          });
          const encId = encodeURIComponent(scene.id);

          return (
            <div
              key={scene.id}
              className="bg-[#111520] border border-[#1e2433] rounded-xl overflow-hidden flex flex-col"
            >
              {/* Thumbnail */}
              <div className="aspect-video bg-[#070a10] border-b border-[#1e2433] relative flex items-center justify-center overflow-hidden">
                {scene.thumbnailDataUrl ? (
                  <img
                    src={scene.thumbnailDataUrl}
                    alt={`Scene ${scene.sceneNumber} — ${scene.title}`}
                    className="w-full h-full object-cover"
                  />
                ) : (
                  <div className="flex flex-col items-center gap-1.5 text-slate-600">
                    <Box className="w-7 h-7" />
                    <span className="text-[11px] font-mono">Scene {scene.sceneNumber}</span>
                  </div>
                )}
              </div>

              {/* Metadata */}
              <div className="p-4 flex-1 flex flex-col justify-between gap-3">
                <div>
                  <h3 className="text-sm font-semibold text-slate-100 truncate">
                    Scene {scene.sceneNumber} — {scene.title}
                  </h3>
                  <p className="text-[11px] font-mono text-slate-400 mt-1">
                    {savedDate}
                    {' · '}
                    {scene.aspectRatio}
                    {' · '}
                    {scene.assets.length} asset{scene.assets.length === 1 ? '' : 's'}
                  </p>
                </div>

                {/* Actions */}
                <div className="flex items-center gap-2 pt-1">
                  <button
                    onClick={() => onOpenScene(scene)}
                    className="flex-1 inline-flex items-center justify-center gap-1.5 px-3 py-1.5 rounded-lg bg-cyan-500 hover:bg-cyan-400 text-slate-950 font-semibold text-xs whitespace-nowrap transition-colors"
                  >
                    <Play className="w-3.5 h-3.5" />
                    <span>Preview</span>
                  </button>

                  <div className="relative">
                    <button
                      onClick={() => setOpenMenuId((cur) => (cur === scene.id ? null : scene.id))}
                      className="inline-flex items-center gap-1 px-2.5 py-1.5 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] text-slate-200 text-xs font-medium whitespace-nowrap transition-colors"
                    >
                      <Download className="w-3.5 h-3.5 text-cyan-400" />
                      <ChevronDown className="w-3 h-3 text-slate-400" />
                    </button>

                    {openMenuId === scene.id && (
                      <div className="absolute right-0 bottom-full mb-1.5 w-48 rounded-xl bg-[#111520] border border-[#2a3349] shadow-2xl py-1 z-40">
                        <button
                          onClick={() => {
                            setOpenMenuId(null);
                            triggerDownload(`/api/export/${encId}?format=html`);
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#1a2133] flex items-center gap-2"
                        >
                          <Globe className="w-3.5 h-3.5 text-cyan-400" />
                          <span>Standalone HTML</span>
                        </button>
                        <button
                          onClick={() => {
                            setOpenMenuId(null);
                            triggerDownload(`/api/export/${encId}?format=source`);
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#1a2133] flex items-center gap-2"
                        >
                          <FileCode2 className="w-3.5 h-3.5 text-emerald-400" />
                          <span>Three.js Source</span>
                        </button>
                        <button
                          onClick={() => {
                            setOpenMenuId(null);
                            triggerDownload(`/api/export/${encId}?format=zip`);
                          }}
                          className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#1a2133] flex items-center gap-2"
                        >
                          <FileArchive className="w-3.5 h-3.5 text-amber-400" />
                          <span>ZIP Package</span>
                        </button>
                        {scene.videoAsset && (
                          <button
                            onClick={() => {
                              setOpenMenuId(null);
                              triggerDownload(scene.videoAsset!.url);
                            }}
                            className="w-full px-3 py-1.5 text-left text-xs text-slate-200 hover:bg-[#1a2133] flex items-center gap-2 border-t border-[#1e2433] mt-1 pt-1.5"
                          >
                            <Film className="w-3.5 h-3.5 text-purple-400" />
                            <span>Video ({scene.videoAsset.format.toUpperCase()})</span>
                          </button>
                        )}
                      </div>
                    )}
                  </div>

                  <button
                    onClick={() => onDeleteScene(scene.id)}
                    title={`Delete Scene ${scene.sceneNumber}`}
                    aria-label={`Delete Scene ${scene.sceneNumber}`}
                    className="w-8 h-8 rounded-lg bg-[#1a2030] hover:bg-rose-950/60 border border-[#2a3349] hover:border-rose-500/40 flex items-center justify-center text-slate-400 hover:text-rose-300 transition-colors shrink-0"
                  >
                    <Trash2 className="w-3.5 h-3.5" />
                  </button>
                </div>
              </div>
            </div>
          );
        })}
      </div>
    </div>
  );
};
