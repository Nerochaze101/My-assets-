/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import express, { Request, Response } from 'express';
import path from 'path';
import { fileURLToPath } from 'url';
import dotenv from 'dotenv';
import { SSEServerTransport } from '@modelcontextprotocol/sdk/server/sse.js';
import { createMcpServer, MCP_TOOLS, executeTool } from './src/server/mcpServer';
import { sceneStore } from './src/server/sceneStore';

dotenv.config();

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

const app = express();
const PORT = process.env.PORT ? parseInt(process.env.PORT, 10) : 3000;
const isProd = process.env.NODE_ENV === 'production';

// Enable CORS and JSON parsing
app.use(express.json({ limit: '15mb' }));
app.use((req, res, next) => {
  res.header('Access-Control-Allow-Origin', '*');
  res.header('Access-Control-Allow-Methods', 'GET, POST, PUT, DELETE, OPTIONS');
  res.header('Access-Control-Allow-Headers', '*');
  res.header('Access-Control-Expose-Headers', '*');
  if (req.method === 'OPTIONS') {
    return res.sendStatus(200);
  }
  next();
});

// Helper to determine base URL
function getBaseUrl(req?: Request): string {
  if (process.env.APP_URL) {
    return process.env.APP_URL.replace(/\/$/, '');
  }
  if (req) {
    const protocol = req.headers['x-forwarded-proto'] || req.protocol || 'http';
    const host = req.headers['x-forwarded-host'] || req.headers.host || `localhost:${PORT}`;
    return `${protocol}://${host}`;
  }
  return `http://localhost:${PORT}`;
}

// Health Check
app.get('/health', (_req: Request, res: Response) => {
  res.json({
    status: 'ok',
    service: 'chatgpt-threejs-preview-mcp',
    mcpVersion: '2024-11-05',
    timestamp: new Date().toISOString(),
    scenesCount: sceneStore.getAllScenes().length,
    activeJobsCount: sceneStore.getAllRenderJobs().length,
    tools: MCP_TOOLS.map(t => t.name),
  });
});

// MCP Discovery Manifest (for ChatGPT / Custom Action configuration)
app.get(['/.well-known/mcp.json', '/mcp/manifest.json'], (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  res.json({
    schema_version: 'v1',
    name_for_model: 'threejs_cinematic_preview',
    name_for_human: 'Three.js 3D Preview MCP App',
    description_for_model: 'Create, animate, simulate, and interactively preview 3D Three.js scenes, characters, camera shots, and video recordings directly inside ChatGPT conversation.',
    description_for_human: 'Interactive 3D Three.js scene creation, animation mixer, timeline director, and video exporter for ChatGPT.',
    mcp_endpoint: `${baseUrl}/mcp`,
    sse_endpoint: `${baseUrl}/mcp/sse`,
    tools: MCP_TOOLS,
  });
});

// Active SSE Transports
const activeTransports: Map<string, SSEServerTransport> = new Map();

async function handleSseSession(req: Request, res: Response) {
  const baseUrl = getBaseUrl(req);
  const messagePath = `${baseUrl}/mcp/message`;
  const transport = new SSEServerTransport(messagePath, res);
  const mcpServer = createMcpServer(() => baseUrl);

  await mcpServer.connect(transport);
  activeTransports.set(transport.sessionId, transport);

  req.on('close', () => {
    activeTransports.delete(transport.sessionId);
  });
}

// Dual GET endpoint: Handles SSE stream if requested, or returns JSON discovery/status
app.get(['/mcp', '/mcp/sse'], async (req: Request, res: Response) => {
  const accept = req.headers.accept || '';
  if (accept.includes('text/event-stream') || req.path === '/mcp/sse') {
    return handleSseSession(req, res);
  }

  const baseUrl = getBaseUrl(req);
  return res.json({
    status: 'ok',
    name: 'chatgpt-threejs-preview-mcp',
    version: '1.0.0',
    mcp_protocol_version: '2024-11-05',
    endpoints: {
      jsonrpc_post: `${baseUrl}/mcp`,
      sse_stream: `${baseUrl}/mcp/sse`,
      sse_messages: `${baseUrl}/mcp/message`,
      manifest: `${baseUrl}/.well-known/mcp.json`,
      preview: `${baseUrl}/preview/:sceneId?mcp=true`,
    },
    tools: MCP_TOOLS.map(t => ({ name: t.name, description: t.description })),
  });
});

