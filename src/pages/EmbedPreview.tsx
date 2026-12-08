/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { SceneSpec } from '../types/scene';
import { DEFAULT_SCENES } from '../server/defaultScenes';
import { McpPreviewWidget } from '../components/McpPreviewWidget';

export const EmbedPreview: React.FC = () => {
  const [scene, setScene] = useState<SceneSpec | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    // Extract sceneId from path /preview/:id or query ?sceneId=...
    const pathParts = window.location.pathname.split('/');
    const previewIdx = pathParts.indexOf('preview');
    let sceneId = previewIdx !== -1 && pathParts[previewIdx + 1] ? pathParts[previewIdx + 1] : null;

    if (!sceneId) {
      const urlParams = new URLSearchParams(window.location.search);
      sceneId = urlParams.get('sceneId') || urlParams.get('id');
    }

    if (!sceneId) {
      sceneId = 'bedroom-wakeup';
    }

    // Try fetching from API
    fetch(`/api/scenes/${sceneId}`)
      .then((res) => {
        if (!res.ok) throw new Error(`Scene not found: ${sceneId}`);
        return res.json();
      })
      .then((data) => {
        if (data.scene) {
          setScene(data.scene);
        } else {
          throw new Error('Scene not found');
        }
      })
      .catch((_err) => {
        // Fallback to local default scenes
        const matched = DEFAULT_SCENES.find((s) => s.id === sceneId) || DEFAULT_SCENES[0];
        setScene(matched);
      })
      .finally(() => {
        setLoading(false);
      });
  }, []);

  if (loading) {
    return (
      <div className="w-screen h-screen bg-slate-950 flex flex-col items-center justify-center text-slate-400 gap-3">
        <span className="w-8 h-8 rounded-full border-2 border-slate-800 border-t-cyan-500 animate-spin" />
        <span className="text-xs font-mono">Initializing Three.js MCP App...</span>
      </div>
    );
  }

  if (error || !scene) {
    return (
      <div className="w-screen h-screen bg-slate-950 flex flex-col items-center justify-center text-rose-400 gap-2 p-4 text-center">
        <h2 className="text-base font-bold">Failed to load 3D Scene</h2>
        <p className="text-xs text-slate-400">{error || 'Scene not found'}</p>
      </div>
    );
  }

  return (
    <div className="w-screen h-screen overflow-hidden bg-slate-950">
      <McpPreviewWidget scene={scene} isMcpEmbed={true} />
    </div>
  );
};
