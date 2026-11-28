import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import knexFactory from 'knex';

import {
  LifecycleService,
  LifecycleError,
  LIFECYCLE_STATES
} from '../../../../src/server/services/lifecycle/LifecycleService';

/**
 * Real in-memory SQLite so transactions and side effects are exercised
 * end-to-end (guard matrix, 排序即建池, 退回三动作, 裁决取消全释放).
 */
describe('LifecycleService (in-memory SQLite)', () => {
  let db: any;
  let service: LifecycleService;
  const DEV_ROLE = 'role-dev';
  const SE_ROLE = 'role-se';

  beforeAll(async () => {
    db = knexFactory({ client: 'better-sqlite3', connection: ':memory:' });
    // better-sqlite3's raw() rejects multi-statement strings — one per call
    const ddl = [
      `CREATE TABLE projects (
        id TEXT PRIMARY KEY, name TEXT, lifecycle_state TEXT,
        external_number TEXT, iteration_label TEXT, iteration_id TEXT,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE roles (id TEXT PRIMARY KEY, name TEXT)`,
      `CREATE TABLE iterations (id TEXT PRIMARY KEY, name TEXT, start_date TEXT, end_date TEXT)`,
      `CREATE TABLE people (id TEXT PRIMARY KEY, name TEXT)`,
      `CREATE TABLE project_assignments (
        id TEXT PRIMARY KEY, project_id TEXT, role_id TEXT, person_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        allocation_percentage REAL, start_date TEXT, end_date TEXT,
        is_primary INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE scenario_project_assignments (
        id TEXT PRIMARY KEY, project_id TEXT, role_id TEXT, person_id TEXT,
        status TEXT NOT NULL DEFAULT 'active',
        scenario_id TEXT NOT NULL DEFAULT 'baseline-0000-0000-0000-000000000000',
        allocation_percentage REAL, start_date TEXT, end_date TEXT,
        is_primary INTEGER DEFAULT 0,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      // I50: 读路径统一走 assignments_view（生产里是 UNION ALL 视图）；本地建同形视图
      `CREATE VIEW assignments_view AS
        SELECT 'spa-' || id AS id, project_id, role_id, person_id, status, scenario_id,
               allocation_percentage, start_date, end_date, is_primary
        FROM scenario_project_assignments
        UNION ALL
        SELECT id, project_id, role_id, person_id, status,
               'baseline-0000-0000-0000-000000000000' AS scenario_id,
               allocation_percentage, start_date, end_date, is_primary
        FROM project_assignments`,
      `CREATE TABLE project_phases (id TEXT PRIMARY KEY, name TEXT)`,
      `CREATE TABLE project_phases_timeline (
        project_id TEXT, phase_id TEXT, end_date TEXT
      )`,
      `CREATE TABLE project_pool_demands (
        id TEXT PRIMARY KEY, project_id TEXT, role_id TEXT, headcount REAL,
        start_date TEXT, end_date TEXT, status TEXT NOT NULL DEFAULT 'open',
        notes TEXT, created_by TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
        updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE project_lifecycle_events (
        id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT,
        from_state TEXT, to_state TEXT NOT NULL, external_number TEXT,
        iteration_label TEXT, note TEXT, actor TEXT,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE project_design_estimations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT,
        estimated_design_pm REAL NOT NULL,
        se_estimate_pm REAL, mde_estimate_pm REAL,
        deviation_low_pct REAL DEFAULT 20, deviation_high_pct REAL DEFAULT 50,
        notes TEXT, actual_design_pm REAL, backfilled_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`,
      `CREATE TABLE project_estimations (
        id INTEGER PRIMARY KEY AUTOINCREMENT, project_id TEXT,
        estimated_loc REAL, backfilled_at DATETIME,
        created_at DATETIME DEFAULT CURRENT_TIMESTAMP
      )`
    ];
    for (const stmt of ddl) {
      await db.raw(stmt);
    }
    await db('roles').insert([
      { id: SE_ROLE, name: 'SE' },
      { id: DEV_ROLE, name: '开发' }
    ]);
    service = new LifecycleService(db);
  });

  afterAll(async () => {
    await db.destroy();
  });

  test('in_iteration with unknown iteration_id is rejected, not silently swallowed (2026-10-13 四口径统一)', async () => {
    await seedProject('p-iter-bad', 'scheduled');
    // 需求编号门禁(2026-11-25): 没有编号进不了已启动——先给编号,才轮到迭代校验
    await db('projects').where('id', 'p-iter-bad').update({ external_number: 'SR-1' });
    await expect(
      service.transition({ projectId: 'p-iter-bad', to: 'in_iteration', iteration_id: 'no-such-iteration' } as any)
    ).rejects.toThrow(/iteration .* not found/);
    // 流转被拒:状态不动(原先静默吞掉仍转 in_iteration)
    expect((await db('projects').where('id', 'p-iter-bad').first()).lifecycle_state).toBe('scheduled');
  });

  test('in_iteration with a real iteration attaches it', async () => {
    await db('iterations').insert({ id: 'iter-ok', name: 'ITER-OK', start_date: '2026-11-01', end_date: '2026-11-30' });
    await seedProject('p-iter-ok', 'scheduled');
    await db('projects').where('id', 'p-iter-ok').update({ external_number: 'SR-2' }); // 需求编号门禁
    const r = await service.transition({ projectId: 'p-iter-ok', to: 'in_iteration', iteration_id: 'iter-ok' } as any);
    expect(r.project.iteration_id).toBe('iter-ok');
    expect((await db('projects').where('id', 'p-iter-ok').first()).lifecycle_state).toBe('in_iteration');
  });

  async function seedProject(id: string, state: string | null) {
    await db('projects').insert({ id, name: id, lifecycle_state: state });
  }

  afterEach(async () => {
    await db('projects').del();
    await db('project_assignments').del();
    await db('scenario_project_assignments').del();
    await db('project_pool_demands').del();
    await db('project_lifecycle_events').del();
  });

  test('state machine constants: 8 states', () => {
    expect(LIFECYCLE_STATES).toHaveLength(8);
  });

  test('free jump: pending_rat → scheduled succeeds without a pool (2026-09-21 ruling)', async () => {
    await seedProject('p1', 'pending_rat');
    const result = await service.transition({ projectId: 'p1', to: 'scheduled' });
    expect(result.project.lifecycle_state).toBe('scheduled');
    // The missing dev-side demand is an advisory warning, not a blocker
    const inputs = await (service as any).warningInputs(['p1']);
    const warnings = (service as any).computeWarningsForProject(
      { id: 'p1', lifecycle_state: 'scheduled' }, inputs
    );
    expect(warnings).toContain('NO_DEV_DEMAND');
  });

  test('in_iteration without a number warns NO_ITERATION_NUMBER; filled number clears it (2026-09-22 混排裁决)', async () => {
    await seedProject('p1', 'in_iteration');
    expect(await service.computeWarnings('p1')).toContain('NO_ITERATION_NUMBER');

    // 前缀自述粒度: SR 号与 AR 号同等对待,填上即消警
    await service.updateFields('p1', { external_number: 'SR-26-001' });
    expect(await service.computeWarnings('p1')).not.toContain('NO_ITERATION_NUMBER');

    await service.updateFields('p1', { external_number: 'AR-2026-101' });
    expect(await service.computeWarnings('p1')).not.toContain('NO_ITERATION_NUMBER');
  });

  test('ASSIGN_AFTER_DELIVERY + SE_WONT_MAKE_IT (B5 遗留, 2026-09-23)', async () => {
    await seedProject('p1', 'in_iteration');
    // 主投入窗口末 12-15 > 迭代末 11-30
    await service.computeWarningsForProjects([{ id: 'p1', lifecycle_state: 'in_iteration', iter_start_date: '2026-11-01', iter_end_date: '2026-11-30', primary_dev_name: '张前端', primary_dev_end: '2026-12-15', mde_person_name: '赵设计' }]).then((m) => {
      expect(m.get('p1')).toContain('ASSIGN_AFTER_DELIVERY');
    });
    // SE 0.5 人月, 开工倒计时 3 工作日(≈0.07 月) → 赶不上
    await service.computeWarningsForProjects([{ id: 'p1', lifecycle_state: 'designing', iter_start_date: new Date(Date.now() + 3 * 86400000).toISOString().slice(0, 10), iter_end_date: null, se_estimate_pm: 0.5, se_pct: null }]).then((m) => {
      expect(m.get('p1')).toContain('SE_WONT_MAKE_IT');
    });
  });

  test('non-iteration states never warn NO_ITERATION_NUMBER', async () => {
    await seedProject('p1', 'backlog');
    expect(await service.computeWarnings('p1')).not.toContain('NO_ITERATION_NUMBER');
  });

  test('需求编号从已排序起就提醒;已启动必须有实名投入、必须挂迭代(2026-11-25 用户裁决)', async () => {
    // 已排序 + 没有编号: 提醒待分解(进入已启动才是硬门槛)
    await seedProject('p-sched', 'scheduled');
    const scheduled = await service.computeWarnings('p-sched');
    expect(scheduled).toEqual(expect.arrayContaining(['NO_ITERATION_NUMBER', 'NO_DEV_DEMAND']));
    expect(scheduled).not.toContain('NO_NAMED_DEV');

    // 已启动 + 只有池占位: 没有实名投入(池不算),也没挂迭代、没编号
    await seedProject('p-started', 'in_iteration');
    await db('project_pool_demands').insert({ id: 'pool-s', project_id: 'p-started', role_id: DEV_ROLE, headcount: 2, status: 'open' });
    let started = await service.computeWarnings('p-started');
    expect(started).toEqual(expect.arrayContaining(['NO_NAMED_DEV', 'NO_ITERATION', 'NO_ITERATION_NUMBER']));
    // 已启动的缺口由 NO_NAMED_DEV 表达,不与 NO_DEV_DEMAND 重复报
    expect(started).not.toContain('NO_DEV_DEMAND');

    // 有实名分配、有编号、挂上迭代: 三条都消
    await db('scenario_project_assignments').insert({ id: 'a-named', project_id: 'p-started', role_id: DEV_ROLE, status: 'active' });
    await db('projects').where('id', 'p-started').update({ external_number: 'SR-2', iteration_id: 'iter-x' });
    started = await service.computeWarnings('p-started');
    expect(started).not.toContain('NO_NAMED_DEV');
    expect(started).not.toContain('NO_ITERATION');
    expect(started).not.toContain('NO_ITERATION_NUMBER');

    // 已排序 + 有编号: 不再提醒
    await db('projects').where('id', 'p-sched').update({ external_number: 'SR-3' });
    expect(await service.computeWarnings('p-sched')).not.toContain('NO_ITERATION_NUMBER');
  });

  test('已排序不要求实名投入: 池占位即可(已排序 = 开发节奏已定,可能还没落实到具体开发人员)', async () => {
    await seedProject('p-sched-pool', 'scheduled');
    await db('project_pool_demands').insert({ id: 'pool-p', project_id: 'p-sched-pool', role_id: DEV_ROLE, headcount: 1, status: 'open' });
    const warnings = await service.computeWarnings('p-sched-pool');
    expect(warnings).not.toContain('NO_DEV_DEMAND');
    expect(warnings).not.toContain('NO_NAMED_DEV');
  });

  test('没有需求编号不能进入已启动——"只提醒不拦截"之下唯一的硬门槛;其余流转照旧(2026-11-25 用户裁决)', async () => {
    await seedProject('p-gate', 'scheduled');
    await expect(
      service.transition({ projectId: 'p-gate', to: 'in_iteration' } as any)
    ).rejects.toMatchObject({ message: expect.stringMatching(/requirement number is missing/), statusCode: 409 });
    expect((await db('projects').where('id', 'p-gate').first()).lifecycle_state).toBe('scheduled');

    // 没有编号照样能退回设计、再回到已排序: 门禁只守"进入已启动"这一步
    await service.transition({ projectId: 'p-gate', to: 'designing' });
    await service.transition({ projectId: 'p-gate', to: 'scheduled' });

    // 有编号后放行
    await service.updateFields('p-gate', { external_number: 'SR-9' });
    const started = await service.transition({ projectId: 'p-gate', to: 'in_iteration' });
    expect(started.project.lifecycle_state).toBe('in_iteration');
  });

  test('已启动之后需求编号可以改、不能清空(2026-11-25 用户裁决)', async () => {
    await seedProject('p-num', 'in_iteration');
    await db('projects').where('id', 'p-num').update({ external_number: 'SR-1' });
    await service.updateFields('p-num', { external_number: 'SR-2' });
    expect((await db('projects').where('id', 'p-num').first()).external_number).toBe('SR-2');
    await expect(service.updateFields('p-num', { external_number: '  ' })).rejects.toMatchObject({ statusCode: 409 });
    expect((await db('projects').where('id', 'p-num').first()).external_number).toBe('SR-2');

    // 还没启动的需求仍可清空
    await seedProject('p-num-2', 'scheduled');
    await db('projects').where('id', 'p-num-2').update({ external_number: 'SR-3' });
    await service.updateFields('p-num-2', { external_number: null });
    expect((await db('projects').where('id', 'p-num-2').first()).external_number).toBeNull();
  });

  test('rejects projects without a lifecycle (standing items)', async () => {
    await seedProject('p1', null);
    await expect(
      service.transition({ projectId: 'p1', to: 'designing' })
    ).rejects.toThrow(/not applicable/);
  });

  test('404 for unknown project', async () => {
    await expect(
      service.transition({ projectId: 'nope', to: 'designing' })
    ).rejects.toThrow(LifecycleError);
  });

  test('happy path: pending_rat → designing → backlog (AR recorded) → scheduled (pool) → in_iteration → delivered', async () => {
    await seedProject('p1', 'pending_rat');

    await service.transition({ projectId: 'p1', to: 'designing' });

    // 准入 without AR works (plain items)
    const admitted = await service.transition({ projectId: 'p1', to: 'backlog' });
    expect(admitted.project.lifecycle_state).toBe('backlog');
    expect(admitted.project.external_number).toBeNull();

    // Now set AR via the field-only update
    await service.updateFields('p1', { external_number: ' AR-123 ' });
    const withAr = await db('projects').where('id', 'p1').first();
    expect(withAr.external_number).toBe('AR-123');

    // Scheduling without a pool now succeeds (warning advises instead)
    const scheduled = await service.transition({
      projectId: 'p1',
      to: 'scheduled',
      pool: { role_id: DEV_ROLE, headcount: 2, start_date: '2026-10-01', end_date: '2026-12-31' }
    });
    expect(scheduled.project.lifecycle_state).toBe('scheduled');
    const pools = await db('project_pool_demands').where('project_id', 'p1');
    expect(pools).toHaveLength(1);
    expect(pools[0].headcount).toBe(2);
    expect(pools[0].status).toBe('open');

    const started = await service.transition({
      projectId: 'p1',
      to: 'in_iteration',
      iteration_label: 'Iter-10'
    });
    expect(started.project.iteration_label).toBe('Iter-10');

    // delivered auto-cancels remaining open pools
    const delivered = await service.transition({ projectId: 'p1', to: 'delivered' });
    expect(delivered.project.lifecycle_state).toBe('delivered');
    const poolsAfter = await db('project_pool_demands').where('project_id', 'p1');
    expect(poolsAfter[0].status).toBe('cancelled');

    // Every step left an audit event (creation excluded here)
    const events = await service.listEvents('p1');
    expect(events.map((e: any) => e.to_state)).toEqual([
      'delivered', 'in_iteration', 'scheduled', 'backlog', 'designing'
    ]);

    // Free flow: delivered may be left again (premature delivery happens)
    const revived = await service.transition({ projectId: 'p1', to: 'designing' });
    expect(revived.project.lifecycle_state).toBe('designing');
  });

  test('scheduled with dev demand raises no NO_DEV_DEMAND warning', async () => {
    await seedProject('p1', 'backlog');
    await db('scenario_project_assignments').insert({
      id: 'a1', project_id: 'p1', role_id: DEV_ROLE, status: 'active'
    });

    await service.transition({ projectId: 'p1', to: 'scheduled' });
    const warnings = await service.computeWarnings('p1');
    expect(warnings).not.toContain('NO_DEV_DEMAND');
    expect(warnings).toContain('NO_LOC_ESTIMATE'); // no LOC estimation yet
  });

  test('裁决取消 pauses every active assignment and cancels open pools', async () => {
    await seedProject('p1', 'in_iteration');
    await db('scenario_project_assignments').insert([
      { id: 'a1', project_id: 'p1', role_id: DEV_ROLE, status: 'active' },
      { id: 'a2', project_id: 'p1', role_id: SE_ROLE, status: 'active' }
    ]);
    await db('project_assignments').insert({
      id: 'a3', project_id: 'p1', role_id: DEV_ROLE, status: 'active'
    });
    await db('project_pool_demands').insert({
      id: 'pool1', project_id: 'p1', role_id: DEV_ROLE, headcount: 1, status: 'open'
    });

    const result = await service.transition({ projectId: 'p1', to: 'cancelled' });
    expect(result.project.lifecycle_state).toBe('cancelled');

    const statuses = await db('scenario_project_assignments').where('project_id', 'p1');
    expect(statuses.every((s: any) => s.status === 'paused')).toBe(true);
    const baseStatuses = await db('project_assignments').where('project_id', 'p1');
    expect(baseStatuses.every((s: any) => s.status === 'paused')).toBe(true);
    const pool = await db('project_pool_demands').where('id', 'pool1').first();
    expect(pool.status).toBe('cancelled');
  });

  test('退回 with pause: only dev-side assignments paused, SE untouched', async () => {
    await seedProject('p1', 'in_iteration');
    await db('scenario_project_assignments').insert([
      { id: 'a1', project_id: 'p1', role_id: DEV_ROLE, status: 'active' },
      { id: 'a2', project_id: 'p1', role_id: SE_ROLE, status: 'active' }
    ]);

    const result = await service.transition({
      projectId: 'p1',
      to: 'designing',
      dev_assignments_action: 'pause'
    });
    expect(result.project.lifecycle_state).toBe('designing');

    const dev = await db('scenario_project_assignments').where('id', 'a1').first();
    const se = await db('scenario_project_assignments').where('id', 'a2').first();
    expect(dev.status).toBe('paused');
    expect(se.status).toBe('active');
  });

  test('退回 with release deletes dev-side assignments, keeps AR', async () => {
    await seedProject('p1', 'scheduled');
    await db('projects').where('id', 'p1').update({ external_number: 'AR-9' });
    await db('scenario_project_assignments').insert([
      { id: 'a1', project_id: 'p1', role_id: DEV_ROLE, status: 'active' },
      { id: 'a2', project_id: 'p1', role_id: SE_ROLE, status: 'active' }
    ]);

    await service.transition({
      projectId: 'p1',
      to: 'designing',
      dev_assignments_action: 'release'
    });

    const remaining = await db('scenario_project_assignments').where('project_id', 'p1');
    expect(remaining.map((r: any) => r.id)).toEqual(['a2']);
    const project = await db('projects').where('id', 'p1').first();
    expect(project.external_number).toBe('AR-9');
  });

  test('退回 default keeps dev assignments untouched', async () => {
    await seedProject('p1', 'in_iteration');
    await db('scenario_project_assignments').insert({
      id: 'a1', project_id: 'p1', role_id: DEV_ROLE, status: 'active'
    });

    await service.transition({ projectId: 'p1', to: 'designing' });

    const row = await db('scenario_project_assignments').where('id', 'a1').first();
    expect(row.status).toBe('active');
  });

  test('NOK ⇄ designing round trip works', async () => {
    await seedProject('p1', 'designing');

    await service.transition({ projectId: 'p1', to: 'nok' });
    let project = await db('projects').where('id', 'p1').first();
    expect(project.lifecycle_state).toBe('nok');

    await service.transition({ projectId: 'p1', to: 'designing' });
    project = await db('projects').where('id', 'p1').first();
    expect(project.lifecycle_state).toBe('designing');
  });

  test('same-state transition rejected', async () => {
    await seedProject('p1', 'designing');
    await expect(
      service.transition({ projectId: 'p1', to: 'designing' })
    ).rejects.toThrow(/already/);
  });

  test('updateFields trims and nulls empty values', async () => {
    await seedProject('p1', 'designing');
    await service.updateFields('p1', { external_number: '  AR-7  ', iteration_label: '  ' });
    const project = await db('projects').where('id', 'p1').first();
    expect(project.external_number).toBe('AR-7');
    expect(project.iteration_label).toBeNull();
  });
});
