/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Copy,
  Check,
  Server,
  Key,
  ShieldCheck,
  Globe,
  Terminal,
  FileCode,
  ExternalLink,
  BookOpen,
  CheckCircle2,
} from 'lucide-react';

export const McpConnectionGuide: React.FC = () => {
  const [copiedKey, setCopiedKey] = useState<string | null>(null);

  const origin = typeof window !== 'undefined' ? window.location.origin : 'https://your-domain.com';

  const copyToClipboard = (text: string, key: string) => {
    try {
      if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
        navigator.clipboard.writeText(text).catch(() => {});
      }
    } catch {
      // fallback
    }
    setCopiedKey(key);
    setTimeout(() => setCopiedKey(null), 2000);
  };

  const curlTestInitialize = `curl -X POST ${origin}/mcp \\
  -H "Content-Type: application/json" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 1,
    "method": "initialize",
    "params": {
      "protocolVersion": "2025-11-25",
      "capabilities": {}
    }
  }'`;

  const curlTestCreateScene = `curl -X POST ${origin}/mcp \\
  -H "Content-Type: application/json" \\
  -d '{
    "jsonrpc": "2.0",
    "id": 2,
    "method": "tools/call",
    "params": {
      "name": "create_scene",
      "arguments": {
        "title": "Bedroom Awakening",
        "description": "Sleeping character wakes up when phone rings on nightstand",
        "duration": 8,
        "environment": "dawn"
      }
    }
  }'`;

  const openApiSpec = JSON.stringify(
    {
      openapi: '3.1.0',
      info: {
        title: 'Three.js 3D Preview MCP App for ChatGPT',
        version: '1.0.0',
        description:
          'Create, animate, simulate, and interactively preview 3D Three.js scenes, characters, camera shots, and video recordings directly inside ChatGPT conversation.',
      },
      servers: [{ url: origin }],
      paths: {
        '/mcp': {
          post: {
            summary: 'Execute Model Context Protocol JSON-RPC 2.0 command',
            operationId: 'executeMcpRpc',
            requestBody: {
              required: true,
              content: {
                'application/json': {
                  schema: {
                    type: 'object',
                    properties: {
                      jsonrpc: { type: 'string', example: '2.0' },
                      id: { type: 'integer', example: 1 },
                      method: { type: 'string', example: 'tools/call' },
                      params: { type: 'object' },
                    },
                    required: ['jsonrpc', 'id', 'method'],
                  },
                },
              },
            },
            responses: {
              '200': {
                description: 'JSON-RPC response containing 3D scene data and MCP App preview resource',
              },
            },
          },
        },
      },
    },
    null,
    2
  );

  return (
    <div className="flex flex-col gap-6 max-w-4xl mx-auto p-4 sm:p-6 text-slate-100 font-sans">
      {/* Title */}
      <div className="border-b border-slate-800 pb-5">
        <div className="flex items-center gap-2 text-cyan-400 font-mono text-xs uppercase mb-1 font-semibold">
          <Server className="w-4 h-4" />
          <span>Production Architecture & ChatGPT Integration</span>
        </div>
        <h1 className="text-xl sm:text-2xl font-bold text-white">
          Connecting Your Three.js MCP Server to ChatGPT
        </h1>
        <p className="text-slate-400 text-xs sm:text-sm mt-1">
          This server implements the official Model Context Protocol (MCP) 2025-11-25 &amp; MCP Apps UI standard (<code className="text-cyan-400 font-mono">ui://threejs/preview.html</code>) over Streamable HTTP, JSON-RPC 2.0 POST, and Server-Sent Events (SSE).
        </p>
      </div>

      {/* Troubleshooting Alert Card for "Couldn't reach MCP server" */}
      <div className="bg-amber-950/40 border border-amber-600/40 rounded-xl p-4 flex flex-col gap-2">
        <div className="flex items-center gap-2 text-amber-300 font-bold text-xs">
          <ShieldCheck className="w-4 h-4 text-amber-400 flex-shrink-0" />
          <span>Troubleshooting: &quot;Couldn&apos;t reach the MCP server&quot; Error in ChatGPT</span>
        </div>
        <p className="text-xs text-slate-300 leading-relaxed">
          ChatGPT runs on OpenAI cloud servers and must reach a public HTTPS URL. This error happens for 3 reasons:
        </p>
        <ul className="text-xs text-slate-300 space-y-1.5 list-disc pl-5">
          <li>
            <strong>Using AI Studio preview URL:</strong> The AI Studio URL is protected by Google SSO authentication, so external OpenAI servers cannot access it directly.
          </li>
          <li>
            <strong>Using localhost:</strong> ChatGPT cannot access <code className="text-amber-300 font-mono">localhost</code> without a public tunnel (such as ngrok or cloudflared).
          </li>
          <li>
            <strong>Render Free Tier Cold Start:</strong> On Render&apos;s free tier, inactive services sleep. Open your Render service URL in a browser tab first (e.g. <code className="text-amber-300 font-mono">https://your-service.onrender.com/health</code>) until it replies <code className="text-emerald-400 font-mono">{`{"status":"ok"}`}</code>, then reconnect in ChatGPT.
          </li>
        </ul>
      </div>

      {/* Production Endpoints Grid */}
      <div className="grid grid-cols-1 md:grid-cols-2 gap-4">
        {/* Endpoint 1: Universal MCP */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-cyan-400 font-mono">MCP Streamable HTTP / JSON-RPC</span>
              <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 text-[10px] rounded font-semibold">
                ACTIVE
              </span>
            </div>
            <p className="text-xs text-slate-300 mb-2">
              Primary endpoint for ChatGPT MCP Apps Connectors and StreamableHTTP clients.
            </p>
            <div className="bg-slate-950 p-2 rounded font-mono text-xs text-slate-200 border border-slate-800 break-all select-all">
              {origin}/mcp
            </div>
          </div>
          <button
            onClick={() => copyToClipboard(`${origin}/mcp`, 'mcp-url')}
            className="mt-3 flex items-center justify-center gap-1.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-medium rounded-lg text-slate-200 transition-colors"
          >
            {copiedKey === 'mcp-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy MCP Endpoint</span>
          </button>
        </div>

        {/* Endpoint 2: SSE Transport */}
        <div className="bg-slate-900 border border-slate-800 rounded-xl p-4 flex flex-col justify-between">
          <div>
            <div className="flex items-center justify-between mb-2">
              <span className="text-xs font-bold text-purple-400 font-mono">SSE Stream Transport</span>
              <span className="px-2 py-0.5 bg-purple-500/20 text-purple-400 text-[10px] rounded font-semibold">
                STREAMING
              </span>
            </div>
            <p className="text-xs text-slate-300 mb-2">
              For MCP clients that connect over Server-Sent Events (SSE).
            </p>
            <div className="bg-slate-950 p-2 rounded font-mono text-xs text-slate-200 border border-slate-800 break-all select-all">
              {origin}/mcp/sse
            </div>
          </div>
          <button
            onClick={() => copyToClipboard(`${origin}/mcp/sse`, 'sse-url')}
            className="mt-3 flex items-center justify-center gap-1.5 py-1.5 bg-slate-800 hover:bg-slate-700 text-xs font-medium rounded-lg text-slate-200 transition-colors"
          >
            {copiedKey === 'sse-url' ? <Check className="w-3.5 h-3.5 text-emerald-400" /> : <Copy className="w-3.5 h-3.5" />}
            <span>Copy SSE Endpoint</span>
          </button>
        </div>
      </div>

      {/* Step by step connection instructions */}
      <div className="bg-slate-900/90 border border-slate-800 rounded-xl p-5 space-y-4">
        <h2 className="text-sm font-bold text-white flex items-center gap-2">
          <BookOpen className="w-4 h-4 text-cyan-400" />
          <span>Step-by-Step: Adding This MCP Server to ChatGPT</span>
        </h2>

        <div className="space-y-3 text-xs text-slate-300">
          <div className="flex items-start gap-3 bg-slate-950 p-3 rounded-lg border border-slate-800/80">
            <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-400 font-bold flex items-center justify-center flex-shrink-0 text-[11px]">
              1
            </span>
            <div>
              <p className="font-semibold text-slate-200">Open ChatGPT GPT Editor</p>
              <p className="text-slate-400 mt-0.5">
                Navigate to <strong>ChatGPT &gt; Explore GPTs &gt; Create a GPT &gt; Configure</strong>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-950 p-3 rounded-lg border border-slate-800/80">
            <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-400 font-bold flex items-center justify-center flex-shrink-0 text-[11px]">
              2
            </span>
            <div>
              <p className="font-semibold text-slate-200">Add Custom Action or MCP Server</p>
              <p className="text-slate-400 mt-0.5">
                Under <strong>Actions</strong>, click <strong>Create new action</strong>. Paste the OpenAPI Schema below or import from URL <code className="text-cyan-400">{origin}/mcp/manifest.json</code>.
              </p>
            </div>
          </div>

          <div className="flex items-start gap-3 bg-slate-950 p-3 rounded-lg border border-slate-800/80">
            <span className="w-5 h-5 rounded-full bg-cyan-500/20 text-cyan-400 font-bold flex items-center justify-center flex-shrink-0 text-[11px]">
              3
            </span>
            <div className="flex-1 min-w-0">
              <div className="flex items-center justify-between gap-2">
                <p className="font-semibold text-slate-200">Optional GPT Prompt Instructions for ChatGPT</p>
                <button
                  onClick={() =>
                    copyToClipboard(
                      `When I upload Three.js .html or .js files in chat, automatically read their full contents (encode bytes as UTF-8 base64 using Python base64.b64encode when possible, and never pass /mnt/data/... paths), infer each file's role ("character", "environment", or "prop"), import them with import_html_asset, compose them with create_scene, call render_video (MP4), poll get_render_status until completed, and share the interactive preview plus the clickable video download URL.`,
                      'gpt-instructions'
                    )
                  }
                  className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
                >
                  {copiedKey === 'gpt-instructions' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
                  <span>Copy Instructions</span>
                </button>
              </div>
              <p className="text-slate-400 mt-0.5">
                The MCP server already sends upload instructions automatically during handshake. If you also want to paste them into a Custom GPT&apos;s Instructions box, use:
              </p>
              <div className="mt-1.5 p-2.5 bg-slate-900 border border-slate-800 rounded font-mono text-[10px] text-slate-300 leading-relaxed select-all">
                When I upload Three.js .html or .js files in chat, automatically read their full contents (encode bytes as UTF-8 base64 using Python base64.b64encode when possible, and never pass /mnt/data/... paths), infer each file&apos;s role (&quot;character&quot;, &quot;environment&quot;, or &quot;prop&quot;), import them with import_html_asset, compose them with create_scene, call render_video (MP4), poll get_render_status until completed, and share the interactive preview plus the clickable video download URL.
              </div>
            </div>
          </div>
        </div>
      </div>

      {/* Terminal cURL Verification Commands */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Terminal className="w-4 h-4 text-emerald-400" />
            <h2 className="text-sm font-bold text-white">Verify Handshake via Terminal (cURL)</h2>
          </div>
          <button
            onClick={() => copyToClipboard(curlTestInitialize, 'curl-init')}
            className="flex items-center gap-1 text-[11px] text-cyan-400 hover:text-cyan-300"
          >
            {copiedKey === 'curl-init' ? <Check className="w-3 h-3" /> : <Copy className="w-3 h-3" />}
            <span>Copy cURL</span>
          </button>
        </div>
        <pre className="bg-slate-950 p-3 rounded-lg text-slate-300 font-mono text-[11px] overflow-x-auto border border-slate-800">
          {curlTestInitialize}
        </pre>
      </div>

      {/* Render.com Deployment Configuration Card */}
      <div className="bg-slate-900 border border-slate-800 rounded-xl p-5 space-y-3">
        <div className="flex items-center gap-2">
          <Globe className="w-4 h-4 text-cyan-400" />
          <h2 className="text-sm font-bold text-white">Deploying to Render (render.com)</h2>
        </div>
        <p className="text-xs text-slate-300">
          This project includes a turnkey <code className="text-cyan-400">render.yaml</code> blueprint. To deploy on Render:
        </p>
        <div className="space-y-2 text-xs">
          <div className="bg-slate-950 p-3 rounded-lg border border-slate-800 space-y-1 font-mono text-[11px]">
            <div><strong>Environment:</strong> <span className="text-cyan-300">Node</span></div>
            <div><strong>Build Command:</strong> <span className="text-emerald-300">npm install --legacy-peer-deps &amp;&amp; npm run build</span></div>
            <div><strong>Start Command:</strong> <span className="text-emerald-300">npm start</span></div>
            <div><strong>Health Check Path:</strong> <span className="text-purple-300">/health</span></div>
            <div><strong>Auto-Provisioned Blueprint:</strong> <span className="text-amber-300">render.yaml</span></div>
          </div>
          <p className="text-slate-400 text-[11px]">
            Once deployed on Render, update ChatGPT's custom action or MCP server URL with your new Render URL (e.g. <code className="text-cyan-400">https://your-app.onrender.com/mcp</code>).
          </p>
        </div>
      </div>
    </div>
  );
};
