/**
 * I22b 债-2（P1）：场景分叉写入语句数守卫。
 *
 * 旧实现逐行 insert：250 条分配 = 250 条写语句，SQLite 单写锁下持锁时间
 * 随行数线性增长。新实现按表分块（50 行/语句）：250 条 = 5 条语句。
 * 变异自证：把 FORK_INSERT_CHUNK 改成 1 → 255 条语句，本用例必红。
 */
import { describe, test, expect, beforeAll } from '@jest/globals';
import { randomUUID } from 'node:crypto';
import { db, createTestUser, createTestProject, createTestRole } from '../setup';
import { ScenarioForkService } from '../../../src/server/services/scenarios/ScenarioForkService';

const PARENT_ID = `fork-parent-${randomUUID()}`;
const CHILD_ID = `fork-child-${randomUUID()}`;
const ASSIGNMENT_ROWS = 250;
const PHASE_ROWS = 5;

const insertCounts = { assignments: 0, phases: 0, other: 0 };
let listener: ((query: { sql: string }) => void) | null = null;
beforeAll(async () => {
  const person = await createTestUser({ id: `fork-person-${randomUUID()}` });
  const role = await createTestRole({ id: `fork-role-${randomUUID()}`, name: `Fork Role ${randomUUID()}` });
  const phaseId = `fork-phase-${randomUUID()}`;
  await db('project_phases').insert({ id: phaseId, name: `Fork Phase ${randomUUID()}`, order_index: 1 });

  const projectIds: string[] = [];
  for (let i = 0; i < 16; i += 1) {
    const project = await createTestProject({ id: `fork-project-${i}-${randomUUID()}` });
    projectIds.push(project.id);
  }

  await db('scenarios').insert([
    { id: PARENT_ID, name: `Fork Parent ${randomUUID()}`, created_by: person.id, scenario_type: 'branch' },
    { id: CHILD_ID, name: `Fork Child ${randomUUID()}`, created_by: person.id, scenario_type: 'branch' }
  ]);

  const assignments: Record<string, any>[] = [];
  for (let i = 0; i < ASSIGNMENT_ROWS; i += 1) {
    assignments.push({
      id: `fork-a-${i}-${randomUUID()}`,
      scenario_id: PARENT_ID,
      project_id: projectIds[i % projectIds.length],
      person_id: person.id,
      role_id: role.id,
      phase_id: null,
      allocation_percentage: 10,
      status: 'active',
      is_primary: 0,
      assignment_date_mode: 'fixed',
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      computed_start_date: '2026-01-01',
      computed_end_date: '2026-12-31',
      change_type: 'added'
    });
  }
  await db('scenario_project_assignments').insert(assignments);

  await db('scenario_project_phases').insert(
    Array.from({ length: PHASE_ROWS }, (_, i) => ({
      id: `fork-p-${i}-${randomUUID()}`,
      scenario_id: PARENT_ID,
      project_id: projectIds[i],
      phase_id: phaseId,
      start_date: '2026-01-01',
      end_date: '2026-12-31',
      change_type: 'added'
    }))
  );
});

// 共享内存库由 tests/integration/setup.ts 在文件结束后销毁；
// 文件内不做跨文件清理（afterAll 查询会与销毁竞态，2026-11-23 实录）。

describe('scenario fork insert batching (I22b 债-2)', () => {
  test('fork uses a bounded number of insert statements, not one per row', async () => {
    listener = (query: { sql: string }) => {
      if (!/^insert/i.test(query.sql)) return;
      if (query.sql.includes('scenario_project_assignments')) insertCounts.assignments += 1;
      else if (query.sql.includes('scenario_project_phases')) insertCounts.phases += 1;
      else insertCounts.other += 1;
    };
    db.on('query', listener);

    await db.transaction(async (trx) => {
      await new ScenarioForkService().forkFromParent(trx, CHILD_ID, PARENT_ID);
    });

    const copiedAssignments = await db('scenario_project_assignments')
      .where({ scenario_id: CHILD_ID })
      .count('* as count')
      .first();
    const copiedPhases = await db('scenario_project_phases')
      .where({ scenario_id: CHILD_ID })
      .count('* as count')
      .first();
    expect(Number(copiedAssignments?.count)).toBe(ASSIGNMENT_ROWS);
    expect(Number(copiedPhases?.count)).toBe(PHASE_ROWS);

    // 固定上界（不读实现常量）：250 行 / 50 行每语句 = 5；逐行实现 = 250。
    // 若实现改成逐行，下面的断言必红——这就是守卫。
    expect(insertCounts.assignments).toBeLessThanOrEqual(5);
    expect(insertCounts.phases).toBe(1);
    expect(insertCounts.other).toBe(0);
    expect(insertCounts.assignments + insertCounts.phases).toBeLessThan(ASSIGNMENT_ROWS);
  });
});
