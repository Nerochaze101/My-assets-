/**
 * @license
 * SPDX-License-Identifier: Apache-2.0
 */

import pkg from 'pg';
const { Pool } = pkg;
import type { ImportedAsset, SceneSpec } from '../types/scene.ts';
import { extractAndVerifyHtmlAsset, type ExtractHtmlAssetInput } from './htmlAssetExtractor.ts';

const connectionString = process.env.DATABASE_URL;

if (!connectionString) {
  console.warn('⚠️ DATABASE_URL environment variable is not set. Database persistence will be disabled or fall back.');
}

const pool = new Pool({
  connectionString: connectionString || 'postgresql://localhost:5432/postgres',
  ssl: { rejectUnauthorized: false },
  max: 10,
  idleTimeoutMillis: 30000,
});

let dbInitialized = false;

export async function initDatabase() {
  if (dbInitialized) return;
  try {
    const client = await pool.connect();
    try {
      await client.query(`
        CREATE TABLE IF NOT EXISTS nch_assets (
          id VARCHAR(255) PRIMARY KEY,
          name TEXT NOT NULL,
          role VARCHAR(50) NOT NULL,
          source_filename TEXT,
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
      console.log('✅ Connected to Supabase PostgreSQL database and initialized NCH schema.');
    } finally {
      client.release();
    }
  } catch (err) {
    console.warn('⚠️ Supabase PostgreSQL connection warning (will retry on operations):', err);
  }
}

class PostgresAssetStore {
  public async getAllAssets(includeCode = false): Promise<ImportedAsset[]> {
    await initDatabase();
    try {
      const res = await pool.query('SELECT * FROM nch_assets ORDER BY created_at DESC');
      return res.rows.map((row) => ({
        id: row.id,
        name: row.name,
        role: row.role as any,
        sourceFilename: row.source_filename || 'unknown.html',
        sourceHtmlHash: row.source_html_hash || 'db-hash',
        sourceSizeBytes: row.source_size_bytes || 0,
        scriptModuleCode: includeCode ? row.script_module_code : '',
        factoryName: row.factory_name,
        extractionMode: row.extraction_mode as any,
        stats: row.stats,
        animations: row.animations,
        placementHints: row.placement_hints,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      }));
    } catch (err) {
      console.warn('PostgresAssetStore getAllAssets error:', err);
      return [];
    }
  }

  public async getAsset(id: string): Promise<ImportedAsset | undefined> {
    await initDatabase();
    try {
      const res = await pool.query('SELECT * FROM nch_assets WHERE id = $1', [id]);
      if (res.rows.length === 0) return undefined;
      const row = res.rows[0];
      return {
        id: row.id,
        name: row.name,
        role: row.role as any,
        sourceFilename: row.source_filename || 'unknown.html',
        sourceHtmlHash: row.source_html_hash || 'db-hash',
        sourceSizeBytes: row.source_size_bytes || 0,
        scriptModuleCode: row.script_module_code,
        factoryName: row.factory_name,
        extractionMode: row.extraction_mode as any,
        stats: row.stats,
        animations: row.animations,
        placementHints: row.placement_hints,
        createdAt: row.created_at,
        updatedAt: row.updated_at,
      };
    } catch (err) {
      console.warn('PostgresAssetStore getAsset error:', err);
      return undefined;
    }
  }

  public async importHtmlAsset(input: ExtractHtmlAssetInput): Promise<ImportedAsset> {
    await initDatabase();
    const extracted = extractAndVerifyHtmlAsset(input);
    const now = new Date().toISOString();

    try {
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
          JSON.stringify(extracted.placementHints),
          extracted.createdAt || now,
          now,
        ]
      );
    } catch (err) {
      console.error('PostgresAssetStore importHtmlAsset DB error:', err);
      throw err;
    }

    return (await this.getAsset(extracted.id)) || { ...extracted, updatedAt: now };
  }

  public async deleteAsset(id: string): Promise<boolean> {
    await initDatabase();
    try {
      const res = await pool.query('DELETE FROM nch_assets WHERE id = $1', [id]);
      return (res.rowCount || 0) > 0;
    } catch (err) {
      console.warn('PostgresAssetStore deleteAsset error:', err);
      return false;
    }
  }
}

export const postgresAssetStore = new PostgresAssetStore();
