/**
 * I28（2026-11-24）：角色产能缺口必须是"所选日期范围内"的量，按角色、按月分别统计。
 *
 * 事故：roleCapacityGaps 没有时间维度——需求 = 全部在职分配的投入比例合计，产能 = 当前人数。
 * 缺口分析页顶部的卡片带着日期筛选却不随它变化（开发库实测：只看 10 月与只看次年 1 月，
 * 汇总数字完全相同），并且同一份缺口在前端按 FTE × 160、导出 × 160、后端汇总 × 40
 * 写成三种"小时"。换成按窗口后，同一个角色还可能"11 月缺、12 月闲"——按整段净额汇总会把
 * 缺口抵消掉，所以按 角色 × 月 分别取缺口与富余，不抵消。
 *
 * 断言：
 *  A. 换窗口数字必须变（原始缺陷的可执行形态）；
 *  B. 同一角色内的缺口与富余不抵消，并标出最缺的月份；恰好满负荷的角色是"正常"，
 *     不因为日历口径或浮点噪声显示成"偏紧"；
 *  C. 各角色产能之和 = 容量时间线（同一套分段原语）；
 *  D. 已批准覆盖折减、待审批不折减；
 *  E. 没填时间的需求（实名分配与开放需求都算）：不进工时，但按角色与项目显式披露；
 *     没有人的角色仍判为缺口；
 *  F. 窗口外的开放需求不计入；
 *  G. 不给日期时用默认规划窗口（本月 1 日 ~ 未来三个月末）；只给一个日期时整体回默认，
 *     同一响应里的角色表与时间线覆盖同一段时间；
 *  H. 产能页、仪表盘、缺口页对"没填时间的需求"和缺口角色数报同一个数。
 *
 * 变异自证（人工）：把窗口换成"全部时间" → A 红；把 shortage 改成整段净额 → B 红；
 * 把产能换回"人数 × 8" → C、D 红；把无日期行静默丢掉且不返回 unscheduled → E、H 红；
 * 让仪表盘只保留三个计数 → H 红；让时间线各自回缺省 → G 红。
 */
