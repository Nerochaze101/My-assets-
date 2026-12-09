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
import { buildVideoDownloadFilename, sceneStore } from './src/server/sceneStore.ts';
import { assetStore } from './src/server/assetStore.ts';
import { startServerVideoRender, checkFfmpegCapabilities } from './src/server/videoRenderer.ts';
import { validateAndSanitizeSceneSpec } from './src/sandbox/sandboxSecurity.ts';
import { liveInspectionStore } from './src/server/liveInspectionStore.ts';
import { ThreeSoftwareSceneRenderer } from './src/server/threeSoftwareRasterizer.ts';

function escapeHtml(str: string): string {
  return str
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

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

// Raw binary upload support for browser-rendered WebM/MP4 videos
app.use('/api/renders/:jobId/upload', express.raw({ type: ['video/*', 'application/octet-stream'], limit: '100mb' }));

// Enable CORS and JSON parsing (50mb supports 9.5MB+ embedded Three.js HTML character files)
app.use(express.json({ limit: '50mb' }));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, HEAD, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Expose-Headers', 'Mcp-Session-Id, Content-Type, Content-Disposition, Content-Length, Accept-Ranges');

  // Allow ChatGPT and MCP hosts to embed /preview/* in iframes safely
  if (req.path.startsWith('/preview')) {
    res.header('Content-Security-Policy', "frame-ancestors *;");
  }

  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Helper to determine base URL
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

// Health Check
app.get('/health', async (_req: Request, res: Response) => {
  const ffmpegCaps = await checkFfmpegCapabilities();
  res.json({
    status: 'ok',
    service: 'chatgpt-threejs-preview-mcp',
    mcpVersion: '2025-11-25',
    timestamp: new Date().toISOString(),
    scenesCount: sceneStore.getAllScenes().length,
    activeJobsCount: sceneStore.getAllRenderJobs().length,
    ffmpegAvailable: ffmpegCaps.available,
    videoEncoders: ffmpegCaps.encoders,
    tools: MCP_TOOLS.map((t) => t.name),
  });
});

// MCP Discovery Manifest
app.get(['/.well-known/mcp.json', '/mcp/manifest.json'], (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  res.json({
    schema_version: 'v1',
    name_for_model: 'threejs_cinematic_preview',
    name_for_human: 'Three.js 3D Preview MCP App',
    description_for_model:
      'Create, animate, simulate, and interactively preview 3D Three.js scenes, characters, camera shots, and video recordings directly inside ChatGPT conversation. Supports importing user-uploaded Three.js HTML/JS files via import_html_asset (base64 or raw text) and rendering MP4/WebM video.',
    description_for_human:
      'Interactive 3D Three.js scene creation, animation mixer, timeline director, and video exporter for ChatGPT.',
    instructions: MCP_SERVER_INSTRUCTIONS,
    mcp_endpoint: `${baseUrl}/mcp`,
    sse_endpoint: `${baseUrl}/mcp/sse`,
    tools: MCP_TOOLS,
  });
});

// Active Transports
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

// GET /mcp and /mcp/sse:
// - If `mcp-session-id` header matches an active StreamableHTTP session, delegate to it
// - If `/mcp/sse` or `Accept: text/event-stream` without session ID, start legacy SSE stream
// - Otherwise return JSON discovery/health probe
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
      preview: `${baseUrl}/preview/:sceneId?mcp=true`,
    },
    tools: MCP_TOOLS.map((t) => ({ name: t.name, description: t.description })),
  });
});

// DELETE /mcp for StreamableHTTP session termination
app.delete('/mcp', async (req: Request, res: Response) => {
  const sessionId = req.headers['mcp-session-id'] as string | undefined;
  if (sessionId && streamableTransports.has(sessionId)) {
    await streamableTransports.get(sessionId)!.handleRequest(req, res);
    streamableTransports.delete(sessionId);
    return;
  }
  res.status(200).json({ ok: true });
});

// POST /mcp, /mcp/message, /mcp/messages:
// Supports:
// 1. Official StreamableHTTPServerTransport (with mcp-session-id or StreamableHTTP initialize)
// 2. Legacy SSEServerTransport (/mcp/message?sessionId=...)
// 3. Direct stateless JSON-RPC 2.0 HTTP POST (curl / custom actions)
app.post(['/mcp', '/mcp/message', '/mcp/messages'], async (req: Request, res: Response) => {
  const querySessionId = req.query.sessionId as string | undefined;
  const headerSessionId = req.headers['mcp-session-id'] as string | undefined;

  // 1. Legacy SSE message routing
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

  // 2. Existing StreamableHTTP session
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

  // 3. If client uses official StreamableHTTPClientTransport (Accept includes both json and event-stream)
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

  // 4. Direct stateless JSON-RPC 2.0 POST fallback (for curl, direct HTTP clients, etc.)
  if (!body || body.jsonrpc !== '2.0' || !body.method) {
    return res.status(400).json({
      jsonrpc: '2.0',
      id: body?.id ?? null,
      error: { code: -32600, message: 'Invalid Request: Must be JSON-RPC 2.0 with method.' },
    });
  }

  const { method, params, id } = body;

  // Handle JSON-RPC notifications (no id)
  if (id === undefined) {
    return res.status(202).end();
  }

  try {
    switch (method) {
      case 'initialize': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: params?.protocolVersion || '2025-11-25',
            capabilities: {
              tools: {},
              resources: {},
            },
            serverInfo: {
              name: 'chatgpt-threejs-preview-mcp',
              version: '1.0.0',
            },
            instructions: MCP_SERVER_INSTRUCTIONS,
          },
        });
      }

      case 'tools/list': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: { tools: MCP_TOOLS },
        });
      }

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
        return res.json({
          jsonrpc: '2.0',
          id,
          result,
        });
      }

      case 'resources/list': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: { resources: listMcpResources(baseUrl) },
        });
      }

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
        return res.json({
          jsonrpc: '2.0',
          id,
          result: resourceRes,
        });
      }

      case 'ping': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {},
        });
      }

      default: {
        return res.status(404).json({
          jsonrpc: '2.0',
          id,
          error: { code: -32601, message: `Method not found: ${method}` },
        });
      }
    }
  } catch (err: any) {
    return res.status(500).json({
      jsonrpc: '2.0',
      id,
      error: { code: -32603, message: err.message || 'Internal tool execution error' },
    });
  }
});

