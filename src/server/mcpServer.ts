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
import { assetStore } from './assetStore.ts';
import { startServerVideoRender } from './videoRenderer.ts';
import { validateAndSanitizeSceneSpec } from '../sandbox/sandboxSecurity.ts';

export const UI_TEMPLATE_URI = 'ui://threejs/preview.html';

export const MCP_SERVER_INSTRUCTIONS = `NCH Three.js 3D Scene & Video Studio MCP Server.

AUTOMATIC WORKFLOW WHEN THE USER UPLOADS HTML/JS FILES IN CHAT:
If the user attaches or uploads standalone Three.js .html or .js files (for example a character like "John(1).html" and/or an environment like "house environment and tree .html") without giving technical tool details, ALWAYS perform these steps automatically:
1. READ THE ACTUAL FILE CONTENTS in your workspace/Python tool — NEVER pass local paths like "/mnt/data/..." to any MCP tool (this remote server cannot read your sandbox disk).
   - Preferred encoding (avoids quote/newline issues and corruption): read bytes and encode UTF-8 base64 in Python, e.g. \`base64.b64encode(open(path, "rb").read()).decode("ascii")\`, and pass that string in \`htmlBase64\`.
   - Alternatively, pass the complete raw file text in \`html\` (or extracted Three.js code in \`jsCode\`).
2. AUTO-CLASSIFY EACH FILE'S ROLE from filename/contents:
   - "character" for humanoids/avatars/rigs (e.g., John -> id "john-character").
   - "environment" for rooms, houses, landscapes, trees, interiors (e.g., House -> id "house-environment").
   - "prop" for standalone objects.
3. IMPORT ASSETS: Call \`import_html_asset\` once per uploaded file with \`{ role, id, sourceFilename, htmlBase64 }\` (or \`html\` / \`jsCode\`).
   - Shortcut for 2 small files: you may pass \`characterHtml\` and \`environmentHtml\` directly into \`create_scene\`.
4. COMPOSE SCENE: Call \`create_scene\` referencing the imported \`characterAsset\` and \`environmentAsset\` IDs (plus \`characterPlacement: { roomName: "bedroom", alignToFloor: true }\` if placing a character inside an interior, and \`animationClip\` if the character exported animation tracks).
5. RENDER VIDEO: Call \`render_video\` with the returned \`sceneId\` (default \`format: "mp4"\`, \`aspectRatio: "16:9"\`), then poll \`get_render_status\` until \`status === "completed"\`.
6. RESPOND TO USER: Share the interactive 3D preview and the clickable MP4/WebM \`downloadUrl\` from \`get_render_status\`.
7. LARGE FILE FALLBACK: Only if a file exceeds tool argument size limits, inspect \`uploadPageUrl\` from \`list_scene_assets\` (\`/?tab=import\`) and share it with the user.`;

