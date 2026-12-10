/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { X, Upload, Play, Trash2, AlertTriangle, Loader2 } from 'lucide-react';
import type { AspectRatio, PreviewSession } from '../types/preview';

interface QuickSubmitDrawerProps {
  open: boolean;
  activePreviewId?: string;
  onClose: () => void;
  onPreviewCreated: (session: PreviewSession) => void;
}

interface PendingAssetFile {
  filename: string;
  mimeType: string;
  sizeBytes: number;
  dataBase64: string;
}

const SAMPLE_THREEJS_CODE = `import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

const container = document.getElementById('canvas-container') || document.body;
const scene = new THREE.Scene();
scene.background = new THREE.Color('#0b101b');

const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 100);
camera.position.set(3.2, 2.2, 4.2);

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
renderer.shadowMap.enabled = true;
container.appendChild(renderer.domElement);

const controls = new OrbitControls(camera, renderer.domElement);
controls.enableDamping = true;
controls.target.set(0, 0.8, 0);

const hemi = new THREE.HemisphereLight('#b6d4ff', '#1e293b', 0.9);
scene.add(hemi);

const dir = new THREE.DirectionalLight('#ffffff', 2.4);
dir.position.set(4, 6, 3);
dir.castShadow = true;
scene.add(dir);

const floor = new THREE.Mesh(
  new THREE.CircleGeometry(4, 48),
  new THREE.MeshStandardMaterial({ color: '#141b29', roughness: 0.75 })
);
floor.rotation.x = -Math.PI / 2;
floor.receiveShadow = true;
scene.add(floor);

const knot = new THREE.Mesh(
  new THREE.TorusKnotGeometry(0.65, 0.22, 128, 32),
  new THREE.MeshStandardMaterial({ color: '#22d3ee', roughness: 0.25, metalness: 0.7 })
);
knot.position.y = 1.1;
knot.castShadow = true;
scene.add(knot);

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

function animate(timeMs) {
  requestAnimationFrame(animate);
  const t = (timeMs || 0) * 0.001;
  knot.rotation.y = t * 0.9;
  knot.rotation.x = Math.sin(t * 0.6) * 0.35;
  controls.update();
  renderer.render(scene, camera);
}
requestAnimationFrame(animate);
`;

function arrayBufferToBase64(buf: ArrayBuffer): string {
  const bytes = new Uint8Array(buf);
  const chunks: string[] = [];
  const step = 0x8000;
  for (let i = 0; i < bytes.length; i += step) {
    chunks.push(String.fromCharCode(...bytes.subarray(i, i + step)));
  }
  return btoa(chunks.join(''));
}