import { describe, test, expect, beforeAll, jest } from '@jest/globals';
import { db, TEST_PROJECT_TYPE_ID, TEST_PROJECT_SUB_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { roleCapacityGaps } from '../../../src/server/services/calc/roleGaps';
import { defaultPlanningWindow } from '../../../src/server/services/calc/workCalendar';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';

jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const R_TEAM = 'i28-role-team';
const R_SOLO = 'i28-role-solo';
const R_UNSTAFFED = 'i28-role-unstaffed';
const P1 = 'i28-person-1';
const P2 = 'i28-person-2';
const P3 = 'i28-person-3';
const PRJ_STAFFED = 'i28-project-staffed';
const PRJ_UNDATED = 'i28-project-undated';
const PRJ_LATER = 'i28-project-later';

// 2026-10：22 个工作日；11 月：21 个；12 月：23 个；2027-06：22 个（按日历手数，不用被测函数）
const WORKDAYS = { '2026-10': 22, '2026-11': 21, '2026-12': 23 };
const hours = (fte: number, workdays: number) => fte * workdays * 8;

const WINDOW = { startDate: '2026-10-01', endDate: '2026-12-31' };

let service: ReportDataService;

async function seedAssignment(id: string, person: string, role: string, start: string | null, end: string | null, allocation = 100) {
  await db('scenario_project_assignments').insert({
    id,
    scenario_id: BASELINE_SCENARIO_ID,
    project_id: PRJ_STAFFED,
    person_id: person,
    role_id: role,
    allocation_percentage: allocation,
    assignment_date_mode: 'fixed',
    start_date: start,
    end_date: end,
    status: 'active',
    change_type: 'added',
  });
}

async function seedPoolDemand(id: string, project: string, role: string, headcount: number, dates?: { start: string; end: string }) {
  await db('project_pool_demands').insert({
    id,
    project_id: project,
    role_id: role,
    headcount,
    start_date: dates?.start ?? null,
    end_date: dates?.end ?? null,
    status: 'open',
  });
}

beforeAll(async () => {
  await db('roles').insert([
    { id: R_TEAM, name: 'I28 Team' },
    { id: R_SOLO, name: 'I28 Solo' },
    { id: R_UNSTAFFED, name: 'I28 Unstaffed' },
  ]);
  await db('people').insert([P1, P2, P3].map((id, i) => ({
    id,
    name: `I28 Person ${i + 1}`,
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
    is_active: 1,
  })));
  await db('person_roles').insert([
    { id: 'i28-pr-1', person_id: P1, role_id: R_TEAM, is_primary: 1 },
    { id: 'i28-pr-2', person_id: P2, role_id: R_TEAM, is_primary: 1 },
    { id: 'i28-pr-3', person_id: P3, role_id: R_SOLO, is_primary: 1 },
  ]);
  await db('projects').insert([
    {
      id: PRJ_STAFFED,
      name: 'I28 已排人项目',
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      project_type_id: TEST_PROJECT_TYPE_ID,
      include_in_demand: 1,
      priority: 'P1',
      aspiration_start: '2026-10-01',
      aspiration_finish: '2026-12-31',
    },
    {
      // 项目本身也没有 aspiration 日期——开发库里"数据平台升级"等项目的真实形态
      id: PRJ_UNDATED,
      name: 'I28 未填时间项目',
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      project_type_id: TEST_PROJECT_TYPE_ID,
      include_in_demand: 1,
      priority: 'P2',
    },
    {
      id: PRJ_LATER,
      name: 'I28 明年六月的项目',
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      project_type_id: TEST_PROJECT_TYPE_ID,
      include_in_demand: 1,
      priority: 'P3',
    },
  ]);
  if (!(await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).first())) {
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: '基线',
      created_by: P1,
      status: 'active',
      scenario_type: 'baseline',
    });
  }
  // 团队角色：10、11 月两人满负荷，12 月只剩一人；11 月另有 2 FTE 已排期、未分配的开放需求
  await seedAssignment('i28-asg-1', P1, R_TEAM, '2026-10-01', '2026-12-31');
  await seedAssignment('i28-asg-2', P2, R_TEAM, '2026-10-01', '2026-11-30');
  await seedPoolDemand('i28-pool-nov', PRJ_STAFFED, R_TEAM, 2, { start: '2026-11-01', end: '2026-11-30' });
  // 没填时间的需求：没有人的角色（开放需求 0.5）与有人的角色（开放需求 1 + 实名分配 0.5）
  await seedPoolDemand('i28-pool-undated', PRJ_UNDATED, R_UNSTAFFED, 0.5);
  await seedPoolDemand('i28-pool-solo-undated', PRJ_UNDATED, R_SOLO, 1);
  await seedAssignment('i28-asg-undated', P3, R_SOLO, null, null, 50);
  // 窗口之外的开放需求
  await seedPoolDemand('i28-pool-later', PRJ_LATER, R_TEAM, 1, { start: '2027-06-01', end: '2027-06-30' });
  service = new ReportDataService(db);
});

const byRole = (rows: Awaited<ReturnType<typeof roleCapacityGaps>>, roleId: string) => {
  const row = rows.find((r) => r.role_id === roleId);
  if (!row) throw new Error(`role ${roleId} missing`);
  return row;
};