// JSON-RPC 2.0 direct POST endpoint & SSE session message router
app.post(['/mcp', '/mcp/message', '/mcp/messages'], async (req: Request, res: Response) => {
  const sessionId = (req.query.sessionId as string) || (req.headers['mcp-session-id'] as string);

  // If this POST is intended for an active SSE session
  if (sessionId && activeTransports.has(sessionId)) {
    await activeTransports.get(sessionId)!.handlePostMessage(req, res);
    return;
  }

  // If posted to /mcp/message without valid session
  if (req.path.includes('/mcp/message')) {
    if (activeTransports.size === 1) {
      const singleTransport = Array.from(activeTransports.values())[0];
      await singleTransport.handlePostMessage(req, res);
      return;
    }
    return res.status(400).send('Session not found or expired');
  }

  const body = req.body;
  const baseUrl = getBaseUrl(req);

  // Validate JSON-RPC format
  if (!body || body.jsonrpc !== '2.0' || !body.method) {
    return res.status(400).json({
      jsonrpc: '2.0',
      id: body?.id || null,
      error: { code: -32600, message: 'Invalid Request: Must be JSON-RPC 2.0 with method.' },
    });
  }

  const { method, params, id } = body;

  try {
    switch (method) {
      case 'initialize': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            protocolVersion: '2024-11-05',
            capabilities: {
              tools: {},
              resources: {},
            },
            serverInfo: {
              name: 'chatgpt-threejs-preview-mcp',
              version: '1.0.0',
            },
          },
        });
      }

      case 'tools/list': {
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            tools: MCP_TOOLS,
          },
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
        const scenes = sceneStore.getAllScenes();
        const resources = scenes.map(scene => ({
          uri: `threejs://scene/${scene.id}`,
          name: scene.title,
          description: scene.description,
          mimeType: 'text/html;profile=mcp-app',
        }));

        return res.json({
          jsonrpc: '2.0',
          id,
          result: { resources },
        });
      }

      case 'resources/read': {
        const { uri } = params || {};
        const match = (uri || '').match(/^threejs:\/\/scene\/(.+)$/);
        if (!match) {
          return res.status(404).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Resource not found: ${uri}` },
          });
        }
        const sceneId = match[1];
        const scene = sceneStore.getScene(sceneId);
        if (!scene) {
          return res.status(404).json({
            jsonrpc: '2.0',
            id,
            error: { code: -32002, message: `Scene not found: ${sceneId}` },
          });
        }

        const previewResource = sceneStore.getPreviewResource(sceneId, baseUrl);
        return res.json({
          jsonrpc: '2.0',
          id,
          result: {
            contents: [
              {
                uri,
                mimeType: 'text/html;profile=mcp-app',
                text: JSON.stringify(previewResource),
              },
            ],
          },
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
app.get('/api/scenes', (_req: Request, res: Response) => {
  res.json({ scenes: sceneStore.getAllScenes() });
});

app.get('/api/scenes/:id', (req: Request, res: Response) => {
  const scene = sceneStore.getScene(req.params.id);
  if (!scene) return res.status(404).json({ error: 'Scene not found' });
  res.json({ scene });
});

app.post('/api/scenes', (req: Request, res: Response) => {
  const scene = sceneStore.createScene(req.body);
  const baseUrl = getBaseUrl(req);
  const preview = sceneStore.getPreviewResource(scene.id, baseUrl);
  res.status(201).json({ scene, preview });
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

app.get('/api/scenes/:id/preview-resource', (req: Request, res: Response) => {
  const baseUrl = getBaseUrl(req);
  const resource = sceneStore.getPreviewResource(req.params.id, baseUrl);
  if (!resource) return res.status(404).json({ error: 'Scene not found' });
  res.json(resource);
});

app.post('/api/scenes/:id/render-video', (req: Request, res: Response) => {
  const job = sceneStore.createRenderJob(req.params.id, req.body || {});
  if (!job) return res.status(404).json({ error: 'Scene not found' });
  res.status(201).json({ job });
});

app.get('/api/renders/:jobId', (req: Request, res: Response) => {
  const job = sceneStore.getRenderJob(req.params.jobId);
  if (!job) return res.status(404).json({ error: 'Job not found' });
  res.json({ job });
});

app.get('/api/assets', (_req: Request, res: Response) => {
  res.json(sceneStore.getAssetCatalog());
});

// Scene Standalone Export endpoint
app.get('/api/scenes/:id/export', (req: Request, res: Response) => {
  const scene = sceneStore.getScene(req.params.id);
  if (!scene) return res.status(404).send('Scene not found');

  const format = req.query.format || 'html_standalone';

  if (format === 'scene_json') {
    res.setHeader('Content-Type', 'application/json');
    res.setHeader('Content-Disposition', `attachment; filename="${scene.id}.json"`);
    return res.json(scene);
  }

  // Standalone HTML viewer
  const html = `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${scene.title} - Standalone Three.js Export</title>
  <style>
    body { margin: 0; overflow: hidden; background: #0b0f19; font-family: system-ui, sans-serif; color: #fff; }
    #canvas-container { width: 100vw; height: 100vh; position: absolute; }
    #overlay { position: absolute; top: 16px; left: 16px; z-index: 10; background: rgba(15, 23, 42, 0.85); padding: 12px 16px; border-radius: 8px; border: 1px solid rgba(255,255,255,0.1); }
    h1 { font-size: 16px; margin: 0 0 4px 0; }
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
    <h1>${scene.title}</h1>
    <p>${scene.description}</p>
    <p style="margin-top:6px;font-size:11px;color:#38bdf8;">Exported from ChatGPT Three.js Preview MCP App</p>
  </div>
  <div id="canvas-container"></div>
  <script type="module">
    import * as THREE from 'three';
    import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

    const sceneData = ${JSON.stringify(scene)};
    const container = document.getElementById('canvas-container');
    const scene = new THREE.Scene();
    scene.background = new THREE.Color(sceneData.background.color || '#0d111a');

    const camera = new THREE.PerspectiveCamera(45, window.innerWidth / window.innerHeight, 0.1, 1000);
    camera.position.set(...(sceneData.camera.position || [4, 3, 5]));

    const renderer = new THREE.WebGLRenderer({ antialias: true });
    renderer.setSize(window.innerWidth, window.innerHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = true;
    container.appendChild(renderer.domElement);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;

    // Lights
    const ambient = new THREE.AmbientLight(0xffffff, 0.8);
    scene.add(ambient);
    const dir = new THREE.DirectionalLight(0xffffff, 1.5);
    dir.position.set(5, 10, 7);
    scene.add(dir);

    // Objects
    const floor = new THREE.Mesh(new THREE.PlaneGeometry(10, 10), new THREE.MeshStandardMaterial({ color: 0x1e293b, roughness: 0.8 }));
    floor.rotation.x = -Math.PI / 2;
    scene.add(floor);

    const box = new THREE.Mesh(new THREE.BoxGeometry(1.5, 1, 2), new THREE.MeshStandardMaterial({ color: 0x3b82f6 }));
    box.position.set(0, 0.5, 0);
    scene.add(box);

    function animate() {
      requestAnimationFrame(animate);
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
  res.setHeader('Content-Disposition', `inline; filename="${scene.id}-preview.html"`);
  res.send(html);
});

// Configure Vite integration for Full-Stack development / production
async function startServer() {
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    // Serve static frontend
    const distPath = path.resolve(__dirname, 'dist');
    app.use(express.static(distPath));
    app.get('*', (_req: Request, res: Response) => {
      res.sendFile(path.join(distPath, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`🚀 ChatGPT Three.js Preview MCP Server listening on http://0.0.0.0:${PORT}`);
    console.log(`🔌 MCP JSON-RPC Endpoint: http://0.0.0.0:${PORT}/mcp`);
    console.log(`⚡ MCP SSE Transport: http://0.0.0.0:${PORT}/mcp/sse`);
    console.log(`📋 MCP Discovery: http://0.0.0.0:${PORT}/.well-known/mcp.json`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
