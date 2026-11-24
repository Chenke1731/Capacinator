/**
 * G1（I01v/D15，EXP-B09）：报表读侧场景切片守卫。
 *
 * 事故：capacity_gaps_view（055）的 role_demand CTE 汇总 effective_project_assignments
 * = 旧表 ∪ **全部** active 场景 → 建一个未改动分支后同一批分配被叠加计数，
 * dashboard 缺口/容量/需求报表数字翻倍（0.6 FTE→1.2，探针红证）。
 *
 * 本套件三层断言：
 *  A. baseline 切片对等：roleCapacityGaps(db, BASELINE, 项目整段) 的需求 / 产能等于手算值
 *     （旧表轨道 + baseline 场景行 + 开放池；产能 = 人 × 8 小时 × 可用率）。I28 起原语按
 *     日期范围统计，capacity_gaps_view 不看时间、不再是基准——窗口取项目整段时，窗口平均
 *     FTE 正好等于投入比例之和。
 *  B. 分支不变性（G1 主体）：建未改动分支前后，dashboard/capacity/gaps/demand
 *     （缺省头）数字逐一相等。修复前必红。
 *  C. 头接线：显式 baseline 头 ≡ 缺省头；branch 头对分支改动敏感（防"切片恒
 *     baseline"这类反向错误）。
 *
 * 变异自证（人工，记录于台账）：把 roleCapacityGaps 需求侧换回
 * capacity_gaps_view 全场景求和 → B 段红；去掉开放池需求 → A 段红。
 */
