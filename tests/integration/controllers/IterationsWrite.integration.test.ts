import { describe, test, expect, beforeAll, afterAll, beforeEach } from '@jest/globals';
import knexFactory from 'knex';
import { IterationsController } from '../../../src/server/api/controllers/IterationsController.js';
import { up as up080, down as down080 } from '../../../src/server/database/migrations/080_iterations_project_milestones_retro';

/**
 * 迭代写路径（设计 4.2/4.4/4.6）：真 SQLite 语义。
 * 覆盖：创建带项目与关键日期、复盘的写入与清空、关键日期三态、
 * PUT 按合并后的值校验（只改开始日期）、改名查重、删除同事务清关键日期、
 * 迁移 080 的回退不清空 projects.iteration_id。
 */

const DDL = [
  `CREATE TABLE iterations (
    id TEXT PRIMARY KEY, name TEXT NOT NULL, start_date TEXT NOT NULL, end_date TEXT NOT NULL,
    project_name TEXT, retro_date TEXT, retro_summary TEXT,
    created_at DATETIME, updated_at DATETIME
  )`,
  `CREATE TABLE projects (
    id TEXT PRIMARY KEY, name TEXT, iteration_id TEXT REFERENCES iterations(id) ON DELETE SET NULL,
    lifecycle_state TEXT, priority INTEGER, parent_id TEXT
  )`,
  `CREATE TABLE iteration_milestones (
    id TEXT PRIMARY KEY, iteration_id TEXT NOT NULL REFERENCES iterations(id) ON DELETE CASCADE,
    label TEXT NOT NULL, date TEXT NOT NULL, position INTEGER NOT NULL DEFAULT 0,
    created_at DATETIME, updated_at DATETIME
  )`,
];

const mkRes = () => {
  const res: any = {
    statusCode: 200,
    body: null,
    _done: false,
    status(code: number) { res.statusCode = code; return res; },
    json(body: any) { res.body = body; res._done = true; return res; },
  };
  return res;
};

const call = async (controller: any, method: string, req: any) => {
  const res = mkRes();
  await Promise.resolve((controller[method] as any)({ headers: {}, ...req }, res)).catch((e: any) => {
    throw new Error(`${method} failed: ${e?.message}`);
  });
  for (let i = 0; i < 500 && !res._done; i++) await new Promise((r) => setImmediate(r));
  return res;
};

