/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { Server } from '@modelcontextprotocol/sdk/server/index.js';
import {
  CallToolRequestSchema,
  type CallToolResult,
  CallToolResultSchema,
  ListToolsRequestSchema,
  ListResourcesRequestSchema,
  ReadResourceRequestSchema,
} from '@modelcontextprotocol/sdk/types.js';
import { buildDownloadSlug, previewStore, getVideoCapabilities } from './previewStore.ts';
import {
  buildSourceCodeExport,
  buildStandaloneHtmlExport,
  buildZipPackageExport,
} from './sceneExporter.ts';

export const UI_TEMPLATE_URI = 'ui://threejs/preview.html';

export const MCP_SERVER_INSTRUCTIONS = `Lightweight ChatGPT Three.js Preview MCP with Save Scene and Download.

RESPONSIBILITY BOUNDARY:
- You (ChatGPT) are the sole scene creator, programmer, animator, and creative director.
- This MCP does NOT generate scenes, create characters, design environments, or build procedural presets from descriptions.
- This MCP strictly previews the actual Three.js HTML or JavaScript code and supporting files supplied by you, lets the user save approved numbered scenes ("Scene 1", "Scene 2", ...), and exports downloadable HTML, source code, ZIP packages, and recorded video.

WORKFLOW:
1. For standalone HTML files too large for inline MCP payloads, use `preview_threejs_scene_from_url` with a public raw.githubusercontent.com HTTPS URL; it fetches the original full HTML server-side (up to 30 MiB) without rewriting it. For ordinary scene code and supporting assets, when the user uploads .glb/.gltf models, textures, or audio to ChatGPT, read those files and pass them in \`assets\` (with \`filename\`, \`mimeType\`, and \`dataBase64\` or HTTPS \`url\`) alongside your complete Three.js scene code in \`preview_threejs_scene\`.
2. Call \`preview_threejs_scene\` to open a temporary preview session (\`previewId\`). Revisions never become permanent saved scenes automatically.
3. When the user asks for changes, modify your Three.js code/assets and call \`update_threejs_preview\` with the \`previewId\`. Earlier saved scenes remain untouched.
4. When the user approves the scene (either clicking Save Scene in the UI or asking you to save), call \`save_threejs_scene\` to create an immutable numbered snapshot (Scene 1, Scene 2, ...).
5. Use \`list_saved_scenes\`, \`open_saved_scene\`, \`download_threejs_scene\`, and \`export_scene_video\` to inspect, reopen, or export any saved scene.`;

