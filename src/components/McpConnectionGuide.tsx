/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import { Copy, Check, Server, Terminal, Wrench } from 'lucide-react';

const TOOLS_SUMMARY = [
  {
    name: 'preview_threejs_scene',
    desc: 'Create a temporary working preview from ChatGPT-authored Three.js HTML/JS code and uploaded supporting assets.',
  },
  {
    name: 'update_threejs_preview',
    desc: 'Refresh an active preview session with revised code or assets without altering any saved scene snapshot.',
  },
  {
    name: 'save_threejs_scene',
    desc: 'Save the exact displayed preview as an immutable numbered snapshot (Scene 1, Scene 2, ...).',
  },
  {
    name: 'list_saved_scenes',
    desc: 'List all saved numbered scenes with metadata, thumbnails, save timestamps, and download links.',
  },
  {
    name: 'open_saved_scene',
    desc: 'Reopen any previously saved numbered scene into a fresh temporary working preview.',
  },
  {
    name: 'download_threejs_scene',
    desc: 'Export a saved scene or preview as standalone HTML, raw Three.js source, or a ZIP package with README.',
  },
  {
    name: 'export_scene_video',
    desc: 'Export a recorded WebM or FFmpeg-transcoded MP4 video captured from the live WebGL preview canvas.',
  },
];

export const McpConnectionGuide: React.FC = () => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);
  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com';

  const copyText = (text: string, key: string) => {
    navigator.clipboard?.writeText(text).catch(() => {});
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 1800);
  };

  const sampleRpc = `curl -X POST ${origin}/mcp \\
  -H "Content-Type: application/json" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "tools/list",
    "params": {}
  }'`;

  return (
    <div className="max-w-4xl mx-auto p-6 space-y-6 text-slate-100">
      <div className="border-b border-[#1e2433] pb-4">
        <div className="flex items-center gap-2 text-cyan-400 font-mono text-xs uppercase font-semibold">
          <Server className="w-4 h-4" />
          <span>MCP Server Configuration</span>
        </div>
        <h1 className="text-xl font-semibold text-slate-50 mt-1">
          Connecting ChatGPT to the Three.js Preview MCP
        </h1>
        <p className="text-xs text-slate-400 mt-1 leading-relaxed">
          This server strictly executes and previews Three.js HTML or JavaScript code supplied by ChatGPT (<code className="font-mono text-cyan-300">ui://threejs/preview.html</code>) without generating or altering scenes on its own.
        </p>
      </div>

      {/* Endpoints */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-[#111520] border border-[#1e2433] rounded-xl p-4 space-y-2">
          <div className="text-xs font-mono font-semibold text-cyan-300">Streamable HTTP / JSON-RPC</div>
          <div className="bg-[#090b10] border border-[#1e2433] rounded-lg px-3 py-2 font-mono text-xs text-slate-200 break-all select-all">
            {origin}/mcp
          </div>
          <button
            onClick={() => copyText(`${origin}/mcp`, 'mcp')}
            className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white bg-[#1a2030] hover:bg-[#232b40] px-3 py-1.5 rounded-lg transition-colors"
          >
            {copiedKey === 'mcp' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy Endpoint</span>
          </button>
        </div>

        <div className="bg-[#111520] border border-[#1e2433] rounded-xl p-4 space-y-2">
          <div className="text-xs font-mono font-semibold text-emerald-300">Server-Sent Events (SSE)</div>
          <div className="bg-[#090b10] border border-[#1e2433] rounded-lg px-3 py-2 font-mono text-xs text-slate-200 break-all select-all">
            {origin}/mcp/sse
          </div>
          <button
            onClick={() => copyText(`${origin}/mcp/sse`, 'sse')}
            className="inline-flex items-center gap-1.5 text-xs text-slate-300 hover:text-white bg-[#1a2030] hover:bg-[#232b40] px-3 py-1.5 rounded-lg transition-colors"
          >
            {copiedKey === 'sse' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy SSE URL</span>
          </button>
        </div>
      </div>

      {/* Tools Reference */}
      <div className="bg-[#111520] border border-[#1e2433] rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
          <Wrench className="w-4 h-4 text-cyan-400" />
          <span>Exposed MCP Tools (7)</span>
        </div>
        <div className="divide-y divide-[#1e2433]">
          {TOOLS_SUMMARY.map((t) => (
            <div key={t.name} className="py-2.5 flex flex-col sm:flex-row sm:items-baseline gap-1 sm:gap-4">
              <code className="font-mono text-xs text-cyan-300 shrink-0 w-52">{t.name}</code>
              <span className="text-xs text-slate-400">{t.desc}</span>
            </div>
          ))}
        </div>
      </div>

      {/* cURL Check */}
      <div className="bg-[#111520] border border-[#1e2433] rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2 text-sm font-semibold text-slate-100">
            <Terminal className="w-4 h-4 text-emerald-400" />
            <span>Verify Tool List via cURL</span>
          </div>
          <button
            onClick={() => copyText(sampleRpc, 'curl')}
            className="inline-flex items-center gap-1 text-xs text-cyan-400 hover:text-cyan-300"
          >
            {copiedKey === 'curl' ? <Check className="w-3.5 h-3.5" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy</span>
          </button>
        </div>
        <pre className="bg-[#090b10] border border-[#1e2433] rounded-lg p-3 font-mono text-xs text-slate-300 overflow-x-auto">
          {sampleRpc}
        </pre>
      </div>
    </div>
  );
};
