/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { type Request, type Response } from 'express';
import fs from 'fs';
import path from 'path';
import { fileURLToPath } from 'url';
import { randomUUID } from 'crypto';
import dotenv from 'dotenv';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { StreamableHTTPServerTransport } from '@modelcontextprotocol/sdk/server/streamableHttp.js';
import {
  createMcpServer,
  MCP_TOOLS,
  MCP_SERVER_INSTRUCTIONS,
  executeTool,
  listMcpResources,
  readMcpResource,
} from './src/server/mcpServer.ts';
import { previewStore, getVideoCapabilities } from './src/server/previewStore.ts';
import {
  buildSourceCodeExport,
  buildStandaloneHtmlExport,
  buildZipPackageExport,
} from './src/server/sceneExporter.ts';
import { buildSandboxedPreviewHtml } from './src/sandbox/sandboxHtmlBuilder.ts';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const portArgIdx = process.argv.indexOf('--port');
const cliPort = portArgIdx !== -1 ? parseInt(process.argv[portArgIdx + 1], 10) : NaN;
const PORT = !Number.isNaN(cliPort)
  ? cliPort
  : process.env.PORT
    ? parseInt(process.env.PORT, 10)
    : 3000;
const distPath = path.resolve(__dirname, 'dist');
const isDevCli = process.argv.includes('--port') || process.env.NODE_ENV === 'development';
const isProd = process.env.NODE_ENV === 'production' || (!isDevCli && fs.existsSync(distPath));

// Raw binary upload support for browser-captured WebM/MP4 canvas videos
app.use('/api/videos/upload', express.raw({ type: ['video/*', 'application/octet-stream'], limit: Infinity }));

// JSON payload parsing (supports multi-MB base64 GLB/texture assets + HTML/JS scenes)
app.use(express.json({ limit: Infinity }));