export const MCP_TOOLS = [
  {
    name: 'create_scene',
    description:
      'Creates a 3D Three.js scene and interactive preview. If the user uploaded Three.js HTML files in chat, either call import_html_asset first and pass characterAsset/environmentAsset IDs here, OR pass the full file text directly in characterHtml / environmentHtml (never pass /mnt/data/... paths). Always returns sceneId and an interactive MCP App preview.',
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
        characterAsset: {
          type: 'string',
          description: 'Registered asset ID of an imported Three.js HTML character (e.g. "john-character")',
        },
        environmentAsset: {
          type: 'string',
          description: 'Registered asset ID of an imported Three.js HTML environment (e.g. "house-environment")',
        },
        characterHtml: {
          type: 'string',
          description: 'Optional full HTML or Three.js source text of an uploaded character file to auto-import and compose directly',
        },
        environmentHtml: {
          type: 'string',
          description: 'Optional full HTML or Three.js source text of an uploaded environment file to auto-import and compose directly',
        },
        characterPlacement: {
          type: 'object',
          description: 'Placement and floor-alignment overrides for characterAsset inside environmentAsset',
          properties: {
            position: { type: 'array', items: { type: 'number' } },
            rotationY: { type: 'number' },
            scale: { type: 'number' },
            roomName: { type: 'string' },
            alignToFloor: { type: 'boolean', default: true },
          },
        },
        animationClip: {
          type: 'string',
          description: 'Optional AnimationClip name exported by characterAsset to play by default',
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
      'Lists imported HTML Three.js character/environment assets as well as procedural 3D models, PBR materials, lighting environments, and audio presets.',
    inputSchema: {
      type: 'object',
      properties: {},
    },
  },
  {
    name: 'import_html_asset',
    description:
      'Imports a user-uploaded standalone Three.js .html or .js file (e.g. character or house environment) into the server asset library and returns a stable assetId. IMPORTANT: When a user uploads files in ChatGPT chat, read the file bytes/text first — pass base64 via "htmlBase64" (recommended, e.g. base64.b64encode(...)), full source via "html", or JS via "jsCode". NEVER pass a "/mnt/data/..." path. After importing, immediately call create_scene -> render_video -> get_render_status.',
    inputSchema: {
      type: 'object',
      properties: {
        html: {
          type: 'string',
          description: 'Full standalone HTML source text containing Three.js character or environment code',
        },
        jsCode: {
          type: 'string',
          description: 'Extracted raw Three.js JavaScript module code (alternative to full HTML)',
        },
        htmlBase64: {
          type: 'string',
          description: 'Base64-encoded UTF-8 HTML/JS file content (alternative to raw text)',
        },
        id: {
          type: 'string',
          description: 'Stable asset ID (e.g. "john-character" or "house-environment")',
        },
        name: {
          type: 'string',
          description: 'Human-readable asset name',
        },
        role: {
          type: 'string',
          enum: ['character', 'environment', 'prop'],
          description: 'Asset role for scene composition',
        },
        sourceFilename: {
          type: 'string',
          description: 'Original HTML filename (e.g. "John(1).html")',
        },
      },
      required: ['role'],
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

      // Allow seamless one-step inline HTML/JS asset import directly on create_scene when ChatGPT passes uploaded files
      if (typeof specInput.characterHtml === 'string' && specInput.characterHtml.trim() && !specInput.characterAsset) {
        try {
          const importedChar = assetStore.importHtmlAsset({
            html: specInput.characterHtml,
            id: 'john-character',
            role: 'character',
            sourceFilename: 'uploaded-character.html',
          });
          specInput.characterAsset = importedChar.id;
        } catch (err: any) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Inline characterHtml import failed: ${err?.message || String(err)}`,
              },
            ],
          });
        }
      }
      if (typeof specInput.environmentHtml === 'string' && specInput.environmentHtml.trim() && !specInput.environmentAsset) {
        try {
          const importedEnv = assetStore.importHtmlAsset({
            html: specInput.environmentHtml,
            id: 'house-environment',
            role: 'environment',
            sourceFilename: 'uploaded-environment.html',
          });
          specInput.environmentAsset = importedEnv.id;
        } catch (err: any) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Inline environmentHtml import failed: ${err?.message || String(err)}`,
              },
            ],
          });
        }
      }
      delete specInput.characterHtml;
      delete specInput.environmentHtml;

      const hasAssetRefs = Boolean(specInput.characterAsset || specInput.environmentAsset);

      // Verify explicit characterAsset / environmentAsset strictly before proceeding (zero silent fallbacks)
      let resolvedCharacter = undefined;
      let resolvedEnvironment = undefined;

      if (specInput.characterAsset) {
        const charId = String(specInput.characterAsset).trim();
        resolvedCharacter = assetStore.getAsset(charId);
        if (!resolvedCharacter) {
          const available = assetStore
            .getAllAssets(false)
            .filter((a) => a.role === 'character')
            .map((a) => a.id);
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Character asset "${charId}" is not registered. Import it first via POST /api/assets/import or import_html_asset. Available character assets: ${available.length ? available.join(', ') : 'none'}.`,
              },
            ],
          });
        }
      }

      if (specInput.environmentAsset) {
        const envId = String(specInput.environmentAsset).trim();
        resolvedEnvironment = assetStore.getAsset(envId);
        if (!resolvedEnvironment) {
          const available = assetStore
            .getAllAssets(false)
            .filter((a) => a.role === 'environment')
            .map((a) => a.id);
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Environment asset "${envId}" is not registered. Import it first via POST /api/assets/import or import_html_asset. Available environment assets: ${available.length ? available.join(', ') : 'none'}.`,
              },
            ],
          });
        }
      }

      // Generate smart camera framing from imported environment/character bounds if no explicit camera provided
      if (hasAssetRefs && !specInput.camera) {
        const spawn = resolvedEnvironment?.placementHints?.suggestedSpawnPosition || [0, 0, 0];
        const envSize = resolvedEnvironment?.placementHints?.boundsSize || [8, 4, 8];
        const dist = Math.max(4.5, Math.min(14, Math.max(envSize[0], envSize[2]) * 0.45));
        specInput.camera = {
          fov: 45,
          position: [spawn[0] + dist * 0.85, spawn[1] + 2.6, spawn[2] + dist],
          target: [spawn[0], spawn[1] + 1.0, spawn[2]],
          shots: [
            {
              time: 0,
              name: 'Establishing Shot',
              position: [spawn[0] + dist * 1.1, spawn[1] + 3.2, spawn[2] + dist * 1.1],
              target: [spawn[0], spawn[1] + 1.0, spawn[2]],
            },
            {
              time: Math.max(1.5, (Number(specInput.duration) || 8) * 0.4),
              name: 'Character Medium Shot',
              position: [spawn[0] + 2.2, spawn[1] + 1.55, spawn[2] + 2.8],
              target: [spawn[0], spawn[1] + 1.1, spawn[2]],
            },
          ],
        };
      }

      // Match semantic prompts to rich prebuilt scenes ONLY if neither objects nor imported assets were provided
      if (!hasAssetRefs && (!Array.isArray(specInput.objects) || specInput.objects.length === 0)) {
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

      // Ensure unique scene ID generation unless explicitly provided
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
        characterAsset: scene.characterAsset || null,
        environmentAsset: scene.environmentAsset || null,
        availableAnimations: resolvedCharacter?.animations || [],
        importedAssetStats: {
          character: resolvedCharacter?.stats || null,
          environment: resolvedEnvironment?.stats || null,
        },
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
            text: `3D Three.js scene created and persisted.\n\nScene ID: ${scene.id}\nTitle: ${scene.title}\nDuration: ${scene.duration}s\nEnvironment: ${scene.environment}\n${scene.characterAsset ? `Character Asset: ${scene.characterAsset} (${resolvedCharacter?.stats.meshCount} meshes)\n` : ''}${scene.environmentAsset ? `Environment Asset: ${scene.environmentAsset} (${resolvedEnvironment?.stats.meshCount} meshes)\n` : ''}Interactive Preview: ${previewUrl}\n\n${JSON.stringify(structuredSummary, null, 2)}`,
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

      const resolved = sceneStore.resolveSceneAssets(scene);
      if (resolved.missing.length > 0) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Cannot preview scene "${scene.id}": ${resolved.missing.join('; ')}. Re-import the missing HTML asset(s) first.`,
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
        characterAsset: scene.characterAsset || null,
        environmentAsset: scene.environmentAsset || null,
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

      const resolved = sceneStore.resolveSceneAssets(scene);
      if (resolved.missing.length > 0) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Cannot render scene "${sceneId}": ${resolved.missing.join('; ')}.`,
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
        characterAsset: scene.characterAsset || null,
        environmentAsset: scene.environmentAsset || null,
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
      const importedAssets = assetStore.getAllAssets(false);
      const uploadPageUrl = `${baseUrl}/?tab=import`;
      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: `Available Three.js Assets & Presets:\n\nUpload HTML Assets in Browser: ${uploadPageUrl}\n(Or pass uploaded HTML text/base64 directly from ChatGPT via import_html_asset)\n\nImported HTML Assets (${importedAssets.length}):\n${importedAssets.length ? importedAssets.map((a) => `- ${a.id} (${a.role}): ${a.name} [${a.stats.meshCount} meshes, ${a.animations.length} animations]`).join('\n') : '- None imported yet'}\n\nProcedural Geometries:\n${catalog.proceduralGeometries.map((g) => `- ${g.id}: ${g.name}`).join('\n')}\n\nLighting Environments:\n${catalog.lightingPresets.map((l) => `- ${l.id}: ${l.name}`).join('\n')}\n\nAudio Presets:\n${catalog.audioPresets.map((a) => `- ${a.id}: ${a.name}`).join('\n')}`,
          },
        ],
        structuredContent: {
          ...catalog,
          uploadPageUrl,
          importedAssets,
        },
      });
    }

    case 'import_html_asset': {
      try {
        const role =
          args.role === 'character' || args.role === 'environment' || args.role === 'prop'
            ? args.role
            : null;
        if (!role) {
          return validateResult({
            isError: true,
            content: [{ type: 'text', text: 'Invalid role: must be "character", "environment", or "prop".' }],
          });
        }
        const saved = assetStore.importHtmlAsset({
          html: typeof args.html === 'string' ? args.html : undefined,
          jsCode: typeof args.jsCode === 'string' ? args.jsCode : undefined,
          htmlBase64: typeof args.htmlBase64 === 'string' ? args.htmlBase64 : undefined,
          id: args.id ? String(args.id) : undefined,
          name: args.name ? String(args.name) : undefined,
          role,
          sourceFilename: args.sourceFilename ? String(args.sourceFilename) : undefined,
        });
        const summary = {
          assetId: saved.id,
          name: saved.name,
          role: saved.role,
          extractionMode: saved.extractionMode,
          factoryName: saved.factoryName,
          stats: saved.stats,
          animations: saved.animations,
          placementHints: saved.placementHints,
          uploadPageUrl: `${baseUrl}/?tab=import`,
        };
        return validateResult({
          isError: false,
          content: [
            {
              type: 'text',
              text: `Imported ${saved.role} asset "${saved.id}" (${saved.stats.meshCount} meshes, ${saved.stats.textureCount} textures, ${saved.animations.length} animation tracks). Pass "${saved.id}" to create_scene (${saved.role === 'character' ? 'characterAsset' : 'environmentAsset'}) and then call render_video.\n\n${JSON.stringify(summary, null, 2)}`,
            },
          ],
          structuredContent: summary,
        });
      } catch (err: any) {
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `HTML asset import failed: ${err?.message || String(err)} (Browser uploader fallback: ${baseUrl}/?tab=import)`,
            },
          ],
        });
      }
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