// REST API Routes
app.get('/api/scenes', async (_req: Request, res: Response) => {
  res.json({ scenes: await sceneStore.getAllScenesAsync() });
});

app.get('/api/scenes/:id', async (req: Request, res: Response) => {
  const scene = await sceneStore.getSceneAsync(req.params.id);
  if (!scene) return res.status(404).json({ error: 'Scene not found' });
  const resolved = await sceneStore.resolveSceneAssetsAsync(scene);
  res.json({
    scene,
    controlState: sceneStore.getControlState(scene.id),
    importedAssets: {
      character: resolved.character || null,
      environment: resolved.environment || null,
      supportingCharacters: resolved.supportingCharacters,
      vehicles: resolved.vehicles,
    },
    missingAssets: resolved.missing,
  });
});

app.post('/api/scenes', async (req: Request, res: Response) => {
  const validation = validateAndSanitizeSceneSpec(req.body);
  if (!validation.isValid || !validation.sanitizedSpec) {
    return res.status(400).json({ error: validation.errors.join('; ') });
  }
  const spec = { ...validation.sanitizedSpec };
  let resolvedChar: any = null;
  let resolvedEnv: any = null;
  if (spec.characterAsset) {
    resolvedChar = await assetStore.getAssetAsync(spec.characterAsset);
    if (!resolvedChar) {
      return res.status(400).json({
        error: `Character asset "${spec.characterAsset}" is not registered. Import it first via POST /api/assets/import.`,
      });
    }
    if (['environment', 'vehicle'].includes(String(resolvedChar.role).toLowerCase())) {
      return res.status(400).json({
        error: `Asset "${spec.characterAsset}" has role "${resolvedChar.role}" and cannot be attached as a character.`,
      });
    }
  }
  if (spec.environmentAsset) {
    resolvedEnv = await assetStore.getAssetAsync(spec.environmentAsset);
    if (!resolvedEnv) {
      return res.status(400).json({
        error: `Environment asset "${spec.environmentAsset}" is not registered. Import it first via POST /api/assets/import.`,
      });
    }
    if (String(resolvedEnv.role).toLowerCase() === 'character') {
      return res.status(400).json({
        error: `Asset "${spec.environmentAsset}" has role "${resolvedEnv.role}" and cannot be attached as an environment.`,
      });
    }
  }
  if (Array.isArray(spec.supportingCharacters)) {
    for (const sup of spec.supportingCharacters) {
      const supAsset = sup?.assetId ? await assetStore.getAssetAsync(sup.assetId) : undefined;
      if (!supAsset) {
        return res.status(400).json({
          error: `Supporting character asset "${sup?.assetId || ''}" is not registered.`,
        });
      }
      if (['environment', 'vehicle'].includes(String(supAsset.role).toLowerCase())) {
        return res.status(400).json({
          error: `Supporting asset "${sup.assetId}" has role "${supAsset.role}" and cannot be attached as a character.`,
        });
      }
    }
  }
  if (Array.isArray(spec.vehicleAssets)) {
    for (const vid of spec.vehicleAssets) {
      if (!vid || !(await assetStore.getAssetAsync(vid))) {
        return res.status(400).json({
          error: `Vehicle asset "${vid}" is not registered.`,
        });
      }
    }
  }
  if (Number(spec.autoNpcs) > 0 || spec.autoVehicles) {
    await assetStore.getAllAssetsAsync(false);
  }
  if (!req.body?.camera && (spec.characterAsset || spec.environmentAsset || spec.supportingCharacters?.length)) {
    const placementSpawn = spec.characterPlacement?.position;
    const envOffset = spec.environmentPlacement?.position || [0, 0, 0];
    const rawSpawn = resolvedEnv?.placementHints?.suggestedSpawnPosition || [0, 0, 0];
    const spawn: [number, number, number] = Array.isArray(placementSpawn) && placementSpawn.length >= 3
      ? [Number(placementSpawn[0]) || 0, Number(placementSpawn[1]) || 0, Number(placementSpawn[2]) || 0]
      : [
          (rawSpawn[0] || 0) + (Number(envOffset[0]) || 0),
          (rawSpawn[1] || 0) + (Number(envOffset[1]) || 0),
          (rawSpawn[2] || 0) + (Number(envOffset[2]) || 0),
        ];
    const envSize = resolvedEnv?.placementHints?.boundsSize ||
      resolvedChar?.placementHints?.boundsSize || [6, 3, 6];
    const rawSpan = Math.max(envSize[0], envSize[2]);
    const clampedSpan = rawSpan > 80 ? 18 : rawSpan;
    const charHeight = resolvedChar?.placementHints?.boundsSize?.[1] || 1.9;
    const dist = resolvedEnv
      ? Math.max(4.5, Math.min(10.5, clampedSpan * 0.5))
      : Math.max(2.6, Math.min(3.6, charHeight * 1.7));
    const camY = resolvedEnv ? spawn[1] + 2.2 : spawn[1] + 1.5;
    const estY = resolvedEnv ? spawn[1] + 2.8 : spawn[1] + 1.7;
    const camXScale = resolvedEnv ? 0.85 : 0.55;
    const estScale = resolvedEnv ? 1.1 : 0.95;
    spec.camera = {
      type: 'perspective',
      fov: 45,
      position: [spawn[0] + dist * camXScale, camY, spawn[2] + dist],
      target: [spawn[0], spawn[1] + 1.0, spawn[2]],
      shots: [
        {
          time: 0,
          name: 'Establishing Shot',
          position: [spawn[0] + dist * estScale * camXScale, estY, spawn[2] + dist * estScale],
          target: [spawn[0], spawn[1] + 1.0, spawn[2]],
        },
        {
          time: Math.max(1.5, (Number(spec.duration) || 8) * 0.4),
          name: 'Character Medium Shot',
          position: [spawn[0] + 1.6, spawn[1] + 1.5, spawn[2] + 2.4],
          target: [spawn[0], spawn[1] + 1.1, spawn[2]],
        },
      ],
    };
  }
  const scene = sceneStore.createScene(spec);
  const resolvedForVerify = await sceneStore.resolveSceneAssetsAsync(scene);
  const renderCheck = await ThreeSoftwareSceneRenderer.verifySceneWithAssetsAsync(scene, resolvedForVerify);
  if (!renderCheck.ok) {
    sceneStore.deleteScene(scene.id);
    return res.status(400).json({ error: renderCheck.error || 'Imported asset attachment verification failed.' });
  }
  const baseUrl = getBaseUrl(req);
  const preview = sceneStore.getPreviewResource(scene.id, baseUrl);
  res.status(201).json({
    scene,
    preview,
    environmentAssetId: scene.environmentAsset || null,
    environmentAttached: renderCheck.environmentAttached,
    characterAssetIds: scene.characterAssetIds || (scene.characterAsset ? [scene.characterAsset] : []),
    charactersAttached: renderCheck.charactersAttached,
    warnings: renderCheck.warnings,
  });
});

