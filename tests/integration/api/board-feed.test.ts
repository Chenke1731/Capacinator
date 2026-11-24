/**
 * board-feed contract (P7): one slim request for the whole board.
 * - returns every project (no pagination cliff — the demand board's
 *   correctness depends on the full set for trees + client filters)
 * - carries the audited board fields incl. assembled summaries and tags
 * - drops the heavy detail fields (getById owns those)
 */
import { describe, test, expect, afterEach, beforeAll, jest } from '@jest/globals';
import supertest from 'supertest';
import express from 'express';
import { db as mockSetupDb } from '../setup';

jest.mock('../../../src/server/database/index.js', () => {
  const setupDb = require('../setup').db;
  return {
    db: setupDb,
    getDb: () => setupDb,
    getAuditedDb: () => setupDb,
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
import { personUtilizationRows } from '../../../src/server/services/calc/personUtilization';
process.env.NODE_ENV = 'development'; // temp

const app = express();
app.use(express.json());
app.use('/api', routes);
const request = supertest(app);

describe('GET /api/projects/board-feed', () => {
  let projectId: string;
  beforeAll(async () => {
    const now = new Date();
    await mockSetupDb('project_types').insert({ id: 'bf-type-id', name: 'bf-type', created_at: now, updated_at: now });
    await mockSetupDb('project_sub_types')
      .insert({ id: 'bf-sub-id', project_type_id: 'bf-type-id', name: 'bf-sub', sort_order: 0, is_default: 1, is_active: 1, created_at: now, updated_at: now });
  });
  afterEach(async () => {
    await mockSetupDb('projects').where('name', 'like', 'bf-%').del();
  });
  afterAll(async () => {
    await mockSetupDb('project_sub_types').where('id', 'bf-sub-id').del();
    await mockSetupDb('project_types').where('id', 'bf-type-id').del();
  });

  test('returns the full set with board fields, without heavy detail fields', async () => {
    const created = await request.post('/api/projects')
      .send({ name: 'bf-project', project_type_id: 'bf-type-id', project_sub_type_id: 'bf-sub-id' });
    projectId = (created.body.data ?? created.body).id;

    const res = await request.get('/api/projects/board-feed');
    if (res.status !== 200) console.log('DBG:', JSON.stringify(res.body).slice(0, 1200));
    expect(res.status).toBe(200);
    const payload = res.body.data;
    const rows = Array.isArray(payload) ? payload : payload.data;
    expect(rows.some((r: any) => r.id === projectId)).toBe(true);

    const row = rows.find((r: any) => r.id === projectId);
    for (const f of ['name', 'seq_number', 'parent_id', 'project_type_name', 'lifecycle_state', 'tags', 'lifecycle_warnings', 'estimation_summary']) {
      expect(f in row).toBe(true);
    }
    for (const heavy of ['description', 'data_restrictions', 'aspiration_start', 'current_phase_id']) {
      expect(heavy in row).toBe(false);
    }
  });

  test('I02g: overdue flag uses project MAX end + reference_date', async () => {
    const created = await request.post('/api/projects')
      .send({ name: 'bf-overdue', project_type_id: 'bf-type-id', project_sub_type_id: 'bf-sub-id' });
    const projectId = (created.body.data ?? created.body).id;
    await mockSetupDb('project_phases').insert({
      id: 'bf-overdue-phase', name: 'bf-overdue-phase', order_index: 1,
      created_at: new Date(), updated_at: new Date()
    });
    await mockSetupDb('projects').where('id', projectId).update({ lifecycle_state: 'backlog' });
    await mockSetupDb('project_phases_timeline').insert({
      id: 'bf-overdue-timeline', project_id: projectId, phase_id: 'bf-overdue-phase',
      start_date: '2026-05-01', end_date: '2026-06-01', phase_source: 'template',
      created_at: new Date(), updated_at: new Date()
    });

    const overdue = await request.get('/api/projects/board-feed').query({ reference_date: '2026-06-15' });
    expect(overdue.status).toBe(200);
    const overduePayload = overdue.body.data;
    const overdueRows = Array.isArray(overduePayload) ? overduePayload : overduePayload.data;
    expect(overdueRows.find((r: any) => r.id === projectId).is_overdue).toBe(true);
    expect(overduePayload.overdue_total).toBeGreaterThanOrEqual(1);
    expect(overduePayload.overdue_reference_date).toBe('2026-06-15');

    // 未来参考日钳制到今天：2026-06-01 早已过去，仍逾期；参考日不能被 2999 放大
    const clamped = await request.get('/api/projects/board-feed').query({ reference_date: '2999-12-31' });
    const clampedPayload = clamped.body.data;
    const clampedRows = Array.isArray(clampedPayload) ? clampedPayload : clampedPayload.data;
    expect(clampedRows.find((r: any) => r.id === projectId).is_overdue).toBe(true);
    expect(clampedPayload.overdue_reference_date).not.toBe('2999-12-31');

    await mockSetupDb('project_phases_timeline').where('project_id', projectId).update({ end_date: '2999-01-01' });
    const future = await request.get('/api/projects/board-feed').query({ reference_date: '2999-12-31' });
    const futurePayload = future.body.data;
    const futureRows = Array.isArray(futurePayload) ? futurePayload : futurePayload.data;
    expect(futureRows.find((r: any) => r.id === projectId).is_overdue).toBe(false);
  });
});

/**
 * 冲突 / 逾期明细（2026-11-24，台账 I33）。
 *
 * 看板此前只给两个布尔值。明细要回答排产的三问：谁超载、超多少、本需求占多少；
 * 逾期是哪天、几天。每条断言对应一个会出错的假设（见各 test 名）。
 * 本 describe 自带夹具、不做清库（每个测试文件是独立内存库；afterAll 查库会与
 * setup 的 destroy 竞态）。
 */
const BASELINE = 'baseline-0000-0000-0000-000000000000';
const isoDay = (offsetDays: number) => new Date(Date.now() + offsetDays * 86_400_000).toISOString().slice(0, 10);

describe('GET /api/projects/board-feed — conflict and overdue detail (I33)', () => {
  const running = { start_date: isoDay(-60), end_date: isoDay(60) };
  let rows: any[];
  let branchRows: any[];
  const byId = (list: any[], id: string) => {
    const row = list.find((r: any) => r.id === id);
    if (!row) throw new Error(`board-feed has no row ${id}`);
    return row;
  };

  beforeAll(async () => {
    const db = mockSetupDb;
    const now = new Date();
    await db('project_types').insert({ id: 'bdx-type', name: 'bdx-type', created_at: now, updated_at: now });
    await db('project_sub_types').insert({ id: 'bdx-sub', project_type_id: 'bdx-type', name: 'bdx-sub', sort_order: 0, is_default: 1, is_active: 1, created_at: now, updated_at: now });
    // 角色自带：setup 的 role-1..3 只在角色表为空时才种，迁移先跑后不保证存在
    await db('roles').insert([
      { id: 'bdx-role-dev', name: 'Developer', created_at: now, updated_at: now },
      { id: 'bdx-role-design', name: 'Designer', created_at: now, updated_at: now }
    ]);
    await db('people').insert([
      { id: 'bdx-p-over', name: '王超载', is_active: 1, worker_type: 'FTE', default_availability_percentage: 100, default_hours_per_day: 8 },
      { id: 'bdx-p-half', name: '半可', is_active: 1, worker_type: 'FTE', default_availability_percentage: 100, default_hours_per_day: 8 },
      { id: 'bdx-p-ok', name: '正常', is_active: 1, worker_type: 'FTE', default_hours_per_day: 8, default_availability_percentage: 100 }
    ]);
    // 可用率覆盖：区间拉到 2999，夹具不随日历过期
    await db('person_availability_overrides').insert({ person_id: 'bdx-p-half', start_date: '2000-01-01', end_date: '2999-12-31', availability_percentage: 50, is_approved: 1 });
    // 集成库里没有基线场景行：父场景有外键，先补上（assignments_view 也靠它把基线切片并进来）
    await db('scenarios').insert([
      { id: BASELINE, name: '基线', status: 'active', scenario_type: 'baseline' },
      { id: 'bdx-branch', name: 'bdx-branch', status: 'active', scenario_type: 'branch', parent_scenario_id: BASELINE }
    ]);

    const projectIds = ['bdx-main', 'bdx-running', 'bdx-ended', 'bdx-future', 'bdx-zero', 'bdx-both', 'bdx-half', 'bdx-ok', 'bdx-late', 'bdx-ends-today', 'bdx-ended-yesterday', 'bdx-starts-today'];
    await db('projects').insert(projectIds.map((id) => ({ id, name: id, project_type_id: 'bdx-type', project_sub_type_id: 'bdx-sub', include_in_demand: 1 })));

    /** 分配夹具：scenario 决定落基线还是分支 */
    const assignment = (id: string, scenarioId: string, projectId: string, personId: string, roleId: string, pct: number, dates: Record<string, string> = running) => ({
      id, scenario_id: scenarioId, project_id: projectId, person_id: personId, role_id: roleId,
      allocation_percentage: pct, status: 'active', is_primary: 0, version: 1, ...dates
    });
    const ended = { start_date: isoDay(-90), end_date: isoDay(-30) };
    const future = { start_date: isoDay(30), end_date: isoDay(90) };
    // 逐行插入：外键报错时能直接看到是哪一行
    for (const row of [
      // 基线：王超载 = 80 + 60 + 10 + 10（今天结束）+ 10（今天开始）= 170%（可用 100）→ 超负荷
      assignment('bdx-a1', BASELINE, 'bdx-main', 'bdx-p-over', 'bdx-role-dev', 80),
      assignment('bdx-a2', BASELINE, 'bdx-running', 'bdx-p-over', 'bdx-role-dev', 60),
      // 已结束 / 未开始 / 比例为 0：不计入负荷，也不该让需求标冲突
      assignment('bdx-a3', BASELINE, 'bdx-ended', 'bdx-p-over', 'bdx-role-dev', 50, ended),
      assignment('bdx-a4', BASELINE, 'bdx-future', 'bdx-p-over', 'bdx-role-dev', 40, future),
      assignment('bdx-a5', BASELINE, 'bdx-zero', 'bdx-p-over', 'bdx-role-dev', 0),
      assignment('bdx-a6', BASELINE, 'bdx-both', 'bdx-p-over', 'bdx-role-dev', 10),
      // 半可（可用 50）：同一需求两个角色各 30% = 60% → 相对 120% 超负荷；bdx-both 再占 10%
      assignment('bdx-a7', BASELINE, 'bdx-half', 'bdx-p-half', 'bdx-role-dev', 30),
      assignment('bdx-a8', BASELINE, 'bdx-half', 'bdx-p-half', 'bdx-role-design', 30),
      assignment('bdx-a9', BASELINE, 'bdx-both', 'bdx-p-half', 'bdx-role-dev', 10),
      assignment('bdx-a10', BASELINE, 'bdx-ok', 'bdx-p-ok', 'bdx-role-dev', 40),
      // 窗口边界（日）：今天结束的还算在进行、昨天结束的不算、今天开始的已经算——三条各 10%
      assignment('bdx-a11', BASELINE, 'bdx-ends-today', 'bdx-p-over', 'bdx-role-dev', 10, { start_date: isoDay(-10), end_date: isoDay(0) }),
      assignment('bdx-a12', BASELINE, 'bdx-ended-yesterday', 'bdx-p-over', 'bdx-role-dev', 10, { start_date: isoDay(-10), end_date: isoDay(-1) }),
      assignment('bdx-a13', BASELINE, 'bdx-starts-today', 'bdx-p-over', 'bdx-role-dev', 10, { start_date: isoDay(0), end_date: isoDay(10) }),
      // 分支：王超载只剩 30 + 10 = 40%（不再超负荷）；半可不变（仍超负荷）
      assignment('bdx-b1', 'bdx-branch', 'bdx-main', 'bdx-p-over', 'bdx-role-dev', 30),
      assignment('bdx-b2', 'bdx-branch', 'bdx-both', 'bdx-p-over', 'bdx-role-dev', 10),
      assignment('bdx-b3', 'bdx-branch', 'bdx-half', 'bdx-p-half', 'bdx-role-dev', 30),
      assignment('bdx-b4', 'bdx-branch', 'bdx-half', 'bdx-p-half', 'bdx-role-design', 30),
      assignment('bdx-b5', 'bdx-branch', 'bdx-both', 'bdx-p-half', 'bdx-role-dev', 10),
      assignment('bdx-b6', 'bdx-branch', 'bdx-ok', 'bdx-p-ok', 'bdx-role-dev', 40)
    ]) {
      await db('scenario_project_assignments').insert(row).catch((error: Error) => {
        throw new Error(`fixture insert failed for ${row.id} (${row.project_id}/${row.person_id}/${row.role_id}): ${error.message}`);
      });
    }

    // 逾期夹具：两个阶段，计划完成日取较晚者 2026-06-01
    await db('projects').where('id', 'bdx-late').update({ lifecycle_state: 'backlog' });
    await db('project_phases').insert([
      { id: 'bdx-ph-1', name: 'bdx-ph-1', order_index: 1, created_at: now, updated_at: now },
      { id: 'bdx-ph-2', name: 'bdx-ph-2', order_index: 2, created_at: now, updated_at: now }
    ]);
    await db('project_phases_timeline').insert([
      { id: 'bdx-tl-1', project_id: 'bdx-late', phase_id: 'bdx-ph-1', start_date: '2026-05-01', end_date: '2026-05-10', phase_source: 'template', created_at: now, updated_at: now },
      { id: 'bdx-tl-2', project_id: 'bdx-late', phase_id: 'bdx-ph-2', start_date: '2026-05-11', end_date: '2026-06-01', phase_source: 'template', created_at: now, updated_at: now }
    ]);

    const res = await request.get('/api/projects/board-feed');
    expect(res.status).toBe(200);
    const payload = res.body.data;
    rows = Array.isArray(payload) ? payload : payload.data;
    const branch = await request.get('/api/projects/board-feed').set('x-scenario-id', 'bdx-branch');
    expect(branch.status).toBe(200);
    const branchPayload = branch.body.data;
    branchRows = Array.isArray(branchPayload) ? branchPayload : branchPayload.data;
  });

  test('H1 只有"今天正在进行且占比大于 0"的分配才让需求标冲突（已结束 / 未开始 / 占比 0 不标）', () => {
    expect(byId(rows, 'bdx-ended').has_conflict).toBe(false);
    expect(byId(rows, 'bdx-future').has_conflict).toBe(false);
    expect(byId(rows, 'bdx-zero').has_conflict).toBe(false);
    expect(byId(rows, 'bdx-main').has_conflict).toBe(true);
    expect(byId(rows, 'bdx-running').has_conflict).toBe(true);
    expect(byId(rows, 'bdx-ok').has_conflict).toBe(false);
  });

  test('H1b 窗口按"日"判，边界含两端：今天结束的还算、昨天结束的不算、今天开始的已经算', () => {
    expect(byId(rows, 'bdx-ends-today').has_conflict).toBe(true);
    expect(byId(rows, 'bdx-starts-today').has_conflict).toBe(true);
    expect(byId(rows, 'bdx-ended-yesterday').has_conflict).toBe(false);
  });

  test('H1c 守恒：每个超负荷人员在各需求上的占比之和 = 这个人的分配比例（明细与负荷出自同一批分配）', () => {
    const totals = new Map<string, number>();
    const expected = new Map<string, number>();
    for (const row of rows) {
      for (const person of row.conflict_people) {
        totals.set(person.person_id, (totals.get(person.person_id) ?? 0) + person.allocation_pct);
        expected.set(person.person_id, person.person_total_pct);
      }
    }
    expect([...totals.keys()].sort()).toEqual(['bdx-p-half', 'bdx-p-over']);
    for (const [personId, total] of totals) {
      // 本项目的 expect 不收消息参数：不一致时给出能定位到人的说明
      if (total !== expected.get(personId)) throw new Error(`shares of ${personId} across requirements add up to ${total}, expected ${expected.get(personId)}`);
    }
    expect(totals.get('bdx-p-over')).toBe(170);
    expect(totals.get('bdx-p-half')).toBe(70);
  });

  test('标志与明细出自同一次计算：有标志必有明细，明细里每人的占比都大于 0，无标志为空数组', () => {
    for (const row of rows) {
      const people = row.conflict_people;
      expect(Array.isArray(people)).toBe(true);
      expect(row.has_conflict).toBe(people.length > 0);
      for (const person of people) {
        expect(person.allocation_pct).toBeGreaterThan(0);
        expect(person.person_total_pct).toBeGreaterThan(person.availability_pct);
      }
    }
    expect(byId(rows, 'bdx-ok').conflict_people).toEqual([]);
  });

  test('H3 同一需求同一人多个角色的占比相加；角色名都带上；超负荷多的人排前面', () => {
    const both = byId(rows, 'bdx-both').conflict_people;
    expect(both.map((p: any) => p.person_id)).toEqual(['bdx-p-over', 'bdx-p-half']);
    expect(both[0]).toMatchObject({ person_name: '王超载', allocation_pct: 10, person_total_pct: 170, availability_pct: 100 });
    expect(both[1]).toMatchObject({ person_name: '半可', allocation_pct: 10, person_total_pct: 70, availability_pct: 50 });
    const half = byId(rows, 'bdx-half').conflict_people;
    expect(half).toHaveLength(1);
    expect(half[0].allocation_pct).toBe(60);
    expect(String(half[0].role_names).split(',').sort()).toEqual(['Designer', 'Developer']);
    expect(byId(rows, 'bdx-main').conflict_people[0].allocation_pct).toBe(80);
  });

  test('H2 负荷与可用率跟人员页是同一组数字（基线与分支各核一遍）', async () => {
    // 人员页接口（PeopleController.getUtilization）原样返回 personUtilizationRows。本文件把数据库
    // 模块换成了裸连接，那个接口要的审计连接包装在这里起不来（500），所以直接对同一个函数核对。
    const check = async (scenarioId: string, boardRows: any[]) => {
      const people = await personUtilizationRows(mockSetupDb, scenarioId);
      for (const row of boardRows) {
        for (const person of row.conflict_people ?? []) {
          const fromPeoplePage = people.find((p: any) => String(p.person_id) === String(person.person_id));
          if (!fromPeoplePage) throw new Error(`people utilization has no row for ${person.person_id}`);
          expect(fromPeoplePage.utilization_status).toBe('Over-allocated');
          expect(person.person_total_pct).toBe(Number(fromPeoplePage.total_allocation_percentage));
          expect(person.availability_pct).toBe(Number(fromPeoplePage.current_availability_percentage));
        }
      }
    };
    await check(BASELINE, rows);
    await check('bdx-branch', branchRows);
  });

  test('H4 冲突跟着选定场景走：分支里王超载不再超负荷，bdx-main 不标；半可仍超负荷，bdx-half 仍标', () => {
    expect(byId(rows, 'bdx-main').has_conflict).toBe(true);
    expect(byId(branchRows, 'bdx-main').has_conflict).toBe(false);
    expect(byId(branchRows, 'bdx-main').conflict_people).toEqual([]);
    expect(byId(branchRows, 'bdx-half').has_conflict).toBe(true);
    // 分支里半可 = 30 + 30（bdx-half）+ 10（bdx-both）= 70%，与基线相同
    expect(byId(branchRows, 'bdx-half').conflict_people[0]).toMatchObject({ person_id: 'bdx-p-half', allocation_pct: 60, person_total_pct: 70, availability_pct: 50 });
    expect(byId(branchRows, 'bdx-ended').has_conflict).toBe(false);
  });

  test('H6 逾期行带计划完成日（取最晚阶段）、逾期天数与算天数用的参照日；不逾期的行不带', async () => {
    const res = await request.get('/api/projects/board-feed').query({ reference_date: '2026-06-15' });
    expect(res.status).toBe(200);
    const payload = res.body.data;
    const list: any[] = Array.isArray(payload) ? payload : payload.data;
    const late = byId(list, 'bdx-late');
    expect(late.is_overdue).toBe(true);
    expect(late.planned_finish).toBe('2026-06-01');
    expect(late.overdue_days).toBe(14);
    expect(late.overdue_reference_date).toBe('2026-06-15');
    const onTime = byId(list, 'bdx-main');
    expect(onTime.is_overdue).toBe(false);
    for (const field of ['planned_finish', 'overdue_days', 'overdue_reference_date']) {
      if (field in onTime) throw new Error(`${field} is present on a row that is not overdue`);
    }
  });
});
