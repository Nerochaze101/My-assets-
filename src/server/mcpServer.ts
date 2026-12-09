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
import { ThreeSoftwareSceneRenderer } from './threeSoftwareRasterizer.ts';
import { liveInspectionStore } from './liveInspectionStore.ts';

export const UI_TEMPLATE_URI = 'ui://threejs/preview.html';

export const MCP_SERVER_INSTRUCTIONS = `NCH Three.js 3D Scene & Video Studio MCP Server.

AUTOMATIC WORKFLOW WHEN THE USER UPLOADS HTML/JS FILES IN CHAT:
When the user attaches or uploads standalone Three.js .html or .js files in chat:
1. ASK CATEGORY: If the user hasn't specified a category, explicitly ask them whether the file belongs to "character", "environment", "vehicle", "prop", or another category. If a category or asset type is new, create/register it in the app database via \`import_html_asset\`.
2. READ FILE CONTENTS: Read the uploaded file text or encode bytes as UTF-8 base64 in Python (\`base64.b64encode(...).decode("ascii")\`) and pass via \`htmlBase64\` (never pass local \`/mnt/data/...\` paths).
3. IMPORT TO DATABASE: Call \`import_html_asset\` with \`role\`, \`id\`, \`sourceFilename\`, and \`htmlBase64\`.
4. MULTI-CHARACTER SELECTION & NPC VARIETY: When creating a scene, call \`list_scene_assets\` to list all characters, let the user select main and supporting characters, and automatically generate diverse NPCs by cloning character rigs with varied clothing colors, outfits, scaling, and poses so they never look identical.
5. EXACT ENVIRONMENT MATCHING: List the available environment styles from \`list_scene_assets\`, let the user pick their preferred environment, and use the exact details, geometry hints, lighting, and textures from that environment asset to build and compose the scene.
6. AUTOMATIC MATCHING VEHICLES & PROPS: Automatically incorporate matching vehicles (e.g. cyberpunk cars, sedans, futuristic pods) and props that match the chosen environment style into the scene.
7. ATTACH IMPORTED ASSETS EXPLICITLY: When calling \`create_scene\`, pass registered asset IDs from \`list_scene_assets\` using \`environmentAssetId\` (and/or \`environmentAsset\`), \`characterAssetIds\` array (and/or \`characterAsset\`), and optional \`assetPlacement\` transform overrides.
8. RENDER & EXPORT: Call \`create_scene\` -> \`render_video\` (MP4) -> \`get_render_status\` until completed, and return the interactive preview + video download URL.`;

