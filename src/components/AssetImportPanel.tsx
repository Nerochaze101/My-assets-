/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import {
  Upload,
  User,
  Home,
  Box,
  Trash2,
  Play,
  AlertCircle,
  CheckCircle2,
  Film,
  Layers,
  Sparkles,
} from 'lucide-react';
import type { ImportedAsset, ImportedAssetRole, SceneSpec } from '../types/scene';
import type { ImportedAssetsBundle } from '../engine/SceneEngine';

interface AssetImportPanelProps {
  onSceneComposed: (scene: SceneSpec, assets: ImportedAssetsBundle) => void;
}

export const AssetImportPanel: React.FC<AssetImportPanelProps> = ({ onSceneComposed }) => {
  const [assets, setAssets] = useState<ImportedAsset[]>([]);
  const [loading, setLoading] = useState(true);

  // Upload form state
  const [role, setRole] = useState<ImportedAssetRole>('character');
  const [assetId, setAssetId] = useState('john-character');
  const [assetName, setAssetName] = useState('');
  const [sourceFilename, setSourceFilename] = useState('');
  const [htmlContent, setHtmlContent] = useState('');
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<ImportedAsset | null>(null);

  // Compose form state
  const [sceneTitle, setSceneTitle] = useState('John Wakes Up in Bedroom');
  const [selectedCharacter, setSelectedCharacter] = useState('');
  const [selectedEnvironment, setSelectedEnvironment] = useState('');
  const [selectedClip, setSelectedClip] = useState('');
  const [roomName, setRoomName] = useState('bedroom');
  const [duration, setDuration] = useState(10);
  const [environmentLighting, setEnvironmentLighting] = useState<SceneSpec['environment']>('dawn');
  const [alignToFloor, setAlignToFloor] = useState(true);
  const [composing, setComposing] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  const loadAssets = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/assets/imported?includeCode=true');
      const data = await res.json();
      const list: ImportedAsset[] = data.assets || [];
      setAssets(list);

      const firstChar = list.find((a) => a.role === 'character');
      const firstEnv = list.find((a) => a.role === 'environment');
      if (firstChar && !selectedCharacter) setSelectedCharacter(firstChar.id);
      if (firstEnv && !selectedEnvironment) setSelectedEnvironment(firstEnv.id);
    } catch {
      // ignore
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAssets();
  }, []);

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    setImportError(null);
    setImportSuccess(null);

    const text = await file.text();
    setHtmlContent(text);
    setSourceFilename(file.name);

    const lower = file.name.toLowerCase();
    if (lower.includes('house') || lower.includes('tree') || lower.includes('env') || lower.includes('room')) {
      setRole('environment');
      setAssetId('house-environment');
      setAssetName(file.name.replace(/\.[^.]+$/, ''));
    } else if (lower.includes('john') || lower.includes('char') || lower.includes('avatar') || lower.includes('human')) {
      setRole('character');
      setAssetId('john-character');
      setAssetName(file.name.replace(/\.[^.]+$/, ''));
    } else {
      const slug = file.name
        .toLowerCase()
        .replace(/\.[^.]+$/, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
      setAssetId(slug || `asset-${role}`);
      setAssetName(file.name.replace(/\.[^.]+$/, ''));
    }
  };

  const handleRoleChange = (nextRole: ImportedAssetRole) => {
    setRole(nextRole);
    if (!sourceFilename) {
      setAssetId(nextRole === 'character' ? 'john-character' : nextRole === 'environment' ? 'house-environment' : 'custom-prop');
    }
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!htmlContent.trim()) {
      setImportError('Select an HTML Three.js file first.');
      return;
    }

    setImporting(true);
    setImportError(null);
    setImportSuccess(null);

    try {
      const res = await fetch('/api/assets/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: htmlContent,
          id: assetId.trim() || undefined,
          name: assetName.trim() || undefined,
          role,
          sourceFilename: sourceFilename || `${assetId || role}.html`,
        }),
      });
      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Import failed');
      }

      const imported: ImportedAsset = data.asset;
      setImportSuccess(imported);
      await loadAssets();
      if (imported.role === 'character') setSelectedCharacter(imported.id);
      if (imported.role === 'environment') setSelectedEnvironment(imported.id);
    } catch (err: any) {
      setImportError(err?.message || 'Failed to import HTML asset');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteAsset = async (id: string) => {
    await fetch(`/api/assets/imported/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (selectedCharacter === id) setSelectedCharacter('');
    if (selectedEnvironment === id) setSelectedEnvironment('');
    await loadAssets();
  };

  const handleComposeScene = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCharacter && !selectedEnvironment) {
      setComposeError('Select at least one imported character or environment asset.');
      return;
    }

    setComposing(true);
    setComposeError(null);

    try {
      const res = await fetch('/api/scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: sceneTitle.trim() || 'Composed HTML Three.js Scene',
          description: `Composed using imported Three.js assets (${[selectedCharacter, selectedEnvironment].filter(Boolean).join(', ')})`,
          duration,
          environment: environmentLighting,
          characterAsset: selectedCharacter || undefined,
          environmentAsset: selectedEnvironment || undefined,
          animationClip: selectedClip.trim() || undefined,
          characterPlacement: {
            roomName: roomName.trim() || undefined,
            alignToFloor,
            scale: 1,
          },
        }),
      });

      const data = await res.json();
      if (!res.ok) {
        throw new Error(data.error || 'Scene composition failed');
      }

      const charObj = assets.find((a) => a.id === selectedCharacter) || null;
      const envObj = assets.find((a) => a.id === selectedEnvironment) || null;

      onSceneComposed(data.scene, {
        character: charObj,
        environment: envObj,
      });
    } catch (err: any) {
      setComposeError(err?.message || 'Failed to compose scene');
    } finally {
      setComposing(false);
    }
  };

  const characterAssets = assets.filter((a) => a.role === 'character');
  const environmentAssets = assets.filter((a) => a.role === 'environment');
  const selectedCharObj = characterAssets.find((a) => a.id === selectedCharacter);

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6 text-slate-100">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-cyan-400" />
            Real Three.js HTML Asset Import & Scene Composer
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Upload standalone Three.js HTML character and environment files (for example{' '}
            <code className="text-cyan-300">John(1).html</code> and{' '}
            <code className="text-cyan-300">house environment and tree .html</code>), extract and dry-run their real
            Three.js modules in an isolated host runtime, and compose them into a unified MCP scene.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upload & Extract Panel */}
        <form
          onSubmit={handleImportSubmit}
          className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Upload className="w-4 h-4 text-cyan-400" />
              1. Upload Standalone HTML Three.js File
            </h3>
            <span className="text-[11px] font-mono text-slate-500">POST /api/assets/import</span>
          </div>

          <label className="block border-2 border-dashed border-slate-700 hover:border-cyan-500/60 bg-slate-950/70 rounded-xl p-5 text-center cursor-pointer transition-colors">
            <input
              type="file"
              accept=".html,.htm,text/html"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-6 h-6 text-cyan-400 mx-auto mb-2" />
            <p className="text-xs font-semibold text-slate-200">
              {sourceFilename ? `Selected: ${sourceFilename}` : 'Choose .html Three.js file from your computer'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {htmlContent
                ? `${(htmlContent.length / 1024).toFixed(1)} KB loaded — validated against actual Three.js runtime`
                : 'Runs AST/script extraction + Node Three.js verification (no mocks or fallback meshes)'}
            </p>
          </label>

          <div className="grid grid-cols-3 gap-2">
            {(['character', 'environment', 'prop'] as ImportedAssetRole[]).map((r) => (
              <button
                key={r}
                type="button"
                onClick={() => handleRoleChange(r)}
                className={`py-2 px-3 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors capitalize ${
                  role === r
                    ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                    : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                }`}
              >
                {r === 'character' && <User className="w-3.5 h-3.5" />}
                {r === 'environment' && <Home className="w-3.5 h-3.5" />}
                {r === 'prop' && <Box className="w-3.5 h-3.5" />}
                {r}
              </button>
            ))}
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Stable Asset ID</label>
              <input
                type="text"
                value={assetId}
                onChange={(e) => setAssetId(e.target.value)}
                placeholder="john-character"
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 font-mono outline-none"
              />
            </div>
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Display Name</label>
              <input
                type="text"
                value={assetName}
                onChange={(e) => setAssetName(e.target.value)}
                placeholder="John Animated Character"
                className="w-full bg-slate-950 border border-slate-800 focus:border-cyan-500 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              />
            </div>
          </div>

          {importError && (
            <div className="p-3 bg-rose-950/50 border border-rose-700/60 rounded-lg text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span>{importError}</span>
            </div>
          )}

          {importSuccess && (
            <div className="p-3 bg-emerald-950/40 border border-emerald-700/50 rounded-lg text-xs text-emerald-200 space-y-1">
              <div className="flex items-center gap-1.5 font-semibold text-emerald-300">
                <CheckCircle2 className="w-4 h-4" />
                Imported & Verified "{importSuccess.id}" ({importSuccess.extractionMode})
              </div>
              <div className="font-mono text-[11px] text-slate-300">
                Factory: {importSuccess.factoryName} | Meshes: {importSuccess.stats.meshCount} | Textures:{' '}
                {importSuccess.stats.textureCount} | Lights: {importSuccess.stats.lightCount} | Clips:{' '}
                {importSuccess.stats.clipCount}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={importing || !htmlContent}
            className="w-full py-2.5 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {importing ? 'Extracting & Verifying Three.js Module...' : 'Validate & Register Asset'}
          </button>
        </form>

        {/* Compose Scene Panel */}
        <form
          onSubmit={handleComposeScene}
          className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Film className="w-4 h-4 text-emerald-400" />
              2. Compose Character + Environment Scene
            </h3>
            <span className="text-[11px] font-mono text-slate-500">POST /api/scenes</span>
          </div>

          <div>
            <label className="block text-[11px] font-mono text-slate-400 mb-1">Scene Title</label>
            <input
              type="text"
              value={sceneTitle}
              onChange={(e) => setSceneTitle(e.target.value)}
              className="w-full bg-slate-950 border border-slate-800 focus:border-emerald-500 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
            />
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Character Asset</label>
              <select
                value={selectedCharacter}
                onChange={(e) => {
                  setSelectedCharacter(e.target.value);
                  setSelectedClip('');
                }}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="">-- None --</option>
                {characterAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id} ({a.stats.meshCount} meshes)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Environment Asset</label>
              <select
                value={selectedEnvironment}
                onChange={(e) => setSelectedEnvironment(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="">-- None --</option>
                {environmentAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.id} ({a.stats.meshCount} meshes)
                  </option>
                ))}
              </select>
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Target Room</label>
              <input
                type="text"
                value={roomName}
                onChange={(e) => setRoomName(e.target.value)}
                placeholder="bedroom"
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Duration (s)</label>
              <input
                type="number"
                min={1}
                max={120}
                value={duration}
                onChange={(e) => setDuration(Number(e.target.value) || 10)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              />
            </div>

            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Lighting Mood</label>
              <select
                value={environmentLighting}
                onChange={(e) => setEnvironmentLighting(e.target.value as SceneSpec['environment'])}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="dawn">Dawn</option>
                <option value="studio">Studio</option>
                <option value="sunset">Sunset</option>
                <option value="night">Night</option>
              </select>
            </div>
          </div>

          {selectedCharObj && selectedCharObj.animations.length > 0 && (
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Detected Character Animation</label>
              <select
                value={selectedClip}
                onChange={(e) => setSelectedClip(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="">Default Active Animation</option>
                {selectedCharObj.animations.map((anim) => (
                  <option key={anim.name} value={anim.name}>
                    {anim.name} ({anim.source}, {anim.duration}s)
                  </option>
                ))}
              </select>
            </div>
          )}

          <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
            <input
              type="checkbox"
              checked={alignToFloor}
              onChange={(e) => setAlignToFloor(e.target.checked)}
              className="accent-emerald-500"
            />
            <span>Align character bounding-box feet flush onto environment floor (Box3)</span>
          </label>

          {composeError && (
            <div className="p-3 bg-rose-950/50 border border-rose-700/60 rounded-lg text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span>{composeError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={composing || (!selectedCharacter && !selectedEnvironment)}
            className="w-full py-2.5 bg-emerald-600 hover:bg-emerald-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <Play className="w-4 h-4" />
            {composing ? 'Composing Scene...' : 'Compose & Open in 3D Studio'}
          </button>
        </form>
      </div>

      {/* Registered Assets List */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 shadow-xl">
        <h3 className="text-sm font-bold text-white mb-3">
          Registered Imported Three.js Assets ({assets.length})
        </h3>

        {loading ? (
          <p className="text-xs text-slate-400">Loading registered assets...</p>
        ) : assets.length === 0 ? (
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-400">
            No custom HTML assets have been imported yet. Upload <code>John(1).html</code> and{' '}
            <code>house environment and tree .html</code> above (or invoke the MCP <code>import_html_asset</code> tool)
            to register genuine assets.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assets.map((asset) => (
              <div
                key={asset.id}
                className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2">
                    <span className="text-xs font-bold text-white font-mono truncate">{asset.id}</span>
                    <span className="px-1.5 py-0.5 rounded bg-cyan-500/15 text-cyan-300 text-[10px] font-mono uppercase">
                      {asset.role}
                    </span>
                    <span className="px-1.5 py-0.5 rounded bg-slate-800 text-slate-300 text-[10px] font-mono">
                      {asset.factoryName}
                    </span>
                  </div>
                  <p className="text-xs text-slate-400 truncate">
                    {asset.name} — {asset.sourceFilename}
                  </p>
                  <p className="text-[11px] font-mono text-slate-500">
                    Meshes: {asset.stats.meshCount} • Textures: {asset.stats.textureCount} • Lights:{' '}
                    {asset.stats.lightCount} • Clips: {asset.stats.clipCount}
                    {asset.stats.hasProceduralUpdate ? ' • Procedural Loop' : ''}
                  </p>
                </div>

                <button
                  onClick={() => handleDeleteAsset(asset.id)}
                  className="p-1.5 text-slate-500 hover:text-rose-400 hover:bg-slate-900 rounded-lg transition-colors"
                  title={`Remove ${asset.id}`}
                >
                  <Trash2 className="w-4 h-4" />
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
};
