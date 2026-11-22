/**
 * Utilization report — date-window aggregation and scenario slicing.
 *
 * Replaces tests/integration/utilization-report-api.test.ts, which had been
 * describe.skip since the controller gained req.logger, scenario headers and
 * the success envelope (a probe with the skip removed failed 6/6 on stale
 * request mocks). This file runs against the migration-built in-memory schema
 * and the production service/controller.
 *
 * FIXED 2026-11-22: getUtilizationReport used to collapse every row to
 * AVAILABLE (its SQL never selected utilization_status), so
 * summary.peopleOverutilized was always 0 and overutilized[] empty. The
 * classification is now computed from the report-window total against the
 * person's availability (same thresholds as person_utilization_view). The UI
 * cards were never affected (they recompute from total_allocation_percentage);
 * API/export consumers now get correct buckets.
 */
import { describe, test, expect, beforeAll, beforeEach, jest } from '@jest/globals';
import express from 'express';
import supertest from 'supertest';
import { db, TEST_PROJECT_SUB_TYPE_ID, TEST_PROJECT_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';
import { ReportingController } from '../../../src/server/api/controllers/ReportingController';

jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const ROLE_ID = 'util-report-role-1';
const PERSON_ID = 'util-report-person-1';
const PERSON_ROLE_ID = 'util-report-person-role-1';
const PROJECT_A = 'util-report-project-a';
const PROJECT_B = 'util-report-project-b';
const BRANCH_ID = 'util-report-branch-1';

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

const service = () => new ReportDataService(db);

async function clearAssignments(): Promise<void> {
  await db('scenario_project_assignments')
    .whereIn('scenario_id', [BASELINE_SCENARIO_ID, BRANCH_ID])
    .del();
}

async function seedAssignment(
  scenarioId: string,
  projectId: string,
  allocation: number,
  start: string | null = '2026-01-01',
  end: string | null = '2026-03-31'
): Promise<void> {
  await db('scenario_project_assignments').insert({
    id: `${scenarioId}-${projectId}-${allocation}`,
    scenario_id: scenarioId,
    project_id: projectId,
    person_id: PERSON_ID,
    role_id: ROLE_ID,
    allocation_percentage: allocation,
    assignment_date_mode: 'fixed',
    start_date: start,
    end_date: end,
    status: 'active',
    change_type: 'added',
  });
}

function personRow(report: any): any {
  return report.utilizationData.find((row: any) => String(row.person_id) === PERSON_ID);
}

beforeAll(async () => {
  await db('roles').insert({ id: ROLE_ID, name: 'Util Report Engineer' });
  await db('people').insert({
    id: PERSON_ID,
    name: 'Util Report Person',
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
    is_active: 1,
  });
  await db('person_roles').insert({
    id: PERSON_ROLE_ID,
    person_id: PERSON_ID,
    role_id: ROLE_ID,
    is_primary: 1,
  });
  for (const [id, name] of [
    [PROJECT_A, 'Util Report A'],
    [PROJECT_B, 'Util Report B'],
  ] as const) {
    await db('projects').insert({
      id,
      name,
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      project_type_id: TEST_PROJECT_TYPE_ID,
      include_in_demand: 1,
      priority: 'P1',
      aspiration_start: '2026-01-01',
      aspiration_finish: '2026-12-31',
    });
  }
  await db('scenarios').insert({
    id: BASELINE_SCENARIO_ID,
    name: 'Baseline',
    created_by: PERSON_ID,
    status: 'active',
    scenario_type: 'baseline',
  });
  await db('scenarios').insert({
    id: BRANCH_ID,
    name: 'Util Report Branch',
    parent_scenario_id: BASELINE_SCENARIO_ID,
    created_by: PERSON_ID,
    status: 'active',
    scenario_type: 'branch',
  });

  app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).logger = loggerStub;
    next();
  });
  controller = new ReportingController();
  (controller as any).db = db;
  app.get('/api/reporting/utilization', (req, res) => controller.getUtilizationReport(req as any, res));
  request = supertest(app);
});

beforeEach(clearAssignments);

// No afterAll cleanup: tests/integration/setup.ts (setupFilesAfterEnv) owns the
// in-memory DB and destroys it after the file; a teardown query here races the
// connection teardown. Rows stay isolated because each Jest worker gets its own
// :memory: database and beforeEach clears assignments.

