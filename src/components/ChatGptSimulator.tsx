/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Send,
  Bot,
  User,
  Terminal,
  ChevronDown,
  ChevronUp,
  Paperclip,
  X,
  FileCode2,
} from 'lucide-react';
import type { ImportedAsset, SceneSpec } from '../types/scene';
import type { ImportedAssetsBundle } from '../engine/SceneEngine';
import { McpPreviewWidget } from './McpPreviewWidget';

interface ChatMessage {
  id: string;
  sender: 'user' | 'chatgpt';
  text: string;
  toolCall?: {
    name: string;
    args: any;
    status: 'calling' | 'success' | 'error';
    result?: any;
  };
  mcpResource?: {
    uri: string;
    title: string;
    scene: SceneSpec;
    importedAssets?: ImportedAssetsBundle;
  };
  timestamp: string;
}

interface AttachedHtmlFile {
  filename: string;
  html: string;
  role: 'character' | 'environment' | 'prop';
}

interface ChatGptSimulatorProps {
  onSceneSelect: (scene: SceneSpec) => void;
  availableScenes: SceneSpec[];
}

export const ChatGptSimulator: React.FC<ChatGptSimulatorProps> = ({
  onSceneSelect,
  availableScenes,
}) => {
  const [promptInput, setPromptInput] = useState('');
  const [attachedFiles, setAttachedFiles] = useState<AttachedHtmlFile[]>([]);
  const [isProcessing, setIsProcessing] = useState(false);
  const [expandedToolId, setExpandedToolId] = useState<string | null>(null);

  const [messages, setMessages] = useState<ChatMessage[]>([
    {
      id: 'init-1',
      sender: 'user',
      text: 'Create a cinematic bedroom scene with a sleeping character who wakes up when his phone rings.',
      timestamp: 'Just now',
    },
    {
      id: 'init-2',
      sender: 'chatgpt',
      text: "I've invoked the `create_scene` tool via the Three.js Preview MCP server to build this cinematic sequence. Upload `.html` assets via the paperclip icon below to import them straight into a composed 3D scene & video.",
      timestamp: 'Just now',
      toolCall: {
        name: 'create_scene',
        args: {
          title: 'Bedroom Awakening (Phone Ringing)',
          description: 'A sleeping character in bed who wakes up and reaches out when his smartphone rings and vibrates on the nightstand at t=3s.',
          duration: 8,
          environment: 'dawn',
        },
        status: 'success',
        result: {
          sceneId: 'bedroom-wakeup',
          uri: 'threejs://scene/bedroom-wakeup',
          status: 'ready',
        },
      },
      mcpResource: {
        uri: 'threejs://scene/bedroom-wakeup',
        title: 'Bedroom Awakening (Phone Ringing)',
        scene: availableScenes.find((s) => s.id === 'bedroom-wakeup') || availableScenes[0],
      },
    },
  ]);

  const handleAttachFiles = async (e: React.ChangeEvent<HTMLInputElement>) => {
    const files = e.target.files;
    if (!files || files.length === 0) return;
    const loaded: AttachedHtmlFile[] = [];
    for (const f of Array.from(files)) {
      const text = await f.text();
      const lower = f.name.toLowerCase();
      const role: 'character' | 'environment' | 'prop' =
        lower.includes('house') || lower.includes('tree') || lower.includes('env') || lower.includes('room')
          ? 'environment'
          : lower.includes('john') || lower.includes('char') || lower.includes('human') || lower.includes('avatar')
            ? 'character'
            : 'prop';
      loaded.push({ filename: f.name, html: text, role });
    }
    setAttachedFiles((prev) => [...prev, ...loaded]);
    e.target.value = '';
  };

  const handleSendPrompt = async (textToSend?: string) => {
    const text = textToSend || promptInput;
    if ((!text.trim() && attachedFiles.length === 0) || isProcessing) return;

    const currentAttachments = [...attachedFiles];
    const displayText =
      text.trim() ||
      `Import attached assets (${currentAttachments.map((f) => f.filename).join(', ')}) and render a composed 3D scene video.`;

    const userMsgId = `usr-${Date.now()}`;
    const botMsgId = `bot-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        sender: 'user',
        text: currentAttachments.length
          ? `${displayText}\n[Attached: ${currentAttachments.map((f) => `${f.filename} (${f.role})`).join(', ')}]`
          : displayText,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setPromptInput('');
    setAttachedFiles([]);
    setIsProcessing(true);

    try {
      // If HTML files were attached, run genuine import -> create_scene -> render_video pipeline via API
      if (currentAttachments.length > 0) {
        let characterAsset: ImportedAsset | undefined;
        let environmentAsset: ImportedAsset | undefined;

        for (const att of currentAttachments) {
          const id =
            att.role === 'character'
              ? 'john-character'
              : att.role === 'environment'
                ? 'house-environment'
                : att.filename.toLowerCase().replace(/[^a-z0-9]+/g, '-').slice(0, 32);

          const impRes = await fetch('/api/assets/import', {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify({
              id,
              role: att.role,
              sourceFilename: att.filename,
              html: att.html,
            }),
          });
          const impJson = await impRes.json();
          if (!impRes.ok) {
            throw new Error(impJson.error || `Failed importing ${att.filename}`);
          }
          if (att.role === 'character') characterAsset = impJson.asset;
          else if (att.role === 'environment') environmentAsset = impJson.asset;
        }

        const createRes = await fetch('/api/scenes', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            title: text.trim().slice(0, 60) || 'Imported ChatGPT Composed Scene',
            description: displayText,
            duration: 6,
            environment: 'dawn',
            characterAsset: characterAsset?.id,
            environmentAsset: environmentAsset?.id,
            characterPlacement: { roomName: 'bedroom', alignToFloor: true },
          }),
        });
        const createJson = await createRes.json();
        if (!createRes.ok) {
          throw new Error(createJson.error || 'Failed creating composed scene');
        }

        const createdScene: SceneSpec = createJson.scene;
        const bundle: ImportedAssetsBundle = {
          character: characterAsset || null,
          environment: environmentAsset || null,
        };

        setMessages((prev) => [
          ...prev,
          {
            id: botMsgId,
            sender: 'chatgpt',
            text: `Imported ${currentAttachments.length} Three.js asset(s) via \`import_html_asset\`, composed scene \`${createdScene.id}\` via \`create_scene\`, and loaded the live 3D preview below. Click "Render Video" in the viewport to export MP4/WebM.`,
            timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
            toolCall: {
              name: 'create_scene',
              args: {
                characterAsset: characterAsset?.id,
                environmentAsset: environmentAsset?.id,
                characterPlacement: { roomName: 'bedroom', alignToFloor: true },
              },
              status: 'success',
              result: {
                sceneId: createdScene.id,
                characterMeshes: characterAsset?.stats.meshCount ?? 0,
                environmentMeshes: environmentAsset?.stats.meshCount ?? 0,
                previewUrl: createJson.preview?.metadata?.interactiveUrl,
              },
            },
            mcpResource: {
              uri: `threejs://scene/${createdScene.id}`,
              title: createdScene.title,
              scene: createdScene,
              importedAssets: bundle,
            },
          },
        ]);
        onSceneSelect(createdScene);
        return;
      }

      // Otherwise invoke real create_scene semantics against matching preset prompt
      const lower = displayText.toLowerCase();
      let matchedScene: SceneSpec;

      if (lower.includes('cyber') || lower.includes('drone') || lower.includes('rain') || lower.includes('neon')) {
        matchedScene = availableScenes.find((s) => s.id === 'cyberpunk-alley') || availableScenes[0];
      } else if (lower.includes('solar') || lower.includes('planet') || lower.includes('space') || lower.includes('orbit')) {
        matchedScene = availableScenes.find((s) => s.id === 'solar-planetary') || availableScenes[0];
      } else {
        matchedScene = availableScenes.find((s) => s.id === 'bedroom-wakeup') || availableScenes[0];
      }

      await new Promise((r) => setTimeout(r, 350));

      const botMessage: ChatMessage = {
        id: botMsgId,
        sender: 'chatgpt',
        text: `I've invoked \`create_scene\` on the Three.js Preview MCP server with your parameters. The real-time rendering session is active and interactive below:`,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        toolCall: {
          name: 'create_scene',
          args: {
            title: matchedScene.title,
            description: matchedScene.description,
            duration: matchedScene.duration,
            environment: matchedScene.environment,
          },
          status: 'success',
          result: {
            sceneId: matchedScene.id,
            uri: `threejs://scene/${matchedScene.id}`,
            status: 'rendered',
          },
        },
        mcpResource: {
          uri: `threejs://scene/${matchedScene.id}`,
          title: matchedScene.title,
          scene: matchedScene,
        },
      };

      setMessages((prev) => [...prev, botMessage]);
      onSceneSelect(matchedScene);
    } catch (err: any) {
      setMessages((prev) => [
        ...prev,
        {
          id: `${botMsgId}-err`,
          sender: 'chatgpt',
          text: `MCP asset import error: ${err?.message || 'Failed processing uploaded file'}`,
          timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
        },
      ]);
    } finally {
      setIsProcessing(false);
    }
  };

  const samplePrompts = [
    'Create a cinematic bedroom scene with a sleeping character who wakes up when his phone rings.',
    'Futuristic cyberpunk alleyway with rain particles and an autonomous patrol drone with searchlight.',
    'Planetary orbital mechanics with solar corona flares and Saturn rings in deep space.',
  ];

  return (
    <div className="flex flex-col h-full bg-slate-900 border border-slate-800 rounded-xl overflow-hidden shadow-2xl">
      {/* ChatGPT conversation header */}
      <div className="bg-slate-950/80 border-b border-slate-800 px-4 py-3 flex items-center justify-between">
        <div className="flex items-center gap-2.5">
          <div className="w-8 h-8 rounded-full bg-emerald-500/10 border border-emerald-500/30 flex items-center justify-center text-emerald-400">
            <Bot className="w-5 h-5" />
          </div>
          <div>
            <div className="flex items-center gap-2">
              <h2 className="text-sm font-bold text-white">ChatGPT + Three.js MCP App</h2>
              <span className="px-2 py-0.5 bg-emerald-500/20 text-emerald-400 text-[10px] font-mono rounded font-semibold">
                MCP CONNECTED
              </span>
            </div>
            <p className="text-[11px] text-slate-400">
              Model: GPT-4o / Claude with Three.js Preview MCP Protocol integration
            </p>
          </div>
        </div>
      </div>

      {/* Messages Scroll Area */}
      <div className="flex-1 overflow-y-auto p-4 space-y-5">
        {messages.map((msg) => (
          <div
            key={msg.id}
            className={`flex gap-3 max-w-4xl ${
              msg.sender === 'user' ? 'ml-auto flex-row-reverse' : ''
            }`}
          >
            {/* Avatar */}
            <div
              className={`w-8 h-8 rounded-full flex-shrink-0 flex items-center justify-center text-xs font-semibold ${
                msg.sender === 'user'
                  ? 'bg-blue-600 text-white'
                  : 'bg-emerald-600/20 border border-emerald-500/40 text-emerald-400'
              }`}
            >
              {msg.sender === 'user' ? <User className="w-4 h-4" /> : <Bot className="w-4 h-4" />}
            </div>

            {/* Bubble Content */}
            <div className={`flex flex-col gap-2 ${msg.sender === 'user' ? 'items-end' : 'items-start'}`}>
              <div
                className={`p-3.5 rounded-2xl text-xs sm:text-sm leading-relaxed ${
                  msg.sender === 'user'
                    ? 'bg-blue-600 text-white rounded-tr-none'
                    : 'bg-slate-950 border border-slate-800 text-slate-200 rounded-tl-none shadow-md'
                }`}
              >
                {msg.text}
              </div>

              {/* Real MCP Tool Call Inspection Card */}
              {msg.toolCall && (
                <div className="w-full max-w-2xl bg-slate-950/90 border border-slate-800 rounded-lg overflow-hidden text-xs">
                  <div
                    onClick={() =>
                      setExpandedToolId(expandedToolId === msg.id ? null : msg.id)
                    }
                    className="flex items-center justify-between px-3 py-2 bg-slate-900/80 cursor-pointer hover:bg-slate-800/80 transition-colors"
                  >
                    <div className="flex items-center gap-2 font-mono text-[11px]">
                      <Terminal className="w-3.5 h-3.5 text-cyan-400" />
                      <span className="text-slate-400">MCP Tool Invocation:</span>
                      <span className="text-cyan-300 font-bold">{msg.toolCall.name}()</span>
                      <span className="px-1.5 py-0.2 bg-emerald-500/20 text-emerald-400 text-[9px] rounded font-semibold">
                        SUCCESS (200 OK)
                      </span>
                    </div>
                    {expandedToolId === msg.id ? (
                      <ChevronUp className="w-3.5 h-3.5 text-slate-400" />
                    ) : (
                      <ChevronDown className="w-3.5 h-3.5 text-slate-400" />
                    )}
                  </div>

                  {expandedToolId === msg.id && (
                    <div className="p-3 bg-slate-950 border-t border-slate-800/80 font-mono text-[11px] space-y-2">
                      <div>
                        <span className="text-slate-500 block mb-1">// Tool Arguments sent to MCP Server:</span>
                        <pre className="text-slate-300 bg-slate-900 p-2 rounded overflow-x-auto text-[10px]">
                          {JSON.stringify(msg.toolCall.args, null, 2)}
                        </pre>
                      </div>
                      <div>
                        <span className="text-slate-500 block mb-1">// MCP App Resource Result:</span>
                        <pre className="text-emerald-400 bg-slate-900 p-2 rounded overflow-x-auto text-[10px]">
                          {JSON.stringify(msg.toolCall.result, null, 2)}
                        </pre>
                      </div>
                    </div>
                  )}
                </div>
              )}

              {/* Embedded MCP App Interactive Widget directly inside conversation! */}
              {msg.mcpResource && (
                <div className="w-full max-w-3xl border border-slate-800 rounded-xl overflow-hidden shadow-2xl bg-slate-950 mt-1">
                  <div className="h-[460px] w-full">
                    <McpPreviewWidget
                      scene={msg.mcpResource.scene}
                      importedAssets={msg.mcpResource.importedAssets}
                      isMcpEmbed={true}
                    />
                  </div>
                </div>
              )}

              <span className="text-[10px] text-slate-500 px-1">{msg.timestamp}</span>
            </div>
          </div>
        ))}

        {isProcessing && (
          <div className="flex gap-3 items-center text-xs text-slate-400 animate-pulse">
            <div className="w-8 h-8 rounded-full bg-emerald-600/20 border border-emerald-500/40 flex items-center justify-center text-emerald-400">
              <Bot className="w-4 h-4" />
            </div>
            <span>ChatGPT is constructing 3D scene & executing MCP tool `create_scene`...</span>
          </div>
        )}
      </div>

      {/* Suggested prompts pills */}
      <div className="px-4 py-2 bg-slate-950/60 border-t border-slate-800/80 flex items-center gap-2 overflow-x-auto no-scrollbar">
        <span className="text-[10px] font-semibold uppercase text-slate-500 whitespace-nowrap">
          Presets:
        </span>
        {samplePrompts.map((p, idx) => (
          <button
            key={idx}
            onClick={() => handleSendPrompt(p)}
            className="text-[11px] px-2.5 py-1 bg-slate-800/60 hover:bg-slate-800 border border-slate-700/60 hover:border-slate-600 text-slate-300 hover:text-white rounded-full whitespace-nowrap transition-colors"
          >
            {p.split(' ')[1]} {p.split(' ')[2]} {p.split(' ')[3]}
          </button>
        ))}
      </div>

      {/* Attached HTML files preview */}
      {attachedFiles.length > 0 && (
        <div className="px-4 py-2 bg-slate-900 border-t border-slate-800 flex flex-wrap gap-2">
          {attachedFiles.map((f, idx) => (
            <div
              key={`${f.filename}-${idx}`}
              className="flex items-center gap-2 px-2.5 py-1 bg-slate-950 border border-cyan-500/40 rounded-lg text-[11px] font-mono text-cyan-300"
            >
              <FileCode2 className="w-3.5 h-3.5" />
              <span>{f.filename}</span>
              <select
                value={f.role}
                onChange={(e) => {
                  const nextRole = e.target.value as 'character' | 'environment' | 'prop';
                  setAttachedFiles((prev) =>
                    prev.map((item, i) => (i === idx ? { ...item, role: nextRole } : item))
                  );
                }}
                className="bg-slate-900 border border-slate-700 rounded px-1 py-0.5 text-[10px] text-slate-200 outline-none"
              >
                <option value="character">character</option>
                <option value="environment">environment</option>
                <option value="prop">prop</option>
              </select>
              <button
                type="button"
                onClick={() => setAttachedFiles((prev) => prev.filter((_, i) => i !== idx))}
                className="text-slate-400 hover:text-rose-400"
              >
                <X className="w-3.5 h-3.5" />
              </button>
            </div>
          ))}
        </div>
      )}

      {/* Message input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendPrompt();
        }}
        className="p-3 bg-slate-950 border-t border-slate-800 flex items-center gap-2"
      >
        <label
          title="Attach standalone Three.js .html files (e.g. John(1).html, house environment)"
          className="p-2.5 bg-slate-900 hover:bg-slate-800 border border-slate-800 text-slate-300 hover:text-cyan-400 rounded-xl cursor-pointer transition-colors"
        >
          <Paperclip className="w-4 h-4" />
          <input
            type="file"
            accept=".html,.htm,.js"
            multiple
            onChange={handleAttachFiles}
            className="hidden"
          />
        </label>
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder="Upload .html assets or ask ChatGPT to build & render a 3D video..."
          className="flex-1 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 outline-none transition-colors"
        />
        <button
          type="submit"
          disabled={(!promptInput.trim() && attachedFiles.length === 0) || isProcessing}
          className="p-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-lg transition-all disabled:opacity-40 active:scale-95"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
