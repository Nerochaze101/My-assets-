/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState, useEffect } from 'react';
import {
  Box,
  Bot,
  Layers,
  Server,
  Plus,
  Compass,
  Upload,
  ExternalLink,
} from 'lucide-react';
import type { SceneSpec } from './types/scene';
import type { ImportedAssetsBundle } from './engine/SceneEngine';
import { DEFAULT_SCENES } from './server/defaultScenes';
import { McpPreviewWidget } from './components/McpPreviewWidget';
import { ChatGptSimulator } from './components/ChatGptSimulator';
import { McpConnectionGuide } from './components/McpConnectionGuide';
import { McpTestSuite } from './components/McpTestSuite';
import { SceneInspector } from './components/SceneInspector';
import { AssetImportPanel } from './components/AssetImportPanel';
import { EmbedPreview } from './pages/EmbedPreview';

export default function App() {
  // Check if we are running in dedicated embed iframe mode
  const isEmbedMode =
    typeof window !== 'undefined' &&
    (window.location.pathname.startsWith('/preview') ||
      window.location.search.includes('mcp=true'));

  if (isEmbedMode) {
    return <EmbedPreview />;
  }

  // Main Studio State
  const initialTab = (() => {
    if (typeof window === 'undefined') return 'studio' as const;
    const t = new URLSearchParams(window.location.search).get('tab');
    if (t === 'import' || t === 'chatgpt' || t === 'tests' || t === 'guide') return t;
    return 'studio' as const;
  })();
  const [activeTab, setActiveTab] = useState<'studio' | 'import' | 'chatgpt' | 'tests' | 'guide'>(initialTab);
  const [scenes, setScenes] = useState<SceneSpec[]>(DEFAULT_SCENES);
  const [selectedSceneId, setSelectedSceneId] = useState<string>('bedroom-wakeup');
  const [importedAssetsMap, setImportedAssetsMap] = useState<Record<string, ImportedAssetsBundle>>({});
  const [sceneAssetsError, setSceneAssetsError] = useState<Record<string, string>>({});
  const [_serverOnline, setServerOnline] = useState<boolean>(true);

  // Load scenes from server API
  useEffect(() => {
    fetch('/api/scenes')
      .then((res) => {
        if (!res.ok) throw new Error('Failed to fetch scenes');
        return res.json();
      })
      .then((data) => {
        if (data.scenes && data.scenes.length > 0) {
          setScenes(data.scenes);
        }
      })
      .catch((err) => {
        console.warn('Using default preloaded scenes:', err);
      });

    // Check health
    fetch('/health')
      .then((res) => res.json())
      .then(() => setServerOnline(true))
      .catch(() => setServerOnline(false));
  }, []);

  const currentScene = scenes.find((s) => s.id === selectedSceneId) || scenes[0];
  const currentSceneNeedsAssets = Boolean(
    currentScene &&
      (currentScene.characterAsset ||
        currentScene.characterAssetIds?.length ||
        currentScene.environmentAsset ||
        currentScene.environmentAssetId ||
        currentScene.supportingCharacters?.length ||
        currentScene.vehicleAssets?.length)
  );

  // Hydrate imported assets when selecting a composed scene
  useEffect(() => {
    if (!currentScene || !currentSceneNeedsAssets) {
      return;
    }
    if (importedAssetsMap[currentScene.id] || sceneAssetsError[currentScene.id]) return;

    let cancelled = false;
    fetch(`/api/scenes/${encodeURIComponent(currentScene.id)}`)
      .then(async (res) => {
        const body = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(body.error || `Failed to load assets for scene "${currentScene.id}"`);
        }
        return body;
      })
      .then((data) => {
        if (cancelled) return;
        if (Array.isArray(data.missingAssets) && data.missingAssets.length > 0) {
          setSceneAssetsError((prev) => ({
            ...prev,
            [currentScene.id]: `Missing imported scene assets: ${data.missingAssets.join('; ')}`,
          }));
          return;
        }
        if (data?.importedAssets) {
          setImportedAssetsMap((prev) => ({
            ...prev,
            [currentScene.id]: data.importedAssets,
          }));
        }
      })
      .catch((err: any) => {
        if (cancelled) return;
        setSceneAssetsError((prev) => ({
          ...prev,
          [currentScene.id]: err?.message || `Failed to hydrate assets for scene "${currentScene.id}"`,
        }));
      });

    return () => {
      cancelled = true;
    };
  }, [
    currentScene?.id,
    currentSceneNeedsAssets,
    importedAssetsMap,
    sceneAssetsError,
  ]);

  const handleUpdateScene = (updates: Partial<SceneSpec>) => {
    setScenes((prev) =>
      prev.map((s) => (s.id === selectedSceneId ? { ...s, ...updates } : s))
    );

    // Persist to server
    fetch(`/api/scenes/${selectedSceneId}`, {
      method: 'PUT',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(updates),
    }).catch(() => {});
  };

  const handleCreateNewScene = () => {
    const newId = `scene-${Date.now().toString(36)}`;
    const newScene: SceneSpec = {
      id: newId,
      title: 'New Cinematic Scene',
      description: 'Custom 3D scene created in Three.js Studio',
      duration: 8,
      fps: 30,
      environment: 'studio',
      background: { color: '#0d111a' },
      camera: {
        type: 'perspective',
        fov: 45,
        position: [4, 3, 5],
        target: [0, 1, 0],
      },
      lights: [
        { id: 'sun', type: 'directional', color: '#ffffff', intensity: 2.0, position: [5, 6, 4], castShadow: true },
        { id: 'ambient', type: 'ambient', color: '#334155', intensity: 0.8 },
      ],
      objects: [
        {
          id: 'ground',
          name: 'Studio Floor',
          type: 'mesh',
          geometry: { shape: 'box', args: [8, 0.2, 8] },
          material: { color: '#1e293b', roughness: 0.7 },
          position: [0, -0.1, 0],
          rotation: [0, 0, 0],
          scale: [1, 1, 1],
          receiveShadow: true,
        },
        {
          id: 'hero-box',
          name: 'Hero Mesh',
          type: 'mesh',
          geometry: { shape: 'box', args: [1.2, 1.2, 1.2] },
          material: { color: '#06b6d4', roughness: 0.2, metalness: 0.8 },
          position: [0, 0.6, 0],
          rotation: [0, 0.5, 0],
          scale: [1, 1, 1],
          castShadow: true,
        },
      ],
      animations: [],
      createdAt: new Date().toISOString(),
      updatedAt: new Date().toISOString(),
    };

    setScenes((prev) => [newScene, ...prev]);
    setSelectedSceneId(newId);

    fetch('/api/scenes', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(newScene),
    }).catch(() => {});
  };

  return (
    <div className="flex flex-col h-screen w-screen bg-slate-950 text-slate-100 font-sans overflow-hidden select-none">
      {/* Top Main Navigation Bar */}
      <header className="h-14 border-b border-slate-800 bg-slate-950/90 backdrop-blur-md px-4 flex items-center justify-between flex-shrink-0 z-30">
        <div className="flex items-center gap-3">
          <div className="w-8 h-8 rounded-lg bg-gradient-to-tr from-cyan-600 to-blue-500 flex items-center justify-center shadow-lg shadow-cyan-500/20">
            <Box className="w-5 h-5 text-white" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h1 className="text-sm font-bold text-white tracking-tight">
                ChatGPT Three.js Preview MCP App
              </h1>
              <span className="hidden sm:inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[10px] font-mono font-medium bg-emerald-500/15 text-emerald-400 border border-emerald-500/30">
                <span className="w-1.5 h-1.5 rounded-full bg-emerald-400" />
                MCP 2025-11-25
              </span>
            </div>
          </div>
        </div>

        {/* View Switcher Tabs */}
        <div className="flex items-center gap-1 bg-slate-900 border border-slate-800 p-1 rounded-xl">
          <button
            onClick={() => setActiveTab('studio')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'studio'
                ? 'bg-cyan-500/20 text-cyan-400 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Compass className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">3D Studio</span>
          </button>

          <button
            onClick={() => setActiveTab('import')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'import'
                ? 'bg-cyan-500/25 text-cyan-300 border border-cyan-500/40 shadow-sm'
                : 'text-slate-200 hover:text-white bg-slate-800/60 hover:bg-slate-800'
            }`}
          >
            <Upload className="w-3.5 h-3.5 text-cyan-400" />
            <span>Upload Assets</span>
          </button>

          <button
            onClick={() => setActiveTab('chatgpt')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'chatgpt'
                ? 'bg-emerald-500/20 text-emerald-400 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Bot className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">ChatGPT Simulator</span>
          </button>

          <button
            onClick={() => setActiveTab('tests')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'tests'
                ? 'bg-purple-500/20 text-purple-400 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Layers className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Test Harness</span>
          </button>

          <button
            onClick={() => setActiveTab('guide')}
            className={`flex items-center gap-1.5 px-3 py-1.5 rounded-lg text-xs font-semibold transition-all ${
              activeTab === 'guide'
                ? 'bg-amber-500/20 text-amber-400 shadow-sm'
                : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            <Server className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">ChatGPT Setup</span>
          </button>
        </div>

        {/* Right side quick action */}
        <div className="hidden lg:flex items-center gap-2 text-xs">
          <a
            href={`/preview/${selectedSceneId}?mcp=true`}
            target="_blank"
            rel="noopener noreferrer"
            className="flex items-center gap-1 px-2.5 py-1.5 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white rounded-lg border border-slate-800 transition-colors"
          >
            <ExternalLink className="w-3.5 h-3.5 text-cyan-400" />
            <span>Open Standalone Preview</span>
          </a>
        </div>
      </header>

      {/* Main Tab Views */}
      <main className="flex-1 overflow-hidden relative">
        {activeTab === 'studio' && (
          <div className="flex flex-col lg:flex-row h-full w-full">
            {/* Left/Main Column: Scene Switcher & 3D Viewport */}
            <div className="flex-1 flex flex-col h-full overflow-hidden border-r border-slate-800/80">
              {/* Scene selector horizontal pills */}
              <div className="h-11 bg-slate-950/80 border-b border-slate-800 px-4 flex items-center justify-between gap-2 overflow-x-auto flex-shrink-0 no-scrollbar">
                <div className="flex items-center gap-1.5">
                  <span className="text-[10px] uppercase font-bold text-slate-500 tracking-wider mr-1">
                    Scenes:
                  </span>
                  {scenes.map((s) => (
                    <button
                      key={s.id}
                      onClick={() => setSelectedSceneId(s.id)}
                      className={`px-3 py-1 rounded-lg text-xs font-medium whitespace-nowrap transition-all ${
                        selectedSceneId === s.id
                          ? 'bg-cyan-500/20 text-cyan-300 border border-cyan-500/40 shadow-sm'
                          : 'bg-slate-900 text-slate-400 hover:text-slate-200 hover:bg-slate-800 border border-slate-800/80'
                      }`}
                    >
                      {s.title}
                    </button>
                  ))}
                </div>

                <div className="flex items-center gap-1.5 flex-shrink-0">
                  <button
                    onClick={() => setActiveTab('import')}
                    className="flex items-center gap-1 px-2.5 py-1 bg-cyan-600/20 hover:bg-cyan-600/35 text-cyan-300 border border-cyan-500/40 text-xs font-medium rounded-lg transition-colors"
                  >
                    <Upload className="w-3.5 h-3.5" />
                    <span>Upload Assets</span>
                  </button>
                  <button
                    onClick={handleCreateNewScene}
                    className="flex items-center gap-1 px-2.5 py-1 bg-slate-900 hover:bg-slate-800 text-slate-300 hover:text-white border border-slate-800 text-xs rounded-lg transition-colors"
                  >
                    <Plus className="w-3.5 h-3.5 text-cyan-400" />
                    <span>New Scene</span>
                  </button>
                </div>
              </div>

              {/* Central Viewport */}
              <div className="flex-1 relative overflow-hidden">
                <McpPreviewWidget
                  key={currentScene.id}
                  scene={currentScene}
                  importedAssets={importedAssetsMap[currentScene.id]}
                  assetsLoading={Boolean(
                    currentSceneNeedsAssets &&
                      !importedAssetsMap[currentScene.id] &&
                      !sceneAssetsError[currentScene.id]
                  )}
                  assetLoadError={sceneAssetsError[currentScene.id]}
                  onSceneChange={(id) => setSelectedSceneId(id)}
                  onUpdateScene={handleUpdateScene}
                />
              </div>
            </div>

            {/* Right Drawer Column: Scene Inspector, Hierarchy, and Standalone Export */}
            <div className="w-full lg:w-96 xl:w-[440px] h-64 lg:h-full border-t lg:border-t-0 border-slate-800 bg-slate-900 flex-shrink-0 overflow-hidden">
              <SceneInspector
                key={currentScene.id}
                scene={currentScene}
                onUpdateScene={handleUpdateScene}
              />
            </div>
          </div>
        )}

        {activeTab === 'import' && (
          <div className="h-full w-full overflow-y-auto">
            <AssetImportPanel
              onSceneComposed={(newScene, assetsBundle) => {
                setScenes((prev) => [newScene, ...prev]);
                setImportedAssetsMap((prev) => ({
                  ...prev,
                  [newScene.id]: assetsBundle,
                }));
                setSelectedSceneId(newScene.id);
                setActiveTab('studio');
              }}
            />
          </div>
        )}

        {activeTab === 'chatgpt' && (
          <div className="h-full w-full p-3 sm:p-5 max-w-6xl mx-auto">
            <ChatGptSimulator
              availableScenes={scenes}
              onSceneSelect={(scene) => setSelectedSceneId(scene.id)}
            />
          </div>
        )}

        {activeTab === 'tests' && (
          <div className="h-full w-full overflow-y-auto">
            <McpTestSuite />
          </div>
        )}

        {activeTab === 'guide' && (
          <div className="h-full w-full overflow-y-auto">
            <McpConnectionGuide />
          </div>
        )}
      </main>
    </div>
  );
}
