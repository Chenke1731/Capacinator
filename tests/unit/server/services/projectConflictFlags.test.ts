import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import knexFactory from 'knex';
import path from 'path';
import fs from 'fs';
import { computeProjectConflictFlags, computeProjectConflicts } from '../../../../src/server/services/board/projectConflictFlags';

/**
 * U15 任务视图"有冲突"标志 + I33 明细（2026-11-24）。
 *
 * 契约：冲突**消费服务端统一计算结果**（person_utilization_view 的
 * Over-allocated 档，相对可用率口径）——某人**今天正在进行**的活跃分配所属人员超载
 * → 其涉及项目标 has_conflict，并带明细（谁 / 这个人被分了多少 / 本需求占多少）。
 * 前端只组织结果不重算。
 *
 * 边界钉：100% 恰好满载不算冲突（严格大于线，与视图判档一致）；非活跃分配不参与；
 * 分配已结束 / 未开始 / 比例为 0 不参与；低可用率 80/50=160% 相对超载要抓；
 * 旧表（project_assignments，V2 导入才会写）的行与基线切片同样计入；
 * 标志集合恒等于明细的键集。
 *
 * 场景切片与"和人员页同一组数字"的端到端核对在
 * tests/integration/api/board-feed.test.ts（要走请求头与真实路由）。
 */
