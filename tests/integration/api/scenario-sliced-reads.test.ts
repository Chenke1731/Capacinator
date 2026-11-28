/**
 * I50 场景切片读数：启用第二个 active 场景后，基线读数不得叠加分支行；
 * 选择分支时读到分支行。覆盖看板两条取数链（attachStaffingSummaries /
 * attachBoardPlanning）与列表页同一装配链。
 *
 * 夹具刻意让基线与分支是不同的人、不同的比例——若查询漏了 scenario 谓词，
 * 基线一侧会显示分支的人或把两边相加，测试必红。
 */
import { describe, test, expect, beforeAll, afterAll, jest } from '@jest/globals';
import supertest from 'supertest';
import express from 'express';
import { db as testDb, TEST_PROJECT_TYPE_ID, TEST_PROJECT_SUB_TYPE_ID } from '../setup';

jest.mock('../../../src/server/database/index.js', () => {
  const setupDb = require('../setup').db;
  // 人员控制器走 executeAuditedQuery：BaseController 会先 setDefaultContext。
  // 集成 app 用裸连接，补一个 no-op 即可（写路径确实会走真实审计实现）。
  const auditedDb = Object.assign(setupDb, { setDefaultContext: () => undefined });
  return {
    db: setupDb,
    getDb: () => setupDb,
    getAuditedDb: () => auditedDb,
    createDbFunction: () => setupDb
  };
});
jest.mock('../../../src/server/services/NotificationScheduler.js', () => ({
  notificationScheduler: {
    scheduleAssignmentNotification: jest.fn(),
    start: jest.fn(),
    stop: jest.fn()
  }
}));

import routes from '../../../src/server/api/routes/index.js';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
process.env.NODE_ENV = 'development'; // temp

const app = express();
app.use(express.json());
// 写路径会调用 enhancedAuditMiddleware 注入的 req.logAuditEvent；集成 app 没挂
// 那层中间件，这里给个 no-op（只有本文件的实投入快照用例会写）。
app.use((req: any, _res, next) => {
  req.logAuditEvent = async () => undefined;
  next();
});
app.use('/api', routes);
const request = supertest(app);

const BRANCH = 'i50-branch';
const PROJECT = 'i50-proj';
const WARN_FUTURE = 'i50-warn-future';
const WARN_PAST = 'i50-warn-past';
const WARN_SCEN = 'i50-warn-scenario';
const ITER_FUTURE = 'i50-iter-future';
const ITER_PAST = 'i50-iter-past';
const now = new Date().toISOString();
/** 告警按 UTC 日判（服务里是 toISOString），夹具也用 UTC 偏移 */
const day = (offset: number) => {
  const d = new Date();
  d.setUTCDate(d.getUTCDate() + offset);
  return d.toISOString().slice(0, 10);
};

/** 统一从两种信封里取看板行 */
function boardRow(res: any, id = PROJECT) {
  const payload = res.body.data;
  const rows = Array.isArray(payload) ? payload : payload.data;
  const row = rows.find((r: any) => r.id === id);
  expect(row).toBeTruthy();
  return row;
}

/** 只比较 I50 负责的字段，避免 updated_at 之类的噪声 */
function planningShape(row: any) {
  return {
    se_assignment: row.se_assignment,
    mde_assignment: row.mde_assignment,
    primary_dev: row.primary_dev,
    staffing_summary: row.staffing_summary
  };
}