import { describe, test, expect, beforeAll, beforeEach, jest } from '@jest/globals';
import express from 'express';
import supertest from 'supertest';
import { db, TEST_PROJECT_SUB_TYPE_ID, TEST_PROJECT_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { roleCapacityGaps } from '../../../src/server/services/calc/roleGaps';
import { personUtilizationRows } from '../../../src/server/services/calc/personUtilization';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';
import { ReportingController } from '../../../src/server/api/controllers/ReportingController';

// Mock the database module to use test database（同 gaps-analysis 套件模式）
jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const ROLE_ID = 'i01v-role-1';
const ROLE_NAME = 'I01V Engineer';
const PERSON_FTE = 'i01v-person-fte';
const PERSON_CONTRACTOR = 'i01v-person-contractor';
const PROJECT_ID = 'i01v-project-1';
const BRANCH_ID = 'i01v-branch-1';

let app: express.Application;
let request: ReturnType<typeof supertest>;
let controller: ReportingController;

const loggerStub = {
  info: jest.fn(),
  debug: jest.fn(),
  warn: jest.fn(),
  error: jest.fn(),
  logPerformance: jest.fn(),
};

async function seedScenarioAssignments(
  scenarioId: string,
  rows: Array<{ person: string; allocation: number }>
): Promise<void> {
  for (const [i, row] of rows.entries()) {
    await db('scenario_project_assignments').insert({
      id: `${scenarioId}-asg-${i}`,
      scenario_id: scenarioId,
      project_id: PROJECT_ID,
      person_id: row.person,
      role_id: ROLE_ID,
      allocation_percentage: row.allocation,
      status: 'active',
      change_type: 'added',
    });
  }
}

/** 复制 baseline 分配到新分支（与 ScenariosController 分支复制同形） */
async function createUnchangedBranch(): Promise<void> {
  await db('scenarios').insert({
    id: BRANCH_ID,
    name: 'I01V 未改动分支',
    parent_scenario_id: BASELINE_SCENARIO_ID,
    created_by: PERSON_FTE,
    status: 'active',
    scenario_type: 'branch',
    branch_point: new Date().toISOString(),
  });
  const baselineRows = await db('scenario_project_assignments').where({
    scenario_id: BASELINE_SCENARIO_ID,
  });
  for (const [i, row] of baselineRows.entries()) {
    await db('scenario_project_assignments').insert({
      ...row,
      id: `${BRANCH_ID}-copy-${i}`,
      scenario_id: BRANCH_ID,
    });
  }
}

const round6 = (v: unknown) => Math.round(Number(v) * 1e6) / 1e6;

/** 种子项目的整段（aspiration 2026-01-05 ~ 2026-12-31），259 个工作日（按日历手数） */
const SPAN = { startDate: '2026-01-05', endDate: '2026-12-31' };
const SPAN_WORKDAYS = 259;

const roleRow = (rows: Awaited<ReturnType<typeof roleCapacityGaps>>, roleId: string) => {
  const row = rows.find((r) => r.role_id === roleId);
  if (!row) throw new Error(`role ${roleId} missing`);
  return row;
};

beforeAll(async () => {
  // ── 种子：1 角色 × 2 人（FTE + Contractor 各 100%/8h）× 1 项目
  await db('roles').insert({ id: ROLE_ID, name: ROLE_NAME });
  await db('people').insert([
    {
      id: PERSON_FTE,
      name: 'I01V FTE',
      worker_type: 'FTE',
      default_availability_percentage: 100,
      default_hours_per_day: 8,
      is_active: 1,
    },
    {
      id: PERSON_CONTRACTOR,
      name: 'I01V Contractor',
      worker_type: 'Contractor',
      default_availability_percentage: 100,
      default_hours_per_day: 8,
      is_active: 1,
    },
  ]);
  await db('person_roles').insert([
    { id: 'i01v-pr-1', person_id: PERSON_FTE, role_id: ROLE_ID, is_primary: 1 },
    { id: 'i01v-pr-2', person_id: PERSON_CONTRACTOR, role_id: ROLE_ID, is_primary: 1 },
  ]);
  await db('projects').insert({
    id: PROJECT_ID,
    name: 'I01V 项目',
    project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
    // project_demands_view JOIN project_types 要求非空（055 视图）
    project_type_id: TEST_PROJECT_TYPE_ID,
    include_in_demand: 1,
    priority: 'P1',
    aspiration_start: '2026-01-05',
    aspiration_finish: '2026-12-31',
  });

  // baseline 场景 + 分配（0.5 + 0.3 FTE）+ 开放池需求 0.5 FTE
  await db('scenarios').insert({
    id: BASELINE_SCENARIO_ID,
    name: '基线',
    created_by: PERSON_FTE,
    status: 'active',
    scenario_type: 'baseline',
  });
  await seedScenarioAssignments(BASELINE_SCENARIO_ID, [
    { person: PERSON_FTE, allocation: 50 },
    { person: PERSON_CONTRACTOR, allocation: 30 },
  ]);
  await db('project_pool_demands').insert({
    id: 'i01v-pool-1',
    project_id: PROJECT_ID,
    role_id: ROLE_ID,
    headcount: 0.5,
    status: 'open',
  });

  // ── HTTP 栈（logger 桩：控制器显式使用 req.logger）
  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).logger = loggerStub;
    next();
  });
  controller = new ReportingController();
  (controller as any).db = db;
  app.get('/api/reporting/dashboard', (req, res) => controller.getDashboard(req as any, res));
  app.get('/api/reporting/capacity', (req, res) => controller.getCapacityReport(req as any, res));
  app.get('/api/reporting/gaps', (req, res) => controller.getGapsAnalysis(req as any, res));
  app.get('/api/reporting/demand', (req, res) => controller.getDemandReport(req as any, res));
  request = supertest(app);
});

beforeEach(async () => {
  // 每个用例从干净分配态起步（种子实体留在 beforeAll）
  await db('scenario_project_assignments').whereNot({ scenario_id: BASELINE_SCENARIO_ID }).del();
  await db('scenarios').whereNot({ id: BASELINE_SCENARIO_ID }).del();
});