describe('IterationsController 写路径（真 sqlite）', () => {
  let db: any;
  let controller: IterationsController;

  beforeAll(async () => {
    db = knexFactory({ client: 'better-sqlite3', connection: ':memory:', useNullAsDefault: true });
    await db.raw('PRAGMA foreign_keys = ON');
    for (const stmt of DDL) await db.raw(stmt);
  });

  afterAll(async () => {
    await db.destroy();
  });

  beforeEach(async () => {
    await db('iteration_milestones').del();
    await db('iterations').del();
    await db('projects').del();
    controller = new IterationsController();
    (controller as any).db = db;
  });

  const create = (body: any) => call(controller, 'create', { body });
  const update = (id: string, body: any) => call(controller, 'update', { params: { id }, body });
  const remove = (id: string) => call(controller, 'remove', { params: { id } });
  const seed = async (over: any = {}) => {
    const row = {
      id: 'it-a', name: '门户项目11月迭代', start_date: '2026-11-01', end_date: '2026-11-30',
      project_name: null, retro_date: null, retro_summary: null,
      created_at: new Date(), updated_at: new Date(), ...over,
    };
    await db('iterations').insert(row);
    return row;
  };

  test('创建：带所属项目和关键日期，按日期排序返回，position 按数组顺序', async () => {
    const res = await create({
      name: '门户项目12月迭代', start_date: '2026-12-01', end_date: '2026-12-31',
      project_name: '门户项目',
      milestones: [{ label: '提测', date: '2026-12-18' }, { label: '立项评审', date: '2026-12-02' }],
    });
    expect(res.statusCode).toBe(201);
    expect(res.body.data.project_name).toBe('门户项目');
    expect(res.body.data.milestones.map((m: any) => m.label)).toEqual(['立项评审', '提测']);
    const rows = await db('iteration_milestones').orderBy('position');
    expect(rows.map((r: any) => r.label)).toEqual(['提测', '立项评审']);
    expect(rows.map((r: any) => r.position)).toEqual([0, 1]);
  });

  test('创建：同名（不区分大小写）返回 409', async () => {
    await seed({ id: 'it-x', name: 'Alpha' });
    const res = await create({ name: 'alpha', start_date: '2026-12-01', end_date: '2026-12-31' });
    expect(res.statusCode).toBe(409);
  });

  test('创建：关键日期落在窗口外 → 400，明细指出是哪一条', async () => {
    const res = await create({
      name: '窗口外', start_date: '2026-12-01', end_date: '2026-12-31',
      milestones: [{ label: '提测', date: '2026-11-30' }],
    });
    expect(res.statusCode).toBe(400);
    expect(res.body.details).toEqual([{ field: 'milestones[0].date', reason: 'date_out_of_window' }]);
  });

  test('PUT 只改开始日期：按合并后的值拦住"结束早于开始"', async () => {
    await seed();
    const res = await update('it-a', { start_date: '2026-12-05' });
    expect(res.statusCode).toBe(400);
    expect(res.body.details).toEqual([{ field: 'end_date', reason: 'start_after_end' }]);
    const row = await db('iterations').where({ id: 'it-a' }).first();
    expect(row.start_date).toBe('2026-11-01');
  });

  test('PUT 改名：撞到别人的名字 409；只改大小写自己 200', async () => {
    await seed();
    await seed({ id: 'it-b', name: '另一个迭代', start_date: '2026-12-01', end_date: '2026-12-31' });
    const dup = await update('it-a', { name: '另一个迭代' });
    expect(dup.statusCode).toBe(409);
    const own = await update('it-a', { name: '门户项目11月迭代' });
    expect(own.statusCode).toBe(200);
  });

  test('关键日期三态：不带不动；[] 清空；数组替换', async () => {
    await seed();
    const first = await update('it-a', { milestones: [{ label: '提测', date: '2026-11-20' }] });
    expect(first.statusCode).toBe(200);
    expect(first.body.data.milestones).toHaveLength(1);

    const kept = await update('it-a', { name: '门户项目11月迭代（改）' });
    expect(kept.body.data.milestones).toHaveLength(1);

    const replaced = await update('it-a', { milestones: [{ label: '评审', date: '2026-11-28' }] });
    expect(replaced.body.data.milestones.map((m: any) => m.label)).toEqual(['评审']);

    const cleared = await update('it-a', { milestones: [] });
    expect(cleared.body.data.milestones).toEqual([]);
    expect(await db('iteration_milestones').count('* as n').first()).toMatchObject({ n: 0 });
  });

  test('复盘：写入后可读出，null 清空', async () => {
    await seed();
    const set = await update('it-a', { retro_date: '2026-12-03', retro_summary: '按期交付\n下次提测提前' });
    expect(set.statusCode).toBe(200);
    expect(set.body.data.retro_date).toBe('2026-12-03');
    expect(set.body.data.retro_summary).toContain('按期交付');

    const cleared = await update('it-a', { retro_date: null, retro_summary: null });
    expect(cleared.body.data.retro_date).toBeNull();
    expect(cleared.body.data.retro_summary).toBeNull();
  });

  test('删除：同一事务清掉关键日期；仍有事项挂靠时拒绝', async () => {
    await seed();
    await db('iteration_milestones').insert({
      id: 'ms-1', iteration_id: 'it-a', label: '提测', date: '2026-11-20', position: 0,
      created_at: new Date(), updated_at: new Date(),
    });
    const ok = await remove('it-a');
    expect(ok.statusCode).toBe(200);
    expect(await db('iteration_milestones').count('* as n').first()).toMatchObject({ n: 0 });

    await seed({ id: 'it-c' });
    await db('projects').insert({ id: 'p1', name: '挂着的需求', iteration_id: 'it-c' });
    const blocked = await remove('it-c');
    expect(blocked.statusCode).toBe(400);
  });

  test('GET：返回 project_name、关键日期与复盘字段', async () => {
    await seed({ project_name: '门户项目', retro_date: '2026-12-03', retro_summary: '总结' });
    await db('iteration_milestones').insert({
      id: 'ms-1', iteration_id: 'it-a', label: '提测', date: '2026-11-20', position: 0,
      created_at: new Date(), updated_at: new Date(),
    });
    // getAll 还依赖这些表（统计用），补最小结构
    for (const stmt of [
      `CREATE TABLE IF NOT EXISTS project_estimations (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, estimated_loc REAL, loc_rate_per_pm REAL, estimated_pm REAL, created_at DATETIME)`,
      `CREATE TABLE IF NOT EXISTS project_design_estimations (id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT, se_estimate_pm REAL, mde_estimate_pm REAL, created_at DATETIME)`,
      `CREATE TABLE IF NOT EXISTS roles (id TEXT PRIMARY KEY, name TEXT)`,
      `CREATE TABLE IF NOT EXISTS people (id TEXT PRIMARY KEY, name TEXT)`,
      `CREATE VIEW IF NOT EXISTS assignments_view AS SELECT 1 AS project_id, 1 AS role_id, 1 AS person_id, 'active' AS status, 0 AS allocation_percentage WHERE 0`,
    ]) await db.raw(stmt);
    const res = await call(controller, 'getAll', {});
    expect(res.statusCode).toBe(200);
    const row = res.body.data.find((r: any) => r.id === 'it-a');
    expect(row.project_name).toBe('门户项目');
    expect(row.retro_summary).toBe('总结');
    expect(row.milestones).toEqual([{ id: 'ms-1', label: '提测', date: '2026-11-20' }]);
  });
});

