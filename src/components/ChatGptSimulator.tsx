/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import React, { useState } from 'react';
import {
  Send,
  Bot,
  User,
  Sparkles,
  Terminal,
  ExternalLink,
  CheckCircle,
  PlayCircle,
  Code2,
  ChevronDown,
  ChevronUp,
} from 'lucide-react';
import { SceneSpec } from '../types/scene';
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
  };
  timestamp: string;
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
      text: "I've invoked the `create_scene` tool via the Three.js Preview MCP server to build this cinematic sequence. Here is the interactive 3D rendering session rendered directly in this conversation through the MCP App UI:",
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

  const handleSendPrompt = async (textToSend?: string) => {
    const text = textToSend || promptInput;
    if (!text.trim() || isProcessing) return;

    const userMsgId = `usr-${Date.now()}`;
    const botMsgId = `bot-${Date.now()}`;

    setMessages((prev) => [
      ...prev,
      {
        id: userMsgId,
        sender: 'user',
        text,
        timestamp: new Date().toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' }),
      },
    ]);
    setPromptInput('');
    setIsProcessing(true);

    try {
      // 1. Analyze prompt keywords to choose appropriate scene or create new one
      const lower = text.toLowerCase();
      let matchedScene: SceneSpec;

      if (lower.includes('cyber') || lower.includes('drone') || lower.includes('rain') || lower.includes('neon')) {
        matchedScene = availableScenes.find((s) => s.id === 'cyberpunk-alley') || availableScenes[0];
      } else if (lower.includes('solar') || lower.includes('planet') || lower.includes('space') || lower.includes('orbit')) {
        matchedScene = availableScenes.find((s) => s.id === 'solar-planetary') || availableScenes[0];
      } else {
        matchedScene = availableScenes.find((s) => s.id === 'bedroom-wakeup') || availableScenes[0];
      }

      // Simulate ChatGPT MCP execution flow
      await new Promise((r) => setTimeout(r, 650));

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
      console.error(err);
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
                    <McpPreviewWidget scene={msg.mcpResource.scene} isMcpEmbed={true} />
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

      {/* Message input form */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          handleSendPrompt();
        }}
        className="p-3 bg-slate-950 border-t border-slate-800 flex items-center gap-2"
      >
        <input
          type="text"
          value={promptInput}
          onChange={(e) => setPromptInput(e.target.value)}
          placeholder="Ask ChatGPT to generate or animate a 3D Three.js scene..."
          className="flex-1 bg-slate-900 border border-slate-800 focus:border-cyan-500 rounded-xl px-4 py-2.5 text-xs sm:text-sm text-slate-100 placeholder-slate-500 outline-none transition-colors"
        />
        <button
          type="submit"
          disabled={!promptInput.trim() || isProcessing}
          className="p-2.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl shadow-lg transition-all disabled:opacity-40 active:scale-95"
        >
          <Send className="w-4 h-4" />
        </button>
      </form>
    </div>
  );
};
