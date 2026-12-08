/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Code,
  Download,
  ExternalLink,
  Layers,
  Sparkles,
  Check,
  Play,
  FileJson,
  Cpu,
} from 'lucide-react';
import { SceneSpec } from '../types/scene';

interface SceneInspectorProps {
  scene: SceneSpec;
  onUpdateScene: (updated: Partial<SceneSpec>) => void;
}

export const SceneInspector: React.FC<SceneInspectorProps> = ({ scene, onUpdateScene }) => {
  const [copied, setCopied] = useState(false);
  const [activeTab, setActiveTab] = useState<'spec' | 'objects' | 'code'>('spec');
  const [customScript, setCustomScript] = useState(scene.customJsCode || '');

  const copyJson = () => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(JSON.stringify(scene, null, 2)).catch(() => {});
      }
    } catch {
      // fallback
    }
    setCopied(true);
    setTimeout(() => setCopied(false), 2000);
  };

  const handleApplyScript = () => {
    onUpdateScene({ customJsCode: customScript });
  };

  return (
    <div className="flex flex-col h-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl text-slate-100 font-sans">
      {/* Tabs */}
      <div className="bg-slate-950 px-4 py-2.5 border-b border-slate-800 flex items-center justify-between">
        <div className="flex items-center gap-2">
          <button
            onClick={() => setActiveTab('spec')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'spec' ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Scene Descriptor
          </button>
          <button
            onClick={() => setActiveTab('objects')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'objects' ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Objects & Lights ({scene.objects.length + scene.lights.length})
          </button>
          <button
            onClick={() => setActiveTab('code')}
            className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition-colors ${
              activeTab === 'code' ? 'bg-cyan-500/20 text-cyan-400' : 'text-slate-400 hover:text-slate-200'
            }`}
          >
            Sandboxed Script
          </button>
        </div>

        <div className="flex items-center gap-2">
          <a
            href={`/api/scenes/${scene.id}/export?format=html_standalone`}
            download={`${scene.id}-viewer.html`}
            className="flex items-center gap-1.5 px-2.5 py-1 bg-slate-800 hover:bg-slate-700 text-xs font-medium rounded-lg text-slate-300 transition-colors"
          >
            <Download className="w-3.5 h-3.5" />
            <span className="hidden sm:inline">Export Standalone HTML</span>
          </a>
          <button
            onClick={copyJson}
            className="p-1.5 bg-slate-800 hover:bg-slate-700 text-slate-300 rounded-lg text-xs transition-colors"
            title="Copy Scene JSON"
          >
            {copied ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <FileJson className="w-3.5 h-3.5" />}
          </button>
        </div>
      </div>

      {/* Tab Contents */}
      <div className="flex-1 overflow-y-auto p-4">
        {activeTab === 'spec' && (
          <div className="space-y-4">
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3">
              <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-500 uppercase block font-mono">Duration</span>
                <span className="text-base font-bold text-white">{scene.duration}s</span>
              </div>
              <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-500 uppercase block font-mono">Environment</span>
                <span className="text-base font-bold text-amber-400 capitalize">{scene.environment}</span>
              </div>
              <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-500 uppercase block font-mono">Camera FOV</span>
                <span className="text-base font-bold text-cyan-400">{scene.camera.fov}°</span>
              </div>
              <div className="bg-slate-950 p-3 rounded-lg border border-slate-800">
                <span className="text-[10px] text-slate-500 uppercase block font-mono">Animation Tracks</span>
                <span className="text-base font-bold text-purple-400">{scene.animations.length}</span>
              </div>
            </div>

            <div className="bg-slate-950 border border-slate-800 rounded-xl p-3">
              <span className="text-xs font-mono text-slate-400 block mb-2">// Raw Scene JSON:</span>
              <pre className="text-[11px] font-mono text-slate-300 overflow-x-auto max-h-96">
                {JSON.stringify(scene, null, 2)}
              </pre>
            </div>
          </div>
        )}

        {activeTab === 'objects' && (
          <div className="space-y-4">
            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-2">3D Objects & Meshes</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {scene.objects.map((obj) => (
                  <div key={obj.id} className="bg-slate-950 p-3 rounded-lg border border-slate-800 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">{obj.name}</span>
                      <span className="px-1.5 py-0.5 bg-slate-800 text-[10px] font-mono rounded text-slate-300">
                        {obj.geometry?.shape || obj.type}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-500">ID: {obj.id}</span>
                    <span className="text-[11px] font-mono text-cyan-400">
                      Pos: [{obj.position.join(', ')}]
                    </span>
                  </div>
                ))}
              </div>
            </div>

            <div>
              <h3 className="text-xs font-bold text-slate-400 uppercase tracking-wide mb-2">Lights Rig</h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                {scene.lights.map((l) => (
                  <div key={l.id} className="bg-slate-950 p-3 rounded-lg border border-slate-800 flex flex-col gap-1">
                    <div className="flex items-center justify-between">
                      <span className="text-xs font-bold text-white">{l.id}</span>
                      <span className="px-1.5 py-0.5 bg-amber-500/20 text-[10px] font-mono rounded text-amber-300 capitalize">
                        {l.type}
                      </span>
                    </div>
                    <span className="text-[11px] font-mono text-slate-400">
                      Intensity: {l.intensity} | Color: {l.color}
                    </span>
                  </div>
                ))}
              </div>
            </div>
          </div>
        )}

        {activeTab === 'code' && (
          <div className="space-y-3">
            <div className="text-xs text-slate-300">
              Provide optional custom procedural Three.js JavaScript to run in the isolated execution sandbox:
            </div>
            <textarea
              value={customScript}
              onChange={(e) => setCustomScript(e.target.value)}
              placeholder="// e.g. scene.fog = new THREE.FogExp2(0x0f172a, 0.05);"
              rows={12}
              className="w-full bg-slate-950 border border-slate-800 rounded-lg p-3 font-mono text-xs text-slate-200 outline-none focus:border-cyan-500"
            />
            <button
              onClick={handleApplyScript}
              className="flex items-center gap-1.5 px-4 py-2 bg-cyan-600 hover:bg-cyan-500 text-white rounded-lg text-xs font-semibold shadow-lg transition-all"
            >
              <Cpu className="w-4 h-4" />
              <span>Apply Script to Active Scene</span>
            </button>
          </div>
        )}
      </div>
    </div>
  );
};