app.put('/api/scenes/:id', (req: Request, res: Response) => {
  const updated = sceneStore.updateScene(req.params.id, req.body);
  if (!updated) return res.status(404).json({ error: 'Scene not found' });
  res.json({ scene: updated });
});

app.delete('/api/scenes/:id', (req: Request, res: Response) => {
  const ok = sceneStore.deleteScene(req.params.id);
  res.json({ success: ok });
});

// Scene Control State & Real-time SSE Event Stream
app.get('/api/scenes/:id/state', (req: Request, res: Response) => {
  const scene = sceneStore.getScene(req.params.id);
  if (!scene) return res.status(404).json({ error: 'Scene not found' });
  res.json({ controlState: sceneStore.getControlState(scene.id) });
});

app.post('/api/scenes/:id/control', (req: Request, res: Response) => {
  const result = sceneStore.applyControlCommand(req.params.id, req.body || {});
  if (!result.ok) {
    return res.status(400).json({ error: result.error });
  }
  res.json({ ok: true, controlState: result.state });
});

app.get('/api/scenes/:id/events', (req: Request, res: Response) => {
  const sceneId = req.params.id;
  const scene = sceneStore.getScene(sceneId);
  if (!scene) return res.status(404).json({ error: 'Scene not found' });

  res.setHeader('Content-Type', 'text/event-stream');
  res.setHeader('Cache-Control', 'no-cache');
  res.setHeader('Connection', 'keep-alive');
  res.flushHeaders();

  const initialState = sceneStore.getControlState(sceneId);
  res.write(`data: ${JSON.stringify({ type: 'init', state: initialState })}\n\n`);

  const onControl = (payload: any) => {
    res.write(`data: ${JSON.stringify({ type: 'control', ...payload })}\n\n`);
  };

  sceneStore.events.on(`control:${sceneId}`, onControl);

  const keepAlive = setInterval(() => {
    res.write(`: ping\n\n`);
  }, 15000);

  req.on('close', () => {
    clearInterval(keepAlive);
    sceneStore.events.off(`control:${sceneId}`, onControl);
  });
});

app.get('/api/scenes/:id/preview-resource', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const resource = sceneStore.getPreviewResource(req.params.id, baseUrl);
  if (!resource) return res.status(404).json({ error: 'Scene not found' });
  res.json(resource);
});

// Video Rendering & Download Routes
app.post('/api/scenes/:id/render-video', async (req: Request, res: Response) => {
  let scene = await sceneStore.getSceneAsync(req.params.id);
  if (!scene) return res.status(404).json({ error: 'Scene not found' });

  if (req.body?.lighting && typeof req.body.lighting === 'object') {
    const updatedScene = sceneStore.updateScene(scene.id, { lighting: req.body.lighting });
    if (updatedScene) scene = updatedScene;
  }

  const resolved = await sceneStore.resolveSceneAssetsAsync(scene);
  if (resolved.missing.length > 0) {
    return res.status(400).json({ error: `Cannot render scene: ${resolved.missing.join('; ')}` });
  }

  const job = sceneStore.createRenderJob(scene.id, req.body || {});
  if (!job) return res.status(404).json({ error: 'Scene not found' });

  const baseUrl = getBaseUrl(req);
  job.videoUrl = `${baseUrl}/preview/${scene.id}?autoRecord=true&jobId=${job.id}&aspectRatio=${job.aspectRatio}&format=${job.format}`;
  job.downloadUrl = `${baseUrl}/api/scenes/${scene.id}/video-download?jobId=${job.id}`;
  sceneStore.updateRenderJob(job.id, { videoUrl: job.videoUrl, downloadUrl: job.downloadUrl });

  const updated = await startServerVideoRender(job, scene, {
    lighting: req.body?.lighting,
    simulateFailure: Boolean(req.body?.simulateFailure),
  });
  res.status(201).json({ job: updated });
});

app.get('/api/renders/:jobId', (req: Request, res: Response) => {
  const job = sceneStore.getRenderJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json({ job });
});

app.post('/api/renders/:jobId/upload', (req: Request, res: Response) => {
  const job = sceneStore.getRenderJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });

  const buffer = Buffer.isBuffer(req.body) ? req.body : Buffer.from(req.body || '');
  if (buffer.length === 0) {
    return res.status(400).json({ error: 'Empty video payload' });
  }

  const contentType = req.headers['content-type'] || 'video/webm';
  const actualFormat = contentType.includes('mp4') ? 'mp4' : 'webm';
  const scene = sceneStore.getScene(job.sceneId);
  const filename = buildVideoDownloadFilename(scene?.title || job.sceneId, actualFormat);

  sceneStore.saveVideoBlob(job.id, buffer, contentType, filename);
  const updated = sceneStore.updateRenderJob(job.id, {
    status: 'completed',
    progress: 100,
    encoder: 'browser_mediarecorder',
    actualFormat,
    fileSizeBytes: buffer.length,
    completedAt: new Date().toISOString(),
  });

  res.json({ job: updated });
});