describe('I50 scenario-sliced board reads', () => {
  const roleIds: Record<string, string> = {};
  /** 集成库若已有全局'设计'阶段就复用，别删别人的 */
  let createdDesignPhase = false;
  const projectIds = () => [PROJECT, WARN_FUTURE, WARN_PAST, WARN_SCEN];

  /** MDE 由迁移种入；SE / 开发 可能已存在。统一按名字取，缺了才建。 */
  const createdRoleIds: string[] = [];
  const ensureRole = async (name: string) => {
    const existing = await testDb('roles').where({ name }).first();
    if (existing) {
      roleIds[name] = existing.id;
      return;
    }
    const id = `i50-role-${name}`;
    await testDb('roles').insert({ id, name, created_at: now, updated_at: now });
    roleIds[name] = id;
    createdRoleIds.push(id);
  };

  beforeAll(async () => {
    await ensureRole('SE');
    await ensureRole('MDE');
    await ensureRole('开发');
    await testDb('people').insert(
      ['se-base', 'mde-base', 'dev-base', 'se-branch', 'mde-branch', 'dev-branch'].map((suffix) => ({
        id: `i50-p-${suffix}`,
        name: `i50-${suffix}`,
        is_active: 1,
        worker_type: 'FTE',
        default_availability_percentage: 100,
        default_hours_per_day: 8,
        created_at: now,
        updated_at: now
      }))
    );
    await testDb('scenarios').insert([
      { id: BASELINE_SCENARIO_ID, name: '基线', status: 'active', scenario_type: 'baseline' },
      // 先归档（视图只并入 active 场景）：这样才能先取一份"分支未启用"的基线快照
      { id: BRANCH, name: 'I50 分支', status: 'archived', scenario_type: 'branch', parent_scenario_id: BASELINE_SCENARIO_ID }
    ]);
    await testDb('projects').insert({
      id: PROJECT,
      name: 'i50-project',
      project_type_id: TEST_PROJECT_TYPE_ID,
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      include_in_demand: 1,
      created_at: now,
      updated_at: now
    });

    const assignment = (
      id: string,
      scenarioId: string,
      projectId: string,
      personId: string,
      roleId: string,
      pct: number,
      isPrimary = 0,
      dates: Record<string, string> = {}
    ) => ({
      id,
      scenario_id: scenarioId,
      project_id: projectId,
      person_id: personId,
      role_id: roleId,
      allocation_percentage: pct,
      status: 'active',
      is_primary: isPrimary,
      version: 1,
      created_at: now,
      updated_at: now,
      ...dates
    });
    const projectDates = { start_date: day(-30), end_date: day(30) };
    await testDb('scenario_project_assignments').insert([
      // 基线：SE 100% / MDE 50% / 开发主投入 100% → design 1、dev 1.5
      assignment('i50-a1', BASELINE_SCENARIO_ID, PROJECT, 'i50-p-se-base', roleIds['SE'], 100, 0, projectDates),
      assignment('i50-a2', BASELINE_SCENARIO_ID, PROJECT, 'i50-p-mde-base', roleIds['MDE'], 50, 0, projectDates),
      assignment('i50-a3', BASELINE_SCENARIO_ID, PROJECT, 'i50-p-dev-base', roleIds['开发'], 100, 1, projectDates),
      // 分支：另一组人、另一组比例 → design 0.4、dev 0.9
      assignment('i50-b1', BRANCH, PROJECT, 'i50-p-se-branch', roleIds['SE'], 40, 0, projectDates),
      assignment('i50-b2', BRANCH, PROJECT, 'i50-p-mde-branch', roleIds['MDE'], 30, 0, projectDates),
      assignment('i50-b3', BRANCH, PROJECT, 'i50-p-dev-branch', roleIds['开发'], 60, 1, projectDates)
    ]);

    // ── 告警夹具（EXP-B26：迭代域告警读装配后才有的字段）──────────────
    await testDb('iterations').insert([
      { id: ITER_FUTURE, name: 'I50 未来迭代', start_date: day(30), end_date: day(60) },
      { id: ITER_PAST, name: 'I50 过去迭代', start_date: day(-60), end_date: day(-30) }
    ]);
    let designPhase = await testDb('project_phases').where({ name: '设计' }).first();
    if (!designPhase) {
      designPhase = { id: 'i50-phase-design' };
      createdDesignPhase = true;
      await testDb('project_phases').insert({
        id: designPhase.id, name: '设计', order_index: 1, created_at: now, updated_at: now
      });
    }
    const warnProject = (id: string, iterationId: string, extra: Record<string, any> = {}) => ({
      id,
      name: id,
      project_type_id: TEST_PROJECT_TYPE_ID,
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      include_in_demand: 1,
      lifecycle_state: 'in_iteration',
      iteration_id: iterationId,
      created_at: now,
      updated_at: now,
      ...extra
    });
    await testDb('projects').insert([
      // 未来迭代：赶不上 / 节奏不符 / 超死线 / 无 MDE / 投入晚于交付
      warnProject(WARN_FUTURE, ITER_FUTURE, { external_number: 'SR-I50F', release_version: '99.RP9' }),
      // 过去未清：迭代窗口已过、需求仍未交付
      warnProject(WARN_PAST, ITER_PAST, { external_number: 'SR-I50P' }),
      // 场景切片：只有分支里有实名投入
      warnProject(WARN_SCEN, ITER_FUTURE, { external_number: 'SR-I50S' })
    ]);
    await testDb('project_design_estimations').insert({
      project_id: WARN_FUTURE,
      estimated_design_pm: 1,
      se_estimate_pm: 10,
      mde_estimate_pm: null,
      created_at: now,
      updated_at: now
    });
    await testDb('project_phases_timeline').insert({
      id: 'i50-tl-design',
      project_id: WARN_FUTURE,
      phase_id: designPhase.id,
      start_date: day(0),
      end_date: day(10),
      phase_source: 'template',
      created_at: now,
      updated_at: now
    });
    await testDb('scenario_project_assignments').insert([
      assignment('i50-w1', BASELINE_SCENARIO_ID, WARN_FUTURE, 'i50-p-se-base', roleIds['SE'], 100),
      assignment('i50-w2', BASELINE_SCENARIO_ID, WARN_FUTURE, 'i50-p-dev-base', roleIds['开发'], 100, 1,
        { start_date: day(0), end_date: day(90) }),
      assignment('i50-w3', BRANCH, WARN_SCEN, 'i50-p-dev-branch', roleIds['开发'], 50, 1)
    ]);
  });

  afterAll(async () => {
    await testDb('scenario_project_assignments').whereIn('project_id', projectIds()).del();
    await testDb('project_actual_investments').whereIn('project_id', projectIds()).del();
    await testDb('project_phases_timeline').whereIn('project_id', projectIds()).del();
    await testDb('project_design_estimations').whereIn('project_id', projectIds()).del();
    await testDb('projects').whereIn('id', projectIds()).del();
    await testDb('iterations').whereIn('id', [ITER_FUTURE, ITER_PAST]).del();
    if (createdDesignPhase) await testDb('project_phases').where({ id: 'i50-phase-design' }).del();
    await testDb('scenarios').whereIn('id', [BASELINE_SCENARIO_ID, BRANCH]).del();
    await testDb('people').where('id', 'like', 'i50-p-%').del();
    if (createdRoleIds.length > 0) await testDb('roles').whereIn('id', createdRoleIds).del();
  });

  test('H1/H10 启用第二个场景前后，基线看板读数逐字段不变', async () => {
    const before = boardRow(await request.get('/api/projects/board-feed'));
    // 先断言汇总：漏切片时这里会把分支的 0.4 / 0.9 加进基线
    expect(before.staffing_summary.design.named).toBe(1);
    expect(before.staffing_summary.dev.named).toBe(1.5);
    expect(before.se_assignment.person_name).toBe('i50-se-base');
    expect(before.mde_assignment.person_name).toBe('i50-mde-base');
    expect(before.primary_dev.person_name).toBe('i50-dev-base');

    await testDb('scenarios').where({ id: BRANCH }).update({ status: 'active' });

    const after = boardRow(await request.get('/api/projects/board-feed'));
    expect(planningShape(after)).toEqual(planningShape(before));
  });

  test('H2 选择分支时，SE/MDE/主投入/人力汇总都是分支的人与比例', async () => {
    const branch = boardRow(
      await request.get('/api/projects/board-feed').set('x-scenario-id', BRANCH)
    );
    expect(branch.se_assignment.person_name).toBe('i50-se-branch');
    expect(branch.mde_assignment.person_name).toBe('i50-mde-branch');
    expect(branch.primary_dev.person_name).toBe('i50-dev-branch');
    expect(branch.staffing_summary.design.named).toBe(0.4);
    expect(branch.staffing_summary.dev.named).toBe(0.9);
  });

  test('H1b 列表页与看板同一装配链：默认场景下不叠加分支行', async () => {
    const res = await request.get('/api/projects').query({ limit: 500 });
    expect(res.status).toBe(200);
    const rows = Array.isArray(res.body.data) ? res.body.data : res.body.data?.data ?? [];
    const row = rows.find((r: any) => r.id === PROJECT);
    expect(row).toBeTruthy();
    expect(row.se_assignment.person_name).toBe('i50-se-base');
    expect(row.staffing_summary.dev.named).toBe(1.5);
  });

  test('H3 项目详情的分配列表只含选定场景', async () => {
    const base = await request.get(`/api/projects/${PROJECT}`);
    expect(base.status).toBe(200);
    expect(base.body.data.assignments.map((a: any) => a.person_name).sort())
      .toEqual(['i50-dev-base', 'i50-mde-base', 'i50-se-base']);

    const branch = await request.get(`/api/projects/${PROJECT}`).set('x-scenario-id', BRANCH);
    expect(branch.body.data.assignments.map((a: any) => a.person_name).sort())
      .toEqual(['i50-dev-branch', 'i50-mde-branch', 'i50-se-branch']);
  });

  test('H3b 人员详情与利用率时间线按场景切片', async () => {
    const base = await request.get('/api/people/i50-p-dev-base');
    expect(base.status).toBe(200);
    expect(base.body.assignments.map((a: any) => a.project_name).sort())
      .toEqual(['i50-project', 'i50-warn-future']);

    const branch = await request.get('/api/people/i50-p-dev-base').set('x-scenario-id', BRANCH);
    expect(branch.body.assignments).toEqual([]);

    const range = { startDate: day(-30), endDate: day(30) };
    const baseTimeline = await request.get('/api/people/i50-p-dev-base/utilization-timeline').query(range);
    expect(baseTimeline.body.timeline.some((m: any) => m.utilization > 0)).toBe(true);

    const branchTimeline = await request.get('/api/people/i50-p-dev-base/utilization-timeline')
      .query(range).set('x-scenario-id', BRANCH);
    expect(branchTimeline.body.timeline).toEqual([]);
  });

  test('H5 实投入：展示计划值跟请求场景，快照写入固定基线（D2）', async () => {
    const month = new Date().toISOString().slice(0, 7);
    // 分支头下打快照：写进月账的 fte 必须是基线的 2.5，不是分支的 1.3
    const snap = await request.post(`/api/actual-investments/project/${PROJECT}/snapshot`)
      .set('x-scenario-id', BRANCH).send({ month });
    expect(snap.status).toBe(200);
    expect(snap.body.data.data.fte).toBe(2.5);

    const branchList = await request.get(`/api/actual-investments/project/${PROJECT}`)
      .set('x-scenario-id', BRANCH);
    expect(branchList.body.data.data[0]).toMatchObject({ fte: 2.5, planned_fte: 1.3 });

    const baseList = await request.get(`/api/actual-investments/project/${PROJECT}`);
    expect(baseList.body.data.data[0].planned_fte).toBe(2.5);
  });

  test('H6 迭代页 SE/MDE 按人汇总按场景切片', async () => {
    const base = await request.get('/api/iterations');
    const iter = base.body.data.find((i: any) => i.id === ITER_FUTURE);
    expect(iter.stats.load.map((l: any) => `${l.role}:${l.person}`)).toContain('SE:i50-se-base');

    const branch = await request.get('/api/iterations').set('x-scenario-id', BRANCH);
    const branchIter = branch.body.data.find((i: any) => i.id === ITER_FUTURE);
    expect(branchIter.stats.load.map((l: any) => `${l.role}:${l.person}`))
      .not.toContain('SE:i50-se-base');
    expect(branchIter.stats.load).toEqual([]);
  });

  test('H6b 组件报表的投入合计按请求场景', async () => {
    const base = await request.get('/api/reporting/by-component');
    const baseBucket = base.body.data.data.find((r: any) => r.component_id === null);
    expect(baseBucket.total_allocation_pct).toBe(450);

    const branch = await request.get('/api/reporting/by-component').set('x-scenario-id', BRANCH);
    const branchBucket = branch.body.data.data.find((r: any) => r.component_id === null);
    expect(branchBucket.total_allocation_pct).toBe(180);
  });

  test('H6c 基线导出带出运行时分配（原实现只读旧表，整张表为空）', async () => {
    const res = await request.get('/api/import/export/scenario')
      .query({ scenarioId: BASELINE_SCENARIO_ID })
      .buffer(true)
      .parse((response: any, callback: any) => {
        const chunks: Buffer[] = [];
        response.on('data', (chunk: Buffer) => chunks.push(chunk));
        response.on('end', () => callback(null, Buffer.concat(chunks)));
      });
    expect(res.status).toBe(200);
    const ExcelJS = (await import('exceljs')).default as any;
    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.load(res.body);
    const sheet = workbook.getWorksheet('Project Assignments');
    expect(sheet).toBeTruthy();
    // 基线切片：PROJECT 3 条 + WARN_FUTURE 2 条
    expect(sheet.rowCount - 1).toBe(5);
  });

  const ITERATION_WARNINGS = [
    'SE_WONT_MAKE_IT',
    'ITER_RHYTHM_MISMATCH',
    'ITER_OVER_DEADLINE',
    'DEV_NO_MDE',
    'ASSIGN_AFTER_DELIVERY'
  ];

  test('H8 迭代域告警在看板 / 列表 / 详情三条路径都触发（EXP-B26）', async () => {
    const board = boardRow(await request.get('/api/projects/board-feed'), WARN_FUTURE);
    expect(board.lifecycle_warnings).toEqual(expect.arrayContaining(ITERATION_WARNINGS));

    const listRes = await request.get('/api/projects').query({ limit: 500 });
    const listRows = Array.isArray(listRes.body.data) ? listRes.body.data : listRes.body.data?.data ?? [];
    const listRow = listRows.find((r: any) => r.id === WARN_FUTURE);
    expect(listRow.lifecycle_warnings).toEqual(expect.arrayContaining(ITERATION_WARNINGS));

    const detail = await request.get(`/api/projects/${WARN_FUTURE}`);
    expect(detail.status).toBe(200);
    expect(detail.body.data.lifecycle_warnings).toEqual(expect.arrayContaining(ITERATION_WARNINGS));

    const past = boardRow(await request.get('/api/projects/board-feed'), WARN_PAST);
    expect(past.lifecycle_warnings).toContain('ITER_ENDED_UNDONE');
  });

  test('H9 单条生命周期接口同样带出迭代域告警', async () => {
    const res = await request.get(`/api/projects/${WARN_FUTURE}/lifecycle`);
    expect(res.status).toBe(200);
    expect(res.body.data.warnings).toEqual(expect.arrayContaining(ITERATION_WARNINGS));
  });

  test('H7 告警的实名判断跟场景走：分支补了主投入，基线仍报 NO_NAMED_DEV', async () => {
    const base = boardRow(await request.get('/api/projects/board-feed'), WARN_SCEN);
    expect(base.lifecycle_warnings).toContain('NO_NAMED_DEV');

    const branch = boardRow(
      await request.get('/api/projects/board-feed').set('x-scenario-id', BRANCH),
      WARN_SCEN
    );
    expect(branch.lifecycle_warnings).not.toContain('NO_NAMED_DEV');

    const baseLifecycle = await request.get(`/api/projects/${WARN_SCEN}/lifecycle`);
    expect(baseLifecycle.body.data.warnings).toContain('NO_NAMED_DEV');
    const branchLifecycle = await request.get(`/api/projects/${WARN_SCEN}/lifecycle`)
      .set('x-scenario-id', BRANCH);
    expect(branchLifecycle.body.data.warnings).not.toContain('NO_NAMED_DEV');
  });
});