export const MCP_TOOLS = [
  {
    name: 'preview_threejs_scene',
    description:
      'Creates a temporary interactive Three.js preview session using the exact HTML or JavaScript source code and supporting asset files supplied by ChatGPT. Does NOT assign a permanent scene number or save permanently.',
    _meta: {
      ui: {
        resourceUri: UI_TEMPLATE_URI,
      },
      'openai/outputTemplate': UI_TEMPLATE_URI,
      'openai/widgetAccessible': true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        title: {
          type: 'string',
          description: 'Human-readable title for the previewed Three.js scene',
        },
        code: {
          type: 'string',
          description: 'Complete Three.js HTML document or JavaScript module/script source code written by ChatGPT',
        },
        codeFormat: {
          type: 'string',
          enum: ['html', 'js'],
          description: 'Optional source format ("html" or "js"); auto-detected if omitted',
        },
        assets: {
          type: 'array',
          description: 'Supporting asset files referenced by the scene code (GLB, GLTF, textures, HDR, audio, scripts)',
          items: {
            type: 'object',
            properties: {
              filename: { type: 'string', description: 'Relative filename used in Three.js loader calls (e.g. "hero.glb")' },
              name: { type: 'string' },
              mimeType: { type: 'string' },
              dataBase64: { type: 'string', description: 'Base64-encoded file bytes' },
              dataUrl: { type: 'string', description: 'Data URI string' },
              content: { type: 'string', description: 'Plain UTF-8 file text for .gltf JSON or .js modules' },
              url: { type: 'string', description: 'Optional HTTPS URL reference' },
            },
          },
        },
        aspectRatio: {
          type: 'string',
          enum: ['16:9', '9:16', '1:1'],
          description: 'Viewport aspect ratio (16:9, 9:16, or 1:1)',
          default: '16:9',
        },
        metadata: {
          type: 'object',
          description: 'Optional scene metadata (duration, fps, notes, cameraPreset, hasAudio)',
          properties: {
            duration: { type: 'number' },
            fps: { type: 'number' },
            notes: { type: 'string' },
            cameraPreset: { type: 'string' },
            hasAudio: { type: 'boolean' },
          },
        },
        previewId: {
          type: 'string',
          description: 'Optional existing temporary preview session ID to refresh',
        },
      },
      required: ['title', 'code'],
    },
  },
  {
    name: 'preview_threejs_scene_from_url',
    description: 'Fetches a complete standalone HTML scene from a trusted raw GitHub URL and opens it as an NCH preview. Use this for large HTML files that exceed MCP inline payload limits; the original source is preserved byte-for-byte as UTF-8.',
    inputSchema: {
      type: 'object',
      properties: {
        title: { type: 'string', description: 'Preview title' },
        sourceUrl: { type: 'string', description: 'HTTPS raw.githubusercontent.com URL to a standalone HTML document in a public repository' },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'], default: '16:9' },
      },
      required: ['sourceUrl'],
    },
  },
  {
    name: 'update_threejs_preview',
    description:
      'Updates an existing temporary preview session with revised Three.js code and/or supporting assets without overwriting any previously saved scene snapshot.',
    _meta: {
      ui: {
        resourceUri: UI_TEMPLATE_URI,
      },
      'openai/outputTemplate': UI_TEMPLATE_URI,
      'openai/widgetAccessible': true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        previewId: {
          type: 'string',
          description: 'Temporary preview session ID returned by preview_threejs_scene or open_saved_scene',
        },
        title: { type: 'string' },
        code: {
          type: 'string',
          description: 'Updated Three.js HTML or JavaScript source code',
        },
        codeFormat: { type: 'string', enum: ['html', 'js'] },
        assets: {
          type: 'array',
          description: 'Revised supporting asset files',
          items: {
            type: 'object',
            properties: {
              filename: { type: 'string' },
              name: { type: 'string' },
              mimeType: { type: 'string' },
              dataBase64: { type: 'string' },
              dataUrl: { type: 'string' },
              content: { type: 'string' },
              url: { type: 'string' },
            },
          },
        },
        mergeAssets: {
          type: 'boolean',
          description: 'If true, keep existing preview assets and add/override only newly supplied filenames',
          default: false,
        },
        aspectRatio: { type: 'string', enum: ['16:9', '9:16', '1:1'] },
        metadata: { type: 'object' },
      },
      required: ['previewId'],
    },
  },
  {
    name: 'save_threejs_scene',
    description:
      'Creates a permanent immutable numbered snapshot (Scene 1, Scene 2, ...) of the currently displayed preview session without disturbing playback or overwriting earlier saved scenes.',
    inputSchema: {
      type: 'object',
      properties: {
        previewId: {
          type: 'string',
          description: 'Preview session ID whose exact current revision will be saved permanently',
        },
        title: {
          type: 'string',
          description: 'Optional title override for the permanent saved snapshot',
        },
        thumbnailDataUrl: {
          type: 'string',
          description: 'Optional PNG/JPEG data URI thumbnail captured from the WebGL preview canvas',
        },
        overwriteSavedSceneId: {
          type: 'string',
          description: 'Optional existing saved scene ID ONLY when the user explicitly requests overwriting it',
        },
      },
      required: ['previewId'],
    },
  },
  {
    name: 'list_saved_scenes',
    description: 'Returns the user’s permanently saved numbered scenes with metadata, thumbnails, save dates, and download URLs.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'open_saved_scene',
    description:
      'Loads a previously saved numbered scene (by savedSceneId or sceneNumber) into a fresh interactive preview session without mutating the saved snapshot.',
    _meta: {
      ui: {
        resourceUri: UI_TEMPLATE_URI,
      },
      'openai/outputTemplate': UI_TEMPLATE_URI,
      'openai/widgetAccessible': true,
    },
    inputSchema: {
      type: 'object',
      properties: {
        savedSceneId: {
          type: 'string',
          description: 'Saved scene ID (e.g. "scene-1-...")',
        },
        sceneNumber: {
          type: 'number',
          description: 'Sequential scene number (e.g. 1, 2, 3)',
        },
      },
    },
  },
  {
    name: 'download_threejs_scene',
    description:
      'Generates a downloadable export (standalone HTML with bundled compatible assets, raw Three.js source code, or complete ZIP package with README) for a saved scene or active preview.',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: {
          type: 'string',
          description: 'Saved scene ID, sequential scene number ("1" or "Scene 1"), or active previewId',
        },
        savedSceneId: { type: 'string' },
        sceneNumber: { type: 'number' },
        previewId: { type: 'string' },
        format: {
          type: 'string',
          enum: ['html', 'source', 'zip'],
          description: 'Export format: standalone HTML ("html"), raw Three.js source ("source"), or full asset ZIP package ("zip")',
          default: 'html',
        },
        includeContent: {
          type: 'boolean',
          description: 'If true, include exported file content (UTF-8 for html/source or base64 for zip) directly in the response',
          default: false,
        },
      },
    },
  },
  {
    name: 'export_scene_video',
    description:
      'Checks or exports a browser-captured WebM/MP4 video recording of a saved scene or active preview. Never synthesizes placeholder videos.',
    inputSchema: {
      type: 'object',
      properties: {
        targetId: {
          type: 'string',
          description: 'Saved scene ID, sequential scene number, or active previewId',
        },
        savedSceneId: { type: 'string' },
        sceneNumber: { type: 'number' },
        previewId: { type: 'string' },
        format: {
          type: 'string',
          enum: ['mp4', 'webm'],
          default: 'mp4',
        },
      },
    },
  },
];

