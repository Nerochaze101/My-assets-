/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useEffect, useState } from 'react';
import { ShieldCheck, Activity, Eye, AlertTriangle, Layers, Play, Pause, RotateCcw, ChevronUp, ChevronDown, CheckCircle } from 'lucide-react';
import type { SceneSpec } from '../types/scene';
import type { LivePreviewState, InspectionIssue } from '../server/liveInspectionStore';

interface LiveInspectionOverlayProps {
  scene: SceneSpec;
  currentTime: number;
  isPlaying: boolean;
  onSeek: (time: number) => void;
}

export const LiveInspectionOverlay: React.FC<LiveInspectionOverlayProps> = ({
  scene,
  currentTime,
  isPlaying,
  onSeek,
}) => {
  const [state, setState] = useState<LivePreviewState | null>(null);
  const [profile, setProfile] = useState<'light' | 'balanced' | 'intensive'>('balanced');
  const [enabled, setEnabled] = useState(true);
  const [showTimeline, setShowTimeline] = useState(false);
  const [selectedIssue, setSelectedIssue] = useState<InspectionIssue | null>(null);

  // Format time as HH:MM:SS.mmm
  const formatTime = (t: number) => {
    const hrs = Math.floor(t / 3600);
    const mins = Math.floor((t % 3600) / 60);
    const secs = t % 60;
    const millis = Math.round((secs % 1) * 1000);
    return `${String(hrs).padStart(2, '0')}:${String(mins).padStart(2, '0')}:${String(Math.floor(secs)).padStart(2, '0')}.${String(millis).padStart(3, '0')}`;
  };

  useEffect(() => {
    let timer: number = 0;
    const fetchState = async () => {
      try {
        const res = await fetch(`/api/scenes/${encodeURIComponent(scene.id)}/live-state`);
        if (res.ok) {
          const data = await res.json();
          setState(data);
        }
      } catch {}
    };

    fetchState();
    timer = window.setInterval(fetchState, 1500);
    return () => clearInterval(timer);
  }, [scene.id]);

  const handleProfileChange = async (p: 'light' | 'balanced' | 'intensive') => {
    setProfile(p);
    try {
      await fetch(`/api/scenes/${encodeURIComponent(scene.id)}/live-profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile: p, enabled }),
      });
    } catch {}
  };

  const handleToggleEnabled = async () => {
    const next = !enabled;
    setEnabled(next);
    try {
      await fetch(`/api/scenes/${encodeURIComponent(scene.id)}/live-profile`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ profile, enabled: next }),
      });
    } catch {}
  };

  const statusColor = (st?: string) => {
    switch (st) {
      case 'Issue Detected': return 'bg-amber-500/20 text-amber-300 border-amber-500/40';
      case 'Assistant Inspecting': return 'bg-cyan-500/20 text-cyan-300 border-cyan-500/40';
      case 'Repairing': return 'bg-rose-500/20 text-rose-300 border-rose-500/40';
      case 'Verification': return 'bg-emerald-500/20 text-emerald-300 border-emerald-500/40';
      default: return 'bg-slate-800/80 text-emerald-400 border-emerald-500/30';
    }
  };

  return (
    <>
      {/* Top-Right Live Inspection Header Badge */}
      <div className="absolute top-3 right-3 z-20 flex items-center gap-2 bg-slate-950/85 border border-slate-800 px-3 py-1.5 rounded-xl shadow-lg backdrop-blur-md text-xs font-mono text-slate-200">
        <div className="flex items-center gap-1.5">
          <span className={`w-2 h-2 rounded-full ${enabled ? 'bg-emerald-400 animate-pulse' : 'bg-slate-500'}`} />
          <span className="font-bold tracking-wide text-slate-100">LIVE INSPECTION</span>
        </div>
        <span className="text-slate-700">|</span>
        <span className={`px-2 py-0.5 rounded border text-[10px] font-semibold ${statusColor(state?.status)}`}>
          {enabled ? (state?.status || 'Monitoring') : 'Paused'}
        </span>
        <button
          onClick={handleToggleEnabled}
          className={`ml-1 px-2 py-0.5 rounded text-[10px] font-medium transition-colors ${
            enabled ? 'bg-emerald-500/20 text-emerald-300 hover:bg-emerald-500/30' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
          }`}
        >
          {enabled ? 'Active' : 'Disabled'}
        </button>
      </div>

      {/* Top-Left Telemetry Overlay (Timestamp, Frame, Character, Animation) */}
      <div className="absolute top-3 left-3 z-20 flex flex-col gap-1 bg-slate-950/80 border border-slate-800 px-3 py-2 rounded-xl shadow-md backdrop-blur-md text-[11px] font-mono text-slate-300">
        <div className="flex items-center gap-2 font-bold text-cyan-400">
          <Activity className="w-3.5 h-3.5" />
          <span>{formatTime(currentTime)}</span>
          <span className="text-slate-600">|</span>
          <span className="text-slate-400">FPS: {state?.fps || 30}</span>
        </div>
        <div className="flex items-center gap-2 text-[10px] text-slate-400">
          <span>Char: <strong className="text-slate-200">{state?.activeCharacter || 'Hero Subject'}</strong></span>
          <span>•</span>
          <span>Anim: <strong className="text-slate-200">{state?.activeAnimation || 'Idle'}</strong></span>
        </div>
      </div>

      {/* Bottom Floating Issue Timeline Bar / Drawer */}
      <div className="absolute bottom-16 right-4 z-20 flex flex-col items-end">
        {showTimeline && (
          <div className="w-80 sm:w-96 max-h-96 bg-slate-900/95 border border-slate-800 rounded-2xl shadow-2xl backdrop-blur-xl p-4 flex flex-col gap-3 mb-2 text-slate-100 animate-in fade-in slide-in-from-bottom-2">
            <div className="flex items-center justify-between border-b border-slate-800 pb-2">
              <div className="flex items-center gap-2">
                <AlertTriangle className="w-4 h-4 text-amber-400" />
                <h4 className="text-xs font-bold text-white">Issue Timeline ({state?.issues?.length || 0})</h4>
              </div>
              <div className="flex items-center gap-1.5">
                {(['light', 'balanced', 'intensive'] as const).map((p) => (
                  <button
                    key={p}
                    onClick={() => handleProfileChange(p)}
                    className={`px-1.5 py-0.5 text-[9px] rounded uppercase font-mono ${
                      profile === p ? 'bg-cyan-500 text-slate-950 font-bold' : 'bg-slate-800 text-slate-400 hover:text-slate-200'
                    }`}
                  >
                    {p[0]}
                  </button>
                ))}
              </div>
            </div>

            <div className="overflow-y-auto max-h-72 flex flex-col gap-2 pr-1 no-scrollbar">
              {(!state?.issues || state.issues.length === 0) ? (
                <div className="py-8 text-center text-slate-500 text-xs">
                  <ShieldCheck className="w-8 h-8 mx-auto mb-2 text-slate-700" />
                  No anomalies detected. Scene telemetry is healthy.
                </div>
              ) : (
                state.issues.map((iss) => (
                  <div
                    key={iss.id}
                    onClick={() => {
                      setSelectedIssue(iss);
                      onSeek(iss.timestamp);
                    }}
                    className={`p-2.5 rounded-xl border text-xs cursor-pointer transition-all flex gap-3 items-center ${
                      selectedIssue?.id === iss.id
                        ? 'bg-cyan-950/40 border-cyan-500/50 text-white'
                        : 'bg-slate-950/60 border-slate-800/80 text-slate-300 hover:bg-slate-800/50'
                    }`}
                  >
                    {iss.screenshot && (
                      <img src={iss.screenshot} alt="Issue" className="w-12 h-12 object-cover rounded-lg border border-slate-700 flex-shrink-0" />
                    )}
                    <div className="flex-1 min-w-0">
                      <div className="flex items-center justify-between mb-0.5">
                        <span className="font-mono text-[10px] text-cyan-400 font-semibold">{iss.formattedTime}</span>
                        <span className={`px-1.5 py-0.2 rounded text-[9px] uppercase font-bold ${
                          iss.severity === 'critical' ? 'bg-rose-500/20 text-rose-300' : 'bg-amber-500/20 text-amber-300'
                        }`}>
                          {iss.severity}
                        </span>
                      </div>
                      <p className="text-[11px] text-slate-200 truncate">{iss.explanation}</p>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        )}

        <button
          onClick={() => setShowTimeline(!showTimeline)}
          className="flex items-center gap-2 px-3.5 py-2 bg-slate-900/90 border border-slate-700/80 rounded-full shadow-xl hover:bg-slate-800 text-xs font-semibold text-slate-200 backdrop-blur-md transition-all"
        >
          <AlertTriangle className="w-4 h-4 text-amber-400" />
          <span>Issues ({state?.issues?.length || 0})</span>
          {showTimeline ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronUp className="w-3.5 h-3.5" />}
        </button>
      </div>
    </>
  );
};
