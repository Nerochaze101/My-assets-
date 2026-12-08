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
import { sceneStore } from './sceneStore.ts';
import { startServerVideoRender } from './videoRenderer.ts';
import { validateAndSanitizeSceneSpec } from '../sandbox/sandboxSecurity.ts';

export const UI_TEMPLATE_URI = 'ui://threejs/preview.html';

export const MCP_TOOLS = [
  {
    name: 'create_scene',
    description:
      'Creates a new 3D Three.js animation or cinematic scene with PBR lighting, procedural meshes, keyframed animations, and camera shots. Persists the scene with a unique sceneId and returns an interactive MCP App preview.',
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
          description: 'Title of the 3D scene (e.g. "Cinematic Bedroom Awakening")',
        },
        description: {
          type: 'string',
          description:
            'High-level description of the scene and action (e.g. "A sleeping character wakes up when his phone rings on the nightstand")',
        },
        duration: {
          type: 'number',
          description: 'Scene animation duration in seconds (default 8.0)',
          default: 8,
        },
        fps: {
          type: 'number',
          description: 'Target frame rate (default 30)',
          default: 30,
        },
        environment: {
          type: 'string',
          enum: ['dawn', 'cyberpunk', 'studio', 'night', 'space', 'sunset'],
          description: 'Lighting and reflection environment preset',
          default: 'dawn',
        },
        camera: {
          type: 'object',
          description: 'Camera settings and cinematic shots',
          properties: {
            fov: { type: 'number', default: 45 },
            position: { type: 'array', items: { type: 'number' } },
            target: { type: 'array', items: { type: 'number' } },
            shots: {
              type: 'array',
              items: {
                type: 'object',
                properties: {
                  time: { type: 'number' },
                  name: { type: 'string' },
                  position: { type: 'array', items: { type: 'number' } },
                  target: { type: 'array', items: { type: 'number' } },
                  fov: { type: 'number' },
                  duration: { type: 'number' },
                },
              },
            },
          },
        },
        objects: {
          type: 'array',
          description: '3D objects and meshes to instantiate',
          items: {
            type: 'object',
            properties: {
              id: { type: 'string' },
              name: { type: 'string' },
              type: { type: 'string', enum: ['mesh', 'character', 'model', 'group', 'particles'] },
              geometry: {
                type: 'object',
                properties: {
                  shape: { type: 'string' },
                  args: { type: 'array', items: { type: 'number' } },
                },
              },
              material: {
                type: 'object',
                properties: {
                  color: { type: 'string' },
                  roughness: { type: 'number' },
                  metalness: { type: 'number' },
                  emissive: { type: 'string' },
                  emissiveIntensity: { type: 'number' },
                },
              },
              position: { type: 'array', items: { type: 'number' } },
              rotation: { type: 'array', items: { type: 'number' } },
              scale: { type: 'array', items: { type: 'number' } },
            },
          },
        },
        animations: {
          type: 'array',
          description: 'Keyframed animation tracks for positions, rotations, emissives, or character poses',
          items: {
            type: 'object',
            properties: {
              targetId: { type: 'string' },
              property: {
                type: 'string',
                enum: [
                  'position',
                  'rotation',
                  'scale',
                  'opacity',
                  'lightIntensity',
                  'emissiveIntensity',
                  'vibrate',
                  'action',
                ],
              },
              keyframes: {
                type: 'array',
                items: {
                  type: 'object',
                  properties: {
                    time: { type: 'number' },
                    value: {},
                    easing: { type: 'string' },
                  },
                },
              },
            },
          },
        },
        audio: {
          type: 'object',
          description: 'Procedural audio effects synchronized to keyframe triggers',
          properties: {
            type: { type: 'string', enum: ['ringtone', 'alarm', 'ambient', 'pulse', 'sub_bass'] },
            triggerTime: { type: 'number' },
            duration: { type: 'number' },
            description: { type: 'string' },
          },
        },
        customJsCode: {
          type: 'string',
          description: 'Optional custom sandboxed Three.js procedural script for special effects',
        },
      },
      required: ['title', 'description'],
    },
  },
  {
    name: 'preview_scene',
    description:
      'Loads a saved 3D Three.js scene by sceneId and returns the interactive MCP App preview resource for embedded rendering inside ChatGPT.',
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
        sceneId: {
          type: 'string',
          description: 'The unique ID of the scene to preview (e.g. "bedroom-wakeup")',
        },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'control_scene',
    description:
      'Sends real-time playback and camera controls (play, pause, restart, seek, switch_camera, set_speed) to an active Three.js scene session.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneId: {
          type: 'string',
          description: 'ID of the scene to control',
        },
        action: {
          type: 'string',
          enum: ['play', 'pause', 'restart', 'seek', 'switch_camera', 'set_speed'],
          description: 'Control command to execute',
        },
        time: {
          type: 'number',
          description: 'Seek timestamp in seconds (when action is "seek")',
        },
        cameraName: {
          type: 'string',
          description: 'Name of the camera shot to activate (when action is "switch_camera")',
        },
        speed: {
          type: 'number',
          description: 'Playback speed multiplier (0.5, 1.0, 2.0)',
        },
      },
      required: ['sceneId', 'action'],
    },
  },
  {
    name: 'render_video',
    description:
      'Submits an asynchronous video rendering job for a saved scene in WebM or MP4 format, respecting aspect ratio (16:9, 9:16, 1:1), FPS, camera shots, and audio. Returns a jobId to poll via get_render_status.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneId: {
          type: 'string',
          description: 'ID of the scene to render',
        },
        format: {
          type: 'string',
          enum: ['webm', 'mp4'],
          default: 'webm',
          description: 'Video encoding format',
        },
        aspectRatio: {
          type: 'string',
          enum: ['16:9', '9:16', '1:1'],
          default: '16:9',
          description: 'Video frame ratio (16:9 landscape, 9:16 vertical, 1:1 square)',
        },
        fps: {
          type: 'number',
          default: 30,
          description: 'Target frame rate (15-60)',
        },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_render_status',
    description: 'Polls rendering progress, encoder details, and downloadable video URL for a render job.',
    inputSchema: {
      type: 'object',
      properties: {
        jobId: {
          type: 'string',
          description: 'The ID of the video rendering job',
        },
      },
      required: ['jobId'],
    },
  },
  {
    name: 'export_scene',
    description:
      'Exports a saved 3D scene into a standalone HTML viewer, Three.js JS module source, or scene descriptor JSON.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneId: {
          type: 'string',
          description: 'ID of the scene to export',
        },
        exportFormat: {
          type: 'string',
          enum: ['html_standalone', 'threejs_source', 'scene_json'],
          default: 'html_standalone',
          description: 'Output format type',
        },
      },
      required: ['sceneId'],
    },
  },
  {
    name: 'list_scene_assets',
    description:
      'Lists available procedural 3D models (bedroom furniture, characters, phones, sci-fi vehicles), PBR materials, lighting environments, and audio presets ready for scene construction.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
];