describe('I28 角色缺口按日期范围', () => {
  test('A. 换窗口数字必须变；只看 10 月没有缺口，只看 11 月有', async () => {
    const [oct, nov, dec] = await Promise.all(
      [['2026-10-01', '2026-10-31'], ['2026-11-01', '2026-11-30'], ['2026-12-01', '2026-12-31']].map(([startDate, endDate]) =>
        service.getGapsAnalysis(BASELINE_SCENARIO_ID, { startDate, endDate })
      )
    );
    expect(oct.summary.totalGapHours).toBe(0);
    expect(nov.summary.totalGapHours).toBe(hours(2, WORKDAYS['2026-11']));
    expect(dec.summary.totalGapHours).toBe(0);
    expect(new Set([oct.summary.totalGapHours, nov.summary.totalGapHours, dec.summary.totalGapHours]).size).toBe(2);
  });

  test('B. 同一角色内缺口与富余不抵消并标出最缺的月份；恰好满负荷的角色是正常', async () => {
    const rows = await roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW);
    const team = byRole(rows, R_TEAM);

    expect(team.total_capacity_hours).toBe(hours(2, 66));
    expect(team.total_demand_hours).toBe(hours(2, 22) + hours(4, 21) + hours(1, 23));
    // 11 月缺 2 FTE；12 月富余 1 FTE——两者同时成立，不按整段净额抵消
    expect(team.shortage_hours).toBe(hours(2, WORKDAYS['2026-11']));
    expect(team.surplus_hours).toBe(hours(1, WORKDAYS['2026-12']));
    expect(team.peak_shortage_month).toBe('2026-11');
    expect(team.peak_shortage_fte).toBeCloseTo(2, 5);
    expect(team.peak_shortage_pct).toBeCloseTo(100, 5);
    expect(team.status).toBe('GAP');

    // 10 月：两人、两条 100% 的分配——需求与产能逐个工作日相等。需求若按 日历日 × 5/7 算，
    // 这里会多出约 1.8 小时、被判成"偏紧"
    const october = byRole(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, { startDate: '2026-10-01', endDate: '2026-10-31' }), R_TEAM);
    expect(october.total_demand_hours).toBe(hours(2, WORKDAYS['2026-10']));
    expect(october.shortage_hours).toBe(0);
    expect(october.surplus_hours).toBe(0);
    expect(october.status).toBe('OK');

    // 没有需求的角色：产能全部是富余
    const solo = byRole(rows, R_SOLO);
    expect(solo.surplus_hours).toBe(hours(1, 66));
    expect(solo.shortage_hours).toBe(0);
    expect(solo.status).toBe('OK');
  });

  test('C. 各角色产能之和 = 容量时间线（同一套分段原语）', async () => {
    const [rows, timeline] = await Promise.all([
      roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW),
      service.calculateCapacityTimeline(WINDOW.startDate, WINDOW.endDate),
    ]);
    const roleSum = rows.reduce((sum, r) => sum + r.total_capacity_hours, 0);
    const timelineSum = timeline.reduce((sum, e) => sum + e.capacity, 0);
    expect(timelineSum).toBeGreaterThan(0);
    expect(Math.abs(roleSum - timelineSum)).toBeLessThanOrEqual(timeline.length * 0.5);
    // 折算：窗口平均 FTE = 工时 / (8 × 窗口工作日)
    expect(byRole(rows, R_TEAM).total_capacity_fte).toBeCloseTo(2, 5);
  });

  test('D. 已批准覆盖折减产能，待审批不折减', async () => {
    // 覆盖时段放在 10 月上旬（10 个工作日），不包含"今天"——残留"按今天是否生效"的旧逻辑
    // 在 12 月之前也能混过这段断言
    const override = {
      id: 'i28-override-1',
      person_id: P3,
      start_date: '2026-10-05',
      end_date: '2026-10-16',
      availability_percentage: 50,
      reason: 'I28 approved leave',
    };
    await db('person_availability_overrides').insert({ ...override, is_approved: false });
    try {
      const pending = byRole(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW), R_SOLO);
      expect(pending.total_capacity_hours).toBe(hours(1, 66));
      expect(pending.people_with_reduced_availability).toBe(0);

      await db('person_availability_overrides').where({ id: override.id }).update({ is_approved: true });
      const approved = byRole(await roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW), R_SOLO);
      expect(approved.total_capacity_hours).toBe(hours(1, 66) - hours(0.5, 10));
      expect(approved.people_with_reduced_availability).toBe(1);
    } finally {
      await db('person_availability_overrides').where({ id: override.id }).del();
    }
  });

  test('E. 没填时间的需求（实名与开放需求）不进工时，但按角色与项目显式披露', async () => {
    const rows = await roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW);

    const unstaffed = byRole(rows, R_UNSTAFFED);
    expect(unstaffed.people_count).toBe(0);
    expect(unstaffed.total_demand_hours).toBe(0);
    expect(unstaffed.unscheduled_demand_fte).toBe(0.5);
    // 没有人、又有未分配的需求 → 仍判为缺口，不能因为"没有工时"显示成正常
    expect(unstaffed.status).toBe('GAP');

    // 有人的角色：没日期的实名分配（50%）同样不进工时、同样要披露
    const solo = byRole(rows, R_SOLO);
    expect(solo.total_demand_hours).toBe(0);
    expect(solo.unscheduled_demand_fte).toBe(1.5);
    expect(solo.status).toBe('OK');

    const gaps = await service.getGapsAnalysis(BASELINE_SCENARIO_ID, WINDOW);
    expect(gaps.summary.unscheduled_demand_fte).toBe(2);
    // 说明行用的明细只数开放需求：1 个项目、2 项、共 1.5 FTE
    expect(gaps.summary.unscheduled).toEqual({ projects: 1, demands: 2, fte: 1.5 });
    // 有已排期开放需求的项目 + 未填时间的项目；明年六月的不在内
    expect([...gaps.criticalProjectGaps.map((p) => p.project_id)].sort()).toEqual([PRJ_STAFFED, PRJ_UNDATED].sort());
    const staffed = gaps.criticalProjectGaps.find((p) => p.project_id === PRJ_STAFFED)!;
    expect(staffed.gap_type).toBe('UNDER_COVERED');
    expect(staffed.unassigned_hours).toBe(hours(2, WORKDAYS['2026-11']));
    expect(staffed.unscheduled_fte).toBe(0);
    const undated = gaps.criticalProjectGaps.find((p) => p.project_id === PRJ_UNDATED)!;
    expect(undated.gap_type).toBe('UNASSIGNED');
    expect(undated.unassigned_hours).toBe(0);
    expect(undated.unscheduled_fte).toBe(1.5);
    expect(gaps.summary.projectsWithGaps).toBe(2);
  });

  test('汇总卡片 = 各角色各月缺口之和 / 富余之和；缺口角色数按状态计', async () => {
    const gaps = await service.getGapsAnalysis(BASELINE_SCENARIO_ID, WINDOW);
    expect(gaps.summary.totalGapHours).toBe(hours(2, WORKDAYS['2026-11']));
    expect(gaps.summary.unutilizedHours).toBe(hours(1, WORKDAYS['2026-12']) + hours(1, 66));
    expect(gaps.summary.rolesWithGaps).toBe(2);
    expect(gaps.summary.window).toEqual(WINDOW);
    // 危险角色 = 状态为缺口、且最缺月份的缺口超过该月产能的一半
    expect(gaps.criticalRoleGaps.map((r) => r.role_id)).toEqual([R_TEAM]);
  });

  test('F. 窗口外的开放需求不计入', async () => {
    const later = await service.getGapsAnalysis(BASELINE_SCENARIO_ID, { startDate: '2027-06-01', endDate: '2027-06-30' });
    expect([...later.criticalProjectGaps.map((p) => p.project_id)].sort()).toEqual([PRJ_UNDATED, PRJ_LATER].sort());
    const june = later.criticalProjectGaps.find((p) => p.project_id === PRJ_LATER)!;
    expect(june.gap_type).toBe('UNASSIGNED');
    expect(june.unassigned_hours).toBe(hours(1, 22));
  });

  test('G. 不给日期时用默认规划窗口；只给一个日期时整体回默认，角色表与时间线覆盖同一段时间', async () => {
    const defaults = defaultPlanningWindow(new Date());
    const rows = await roleCapacityGaps(db, BASELINE_SCENARIO_ID, {});
    expect(rows.length).toBeGreaterThan(0);
    expect(new Set(rows.map((r) => `${r.window_start}~${r.window_end}`))).toEqual(new Set([`${defaults.startDate}~${defaults.endDate}`]));

    const onlyStart = await service.getCapacityReport({ startDate: '2026-10-15', scenarioId: BASELINE_SCENARIO_ID });
    const onlyEnd = await service.getGapsAnalysis(BASELINE_SCENARIO_ID, { endDate: '2026-12-31' });
    // 响应回传实际使用的窗口——给出的那一个日期没有被静默当成"只改了一边"
    expect(onlyStart.window).toEqual(defaults);
    expect(onlyEnd.summary.window).toEqual(defaults);
    const firstMonth = defaults.startDate.slice(0, 7);
    const lastMonth = defaults.endDate.slice(0, 7);
    const periods = [...onlyStart.timeline.map((e) => e.period), ...onlyEnd.timeline.map((e) => e.period)];
    expect(periods.length).toBeGreaterThan(0);
    for (const period of periods) {
      expect(period >= firstMonth && period <= lastMonth).toBe(true);
    }
  });

  test('H. 产能页、仪表盘、缺口页对"没填时间的需求"和缺口角色数报同一个数', async () => {
    const [capacity, dashboard, gaps] = await Promise.all([
      service.getCapacityReport({ scenarioId: BASELINE_SCENARIO_ID }),
      service.getDashboardStats({ scenarioId: BASELINE_SCENARIO_ID }),
      service.getGapsAnalysis(BASELINE_SCENARIO_ID, {}),
    ]);
    expect(capacity.summary.unscheduled_demand_fte).toBe(2);
    expect(dashboard.capacity_unscheduled_fte).toBe(2);
    expect(gaps.summary.unscheduled_demand_fte).toBe(2);

    // 三个页面缺省筛的是同一个窗口：缺口角色数、缺口小时数逐页相等
    expect(dashboard.capacityGaps.GAP).toBe(capacity.summary.totalGaps);
    expect(gaps.summary.rolesWithGaps).toBe(capacity.summary.totalGaps);
    expect(capacity.summary.totalGapHours).toBe(gaps.summary.totalGapHours);
    expect(dashboard.capacity_window).toEqual(capacity.window);
    expect(dashboard.capacity_window).toEqual(gaps.summary.window);
  });
});
