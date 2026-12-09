/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import pkg from 'pg';
const { Pool } = pkg;
import type { ImportedAsset, SceneSpec } from '../types/scene.ts';
import { extractAndVerifyHtmlAsset, type ExtractHtmlAssetInput } from './htmlAssetExtractor.ts';

function createConfiguredPool() {
  const connectionString = process.env.DATABASE_URL?.trim();
  if (!connectionString) return null;
  const isLocal = /localhost|127\.0\.0\.1/i.test(connectionString);
  return new Pool({
    connectionString,
    ssl: isLocal ? false : { rejectUnauthorized: false },
    max: 10,
    idleTimeoutMillis: 30000,
  });
}

let pool = createConfiguredPool();
let dbInitialized = false;

export function isDatabaseConfigured(): boolean {
  return Boolean(process.env.DATABASE_URL?.trim());
}

export async function initDatabase(): Promise<boolean> {
  if (!pool) {
    pool = createConfiguredPool();
  }
  if (!pool) {
    return false;
  }
  if (dbInitialized) return true;

  try {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS nch_assets (
          id VARCHAR(255) PRIMARY KEY,
          name TEXT NOT NULL,
          role VARCHAR(50) NOT NULL,
          source_filename TEXT,
          source_html_hash VARCHAR(64),
          source_size_bytes BIGINT DEFAULT 0,
          script_module_code TEXT NOT NULL,
          factory_name VARCHAR(255) NOT NULL,
          extraction_mode VARCHAR(50) NOT NULL,
          stats JSONB NOT NULL,
          animations JSONB NOT NULL,
          placement_hints JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);

      await client.query(`
        ALTER TABLE nch_assets
          ADD COLUMN IF NOT EXISTS source_html_hash VARCHAR(64),
          ADD COLUMN IF NOT EXISTS source_size_bytes BIGINT DEFAULT 0;
      `);

      await client.query(`
        CREATE TABLE IF NOT EXISTS nch_scenes (
          id VARCHAR(255) PRIMARY KEY,
          title TEXT NOT NULL,
          description TEXT,
          duration REAL NOT NULL,
          fps INTEGER NOT NULL,
          environment VARCHAR(50) NOT NULL,
          character_asset VARCHAR(255),
          environment_asset VARCHAR(255),
          spec JSONB NOT NULL,
          created_at TIMESTAMPTZ DEFAULT NOW(),
          updated_at TIMESTAMPTZ DEFAULT NOW()
        );
      `);
      dbInitialized = true;
      console.log('✅ Connected to PostgreSQL (DATABASE_URL) and initialized NCH schema.');
      return true;
    } finally {
      client.release();
    }
  } catch (err) {
    console.warn('⚠️ PostgreSQL connection warning (falling back to in-memory cache):', err);
    return false;
  }
}