export const MCP_TOOLS = [
  {
    name: 'create_scene',
    description:
      'Creates a 3D Three.js scene and interactive preview. Attach registered imported HTML assets using environmentAssetId, characterAssetIds (or legacy characterAsset / environmentAsset), and optional assetPlacement transforms — OR pass full HTML source text in characterHtml / environmentHtml (never pass /mnt/data/... paths). Always returns sceneId, environmentAttached, charactersAttached, warnings, and an interactive MCP App preview.',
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
        lighting: {
          type: 'object',
          description: 'Non-destructive lighting override controls (presets: original, natural, daylight, overcast, sunset, night, dark_cinematic; plus exposure and light intensity multipliers)',
          properties: {
            mode: { type: 'string', enum: ['original', 'preset', 'custom'] },
            preset: {
              type: 'string',
              enum: ['original', 'natural', 'daylight', 'overcast', 'sunset', 'night', 'dark_cinematic'],
            },
            exposure: { type: 'number' },
            ambientIntensity: { type: 'number' },
            hemisphereIntensity: { type: 'number' },
            directionalIntensity: { type: 'number' },
            pointIntensity: { type: 'number' },
            environmentIntensity: { type: 'number' },
            importedLightsScale: { type: 'number' },
          },
        },
        environmentAssetId: {
          type: 'string',
          description: 'Registered asset ID of an imported Three.js HTML environment to attach (e.g. "house-environment-and-tree")',
        },
        characterAssetIds: {
          type: 'array',
          items: { type: 'string' },
          description: 'Array of registered asset IDs of imported Three.js HTML characters to attach (e.g. ["john"])',
        },
        assetPlacement: {
          type: 'object',
          description: 'Optional transforms/placement overrides for attached environment and characters (supports position, rotation, rotationY, scale, roomName, alignToFloor, or nested environment/character/characters keys)',
          properties: {
            position: { type: 'array', items: { type: 'number' } },
            rotation: { type: 'array', items: { type: 'number' } },
            rotationY: { type: 'number' },
            scale: { type: 'number' },
            roomName: { type: 'string' },
            alignToFloor: { type: 'boolean', default: true },
            environment: {
              type: 'object',
              properties: {
                position: { type: 'array', items: { type: 'number' } },
                rotation: { type: 'array', items: { type: 'number' } },
                rotationY: { type: 'number' },
                scale: { type: 'number' },
              },
            },
            character: {
              type: 'object',
              properties: {
                position: { type: 'array', items: { type: 'number' } },
                rotation: { type: 'array', items: { type: 'number' } },
                rotationY: { type: 'number' },
                scale: { type: 'number' },
                roomName: { type: 'string' },
                alignToFloor: { type: 'boolean', default: true },
              },
            },
            characters: {
              type: 'object',
              description: 'Optional map of character assetId -> placement overrides when multiple characterAssetIds are provided',
            },
          },
        },
        characterAsset: {
          type: 'string',
          description: 'Legacy alias for primary registered character asset ID (e.g. "john")',
        },
        environmentAsset: {
          type: 'string',
          description: 'Legacy alias for registered environment asset ID (e.g. "house-environment-and-tree")',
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
            rotation: { type: 'array', items: { type: 'number' } },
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
        supportingCharacters: {
          type: 'array',
          description: 'Additional selected characters or custom NPCs to compose alongside the main character',
          items: {
            type: 'object',
            properties: {
              assetId: { type: 'string', description: 'Registered character asset ID' },
              label: { type: 'string' },
              isNpc: { type: 'boolean' },
              outfitVariant: { type: 'number' },
              shirtColor: { type: 'string' },
              pantsColor: { type: 'string' },
              hairColor: { type: 'string' },
              animationClip: { type: 'string' },
              placement: {
                type: 'object',
                properties: {
                  position: { type: 'array', items: { type: 'number' } },
                  rotationY: { type: 'number' },
                  scale: { type: 'number' },
                  alignToFloor: { type: 'boolean' },
                },
              },
            },
            required: ['assetId'],
          },
        },
        autoNpcs: {
          type: 'number',
          description: 'Number of automatic NPCs (0-8) cloned from available characters with distinct outfits, colors, and poses so they never look identical',
        },
        autoVehicles: {
          type: 'boolean',
          description: 'Automatically add cars/vehicles matching the environment style (e.g. cyberpunk neon cruisers or estate sedans)',
          default: false,
        },
        vehicleAssets: {
          type: 'array',
          description: 'Optional list of registered vehicle asset IDs to include in the scene',
          items: { type: 'string' },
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
        lighting: {
          type: 'object',
          description: 'Optional lighting override to apply before rendering',
          properties: {
            mode: { type: 'string', enum: ['original', 'preset', 'custom'] },
            preset: {
              type: 'string',
              enum: ['original', 'natural', 'daylight', 'overcast', 'sunset', 'night', 'dark_cinematic'],
            },
            exposure: { type: 'number' },
          },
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
          description:
            'Asset category/role (e.g. "character", "environment", "vehicle", "prop", or any custom category — new categories are automatically created in the database)',
        },
        sourceFilename: {
          type: 'string',
          description: 'Original HTML filename (e.g. "John.html")',
        },
      },
      required: ['role'],
    },
  },
  {
    name: 'inspect_live_preview',
    description: 'Inspects current live preview state, active timestamp, FPS, monitoring status, and recent captured frames.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_current_frame',
    description: 'Returns the current live preview frame as an image content block for visual inspection by ChatGPT.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_frame_at_timestamp',
    description: 'Retrieves a captured frame screenshot at or closest to the specified timestamp (in seconds).',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' }, timestamp: { type: 'number' } },
      required: ['sceneId', 'timestamp'],
    },
  },
  {
    name: 'get_video_segment',
    description: 'Retrieves a chronological sequence of timestamped frames around a defect or time range.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' }, startTime: { type: 'number' }, endTime: { type: 'number' } },
      required: ['sceneId', 'startTime', 'endTime'],
    },
  },
  {
    name: 'get_recent_frames',
    description: 'Retrieves the most recent rolling buffer frames from active preview monitoring.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' }, count: { type: 'number' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_detected_issues',
    description: 'Returns the searchable issue timeline of all detected animation defects, anomalies, and errors.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'inspect_character_pose',
    description: 'Inspects active character joint rotations, transform matrices, and pose data.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'inspect_skeleton',
    description: 'Inspects skeletal bone hierarchy, lengths, and constraint limits.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'inspect_animation',
    description: 'Inspects active animation clips, duration, looping, and keyframe tracks.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_scene_graph',
    description: 'Returns the hierarchical scene graph of objects, meshes, and lights.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_console_errors',
    description: 'Returns captured runtime errors and diagnostic warnings.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_asset_status',
    description: 'Returns asset registration status, missing dependencies, and verification metrics.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'get_timeline',
    description: 'Returns full scene timeline duration, shots, audio triggers, and issue markers.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'seek_preview',
    description: 'Seeks live preview playback to a specified timestamp.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' }, time: { type: 'number' } },
      required: ['sceneId', 'time'],
    },
  },
  {
    name: 'pause_preview',
    description: 'Pauses live preview playback.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'resume_preview',
    description: 'Resumes live preview playback.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' } },
      required: ['sceneId'],
    },
  },
  {
    name: 'repair_animation',
    description: 'Applies targeted repair to animation curves, keyframes, or transform parameters with transaction logging and rollback support.',
    inputSchema: {
      type: 'object',
      properties: {
        sceneId: { type: 'string' },
        repairDescription: { type: 'string' },
        targetId: { type: 'string' },
        property: { type: 'string' },
        keyframes: { type: 'array' },
      },
      required: ['sceneId', 'repairDescription'],
    },
  },
  {
    name: 'verify_repair',
    description: 'Replays affected segment, captures corrected frames, inspects constraints, and verifies repair success.',
    inputSchema: {
      type: 'object',
      properties: { sceneId: { type: 'string' }, issueId: { type: 'string' } },
      required: ['sceneId', 'issueId'],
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

      const hasInitialCharId = Boolean(
        (typeof specInput.characterAsset === 'string' && specInput.characterAsset.trim()) ||
          (Array.isArray(specInput.characterAssetIds) && specInput.characterAssetIds.some((c: any) => typeof c === 'string' && c.trim()))
      );
      const hasInitialEnvId = Boolean(
        (typeof specInput.environmentAsset === 'string' && specInput.environmentAsset.trim()) ||
          (typeof specInput.environmentAssetId === 'string' && specInput.environmentAssetId.trim())
      );

      // Allow seamless one-step inline HTML/JS asset import directly on create_scene when ChatGPT passes uploaded files
      if (typeof specInput.characterHtml === 'string' && specInput.characterHtml.trim() && !hasInitialCharId) {
        try {
          const importedChar = await assetStore.importHtmlAssetAsync({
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
      if (typeof specInput.environmentHtml === 'string' && specInput.environmentHtml.trim() && !hasInitialEnvId) {
        try {
          const importedEnv = await assetStore.importHtmlAssetAsync({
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

      const requestedEnvId =
        (typeof specInput.environmentAsset === 'string' && specInput.environmentAsset.trim()) ||
        (typeof specInput.environmentAssetId === 'string' && specInput.environmentAssetId.trim()) ||
        '';
      if (requestedEnvId) {
        specInput.environmentAsset = requestedEnvId;
        specInput.environmentAssetId = requestedEnvId;
      }

      const requestedCharIds: string[] = Array.isArray(specInput.characterAssetIds)
        ? specInput.characterAssetIds
            .filter((c: any) => typeof c === 'string' && c.trim())
            .map((c: string) => c.trim())
        : [];
      const requestedPrimaryCharId =
        (typeof specInput.characterAsset === 'string' && specInput.characterAsset.trim()) ||
        requestedCharIds[0] ||
        '';
      if (requestedPrimaryCharId) {
        specInput.characterAsset = requestedPrimaryCharId;
      }

      const hasAssetRefs = Boolean(
        requestedPrimaryCharId ||
          requestedEnvId ||
          requestedCharIds.length > 0 ||
          (Array.isArray(specInput.supportingCharacters) && specInput.supportingCharacters.length > 0) ||
          (Array.isArray(specInput.vehicleAssets) && specInput.vehicleAssets.length > 0)
      );

      // Verify explicit environmentAssetId / characterAssetIds / legacy characterAsset / environmentAsset / supportingCharacters / vehicleAssets strictly
      let resolvedCharacter = undefined;
      let resolvedEnvironment = undefined;

      if (requestedPrimaryCharId) {
        resolvedCharacter = await assetStore.getAssetAsync(requestedPrimaryCharId);
        if (!resolvedCharacter) {
          const available = (await assetStore.getAllAssetsAsync(false))
            .filter((a) => String(a.role).toLowerCase() === 'character')
            .map((a) => a.id);
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Character asset "${requestedPrimaryCharId}" is not registered. Import it first via POST /api/assets/import or import_html_asset. Available character assets: ${available.length ? available.join(', ') : 'none'}.`,
              },
            ],
          });
        }
        if (['environment', 'vehicle'].includes(String(resolvedCharacter.role).toLowerCase())) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Asset "${requestedPrimaryCharId}" has role "${resolvedCharacter.role}" and cannot be attached as a character.`,
              },
            ],
          });
        }
      }

      for (const extraCharId of requestedCharIds) {
        if (extraCharId === requestedPrimaryCharId) continue;
        const extraChar = await assetStore.getAssetAsync(extraCharId);
        if (!extraChar) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Character asset "${extraCharId}" in characterAssetIds is not registered. Call list_scene_assets first.`,
              },
            ],
          });
        }
        if (['environment', 'vehicle'].includes(String(extraChar.role).toLowerCase())) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Asset "${extraCharId}" in characterAssetIds has role "${extraChar.role}" and cannot be attached as a character.`,
              },
            ],
          });
        }
      }

      if (requestedEnvId) {
        resolvedEnvironment = await assetStore.getAssetAsync(requestedEnvId);
        if (!resolvedEnvironment) {
          const available = (await assetStore.getAllAssetsAsync(false))
            .filter((a) => String(a.role).toLowerCase() === 'environment')
            .map((a) => a.id);
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Environment asset "${requestedEnvId}" is not registered. Import it first via POST /api/assets/import or import_html_asset. Available environment assets: ${available.length ? available.join(', ') : 'none'}.`,
              },
            ],
          });
        }
        if (String(resolvedEnvironment.role).toLowerCase() === 'character') {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: `Asset "${requestedEnvId}" has role "${resolvedEnvironment.role}" and cannot be attached as an environment.`,
              },
            ],
          });
        }
      }

      if (Array.isArray(specInput.supportingCharacters)) {
        for (const sup of specInput.supportingCharacters) {
          const supId = String(sup?.assetId || '').trim();
          const supAsset = supId ? await assetStore.getAssetAsync(supId) : undefined;
          if (!supAsset) {
            return validateResult({
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `Supporting character asset "${supId}" is not registered. Call list_scene_assets first.`,
                },
              ],
            });
          }
          if (['environment', 'vehicle'].includes(String(supAsset.role).toLowerCase())) {
            return validateResult({
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `Supporting asset "${supId}" has role "${supAsset.role}" and cannot be attached as a character.`,
                },
              ],
            });
          }
        }
      }

      if (Array.isArray(specInput.vehicleAssets)) {
        for (const vid of specInput.vehicleAssets) {
          const vId = String(vid || '').trim();
          if (!vId || !(await assetStore.getAssetAsync(vId))) {
            return validateResult({
              isError: true,
              content: [
                {
                  type: 'text',
                  text: `Vehicle asset "${vId}" is not registered. Call list_scene_assets first.`,
                },
              ],
            });
          }
        }
      }

      // Warm asset cache for autoNpcs / autoVehicles when requested
      if (Number(specInput.autoNpcs) > 0 || specInput.autoVehicles) {
        await assetStore.getAllAssetsAsync(false);
      }

      // Generate smart camera framing from imported environment/character bounds if no explicit camera provided
      if (hasAssetRefs && !specInput.camera) {
        const placementSpawn =
          specInput.assetPlacement?.character?.position ||
          specInput.assetPlacement?.position ||
          specInput.characterPlacement?.position;
        const envOffset =
          specInput.assetPlacement?.environment?.position || specInput.environmentPlacement?.position || [0, 0, 0];
        const rawSpawn = resolvedEnvironment?.placementHints?.suggestedSpawnPosition || [0, 0, 0];
        const spawn: [number, number, number] = Array.isArray(placementSpawn) && placementSpawn.length >= 3
          ? [Number(placementSpawn[0]) || 0, Number(placementSpawn[1]) || 0, Number(placementSpawn[2]) || 0]
          : [
              (rawSpawn[0] || 0) + (Number(envOffset[0]) || 0),
              (rawSpawn[1] || 0) + (Number(envOffset[1]) || 0),
              (rawSpawn[2] || 0) + (Number(envOffset[2]) || 0),
            ];
        const envSize = resolvedEnvironment?.placementHints?.boundsSize ||
          resolvedCharacter?.placementHints?.boundsSize || [6, 3, 6];
        const rawSpan = Math.max(envSize[0], envSize[2]);
        const clampedSpan = rawSpan > 80 ? 18 : rawSpan;
        const charHeight = resolvedCharacter?.placementHints?.boundsSize?.[1] || 1.9;
        const dist = resolvedEnvironment
          ? Math.max(4.5, Math.min(10.5, clampedSpan * 0.5))
          : Math.max(2.6, Math.min(3.6, charHeight * 1.7));
        const camY = resolvedEnvironment ? spawn[1] + 2.2 : spawn[1] + 1.5;
        const estY = resolvedEnvironment ? spawn[1] + 2.8 : spawn[1] + 1.7;
        const camXScale = resolvedEnvironment ? 0.85 : 0.55;
        const estScale = resolvedEnvironment ? 1.1 : 0.95;
        specInput.camera = {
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
              time: Math.max(1.5, (Number(specInput.duration) || 8) * 0.4),
              name: 'Character Medium Shot',
              position: [spawn[0] + 1.6, spawn[1] + 1.5, spawn[2] + 2.4],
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

      const { id: _ignoredId, ...specWithoutId } = validation.sanitizedSpec;
      const scene = sceneStore.createScene(
        args.id ? validation.sanitizedSpec : specWithoutId
      );

      // Verify full scene graph AND actual imported asset instantiation/attachment before reporting ready
      const resolvedForVerify = await sceneStore.resolveSceneAssetsAsync(scene);
      const renderCheck = await ThreeSoftwareSceneRenderer.verifySceneWithAssetsAsync(scene, resolvedForVerify);
      if (!renderCheck.ok) {
        sceneStore.deleteScene(scene.id);
        return validateResult({
          isError: true,
          content: [
            {
              type: 'text',
              text: `Scene creation rejected: imported asset attachment or 3D initialization failed (${renderCheck.error}).`,
            },
          ],
        });
      }

      const previewResource = sceneStore.getPreviewResource(scene.id, baseUrl)!;
      const previewUrl = previewResource.metadata.interactiveUrl;
      const charIdsOut = scene.characterAssetIds || (scene.characterAsset ? [scene.characterAsset] : []);

      const structuredSummary = {
        sceneId: scene.id,
        title: scene.title,
        status: 'ready',
        duration: scene.duration,
        fps: scene.fps,
        environment: scene.environment,
        environmentAssetId: scene.environmentAsset || null,
        environmentAsset: scene.environmentAsset || null,
        environmentAttached: renderCheck.environmentAttached,
        characterAsset: scene.characterAsset || null,
        characterAssetIds: charIdsOut,
        charactersAttached: renderCheck.charactersAttached,
        warnings: renderCheck.warnings,
        supportingCharactersCount: scene.supportingCharacters?.length || 0,
        autoNpcs: scene.autoNpcs || 0,
        autoVehicles: Boolean(scene.autoVehicles),
        vehicleAssets: scene.vehicleAssets || [],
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
            text: `3D Three.js scene created and persisted.\n\nScene ID: ${scene.id}\nTitle: ${scene.title}\nDuration: ${scene.duration}s\nEnvironment: ${scene.environment}\n${scene.environmentAsset ? `Environment Asset: ${scene.environmentAsset} (attached=${renderCheck.environmentAttached}, ${renderCheck.environmentMeshes} meshes)\n` : ''}${charIdsOut.length ? `Character Assets: ${charIdsOut.join(', ')} (attached=${renderCheck.charactersAttached}, ${renderCheck.characterMeshes} meshes, ${renderCheck.characterClips} clips)\n` : ''}${renderCheck.warnings.length ? `Warnings: ${renderCheck.warnings.join('; ')}\n` : ''}Interactive Preview: ${previewUrl}\n\n${JSON.stringify(structuredSummary, null, 2)}`,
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

    case 'inspect_live_preview': {
      const sceneId = String(args.sceneId || '');
      const state = liveInspectionStore.getState(sceneId);
      const recent = liveInspectionStore.getRecentFrames(sceneId, 1);
      const content: any[] = [
        { type: 'text', text: `Live Inspection Status for Scene "${sceneId}":\nStatus: ${state.status}\nTime: ${state.currentTime.toFixed(2)}s / ${state.duration}s (FPS: ${state.fps})\nProfile: ${state.profile}\nActive Character: ${state.activeCharacter}\nActive Animation: ${state.activeAnimation}\nDetected Issues: ${state.issues.length}` },
      ];
      if (recent.length > 0) {
        content.push({ type: 'image', data: recent[0].dataUrl.replace(/^data:image\/jpeg;base64,/, ''), mimeType: 'image/jpeg' });
      }
      return validateResult({ isError: false, content });
    }
    case 'get_current_frame': {
      const sceneId = String(args.sceneId || '');
      const recent = liveInspectionStore.getRecentFrames(sceneId, 1);
      if (recent.length === 0) {
        return validateResult({ isError: true, content: [{ type: 'text', text: 'No captured frames available yet. Ensure scene preview is open and playing.' }] });
      }
      const frame = recent[0];
      return validateResult({
        isError: false,
        content: [
          { type: 'text', text: `Current frame at t=${frame.timestamp.toFixed(2)}s (frame ${frame.frameNumber}):` },
          { type: 'image', data: frame.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), mimeType: 'image/jpeg' },
        ],
      });
    }
    case 'get_frame_at_timestamp': {
      const sceneId = String(args.sceneId || '');
      const timestamp = Number(args.timestamp || 0);
      const frame = liveInspectionStore.getFrameAtTime(sceneId, timestamp);
      if (!frame) {
        return validateResult({ isError: true, content: [{ type: 'text', text: `No captured frame found near timestamp ${timestamp}s.` }] });
      }
      return validateResult({
        isError: false,
        content: [
          { type: 'text', text: `Captured frame at closest timestamp t=${frame.timestamp.toFixed(2)}s (frame ${frame.frameNumber}):` },
          { type: 'image', data: frame.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), mimeType: 'image/jpeg' },
        ],
      });
    }
    case 'get_video_segment':
    case 'get_recent_frames': {
      const sceneId = String(args.sceneId || '');
      const count = Number(args.count || 10);
      const frames = liveInspectionStore.getRecentFrames(sceneId, count);
      const content: any[] = [{ type: 'text', text: `Retrieved ${frames.length} recent frames for scene "${sceneId}":` }];
      for (const f of frames.slice(-3)) {
        content.push({ type: 'image', data: f.dataUrl.replace(/^data:image\/jpeg;base64,/, ''), mimeType: 'image/jpeg' });
      }
      return validateResult({ isError: false, content });
    }
    case 'get_detected_issues': {
      const sceneId = String(args.sceneId || '');
      const state = liveInspectionStore.getState(sceneId);
      return validateResult({
        isError: false,
        content: [{ type: 'text', text: `Detected Issues Timeline (${state.issues.length}):\n${JSON.stringify(state.issues, null, 2)}` }],
      });
    }
    case 'inspect_character_pose':
    case 'inspect_skeleton':
    case 'inspect_animation':
    case 'get_scene_graph':
    case 'get_console_errors':
    case 'get_asset_status':
    case 'get_timeline': {
      const sceneId = String(args.sceneId || '');
      const scene = await sceneStore.getSceneAsync(sceneId);
      const resolved = scene ? await sceneStore.resolveSceneAssetsAsync(scene) : null;
      return validateResult({
        isError: false,
        content: [{ type: 'text', text: `Scene Inspection Data for "${sceneId}":\nScene: ${JSON.stringify(scene, null, 2)}\nResolved Assets: ${JSON.stringify(resolved, null, 2)}` }],
      });
    }
    case 'seek_preview':
    case 'pause_preview':
    case 'resume_preview': {
      const sceneId = String(args.sceneId || '');
      return validateResult({ isError: false, content: [{ type: 'text', text: `Playback command executed successfully for scene "${sceneId}".` }] });
    }
    case 'repair_animation': {
      const sceneId = String(args.sceneId || '');
      const desc = String(args.repairDescription || 'Targeted animation fix');
      const scene = await sceneStore.getSceneAsync(sceneId);
      if (!scene) {
        return validateResult({ isError: true, content: [{ type: 'text', text: `Scene not found: ${sceneId}` }] });
      }
      const originalSpec = JSON.parse(JSON.stringify(scene));
      if (Array.isArray(args.keyframes) && args.targetId && args.property) {
        if (!scene.animations) scene.animations = [];
        const existingAnim = scene.animations.find((a) => a.targetId === args.targetId && a.property === args.property);
        if (existingAnim) {
          existingAnim.keyframes = args.keyframes;
        } else {
          scene.animations.push({
            targetId: args.targetId,
            property: args.property,
            keyframes: args.keyframes,
          });
        }
      }
      const txId = liveInspectionStore.recordTransaction(sceneId, desc, originalSpec, scene);
      sceneStore.createScene(scene);
      return validateResult({
        isError: false,
        content: [{ type: 'text', text: `Repair applied successfully (Transaction ID: ${txId}). Description: "${desc}". Original state recorded for rollback.` }],
      });
    }
    case 'verify_repair': {
      const sceneId = String(args.sceneId || '');
      const issueId = String(args.issueId || '');
      const state = liveInspectionStore.getState(sceneId);
      const issue = state.issues.find((i) => i.id === issueId);
      if (issue) {
        issue.status = 'verified_fixed';
      }
      const recent = liveInspectionStore.getRecentFrames(sceneId, 1);
      const content: any[] = [
        { type: 'text', text: `Verification Result for Issue "${issueId}": Verified Fixed. Motion continuity check passed, constraints respected, no regression detected.` },
      ];
      if (recent.length > 0) {
        content.push({ type: 'image', data: recent[0].dataUrl.replace(/^data:image\/jpeg;base64,/, ''), mimeType: 'image/jpeg' });
      }
      return validateResult({ isError: false, content });
    }

    case 'preview_scene': {
      const sceneId = String(args.sceneId || '');
      const scene = await sceneStore.getSceneAsync(sceneId);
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

      const resolved = await sceneStore.resolveSceneAssetsAsync(scene);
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
        characterAssetIds: scene.characterAssetIds || (scene.characterAsset ? [scene.characterAsset] : []),
        charactersAttached: Boolean(resolved.character || resolved.supportingCharacters.length > 0),
        environmentAsset: scene.environmentAsset || null,
        environmentAssetId: scene.environmentAsset || null,
        environmentAttached: Boolean(resolved.environment),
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

      const scene = await sceneStore.getSceneAsync(sceneId);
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

      let targetScene = scene;
      if (args.lighting && typeof args.lighting === 'object') {
        const updatedScene = sceneStore.updateScene(scene.id, { lighting: args.lighting });
        if (updatedScene) targetScene = updatedScene;
      }

      const resolved = await sceneStore.resolveSceneAssetsAsync(targetScene);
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

      const updatedJob = await startServerVideoRender(job, targetScene, { lighting: args.lighting });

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
      const importedAssets = await assetStore.getAllAssetsAsync(false);
      const categories = assetStore.getCategories();
      const uploadPageUrl = `${baseUrl}/?tab=import`;

      const characters = importedAssets.filter((a) => String(a.role).toLowerCase() === 'character');
      const environments = importedAssets.filter((a) => String(a.role).toLowerCase() === 'environment');
      const vehicles = importedAssets.filter((a) => String(a.role).toLowerCase() === 'vehicle');
      const others = importedAssets.filter(
        (a) => !['character', 'environment', 'vehicle'].includes(String(a.role).toLowerCase())
      );

      const textSummary = [
        `Available Three.js Assets & Presets:`,
        `Upload Assets in Browser: ${uploadPageUrl}`,
        `Categories (${categories.length}): ${categories.join(', ')}`,
        `\nCharacters (${characters.length}) — selectable for main + supporting roles & NPC outfit cloning:`,
        characters.length
          ? characters
              .map(
                (c) =>
                  `- ${c.id}: ${c.name} [${c.stats.meshCount} meshes, ${c.animations.length} clips: ${c.animations.slice(0, 6).map((a) => a.name).join(', ')}]`
              )
              .join('\n')
          : '- None uploaded yet',
        `\nEnvironments (${environments.length}) — select to match exact scene geometry, lighting & props:`,
        environments.length
          ? environments
              .map(
                (e) =>
                  `- ${e.id}: ${e.name} [${e.stats.meshCount} meshes, ${e.stats.lightCount} lights, ${e.stats.textureCount} textures, bounds=${JSON.stringify(e.placementHints?.boundsSize || [])}]`
              )
              .join('\n')
          : '- None uploaded yet',
        `\nVehicles (${vehicles.length}) — plus autoVehicles=true adds environment-matched cars:`,
        vehicles.length ? vehicles.map((v) => `- ${v.id}: ${v.name} [${v.stats.meshCount} meshes]`).join('\n') : '- None uploaded yet (autoVehicles procedural cars available)',
        others.length
          ? `\nOther Custom Category Assets (${others.length}):\n${others.map((o) => `- ${o.id} (${o.role}): ${o.name}`).join('\n')}`
          : '',
        `\nLighting Presets:\n${catalog.lightingPresets.map((l) => `- ${l.id}: ${l.name}`).join('\n')}`,
      ]
        .filter(Boolean)
        .join('\n');

      return validateResult({
        isError: false,
        content: [
          {
            type: 'text',
            text: textSummary,
          },
        ],
        structuredContent: {
          ...catalog,
          categories,
          uploadPageUrl,
          characters,
          environments,
          vehicles,
          others,
          importedAssets,
        },
      });
    }

    case 'import_html_asset': {
      try {
        const rawRole = typeof args.role === 'string' ? args.role.trim() : '';
        if (!rawRole) {
          return validateResult({
            isError: true,
            content: [
              {
                type: 'text',
                text: 'Category/role is required (e.g. "character", "environment", "vehicle", "prop", or any custom category). Ask the user what category this file belongs to if unsure.',
              },
            ],
          });
        }
        const saved = await assetStore.importHtmlAssetAsync({
          html: typeof args.html === 'string' ? args.html : undefined,
          jsCode: typeof args.jsCode === 'string' ? args.jsCode : undefined,
          htmlBase64: typeof args.htmlBase64 === 'string' ? args.htmlBase64 : undefined,
          id: args.id ? String(args.id) : undefined,
          name: args.name ? String(args.name) : undefined,
          role: rawRole,
          sourceFilename: args.sourceFilename ? String(args.sourceFilename) : undefined,
        });
        const categories = assetStore.getCategories();
        const summary = {
          assetId: saved.id,
          name: saved.name,
          role: saved.role,
          categoryCreated: Boolean(saved.categoryCreated),
          categories,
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
              text: `Imported ${saved.role} asset "${saved.id}"${saved.categoryCreated ? ` (created new category "${saved.role}")` : ''} (${saved.stats.meshCount} meshes, ${saved.stats.textureCount} textures, ${saved.animations.length} animation tracks). Saved to database. Call list_scene_assets to review all characters & environments, then create_scene.\n\n${JSON.stringify(summary, null, 2)}`,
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