function validateResult(result: CallToolResult): CallToolResult {
  const parsed = CallToolResultSchema.safeParse(result);
  if (!parsed.success) {
    throw new Error(`Invalid MCP CallToolResult: ${parsed.error.message}`);
  }
  return parsed.data;
}

function buildDownloadLinks(baseUrl: string, targetId: string, hasVideo: boolean) {
  const enc = encodeURIComponent(targetId);
  return {
    html: `${baseUrl}/api/export/${enc}?format=html`,
    source: `${baseUrl}/api/export/${enc}?format=source`,
    zip: `${baseUrl}/api/export/${enc}?format=zip`,
    video: hasVideo ? `${baseUrl}/api/export/${enc}?format=video` : null,
  };
}

export function getMcpUiTemplateHtml(baseUrl: string): string {
  const cleanBase = baseUrl.replace(/\/$/, '');
  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="utf-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>Three.js Scene Preview MCP</title>
  <style>
    * { box-sizing: border-box; margin: 0; padding: 0; }
    html, body { width: 100%; height: 100%; min-height: 480px; background: #090b10; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; overflow: hidden; }
    #stage { position: relative; width: 100%; height: 100%; min-height: 480px; display: flex; flex-direction: column; }
    #frame { width: 100%; height: 100%; flex: 1; border: none; display: none; }
    #loader { position: absolute; inset: 0; display: flex; flex-direction: column; align-items: center; justify-content: center; gap: 12px; padding: 24px; text-align: center; }
    .spinner { width: 28px; height: 28px; border: 2px solid #1e2433; border-top-color: #22d3ee; border-radius: 50%; animation: spin 0.85s linear infinite; }
    @keyframes spin { to { transform: rotate(360deg); } }
    .subtitle { font-size: 12px; color: #94a3b8; max-width: 360px; }
    .btn { margin-top: 8px; padding: 8px 14px; background: #0891b2; color: #fff; text-decoration: none; border-radius: 8px; font-size: 12px; font-weight: 600; display: none; }
  </style>
</head>
<body>
  <div id="stage">
    <div id="loader">
      <div class="spinner"></div>
      <div id="status-title" style="font-size:14px;font-weight:600;">Initializing Three.js Preview...</div>
      <div id="status-sub" class="subtitle">Waiting for scene payload from ChatGPT...</div>
      <a id="fallback-link" class="btn" href="${cleanBase}" target="_blank" rel="noopener noreferrer">Open Preview Workspace</a>
    </div>
    <iframe id="frame" allow="autoplay; fullscreen; xr-spatial-tracking" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads allow-popups"></iframe>
  </div>
  <script>
    (function () {
      var baseUrl = ${JSON.stringify(cleanBase)};
      var frame = document.getElementById('frame');
      var loader = document.getElementById('loader');
      var statusTitle = document.getElementById('status-title');
      var statusSub = document.getElementById('status-sub');
      var fallbackLink = document.getElementById('fallback-link');
      var loadedUrl = null;

      function loadPreview(url, title) {
        if (!url || url === loadedUrl) return;
        loadedUrl = url;
        statusTitle.textContent = title ? ('Loading ' + title + '...') : 'Loading Three.js Preview...';
        fallbackLink.href = url;
        fallbackLink.style.display = 'inline-block';
        frame.src = url;
        frame.style.display = 'block';
        frame.onload = function () { loader.style.display = 'none'; };
      }

      function extractFromPayload(payload) {
        if (!payload) return false;
        var sc = payload.structuredContent || payload;
        if (sc && sc.previewUrl) {
          loadPreview(sc.previewUrl, sc.title);
          return true;
        }
        if (sc && sc.previewId) {
          var revParam = sc.revision ? ('&rev=' + encodeURIComponent(sc.revision)) : '';
          loadPreview(baseUrl + '/preview?previewId=' + encodeURIComponent(sc.previewId) + '&mcp=true' + revParam, sc.title);
          return true;
        }
        return false;
      }

      if (window.openai && window.openai.toolOutput) {
        extractFromPayload(window.openai.toolOutput);
      }

      window.addEventListener('message', function (event) {
        var msg = event.data;
        if (!msg || typeof msg !== 'object') return;
        if (msg.method === 'ui/notifications/tool-result' && msg.params) {
          extractFromPayload(msg.params);
        } else if (msg.structuredContent || msg.previewUrl || msg.previewId) {
          extractFromPayload(msg);
        }
      });

      try {
        window.parent.postMessage({
          jsonrpc: '2.0',
          id: 1,
          method: 'ui/initialize',
          params: {
            appInfo: { name: 'threejs-preview-mcp', version: '1.0.0' },
            appCapabilities: {},
            protocolVersion: '2026-01-26'
          }
        }, '*');
        window.parent.postMessage({
          jsonrpc: '2.0',
          method: 'ui/notifications/initialized',
          params: {}
        }, '*');
      } catch (e) {}

      setTimeout(function () {
        if (!loadedUrl) {
          var q = new URLSearchParams(window.location.search);
          var pid = q.get('previewId');
          var sid = q.get('savedSceneId');
          if (pid) {
            loadPreview(baseUrl + '/preview?previewId=' + encodeURIComponent(pid) + '&mcp=true', pid);
          } else if (sid) {
            loadPreview(baseUrl + '/preview?savedSceneId=' + encodeURIComponent(sid) + '&mcp=true', sid);
          } else {
            statusSub.textContent = 'Submit a Three.js HTML or JS scene from ChatGPT to preview.';
            fallbackLink.style.display = 'inline-block';
          }
        }
      }, 2000);
    })();
  </script>
</body>
</html>`;
}

export function listMcpResources(baseUrl: string) {
  const saved = previewStore.listSavedScenes();
  return [
    {
      uri: UI_TEMPLATE_URI,
      name: 'Three.js Preview Viewport',
      description: 'Interactive sandboxed Three.js viewport with Save Scene and Download controls.',
      mimeType: 'text/html;profile=mcp-app',
      _meta: {
        ui: {
          prefersBorder: true,
          csp: {
            connectDomains: [baseUrl],
            resourceDomains: [baseUrl],
            frameDomains: [baseUrl],
          },
        },
      },
    },
    ...saved.map((scene) => ({
      uri: `threejs://saved-scene/${scene.id}`,
      name: `Scene ${scene.sceneNumber} — ${scene.title}`,
      description: `Immutable saved Three.js snapshot (${scene.aspectRatio}, ${scene.codeFormat.toUpperCase()})`,
      mimeType: 'text/html;profile=mcp-app',
    })),
  ];
}

