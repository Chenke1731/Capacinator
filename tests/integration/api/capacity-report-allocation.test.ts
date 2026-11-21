/**
 * Capacity report — person-level allocation percentage (production path).
 *
 * Replaces the e2e case skipped since 2026-09-25
 * (tests/e2e/suites/reports/capacity-report-data-structure.spec.ts). That case
 * could not pass: the TestDataHelpers → apiContext chain silently dropped the
 * created assignment ("Created test assignment (id: undefined)"), so the e2e
 * could only ever read a 0% person. The protection is SQL/view semantics, so
 * it belongs on the migration-built schema, not in a browser helper.
 *
 * Mutation self-check (2026-11-21): expected 50 → 0/60 turns this red via
 * ReportDataService.getCapacityReport, i.e. the assertion reads the production
 * person_utilization_view path rather than a copy of its SQL.
 */
import { describe, test, expect, beforeAll, afterAll, jest } from '@jest/globals';
import { db, TEST_PROJECT_SUB_TYPE_ID, TEST_PROJECT_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { ReportDataService } from '../../../src/server/services/reports/ReportDataService';

jest.mock('../../../src/server/database/index.js', () => ({
  db: require('../setup').db,
}));

const ROLE_ID = 'cap-alloc-role-1';
const PERSON_ID = 'cap-alloc-person-1';
const PERSON_ROLE_ID = 'cap-alloc-person-role-1';
const PROJECT_ID = 'cap-alloc-project-1';
const ASSIGNMENT_ID = 'cap-alloc-assignment-1';

describe('capacity report: assignment allocation percentage', () => {
  beforeAll(async () => {
    await db('roles').insert({ id: ROLE_ID, name: 'Capacity Alloc Engineer' });
    await db('people').insert({
      id: PERSON_ID,
      name: 'Capacity Alloc Person',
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
    await db('projects').insert({
      id: PROJECT_ID,
      name: 'Capacity Alloc Project',
      project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
      project_type_id: TEST_PROJECT_TYPE_ID,
      include_in_demand: 1,
      priority: 'P1',
      aspiration_start: '2020-01-01',
      aspiration_finish: '2030-12-31',
    });
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: 'Baseline',
      created_by: PERSON_ID,
      status: 'active',
      scenario_type: 'baseline',
    });
    await db('scenario_project_assignments').insert({
      id: ASSIGNMENT_ID,
      scenario_id: BASELINE_SCENARIO_ID,
      project_id: PROJECT_ID,
      person_id: PERSON_ID,
      role_id: ROLE_ID,
      allocation_percentage: 50,
      assignment_date_mode: 'fixed',
      start_date: '2020-01-01',
      end_date: '2030-12-31',
      status: 'active',
      change_type: 'added',
    });
  });

  afterAll(async () => {
    await db('scenario_project_assignments').where({ id: ASSIGNMENT_ID }).del();
    await db('projects').where({ id: PROJECT_ID }).del();
    await db('person_roles').where({ id: PERSON_ROLE_ID }).del();
    await db('people').where({ id: PERSON_ID }).del();
    await db('roles').where({ id: ROLE_ID }).del();
    await db('scenarios').where({ id: BASELINE_SCENARIO_ID }).del();
  });

  test('person row reflects the 50% assignment through getCapacityReport', async () => {
    const service = new ReportDataService(db);
    const report = await service.getCapacityReport({});
    const row = report.personUtilization.find((person) => String(person.person_id) === PERSON_ID);

    expect(row).toBeDefined();
    expect(Number(row!.total_allocation_percentage)).toBe(50);
    expect(row!.utilization_status).toBe('Partially-allocated');

    // The transformed slice feeds the UI buckets; it must carry the same
    // percentage and the mapped status, not a second computation.
    const transformed = report.utilizationData.find((person) => String(person.person_id) === PERSON_ID);
    expect(transformed).toBeDefined();
    expect(Number(transformed!.total_allocation_percentage)).toBe(50);
    expect(transformed!.allocation_status).toBe('PARTIALLY_ALLOCATED');
  });
});