// CORS + iframe embedding headers (needed so sandboxed null-origin iframes can fetch assets & ESM modules)
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Expose-Headers', 'Mcp-Session-Id, Content-Type, Content-Disposition, Content-Length, Accept-Ranges');
  res.header('Cross-Origin-Resource-Policy', 'cross-origin');

  if (req.path.startsWith('/preview')) {
    res.header('Content-Security-Policy', 'frame-ancestors *;');
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Large standalone HTML uploads bypass JSON/base64 expansion. Raw bytes are decoded once on the server.
const rawHtmlUpload = express.raw({ type: ['text/html', 'text/plain', 'application/octet-stream'], limit: Infinity });
function handleRawHtmlPreview(req: Request, res: Response, update: boolean) {
  try {
    const raw = req.body;
    if (!Buffer.isBuffer(raw) || raw.length === 0) return res.status(400).json({ error: 'Uploaded HTML file is empty.' });
    const code = raw.toString('utf8');
    if (!code.trim()) return res.status(400).json({ error: 'Uploaded HTML file is empty or not UTF-8 text.' });
    const titleHeader = req.header('x-scene-title') || 'Imported HTML Scene';
    const title = titleHeader.replace(/[<>]/g, '').trim().slice(0, 120) || 'Imported HTML Scene';
    const aspectRatio = req.header('x-scene-aspect-ratio') || '16:9';
    const session = update
      ? previewStore.updatePreviewSession(req.params.previewId, { title, code, codeFormat: 'html', aspectRatio: aspectRatio as any })
      : previewStore.createPreviewSession({ title, code, codeFormat: 'html', aspectRatio: aspectRatio as any });
    return res.status(update ? 200 : 201).json({ preview: session });
  } catch (err: any) {
    return res.status(400).json({ error: err?.message || 'Could not process uploaded HTML scene.' });
  }
}
app.post('/api/previews/upload-html', rawHtmlUpload, (req: Request, res: Response) => handleRawHtmlPreview(req, res, false));
app.put('/api/previews/:previewId/upload-html', rawHtmlUpload, (req: Request, res: Response) => handleRawHtmlPreview(req, res, true));

// Serve Three.js ESM core & addons hermetically so sandboxed scenes render without external CDN failures
const threeBuildDir = path.resolve(__dirname, 'node_modules/three/build');
const threeAddonsDir = path.resolve(__dirname, 'node_modules/three/examples/jsm');
if (fs.existsSync(threeAddonsDir)) {
  app.use('/vendor/three/addons', express.static(threeAddonsDir, { maxAge: '1d' }));
}
if (fs.existsSync(threeBuildDir)) {
  app.use('/vendor/three', express.static(threeBuildDir, { maxAge: '1d' }));
}

function getBaseUrl(req?: Request): string {
  if (req) {
    const rawForwardedHost = req.headers['x-forwarded-host'];
    const forwardedHost = Array.isArray(rawForwardedHost)
      ? rawForwardedHost[0]
      : rawForwardedHost?.split(',')[0]?.trim();
    const rawForwardedProto = req.headers['x-forwarded-proto'];
    const forwardedProto = Array.isArray(rawForwardedProto)
      ? rawForwardedProto[0]
      : rawForwardedProto?.split(',')[0]?.trim();

    if (forwardedHost) {
      return `${forwardedProto || 'https'}://${forwardedHost}`;
    }

    const reqHost = req.headers.host;
    if (reqHost) {
      const isLocal = /^(localhost|127\.0\.0\.1|0\.0\.0\.0)(:\d+)?$/i.test(reqHost);
      if (isLocal) {
        return `http://${reqHost}`;
      }
      if (!process.env.APP_URL) {
        const protocol = forwardedProto || req.protocol || 'http';
        return `${protocol}://${reqHost}`;
      }
    }
  }
  if (process.env.APP_URL) {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  return `http://localhost:${PORT}`;
}

// Health check
app.get('/health', async (_req: Request, res: Response) => {
  const ffmpegCaps = await getVideoCapabilities();
  res.json({
    status: 'ok',
    service: 'chatgpt-threejs-preview-mcp',
    mcpVersion: '2025-11-25',
    timestamp: new Date().toISOString(),
    savedScenesCount: previewStore.listSavedScenes().length,
    activePreviewsCount: previewStore.getAllPreviewSessions().length,
    ffmpegAvailable: ffmpegCaps.available,
    mp4Supported: ffmpegCaps.available && ffmpegCaps.h264,
    supportedVideoFormats: ffmpegCaps.available && ffmpegCaps.h264 ? ['mp4', 'webm'] : ['webm'],
    tools: MCP_TOOLS.map((t) => t.name),
  });
});

// MCP Discovery Manifest
app.get(['/.well-known/mcp.json', '/mcp/manifest.json'], (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  res.json({
    schema_version: 'v1',
    name_for_model: 'threejs_preview_mcp',
    name_for_human: 'Three.js Preview MCP',
    description_for_model:
      'Lightweight preview, save, and download MCP for ChatGPT-authored Three.js scenes and uploaded supporting assets. Does not generate scenes or interpret prompts.',
    description_for_human:
      'Preview ChatGPT-authored Three.js HTML/JS code, save numbered scenes, and download standalone HTML, source code, ZIP packages, or recorded video.',
    instructions: MCP_SERVER_INSTRUCTIONS,
    mcp_endpoint: `${baseUrl}/mcp`,
    sse_endpoint: `${baseUrl}/mcp/sse`,
    tools: MCP_TOOLS,
  });
});

// Active MCP Transports
const sseTransports: Map<string, SSEServerTransport> = new Map();
const streamableTransports: Map<string, StreamableHTTPServerTransport> = new Map();

async function handleSseSession(req: Request, res: Response) {
  const baseUrl = getBaseUrl(req);
  const messagePath = `${baseUrl}/mcp/message`;
  const transport = new SSEServerTransport(messagePath, res);
  const mcpServer = createMcpServer(() => baseUrl);

  await mcpServer.connect(transport);
  sseTransports.set(transport.sessionId, transport);

  req.on('close', () => {
    sseTransports.delete(transport.sessionId);
  });
}

app.get(['/mcp', '/mcp/sse'], async (req: Request, res: Response) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && streamableTransports.has(sessionId)) {
    await streamableTransports.get(sessionId)!.handleRequest(req, res);
    return;
  }

  const accept = req.headers.accept || '';
  if (req.path === '/mcp/sse' || accept.includes('text/event-stream')) {
    return handleSseSession(req, res);
  }

  const baseUrl = getBaseUrl(req);
  return res.json({
    status: 'ok',
    name: 'chatgpt-threejs-preview-mcp',
    version: '1.0.0',
    mcp_protocol_version: '2025-11-25',
    endpoints: {
      streamable_http: `${baseUrl}/mcp`,
      sse_stream: `${baseUrl}/mcp/sse`,
      sse_messages: `${baseUrl}/mcp/message`,
      manifest: `${baseUrl}/.well-known/mcp.json`,
      preview: `${baseUrl}/preview?previewId=:previewId&mcp=true`,
    },
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
  });
});

