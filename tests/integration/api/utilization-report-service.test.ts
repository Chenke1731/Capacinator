/**
 * Utilization report — date-window aggregation and scenario slicing.
 *
 * Replaces tests/integration/utilization-report-api.test.ts, which had been
 * describe.skip since the controller gained req.logger, scenario headers and
 * the success envelope (a probe with the skip removed failed 6/6 on stale
 * request mocks). This file runs against the migration-built in-memory schema
 * and the production service/controller.
 *
 * KNOWN BUG (pinned by the test.failing case below): getUtilizationReport's
 * SQL does not select utilization_status, so transformUtilizationReportData
 * maps every row to AVAILABLE. summary.peopleOverutilized is always 0 and the
 * overutilized[] array is always empty, even for a 150% assignment. The UI
 * recomputes its cards from total_allocation_percentage, so only API/export
 * consumers see the wrong classification.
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

  // When the SQL selects utilization_status (or computes the relative
  // classification from the window total), this expectation flips and Jest
  // reports "Failing test passed unexpectedly", which is the signal to remove
  // the test.failing wrapper.
  test.failing('summary classifies over-allocation (known bug: SQL omits utilization_status)', async () => {
    await seedAssignment(BASELINE_SCENARIO_ID, PROJECT_A, 150);

    const report = await service().getUtilizationReport({
      startDate: '2026-01-15',
      endDate: '2026-02-15',
    });
    expect(report.summary.peopleOverutilized).toBe(1);
    expect(report.overutilized).toHaveLength(1);
  });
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
