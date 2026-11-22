/**
 * Allocation bounds (0 < allocation_percentage <= 200) on the REAL schema and
 * HTTP paths — create AND update.
 *
 * Ports the boundary cases from the deleted describe.skip suite
 * tests/integration/allocation-validation.test.ts (2026-11-22): its create-side
 * 0/>200 rejections were already covered by redline journeys, but exactly-200
 * acceptance and the update-path bounds had no executed oracle. The bulk of
 * that dead suite's mock-era assertions are superseded by
 * assignment-write-safety + redline journeys and were dropped, not revived.
 */
import { describe, test, expect, beforeAll } from '@jest/globals';
import express from 'express';
import supertest from 'supertest';
import { randomUUID } from 'crypto';
import { db, TEST_PROJECT_SUB_TYPE_ID } from '../setup';
import { BASELINE_SCENARIO_ID } from '../../../src/server/services/calc/effectiveAssignments';
import { AssignmentsController } from '../../../src/server/api/controllers/AssignmentsController';

const SUFFIX = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
const PERSON_ID = `alloc-person-${SUFFIX}`;
const ROLE_ID = `alloc-role-${SUFFIX}`;
const PROJECT_ID = `alloc-project-${SUFFIX}`;

let request: ReturnType<typeof supertest>;

const basePayload = () => ({
  project_id: PROJECT_ID,
  person_id: PERSON_ID,
  role_id: ROLE_ID,
  assignment_date_mode: 'fixed' as const,
  start_date: '2026-03-01',
  end_date: '2026-03-31',
});

async function seedScenarioRow(allocation: number) {
  const row = {
    id: randomUUID(),
    scenario_id: BASELINE_SCENARIO_ID,
    project_id: PROJECT_ID,
    person_id: PERSON_ID,
    role_id: ROLE_ID,
    phase_id: null,
    allocation_percentage: allocation,
    status: 'active',
    assignment_date_mode: 'fixed',
    start_date: '2026-03-01',
    end_date: '2026-03-31',
    computed_start_date: '2026-03-01',
    computed_end_date: '2026-03-31',
    version: 1,
    created_at: new Date(),
    updated_at: new Date(),
  };
  await db('scenario_project_assignments').insert(row);
  return row;
}

beforeAll(async () => {
  await db('people').insert({
    id: PERSON_ID,
    name: `Alloc Person ${SUFFIX}`,
    email: `alloc-${SUFFIX}@example.com`,
    worker_type: 'FTE',
    default_availability_percentage: 100,
    default_hours_per_day: 8,
  });
  await db('roles').insert({ id: ROLE_ID, name: `Alloc Role ${SUFFIX}` });
  await db('projects').insert({
    id: PROJECT_ID,
    name: `Alloc Project ${SUFFIX}`,
    project_sub_type_id: TEST_PROJECT_SUB_TYPE_ID,
    aspiration_start: '2026-03-01',
    aspiration_finish: '2026-03-31',
    created_at: new Date(),
    updated_at: new Date(),
  });
  const baseline = await db('scenarios').where('id', BASELINE_SCENARIO_ID).first();
  if (!baseline) {
    await db('scenarios').insert({
      id: BASELINE_SCENARIO_ID,
      name: 'Baseline',
      created_by: PERSON_ID,
      status: 'active',
      scenario_type: 'baseline',
    });
  }

  const assignments = new AssignmentsController();
  (assignments as any).db = db;
  const app = express();
  app.use(express.json());
  app.use((req, _res, next) => {
    (req as any).user = { id: PERSON_ID, name: 'Alloc Tester' };
    (req as any).logger = { info() {}, debug() {}, warn() {}, error() {} };
    (req as any).logAuditEvent = async () => undefined;
    next();
  });
  app.post('/api/assignments', (req, res) => assignments.create(req, res));
  app.put('/api/assignments/:id', (req, res) => assignments.update(req, res));
  request = supertest(app);
});

describe('allocation bounds (real schema, HTTP paths)', () => {
  test('create accepts the 200 boundary and rejects just past it / at zero', async () => {
    const atBoundary = await request
      .post('/api/assignments')
      .send({ ...basePayload(), allocation_percentage: 200 });
    expect(atBoundary.status).toBe(200);
    expect(atBoundary.body.data.allocation_percentage).toBe(200);
    // Over-allocation warns but never blocks (capacity is advisory).
    expect(String(atBoundary.body.data.warning)).toMatch(/overallocat/i);

    const over = await request
      .post('/api/assignments')
      .send({ ...basePayload(), allocation_percentage: 201 });
    expect(over.status).toBe(400);

    const zero = await request
      .post('/api/assignments')
      .send({ ...basePayload(), allocation_percentage: 0 });
    expect(zero.status).toBe(400);
  });

  test('update rejects out-of-bounds allocations and keeps the row unchanged', async () => {
    const seeded = await seedScenarioRow(20);

    const over = await request
      .put(`/api/assignments/${seeded.id}`)
      .send({ allocation_percentage: 250 });
    expect(over.status).toBe(400);

    const zero = await request
      .put(`/api/assignments/${seeded.id}`)
      .send({ allocation_percentage: 0 });
    expect(zero.status).toBe(400);

    const after = await db('scenario_project_assignments').where({ id: seeded.id }).first();
    expect(after.allocation_percentage).toBe(20);

    const toBoundary = await request
      .put(`/api/assignments/${seeded.id}`)
      .send({ allocation_percentage: 200 });
    expect(toBoundary.status).toBe(200);
  });
});
