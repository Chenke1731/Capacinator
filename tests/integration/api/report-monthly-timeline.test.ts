/**
 * I27（2026-11-24）：报表的月度时间线必须是"当月"的量。
 *
 * 事故：需求月度时间线把与当月有重叠的需求的整段工时全额计入当月——一条跨两个月的
 * 174 小时需求在两个月里各记 174。开发库实测每月需求被放大约两倍（11 月 5566 对 2430），
 * 趋势图看上去像"需求远超产能"。缺口趋势则更早就是前端按 ×0.8 / ×0.5 编的两个点。
 *
 * 三层断言：
 *  A. 分摊口径：跨月需求按与当月的重叠天数分摊，各月之和守恒（± 舍入）；
 *  B. 窗口截断：窗口从月中开始时，首月只算窗口内的那几天；
 *  C. 缺口时间线：每一点的缺口 = 需求 − 产能，产能与容量报表的月度时间线同值。
 *
 * 变异自证（人工）：把 generateDemandTimeline 的月查询换回 SUM(demand_hours) → A、B 红；
 * 把缺口时间线的 gap 改成 demand × 0.8 → C 红。
 */
import { describe, test, expect, beforeAll, jest } from '@jest/globals';
import { db, TEST_PROJECT_TYPE_ID, TEST_PROJECT_SUB_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';

jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const ROLE_ID = 'i27-role-1';
const PERSON_ID = 'i27-person-1';
const PROJECT_TWO_MONTHS = 'i27-project-two-months';

// 分摊公式（与 project_demands_view.demand_hours 同式）：allocation × 重叠天数 × 5/7 × 8
const prorated = (allocationPct: number, overlapDays: number) => Math.round(allocationPct / 100 * overlapDays * (5 / 7) * 8);

let service: ReportDataService;

beforeAll(async () => {
  await db('roles').insert({ id: ROLE_ID, name: 'I27 Engineer' });
  await db('people').insert({
    id: PERSON_ID,
    name: 'I27 FTE',
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
    is_active: 1,
  });
  await db('person_roles').insert({ id: 'i27-pr-1', person_id: PERSON_ID, role_id: ROLE_ID, is_primary: 1 });
  await db('projects').insert({
    id: PROJECT_TWO_MONTHS,
    name: 'I27 跨两个月的需求',
    project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
    project_type_id: TEST_PROJECT_TYPE_ID,
    include_in_demand: 1,
    priority: 'P1',
    // 2026-10-01 ~ 2026-11-30：61 个日历日；日期模式缺省 → 视图取项目的 aspira­tion 起止
    aspiration_start: '2026-10-01',
    aspiration_finish: '2026-11-30',
  });
  if (!(await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).first())) {
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: '基线',
      created_by: PERSON_ID,
      status: 'active',
      scenario_type: 'baseline',
    });
  }
  await db('scenario_project_assignments').insert({
    id: 'i27-asg-1',
    scenario_id: BASELINE_SCENARIO_ID,
    project_id: PROJECT_TWO_MONTHS,
    person_id: PERSON_ID,
    role_id: ROLE_ID,
    allocation_percentage: 50,
    status: 'active',
    change_type: 'added',
  });
  service = new ReportDataService(db);
});

describe('I27 报表月度时间线', () => {
  test('A. 跨月需求按与当月的重叠天数分摊，各月之和守恒', async () => {
    const report = await service.getDemandReport({
      startDate: '2026-10-01',
      endDate: '2026-11-30',
      scenarioId: BASELINE_SCENARIO_ID,
    });

    // 10 月 31 天；11 月只算到 11-29——视图的 demand_hours 是 julianday(end) − julianday(start)，
    // 结束日当天不计（61 个日历日算 60 天）。月度分摊沿用同一约定，各月之和才等于总需求。
    // 旧口径两个月各记整段 171。
    expect(report.timeline).toEqual([
      { month: '2026-10', total_hours: prorated(50, 31) },
      { month: '2026-11', total_hours: prorated(50, 29) },
    ]);
    expect(report.timeline[0].total_hours).not.toBe(report.timeline[1].total_hours);

    const wholeSpan = await db('project_demands_view').where({ project_id: PROJECT_TWO_MONTHS }).first();
    const sum = report.timeline.reduce((s, e) => s + e.total_hours, 0);
    expect(Math.abs(sum - Number(wholeSpan.demand_hours))).toBeLessThanOrEqual(1);
  });

  test('B. 窗口从月中开始时，首月只算窗口内的那几天', async () => {
    const report = await service.getDemandReport({
      startDate: '2026-10-15',
      endDate: '2026-10-31',
      scenarioId: BASELINE_SCENARIO_ID,
    });
    // 10-15 ~ 10-31（含）= 17 天
    expect(report.timeline).toEqual([{ month: '2026-10', total_hours: prorated(50, 17) }]);
  });

  test('C. 缺口时间线：每一点的缺口 = 需求 − 产能，产能与容量报表同值', async () => {
    const filters = { startDate: '2026-10-01', endDate: '2026-11-30' };
    const [gaps, capacity] = await Promise.all([
      service.getGapsAnalysis(BASELINE_SCENARIO_ID, { ...filters, scenarioId: undefined } as never),
      service.getCapacityReport({ ...filters, scenarioId: BASELINE_SCENARIO_ID }),
    ]);

    expect(gaps.timeline.map((e) => e.period)).toEqual(['2026-10', '2026-11']);
    for (const entry of gaps.timeline) {
      const capacityEntry = capacity.timeline.find((e) => e.period === entry.period);
      expect(capacityEntry).toBeDefined();
      expect(entry.capacity_hours).toBe(capacityEntry.capacity);
      expect(entry.capacity_hours).toBeGreaterThan(0);
      expect(entry.gap_hours).toBe(entry.demand_hours - entry.capacity_hours);
    }
    expect(gaps.timeline[0].demand_hours).toBe(prorated(50, 31));
  });

  test('没给日期窗口时，时间线取数据自己的跨度', async () => {
    const report = await service.getDemandReport({ scenarioId: BASELINE_SCENARIO_ID });
    // 其它套件的种子可能留下别的需求行；本条只断言自己这条需求覆盖的月份都在、且按分摊
    const october = report.timeline.find((e) => e.month === '2026-10');
    expect(october).toBeDefined();
    expect(october.total_hours).toBeGreaterThanOrEqual(prorated(50, 31));
  });
});