export function readMcpResource(uri: string, baseUrl: string) {
  if (uri === UI_TEMPLATE_URI) {
    return {
      contents: [
        {
          uri: UI_TEMPLATE_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: getMcpUiTemplateHtml(baseUrl),
          _meta: {
            ui: {
              prefersBorder: true,
              csp: {
                connectDomains: [baseUrl],
                resourceDomains: [baseUrl],
                frameDomains: [baseUrl],
              },
            },
          },
        },
      ],
    };
  }

  const m = uri.match(/^threejs:\/\/saved-scene\/(.+)$/);
  if (!m) return null;
  const saved = previewStore.getSavedScene(m[1]);
  if (!saved) return null;

  const interactiveUrl = `${baseUrl}/preview?savedSceneId=${encodeURIComponent(saved.id)}&mcp=true`;
  return {
    contents: [
      {
        uri,
        mimeType: 'text/html;profile=mcp-app',
        text: `<!DOCTYPE html><html><head><meta charset="utf-8"><title>Scene ${saved.sceneNumber} — ${saved.title}</title></head><body style="margin:0;overflow:hidden;background:#090b10;"><iframe src="${interactiveUrl}" style="width:100vw;height:100vh;border:none;" allow="autoplay; fullscreen" sandbox="allow-scripts allow-same-origin allow-forms allow-downloads"></iframe></body></html>`,
      },
    ],
  };
}