class PostgresAssetStore {
  public async getAllAssets(includeCode = false): Promise<ImportedAsset[]> {
    const ready = await initDatabase();
    if (!ready || !pool) return [];
    try {
      const cols = includeCode
        ? '*'
        : 'id, name, role, source_filename, source_html_hash, source_size_bytes, factory_name, extraction_mode, stats, animations, placement_hints, created_at, updated_at';
      const res = await pool.query(`SELECT ${cols} FROM nch_assets ORDER BY created_at DESC`);
      return res.rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role,
        sourceFilename: row.source_filename || 'unknown.html',
        sourceHtmlHash: row.source_html_hash || 'db-hash',
        sourceSizeBytes: Number(row.source_size_bytes) || 0,
        scriptModuleCode: includeCode ? row.script_module_code || '' : '',
        factoryName: row.factory_name,
        extractionMode: row.extraction_mode,
        stats: row.stats,
        animations: row.animations,
        placementHints: row.placement_hints,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      }));
    } catch (err) {
      console.warn('PostgresAssetStore getAllAssets error:', err);
      return [];
    }
  }

  public async getAsset(id: string): Promise<ImportedAsset | undefined> {
    const ready = await initDatabase();
    if (!ready || !pool) return undefined;
    try {
      const res = await pool.query('SELECT * FROM nch_assets WHERE id = $1', [id]);
      if (res.rows.length === 0) return undefined;
      const row = res.rows[0];
      return {
        id: row.id,
        name: row.name,
        role: row.role,
        sourceFilename: row.source_filename || 'unknown.html',
        sourceHtmlHash: row.source_html_hash || 'db-hash',
        sourceSizeBytes: Number(row.source_size_bytes) || 0,
        scriptModuleCode: row.script_module_code,
        factoryName: row.factory_name,
        extractionMode: row.extraction_mode,
        stats: row.stats,
        animations: row.animations,
        placementHints: row.placement_hints,
        createdAt: row.created_at instanceof Date ? row.created_at.toISOString() : String(row.created_at),
        updatedAt: row.updated_at instanceof Date ? row.updated_at.toISOString() : String(row.updated_at),
      };
    } catch (err) {
      console.warn('PostgresAssetStore getAsset error:', err);
      return undefined;
    }
  }

  public async saveExtractedAsset(extracted: ImportedAsset): Promise<ImportedAsset> {
    const ready = await initDatabase();
    if (!ready || !pool) return extracted;
    const now = new Date().toISOString();

    await pool.query(
      `INSERT INTO nch_assets (id, name, role, source_filename, source_html_hash, source_size_bytes, script_module_code, factory_name, extraction_mode, stats, animations, placement_hints, created_at, updated_at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11, $12, $13, $14)
       ON CONFLICT (id) DO UPDATE SET
         name = EXCLUDED.name,
         role = EXCLUDED.role,
         source_filename = EXCLUDED.source_filename,
         source_html_hash = EXCLUDED.source_html_hash,
         source_size_bytes = EXCLUDED.source_size_bytes,
         script_module_code = EXCLUDED.script_module_code,
         factory_name = EXCLUDED.factory_name,
         extraction_mode = EXCLUDED.extraction_mode,
         stats = EXCLUDED.stats,
         animations = EXCLUDED.animations,
         placement_hints = EXCLUDED.placement_hints,
         updated_at = EXCLUDED.updated_at`,
      [
        extracted.id,
        extracted.name,
        extracted.role,
        extracted.sourceFilename || null,
        extracted.sourceHtmlHash || 'hash',
        extracted.sourceSizeBytes || 0,
        extracted.scriptModuleCode,
        extracted.factoryName,
        extracted.extractionMode,
        JSON.stringify(extracted.stats),
        JSON.stringify(extracted.animations),
        JSON.stringify(extracted.placementHints || {}),
        extracted.createdAt || now,
        now,
      ]
    );

    return (await this.getAsset(extracted.id)) || { ...extracted, updatedAt: now };
  }

  public async importHtmlAsset(input: ExtractHtmlAssetInput): Promise<ImportedAsset> {
    const extracted = await extractAndVerifyHtmlAsset(input);
    return this.saveExtractedAsset(extracted);
  }

  public async deleteAsset(id: string): Promise<boolean> {
    const ready = await initDatabase();
    if (!ready || !pool) return false;
    try {
      const res = await pool.query('DELETE FROM nch_assets WHERE id = $1', [id]);
      return (res.rowCount || 0) > 0;
    } catch (err) {
      console.warn('PostgresAssetStore deleteAsset error:', err);
      return false;
    }
  }

  public async getAllScenes(): Promise<SceneSpec[]> {
    const ready = await initDatabase();
    if (!ready || !pool) return [];
    try {
      const res = await pool.query('SELECT spec FROM nch_scenes ORDER BY updated_at DESC');
      return res.rows.map((r) => r.spec as SceneSpec).filter((s) => s && s.id);
    } catch (err) {
      console.warn('PostgresAssetStore getAllScenes error:', err);
      return [];
    }
  }

  public async saveScene(scene: SceneSpec): Promise<void> {
    const ready = await initDatabase();
    if (!ready || !pool) return;
    try {
      await pool.query(
        `INSERT INTO nch_scenes (id, title, description, duration, fps, environment, character_asset, environment_asset, spec, created_at, updated_at)
         VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11)
         ON CONFLICT (id) DO UPDATE SET
           title = EXCLUDED.title,
           description = EXCLUDED.description,
           duration = EXCLUDED.duration,
           fps = EXCLUDED.fps,
           environment = EXCLUDED.environment,
           character_asset = EXCLUDED.character_asset,
           environment_asset = EXCLUDED.environment_asset,
           spec = EXCLUDED.spec,
           updated_at = EXCLUDED.updated_at`,
        [
          scene.id,
          scene.title,
          scene.description,
          scene.duration,
          scene.fps,
          scene.environment,
          scene.characterAsset || null,
          scene.environmentAsset || null,
          JSON.stringify(scene),
          scene.createdAt || new Date().toISOString(),
          scene.updatedAt || new Date().toISOString(),
        ]
      );
    } catch (err) {
      console.warn('PostgresAssetStore saveScene error:', err);
    }
  }

  public async deleteScene(id: string): Promise<void> {
    const ready = await initDatabase();
    if (!ready || !pool) return;
    try {
      await pool.query('DELETE FROM nch_scenes WHERE id = $1', [id]);
    } catch (err) {
      console.warn('PostgresAssetStore deleteScene error:', err);
    }
  }
}

export const postgresAssetStore = new PostgresAssetStore();