describe('迁移 080 回退', () => {
  test('up 加列建表；down 去列删表，且 projects.iteration_id 不被清空', async () => {
    const db = knexFactory({ client: 'better-sqlite3', connection: ':memory:', useNullAsDefault: true });
    await db.raw('PRAGMA foreign_keys = ON');
    await db.raw(`CREATE TABLE iterations (
      id TEXT PRIMARY KEY, name TEXT, start_date TEXT, end_date TEXT,
      created_at DATETIME, updated_at DATETIME
    )`);
    await db.raw(`CREATE TABLE projects (
      id TEXT PRIMARY KEY, name TEXT, iteration_id TEXT REFERENCES iterations(id) ON DELETE SET NULL
    )`);
    await db('iterations').insert({ id: 'it-1', name: '窗口', start_date: '2026-11-01', end_date: '2026-11-30' });
    await db('projects').insert({ id: 'p-1', name: '需求', iteration_id: 'it-1' });

    await up080(db);
    const cols = async () => (await db.raw(`PRAGMA table_info(iterations)`)).map((c: any) => c.name);
    expect(await cols()).toEqual(expect.arrayContaining(['project_name', 'retro_date', 'retro_summary']));
    await db('iteration_milestones').insert({
      id: 'ms-1', iteration_id: 'it-1', label: '提测', date: '2026-11-20', position: 0,
      created_at: new Date(), updated_at: new Date(),
    });

    await down080(db);
    expect(await cols()).not.toEqual(expect.arrayContaining(['project_name', 'retro_date', 'retro_summary']));
    const tables = (await db.raw(`SELECT name FROM sqlite_master WHERE type='table'`)).map((t: any) => t.name);
    expect(tables).not.toContain('iteration_milestones');
    // 回退的关键断言：段的重建路径会触发"删时置空"，原生去列不会
    expect((await db('projects').where({ id: 'p-1' }).first()).iteration_id).toBe('it-1');
    await db.destroy();
  });
});
