/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import type { ImportedAsset } from '../types/scene.ts';
import { extractAndVerifyHtmlAsset, normalizeCategoryRole, type ExtractHtmlAssetInput } from './htmlAssetExtractor.ts';
import { postgresAssetStore, initDatabase, isDatabaseConfigured } from './postgresAssetStore.ts';

const BUILTIN_CATEGORIES = ['character', 'environment', 'vehicle', 'prop'];

class HybridAssetStore {
  private memoryCache: Map<string, ImportedAsset> = new Map();
  private customCategories: Set<string> = new Set(BUILTIN_CATEGORIES);
  private initialized = false;
  private initPromise: Promise<void> | null = null;

  constructor() {
    void this.ensureInitialized();
  }

  public ensureInitialized(): Promise<void> {
    if (this.initialized) return Promise.resolve();
    if (!this.initPromise) {
      this.initPromise = (async () => {
        try {
          if (isDatabaseConfigured()) {
            await initDatabase();
            const dbAssets = await postgresAssetStore.getAllAssets(true);
            for (const asset of dbAssets) {
              this.memoryCache.set(asset.id, asset);
              this.customCategories.add(normalizeCategoryRole(asset.role));
            }
            console.log(`✅ HybridAssetStore loaded ${dbAssets.length} assets from PostgreSQL.`);
          }
        } catch (err) {
          console.warn('⚠️ HybridAssetStore initialization warning:', err);
        } finally {
          this.initialized = true;
        }
      })();
    }
    return this.initPromise;
  }

  public getCategories(): string[] {
    for (const asset of this.memoryCache.values()) {
      this.customCategories.add(normalizeCategoryRole(asset.role));
    }
    return Array.from(this.customCategories);
  }

  public ensureCategory(rawCategory: string): { category: string; created: boolean } {
    const normalized = normalizeCategoryRole(rawCategory);
    const existed = this.customCategories.has(normalized);
    this.customCategories.add(normalized);
    return { category: normalized, created: !existed };
  }

  public async getAllAssetsAsync(includeCode = false): Promise<ImportedAsset[]> {
    await this.ensureInitialized();
    if (isDatabaseConfigured()) {
      try {
        const dbAssets = await postgresAssetStore.getAllAssets(includeCode);
        for (const asset of dbAssets) {
          const existing = this.memoryCache.get(asset.id);
          this.memoryCache.set(asset.id, includeCode ? asset : { ...asset, scriptModuleCode: existing?.scriptModuleCode || '' });
          this.customCategories.add(normalizeCategoryRole(asset.role));
        }
      } catch (err) {
        console.warn('getAllAssetsAsync fallback to memory:', err);
      }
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
    await this.ensureInitialized();
    const cached = this.memoryCache.get(id);
    if (cached && cached.scriptModuleCode) {
      return cached;
    }
    if (isDatabaseConfigured()) {
      try {
        const dbAsset = await postgresAssetStore.getAsset(id);
        if (dbAsset) {
          this.memoryCache.set(id, dbAsset);
          this.customCategories.add(normalizeCategoryRole(dbAsset.role));
          return dbAsset;
        }
      } catch (err) {
        console.warn(`getAssetAsync error for ${id}:`, err);
      }
    }
    return cached;
  }

  public getAsset(id: string): ImportedAsset | undefined {
    return this.memoryCache.get(id);
  }

  public async importHtmlAssetAsync(input: ExtractHtmlAssetInput): Promise<ImportedAsset & { categoryCreated?: boolean }> {
    await this.ensureInitialized();
    const { category, created: categoryCreated } = this.ensureCategory(input.role);
    const extracted = await extractAndVerifyHtmlAsset({ ...input, role: category });
    const existing = this.memoryCache.get(extracted.id);
    const saved: ImportedAsset = {
      ...extracted,
      createdAt: existing?.createdAt || extracted.createdAt,
      updatedAt: new Date().toISOString(),
    };

    this.memoryCache.set(saved.id, saved);

    if (isDatabaseConfigured()) {
      try {
        await postgresAssetStore.saveExtractedAsset(saved);
      } catch (err) {
        console.error('Failed to persist imported asset to PostgreSQL:', err);
      }
    }

    return { ...saved, categoryCreated };
  }

  public async deleteAssetAsync(id: string): Promise<boolean> {
    const ok = this.memoryCache.delete(id);
    if (isDatabaseConfigured()) {
      try {
        const dbOk = await postgresAssetStore.deleteAsset(id);
        return ok || dbOk;
      } catch (err) {
        console.warn('deleteAssetAsync error:', err);
      }
    }
    return ok;
  }

  public deleteAsset(id: string): boolean {
    const ok = this.memoryCache.delete(id);
    if (isDatabaseConfigured()) {
      postgresAssetStore.deleteAsset(id).catch(() => {});
    }
    return ok;
  }
}

export const assetStore = new HybridAssetStore();