const MIGRATIONS = path.join(process.cwd(), 'src/server/database/migrations');
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe('computeProjectConflicts / computeProjectConflictFlags (U15 有冲突视图 + I33 明细)', () => {
  let db: any;

  beforeAll(async () => {
    db = knexFactory({ client: 'better-sqlite3', connection: ':memory:', useNullAsDefault: true });
    const files = fs.readdirSync(MIGRATIONS).filter((f) => f.endsWith('.ts')).sort();
    for (const f of files) {
      // eslint-disable-next-line @typescript-eslint/no-require-imports
      const mod = require(path.join(MIGRATIONS, f)) as { up?: (k: unknown) => Promise<void> };
      if (mod.up) await mod.up(db);
    }

    await db('project_types').insert({ id: 'pt1', name: '软件' });
    await db('project_sub_types').insert({ id: 'pst1', project_type_id: 'pt1', name: '交付' });
    await db('roles').insert([
      { id: 'r1', name: '开发' },
      { id: 'r2', name: '测试' }
    ]);
    // 基线场景行：assignments_view 的场景那一半要 JOIN 到它；运行时分配都落在场景切片表
    await db('scenarios').insert({ id: 'baseline-0000-0000-0000-000000000000', name: '基线', scenario_type: 'baseline', status: 'active' });
    await db('projects').insert([
      { id: 'prj-a', name: '项目A', project_sub_type_id: 'pst1' },
      { id: 'prj-b', name: '项目B', project_sub_type_id: 'pst1' },
      { id: 'prj-c', name: '项目C', project_sub_type_id: 'pst1' },
      { id: 'prj-d', name: '项目D(无分配)', project_sub_type_id: 'pst1' },
      { id: 'prj-e', name: '项目E(分配已结束)', project_sub_type_id: 'pst1' },
      { id: 'prj-f', name: '项目F(分配未开始)', project_sub_type_id: 'pst1' },
      { id: 'prj-g', name: '项目G(占比0)', project_sub_type_id: 'pst1' },
      { id: 'prj-h', name: '项目H(两个角色)', project_sub_type_id: 'pst1' },
      { id: 'prj-s', name: '项目S(场景切片表)', project_sub_type_id: 'pst1' }
    ]);
    await db('people').insert([
      // p-over: 两项目各 60% = 120% → Over-allocated
      { id: 'p-over', name: '超载者', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 },
      // p-full: 单项目 100% = 恰好满载 → Fully-allocated,非冲突
      { id: 'p-full', name: '满载者', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 },
      // p-lowcap: 可用率 50%(已批准覆盖),分 80 + 20 + 20 = 120% → 相对 240% 超载
      { id: 'p-lowcap', name: '低可用超载', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 },
      // p-ok: 单项目 40% → 正常
      { id: 'p-ok', name: '正常者', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 },
      // p-paused: 分配已暂停(非 active)不参与
      { id: 'p-paused', name: '暂停分配者', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 },
      // p-scen: 单项目 120%(分配落在场景切片表) → Over-allocated
      { id: 'p-scen', name: '切片超载', default_availability_percentage: 100, default_hours_per_day: 8, is_active: 1 }
    ]);
    await db('person_availability_overrides').insert({
      person_id: 'p-lowcap', start_date: '2000-01-01', end_date: '2999-12-31', availability_percentage: 50, is_approved: 1
    });
    const ended = { start_date: isoDay(-90), end_date: isoDay(-30) };
    const future = { start_date: isoDay(30), end_date: isoDay(90) };
    await db('project_assignments').insert([
      { id: 'a1', project_id: 'prj-a', person_id: 'p-over', role_id: 'r1', allocation_percentage: 60, status: 'active' },
      { id: 'a2', project_id: 'prj-b', person_id: 'p-over', role_id: 'r1', allocation_percentage: 60, status: 'active' },
      { id: 'a3', project_id: 'prj-c', person_id: 'p-full', role_id: 'r1', allocation_percentage: 100, status: 'active' },
      { id: 'a4', project_id: 'prj-c', person_id: 'p-lowcap', role_id: 'r1', allocation_percentage: 80, status: 'active' },
      { id: 'a5', project_id: 'prj-c', person_id: 'p-ok', role_id: 'r1', allocation_percentage: 40, status: 'active' },
      { id: 'a6', project_id: 'prj-b', person_id: 'p-paused', role_id: 'r1', allocation_percentage: 50, status: 'paused' },
      { id: 'a7', project_id: 'prj-e', person_id: 'p-over', role_id: 'r1', allocation_percentage: 50, status: 'active', ...ended },
      { id: 'a8', project_id: 'prj-f', person_id: 'p-over', role_id: 'r1', allocation_percentage: 40, status: 'active', ...future },
      { id: 'a9', project_id: 'prj-g', person_id: 'p-over', role_id: 'r1', allocation_percentage: 0, status: 'active' },
      { id: 'a10', project_id: 'prj-h', person_id: 'p-lowcap', role_id: 'r1', allocation_percentage: 20, status: 'active' },
      { id: 'a11', project_id: 'prj-h', person_id: 'p-lowcap', role_id: 'r2', allocation_percentage: 20, status: 'active' }
    ]);
    // 场景切片表那一半（运行时分配的真实落点；上面旧表的行只有 V2 导入才会写）
    await db('scenario_project_assignments').insert([
      { id: 's1', scenario_id: 'baseline-0000-0000-0000-000000000000', project_id: 'prj-s', person_id: 'p-scen', role_id: 'r1', allocation_percentage: 120, status: 'active', is_primary: 0, version: 1 }
    ]);
  }, 120000);

  afterAll(async () => {
    await db.destroy();
  });

  test('夹具前提: 三个判档与预期一致(超载 / 恰满载 / 低可用超载)', async () => {
    const rows = await db('person_utilization_view').select('person_id', 'total_allocation_percentage', 'utilization_status');
    const byId = Object.fromEntries(rows.map((r: any) => [r.person_id, r]));
    expect(byId['p-over']).toMatchObject({ total_allocation_percentage: 120, utilization_status: 'Over-allocated' });
    expect(byId['p-full']).toMatchObject({ total_allocation_percentage: 100, utilization_status: 'Fully-allocated' });
    expect(byId['p-lowcap']).toMatchObject({ total_allocation_percentage: 120, utilization_status: 'Over-allocated' });
    expect(byId['p-paused'].utilization_status).toBe('Available');
    expect(byId['p-scen']).toMatchObject({ total_allocation_percentage: 120, utilization_status: 'Over-allocated' });
  });

  test('只有"今天正在进行且占比大于 0"的分配让需求标冲突', async () => {
    const flags = await computeProjectConflictFlags(db);
    expect([...flags].sort()).toEqual(['prj-a', 'prj-b', 'prj-c', 'prj-h', 'prj-s']);
    // prj-c 因 p-lowcap(160%) 立案,不是因为恰好满载的 p-full
    // prj-e(已结束) / prj-f(未开始) / prj-g(占比 0) / prj-d(无分配) 不标
  });

  test('明细: 谁 / 这个人被分了多少与可用多少 / 本需求占多少', async () => {
    const conflicts = await computeProjectConflicts(db);
    expect(conflicts.get('prj-b')).toEqual([
      { person_id: 'p-over', person_name: '超载者', role_names: '开发', allocation_pct: 60, person_total_pct: 120, availability_pct: 100 }
    ]);
    // 暂停分配的人不在明细里
    expect(conflicts.get('prj-b')?.map((p) => p.person_id)).not.toContain('p-paused');
    // 同一需求两个角色的占比相加,角色名都带上
    const h = conflicts.get('prj-h');
    expect(h).toHaveLength(1);
    expect(h?.[0]).toMatchObject({ person_id: 'p-lowcap', allocation_pct: 40, person_total_pct: 120, availability_pct: 50 });
    expect(String(h?.[0].role_names).split(',').sort()).toEqual(['开发', '测试']);
  });

  test('一条需求上只有真正超载的人进明细(恰好满载 / 正常的人不进)', async () => {
    const conflicts = await computeProjectConflicts(db);
    // prj-c 上有 p-full(100%)、p-lowcap(240%)、p-ok(40%) 三人,只有 p-lowcap 超载
    expect(conflicts.get('prj-c')?.map((p) => p.person_id)).toEqual(['p-lowcap']);
    expect(conflicts.get('prj-c')?.[0]).toMatchObject({ allocation_pct: 80, person_total_pct: 120, availability_pct: 50 });
  });

  test('标志集合恒等于明细的键集;没有冲突的需求不在结果里', async () => {
    const conflicts = await computeProjectConflicts(db);
    const flags = await computeProjectConflictFlags(db);
    expect([...flags].sort()).toEqual([...conflicts.keys()].sort());
    for (const id of ['prj-d', 'prj-e', 'prj-f', 'prj-g']) expect(conflicts.has(id)).toBe(false);
    for (const people of conflicts.values()) {
      expect(people.length).toBeGreaterThan(0);
      for (const person of people) expect(person.allocation_pct).toBeGreaterThan(0);
    }
  });

  test('分配落在场景切片表的需求同样进明细(旧表只是导入遗留)', async () => {
    const conflicts = await computeProjectConflicts(db);
    expect(conflicts.get('prj-s')).toEqual([
      { person_id: 'p-scen', person_name: '切片超载', role_names: '开发', allocation_pct: 120, person_total_pct: 120, availability_pct: 100 }
    ]);
  });

  test('选定的场景里没有分配 → 没有冲突', async () => {
    const conflicts = await computeProjectConflicts(db, 'empty-branch');
    expect(conflicts.size).toBe(0);
  });
});