app.head('/api/scenes/:id/video-download', (req: Request, res: Response) => {
  const jobId = String(req.query.jobId || '');
  const job = sceneStore.getRenderJob(jobId);
  if (!job || job.sceneId !== req.params.id) {
    return res.status(404).end();
  }
  const fileEntry = sceneStore.getVideoFile(jobId);
  if (!fileEntry || job.status !== 'completed') {
    return res.status(409).end();
  }
  res.setHeader('Content-Type', fileEntry.mimeType);
  res.setHeader('Content-Length', String(fileEntry.fileSizeBytes));
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `attachment; filename="${fileEntry.filename}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');
  return res.status(200).end();
});

app.get('/api/scenes/:id/video-download', (req: Request, res: Response) => {
  const jobId = String(req.query.jobId || '');
  const job = sceneStore.getRenderJob(jobId);
  if (!job || job.sceneId !== req.params.id) {
    return res.status(404).json({ error: 'Render job not found for this scene' });
  }

  const fileEntry = sceneStore.getVideoFile(jobId);
  if (!fileEntry || job.status !== 'completed') {
    return res.status(409).json({
      error: 'Video file not yet available for download',
      status: job.status,
      progress: job.progress,
      fallbackReason: job.fallbackReason,
    });
  }

  const dispositionType = req.query.inline === '1' ? 'inline' : 'attachment';
  const totalSize = fileEntry.fileSizeBytes;
  res.setHeader('Content-Type', fileEntry.mimeType);
  res.setHeader('Accept-Ranges', 'bytes');
  res.setHeader('Content-Disposition', `${dispositionType}; filename="${fileEntry.filename}"`);
  res.setHeader('Cache-Control', 'private, max-age=3600');

  const rangeHeader = req.headers.range;
  if (rangeHeader && fileEntry.filePath) {
    const match = /^bytes=(\d*)-(\d*)$/.exec(rangeHeader);
    if (match) {
      const start = match[1] ? parseInt(match[1], 10) : 0;
      const end = match[2] ? Math.min(totalSize - 1, parseInt(match[2], 10)) : totalSize - 1;
      if (!Number.isNaN(start) && !Number.isNaN(end) && start <= end && start < totalSize) {
        res.status(206);
        res.setHeader('Content-Range', `bytes ${start}-${end}/${totalSize}`);
        res.setHeader('Content-Length', String(end - start + 1));
        fs.createReadStream(fileEntry.filePath, { start, end }).pipe(res);
        return;
      }
    }
  }

  res.setHeader('Content-Length', String(totalSize));
  if (fileEntry.filePath) {
    const stream = fs.createReadStream(fileEntry.filePath);
    stream.on('error', () => {
      if (!res.headersSent) res.status(500).json({ error: 'Failed to read rendered video file' });
      else res.end();
    });
    stream.pipe(res);
    return;
  }

  res.send(fileEntry.buffer);
});

app.get('/api/assets', async (_req: Request, res: Response) => {
  const importedAssets = await assetStore.getAllAssetsAsync(false);
  res.json({
    ...sceneStore.getAssetCatalog(),
    categories: assetStore.getCategories(),
    importedAssets,
  });
});

app.get('/api/assets/categories', async (_req: Request, res: Response) => {
  await assetStore.ensureInitialized();
  res.json({ categories: assetStore.getCategories() });
});

app.get('/api/assets/imported', async (req: Request, res: Response) => {
  const includeCode = req.query.includeCode === 'true';
  const assets = await assetStore.getAllAssetsAsync(includeCode);
  res.json({ assets, categories: assetStore.getCategories() });
});

app.get('/api/assets/imported/:id', async (req: Request, res: Response) => {
  const asset = await assetStore.getAssetAsync(req.params.id);
  if (!asset) return res.status(404).json({ error: `Imported asset not found: "${req.params.id}"` });
  res.json({ asset });
});

app.post('/api/assets/import', async (req: Request, res: Response) => {
  try {
    const body = req.body || {};
    const rawRole = typeof body.role === 'string' ? body.role.trim() : '';
    if (!rawRole) {
      return res.status(400).json({
        error: 'Category/role is required (e.g. "character", "environment", "vehicle", "prop", or a custom category).',
      });
    }
    const asset = await assetStore.importHtmlAssetAsync({
      html: body.html,
      jsCode: body.jsCode,
      htmlBase64: body.htmlBase64,
      id: body.id,
      name: body.name,
      role: rawRole,
      sourceFilename: body.sourceFilename,
    });
    res.status(201).json({
      asset,
      categories: assetStore.getCategories(),
      categoryCreated: Boolean(asset.categoryCreated),
    });
  } catch (err: any) {
    res.status(400).json({ error: err?.message || 'HTML asset import failed' });
  }
});

app.delete('/api/assets/imported/:id', async (req: Request, res: Response) => {
  const ok = await assetStore.deleteAssetAsync(req.params.id);
  res.json({ success: ok });
});

// Scene Export endpoint (HTML standalone, Three.js JS source, JSON)
app.get('/api/scenes/:id/export', async (req: Request, res: Response) => {
  const scene = await sceneStore.getSceneAsync(req.params.id);
  if (!scene) return res.status(404).send('Scene not found');

  const resolvedAssets = await sceneStore.resolveSceneAssetsAsync(scene);
  if (resolvedAssets.missing.length > 0) {
    return res.status(400).json({ error: `Cannot export scene: ${resolvedAssets.missing.join('; ')}` });
  }

  const format = String(req.query.format || 'html_standalone');

  if (format === 'scene_json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${scene.id}.json"`);
    return res.json(scene);
  }

  const importedModulesPayload = {
    character: resolvedAssets.character
      ? {
          id: resolvedAssets.character.id,
          factoryName: resolvedAssets.character.factoryName,
          scriptModuleCode: resolvedAssets.character.scriptModuleCode,
        }
      : null,
    environment: resolvedAssets.environment
      ? {
          id: resolvedAssets.environment.id,
          factoryName: resolvedAssets.environment.factoryName,
          scriptModuleCode: resolvedAssets.environment.scriptModuleCode,
        }
      : null,
  };

  const inlineAssetRunnerJs = `
if (typeof DataView !== 'undefined' && typeof DataView.prototype.getFloat16 !== 'function') {
  DataView.prototype.getFloat16 = function(byteOffset, littleEndian) {
    const bits = this.getUint16(byteOffset, littleEndian);
    const sign = (bits & 0x8000) ? -1 : 1;
    const exp = (bits & 0x7c00) >> 10;
    const frac = bits & 0x03ff;
    if (exp === 0) return sign * Math.pow(2, -14) * (frac / 1024);
    if (exp === 0x1f) return frac ? NaN : sign * Infinity;
    return sign * Math.pow(2, exp - 15) * (1 + frac / 1024);
  };
}
function runImportedAssetInScene(THREE, hostRenderer, mod) {
  const clockState = { delta: 0.016, elapsed: 0 };
  const mixers = [];
  const clips = [];
  const rafs = [];
  let primaryScene = null;
  class VScene extends THREE.Group {
    constructor() { super(); this.isScene = true; this.background = null; this.fog = null; if (!primaryScene) primaryScene = this; }
  }
  class VRenderer {
    constructor() { this.domElement = document.createElement('canvas'); this.shadowMap = { enabled: true }; this.capabilities = hostRenderer.capabilities; this.localClippingEnabled = false; this.outputEncoding = 3001; }
    setSize() {} setPixelRatio() {} setClearColor() {} render() {} dispose() {}
    setAnimationLoop(cb) { if (typeof cb === 'function') rafs.push(cb); }
  }
  class VPMREM { fromScene() { return { texture: null, dispose() {} }; } dispose() {} }
  class VClock {
    getDelta() { return clockState.delta; }
    getElapsedTime() { return clockState.elapsed; }
  }
  class VCamera extends THREE.PerspectiveCamera {}
  class VMixer extends THREE.AnimationMixer {
    constructor(r) { super(r); mixers.push(this); }
  }
  class VClip extends THREE.AnimationClip {
    constructor(n, d, t) { super(n, d, t); clips.push(this); }
  }
  const VTHREE = new Proxy(THREE, {
    get(t, p, r) {
      if (p === 'Scene') return VScene;
      if (p === 'WebGLRenderer') return VRenderer;
      if (p === 'PMREMGenerator') return VPMREM;
      if (p === 'sRGBEncoding') return 3001;
      if (p === 'LinearEncoding') return 3000;
      if (p === 'Clock') return VClock;
      if (p === 'PerspectiveCamera') return VCamera;
      if (p === 'AnimationMixer') return VMixer;
      if (p === 'AnimationClip') return VClip;
      return Reflect.get(t, p, r);
    }
  });
  const noopEl = () => {
    const d = document.createElement('div');
    d.options = [];
    d.add = () => {};
    d.setPointerCapture = () => {};
    return d;
  };
  const vDoc = {
    body: noopEl(), head: noopEl(), documentElement: noopEl(),
    createElement: (tag) => tag.toLowerCase() === 'canvas' ? document.createElement('canvas') : noopEl(),
    getElementById: () => noopEl(), querySelector: () => noopEl(), querySelectorAll: () => [],
    addEventListener: () => {}, removeEventListener: () => {}
  };
  let allowRaf = true;
  const vRaf = (cb) => { if (allowRaf && typeof cb === 'function') rafs.push(cb); return rafs.length; };
  const vWin = { innerWidth: window.innerWidth, innerHeight: window.innerHeight, devicePixelRatio: window.devicePixelRatio || 1, addEventListener: () => {}, removeEventListener: () => {}, requestAnimationFrame: vRaf, THREE: VTHREE };
  const runner = new Function('THREE', 'document', 'window', 'devicePixelRatio', 'innerWidth', 'innerHeight', 'addEventListener', 'requestAnimationFrame', 'setInterval', 'setTimeout',
    mod.scriptModuleCode + '; return (typeof ' + mod.factoryName + ' === "function") ? ' + mod.factoryName + '(THREE, {}) : null;'
  );
  let res = null;
  try { res = runner(VTHREE, vDoc, vWin, window.devicePixelRatio || 1, window.innerWidth, window.innerHeight, () => {}, vRaf, () => 0, () => 0); } finally { allowRaf = false; }
  const root = (res && res.isObject3D) ? res : (res && res.root ? res.root : primaryScene);
  if (!root) return null;
  if (Array.isArray(res && res.clips)) clips.push(...res.clips);
  if (res && res.mixer && !mixers.includes(res.mixer)) mixers.push(res.mixer);
  root.traverse((o) => { if (Array.isArray(o.animations)) clips.push(...o.animations); });
  if (clips.length > 0 && mixers.length === 0) { const m = new THREE.AnimationMixer(root); m.clipAction(clips[0]).play(); mixers.push(m); }
  return {
    root, primaryScene,
    update(dt, elapsed) {
      clockState.delta = dt; clockState.elapsed = elapsed;
      if (res && typeof res.update === 'function') res.update(dt, elapsed);
      else if (rafs.length > 0) rafs.forEach((cb) => cb(elapsed * 1000));
      else mixers.forEach((m) => m.update(dt));
    }
  };
}`;

  if (format === 'threejs_source') {
    res.setHeader('Content-Type', 'application/javascript');
    res.setHeader('Content-Disposition', `attachment; filename="${scene.id}-source.js"`);
    const sourceCode = `/**
 * Standalone Three.js Scene Module for "${scene.title}"
 * Exported via ChatGPT Three.js Preview MCP App
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export const sceneSpec = ${JSON.stringify(scene, null, 2)};
export const importedModules = ${JSON.stringify(importedModulesPayload)};
${inlineAssetRunnerJs}

export function createThreeScene(container) {
  function _toVec(v, fallback) {
    if (Array.isArray(v)) {
      return [Number.isFinite(+v[0]) ? +v[0] : fallback[0], Number.isFinite(+v[1]) ? +v[1] : fallback[1], Number.isFinite(+v[2]) ? +v[2] : fallback[2]];
    }
    if (v && typeof v === 'object') {
      return [Number.isFinite(+v.x) ? +v.x : fallback[0], Number.isFinite(+v.y) ? +v.y : fallback[1], Number.isFinite(+v.z) ? +v.z : fallback[2]];
    }
    return fallback;
  }

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(sceneSpec.background?.color || '#0d111a');
  if (sceneSpec.background?.fog) {
    scene.fog = new THREE.Fog(sceneSpec.background.fog.color, sceneSpec.background.fog.near, sceneSpec.background.fog.far);
  }

  const width = container.clientWidth || 800;
  const height = container.clientHeight || 500;
  const camera = new THREE.PerspectiveCamera(sceneSpec.camera.fov || 45, width / height, 0.1, 1000);
  const cp = _toVec(sceneSpec.camera?.position, [4, 3, 5]);
  camera.position.set(cp[0], cp[1], cp[2]);

  const renderer = new THREE.WebGLRenderer({ antialias: true, preserveDrawingBuffer: true });
  renderer.setSize(width, height);
  renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
  renderer.shadowMap.enabled = true;
  container.appendChild(renderer.domElement);

  const controls = new OrbitControls(camera, renderer.domElement);
  controls.enableDamping = true;
  const ct = _toVec(sceneSpec.camera?.target, [0, 1, 0]);
  controls.target.set(ct[0], ct[1], ct[2]);

  const objectsMap = new Map();
  const lightsMap = new Map();
  const importedRunners = [];

  for (const l of sceneSpec.lights) {
    let light;
    if (l.type === 'hemisphere') {
      light = new THREE.HemisphereLight(l.color, l.groundColor || '#0f172a', l.intensity);
    } else if (l.type === 'point') {
      light = new THREE.PointLight(l.color, l.intensity, 15);
      if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); }
    } else if (l.type === 'spot') {
      light = new THREE.SpotLight(l.color, l.intensity, 20, Math.PI / 6, 0.3);
      if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); }
    } else if (l.type === 'ambient') {
      light = new THREE.AmbientLight(l.color, l.intensity);
    } else {
      light = new THREE.DirectionalLight(l.color, l.intensity);
      if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); }
      light.castShadow = !!l.castShadow;
    }
    scene.add(light);
    lightsMap.set(l.id, light);
  }

  for (const o of sceneSpec.objects) {
    const args = o.geometry?.args || [1, 1, 1];
    const shape = o.geometry?.shape;
    let geo;
    if (shape === 'sphere') geo = new THREE.SphereGeometry(args[0] || 0.5, 24, 24);
    else if (shape === 'cylinder') geo = new THREE.CylinderGeometry(args[0] || 0.5, args[1] || 0.5, args[2] || 1, 24);
    else if (shape === 'plane') geo = new THREE.PlaneGeometry(args[0] || 10, args[1] || 10);
    else if (shape === 'ring') geo = new THREE.RingGeometry(args[0] || 1, args[1] || 2, 32);
    else geo = new THREE.BoxGeometry(args[0] || 1, args[1] || 1, args[2] || 1);

    const mat = new THREE.MeshStandardMaterial({
      color: o.material?.color || '#94a3b8',
      roughness: o.material?.roughness ?? 0.5,
      metalness: o.material?.metalness ?? 0.1,
      emissive: o.material?.emissive || '#000000',
      emissiveIntensity: o.material?.emissiveIntensity ?? 0,
    });
    const mesh = new THREE.Mesh(geo, mat);
    const pos = _toVec(o.position, [0, 0, 0]);
    const rot = _toVec(o.rotation, [0, 0, 0]);
    const scl = _toVec(o.scale, [1, 1, 1]);
    mesh.position.set(pos[0], pos[1], pos[2]);
    mesh.rotation.set(rot[0], rot[1], rot[2]);
    mesh.scale.set(scl[0], scl[1], scl[2]);
    mesh.castShadow = !!o.castShadow;
    mesh.receiveShadow = !!o.receiveShadow;
    scene.add(mesh);
    objectsMap.set(o.id, mesh);
  }

  let envFloorY = 0;
  if (importedModules.environment) {
    const envRunner = runImportedAssetInScene(THREE, renderer, importedModules.environment);
    if (envRunner) {
      scene.add(envRunner.root);
      if (envRunner.primaryScene?.background) scene.background = envRunner.primaryScene.background;
      if (envRunner.primaryScene?.fog) scene.fog = envRunner.primaryScene.fog;
      const box = new THREE.Box3().setFromObject(envRunner.root);
      if (Number.isFinite(box.min.y)) envFloorY = Math.max(0, box.min.y);
      importedRunners.push(envRunner);
    }
  }
  if (importedModules.character) {
    const charRunner = runImportedAssetInScene(THREE, renderer, importedModules.character);
    if (charRunner) {
      const box = new THREE.Box3().setFromObject(charRunner.root);
      const placement = sceneSpec.characterPlacement || {};
      if (placement.position) charRunner.root.position.set(...placement.position);
      if (placement.alignToFloor !== false && Number.isFinite(box.min.y)) {
        charRunner.root.position.y = (placement.position ? placement.position[1] : envFloorY) - box.min.y;
      }
      scene.add(charRunner.root);
      importedRunners.push(charRunner);
    }
  }

  const clock = new THREE.Clock();
  function animate() {
    requestAnimationFrame(animate);
    const dt = clock.getDelta();
    const elapsed = clock.elapsedTime;
    const t = elapsed % (sceneSpec.duration || 8);
    importedRunners.forEach((r) => r.update(dt, elapsed));
    for (const anim of sceneSpec.animations || []) {
      const kfs = anim.keyframes || [];
      if (kfs.length < 2) continue;
      let k0 = kfs[0], k1 = kfs[kfs.length - 1];
      for (let i = 0; i < kfs.length - 1; i++) {
        if (t >= kfs[i].time && t <= kfs[i + 1].time) { k0 = kfs[i]; k1 = kfs[i + 1]; break; }
      }
      const alpha = (t - k0.time) / Math.max(0.001, k1.time - k0.time);
      const obj = objectsMap.get(anim.targetId);
      const light = lightsMap.get(anim.targetId);
      if (anim.property === 'lightIntensity' && light && typeof k0.value === 'number') {
        light.intensity = k0.value + (k1.value - k0.value) * alpha;
      } else if (anim.property === 'position' && obj && Array.isArray(k0.value)) {
        obj.position.set(
          k0.value[0] + (k1.value[0] - k0.value[0]) * alpha,
          k0.value[1] + (k1.value[1] - k0.value[1]) * alpha,
          k0.value[2] + (k1.value[2] - k0.value[2]) * alpha
        );
      }
    }
    controls.update();
    renderer.render(scene, camera);
  }
  animate();

  return { scene, camera, renderer, controls, objectsMap, lightsMap };
}
`;
    return res.send(sourceCode);
  }

  const safeTitle = escapeHtml(scene.title);
  const safeDescription = escapeHtml(scene.description);
  const safeSceneJson = JSON.stringify(scene).replace(/<\/script/gi, '<\\/script');
  const safeImportedJson = JSON.stringify(importedModulesPayload).replace(/<\/script/gi, '<\\/script');

  // Standalone HTML viewer rendering the actual SceneSpec + imported HTML assets
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle} - Standalone Three.js Export</title>
  <style>
    body { margin: 0; overflow: hidden; background: #0b0f19; font-family: system-ui, sans-serif; color: #fff; }
    #canvas-container { width: 100vw; height: 100vh; position: absolute; }
    #overlay { position: absolute; top: 16px; left: 16px; z-index: 10; background: rgba(15, 23, 42, 0.85); padding: 12px 16px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); max-width: 380px; }
    h1 { font-size: 15px; margin: 0 0 4px 0; }
    p { font-size: 12px; margin: 0; color: #94a3b8; }
  </style>
  <script type="importmap">
    {
      "imports": {
        "three": "https://unpkg.com/three@0.160.0/build/three.module.js",
        "three/addons/": "https://unpkg.com/three@0.160.0/examples/jsm/"
      }
    }
  </script>
</head>
<body>
  <div id="overlay">
    <h1>${safeTitle}</h1>
    <p>${safeDescription}</p>
    <p style="margin-top:6px;font-size:11px;color:#38bdf8;">Exported from ChatGPT Three.js Preview MCP App (${scene.objects.length} objects, ${scene.duration}s)</p>
  </div>
  <div id="canvas-container"></div>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

    const sceneData = ${safeSceneJson};
    const importedModules = ${safeImportedJson};
    ${inlineAssetRunnerJs}

    const container = document.getElementById('canvas-container');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(sceneData.background?.color || '#0d111a');
    if (sceneData.background?.fog) {
      scene.fog = new THREE.Fog(sceneData.background.fog.color, sceneData.background.fog.near, sceneData.background.fog.far);
    }

    function _toVec(v, fallback) {
      if (Array.isArray(v)) {
        return [Number.isFinite(+v[0]) ? +v[0] : fallback[0], Number.isFinite(+v[1]) ? +v[1] : fallback[1], Number.isFinite(+v[2]) ? +v[2] : fallback[2]];
      }
      if (v && typeof v === 'object') {
        return [Number.isFinite(+v.x) ? +v.x : fallback[0], Number.isFinite(+v.y) ? +v.y : fallback[1], Number.isFinite(+v.z) ? +v.z : fallback[2]];
      }
      return fallback;
    }

    const camera = new THREE.PerspectiveCamera(sceneData.camera?.fov || 45, window.innerWidth / window.innerHeight, 0.1, 1000);
    const cp = _toVec(sceneData.camera?.position, [4, 3, 5]);
    camera.position.set(cp[0], cp[1], cp[2]);

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    const ct = _toVec(sceneData.camera?.target, [0, 1, 0]);
    controls.target.set(ct[0], ct[1], ct[2]);

    const objectsMap = new Map();
    const lightsMap = new Map();
    const importedRunners = [];

    for (const l of sceneData.lights || []) {
      let light;
      if (l.type === 'hemisphere') light = new THREE.HemisphereLight(l.color, l.groundColor || '#0f172a', l.intensity);
      else if (l.type === 'point') { light = new THREE.PointLight(l.color, l.intensity, 15); if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); } }
      else if (l.type === 'spot') { light = new THREE.SpotLight(l.color, l.intensity, 20, Math.PI / 6, 0.3); if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); } }
      else if (l.type === 'ambient') light = new THREE.AmbientLight(l.color, l.intensity);
      else { light = new THREE.DirectionalLight(l.color, l.intensity); if (l.position) { const lp = _toVec(l.position, [5, 10, 5]); light.position.set(lp[0], lp[1], lp[2]); } light.castShadow = !!l.castShadow; }
      scene.add(light);
      lightsMap.set(l.id, light);
    }

    for (const o of sceneData.objects || []) {
      const args = o.geometry?.args || [1, 1, 1];
      const shape = o.geometry?.shape;
      let geo;
      if (shape === 'sphere') geo = new THREE.SphereGeometry(args[0] || 0.5, 24, 24);
      else if (shape === 'cylinder') geo = new THREE.CylinderGeometry(args[0] || 0.5, args[1] || 0.5, args[2] || 1, 24);
      else if (shape === 'plane') geo = new THREE.PlaneGeometry(args[0] || 10, args[1] || 10);
      else if (shape === 'ring') geo = new THREE.RingGeometry(args[0] || 1, args[1] || 2, 32);
      else geo = new THREE.BoxGeometry(args[0] || 1, args[1] || 1, args[2] || 1);

      const mat = new THREE.MeshStandardMaterial({
        color: o.material?.color || '#94a3b8',
        roughness: o.material?.roughness ?? 0.5,
        metalness: o.material?.metalness ?? 0.1,
        emissive: o.material?.emissive || '#000000',
        emissiveIntensity: o.material?.emissiveIntensity ?? 0,
      });
      const mesh = new THREE.Mesh(geo, mat);
      const pos = _toVec(o.position, [0, 0, 0]);
      const rot = _toVec(o.rotation, [0, 0, 0]);
      const scl = _toVec(o.scale, [1, 1, 1]);
      mesh.position.set(pos[0], pos[1], pos[2]);
      mesh.rotation.set(rot[0], rot[1], rot[2]);
      mesh.scale.set(scl[0], scl[1], scl[2]);
      mesh.castShadow = !!o.castShadow;
      mesh.receiveShadow = !!o.receiveShadow;
      scene.add(mesh);
      objectsMap.set(o.id, mesh);
    }

    let envFloorY = 0;
    if (importedModules.environment) {
      const envRunner = runImportedAssetInScene(THREE, renderer, importedModules.environment);
      if (envRunner) {
        const envPlacement = sceneData.environmentPlacement || (sceneData.assetPlacement && sceneData.assetPlacement.environment) || {};
        if (typeof envPlacement.scale === 'number' && envPlacement.scale > 0) envRunner.root.scale.multiplyScalar(envPlacement.scale);
        if (Array.isArray(envPlacement.rotation) && envPlacement.rotation.length >= 3) {
          envRunner.root.rotation.set(Number(envPlacement.rotation[0]) || 0, Number(envPlacement.rotation[1]) || 0, Number(envPlacement.rotation[2]) || 0);
        } else if (typeof envPlacement.rotationY === 'number') {
          envRunner.root.rotation.y += envPlacement.rotationY;
        }
        if (Array.isArray(envPlacement.position) && envPlacement.position.length >= 3) {
          envRunner.root.position.set(Number(envPlacement.position[0]) || 0, Number(envPlacement.position[1]) || 0, Number(envPlacement.position[2]) || 0);
        }
        envRunner.root.updateMatrixWorld(true);
        scene.add(envRunner.root);
        if (envRunner.primaryScene?.background) scene.background = envRunner.primaryScene.background;
        if (envRunner.primaryScene?.fog) scene.fog = envRunner.primaryScene.fog;
        const box = new THREE.Box3().setFromObject(envRunner.root);
        if (Number.isFinite(box.min.y)) envFloorY = Math.max(0, box.min.y);
        importedRunners.push(envRunner);
      }
    }
    if (importedModules.character) {
      const charRunner = runImportedAssetInScene(THREE, renderer, importedModules.character);
      if (charRunner) {
        const placement = sceneData.characterPlacement || {};
        if (typeof placement.scale === 'number' && placement.scale > 0) charRunner.root.scale.multiplyScalar(placement.scale);
        if (Array.isArray(placement.rotation) && placement.rotation.length >= 3) {
          charRunner.root.rotation.set(Number(placement.rotation[0]) || 0, Number(placement.rotation[1]) || 0, Number(placement.rotation[2]) || 0);
        } else if (typeof placement.rotationY === 'number') {
          charRunner.root.rotation.y += placement.rotationY;
        }
        if (Array.isArray(placement.position) && placement.position.length >= 3) {
          charRunner.root.position.set(Number(placement.position[0]) || 0, Number(placement.position[1]) || 0, Number(placement.position[2]) || 0);
        }
        charRunner.root.updateMatrixWorld(true);
        const box = new THREE.Box3().setFromObject(charRunner.root);
        if (placement.alignToFloor !== false && Number.isFinite(box.min.y)) {
          const targetY = Array.isArray(placement.position) && placement.position.length >= 2 ? Number(placement.position[1]) || 0 : envFloorY;
          charRunner.root.position.y += targetY - box.min.y;
        }
        scene.add(charRunner.root);
        importedRunners.push(charRunner);
      }
    }

    const clock = new THREE.Clock();
    function animate() {
      requestAnimationFrame(animate);
      const dt = clock.getDelta();
      const elapsed = clock.elapsedTime;
      const t = elapsed % (sceneData.duration || 8);
      importedRunners.forEach((r) => r.update(dt, elapsed));
      for (const anim of sceneData.animations || []) {
        const kfs = anim.keyframes || [];
        if (kfs.length < 2) continue;
        let k0 = kfs[0], k1 = kfs[kfs.length - 1];
        for (let i = 0; i < kfs.length - 1; i++) {
          if (t >= kfs[i].time && t <= kfs[i + 1].time) { k0 = kfs[i]; k1 = kfs[i + 1]; break; }
        }
        const alpha = (t - k0.time) / Math.max(0.001, k1.time - k0.time);
        const obj = objectsMap.get(anim.targetId);
        const light = lightsMap.get(anim.targetId);
        if (anim.property === 'lightIntensity' && light && typeof k0.value === 'number') {
          light.intensity = k0.value + (k1.value - k0.value) * alpha;
        } else if (anim.property === 'position' && obj && Array.isArray(k0.value)) {
          obj.position.set(
            k0.value[0] + (k1.value[0] - k0.value[0]) * alpha,
            k0.value[1] + (k1.value[1] - k0.value[1]) * alpha,
            k0.value[2] + (k1.value[2] - k0.value[2]) * alpha
          );
        }
      }
      controls.update();
      renderer.render(scene, camera);
    }
    animate();

    window.addEventListener('resize', () => {
      camera.aspect = window.innerWidth / window.innerHeight;
      camera.updateProjectionMatrix();
      renderer.setSize(window.innerWidth, window.innerHeight);
    });
  </script>
