/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ImportedAsset } from '../types/scene.ts';
import { extractAndVerifyHtmlAsset, type ExtractHtmlAssetInput } from './htmlAssetExtractor.ts';
import { postgresAssetStore, initDatabase } from './postgresAssetStore.ts';

class HybridAssetStore {
  private memoryCache: Map<string, ImportedAsset> = new Map();
  private initialized = false;

  constructor() {
    this.initSync();
  }

  private async initSync() {
    try {
      await initDatabase();
      const dbAssets = await postgresAssetStore.getAllAssets(true);
      for (const asset of dbAssets) {
        this.memoryCache.set(asset.id, asset);
      }
      this.initialized = true;
      console.log(`✅ HybridAssetStore initialized with ${dbAssets.length} assets from Supabase PostgreSQL.`);
    } catch (err) {
      console.warn('⚠️ HybridAssetStore initialization warning:', err);
    }
  }

  public async getAllAssetsAsync(includeCode = false): Promise<ImportedAsset[]> {
    if (!this.initialized) {
      await this.initSync();
    }
    try {
      const dbAssets = await postgresAssetStore.getAllAssets(includeCode);
      for (const asset of dbAssets) {
        this.memoryCache.set(asset.id, asset);
      }
    } catch (err) {
      console.warn('getAllAssetsAsync fallback to memory:', err);
    }
    return Array.from(this.memoryCache.values()).map((asset) =>
      includeCode ? asset : { ...asset, scriptModuleCode: '' }
    );
  }

  public getAllAssets(includeCode = false): ImportedAsset[] {
    return Array.from(this.memoryCache.values()).map((asset) =>
      includeCode ? asset : { ...asset, scriptModuleCode: '' }
    );
  }

  public async getAssetAsync(id: string): Promise<ImportedAsset | undefined> {
    if (this.memoryCache.has(id)) {
      return this.memoryCache.get(id);
    }
    try {
      const dbAsset = await postgresAssetStore.getAsset(id);
      if (dbAsset) {
        this.memoryCache.set(id, dbAsset);
        return dbAsset;
      }
    } catch (err) {
      console.warn(`getAssetAsync error for ${id}:`, err);
    }
    return undefined;
  }

  public getAsset(id: string): ImportedAsset | undefined {
    return this.memoryCache.get(id);
  }

  public async importHtmlAssetAsync(input: ExtractHtmlAssetInput): Promise<ImportedAsset> {
    const extracted = extractAndVerifyHtmlAsset(input);
    const existing = this.memoryCache.get(extracted.id);
    const saved: ImportedAsset = {
      ...extracted,
      createdAt: existing?.createdAt || extracted.createdAt,
      updatedAt: new Date().toISOString(),
    };

    this.memoryCache.set(saved.id, saved);

    try {
      await postgresAssetStore.importHtmlAsset(input);
    } catch (err) {
      console.error('Failed to persist imported asset to Supabase PostgreSQL:', err);
    }

    return saved;
  }

  // Synchronous wrapper for existing code paths
  public importHtmlAsset(input: ExtractHtmlAssetInput): ImportedAsset {
    const extracted = extractAndVerifyHtmlAsset(input);
    const existing = this.memoryCache.get(extracted.id);
    const saved: ImportedAsset = {
      ...extracted,
      createdAt: existing?.createdAt || extracted.createdAt,
      updatedAt: new Date().toISOString(),
    };

    this.memoryCache.set(saved.id, saved);

    // Fire and forget async persistence to PostgreSQL
    postgresAssetStore.importHtmlAsset(input).catch((err) => {
      console.error('Background PostgreSQL asset save error:', err);
    });

    return saved;
  }

  public async deleteAssetAsync(id: string): Promise<boolean> {
    this.memoryCache.delete(id);
    try {
      return await postgresAssetStore.deleteAsset(id);
    } catch (err) {
      console.warn('deleteAssetAsync error:', err);
      return false;
    }
  }

  public deleteAsset(id: string): boolean {
    const ok = this.memoryCache.delete(id);
    postgresAssetStore.deleteAsset(id).catch(() => {});
    return ok;
  }
}

export const assetStore = new HybridAssetStore();