describe('G1 报表读侧场景切片（D15/EXP-B09）', () => {
  test('A. baseline 切片 = 旧表轨道 + baseline 场景行 + 开放池需求；产能 = 人 × 8 小时 × 可用率', async () => {
    // 窗口取项目整段：所有需求都铺满窗口，窗口平均 FTE 正好等于投入比例之和
    const mine = roleRow(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, SPAN), ROLE_ID);

    expect(mine.people_count).toBe(2);
    // 需求 = 0.5 + 0.3 + 开放池 0.5 = 1.3
    expect(mine.total_demand_fte).toBeCloseTo(1.3, 3);
    expect(mine.total_demand_hours).toBeCloseTo(1.3 * SPAN_WORKDAYS * 8, 1);
    // 产能 = 2 人 × 8 小时 × 100%。I28 起不再给 Contractor 乘 0.8——权威产能口径里没有
    // 这个折扣，降时要写在人员的可用率上
    expect(mine.total_capacity_fte).toBeCloseTo(2, 3);
    expect(mine.total_capacity_hours).toBeCloseTo(2 * SPAN_WORKDAYS * 8, 1);
    expect(mine.shortage_hours).toBe(0);
    expect(mine.status).toBe('OK');
  });

  test('A2. approved-only 家族（G-F2/EXP-B11）：待审批覆盖不折减角色产能，批准后才折减', async () => {
    const overrideId = 'i01v-pending-override';
    await db('person_availability_overrides').insert({
      id: overrideId,
      person_id: PERSON_FTE,
      start_date: SPAN.startDate,
      end_date: SPAN.endDate,
      availability_percentage: 50,
      reason: 'pending leave request',
      is_approved: false,
    });
    try {
      const pending = roleRow(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, SPAN), ROLE_ID);
      // 待审批不折减：仍是 2.0 FTE，无"降时人数"
      expect(pending.total_capacity_fte).toBeCloseTo(2, 3);
      expect(pending.total_capacity_hours).toBeCloseTo(2 * SPAN_WORKDAYS * 8, 1);
      expect(pending.people_with_reduced_availability).toBe(0);

      // 批准后才折减：FTE 0.5 + Contractor 1.0 = 1.5——证明夹具确实命中
      await db('person_availability_overrides').where({ id: overrideId }).update({ is_approved: true });
      const approved = roleRow(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, SPAN), ROLE_ID);
      expect(approved.total_capacity_fte).toBeCloseTo(1.5, 3);
      expect(approved.total_capacity_hours).toBeCloseTo(1.5 * SPAN_WORKDAYS * 8, 1);
      expect(approved.people_with_reduced_availability).toBe(1);
    } finally {
      await db('person_availability_overrides').where({ id: overrideId }).del();
    }
  });

  test('B. 分支不变性：建未改动分支前后，四报表（缺省头）数字逐一相等', async () => {
    const service = new ReportDataService(db);
    const snapshot = async () => ({
      dashboard: await service.getDashboardStats({}),
      capacity: await service.getCapacityReport({}),
      gaps: await service.getGapsAnalysis(),
      demand: await service.getDemandReport({}),
    });

    const before = await snapshot();
    await createUnchangedBranch();
    const after = await snapshot();

    expect(after.dashboard).toEqual(before.dashboard);
    expect(after.capacity).toEqual(before.capacity);
    expect(after.gaps).toEqual(before.gaps);
    expect(after.demand).toEqual(before.demand);
    // 非空断言：baseline 数字本体不因分支翻倍。窗口取项目整段时，窗口平均 FTE 正好是
    // 0.5 + 0.3 + 开放池 0.5；未改动的分支与 baseline 逐字段相等
    const role = after.capacity.capacityGaps.find((g) => g.role_id === ROLE_ID)!;
    expect(role.total_demand_hours).toBeGreaterThan(0);
    const [baselineRow, branchRow] = await Promise.all([
      roleCapacityGaps(db, BASELINE_SCENARIO_ID, SPAN).then((rows) => roleRow(rows, ROLE_ID)),
      roleCapacityGaps(db, BRANCH_ID, SPAN).then((rows) => roleRow(rows, ROLE_ID)),
    ]);
    expect(baselineRow.total_demand_fte).toBeCloseTo(1.3, 3);
    expect(branchRow).toEqual(baselineRow);
  });

  test('C. 头接线：显式 baseline 头 ≡ 缺省头；branch 头对分支改动敏感', async () => {
    const defaultResp = await request.get('/api/reporting/demand');
    const explicitBaseline = await request
      .get('/api/reporting/demand')
      .set('X-Scenario-Id', BASELINE_SCENARIO_ID);

    expect(defaultResp.status).toBe(200);
    expect(explicitBaseline.status).toBe(200);
    expect(explicitBaseline.body.data).toEqual(defaultResp.body.data);

    // 建分支并给分支追加 5 条 100% 分配——只应影响 branch 头
    await createUnchangedBranch();
    for (let i = 0; i < 5; i += 1) {
      await db('scenario_project_assignments').insert({
        id: `${BRANCH_ID}-extra-${i}`,
        scenario_id: BRANCH_ID,
        project_id: PROJECT_ID,
        person_id: PERSON_FTE,
        role_id: ROLE_ID,
        allocation_percentage: 100,
        status: 'active',
        change_type: 'added',
      });
    }

    const baselineAfter = await request.get('/api/reporting/demand');
    const branchAfter = await request
      .get('/api/reporting/demand')
      .set('X-Scenario-Id', BRANCH_ID);

    expect(baselineAfter.body.data).toEqual(defaultResp.body.data);
    expect(branchAfter.body.data.summary.total_hours).toBeGreaterThan(
      defaultResp.body.data.summary.total_hours
    );

    // dashboard 缺口同样分支敏感：分支在缺省窗口内多出 5 FTE 需求 → 该角色 GAP，
    // baseline 仍 OK；两边统计的是同一个默认窗口
    const [dashboardDefault, dashboardBranch] = await Promise.all([
      request.get('/api/reporting/dashboard'),
      request.get('/api/reporting/dashboard').set('X-Scenario-Id', BRANCH_ID),
    ]);
    expect(dashboardBranch.status).toBe(200);
    expect(dashboardBranch.body.data.capacityGaps.GAP).toBe(dashboardDefault.body.data.capacityGaps.GAP + 1);
    expect(dashboardBranch.body.data.capacity_window).toEqual(dashboardDefault.body.data.capacity_window);
  });

  test('D. baseline 场景行缺失（迁移-only/恢复库态）：旧表轨道行仍计入缺省需求报表', async () => {
    // 部署态：迁移不建 baseline scenarios 行（seeds/恢复库才有），旧表
    // project_assignments 尚有行。旧实现 getScenarioType 返回 undefined →
    // 走 scenario_id=baseline-uuid 分支 → scenario_id IS NULL 的旧表行被漏计。
    await db('scenario_project_assignments').where({ scenario_id: BASELINE_SCENARIO_ID }).del();
    await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).del();
    await db('project_assignments').insert({
      id: 'i01v-legacy-pa-1',
      project_id: PROJECT_ID,
      person_id: PERSON_FTE,
      role_id: ROLE_ID,
      allocation_percentage: 20,
      assignment_date_mode: 'fixed',
      start_date: '2026-01-05',
      end_date: '2026-12-31',
      status: 'active',
    });

    try {
      const service = new ReportDataService(db);
      const demand = await service.getDemandReport({});
      expect(demand.summary.total_hours).toBeGreaterThan(0);
    } finally {
      await db('project_assignments').where({ id: 'i01v-legacy-pa-1' }).del();
      // 恢复 baseline 场景行与分配（本用例在文件内最后执行，仍保持自清理）
      await db('scenarios').insert({
        id: BASELINE_SCENARIO_ID,
        name: '基线',
        created_by: PERSON_FTE,
        status: 'active',
        scenario_type: 'baseline',
      });
      await seedScenarioAssignments(BASELINE_SCENARIO_ID, [
        { person: PERSON_FTE, allocation: 50 },
        { person: PERSON_CONTRACTOR, allocation: 30 },
      ]);
    }
  });

  test('E. 旧表轨道兼容（I01y/#1）：baseline 计入旧表 active 行；分支保持独立切片', async () => {
    // 恢复库/legacy 部署态：旧表 project_assignments 有真实分配（运行时正常库为 0）。
    // 055 视图需求侧含 epa.scenario_id IS NULL 的旧表行；roleGaps 原语必须同口径，
    // 否则需求报表/利用率可见而角色缺口为 0（Codex 复评 #1）。
    await db('project_assignments').insert({
      id: 'i01y-legacy-pa-1',
      project_id: PROJECT_ID,
      person_id: PERSON_FTE,
      role_id: ROLE_ID,
      allocation_percentage: 20,
      assignment_date_mode: 'fixed',
      start_date: '2026-01-05',
      end_date: '2026-12-31',
      status: 'active',
    });

    try {
      const mine = roleRow(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, SPAN), ROLE_ID);

      // baseline = spa 0.8 + 旧表 0.2 + 开放池 0.5 = 1.5（窗口 = 整段，窗口平均 FTE 即投入比例之和）
      expect(mine.total_demand_fte).toBeCloseTo(1.5, 3);

      // 分支 = 纯场景切片（复制 spa 0.8 + 池 0.5 = 1.3），不含全局旧表行
      await createUnchangedBranch();
      const branchMine = roleRow(await roleCapacityGaps(db, BRANCH_ID, SPAN), ROLE_ID);
      expect(branchMine.total_demand_fte).toBeCloseTo(1.3, 3);
    } finally {
      await db('project_assignments').where({ id: 'i01y-legacy-pa-1' }).del();
    }
  });

  test('F. 项目健康视图场景切片（I01z）：baseline 80% → FULLY_ALLOCATED 不翻倍；gaps 不误标 UNASSIGNED', async () => {
    // 旧视图（006）只读旧表 project_assignments（运行时 0 行）→ spa 有真实分配时
    // allocation_health 恒 UNASSIGNED、criticalProjectGaps 全量误标。
    const service = new ReportDataService(db);

    const before = await service.getProjectReport({});
    const mine = before.projects.find((p) => p.project_id === PROJECT_ID)!;
    expect(round6(mine.total_allocation_percentage)).toBe(80); // spa 50+30（baseline 切片）
    expect(mine.allocation_health).toBe('FULLY_ALLOCATED'); // >=80 档（006 阈值不变）

    // 建未改动分支（复制 spa 行）后仍 80——基线切片不得把分支行叠加进来
    await createUnchangedBranch();
    const after = await service.getProjectReport({});
    expect(round6(after.projects.find((p) => p.project_id === PROJECT_ID)!.total_allocation_percentage)).toBe(80);

    // 缺口分析：项目已有分配 → 不得再以 UNASSIGNED 归类（池需求可使其为 UNDER_COVERED）
    const gaps = await service.getGapsAnalysis();
    const mineGap = gaps.criticalProjectGaps.find((p) => p.project_id === PROJECT_ID);
    if (mineGap) expect(mineGap.gap_type).not.toBe('UNASSIGNED');
  });

  test('G. 口径对齐（U25 验收）：dashboard utilization 分档 = 人员利用率行分档（同源）', async () => {
    // 告警数与人员页筛选数同源：dashboard 统计与 People 页都消费
    // personUtilizationRows（同一 person_utilization_view + 同一场景切片）。
    // HTTP 层的场景头接线由 G1-C 钉住；此处钉数据层分档计数逐一相等。
    const service = new ReportDataService(db);

    const countByStatus = (rows: Array<Record<string, unknown>>) => {
      const counts: Record<string, number> = {};
      for (const row of rows) {
        const status = String(row.utilization_status ?? 'UNKNOWN');
        counts[status] = (counts[status] ?? 0) + 1;
      }
      return counts;
    };

    const baselineRows = await personUtilizationRows(db, BASELINE_SCENARIO_ID);
    const baselineCounts = countByStatus(baselineRows);
    // I02s：参考日随行返回，baseline/branch 同一请求日内必须一致；前端
    // 不再各自 new Date() 取“今天”造成容量条与列表跨日漂移。
    expect(baselineRows.length).toBeGreaterThan(0);
    expect(baselineRows.every((row) => /^\d{4}-\d{2}-\d{2}$/.test(String(row.as_of)))).toBe(true);
    const dash = await service.getDashboardStats({});
    expect(Number(dash.utilization['Over-allocated'] ?? 0)).toBe(baselineCounts['Over-allocated'] ?? 0);
    expect(Number(dash.utilization['Fully-allocated'] ?? 0)).toBe(baselineCounts['Fully-allocated'] ?? 0);
    expect(Number(dash.utilization['Available'] ?? 0)).toBe(baselineCounts['Available'] ?? 0);

    // 分支场景：两侧同时按 branch 切片，计数仍逐一相等
    await createUnchangedBranch();
    const branchRows = await personUtilizationRows(db, BRANCH_ID);
    expect(branchRows.length).toBeGreaterThan(0);
    expect(new Set([...baselineRows, ...branchRows].map((row) => row.as_of)).size).toBe(1);
    const branchCounts = countByStatus(branchRows);
    const dashBranch = await service.getDashboardStats({ scenarioId: BRANCH_ID });
    expect(Number(dashBranch.utilization['Over-allocated'] ?? 0)).toBe(branchCounts['Over-allocated'] ?? 0);
    expect(Number(dashBranch.utilization['Fully-allocated'] ?? 0)).toBe(branchCounts['Fully-allocated'] ?? 0);
    expect(Number(dashBranch.utilization['Available'] ?? 0)).toBe(branchCounts['Available'] ?? 0);
  });
});
