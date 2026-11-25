/**
 * I36（2026-11-25）：项目需求接口的工时与 FTE 走真实工作日。
 *
 * 此前 getProjectDemands 直接外发视图列 demand_hours（日历日 × 5/7、结束日不计），
 * FTE 又用 日历天 × 5/7 反算——同一需求在项目页与报表页是两个数。
 *
 * 断言：
 *  A. 阶段日期 2026-10-05（周一）~ 10-09（周五）、投入 50%
 *     → 工时 20（0.5 × 5 个工作日 × 8），旧口径是 11（0.5 × 4 天 × 5/7 × 8）；FTE = 0.5
 *  B. 固定日期 10-03（周六）~ 10-11（周日）、投入 25%
 *     → 5 个工作日 → 工时 10，FTE = 0.25
 *  C. 阶段合计与项目合计 = 明细之和
 *
 * 变异自证（人工）：把工时换回视图列 → A/B 红；FTE 换回 日历天 × 5/7 → FTE 断言红。
 */
import { describe, test, expect, beforeAll } from '@jest/globals';
import { db, TEST_PROJECT_TYPE_ID, TEST_PROJECT_SUB_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { DemandCalculationService } from '../../../src/server/services/demand/DemandCalculationService';

const ROLE = 'i36-role';
const PERSON_A = 'i36-person-a';
const PERSON_B = 'i36-person-b';
const PRJ = 'i36-project';
const PHASE = 'i36-phase';
const TIMELINE = 'i36-timeline';

beforeAll(async () => {
  await db('roles').insert({ id: ROLE, name: 'I36 Role' });
  await db('people').insert([PERSON_A, PERSON_B].map((id, index) => ({
    id,
    name: `I36 Person ${index + 1}`,
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
    is_active: 1,
  })));
  await db('person_roles').insert([
    { id: 'i36-pr-a', person_id: PERSON_A, role_id: ROLE, is_primary: 1 },
    { id: 'i36-pr-b', person_id: PERSON_B, role_id: ROLE, is_primary: 1 },
  ]);
  await db('projects').insert({
    id: PRJ,
    name: 'I36 Project',
    project_type_id: TEST_PROJECT_TYPE_ID,
    project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
    include_in_demand: 1,
    priority: 'P1',
  });
  await db('project_phases').insert({ id: PHASE, name: 'I36 Phase', order_index: 1 });
  // 场景行可能已被别的测试建过——外键要求存在，但不能重复插入
  if (!(await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).first())) {
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: '基线',
      created_by: PERSON_A,
      status: 'active',
      scenario_type: 'baseline',
    });
  }
  await db('project_phases_timeline').insert({
    id: TIMELINE,
    project_id: PRJ,
    phase_id: PHASE,
    start_date: '2026-10-05',
    end_date: '2026-10-09',
  });
  await db('scenario_project_assignments').insert([
    // 阶段模式：日期回落到阶段时间线（周一 ~ 周五）
    {
      id: 'i36-asg-week',
      scenario_id: BASELINE_SCENARIO_ID,
      project_id: PRJ,
      person_id: PERSON_A,
      role_id: ROLE,
      phase_id: PHASE,
      allocation_percentage: 50,
      assignment_date_mode: 'phase',
      status: 'active',
      change_type: 'added',
    },
    // 固定日期：跨两个周末（周六 ~ 下周日）
    {
      id: 'i36-asg-crossing',
      scenario_id: BASELINE_SCENARIO_ID,
      project_id: PRJ,
      person_id: PERSON_B,
      role_id: ROLE,
      phase_id: PHASE,
      allocation_percentage: 25,
      assignment_date_mode: 'fixed',
      start_date: '2026-10-03',
      end_date: '2026-10-11',
      status: 'active',
      change_type: 'added',
    },
  ]);
});

describe('I36 项目需求：真实工作日口径', () => {
  test('工时 = 投入比例 × 相交工作日 × 8；FTE = 投入比例', async () => {
    const service = new DemandCalculationService(db);
    const result = await service.getProjectDemands(PRJ);
    expect(result).not.toBeNull();

    const week = result!.demands.find((demand) => demand.start_date === '2026-10-05');
    expect(week).toBeTruthy();
    expect(week!.demand_hours).toBe(20); // 0.5 × 5 × 8（旧口径 11）
    expect(week!.demand_fte).toBeCloseTo(0.5, 6);

    const crossing = result!.demands.find((demand) => demand.start_date === '2026-10-03');
    expect(crossing).toBeTruthy();
    expect(crossing!.demand_hours).toBe(10); // 0.25 × 5 × 8（9 个日历天里只有 5 个工作日）
    expect(crossing!.demand_fte).toBeCloseTo(0.25, 6);

    expect(result!.phases).toHaveLength(1);
    expect(result!.phases[0].total_hours).toBe(30);
    expect(result!.phases[0].total_fte).toBeCloseTo(0.75, 6);
    expect(result!.summary.total_hours).toBe(30);
    expect(result!.summary.total_fte).toBeCloseTo(0.75, 6);
  });
});
