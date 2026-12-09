/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import { createHash } from 'crypto';
import * as THREE from 'three';
import type { ImportedAsset, ImportedAssetRole } from '../types/scene.ts';
import { executeImportedAssetModuleAsync } from '../engine/htmlAssetRuntime.ts';

const DANGEROUS_PATTERNS: Array<{ pattern: RegExp; label: string }> = [
  { pattern: /\bdocument\.cookie\b/i, label: 'document.cookie' },
  { pattern: /\blocalStorage\b/i, label: 'localStorage' },
  { pattern: /\bsessionStorage\b/i, label: 'sessionStorage' },
  { pattern: /\bindexedDB\b/i, label: 'indexedDB' },
  { pattern: /\bwindow\.location\b/i, label: 'window.location' },
  { pattern: /\bparent\.location\b/i, label: 'parent.location' },
  { pattern: /\btop\.location\b/i, label: 'top.location' },
  { pattern: /\bXMLHttpRequest\b/i, label: 'XMLHttpRequest' },
  { pattern: /\bfetch\s*\(/i, label: 'fetch()' },
  { pattern: /\bnavigator\.sendBeacon\b/i, label: 'navigator.sendBeacon' },
  { pattern: /\beval\s*\(/i, label: 'eval()' },
];

export interface ExtractHtmlAssetInput {
  html?: string;
  jsCode?: string;
  htmlBase64?: string;
  id?: string;
  name?: string;
  role: ImportedAssetRole;
  sourceFilename?: string;
}

export function normalizeCategoryRole(rawRole: string): ImportedAssetRole {
  const cleaned = String(rawRole || '')
    .trim()
    .toLowerCase()
    .replace(/[^a-z0-9_-]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
  return cleaned || 'prop';
}

function slugifyId(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 48);
}

function extractInlineScriptsFromHtml(html: string): {
  title: string | null;
  scripts: string[];
  externalSrcWarnings: string[];
} {
  const titleMatch = html.match(/<title[^>]*>([\s\S]*?)<\/title>/i);
  const title = titleMatch ? titleMatch[1].replace(/[<>]/g, '').trim() : null;

  const scripts: string[] = [];
  const externalSrcWarnings: string[] = [];

  const scriptRegex = /<script\b([^>]*)>([\s\S]*?)<\/script>/gi;
  let match: RegExpExecArray | null;
  while ((match = scriptRegex.exec(html)) !== null) {
    const attrs = match[1] || '';
    const body = (match[2] || '').trim();

    if (/\btype\s*=\s*["']importmap["']/i.test(attrs)) {
      continue;
    }

    const srcMatch = attrs.match(/\bsrc\s*=\s*["']([^"']+)["']/i);
    if (srcMatch) {
      const srcUrl = srcMatch[1];
      if (!/three|orbitcontrols|unpkg|jsdelivr|cdnjs|esm\.sh/i.test(srcUrl)) {
        externalSrcWarnings.push(`Ignored non-core external script: ${srcUrl}`);
      }
      continue;
    }

    if (body.length > 0) {
      scripts.push(body);
    }
  }

  return { title, scripts, externalSrcWarnings };
}

function stripEsmImportsAndExports(jsCode: string): string {
  let code = jsCode;

  // Strip both multi-line and single-line/minified import declarations (e.g. import * as THREE from "...";import { OrbitControls } from "...";)
  code = code.replace(
    /\bimport\s+(?:\*\s+as\s+[A-Za-z_$][\w$]*|\{[^}]*\}|[A-Za-z_$][\w$]*(?:\s*,\s*(?:\{[^}]*\}|\*\s+as\s+[A-Za-z_$][\w$]*))?)\s+from\s+['"][^'"]+['"]\s*;?/g,
    ''
  );
  code = code.replace(/\bimport\s+['"][^'"]+['"]\s*;?/g, '');

  // Strip export modifiers while keeping function/const/let/class declarations intact
  code = code.replace(/^\s*export\s+default\s+/gm, '');
  code = code.replace(/^\s*export\s+(?=(?:async\s+)?function\b|class\b|const\b|let\b|var\b)/gm, '');
  code = code.replace(/^\s*export\s*\{[^}]*\}\s*;?\s*$/gm, '');

  return code.trim();
}