function validateResult(result: CallToolResult): CallToolResult {
  return CallToolResultSchema.parse(result);
}

/**
 * Lists all registered MCP resources (both the universal UI template and individual scene URIs)
 */
export function listMcpResources(baseUrl: string) {
  const scenes = sceneStore.getAllScenes();
  return [
    {
      uri: UI_TEMPLATE_URI,
      name: 'NCH Three.js Interactive 3D Viewport',
      description: 'Interactive WebGL Three.js MCP App UI widget for rendering and controlling 3D scenes inside ChatGPT.',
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
    ...scenes.map((scene) => ({
      uri: `threejs://scene/${scene.id}`,
      name: scene.title,
      description: scene.description,
      mimeType: 'text/html;profile=mcp-app',
    })),
  ];
}

/**
 * Reads an MCP resource by URI (supports ui://threejs/preview.html and threejs://scene/{id})
 */
export function readMcpResource(uri: string, baseUrl: string) {
  if (uri === UI_TEMPLATE_URI) {
    return {
      contents: [
        {
          uri: UI_TEMPLATE_URI,
          mimeType: 'text/html;profile=mcp-app',
          text: sceneStore.getUiTemplateHtml(baseUrl),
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

  const match = uri.match(/^threejs:\/\/scene\/(.+)$/);
  if (!match) {
    return null;
  }

  const sceneId = match[1];
  const previewResource = sceneStore.getPreviewResource(sceneId, baseUrl);
  if (!previewResource) {
    return null;
  }

  return {
    contents: [
      {
        uri,
        mimeType: 'text/html;profile=mcp-app',
        text: previewResource.text,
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

/**
 * Executes an MCP tool and returns a strictly validated CallToolResult
 */
export async function executeTool(
  name: string,
  args: Record<string, any>,
  baseUrl: string
): Promise<CallToolResult> {
  switch (name) {
    case 'create_scene': {
      let specInput = { ...args };

      // Match semantic prompts to rich prebuilt scenes if no explicit objects array provided
      if (!Array.isArray(specInput.objects) || specInput.objects.length === 0) {
        const desc = `${specInput.title || ''} ${specInput.description || ''}`.toLowerCase();
        if (desc.includes('bedroom') || desc.includes('sleep') || desc.includes('phone') || desc.includes('wake')) {
          const defaultBedroom = sceneStore.getScene('bedroom-wakeup');
          if (defaultBedroom) {
            specInput = {
              ...defaultBedroom,
              ...specInput,
              id: undefined, // force unique new ID
            };
          }
        } else if (desc.includes('cyber') || desc.includes('drone') || desc.includes('neon') || desc.includes('rain')) {
          const defaultCyber = sceneStore.getScene('cyberpunk-alley');
          if (defaultCyber) {
            specInput = { ...defaultCyber, ...specInput, id: undefined };
          }
        } else if (desc.includes('solar') || desc.includes('planet') || desc.includes('space') || desc.includes('orbit')) {
          const defaultSpace = sceneStore.getScene('solar-planetary');
          if (defaultSpace) {
            specInput = { ...defaultSpace, ...specInput, id: undefined };
          }
        }
      }

      const validation = validateAndSanitizeSceneSpec(specInput);
      if (!validation.isValid || !validation.sanitizedSpec) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Scene specification rejected by security validator: ${validation.errors.join('; ')}`,
            },
          ],
        });
      }

      // Ensure unique scene ID generation even if user didn't supply objects
      const { id: _ignoredId, ...specWithoutId } = validation.sanitizedSpec;
      const scene = sceneStore.createScene(
        args.id ? validation.sanitizedSpec : specWithoutId
      );
      const previewResource = sceneStore.getPreviewResource(scene.id, baseUrl)!;
      const previewUrl = previewResource.metadata.interactiveUrl;

      const structuredSummary = {
        sceneId: scene.id,
        title: scene.title,
        status: 'ready',
        duration: scene.duration,
        fps: scene.fps,
        environment: scene.environment,
        objectsCount: scene.objects.length,
        animationsCount: scene.animations.length,
        previewUrl,
        mcpResourceUri: previewResource.uri,
        uiResourceUri: UI_TEMPLATE_URI,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `3D Three.js scene created and persisted.\n\nScene ID: ${scene.id}\nTitle: ${scene.title}\nDuration: ${scene.duration}s\nEnvironment: ${scene.environment}\nInteractive Preview: ${previewUrl}\n\n${JSON.stringify(structuredSummary, null, 2)}`,
          },
          {
            type: 'resource',
            resource: {
              uri: previewResource.uri,
              mimeType: 'text/html;profile=mcp-app',
              text: previewResource.text,
            },
          },
        ],
        structuredContent: structuredSummary,
        _meta: {
          ui: {
            resourceUri: UI_TEMPLATE_URI,
          },
          'openai/outputTemplate': UI_TEMPLATE_URI,
        },
      });
    }

    case 'preview_scene': {
      const sceneId = String(args.sceneId || '');
      const scene = sceneStore.getScene(sceneId);
      if (!scene) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Scene not found: "${sceneId}". Available scenes: ${sceneStore.getAllScenes().map((s) => s.id).join(', ')}`,
            },
          ],
        });
      }

      const previewResource = sceneStore.getPreviewResource(scene.id, baseUrl)!;
      const previewUrl = previewResource.metadata.interactiveUrl;
      const controlState = sceneStore.getControlState(scene.id);

      const structuredSummary = {
        sceneId: scene.id,
        title: scene.title,
        status: 'ready',
        duration: scene.duration,
        previewUrl,
        mcpResourceUri: previewResource.uri,
        uiResourceUri: UI_TEMPLATE_URI,
        controlState,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Interactive Three.js Preview ready for "${scene.title}" (${scene.duration}s).\n\nScene ID: ${scene.id}\nInteractive URL: ${previewUrl}`,
          },
          {
            type: 'resource',
            resource: {
              uri: previewResource.uri,
              mimeType: 'text/html;profile=mcp-app',
              text: previewResource.text,
            },
          },
        ],
        structuredContent: structuredSummary,
        _meta: {
          ui: {
            resourceUri: UI_TEMPLATE_URI,
          },
          'openai/outputTemplate': UI_TEMPLATE_URI,
        },
      });
    }

    case 'control_scene': {
      const sceneId = String(args.sceneId || '');
      const action = args.action;
      const result = sceneStore.applyControlCommand(sceneId, {
        action,
        time: args.time,
        cameraName: args.cameraName,
        speed: args.speed,
      });

      if (!result.ok || !result.state) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Control command failed: ${result.error}`,
            },
          ],
        });
      }

      const summary = {
        sceneId,
        action,
        acknowledged: true,
        state: result.state,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Control command "${action}" applied to scene "${sceneId}" (revision ${result.state.revision}).\n\n${JSON.stringify(summary, null, 2)}`,
          },
        ],
        structuredContent: summary,
      });
    }

    case 'render_video': {
      const sceneId = String(args.sceneId || '');
      const format = args.format === 'mp4' ? 'mp4' : 'webm';
      const aspectRatio =
        args.aspectRatio === '9:16' || args.aspectRatio === '1:1' ? args.aspectRatio : '16:9';
      const fps = Number(args.fps) || 30;

      const scene = sceneStore.getScene(sceneId);
      if (!scene) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Scene not found: "${sceneId}". Available scenes: ${sceneStore.getAllScenes().map((s) => s.id).join(', ')}`,
            },
          ],
        });
      }

      const job = sceneStore.createRenderJob(sceneId, { format, aspectRatio, fps });
      if (!job) {
        return validateResult({
          isError: true,
          content: [{ type: 'text', text: 'Failed to create video render job.' }],
        });
      }

      job.videoUrl = `${baseUrl}/preview/${sceneId}?autoRecord=true&jobId=${job.id}&aspectRatio=${aspectRatio}&format=${format}`;
      job.downloadUrl = `${baseUrl}/api/scenes/${sceneId}/video-download?jobId=${job.id}`;
      sceneStore.updateRenderJob(job.id, {
        videoUrl: job.videoUrl,
        downloadUrl: job.downloadUrl,
      });

      const updatedJob = await startServerVideoRender(job, scene);

      const summary = {
        jobId: updatedJob.id,
        sceneId: updatedJob.sceneId,
        status: updatedJob.status,
        progress: updatedJob.progress,
        requestedFormat: updatedJob.format,
        actualFormat: updatedJob.actualFormat || updatedJob.format,
        encoder: updatedJob.encoder || 'none',
        fallbackReason: updatedJob.fallbackReason || null,
        aspectRatio: updatedJob.aspectRatio,
        resolution: updatedJob.resolution,
        fps: updatedJob.fps,
        duration: updatedJob.duration,
        downloadUrl: updatedJob.downloadUrl,
        videoUrl: updatedJob.videoUrl,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Video render job ${updatedJob.id} created for "${scene.title}".\nStatus: ${updatedJob.status} (${updatedJob.progress}%)\nRequested Format: ${updatedJob.format.toUpperCase()} (${updatedJob.resolution.width}x${updatedJob.resolution.height} @ ${updatedJob.fps}fps)\n${updatedJob.fallbackReason ? `Note: ${updatedJob.fallbackReason}\n` : ''}Poll progress with get_render_status(jobId="${updatedJob.id}").`,
          },
        ],
        structuredContent: summary,
      });
    }

    case 'get_render_status': {
      const jobId = String(args.jobId || '');
      const job = sceneStore.getRenderJob(jobId);
      if (!job) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Render job not found: "${jobId}"`,
            },
          ],
        });
      }

      const summary = {
        jobId: job.id,
        sceneId: job.sceneId,
        status: job.status,
        progress: job.progress,
        requestedFormat: job.format,
        actualFormat: job.actualFormat || job.format,
        encoder: job.encoder || 'none',
        fallbackReason: job.fallbackReason || null,
        fileSizeBytes: job.fileSizeBytes || 0,
        downloadUrl: job.status === 'completed' ? job.downloadUrl : null,
        videoUrl: job.videoUrl,
        error: job.error || null,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Render job ${job.id}: ${job.status.toUpperCase()} (${job.progress}%).\nFormat: ${(job.actualFormat || job.format).toUpperCase()} (${job.resolution.width}x${job.resolution.height} @ ${job.fps}fps)\n${job.status === 'completed' ? `Download URL: ${job.downloadUrl} (${job.fileSizeBytes || 0} bytes)` : job.fallbackReason || job.error || 'Encoding in progress...'}`,
          },
        ],
        structuredContent: summary,
      });
    }

    case 'export_scene': {
      const sceneId = String(args.sceneId || '');
      const exportFormat =
        args.exportFormat === 'threejs_source' || args.exportFormat === 'scene_json'
          ? args.exportFormat
          : 'html_standalone';

      const scene = sceneStore.getScene(sceneId);
      if (!scene) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Scene not found: "${sceneId}". Available scenes: ${sceneStore.getAllScenes().map((s) => s.id).join(', ')}`,
            },
          ],
        });
      }

      const exportUrl = `${baseUrl}/api/scenes/${sceneId}/export?format=${exportFormat}`;
      const summary = {
        sceneId,
        exportFormat,
        exportUrl,
      };

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Scene export ready for "${scene.title}" (${exportFormat}).\nDownload URL: ${exportUrl}`,
          },
        ],
        structuredContent: summary,
      });
    }

    case 'list_scene_assets': {
      const catalog = sceneStore.getAssetCatalog();
      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Available Three.js Procedural 3D Assets & Presets:\n\nProcedural Geometries:\n${catalog.proceduralGeometries.map((g) => `- ${g.id}: ${g.name}`).join('\n')}\n\nLighting Environments:\n${catalog.lightingPresets.map((l) => `- ${l.id}: ${l.name}`).join('\n')}\n\nAudio Presets:\n${catalog.audioPresets.map((a) => `- ${a.id}: ${a.name}`).join('\n')}`,
          },
        ],
        structuredContent: catalog,
      });
    }

    default:
      return validateResult({
        isError: true,
        content: [
          {
            type: 'text',
            text: `Unknown MCP tool: "${name}"`,
          },
        ],
      });
  }
}

/**
 * Creates and configures the official Model Context Protocol Server instance
 */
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
            text: `Error executing MCP tool "${name}": ${err.message || String(err)}`,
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
      throw new Error(`Resource not found for uri: ${uri}`);
    }
    return res;
  });

  return server;
}
