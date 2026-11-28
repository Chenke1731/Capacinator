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
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
process.env.NODE_ENV = 'development'; // temp

const app = express();
app.use(express.json());
app.use('/api', routes);
const request = supertest(app);

const BRANCH = 'i50-branch';
const PROJECT = 'i50-proj';
const now = new Date().toISOString();

/** 统一从两种信封里取看板行 */
function boardRow(res: any) {
  const payload = res.body.data;
  const rows = Array.isArray(payload) ? payload : payload.data;
  const row = rows.find((r: any) => r.id === PROJECT);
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
      personId: string,
      roleId: string,
      pct: number,
      isPrimary = 0
    ) => ({
      id,
      scenario_id: scenarioId,
      project_id: PROJECT,
      person_id: personId,
      role_id: roleId,
      allocation_percentage: pct,
      status: 'active',
      is_primary: isPrimary,
      version: 1,
      created_at: now,
      updated_at: now
    });
    await testDb('scenario_project_assignments').insert([
      // 基线：SE 100% / MDE 50% / 开发主投入 100% → design 1、dev 1.5
      assignment('i50-a1', BASELINE_SCENARIO_ID, 'i50-p-se-base', roleIds['SE'], 100),
      assignment('i50-a2', BASELINE_SCENARIO_ID, 'i50-p-mde-base', roleIds['MDE'], 50),
      assignment('i50-a3', BASELINE_SCENARIO_ID, 'i50-p-dev-base', roleIds['开发'], 100, 1),
      // 分支：另一组人、另一组比例 → design 0.4、dev 0.9
      assignment('i50-b1', BRANCH, 'i50-p-se-branch', roleIds['SE'], 40),
      assignment('i50-b2', BRANCH, 'i50-p-mde-branch', roleIds['MDE'], 30),
      assignment('i50-b3', BRANCH, 'i50-p-dev-branch', roleIds['开发'], 60, 1)
    ]);
  });

  afterAll(async () => {
    await testDb('scenario_project_assignments').where({ project_id: PROJECT }).del();
    await testDb('projects').where({ id: PROJECT }).del();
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
});
