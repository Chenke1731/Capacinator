import { Knex } from 'knex';
import fs from 'fs/promises';
import path from 'node:path';
import { DEFAULT_E2E_DB_DIR, E2E_DB_FILE, E2E_DB_DIR } from './knexfile.e2e.js';
import { getDb } from './index.js';
import { initializeAuditService } from '../services/audit/index.js';

let e2eDb: Knex | null = null;

/**
 * Initialize E2E test database
 * Creates a fresh SQLite database for E2E tests
 */
export async function initializeE2EDatabase(): Promise<Knex> {
  console.log('🧪 Initializing E2E test database...');

  // Safety: E2E initialization deletes the target file. Never allow it to
  // point outside the dedicated .e2e-data directory (e.g. a production DB).
  const resolvedDbFile = path.resolve(E2E_DB_FILE);
  const allowedRoot = path.resolve(DEFAULT_E2E_DB_DIR);
  if (!resolvedDbFile.startsWith(`${allowedRoot}${path.sep}`)) {
    throw new Error(
      `Refusing to initialize E2E database outside ${allowedRoot}: ${resolvedDbFile}`
    );
  }

  // Close existing connection if any
  if (e2eDb) {
    await e2eDb.destroy();
  }

  // Ensure E2E database directory exists
  try {
    await fs.mkdir(E2E_DB_DIR, { recursive: true });
  } catch (err: any) {
    if (err.code !== 'EEXIST') {
      console.error('❌ Failed to create E2E database directory:', err);
      throw err;
    }
  }

  // Delete existing E2E database file if it exists for a clean slate
  try {
    await fs.unlink(E2E_DB_FILE);
    console.log('🗑️ Removed existing E2E database file');
  } catch (err: any) {
    // File doesn't exist, that's fine
    if (err.code !== 'ENOENT') {
      console.warn('⚠️ Warning: Could not delete E2E database file:', err.message);
    }
  }

  // 沿用进程里已有的主连接（e2e 模式下 getDb() 用的就是本配置），不另建实例。
  // 2026-12-01：有服务在模块导入期就调过 getDb()（EmailService 的单例在导入时构造），那时
  // global.__E2E_DB__ 还没就位，于是进程里有两个 knex 实例。第二个平时不开连接，第一次被用到是
  // Excel 导入——从此同一进程两条连接写同一个 SQLite 文件，导入事务期间其余写入报
  // "database is locked"（并行时每轮 2~5 秒，偶发卡到 60 秒）。开发/正式模式只有一个实例，不受影响。
  // 上面删库文件时它还没有连接（连接按需创建），不会落在一个已打开的旧文件上。
  e2eDb = getDb();

  try {
    // Run migrations
    console.log('🔧 Running E2E database migrations...');
    await e2eDb.migrate.latest();
    
    // Run E2E specific seeds only - it includes all necessary data
    console.log('🌱 Seeding E2E test data...');
    await e2eDb.seed.run({ specific: 'e2e-test-data-consolidated.ts' });
    
    // Initialize audit service for E2E tests
    console.log('🔍 Initializing audit service for E2E...');
    initializeAuditService(e2eDb);
    
    // Set global E2E database for server to use
    (global as any).__E2E_DB__ = e2eDb;
    
    console.log('✅ E2E database initialized successfully');
    return e2eDb;
  } catch (error) {
    console.error('❌ Failed to initialize E2E database:', error);
    throw error;
  }
}

/**
 * Get E2E database instance
 */
export function getE2EDatabase(): Knex {
  if (!e2eDb) {
    throw new Error('E2E database not initialized. Call initializeE2EDatabase() first.');
  }
  return e2eDb;
}

/**
 * Cleanup E2E database
 * Closes connections and cleans up resources
 */
export async function cleanupE2EDatabase(): Promise<void> {
  console.log('🧹 Cleaning up E2E database...');
  
  if (e2eDb) {
    try {
      await e2eDb.destroy();
      e2eDb = null;
      // Clear global E2E database
      delete (global as any).__E2E_DB__;
      
      // Delete the E2E database file
      try {
        await fs.unlink(E2E_DB_FILE);
        console.log('🗑️ Removed E2E database file');
      } catch (err: any) {
        if (err.code !== 'ENOENT') {
          console.warn('⚠️ Warning: Could not delete E2E database file:', err.message);
        }
      }
      
      console.log('✅ E2E database cleaned up');
    } catch (error) {
      console.error('❌ Error cleaning up E2E database:', error);
    }
  }
}

/**
 * Reset E2E database to initial state
 * Useful between test suites
 */
export async function resetE2EDatabase(): Promise<void> {
  console.log('🔄 Resetting E2E database...');
  
  if (!e2eDb) {
    await initializeE2EDatabase();
    return;
  }

  try {
    // Rollback all migrations and re-run
    await e2eDb.migrate.rollback(undefined, true);
    await e2eDb.migrate.latest();
    
    // Re-seed data
    await e2eDb.seed.run({ specific: 'e2e-test-data-consolidated.ts' });
    
    console.log('✅ E2E database reset complete');
  } catch (error) {
    console.error('❌ Error resetting E2E database:', error);
    throw error;
  }
}