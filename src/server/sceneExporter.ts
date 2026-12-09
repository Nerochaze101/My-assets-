/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import JSZip from 'jszip';
import type { SceneCodeFormat, SceneMetadata, StoredAssetMeta } from '../types/preview.ts';
import { buildDownloadSlug } from './previewStore.ts';

export interface ExportableSceneInput {
  id: string;
  sceneNumber?: number;
  title: string;
  code: string;
  codeFormat: SceneCodeFormat;
  assets: StoredAssetMeta[];
  aspectRatio: '16:9' | '9:16' | '1:1';
  metadata: SceneMetadata;
  timestamp: string;
}

function escapeHtmlAttr(str: string): string {
  return String(str || '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;')
    .replace(/'/g, '&#39;');
}

function buildAssetUrlInterceptorScript(assetUrlMap: Record<string, string>): string {
  const safeMapJson = JSON.stringify(assetUrlMap).replace(/</g, '\\u003c');
  return `<script>
(function() {
  var __assetMap = ${safeMapJson};
  function __resolveAsset(raw) {
    if (typeof raw !== 'string') return raw;
    if (/^(?:data:|blob:|https?:\\/\\/)/i.test(raw)) return raw;
    var clean = raw.split('?')[0].split('#')[0].replace(/^\\.\\//, '').replace(/^assets\\//i, '').replace(/^\\//, '');
    if (__assetMap[raw]) return __assetMap[raw];
    if (__assetMap[clean]) return __assetMap[clean];
    var base = clean.split('/').pop();
    if (base && __assetMap[base]) return __assetMap[base];
    return raw;
  }
  window.__MCP_ASSETS__ = __assetMap;
  window.__MCP_RESOLVE_ASSET__ = __resolveAsset;
  var origFetch = window.fetch;
  if (typeof origFetch === 'function') {
    window.fetch = function(input, init) {
      if (typeof input === 'string') return origFetch.call(this, __resolveAsset(input), init);
      if (input && typeof input.url === 'string') {
        var mapped = __resolveAsset(input.url);
        if (mapped !== input.url) return origFetch.call(this, new Request(mapped, input), init);
      }
      return origFetch.call(this, input, init);
    };
  }
  var origXhrOpen = XMLHttpRequest.prototype.open;
  XMLHttpRequest.prototype.open = function(method, url) {
    var args = Array.prototype.slice.call(arguments);
    if (typeof url === 'string') args[1] = __resolveAsset(url);
    return origXhrOpen.apply(this, args);
  };
  var origSetSrc = Object.getOwnPropertyDescriptor(HTMLMediaElement.prototype, 'src');
  if (origSetSrc && origSetSrc.set) {
    Object.defineProperty(HTMLMediaElement.prototype, 'src', {
      get: origSetSrc.get,
      set: function(v) { origSetSrc.set.call(this, __resolveAsset(v)); },
      configurable: true
    });
  }
  var origImgSrc = Object.getOwnPropertyDescriptor(HTMLImageElement.prototype, 'src');
  if (origImgSrc && origImgSrc.set) {
    Object.defineProperty(HTMLImageElement.prototype, 'src', {
      get: origImgSrc.get,
      set: function(v) { origImgSrc.set.call(this, __resolveAsset(v)); },
      configurable: true
    });
  }
})();
</script>`;
}

function buildStandaloneWrapperHtml(
  title: string,
  jsCode: string,
  interceptorScript: string,
  useRelativeAssets: boolean
): string {
  const safeTitle = escapeHtmlAttr(title);
  const scriptSection = useRelativeAssets
    ? `<script type="module" src="./scene.js"></script>`
    : `<script type="module">\n${jsCode.replace(/<\/script/gi, '<\\/script')}\n</script>`;

  return `<!DOCTYPE html>
<html lang="en">
<head>
  <meta charset="UTF-8" />
  <meta name="viewport" content="width=device-width, initial-scale=1.0" />
  <title>${safeTitle}</title>
  <style>
    html, body { margin: 0; padding: 0; width: 100%; height: 100%; overflow: hidden; background: #090b10; color: #f8fafc; font-family: system-ui, -apple-system, sans-serif; }
    canvas { display: block; width: 100%; height: 100%; }
  </style>
  ${interceptorScript}
  <script type="importmap">
  {
    "imports": {
      "three": "https://unpkg.com/three@0.180.0/build/three.module.js",
      "three/addons/": "https://unpkg.com/three@0.180.0/examples/jsm/"
    }
  }
  </script>
</head>
<body>
  <div id="canvas-container" style="width:100%;height:100%;position:relative;"></div>
  ${scriptSection}
</body>
</html>`;
}

function injectIntoHtmlHead(html: string, snippet: string): string {
  if (/<head[^>]*>/i.test(html)) {
    return html.replace(/<head([^>]*)>/i, `<head$1>\n${snippet}`);
  }
  if (/<html[^>]*>/i.test(html)) {
    return html.replace(/<html([^>]*)>/i, `<html$1>\n<head>${snippet}</head>`);
  }
  return `<!DOCTYPE html>\n<html>\n<head>${snippet}</head>\n<body>\n${html}\n</body>\n</html>`;
}

function extractJsFromHtml(html: string): string {
  const scripts: string[] = [];
  const regex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = regex.exec(html)) !== null) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();
    if (/type\s*=\s*["']importmap["']/i.test(attrs)) continue;
    if (!body) continue;
    scripts.push(body);
  }
  if (scripts.length > 0) {
    return scripts.join('\n\n// --- Next Script Block ---\n\n');
  }
  return html;
}