export async function extractAndVerifyHtmlAsset(input: ExtractHtmlAssetInput): Promise<ImportedAsset> {
  const role = normalizeCategoryRole(input.role);

  let rawSource = '';
  if (typeof input.htmlBase64 === 'string' && input.htmlBase64.trim()) {
    rawSource = Buffer.from(input.htmlBase64.trim(), 'base64').toString('utf-8').trim();
  } else if (typeof input.html === 'string' && input.html.trim()) {
    rawSource = input.html.trim();
  } else if (typeof input.jsCode === 'string' && input.jsCode.trim()) {
    rawSource = input.jsCode.trim();
  }

  if (!rawSource) {
    throw new Error(
      'Asset import failed: Provide standalone HTML in "html", UTF-8 base64 in "htmlBase64", or extracted Three.js code in "jsCode".'
    );
  }

  if (
    /^(?:\/mnt\/data\/|\/tmp\/|file:\/\/|[a-zA-Z]:\\)/i.test(rawSource) &&
    rawSource.length < 512 &&
    !rawSource.includes('\n')
  ) {
    throw new Error(
      `Asset import failed: Received a local file path ("${rawSource}") instead of file content. Read the uploaded file text and pass its source string via "html" (or "htmlBase64" / "jsCode").`
    );
  }

  if (rawSource.length > 25 * 1024 * 1024) {
    throw new Error('Asset import failed: HTML/JS source exceeds 25MB maximum limit.');
  }

  let title: string | null = null;
  let scripts: string[] = [];
  let externalSrcWarnings: string[] = [];

  const isHtmlDocument = /<\/?(?:html|head|body|script|doctype)\b/i.test(rawSource);
  if (isHtmlDocument && !input.jsCode) {
    const hasScriptTag = /<script\b/i.test(rawSource);
    if (!hasScriptTag) {
      throw new Error(
        'Asset import failed: Uploaded HTML file does not contain any <script> blocks with Three.js scene/model code.'
      );
    }
    const parsed = extractInlineScriptsFromHtml(rawSource);
    title = parsed.title;
    scripts = parsed.scripts;
    externalSrcWarnings = parsed.externalSrcWarnings;
    if (scripts.length === 0) {
      throw new Error(
        'Asset import failed: No inline Three.js <script> implementation was found inside the HTML file.'
      );
    }
  } else {
    scripts = [rawSource];
  }

  const combinedRawJs = scripts.join('\n\n');
  for (const rule of DANGEROUS_PATTERNS) {
    if (rule.pattern.test(combinedRawJs)) {
      throw new Error(
        `Asset import rejected by security scanner: restricted browser API "${rule.label}" found in script.`
      );
    }
  }

  // Ensure the script actually builds Three.js content
  if (!/\bTHREE\b|\bMesh\b|\bGroup\b|\bBufferGeometry\b/i.test(combinedRawJs)) {
    throw new Error(
      'Asset import failed: Script does not appear to instantiate Three.js objects, geometries, or groups.'
    );
  }

  const scriptModuleCode = stripEsmImportsAndExports(combinedRawJs);

  // Detect factory functions if author exported/defined createJohnCharacter / createHouseEnvironment / createAsset
  let extractionMode: 'exported_factory' | 'html_script_adapter' = 'html_script_adapter';
  let factoryName =
    role === 'character'
      ? 'createJohnCharacter'
      : role === 'environment'
        ? 'createHouseEnvironment'
        : 'createAsset';

  if (/\bfunction\s+createJohnCharacter\b|\bconst\s+createJohnCharacter\b/.test(scriptModuleCode)) {
    extractionMode = 'exported_factory';
    factoryName = 'createJohnCharacter';
  } else if (/\bfunction\s+createHouseEnvironment\b|\bconst\s+createHouseEnvironment\b/.test(scriptModuleCode)) {
    extractionMode = 'exported_factory';
    factoryName = 'createHouseEnvironment';
  } else if (/\bfunction\s+createAsset\b|\bconst\s+createAsset\b/.test(scriptModuleCode)) {
    extractionMode = 'exported_factory';
    factoryName = 'createAsset';
  }

  // Real Node.js async/sync dry-run execution using actual Three.js to guarantee zero syntax/runtime errors and real geometry
  const dryRun = await executeImportedAssetModuleAsync(THREE, scriptModuleCode, {
    factoryName,
  });

  const stats = { ...dryRun.stats };
  const animations = [...dryRun.animations];
  const placementHints = { ...dryRun.placementHints };
  dryRun.dispose();

  const sourceFilename = input.sourceFilename || `${role}-source.html`;
  const baseName = input.name || title || sourceFilename.replace(/\.[^.]+$/, '') || `Imported ${role}`;
  const requestedId = input.id ? slugifyId(input.id) : slugifyId(baseName);
  const stableId = requestedId || `asset-${role}-${Date.now().toString(36)}`;
  const hash = createHash('sha256').update(rawSource).digest('hex').slice(0, 16);
  const now = new Date().toISOString();

  return {
    id: stableId,
    name: baseName.slice(0, 120),
    role,
    sourceFilename,
    sourceHtmlHash: hash,
    sourceSizeBytes: Buffer.byteLength(rawSource, 'utf8'),
    extractionMode,
    factoryName,
    scriptModuleCode,
    animations,
    placementHints,
    stats,
    warnings: externalSrcWarnings.length > 0 ? externalSrcWarnings : undefined,
    createdAt: now,
    updatedAt: now,
  };
}
