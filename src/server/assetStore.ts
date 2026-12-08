/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import fs from 'fs';
import path from 'path';
import type { ImportedAsset } from '../types/scene.ts';
import { extractAndVerifyHtmlAsset, type ExtractHtmlAssetInput } from './htmlAssetExtractor.ts';

const DATA_DIR = path.resolve(process.cwd(), '.nch-data');
const ASSETS_FILE = path.join(DATA_DIR, 'assets.json');

class AssetStore {
  private assets: Map<string, ImportedAsset> = new Map();

  constructor() {
    this.loadFromDisk();
  }

  private loadFromDisk() {
    try {
      if (fs.existsSync(ASSETS_FILE)) {
        const raw = fs.readFileSync(ASSETS_FILE, 'utf-8');
        const parsed = JSON.parse(raw);
        if (Array.isArray(parsed)) {
          for (const item of parsed) {
            if (item && item.id && item.scriptModuleCode) {
              this.assets.set(item.id, item);
            }
          }
        }
      }
    } catch (err) {
      console.warn('AssetStore: Could not load persisted assets from disk:', err);
    }
  }

  private saveToDisk() {
    try {
      if (!fs.existsSync(DATA_DIR)) {
        fs.mkdirSync(DATA_DIR, { recursive: true });
      }
      const all = Array.from(this.assets.values());
      fs.writeFileSync(ASSETS_FILE, JSON.stringify(all, null, 2), 'utf-8');
    } catch {
      // Non-fatal in read-only environments
    }
  }

  public getAllAssets(includeCode = false): ImportedAsset[] {
    return Array.from(this.assets.values()).map((asset) =>
      includeCode ? asset : { ...asset, scriptModuleCode: '' }
    );
  }

  public getAsset(id: string): ImportedAsset | undefined {
    return this.assets.get(id);
  }

  public importHtmlAsset(input: ExtractHtmlAssetInput): ImportedAsset {
    const extracted = extractAndVerifyHtmlAsset(input);
    const existing = this.assets.get(extracted.id);
    const saved: ImportedAsset = {
      ...extracted,
      createdAt: existing?.createdAt || extracted.createdAt,
      updatedAt: new Date().toISOString(),
    };
    this.assets.set(saved.id, saved);
    this.saveToDisk();
    return saved;
  }

  public deleteAsset(id: string): boolean {
    const ok = this.assets.delete(id);
    if (ok) this.saveToDisk();
    return ok;
  }
}

export const assetStore = new AssetStore();