</body>
</html>`;

  res.setHeader('Content-Type', 'text/html');
  res.setHeader('Content-Disposition', `attachment; filename="${scene.id}-preview.html"`);
  res.send(html);
});

// Configure Vite integration for Full-Stack development / production
async function startServer() {
  await Promise.all([
    assetStore.ensureInitialized(),
    sceneStore.ensureInitialized(),
  ]).catch((err) => console.warn('Store initialization warning:', err));

  app.get('/api/scenes/:id/live-state', (req: Request, res: Response) => {
    const state = liveInspectionStore.getState(req.params.id);
    res.json(state);
  });

  app.post('/api/scenes/:id/live-telemetry', (req: Request, res: Response) => {
    const { timestamp, frameNumber, dataUrl, isPlaying, currentTime, duration, fps, profile, status } = req.body;
    if (dataUrl) {
      liveInspectionStore.pushFrame(req.params.id, timestamp || 0, frameNumber || 0, dataUrl);
    }
    liveInspectionStore.updateState(req.params.id, {
      isPlaying,
      currentTime,
      duration,
      fps,
      profile,
      status: status || 'Monitoring',
    });
    res.json({ ok: true });
  });

  app.post('/api/scenes/:id/live-profile', (req: Request, res: Response) => {
    const { profile, enabled } = req.body;
    const state = liveInspectionStore.updateState(req.params.id, {
      profile,
      isMonitoring: enabled,
      status: enabled ? 'Monitoring' : 'Monitoring Paused',
    });
    res.json(state);
  });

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
    console.log(`🚀 ChatGPT Three.js Preview MCP Server listening on http://0.0.0.0:${PORT}`);
    console.log(`🔌 MCP Streamable HTTP & JSON-RPC Endpoint: http://0.0.0.0:${PORT}/mcp`);
    console.log(`⚡ MCP SSE Transport: http://0.0.0.0:${PORT}/mcp/sse`);
    console.log(`📋 MCP Discovery: http://0.0.0.0:${PORT}/.well-known/mcp.json`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