export function buildStandaloneHtmlExport(
  scene: ExportableSceneInput,
  getBlobBuffer: (hash: string) => Buffer | null
): { filename: string; content: string } {
  const slug = buildDownloadSlug(scene.title, scene.sceneNumber);
  const inlineAssetMap: Record<string, string> = {};

  for (const asset of scene.assets) {
    if (asset.externalUrl) {
      inlineAssetMap[asset.filename] = asset.externalUrl;
      continue;
    }
    if (asset.blobHash) {
      const buf = getBlobBuffer(asset.blobHash);
      if (buf) {
        inlineAssetMap[asset.filename] = `data:${asset.mimeType};base64,${buf.toString('base64')}`;
      }
    }
  }

  const interceptor = buildAssetUrlInterceptorScript(inlineAssetMap);

  const html =
    scene.codeFormat === 'html'
      ? injectIntoHtmlHead(scene.code, interceptor)
      : buildStandaloneWrapperHtml(scene.title, scene.code, interceptor, false);

  return {
    filename: `${slug}.html`,
    content: html,
  };
}

export function buildSourceCodeExport(scene: ExportableSceneInput): {
  filename: string;
  mimeType: string;
  content: string;
} {
  const slug = buildDownloadSlug(scene.title, scene.sceneNumber);
  if (scene.codeFormat === 'html') {
    return {
      filename: `${slug}.html`,
      mimeType: 'text/html; charset=utf-8',
      content: scene.code,
    };
  }
  return {
    filename: `${slug}.js`,
    mimeType: 'application/javascript; charset=utf-8',
    content: scene.code,
  };
}

export async function buildZipPackageExport(
  scene: ExportableSceneInput,
  getBlobBuffer: (hash: string) => Buffer | null
): Promise<{ filename: string; buffer: Buffer }> {
  const slug = buildDownloadSlug(scene.title, scene.sceneNumber);
  const zip = new JSZip();

  const relativeAssetMap: Record<string, string> = {};
  const assetsFolder = zip.folder('assets');

  for (const asset of scene.assets) {
    const relPath = `./assets/${asset.filename}`;
    if (asset.blobHash) {
      const buf = getBlobBuffer(asset.blobHash);
      if (buf && assetsFolder) {
        assetsFolder.file(asset.filename, buf);
        relativeAssetMap[asset.filename] = relPath;
      }
    } else if (asset.externalUrl) {
      relativeAssetMap[asset.filename] = asset.externalUrl;
    }
  }

  const interceptor = buildAssetUrlInterceptorScript(relativeAssetMap);
  const extractedJs = scene.codeFormat === 'html' ? extractJsFromHtml(scene.code) : scene.code;

  if (scene.codeFormat === 'html') {
    zip.file('index.html', injectIntoHtmlHead(scene.code, interceptor));
    zip.file('scene.js', extractedJs);
  } else {
    zip.file('scene.js', scene.code);
    zip.file('index.html', buildStandaloneWrapperHtml(scene.title, scene.code, interceptor, true));
  }

  const assetLines =
    scene.assets.length > 0
      ? scene.assets
          .map((a) => `- \`assets/${a.filename}\` (${a.mimeType}, ${a.sizeBytes.toLocaleString()} bytes)`)
          .join('\n')
      : '- No external asset files required (self-contained scene)';

  const readme = `# ${scene.sceneNumber ? `Scene ${scene.sceneNumber} — ` : ''}${scene.title}

Exported from **ChatGPT Three.js Preview MCP**.

- **Scene ID**: \`${scene.id}\`
- **Aspect Ratio**: ${scene.aspectRatio}
- **Format**: ${scene.codeFormat.toUpperCase()}
- **Exported At**: ${scene.timestamp}

## Contents

- \`index.html\` — Entry point referencing Three.js ESM modules via importmap
- \`scene.js\` — Three.js scene source code
- \`assets/\` — Supporting models, textures, and audio files

## Included Assets

${assetLines}

## How to Run Locally

Because ES modules and GLB/texture assets require HTTP serving rather than \`file://\` in most browsers, start any local static server in this directory:

\`\`\`bash
# Option 1 (Node.js)
npx serve .

# Option 2 (Python 3)
python3 -m http.server 8080
\`\`\`

Then open \`http://localhost:8080\` (or the URL printed by \`serve\`).
`;

  zip.file('README.md', readme);

  const buffer = await zip.generateAsync({
    type: 'nodebuffer',
    compression: 'DEFLATE',
    compressionOptions: { level: 6 },
  });

  return {
    filename: `${slug}.zip`,
    buffer,
  };
}
