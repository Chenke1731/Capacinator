/**
 * I31（2026-11-24）：需求工时只有一个定义——真实工作日、只算落在所选日期内的部分。
 *
 * 此前报表里有两套算法：需求页的总需求 / 三张分组表 / 趋势线和缺口页的趋势线读视图里写死的
 * "日历日 × 5/7"（结束日当天不计），角色缺口（I28）按真实工作日算。同一个月两个数差 1%~7%
 * （31 天的月份高估、23 个工作日的 12 月低估）；需求页的"总需求"取的又是"与窗口有重叠的需求的
 * 整段工时"，缺省窗口下 5868 对趋势合计 4668。
 *
 * 断言（工作日数按日历手数：2026-09 22 天、10 月 22 天、10-15~10-31 12 天、11 月 21 天、12 月 23 天）：
 *  A. 趋势逐月 = 投入比例 × 与当月相交的工作日 × 8；"总需求"= 各月之和，只算窗口内的部分；
 *  B. 窗口从月中开始时，首月只算窗口内的那几天；
 *  C. 不给窗口时取数据自己的跨度；
 *  D. 只给起点或只给终点时，缺的那一头取数据边界，整份报表覆盖同一段时间；
 *  E. 缺口页趋势线上的"需求"与需求页是同一个数；
 *  F. 趋势线上每个月的"需求"= 角色表各角色当月需求之和；
 *  G. 产能页的需求明细行不再外发 日历日 × 5/7 的整段工时；
 *  H. 没填时间的需求不进任何窗口的工时与计数。
 *
 * 变异自证（人工）：把工时换回 日历日 × 5/7 → A、B 红；"总需求"改回整段求和 → A 红；
 * 缺口页趋势线改回自己的 SQL → E 红；项目 / 角色计数改回"全部行" → H 红。
 */
import { describe, test, expect, beforeAll, jest } from '@jest/globals';
import { db, TEST_PROJECT_TYPE_ID, TEST_PROJECT_SUB_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { roleCapacityGaps } from '../../../src/server/services/calc/roleGaps';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';

jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const R1 = 'i31-role-1';
const R2 = 'i31-role-2';
const R3 = 'i31-role-3';
const P1 = 'i31-person-1';
const P2 = 'i31-person-2';
const PRJ_TWO_MONTHS = 'i31-project-two-months';
const PRJ_OCTOBER = 'i31-project-october';
const PRJ_LONG = 'i31-project-long';
const PRJ_UNDATED = 'i31-project-undated';

const hours = (allocationPct: number, workdays: number) => Math.round(allocationPct / 100 * workdays * 8);
// 各条需求在每个月的工时（手算）
const OCTOBERS = {
  twoMonths: hours(50, 22),   // 88
  october: hours(100, 22),    // 176
  long: hours(25, 22),        // 44
};
const WINDOW = { startDate: '2026-10-01', endDate: '2026-11-30' };

let service: ReportDataService;

async function seedAssignment(id: string, project: string, person: string, role: string, allocation: number, dates?: { start: string; end: string }) {
  await db('scenario_project_assignments').insert({
    id,
    scenario_id: BASELINE_SCENARIO_ID,
    project_id: project,
    person_id: person,
    role_id: role,
    allocation_percentage: allocation,
    assignment_date_mode: dates ? 'fixed' : undefined,
    start_date: dates?.start ?? null,
    end_date: dates?.end ?? null,
    status: 'active',
    change_type: 'added',
  });
}

async function seedProject(id: string, name: string, aspiration?: { start: string; finish: string }) {
  await db('projects').insert({
    id,
    name,
    project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
    project_type_id: TEST_PROJECT_TYPE_ID,
    include_in_demand: 1,
    priority: 'P1',
    aspiration_start: aspiration?.start ?? null,
    aspiration_finish: aspiration?.finish ?? null,
  });
}

beforeAll(async () => {
  await db('roles').insert([
    { id: R1, name: 'I31 Role One' },
    { id: R2, name: 'I31 Role Two' },
    { id: R3, name: 'I31 Role Three' },
  ]);
  await db('people').insert([P1, P2].map((id, i) => ({
    id,
    name: `I31 Person ${i + 1}`,
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
    is_active: 1,
  })));
  await db('person_roles').insert([
    { id: 'i31-pr-1', person_id: P1, role_id: R1, is_primary: 1 },
    { id: 'i31-pr-2', person_id: P2, role_id: R2, is_primary: 1 },
  ]);
  await seedProject(PRJ_TWO_MONTHS, 'I31 跨两个月的需求', { start: '2026-10-01', finish: '2026-11-30' });
  await seedProject(PRJ_OCTOBER, 'I31 只在十月的需求');
  await seedProject(PRJ_LONG, 'I31 跨出窗口的需求');
  // 项目本身也没有 aspiration 日期——它下面的开放池需求就没有任何时间信息
  await seedProject(PRJ_UNDATED, 'I31 没填时间的需求');
  if (!(await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).first())) {
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: '基线',
      created_by: P1,
      status: 'active',
      scenario_type: 'baseline',
    });
  }
  // 50%，日期回落到项目 aspiration：10-01 ~ 11-30
  await seedAssignment('i31-asg-two-months', PRJ_TWO_MONTHS, P1, R1, 50);
  // 100%，只在 10 月
  await seedAssignment('i31-asg-october', PRJ_OCTOBER, P2, R2, 100, { start: '2026-10-01', end: '2026-10-31' });
  // 25%，9 月到 12 月——比 10~11 月的窗口长，"总需求"只该算窗口内的部分
  await seedAssignment('i31-asg-long', PRJ_LONG, P1, R1, 25, { start: '2026-09-01', end: '2026-12-31' });
  // 没填时间的开放需求：0.5 FTE
  await db('project_pool_demands').insert({
    id: 'i31-pool-undated',
    project_id: PRJ_UNDATED,
    role_id: R3,
    headcount: 0.5,
    status: 'open',
  });
  service = new ReportDataService(db);
});

