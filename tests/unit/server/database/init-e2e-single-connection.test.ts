import { mkdirSync, rmSync } from 'node:fs';
import path from 'node:path';
import { describe, it, expect, beforeAll, afterAll, jest } from '@jest/globals';

/**
 * e2e 模式下服务端进程只能有一个 knex 实例（2026-12-01 全量验证实录）。
 *
 * EmailService 的单例在模块导入期就调 getDb()，那时 global.__E2E_DB__ 还没就位；init-e2e 此前
 * 另建一个实例，于是同一进程两个池写同一个 SQLite 文件。第二个池平时不开连接（按需创建），
 * 第一次被用到是 Excel 导入——从此导入事务期间其余写入报 "database is locked"
 * （并行时每轮 2~5 秒，偶发卡到 60 秒，连带六七条用例的前置/清理超时）。
 * 开发/正式模式只有一个实例，不受影响。
 *
 * 这里在 e2e 模式下先调 getDb()（模拟导入期那次调用），再跑 initializeE2EDatabase()，
 * 断言拿到的是同一个实例、全局句柄指向它、配置指向同一个文件。
 * 迁移与种子打桩：Jest 里 knex 的加载器读不了 .ts 迁移，而且本用例只验"用哪个实例"。
 * 变异自证：把 init-e2e 改回 `knex(e2eConfig)`，第一条 toBe 必红。
 */
describe('e2e init adopts the existing main connection', () => {
  const OLD_NODE_ENV = process.env.NODE_ENV;
  const OLD_DB_PATH = process.env.E2E_DB_PATH;
  let dbFile: string;
  let cleanup: (() => Promise<void>) | undefined;

  beforeAll(() => {
    mkdirSync(path.resolve('.e2e-data'), { recursive: true });
    dbFile = path.resolve('.e2e-data', `jest-init-e2e-${process.pid}-${Date.now()}.db`);
    process.env.E2E_DB_PATH = dbFile;
    process.env.NODE_ENV = 'e2e';
  });

  afterAll(async () => {
    await cleanup?.().catch(() => {});
    process.env.NODE_ENV = OLD_NODE_ENV;
    if (OLD_DB_PATH === undefined) delete process.env.E2E_DB_PATH;
    else process.env.E2E_DB_PATH = OLD_DB_PATH;
    rmSync(dbFile, { force: true });
  });

  it('initializeE2EDatabase() returns the instance getDb() already handed out', async () => {
    let getDb: () => any;
    let init: () => Promise<any>;
    let cleanupFn: () => Promise<void>;
    jest.isolateModules(() => {
      ({ getDb } = require('../../../../src/server/database/index'));
      ({ initializeE2EDatabase: init, cleanupE2EDatabase: cleanupFn } = require('../../../../src/server/database/init-e2e'));
    });
    cleanup = cleanupFn;

    const early = getDb(); // 导入期那次调用
    expect((global as any).__E2E_DB__).toBeUndefined();
    expect(early.client.connectionSettings.filename).toBe(dbFile);
    jest.spyOn(early.migrate.constructor.prototype, 'latest').mockResolvedValue([[], []] as any);
    jest.spyOn(early.seed.constructor.prototype, 'run').mockResolvedValue([['e2e-test-data-consolidated.ts']] as any);

    const e2eDb = await init();

    expect(e2eDb).toBe(early);
    expect((global as any).__E2E_DB__).toBe(early);
    expect(getDb()).toBe(early);
  });
});