export const QuickSubmitDrawer: React.FC<QuickSubmitDrawerProps> = ({
  open,
  activePreviewId,
  onClose,
  onPreviewCreated,
}) => {
  const [title, setTitle] = useState<string>('Custom Three.js Preview');
  const [code, setCode] = useState<string>(SAMPLE_THREEJS_CODE);
  const [aspectRatio, setAspectRatio] = useState<AspectRatio>('16:9');
  const [updateExisting, setUpdateExisting] = useState<boolean>(false);
  const [assets, setAssets] = useState<PendingAssetFile[]>([]);
  const [selectedSceneFile, setSelectedSceneFile] = useState<File | null>(null);
  const [submitting, setSubmitting] = useState<boolean>(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) return null;

  const handleSceneHtmlSelected = async (fileList: FileList | File[] | null) => {
    const file = fileList?.[0];
    if (!file) return;
    setError(null);
    try {
      const html = await file.text();
      if (!html.trim()) throw new Error('The selected HTML file is empty.');
      setCode(html);
      setSelectedSceneFile(file);
      setTitle(file.name.replace(/\\.(html?|HTML?)$/i, '') || 'Imported HTML Scene');
      setUpdateExisting(false);
    } catch (err: any) {
      setError(err?.message || `Could not read ${file.name}.`);
    }
  };

  const handleFilesSelected = async (fileList: FileList | null) => {
    if (!fileList) return;
    setError(null);
    const added: PendingAssetFile[] = [];
    for (const file of Array.from(fileList)) {
      try {
        const buf = await file.arrayBuffer();
        added.push({
          filename: file.name,
          mimeType: file.type || 'application/octet-stream',
          sizeBytes: file.size,
          dataBase64: arrayBufferToBase64(buf),
        });
      } catch {
        setError(`Failed reading "${file.name}".`);
      }
    }
    setAssets((prev) => [...prev, ...added]);
  };

  // HTML selected from the general Add Files picker is treated as the primary scene.
  const handleMixedFilesSelected = async (fileList: FileList | null) => {
    if (!fileList) return;
    const selected = Array.from(fileList);
    const htmlFiles = selected.filter((file) => /\.html?$/i.test(file.name));
    if (htmlFiles.length > 1) {
      setError('Choose one HTML scene at a time. Supporting assets can be selected alongside it.');
      return;
    }
    const supporting = selected.filter((file) => !/\.html?$/i.test(file.name));
    if (htmlFiles[0]) await handleSceneHtmlSelected(htmlFiles);
    if (supporting.length) await handleFilesSelected(supporting as any);
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    setError(null);
    if (!code.trim()) {
      setError('Paste valid Three.js HTML or JavaScript source code.');
      return;
    }

    setSubmitting(true);
    try {
      const useUpdate = Boolean(updateExisting && activePreviewId);
      const rawHtml = Boolean(selectedSceneFile && selectedSceneFile.name.match(/\.html?$/i));
      const url = rawHtml
        ? (useUpdate ? `/api/previews/${encodeURIComponent(activePreviewId!)}/upload-html` : '/api/previews/upload-html')
        : (useUpdate ? `/api/previews/${encodeURIComponent(activePreviewId!)}` : '/api/previews');
      const method = useUpdate ? 'PUT' : 'POST';

      const res = await fetch(url, rawHtml ? {
        method,
        headers: {
          'Content-Type': selectedSceneFile!.type || 'text/html',
          'X-Scene-Title': title.trim() || selectedSceneFile!.name,
          'X-Scene-Aspect-Ratio': aspectRatio,
        },
        body: selectedSceneFile!,
      } : {
        method,
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          title: title.trim() || 'Untitled Three.js Preview',
          code,
          aspectRatio,
          assets,
        }),
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.preview) {
        throw new Error(data.error || 'Preview submission failed.');
      }
      onPreviewCreated(data.preview);
      onClose();
    } catch (err: any) {
      setError(err?.message || 'Failed submitting preview code.');
    } finally {
      setSubmitting(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 bg-black/75 flex items-center justify-center p-4">
      <div className="w-full max-w-3xl max-h-[90vh] bg-[#111520] border border-[#242c3f] rounded-xl shadow-2xl flex flex-col overflow-hidden">
        <div className="h-12 border-b border-[#1e2433] px-4 flex items-center justify-between">
          <h2 className="text-sm font-semibold text-slate-100">
            Submit Three.js Scene Code
          </h2>
          <button
            onClick={onClose}
            aria-label="Close"
            className="w-7 h-7 rounded-lg hover:bg-[#1e2433] flex items-center justify-center text-slate-400 hover:text-slate-100"
          >
            <X className="w-4 h-4" />
          </button>
        </div>

        <form onSubmit={handleSubmit} className="flex-1 overflow-y-auto p-4 space-y-4">
          <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
            <div className="sm:col-span-2">
              <label className="block text-xs font-medium text-slate-300 mb-1">Scene Title</label>
              <input
                type="text"
                value={title}
                onChange={(e) => setTitle(e.target.value)}
                placeholder="e.g. Character Turnaround"
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-[#242c3f] text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
              />
            </div>

            <div>
              <label className="block text-xs font-medium text-slate-300 mb-1">Aspect Ratio</label>
              <select
                value={aspectRatio}
                onChange={(e) => setAspectRatio(e.target.value as AspectRatio)}
                className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-[#242c3f] text-sm text-slate-100 focus:outline-none focus:border-cyan-500"
              >
                <option value="16:9">16:9 Widescreen</option>
                <option value="9:16">9:16 Portrait</option>
                <option value="1:1">1:1 Square</option>
              </select>
            </div>
          </div>

          {activePreviewId && (
            <label className="flex items-center gap-2 text-xs text-slate-300 cursor-pointer">
              <input
                type="checkbox"
                checked={updateExisting}
                onChange={(e) => setUpdateExisting(e.target.checked)}
                className="accent-cyan-400 rounded"
              />
              <span>Update active preview revision instead of opening a new session</span>
            </label>
          )}

          <div className="rounded-lg border border-cyan-500/25 bg-cyan-950/20 p-3 space-y-2">
            <label className="block text-xs font-medium text-slate-200">Upload a complete scene file (.html / .htm)</label>
            <input
              type="file"
              accept=".html,.htm,text/html"
              onChange={(e) => handleSceneHtmlSelected(e.target.files)}
              className="block w-full text-xs text-slate-300 file:mr-3 file:px-3 file:py-1.5 file:rounded-md file:border-0 file:bg-cyan-500 file:text-slate-950 file:font-semibold"
            />
            <p className="text-[11px] text-slate-400">The HTML source will be loaded into the editor below and submitted as the actual scene, not as a supporting asset.</p>
          </div>

          <div>
            <label className="block text-xs font-medium text-slate-300 mb-1">
              Three.js HTML or JavaScript Code (editable)
            </label>
            <textarea
              value={code}
              onChange={(e) => { setCode(e.target.value); setSelectedSceneFile(null); }}
              rows={12}
              spellCheck={false}
              className="w-full px-3 py-2 rounded-lg bg-[#090b10] border border-[#242c3f] font-mono text-xs text-slate-200 focus:outline-none focus:border-cyan-500"
            />
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <label className="text-xs font-medium text-slate-300">
                Supporting Assets (.glb, .gltf, textures, .hdr, audio)
              </label>
              <label className="inline-flex items-center gap-1.5 px-2.5 py-1 rounded-lg bg-[#1a2030] hover:bg-[#232b40] border border-[#2a3349] text-xs text-slate-200 cursor-pointer">
                <Upload className="w-3.5 h-3.5 text-cyan-400" />
                <span>Add Files (HTML supported)</span>
                <input
                  type="file"
                  multiple
                  accept=".html,.htm,text/html,.glb,.gltf,.bin,.png,.jpg,.jpeg,.webp,.gif,.svg,.hdr,.exr,.mp3,.wav,.ogg,.m4a,.aac,.js,.mjs,.json,.mtl,.obj,.fbx,.mp4"
                  onChange={(e) => { void handleMixedFilesSelected(e.target.files); e.currentTarget.value = ''; }}
                  className="hidden"
                />
              </label>
            </div>

            {assets.length > 0 && (
              <div className="border border-[#1e2433] rounded-lg divide-y divide-[#1e2433] bg-[#090b10]">
                {assets.map((asset, idx) => (
                  <div key={`${asset.filename}-${idx}`} className="px-3 py-2 flex items-center justify-between text-xs">
                    <span className="font-mono text-slate-200 truncate">
                      {asset.filename}{' '}
                      <span className="text-slate-500">({Math.max(1, Math.round(asset.sizeBytes / 1024))} KB)</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => setAssets((prev) => prev.filter((_, i) => i !== idx))}
                      className="text-slate-400 hover:text-rose-400 ml-2"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                    </button>
                  </div>
                ))}
              </div>
            )}
          </div>

          {error && (
            <div className="flex items-center gap-2 text-xs text-rose-300 bg-rose-950/40 border border-rose-500/30 rounded-lg px-3 py-2">
              <AlertTriangle className="w-4 h-4 shrink-0" />
              <span>{error}</span>
            </div>
          )}

          <div className="flex items-center justify-end gap-2 pt-2 border-t border-[#1e2433]">
            <button
              type="button"
              onClick={onClose}
              className="px-3.5 py-2 rounded-lg text-xs font-medium text-slate-300 hover:text-white hover:bg-[#1e2433]"
            >
              Cancel
            </button>
            <button
              type="submit"
              disabled={submitting}
              className="inline-flex items-center gap-1.5 px-4 py-2 rounded-lg bg-cyan-500 hover:bg-cyan-400 disabled:bg-slate-800 text-slate-950 font-semibold text-xs whitespace-nowrap"
            >
              {submitting ? <Loader2 className="w-3.5 h-3.5 animate-spin" /> : <Play className="w-3.5 h-3.5" />}
              <span>{updateExisting && activePreviewId ? 'Update Preview' : 'Launch Preview'}</span>
            </button>
          </div>
        </form>
      </div>
    </div>
  );
};
