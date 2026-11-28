import { describe, test, expect, beforeAll, afterAll } from '@jest/globals';
import { readdirSync } from 'fs';
import path from 'path';
import knex from 'knex';

const DIR = path.resolve('src/server/database/migrations');
const load = () => readdirSync(DIR).filter((f) => f.endsWith('.ts')).sort().map((file) => ({
  name: file,
  ...(require(path.join(DIR, file)) as any),
}));

describe('082 迭代六节点检查清单迁移', () => {
  let db: any;
  beforeAll(() => {
    db = knex({ client: 'better-sqlite3', connection: { filename: ':memory:' }, useNullAsDefault: true });
  });
  afterAll(async () => { await db.destroy(); });

  test('补齐六固定节点、保留自定义节点，down 只移除固定节点', async () => {
    const migrations = load();
    const migration = migrations.find((m) => m.name === '082_iteration_milestone_checklist.ts');
    expect(migration).toBeTruthy();
    for (const step of migrations.filter((m) => m.name < migration.name)) await step.up(db);

    await db('iterations').insert({
      id: 'it-checklist', name: '清单迁移测试', start_date: '2026-11-01', end_date: '2026-11-30',
      created_at: new Date(), updated_at: new Date(),
    });
    await db('iteration_milestones').insert({
      id: 'ms-custom-1', iteration_id: 'it-checklist', label: '提测', date: '2026-11-15',
      position: 0, created_at: new Date(), updated_at: new Date(),
    });

    await migration.up(db);

    const fixed = await db('iteration_milestones').where({ iteration_id: 'it-checklist' }).whereNotNull('node_type').orderBy('position');
    expect(fixed.map((r: any) => r.node_type)).toEqual([
      'start', 'deliverable_review', 'code', 'integration', 'test_handoff', 'close',
    ]);
    expect(fixed.map((r: any) => r.label)).toEqual(['开工', '交付件评审', 'Code', '联调', '转测', '结项']);
    expect(fixed.find((r: any) => r.node_type === 'start')).toMatchObject({ date: '2026-11-01', unscheduled: 0 });
    expect(fixed.find((r: any) => r.node_type === 'close')).toMatchObject({ date: '2026-11-30', unscheduled: 0 });
    expect(fixed.find((r: any) => r.node_type === 'integration')).toMatchObject({ unscheduled: 1, not_applicable: 0 });
    expect(await db('iteration_milestones').where({ id: 'ms-custom-1' }).first()).toMatchObject({ node_type: null, label: '提测' });

    const columns = (await db.raw('PRAGMA table_info(iteration_milestones)')).map((c: any) => c.name);
    for (const col of ['node_type', 'owner_id', 'not_applicable', 'unscheduled', 'completed_at', 'completed_by']) {
      expect(columns).toContain(col);
    }
    await expect(db('iteration_milestones').insert({
      id: 'dup', iteration_id: 'it-checklist', node_type: 'integration', label: '联调', date: '2026-11-01', position: 3,
    })).rejects.toBeTruthy();

    await migration.down(db);
    expect(await db('iteration_milestones').where({ iteration_id: 'it-checklist' })).toHaveLength(1);
    expect(await db('iteration_milestones').where({ id: 'ms-custom-1' }).first()).toMatchObject({ label: '提测' });
    const afterDown = (await db.raw('PRAGMA table_info(iteration_milestones)')).map((c: any) => c.name);
    expect(afterDown).not.toContain('node_type');
    expect(afterDown).not.toContain('completed_at');

    await migration.up(db);
    expect(await db('iteration_milestones').where({ iteration_id: 'it-checklist' }).whereNotNull('node_type')).toHaveLength(6);
  }, 120_000);
});