app.delete('/mcp', async (req: Request, res: Response) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && streamableTransports.has(sessionId)) {
    await streamableTransports.get(sessionId)!.handleRequest(req, res);
    streamableTransports.delete(sessionId);
    return;
  }
  res.status(200).json({ ok: true });
});

app.post(['/mcp', '/mcp/message', '/mcp/messages'], async (req: Request, res: Response) => {
  const querySessionId = req.query.sessionId as string | undefined;
  const headerSessionId = req.headers['mcp-session-id'] as string | undefined;

  if (querySessionId && sseTransports.has(querySessionId)) {
    await sseTransports.get(querySessionId)!.handlePostMessage(req, res, req.body);
    return;
  }

  if (req.path.includes('/mcp/message')) {
    if (sseTransports.size === 1) {
      const singleTransport = Array.from(sseTransports.values())[0];
      await singleTransport.handlePostMessage(req, res, req.body);
      return;
    }
    return res.status(400).send('Session not found or expired');
  }

  if (headerSessionId) {
    const existing = streamableTransports.get(headerSessionId);
    if (!existing) {
      return res.status(404).json({
        jsonrpc: '2.0',
        id: req.body?.id ?? null,
        error: { code: -32001, message: 'Session not found' },
      });
    }
    await existing.handleRequest(req, res, req.body);
    return;
  }

  const body = req.body;
  const baseUrl = getBaseUrl(req);
  const accept = req.headers.accept || '';

  if (
    body?.method === 'initialize' &&
    accept.includes('application/json') &&
    accept.includes('text/event-stream')
  ) {
    const transport = new StreamableHTTPServerTransport({
      sessionIdGenerator: () => randomUUID(),
      enableJsonResponse: true,
      onsessioninitialized: (sid) => {
        streamableTransports.set(sid, transport);
      },
      onsessionclosed: (sid) => {
        streamableTransports.delete(sid);
      },
    });

    const mcpServer = createMcpServer(() => baseUrl);
    await mcpServer.connect(transport);
    await transport.handleRequest(req, res, body);
    return;
  }

  if (!body || body.jsonrpc !== '2.0' || !body.method) {
    return res.status(400).json({
      jsonrpc: '2.0',
      id: body?.id ?? null,
      error: { code: -32600, message: 'Invalid Request: Must be JSON-RPC 2.0 with method.' },
    });
  }

  const { method, params, id } = body;
  if (id === undefined) {
    return res.status(202).end();
  }

  try {
    switch (method) {
      case 'initialize':
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2025-11-25',
            capabilities: { tools: {}, resources: {} },
            serverInfo: { name: 'chatgpt-threejs-preview-mcp', version: '1.0.0' },
            instructions: MCP_SERVER_INSTRUCTIONS,
          },
        });

      case 'tools/list':
        return res.json({
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOLS },
        });

      case 'tools/call': {
        const { name, arguments: args } = params || {};
        if (!name) {
          return res.status(400).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32602, message: 'Missing tool name' },
          });
        }
        const result = await executeTool(name, args || {}, baseUrl);
        return res.json({ jsonrpc: '2.0', id, result });
      }

      case 'resources/list':
        return res.json({
          jsonrpc: '2.0',
          id,
          result: { resources: listMcpResources(baseUrl) },
        });

      case 'resources/read': {
        const { uri } = params || {};
        const resourceRes = readMcpResource(String(uri || ''), baseUrl);
        if (!resourceRes) {
          return res.status(404).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Resource not found: ${uri}` },
          });
        }
        return res.json({ jsonrpc: '2.0', id, result: resourceRes });
      }

      case 'ping':
        return res.json({ jsonrpc: '2.0', id, result: {} });

      default:
        return res.status(404).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
    }
  } catch (err: any) {
    return res.status(500).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err?.message || 'Internal tool execution error' },
    });
  }
});

// --- Preview Session REST Endpoints ---

app.get('/api/previews', (_req: Request, res: Response) => {
  res.json({ previews: previewStore.getAllPreviewSessions() });
});

app.post('/api/previews', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const session = previewStore.createPreviewSession({
      previewId: typeof body.previewId === 'string' ? body.previewId : undefined,
      title: typeof body.title === 'string' ? body.title : undefined,
      code: typeof body.code === 'string' ? body.code : '',
      codeFormat: body.codeFormat,
      assets: Array.isArray(body.assets) ? body.assets : undefined,
      aspectRatio: body.aspectRatio,
      metadata: body.metadata,
    });
    res.status(201).json({ preview: session });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed creating preview session.' });
  }
});

app.put('/api/previews/:previewId', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const updated = previewStore.updatePreviewSession(req.params.previewId, {
      title: typeof body.title === 'string' ? body.title : undefined,
      code: typeof body.code === 'string' ? body.code : undefined,
      codeFormat: body.codeFormat,
      assets: Array.isArray(body.assets) ? body.assets : undefined,
      mergeAssets: Boolean(body.mergeAssets),
      aspectRatio: body.aspectRatio,
      metadata: body.metadata,
    });
    res.json({ preview: updated });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed updating preview session.' });
  }
});

app.get('/api/previews/:previewId', async (req: Request, res: Response) => {
  const session = previewStore.getPreviewSession(req.params.previewId);
  if (!session) {
    return res.status(404).json({ error: `Preview session "${req.params.previewId}" not found.` });
  }
  const caps = await getVideoCapabilities();
  res.json({
    preview: session,
    controlState: previewStore.getControlState(session.previewId),
    capabilities: {
      ffmpegAvailable: caps.available,
      videoFormats: caps.available && caps.h264 ? ['mp4', 'webm'] : ['webm'],
    },
  });
});

app.get('/api/previews/:previewId/sandbox', (req: Request, res: Response) => {
  const session = previewStore.getPreviewSession(req.params.previewId);
  if (!session) {
    return res.status(404).send('Preview session not found');
  }
  const origin = getBaseUrl(req);
  const html = buildSandboxedPreviewHtml({
    sessionKey: `${session.previewId}:${session.revision}`,
    title: session.title,
    code: session.code,
    codeFormat: session.codeFormat,
    assets: session.assets,
    metadata: session.metadata,
    serverOrigin: origin,
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
});

app.post('/api/previews/:previewId/error', (req: Request, res: Response) => {
  const session = previewStore.getPreviewSession(req.params.previewId);
  if (!session) return res.status(404).json({ error: 'Preview session not found' });
  const msg = typeof req.body?.message === 'string' ? req.body.message : 'Preview execution error';
  previewStore.reportPreviewError(session.previewId, msg);
  res.json({ ok: true });
});

app.get('/api/previews/:previewId/events', (req: Request, res: Response) => {
  const previewId = req.params.previewId;
  const session = previewStore.getPreviewSession(previewId);
  if (!session) return res.status(404).json({ error: 'Preview session not found' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  res.write(`data: ${JSON.stringify({ type: 'init', revision: session.revision, updatedAt: session.updatedAt })}\n\n`);

  const onUpdate = (payload: any) => {
    res.write(
      `data: ${JSON.stringify({
        type: 'preview_updated',
        revision: payload?.session?.revision,
        title: payload?.session?.title,
        updatedAt: payload?.session?.updatedAt,
      })}\n\n`
    );
  };

  previewStore.events.on(`preview:${previewId}`, onUpdate);
  const keepAlive = setInterval(() => {
    res.write(': ping\n\n');
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    previewStore.events.off(`preview:${previewId}`, onUpdate);
  });
});

app.get('/api/previews/:previewId/assets/*', (req: Request, res: Response) => {
  const requestedPath = String(req.params[0] || '');
  if (!requestedPath || requestedPath.includes('..') || requestedPath.includes('\\') || requestedPath.includes('\0')) {
    return res.status(400).json({ error: 'Invalid asset path.' });
  }
  const found = previewStore.getAssetBlobForOwner('preview', req.params.previewId, requestedPath);
  if (!found) {
    return res.status(404).json({ error: `Asset "${requestedPath}" not found in preview "${req.params.previewId}".` });
  }
  res.setHeader('Content-Type', found.meta.mimeType);
  res.setHeader('Content-Length', String(found.buffer.length));
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(found.buffer);
});

// --- Permanent Numbered Saved Scenes REST Endpoints ---

app.get('/api/saved-scenes', (_req: Request, res: Response) => {
  res.json({ scenes: previewStore.listSavedScenes() });
});

app.post('/api/saved-scenes', (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const previewId = typeof body.previewId === 'string' ? body.previewId.trim() : '';
    if (!previewId) {
      return res.status(400).json({ error: 'previewId is required to save the displayed scene.' });
    }
    const { savedScene, message } = previewStore.saveSceneFromPreview({
      previewId,
      title: typeof body.title === 'string' ? body.title : undefined,
      thumbnailDataUrl: typeof body.thumbnailDataUrl === 'string' ? body.thumbnailDataUrl : null,
      overwriteSavedSceneId:
        typeof body.overwriteSavedSceneId === 'string' ? body.overwriteSavedSceneId : undefined,
    });
    res.status(201).json({ savedScene, message });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed saving scene snapshot.' });
  }
});

app.get('/api/saved-scenes/:id', async (req: Request, res: Response) => {
  const savedScene = previewStore.getSavedScene(req.params.id);
  if (!savedScene) {
    return res.status(404).json({ error: `Saved scene "${req.params.id}" not found.` });
  }
  const caps = await getVideoCapabilities();
  res.json({
    savedScene,
    capabilities: {
      ffmpegAvailable: caps.available,
      videoFormats: caps.available && caps.h264 ? ['mp4', 'webm'] : ['webm'],
    },
  });
});

app.get('/api/saved-scenes/:id/sandbox', (req: Request, res: Response) => {
  const savedScene = previewStore.getSavedScene(req.params.id);
  if (!savedScene) {
    return res.status(404).send('Saved scene not found');
  }
  const origin = getBaseUrl(req);
  const html = buildSandboxedPreviewHtml({
    sessionKey: `saved:${savedScene.id}`,
    title: savedScene.title,
    code: savedScene.code,
    codeFormat: savedScene.codeFormat,
    assets: savedScene.assets,
    metadata: savedScene.metadata,
    serverOrigin: origin,
  });
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Cache-Control', 'no-store');
  res.send(html);
});

app.post('/api/saved-scenes/:id/open', (req: Request, res: Response) => {
  try {
    const result = previewStore.openSavedSceneInPreview(req.params.id);
    res.status(201).json(result);
  } catch (err: any) {
    res.status(404).json({ error: err?.message || 'Saved scene not found.' });
  }
});

app.delete('/api/saved-scenes/:id', (req: Request, res: Response) => {
  const deleted = previewStore.deleteSavedScene(req.params.id);
  if (!deleted) {
    return res.status(404).json({ error: 'Saved scene not found.' });
  }
  res.json({ success: true });
});

app.get('/api/saved-scenes/:id/assets/*', (req: Request, res: Response) => {
  const requestedPath = String(req.params[0] || '');
  if (!requestedPath || requestedPath.includes('..') || requestedPath.includes('\\') || requestedPath.includes('\0')) {
    return res.status(400).json({ error: 'Invalid asset path.' });
  }
  const found = previewStore.getAssetBlobForOwner('saved', req.params.id, requestedPath);
  if (!found) {
    return res.status(404).json({ error: `Asset "${requestedPath}" not found in saved scene "${req.params.id}".` });
  }
  res.setHeader('Content-Type', found.meta.mimeType);
  res.setHeader('Content-Length', String(found.buffer.length));
  res.setHeader('Cache-Control', 'public, max-age=3600');
  res.send(found.buffer);
});

// Global SSE feed for Saved Scenes updates so tabs/panels update automatically
app.get('/api/saved-scenes-events', (req: Request, res: Response) => {
  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const onChanged = (payload: any) => {
    res.write(`data: ${JSON.stringify({ type: 'saved_scenes_changed', ...payload })}\n\n`);
  };
  previewStore.events.on('saved_scenes_changed', onChanged);
  const keepAlive = setInterval(() => res.write(': ping\n\n'), 15000);
  req.on('close', () => {
    clearInterval(keepAlive);
    previewStore.events.off('saved_scenes_changed', onChanged);
  });
});

// --- Export & Download Endpoints (HTML / Source / ZIP / Video) ---

app.get('/api/export/:targetId', async (req: Request, res: Response) => {
  const target = previewStore.resolvePreviewOrSaved(req.params.targetId);
  if (!target) {
    return res.status(404).json({ error: `Scene or preview "${req.params.targetId}" not found.` });
  }

  const format = String(req.query.format || 'html').toLowerCase();

  if (format === 'source') {
    const exp = buildSourceCodeExport(target);
    res.setHeader('Content-Type', exp.mimeType);
    res.setHeader('Content-Disposition', `attachment; filename="${exp.filename}"`);
    return res.send(exp.content);
  }

  if (format === 'zip') {
    try {
      const zipExp = await buildZipPackageExport(target, (h) => previewStore.getBlobBuffer(h));
      res.setHeader('Content-Type', 'application/zip');
      res.setHeader('Content-Length', String(zipExp.buffer.length));
      res.setHeader('Content-Disposition', `attachment; filename="${zipExp.filename}"`);
      return res.send(zipExp.buffer);
    } catch (err: any) {
      return res.status(500).json({ error: `Failed generating ZIP package: ${err?.message || String(err)}` });
    }
  }

  if (format === 'video') {
    if (!target.videoAsset) {
      return res.status(409).json({
        error: 'No recorded video exists yet for this scene. Record video from the preview player first.',
      });
    }
    const fileCheck = previewStore.getVideoFilePath(target.videoAsset.id);
    if (!fileCheck) {
      return res.status(404).json({ error: 'Recorded video file is missing from storage.' });
    }
    res.setHeader('Content-Type', fileCheck.mimeType);
    res.setHeader('Content-Length', String(fileCheck.sizeBytes));
    res.setHeader('Accept-Ranges', 'bytes');
    res.setHeader('Content-Disposition', `attachment; filename="${target.videoAsset.filename}"`);
    return fs.createReadStream(fileCheck.filePath).pipe(res);
  }

  // Default: Standalone HTML with bundled assets
  const htmlExp = buildStandaloneHtmlExport(target, (h) => previewStore.getBlobBuffer(h));
  res.setHeader('Content-Type', 'text/html; charset=utf-8');
  res.setHeader('Content-Disposition', `attachment; filename="${htmlExp.filename}"`);
  return res.send(htmlExp.content);
});

app.post('/api/videos/upload', async (req: Request, res: Response) => {
  try {
    const targetId = String(req.query.targetId || '').trim();
    if (!targetId) {
      return res.status(400).json({ error: 'targetId query parameter is required.' });
    }
    const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
    if (buffer.length === 0) {
      return res.status(400).json({ error: 'Uploaded video payload is empty.' });
    }
    const requestedFormat = req.query.format === 'webm' ? 'webm' : 'mp4';
    const mimeType = String(req.headers['content-type'] || 'video/webm');
    const record = await previewStore.saveCapturedVideo({
      targetId,
      rawBuffer: buffer,
      sourceMimeType: mimeType,
      requestedFormat,
    });
    res.status(201).json({ video: record });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'Failed saving captured video.' });
  }
});

app.get('/api/videos/:videoId/download', (req: Request, res: Response) => {
  const fileCheck = previewStore.getVideoFilePath(req.params.videoId);
  if (!fileCheck) {
    return res.status(404).json({ error: 'Recorded video not found.' });
  }
  const rawName = typeof req.query.filename === 'string' ? req.query.filename : `${req.params.videoId}.${fileCheck.mimeType === 'video/mp4' ? 'mp4' : 'webm'}`;
  const cleanFilename = rawName.replace(/[^a-zA-Z0-9._-]/g, '_');

  const totalSize = fileCheck.sizeBytes;
  res.setHeader('Content-Type', fileCheck.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `attachment; filename="${cleanFilename}"`);

  const rangeHeader = req.headers.range;
  if (rangeHeader) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(totalSize - 1, parseInt(match[2], 10)) : totalSize - 1;
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && start < totalSize) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(fileCheck.filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  fs.createReadStream(fileCheck.filePath).pipe(res);
});

// Unmatched /api/* routes return JSON 404 rather than falling through to SPA index.html
app.all('/api/*', (_req: Request, res: Response) => {
  res.status(404).json({ error: 'API route not found.' });
});

async function startServer() {
  previewStore.ensureInitialized();

  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`ChatGPT Three.js Preview MCP Server listening on http://0.0.0.0:${PORT}`);
    console.log(`MCP Streamable HTTP & JSON-RPC Endpoint: http://0.0.0.0:${PORT}/mcp`);
    console.log(`MCP SSE Transport: http://0.0.0.0:${PORT}/mcp/sse`);
    console.log(`MCP Discovery: http://0.0.0.0:${PORT}/.well-known/mcp.json`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