describe('utilization report: date window', () => {
  test('aggregates in-window allocations per person', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 50);
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_B, 30);

    const report = await service().getUtilizationReport({
      startDate: '2026-01-15',
      endDate: '2026-02-15',
    });
    const row = personRow(report);

    expect(row).toBeDefined();
    expect(Number(row.total_allocation_percentage)).toBe(80);
    expect(Number(row.project_count)).toBe(2);
    expect(report.summary.averageUtilization).toBe(80);
  });

  test('excludes assignments outside the requested window', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 50);

    const report = await service().getUtilizationReport({
      startDate: '2026-05-01',
      endDate: '2026-06-30',
    });
    const row = personRow(report);

    expect(Number(row.total_allocation_percentage)).toBe(0);
    expect(Number(row.project_count)).toBe(0);
    expect(report.summary.averageUtilization).toBe(0);
  });

  test('falls back to project aspiration when assignment dates are null', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 50, null, null);

    const report = await service().getUtilizationReport({
      startDate: '2026-01-15',
      endDate: '2026-02-15',
    });
    expect(Number(personRow(report).total_allocation_percentage)).toBe(50);
  });

  test('flags high overallocation from the window total', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 160);

    const report = await service().getUtilizationReport({
      startDate: '2026-01-15',
      endDate: '2026-02-15',
    });
    const row = personRow(report);
    expect(Number(row.total_allocation_percentage)).toBe(160);
    expect(row.allocation_warning).toBe('high_overallocation');
    expect(Number(row.display_allocation_percentage)).toBe(160);
  });

  // Fixed 2026-11-22: the report used to collapse every row to AVAILABLE (the
  // SQL never selected utilization_status), so peopleOverutilized was always 0.
  // Classification is now computed from the report-window total against the
  // person's availability, with the same thresholds as person_utilization_view.
  test('summary classifies over-allocation from the window total', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 150);

    const report = await service().getUtilizationReport({
      startDate: '2026-01-15',
      endDate: '2026-02-15',
    });
    expect(report.summary.peopleOverutilized).toBe(1);
    expect(report.overutilized).toHaveLength(1);
    expect(report.overutilized[0].allocation_status).toBe('OVER_ALLOCATED');
  });

  // 复审 #4（2026-11-22）：行分类 → 分组数组 → 汇总人数 三层一致性，
  // 覆盖共享原语 utilizationTier 的全部分支与阈值边界（含可用率 0 →
  // Unavailable 前置分支，此前手抄版漏掉；100 严格大于 → 满载不算超载）。
  // 该文件只有这一个 person，故 summary 计数非 0 即 1，无歧义。
  test.each([
    // [availability%, window load%, expected row status, in over group, in under group]
    [0, 50, 'UNAVAILABLE', false, false],
    [0, 0, 'UNAVAILABLE', false, false],
    [100, 0, 'AVAILABLE', false, true],
    [100, 50, 'PARTIALLY_ALLOCATED', false, true],
    [100, 80, 'FULLY_ALLOCATED', false, false],
    [100, 100, 'FULLY_ALLOCATED', false, false],
    [100, 101, 'OVER_ALLOCATED', true, false],
    [80, 100, 'OVER_ALLOCATED', true, false],
  ])(
    'tier consistency: availability %d%%, load %d%% -> %s',
    async (availability, load, expectedStatus, inOver, inUnder) => {
      await db('people').where({ id: PERSON_ID }).update({ default_availability_percentage: availability });
      if (load > 0) await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, load);

      const report = await service().getUtilizationReport({
        startDate: '2026-01-15',
        endDate: '2026-02-15',
      });
      const row = personRow(report);
      expect(row.allocation_status).toBe(expectedStatus);

      const inOverGroup = report.overutilized.some((p: any) => String(p.person_id) === PERSON_ID);
      const inUnderGroup = report.underutilized.some((p: any) => String(p.person_id) === PERSON_ID);
      expect(inOverGroup).toBe(inOver);
      expect(inUnderGroup).toBe(inUnder);

      expect(report.summary.peopleOverutilized).toBe(inOver ? 1 : 0);
      expect(report.summary.peopleUnderutilized).toBe(inUnder ? 1 : 0);
    }
  );
});

describe('utilization report: scenario header', () => {
  test('serves the requested scenario slice over HTTP', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 50);
    await seedAssignment(BRANCH_ID, PROJECT_A, 80);

    const baseline = await request
      .get('/api/reporting/utilization')
      .set('x-scenario-id', BASELINE_SCENARIO_ID)
      .query({ startDate: '2026-01-15', endDate: '2026-02-15' });
    const branch = await request
      .get('/api/reporting/utilization')
      .set('x-scenario-id', BRANCH_ID)
      .query({ startDate: '2026-01-15', endDate: '2026-02-15' });

    expect(baseline.status).toBe(200);
    expect(branch.status).toBe(200);
    expect(Number(personRow(baseline.body.data).total_allocation_percentage)).toBe(50);
    expect(Number(personRow(branch.body.data).total_allocation_percentage)).toBe(80);
  });
});