export async function executeTool(
  name: string,
  args: Record<string, any>,
  baseUrl: string
): Promise<CallToolResult> {
  const cleanBase = baseUrl.replace(/\/$/, '');

  try {
    switch (name) {
    case 'preview_threejs_scene': {
      const code =
        typeof args.code === 'string'
          ? args.code
          : typeof args.html === 'string'
            ? args.html
            : typeof args.jsCode === 'string'
              ? args.jsCode
              : typeof args.sourceCode === 'string'
                ? args.sourceCode
                : '';

      if (!code.trim()) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: 'Scene code is required. Pass complete Three.js HTML or JavaScript source code via "code".',
            },
          ],
        });
      }

      const session = previewStore.createPreviewSession({
        previewId: typeof args.previewId === 'string' ? args.previewId : undefined,
        title: typeof args.title === 'string' ? args.title : 'Untitled Three.js Preview',
        code,
        codeFormat: args.codeFormat,
        assets: Array.isArray(args.assets) ? args.assets : undefined,
        aspectRatio: args.aspectRatio,
        metadata: args.metadata,
      });

      const previewUrl = `${cleanBase}/preview?previewId=${encodeURIComponent(session.previewId)}&mcp=true&rev=${session.revision}`;
      const structured = {
        previewId: session.previewId,
        revision: session.revision,
        title: session.title,
        codeFormat: session.codeFormat,
        aspectRatio: session.aspectRatio,
        assetsCount: session.assets.length,
        assets: session.assets.map((a) => ({
          filename: a.filename,
          mimeType: a.mimeType,
          sizeBytes: a.sizeBytes,
          url: `${cleanBase}${a.url.startsWith('/') ? '' : '/'}${a.url}`,
        })),
        metadata: session.metadata,
        previewUrl,
        sandboxUrl: `${cleanBase}/api/previews/${encodeURIComponent(session.previewId)}/sandbox`,
        downloadUrls: buildDownloadLinks(cleanBase, session.previewId, false),
        isPermanentSavedScene: false,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Preview ready for "${session.title}" (session: ${session.previewId}, revision ${session.revision}, ${session.codeFormat.toUpperCase()}, ${session.aspectRatio}, ${session.assets.length} asset(s)).\nThis is a temporary working preview — tap "Save Scene" or call save_threejs_scene when approved.\nPreview URL: ${previewUrl}`,
          },
        ],
        structuredContent: structured,
        _meta: {
          ui: { resourceUri: UI_TEMPLATE_URI },
          'openai/outputTemplate': UI_TEMPLATE_URI,
          'openai/widgetAccessible': true,
        },
      });
    }

    case 'preview_threejs_scene_from_url': {
      const sourceUrl = String(args.sourceUrl || '').trim();
      let parsedUrl: URL;
      try { parsedUrl = new URL(sourceUrl); } catch {
        return validateResult({ isError: true, content: [{ type: 'text', text: 'sourceUrl must be a valid HTTPS raw GitHub URL.' }] });
      }
      if (parsedUrl.protocol !== 'https:' || parsedUrl.hostname !== 'raw.githubusercontent.com' || parsedUrl.username || parsedUrl.password) {
        return validateResult({ isError: true, content: [{ type: 'text', text: 'Only HTTPS raw.githubusercontent.com source URLs are accepted.' }] });
      }
      const response = await fetch(parsedUrl.toString(), { redirect: 'error', signal: AbortSignal.timeout(20000) });
      if (!response.ok) throw new Error(`Source fetch failed with HTTP ${response.status}.`);
      const contentType = response.headers.get('content-type') || '';
      const lengthHeader = response.headers.get('content-length');
      if (lengthHeader && Number(lengthHeader) > 30 * 1024 * 1024) throw new Error('HTML source exceeds the 30 MiB import limit.');
      const sourceBytes = Buffer.from(await response.arrayBuffer());
      if (!sourceBytes.length) throw new Error('Fetched HTML source is empty.');
      if (sourceBytes.length > 30 * 1024 * 1024) throw new Error('HTML source exceeds the 30 MiB import limit.');
      const code = sourceBytes.toString('utf8');
      if (!/^\s*(<!doctype\s+html|<html[\s>])/i.test(code) && !/<html[\s>]/i.test(code)) {
        throw new Error('The fetched source does not appear to be a complete HTML document.');
      }
      const session = previewStore.createPreviewSession({
        title: typeof args.title === 'string' ? args.title : parsedUrl.pathname.split('/').pop() || 'Imported HTML Scene',
        code,
        codeFormat: 'html',
        aspectRatio: args.aspectRatio,
      });
      const previewUrl = `${cleanBase}/preview?previewId=${encodeURIComponent(session.previewId)}&mcp=true&rev=${session.revision}`;
      const structured = {
        previewId: session.previewId, revision: session.revision, title: session.title,
        codeFormat: session.codeFormat, aspectRatio: session.aspectRatio, assetsCount: session.assets.length,
        sourceBytes: sourceBytes.length, sourceUrl: parsedUrl.toString(), previewUrl,
        sandboxUrl: `${cleanBase}/api/previews/${encodeURIComponent(session.previewId)}/sandbox`,
        downloadUrls: buildDownloadLinks(cleanBase, session.previewId, false), isPermanentSavedScene: false,
      };
      return validateResult({
        isError: false,
        content: [{ type: 'text', text: `Fetched ${sourceBytes.length} bytes from trusted raw GitHub source and opened "${session.title}" as preview ${session.previewId}. Source was not minified or rewritten. Preview URL: ${previewUrl}` }],
        structuredContent: structured,
        _meta: { ui: { resourceUri: UI_TEMPLATE_URI }, 'openai/outputTemplate': UI_TEMPLATE_URI, 'openai/widgetAccessible': true },
      });
    }

    case 'update_threejs_preview': {
      const previewId = String(args.previewId || '').trim();
      if (!previewId) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'previewId is required to update an active preview session.' }],
        });
      }

      const code =
        typeof args.code === 'string'
          ? args.code
          : typeof args.html === 'string'
            ? args.html
            : typeof args.jsCode === 'string'
              ? args.jsCode
              : typeof args.sourceCode === 'string'
                ? args.sourceCode
                : undefined;

      const updated = previewStore.updatePreviewSession(previewId, {
        title: typeof args.title === 'string' ? args.title : undefined,
        code,
        codeFormat: args.codeFormat,
        assets: Array.isArray(args.assets) ? args.assets : undefined,
        mergeAssets: Boolean(args.mergeAssets),
        aspectRatio: args.aspectRatio,
        metadata: args.metadata,
      });

      const previewUrl = `${cleanBase}/preview?previewId=${encodeURIComponent(updated.previewId)}&mcp=true&rev=${updated.revision}`;
      const structured = {
        previewId: updated.previewId,
        revision: updated.revision,
        title: updated.title,
        codeFormat: updated.codeFormat,
        aspectRatio: updated.aspectRatio,
        assetsCount: updated.assets.length,
        metadata: updated.metadata,
        previewUrl,
        sandboxUrl: `${cleanBase}/api/previews/${encodeURIComponent(updated.previewId)}/sandbox`,
        downloadUrls: buildDownloadLinks(cleanBase, updated.previewId, false),
        sourceSavedSceneUntouched: updated.sourceSavedSceneNumber ? `Scene ${updated.sourceSavedSceneNumber}` : null,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Updated preview "${updated.title}" (session: ${updated.previewId}, revision ${updated.revision}). Earlier saved scenes remain untouched.\nPreview URL: ${previewUrl}`,
          },
        ],
        structuredContent: structured,
        _meta: {
          ui: { resourceUri: UI_TEMPLATE_URI },
          'openai/outputTemplate': UI_TEMPLATE_URI,
          'openai/widgetAccessible': true,
        },
      });
    }

    case 'save_threejs_scene': {
      const previewId = String(args.previewId || '').trim();
      if (!previewId) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'previewId is required to save the active preview snapshot.' }],
        });
      }

      const { savedScene, message } = previewStore.saveSceneFromPreview({
        previewId,
        title: typeof args.title === 'string' ? args.title : undefined,
        thumbnailDataUrl: typeof args.thumbnailDataUrl === 'string' ? args.thumbnailDataUrl : undefined,
        overwriteSavedSceneId:
          typeof args.overwriteSavedSceneId === 'string' ? args.overwriteSavedSceneId : undefined,
      });

      const previewUrl = `${cleanBase}/preview?savedSceneId=${encodeURIComponent(savedScene.id)}&mcp=true`;
      const structured = {
        savedSceneId: savedScene.id,
        sceneNumber: savedScene.sceneNumber,
        title: savedScene.title,
        label: `Scene ${savedScene.sceneNumber} — ${savedScene.title}`,
        message,
        aspectRatio: savedScene.aspectRatio,
        codeFormat: savedScene.codeFormat,
        assetsCount: savedScene.assets.length,
        sourcePreviewId: savedScene.sourcePreviewId,
        sourceRevision: savedScene.sourceRevision,
        savedAt: savedScene.savedAt,
        previewUrl,
        downloadUrls: buildDownloadLinks(cleanBase, savedScene.id, Boolean(savedScene.videoAsset)),
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `${message}: Scene ${savedScene.sceneNumber} — ${savedScene.title} (id: ${savedScene.id}, ${savedScene.assets.length} asset(s)).`,
          },
        ],
        structuredContent: structured,
      });
    }

    case 'list_saved_scenes': {
      const scenes = previewStore.listSavedScenes();
      const items = scenes.map((s) => ({
        id: s.id,
        sceneNumber: s.sceneNumber,
        title: s.title,
        label: `Scene ${s.sceneNumber} — ${s.title}`,
        aspectRatio: s.aspectRatio,
        codeFormat: s.codeFormat,
        assetsCount: s.assets.length,
        hasThumbnail: Boolean(s.thumbnailDataUrl),
        hasVideo: Boolean(s.videoAsset),
        savedAt: s.savedAt,
        previewUrl: `${cleanBase}/preview?savedSceneId=${encodeURIComponent(s.id)}&mcp=true`,
        downloadUrls: buildDownloadLinks(cleanBase, s.id, Boolean(s.videoAsset)),
      }));

      const summaryText =
        items.length === 0
          ? 'No saved scenes yet. Preview a Three.js scene and save it to create Scene 1.'
          : `Saved Scenes (${items.length}):\n` +
            items
              .map(
                (i) =>
                  `- Scene ${i.sceneNumber} — ${i.title} (${i.id}, ${i.aspectRatio}, ${i.assetsCount} asset(s), saved ${i.savedAt})`
              )
              .join('\n');

      return validateResult({
        isError: false,
        content: [{ type: 'text', text: summaryText }],
        structuredContent: {
          count: items.length,
          scenes: items,
        },
      });
    }

    case 'open_saved_scene': {
      const key =
        args.savedSceneId !== undefined && args.savedSceneId !== ''
          ? String(args.savedSceneId)
          : args.sceneNumber !== undefined
            ? Number(args.sceneNumber)
            : '';

      if (key === '') {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'Provide savedSceneId or sceneNumber to open a saved scene.' }],
        });
      }

      const { savedScene, previewSession } = previewStore.openSavedSceneInPreview(key);
      const previewUrl = `${cleanBase}/preview?previewId=${encodeURIComponent(previewSession.previewId)}&mcp=true`;
      const structured = {
        savedSceneId: savedScene.id,
        sceneNumber: savedScene.sceneNumber,
        previewId: previewSession.previewId,
        revision: previewSession.revision,
        title: savedScene.title,
        label: `Scene ${savedScene.sceneNumber} — ${savedScene.title}`,
        aspectRatio: savedScene.aspectRatio,
        codeFormat: savedScene.codeFormat,
        assetsCount: savedScene.assets.length,
        savedAt: savedScene.savedAt,
        previewUrl,
        downloadUrls: buildDownloadLinks(cleanBase, savedScene.id, Boolean(savedScene.videoAsset)),
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Loaded Scene ${savedScene.sceneNumber} — ${savedScene.title} into working preview ${previewSession.previewId}. Further edits will create new revisions without altering Scene ${savedScene.sceneNumber}.\nPreview URL: ${previewUrl}`,
          },
        ],
        structuredContent: structured,
        _meta: {
          ui: { resourceUri: UI_TEMPLATE_URI },
          'openai/outputTemplate': UI_TEMPLATE_URI,
          'openai/widgetAccessible': true,
        },
      });
    }

    case 'download_threejs_scene': {
      const targetKey =
        (typeof args.targetId === 'string' && args.targetId.trim()) ||
        (typeof args.savedSceneId === 'string' && args.savedSceneId.trim()) ||
        (args.sceneNumber !== undefined ? String(args.sceneNumber) : '') ||
        (typeof args.previewId === 'string' && args.previewId.trim()) ||
        '';

      if (!targetKey) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'Provide targetId, savedSceneId, sceneNumber, or previewId.' }],
        });
      }

      const target = previewStore.resolvePreviewOrSaved(targetKey);
      if (!target) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: `Scene or preview not found: "${targetKey}".` }],
        });
      }

      const format: 'html' | 'source' | 'zip' =
        args.format === 'source' || args.format === 'zip' ? args.format : 'html';
      const downloadUrl = `${cleanBase}/api/export/${encodeURIComponent(target.id)}?format=${format}`;

      if (format === 'source') {
        const exp = buildSourceCodeExport(target);
        const structured: Record<string, unknown> = {
          targetId: target.id,
          sceneNumber: target.sceneNumber ?? null,
          title: target.title,
          format,
          filename: exp.filename,
          mimeType: exp.mimeType,
          sizeBytes: Buffer.byteLength(exp.content, 'utf-8'),
          downloadUrl,
        };
        if (args.includeContent) structured.content = exp.content;
        return validateResult({
          isError: false,
          content: [
            {
              type: 'text',
              text: `Three.js source export ready: ${exp.filename} (${structured.sizeBytes} bytes).\nDownload URL: ${downloadUrl}`,
            },
          ],
          structuredContent: structured,
        });
      }

      if (format === 'zip') {
        const zipExp = await buildZipPackageExport(target, (h) => previewStore.getBlobBuffer(h));
        const structured: Record<string, unknown> = {
          targetId: target.id,
          sceneNumber: target.sceneNumber ?? null,
          title: target.title,
          format,
          filename: zipExp.filename,
          mimeType: 'application/zip',
          sizeBytes: zipExp.buffer.length,
          includesFiles: ['index.html', 'scene.js', 'README.md', ...target.assets.map((a) => `assets/${a.filename}`)],
          downloadUrl,
        };
        if (args.includeContent) structured.dataBase64 = zipExp.buffer.toString('base64');
        return validateResult({
          isError: false,
          content: [
            {
              type: 'text',
              text: `ZIP package ready: ${zipExp.filename} (${zipExp.buffer.length} bytes, includes index.html, scene.js, README.md, and ${target.assets.length} asset(s)).\nDownload URL: ${downloadUrl}`,
            },
          ],
          structuredContent: structured,
        });
      }

      // Standalone HTML
      const htmlExp = buildStandaloneHtmlExport(target, (h) => previewStore.getBlobBuffer(h));
      const structured: Record<string, unknown> = {
        targetId: target.id,
        sceneNumber: target.sceneNumber ?? null,
        title: target.title,
        format: 'html',
        filename: htmlExp.filename,
        mimeType: 'text/html; charset=utf-8',
        sizeBytes: Buffer.byteLength(htmlExp.content, 'utf-8'),
        downloadUrl,
      };
      if (args.includeContent) structured.content = htmlExp.content;

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Standalone HTML export ready: ${htmlExp.filename} (${structured.sizeBytes} bytes).\nDownload URL: ${downloadUrl}`,
          },
        ],
        structuredContent: structured,
      });
    }

    case 'export_scene_video': {
      const targetKey =
        (typeof args.targetId === 'string' && args.targetId.trim()) ||
        (typeof args.savedSceneId === 'string' && args.savedSceneId.trim()) ||
        (args.sceneNumber !== undefined ? String(args.sceneNumber) : '') ||
        (typeof args.previewId === 'string' && args.previewId.trim()) ||
        '';

      if (!targetKey) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'Provide targetId, savedSceneId, sceneNumber, or previewId.' }],
        });
      }

      const target = previewStore.resolvePreviewOrSaved(targetKey);
      if (!target) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: `Scene or preview not found: "${targetKey}".` }],
        });
      }

      const requestedFormat = args.format === 'webm' ? 'webm' : 'mp4';
      const caps = await getVideoCapabilities();

      if (target.videoAsset) {
        const fileCheck = previewStore.getVideoFilePath(target.videoAsset.id);
        if (fileCheck) {
          const downloadUrl = `${cleanBase}${target.videoAsset.url}`;
          return validateResult({
            isError: false,
            content: [
              {
                type: 'text',
                text: `Recorded video ready for "${target.title}": ${target.videoAsset.filename} (${target.videoAsset.format.toUpperCase()}, ${fileCheck.sizeBytes} bytes).\nDownload URL: ${downloadUrl}`,
              },
            ],
            structuredContent: {
              status: 'completed',
              targetId: target.id,
              format: target.videoAsset.format,
              mimeType: target.videoAsset.mimeType,
              filename: target.videoAsset.filename,
              sizeBytes: fileCheck.sizeBytes,
              downloadUrl,
              ffmpegMp4TranscodeAvailable: caps.available && caps.h264,
            },
          });
        }
      }

      const captureUrl = `${cleanBase}/preview?${target.kind === 'saved' ? `savedSceneId=${encodeURIComponent(target.id)}` : `previewId=${encodeURIComponent(target.id)}`}&mcp=true&autoRecord=${requestedFormat}`;
      const supportedFormats = caps.available && caps.h264 ? ['webm', 'mp4'] : ['webm'];
      const slug = buildDownloadSlug(target.title, target.sceneNumber);

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `No browser-captured video has been recorded yet for "${target.title}". Open the preview and click Download -> Video (or open ${captureUrl}) to capture actual WebGL frames. Supported output formats on this host: ${supportedFormats.join(', ').toUpperCase()}.`,
          },
        ],
        structuredContent: {
          status: 'requires_browser_capture',
          targetId: target.id,
          requestedFormat,
          supportedVideoFormats: supportedFormats,
          expectedFilename: `${slug}.${supportedFormats.includes(requestedFormat) ? requestedFormat : 'webm'}`,
          captureUrl,
          downloadUrl: null,
        },
      });
    }

    default:
      return validateResult({
        isError: true,
        content: [{ type: 'text', text: `Unknown MCP tool: "${name}"` }],
      });
    }
  } catch (err: any) {
    return validateResult({
      isError: true,
      content: [
        {
          type: 'text',
          text: `Tool "${name}" failed: ${err?.message || String(err)}`,
        },
      ],
    });
  }
}