describe('I31 需求工时：真实工作日、只算所选日期内的部分', () => {
  test('A. 趋势逐月按相交的工作日折算；总需求 = 各月之和，只算窗口内的部分', async () => {
    const report = await service.getDemandReport({ ...WINDOW, scenarioId: BASELINE_SCENARIO_ID });

    // 10 月：88 + 176 + 44 = 308；11 月：0.5 × 21 × 8 = 84，加 0.25 × 21 × 8 = 42 → 126
    expect(report.timeline).toEqual([
      { month: '2026-10', total_hours: 308 },
      { month: '2026-11', total_hours: 126 },
    ]);
    // 卡片 = 趋势各月之和
    expect(report.summary.total_hours).toBe(434);
    // 旧的 日历日 × 5/7 口径下 10 月是 310（88→86、44→43 …）——数值本身也必须变
    expect(report.timeline[0].total_hours).not.toBe(Math.round((50 + 100 + 25) / 100 * 30 * 5 / 7 * 8));
    // 跨出窗口的那条需求只算窗口内的部分（86），不是整段的 176
    expect(report.byProject.find((project) => project.id === PRJ_LONG)?.demand).toBe(hours(25, 22 + 21));
    expect(report.byProject).toEqual([
      { id: PRJ_OCTOBER, name: 'I31 只在十月的需求', demand: OCTOBERS.october },
      { id: PRJ_TWO_MONTHS, name: 'I31 跨两个月的需求', demand: hours(50, 22 + 21) },
      { id: PRJ_LONG, name: 'I31 跨出窗口的需求', demand: hours(25, 22 + 21) },
    ]);
    expect(report.by_role).toEqual([
      { role_name: 'I31 Role One', total_hours: hours(50, 22 + 21) + hours(25, 22 + 21) },
      { role_name: 'I31 Role Two', total_hours: OCTOBERS.october },
    ]);
    expect(report.by_project_type).toEqual([{ project_type_name: expect.any(String), total_hours: 434 }]);
    expect(report.by_project_type[0].total_hours).toBe(434);
    // 有需求的项目 / 角色 = 范围内有工时的那些；没填时间的开放需求不算
    expect(report.summary.total_projects).toBe(3);
    expect(report.summary.roles_with_demand).toBe(2);
  });

  test('B. 窗口从月中开始时，首月只算窗口内的那几天', async () => {
    const report = await service.getDemandReport({ startDate: '2026-10-15', endDate: '2026-10-31', scenarioId: BASELINE_SCENARIO_ID });
    // 10-15 ~ 10-31 有 12 个工作日：0.5 + 1.0 + 0.25 = 1.75 FTE × 12 × 8 = 168
    expect(report.timeline).toEqual([{ month: '2026-10', total_hours: 168 }]);
    expect(report.summary.total_hours).toBe(168);
  });

  test('C. 不给窗口时取数据自己的跨度', async () => {
    const report = await service.getDemandReport({ scenarioId: BASELINE_SCENARIO_ID });
    expect(report.timeline).toEqual([
      { month: '2026-09', total_hours: hours(25, 22) },        // 44
      { month: '2026-10', total_hours: 308 },
      { month: '2026-11', total_hours: 126 },
      { month: '2026-12', total_hours: hours(25, 23) },        // 46
    ]);
    expect(report.summary.total_hours).toBe(524);
    expect(report.summary.total_projects).toBe(3);
  });

  test('D. 只给起点或只给终点时，缺的那一头取数据边界', async () => {
    const onlyEnd = await service.getDemandReport({ endDate: '2026-10-31', scenarioId: BASELINE_SCENARIO_ID });
    // 终点 10-31：只取 10-31 之前开始的需求（三条都在），起点取最早的 9-01
    expect(onlyEnd.timeline.map((entry) => entry.month)).toEqual(['2026-09', '2026-10']);
    expect(onlyEnd.summary.total_hours).toBe(44 + 308);

    const onlyStart = await service.getDemandReport({ startDate: '2026-11-01', scenarioId: BASELINE_SCENARIO_ID });
    // 起点 11-01：只取 11-01 之后才结束的需求（PRJ_OCTOBER 不算），终点取最晚的 12-31
    expect(onlyStart.timeline.map((entry) => entry.month)).toEqual(['2026-11', '2026-12']);
    expect(onlyStart.summary.total_hours).toBe(126 + 46);
    expect(onlyStart.summary.total_projects).toBe(2);
  });

  test('E. 缺口页趋势线上的"需求"与需求页是同一个数', async () => {
    const [demand, gaps] = await Promise.all([
      service.getDemandReport({ ...WINDOW, scenarioId: BASELINE_SCENARIO_ID }),
      service.getGapsAnalysis(BASELINE_SCENARIO_ID, WINDOW),
    ]);
    expect(gaps.timeline.map((entry) => entry.period)).toEqual(['2026-10', '2026-11']);
    expect(gaps.timeline.map((entry) => entry.demand_hours)).toEqual(demand.timeline.map((entry) => entry.total_hours));
    for (const entry of gaps.timeline) {
      expect(entry.gap_hours).toBe(entry.demand_hours - entry.capacity_hours);
      expect(entry.capacity_hours).toBeGreaterThan(0);
    }
  });

  test('F. 趋势线上每个月的"需求"= 角色表各角色当月需求之和', async () => {
    const [report, roles] = await Promise.all([
      service.getDemandReport({ ...WINDOW, scenarioId: BASELINE_SCENARIO_ID }),
      roleCapacityGaps(db, BASELINE_SCENARIO_ID, WINDOW),
    ]);
    const roleDemand = roles.reduce((sum, role) => sum + role.total_demand_hours, 0);
    expect(Math.abs(roleDemand - report.summary.total_hours)).toBeLessThanOrEqual(0.01);
    // 角色表里没有产能的角色也带着它的需求（R3 只有一条没填时间的需求，不进工时）
    expect(roles.find((role) => role.role_id === R3)?.total_demand_hours).toBe(0);
  });

  test('G. 产能页的需求明细行按真实工作日重算整段工时', async () => {
    const capacity = await service.getCapacityReport({ ...WINDOW, scenarioId: BASELINE_SCENARIO_ID });
    const row = capacity.projectDemands.find((demand) => demand.project_id === PRJ_TWO_MONTHS)!;
    // 视图里的 5/7 口径是 171（0.5 × 60 天 × 5/7 × 8）；真实工作日是 43 天 → 172
    expect(Math.round(Number(row.demand_hours))).toBe(172);
  });

  test('H. 没填时间的需求不进任何窗口的工时与计数', async () => {
    const report = await service.getDemandReport({ ...WINDOW, scenarioId: BASELINE_SCENARIO_ID });
    expect(report.byProject.some((project) => project.id === PRJ_UNDATED)).toBe(false);
    expect(report.demandData.some((row) => row.project_id === PRJ_UNDATED)).toBe(false);
    expect(report.by_role.some((role) => role.role_name === 'I31 Role Three')).toBe(false);
  });
});
