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
  Car,
  Tag,
  Trash2,
  Play,
  AlertCircle,
  CheckCircle2,
  Film,
  Layers,
  Sparkles,
  Plus,
  Users,
} from 'lucide-react';
import type { ImportedAsset, ImportedAssetRole, SceneSpec } from '../types/scene';
import type { ImportedAssetsBundle } from '../engine/SceneEngine';

interface AssetImportPanelProps {
  onSceneComposed: (scene: SceneSpec, assets: ImportedAssetsBundle) => void;
}

const DEFAULT_CATEGORIES = ['character', 'environment', 'vehicle', 'prop'];

export const AssetImportPanel: React.FC<AssetImportPanelProps> = ({ onSceneComposed }) => {
  const [assets, setAssets] = useState<ImportedAsset[]>([]);
  const [categories, setCategories] = useState<string[]>(DEFAULT_CATEGORIES);
  const [loading, setLoading] = useState(true);

  // Upload form state
  const [role, setRole] = useState<ImportedAssetRole>('character');
  const [newCategoryInput, setNewCategoryInput] = useState('');
  const [showNewCategory, setShowNewCategory] = useState(false);
  const [assetId, setAssetId] = useState('john-character');
  const [assetName, setAssetName] = useState('');
  const [sourceFilename, setSourceFilename] = useState('');
  const [htmlContent, setHtmlContent] = useState('');
  const [isDragging, setIsDragging] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importError, setImportError] = useState<string | null>(null);
  const [importSuccess, setImportSuccess] = useState<ImportedAsset | null>(null);

  // Compose form state
  const [sceneTitle, setSceneTitle] = useState('John at Curved Cottage');
  const [selectedCharacter, setSelectedCharacter] = useState('');
  const [selectedSupportingChars, setSelectedSupportingChars] = useState<string[]>([]);
  const [autoNpcs, setAutoNpcs] = useState(0);
  const [selectedEnvironment, setSelectedEnvironment] = useState('');
  const [selectedClip, setSelectedClip] = useState('');
  const [autoVehicles, setAutoVehicles] = useState(true);
  const [selectedVehicles, setSelectedVehicles] = useState<string[]>([]);
  const [roomName, setRoomName] = useState('');
  const [duration, setDuration] = useState(10);
  const [environmentLighting, setEnvironmentLighting] = useState<SceneSpec['environment']>('dawn');
  const [alignToFloor, setAlignToFloor] = useState(true);
  const [composing, setComposing] = useState(false);
  const [composeError, setComposeError] = useState<string | null>(null);

  const loadAssets = async () => {
    setLoading(true);
    try {
      const res = await fetch('/api/assets/imported?includeCode=false');
      const data = await res.json();
      const list: ImportedAsset[] = data.assets || [];
      setAssets(list);

      if (Array.isArray(data.categories) && data.categories.length > 0) {
        const merged = Array.from(new Set([...DEFAULT_CATEGORIES, ...data.categories]));
        setCategories(merged);
      }

      const firstChar = list.find((a) => String(a.role).toLowerCase() === 'character');
      const firstEnv = list.find((a) => String(a.role).toLowerCase() === 'environment');
      if (firstChar && !selectedCharacter) setSelectedCharacter(firstChar.id);
      if (firstEnv && !selectedEnvironment) setSelectedEnvironment(firstEnv.id);
    } catch {
      // ignore network error on initial load
    } finally {
      setLoading(false);
    }
  };

  useEffect(() => {
    void loadAssets();
  }, []);

  const processSelectedFile = async (file: File) => {
    setImportError(null);
    setImportSuccess(null);

    const text = await file.text();
    setHtmlContent(text);
    setSourceFilename(file.name);

    const lower = file.name.toLowerCase();
    const cleanSlug = lower
      .replace(/\.[^.]+$/, '')
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 48);

    setAssetName(file.name.replace(/\.[^.]+$/, '').trim());

    if (lower.includes('car') || lower.includes('vehicle') || lower.includes('truck') || lower.includes('sedan')) {
      setRole('vehicle');
      setAssetId(cleanSlug || 'custom-vehicle');
    } else if (
      lower.includes('house') ||
      lower.includes('tree') ||
      lower.includes('env') ||
      lower.includes('room') ||
      lower.includes('city') ||
      lower.includes('cottage')
    ) {
      setRole('environment');
      setAssetId(cleanSlug || 'house-environment');
    } else if (lower.includes('john') || lower.includes('char') || lower.includes('avatar') || lower.includes('human')) {
      setRole('character');
      setAssetId(cleanSlug || 'john-character');
    } else {
      setAssetId(cleanSlug || `asset-${role}`);
    }
  };

  const handleFileChange = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleDrop = async (e: React.DragEvent<HTMLLabelElement>) => {
    e.preventDefault();
    setIsDragging(false);
    const file = e.dataTransfer.files?.[0];
    if (!file) return;
    await processSelectedFile(file);
  };

  const handleRoleChange = (nextRole: ImportedAssetRole) => {
    setRole(nextRole);
    if (!sourceFilename) {
      if (nextRole === 'character') setAssetId('john-character');
      else if (nextRole === 'environment') setAssetId('house-environment');
      else if (nextRole === 'vehicle') setAssetId('custom-vehicle');
      else setAssetId(`custom-${nextRole}`);
    }
  };

  const handleCreateCustomCategory = () => {
    const clean = newCategoryInput
      .trim()
      .toLowerCase()
      .replace(/[^a-z0-9_-]+/g, '-')
      .replace(/^-+|-+$/g, '');
    if (!clean) return;
    if (!categories.includes(clean)) {
      setCategories((prev) => [...prev, clean]);
    }
    setRole(clean);
    setNewCategoryInput('');
    setShowNewCategory(false);
  };

  const handleImportSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!htmlContent.trim()) {
      setImportError('Select or drop a Three.js .html or .js file first.');
      return;
    }

    setImporting(true);
    setImportError(null);
    setImportSuccess(null);

    try {
      const isRawJs = sourceFilename.toLowerCase().endsWith('.js') && !htmlContent.includes('<script');
      const res = await fetch('/api/assets/import', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          html: isRawJs ? undefined : htmlContent,
          jsCode: isRawJs ? htmlContent : undefined,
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
      const normRole = String(imported.role).toLowerCase();
      if (normRole === 'character') setSelectedCharacter(imported.id);
      if (normRole === 'environment') setSelectedEnvironment(imported.id);
      if (normRole === 'vehicle') {
        setSelectedVehicles((prev) => (prev.includes(imported.id) ? prev : [...prev, imported.id]));
      }
    } catch (err: any) {
      setImportError(err?.message || 'Failed to upload asset');
    } finally {
      setImporting(false);
    }
  };

  const handleDeleteAsset = async (id: string) => {
    await fetch(`/api/assets/imported/${encodeURIComponent(id)}`, { method: 'DELETE' });
    if (selectedCharacter === id) setSelectedCharacter('');
    if (selectedEnvironment === id) setSelectedEnvironment('');
    setSelectedSupportingChars((prev) => prev.filter((x) => x !== id));
    setSelectedVehicles((prev) => prev.filter((x) => x !== id));
    await loadAssets();
  };

  const toggleSupportingChar = (id: string) => {
    setSelectedSupportingChars((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const toggleVehicleAsset = (id: string) => {
    setSelectedVehicles((prev) =>
      prev.includes(id) ? prev.filter((item) => item !== id) : [...prev, id]
    );
  };

  const handleComposeScene = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedCharacter && !selectedEnvironment && selectedSupportingChars.length === 0) {
      setComposeError('Select at least one character or environment asset.');
      return;
    }

    setComposing(true);
    setComposeError(null);

    try {
      const supportingCharacters = selectedSupportingChars.map((id, idx) => ({
        assetId: id,
        isNpc: false,
        outfitVariant: idx + 1,
        placement: { alignToFloor: true },
      }));

      const res = await fetch('/api/scenes', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: sceneTitle.trim() || 'Composed 3D Scene',
          description: `Composed with ${[
            selectedCharacter,
            selectedEnvironment,
            ...selectedSupportingChars,
          ]
            .filter(Boolean)
            .join(', ')}${autoNpcs > 0 ? ` + ${autoNpcs} varied NPCs` : ''}${autoVehicles ? ' + matching vehicles' : ''}`,
          duration,
          environment: environmentLighting,
          characterAsset: selectedCharacter || undefined,
          environmentAsset: selectedEnvironment || undefined,
          supportingCharacters: supportingCharacters.length > 0 ? supportingCharacters : undefined,
          autoNpcs,
          autoVehicles,
          vehicleAssets: selectedVehicles.length > 0 ? selectedVehicles : undefined,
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

      // Fetch hydrated importedAssets (with scriptModuleCode) for immediate 3D Studio playback
      const hydratedRes = await fetch(`/api/scenes/${encodeURIComponent(data.scene.id)}`);
      const hydratedData = hydratedRes.ok ? await hydratedRes.json() : null;

      onSceneComposed(data.scene, hydratedData?.importedAssets || { character: null, environment: null });
    } catch (err: any) {
      setComposeError(err?.message || 'Failed to compose scene');
    } finally {
      setComposing(false);
    }
  };

  const characterAssets = assets.filter((a) => String(a.role).toLowerCase() === 'character');
  const environmentAssets = assets.filter((a) => String(a.role).toLowerCase() === 'environment');
  const vehicleAssets = assets.filter((a) => String(a.role).toLowerCase() === 'vehicle');
  const selectedCharObj = characterAssets.find((a) => a.id === selectedCharacter);
  const selectedEnvObj = environmentAssets.find((a) => a.id === selectedEnvironment);

  const fileSizeLabel = htmlContent
    ? htmlContent.length >= 1024 * 1024
      ? `${(htmlContent.length / (1024 * 1024)).toFixed(2)} MB`
      : `${(htmlContent.length / 1024).toFixed(1)} KB`
    : null;

  return (
    <div className="max-w-6xl mx-auto p-4 sm:p-6 space-y-6 text-slate-100 select-text">
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 border-b border-slate-800 pb-4">
        <div>
          <h2 className="text-lg font-bold text-white flex items-center gap-2">
            <Layers className="w-5 h-5 text-cyan-400" />
            Upload Three.js Assets & Scene Composer
          </h2>
          <p className="text-xs text-slate-400 mt-1">
            Upload your <code className="text-cyan-300">.html</code> or <code className="text-cyan-300">.js</code>{' '}
            characters, environments, vehicles, or custom category assets directly into the database so both the
            3D Studio and ChatGPT can compose scenes with them.
          </p>
        </div>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Upload & Category Panel */}
        <form
          onSubmit={handleImportSubmit}
          className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-4 shadow-xl"
        >
          <div className="flex items-center justify-between">
            <h3 className="text-sm font-bold text-white flex items-center gap-2">
              <Upload className="w-4 h-4 text-cyan-400" />
              1. Upload Asset File to Database
            </h3>
            <span className="text-[11px] font-mono text-slate-500">Max 25 MB</span>
          </div>

          <label
            onDragOver={(e) => {
              e.preventDefault();
              setIsDragging(true);
            }}
            onDragLeave={() => setIsDragging(false)}
            onDrop={handleDrop}
            className={`block border-2 border-dashed rounded-xl p-5 text-center cursor-pointer transition-colors ${
              isDragging
                ? 'border-cyan-400 bg-cyan-950/30'
                : 'border-slate-700 hover:border-cyan-500/60 bg-slate-950/70'
            }`}
          >
            <input
              type="file"
              accept=".html,.htm,.js,text/html,application/javascript"
              onChange={handleFileChange}
              className="hidden"
            />
            <Upload className="w-6 h-6 text-cyan-400 mx-auto mb-2" />
            <p className="text-xs font-semibold text-slate-200">
              {sourceFilename
                ? `Selected: ${sourceFilename}`
                : 'Drag & drop or click to choose a .html / .js Three.js file'}
            </p>
            <p className="text-[11px] text-slate-500 mt-1">
              {fileSizeLabel
                ? `${fileSizeLabel} loaded — ready to validate & save to database`
                : 'Supports compressed glTF rigs, Three r128/r160+ scripts, and procedural environments'}
            </p>
          </label>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-[11px] font-mono text-slate-400">Asset Category</label>
              <button
                type="button"
                onClick={() => setShowNewCategory((v) => !v)}
                className="text-[11px] font-medium text-cyan-400 hover:text-cyan-300 flex items-center gap-1"
              >
                <Plus className="w-3 h-3" />
                New Category
              </button>
            </div>

            {showNewCategory && (
              <div className="flex items-center gap-2">
                <input
                  type="text"
                  value={newCategoryInput}
                  onChange={(e) => setNewCategoryInput(e.target.value)}
                  placeholder="e.g. building, animal, weapon"
                  className="flex-1 bg-slate-950 border border-slate-700 focus:border-cyan-500 rounded-lg px-3 py-1.5 text-xs text-slate-100 outline-none"
                />
                <button
                  type="button"
                  onClick={handleCreateCustomCategory}
                  className="px-3 py-1.5 bg-cyan-600 hover:bg-cyan-500 text-white text-xs font-semibold rounded-lg"
                >
                  Add
                </button>
              </div>
            )}

            <div className="grid grid-cols-2 sm:grid-cols-4 gap-2">
              {categories.map((cat) => (
                <button
                  key={cat}
                  type="button"
                  onClick={() => handleRoleChange(cat)}
                  className={`py-2 px-2.5 rounded-lg border text-xs font-semibold flex items-center justify-center gap-1.5 transition-colors capitalize ${
                    role === cat
                      ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                      : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                  }`}
                >
                  {cat === 'character' ? (
                    <User className="w-3.5 h-3.5 flex-shrink-0" />
                  ) : cat === 'environment' ? (
                    <Home className="w-3.5 h-3.5 flex-shrink-0" />
                  ) : cat === 'vehicle' ? (
                    <Car className="w-3.5 h-3.5 flex-shrink-0" />
                  ) : cat === 'prop' ? (
                    <Box className="w-3.5 h-3.5 flex-shrink-0" />
                  ) : (
                    <Tag className="w-3.5 h-3.5 flex-shrink-0" />
                  )}
                  <span className="truncate">{cat}</span>
                </button>
              ))}
            </div>
          </div>

          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Asset ID</label>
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
                Uploaded & Verified "{importSuccess.id}" ({importSuccess.role})
              </div>
              <div className="font-mono text-[11px] text-slate-300">
                Meshes: {importSuccess.stats.meshCount} | Textures: {importSuccess.stats.textureCount} | Lights:{' '}
                {importSuccess.stats.lightCount} | Clips: {importSuccess.stats.clipCount}
              </div>
            </div>
          )}

          <button
            type="submit"
            disabled={importing || !htmlContent}
            className="w-full py-2.5 bg-cyan-600 hover:bg-cyan-500 disabled:opacity-40 text-white text-xs font-bold rounded-lg transition-colors flex items-center justify-center gap-2"
          >
            <Sparkles className="w-4 h-4" />
            {importing ? 'Verifying & Saving to Database...' : 'Upload & Save Asset'}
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
              2. Compose Multi-Character + Environment Scene
            </h3>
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
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Main Character</label>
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
                    {a.name || a.id} ({a.animations.length} clips)
                  </option>
                ))}
              </select>
            </div>

            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Environment Style</label>
              <select
                value={selectedEnvironment}
                onChange={(e) => setSelectedEnvironment(e.target.value)}
                className="w-full bg-slate-950 border border-slate-800 rounded-lg px-3 py-2 text-xs text-slate-100 outline-none"
              >
                <option value="">-- None --</option>
                {environmentAssets.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name || a.id} ({a.stats.meshCount} meshes)
                  </option>
                ))}
              </select>
            </div>
          </div>

          {selectedEnvObj && (
            <div className="p-2.5 bg-slate-950/80 border border-slate-800 rounded-lg text-[11px] text-slate-300 font-mono">
              Environment Details: {selectedEnvObj.stats.meshCount} meshes • {selectedEnvObj.stats.lightCount} lights •{' '}
              {selectedEnvObj.stats.textureCount} textures
            </div>
          )}

          {characterAssets.length > 0 && (
            <div className="space-y-1.5">
              <label className="text-[11px] font-mono text-slate-400 flex items-center gap-1.5">
                <Users className="w-3.5 h-3.5 text-cyan-400" />
                Supporting Characters (Multi-Select)
              </label>
              <div className="flex flex-wrap gap-2">
                {characterAssets.map((c) => {
                  const checked = selectedSupportingChars.includes(c.id);
                  return (
                    <label
                      key={c.id}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer flex items-center gap-1.5 ${
                        checked
                          ? 'bg-emerald-500/20 border-emerald-500 text-emerald-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400 hover:text-slate-200'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleSupportingChar(c.id)}
                        className="accent-emerald-500"
                      />
                      <span>{c.name || c.id}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">Auto NPCs (Varied Outfits)</label>
              <input
                type="number"
                min={0}
                max={6}
                value={autoNpcs}
                onChange={(e) => setAutoNpcs(Math.max(0, Math.min(6, Number(e.target.value) || 0)))}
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
                <option value="cyberpunk">Cyberpunk</option>
                <option value="night">Night</option>
              </select>
            </div>
          </div>

          {selectedCharObj && selectedCharObj.animations.length > 0 && (
            <div>
              <label className="block text-[11px] font-mono text-slate-400 mb-1">
                Main Character Animation ({selectedCharObj.animations.length} clips)
              </label>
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

          {vehicleAssets.length > 0 && (
            <div className="space-y-1.5">
              <label className="block text-[11px] font-mono text-slate-400">Uploaded Vehicles</label>
              <div className="flex flex-wrap gap-2">
                {vehicleAssets.map((v) => {
                  const checked = selectedVehicles.includes(v.id);
                  return (
                    <label
                      key={v.id}
                      className={`px-2.5 py-1.5 rounded-lg border text-xs cursor-pointer flex items-center gap-1.5 ${
                        checked
                          ? 'bg-cyan-500/20 border-cyan-500 text-cyan-300'
                          : 'bg-slate-950 border-slate-800 text-slate-400'
                      }`}
                    >
                      <input
                        type="checkbox"
                        checked={checked}
                        onChange={() => toggleVehicleAsset(v.id)}
                        className="accent-cyan-500"
                      />
                      <span>{v.name || v.id}</span>
                    </label>
                  );
                })}
              </div>
            </div>
          )}

          <div className="space-y-2">
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={autoVehicles}
                onChange={(e) => setAutoVehicles(e.target.checked)}
                className="accent-cyan-500"
              />
              <span>Automatically add matching cars/vehicles for the selected environment</span>
            </label>

            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={alignToFloor}
                onChange={(e) => setAlignToFloor(e.target.checked)}
                className="accent-emerald-500"
              />
              <span>Align character feet flush onto environment floor (Box3)</span>
            </label>
          </div>

          {composeError && (
            <div className="p-3 bg-rose-950/50 border border-rose-700/60 rounded-lg text-xs text-rose-200 flex items-start gap-2">
              <AlertCircle className="w-4 h-4 text-rose-400 flex-shrink-0 mt-0.5" />
              <span>{composeError}</span>
            </div>
          )}

          <button
            type="submit"
            disabled={composing || (!selectedCharacter && !selectedEnvironment && selectedSupportingChars.length === 0)}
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
          Saved Database Assets ({assets.length})
        </h3>

        {loading ? (
          <p className="text-xs text-slate-400">Loading saved assets...</p>
        ) : assets.length === 0 ? (
          <div className="p-4 bg-slate-950 border border-slate-800 rounded-lg text-xs text-slate-400">
            No custom assets uploaded yet. Select a file above to save it to your database.
          </div>
        ) : (
          <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
            {assets.map((asset) => (
              <div
                key={asset.id}
                className="bg-slate-950 border border-slate-800 rounded-lg p-3.5 flex items-start justify-between gap-3"
              >
                <div className="space-y-1 min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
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