export function createMcpServer(getBaseUrl: () => string) {
  const server = new Server(
    {
      name: 'chatgpt-threejs-preview-mcp',
      version: '1.0.0',
    },
    {
      capabilities: {
        tools: {},
        resources: {},
      },
      instructions: MCP_SERVER_INSTRUCTIONS,
    }
  );

  server.setRequestHandler(ListToolsRequestSchema, async () => {
    return { tools: MCP_TOOLS };
  });

  server.setRequestHandler(CallToolRequestSchema, async (request) => {
    const { name, arguments: toolArgs } = request.params;
    const baseUrl = getBaseUrl();
    try {
      return await executeTool(name, (toolArgs as Record<string, any>) || {}, baseUrl);
    } catch (err: any) {
      return validateResult({
        isError: true,
        content: [
          {
            type: 'text',
            text: `Tool "${name}" failed: ${err?.message || String(err)}`,
          },
        ],
      });
    }
  });

  server.setRequestHandler(ListResourcesRequestSchema, async () => {
    return {
      resources: listMcpResources(getBaseUrl()),
    };
  });

  server.setRequestHandler(ReadResourceRequestSchema, async (request) => {
    const { uri } = request.params;
    const res = readMcpResource(uri, getBaseUrl());
    if (!res) {
      throw new Error(`Resource not found: ${uri}`);
    }
    return res;
  });

  return server;
}
