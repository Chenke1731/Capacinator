import type { Knex } from 'knex';

/**
 * 082 — 迭代关键日期升级为“六节点检查清单”（I56，2026-11-28）。
 *
 * 六个固定节点：开工 / 交付件评审 / Code / 联调 / 转测 / 结项。
 * - 固定节点用 node_type 标识，同一迭代内唯一；自定义节点 node_type 为空。
 * - date 仍保持 NOT NULL：未排期用 unscheduled=1 表示，内部以开始日占位，
 *   API 对外返回 date=null；这样不需要重建表，回退也不会丢自定义节点。
 * - not_applicable：不参与排序和提醒；completed_at/by：手动确认完成。
 * - owner_id：节点负责人；iterations.owner_id：迭代负责人，用于默认。
 *
 * 迁移只补齐六个固定节点（未排期），不自动改写/删除已有自定义关键日期；
 * 历史数据的同义词映射由独立 backfill 脚本 dry-run 后人工确认。
 */
const NODES: Array<{ type: string; label: string; position: number; unscheduled: number }> = [
  { type: 'start', label: '开工', position: 0, unscheduled: 0 },
  { type: 'deliverable_review', label: '交付件评审', position: 1, unscheduled: 1 },
  { type: 'code', label: 'Code', position: 2, unscheduled: 1 },
  { type: 'integration', label: '联调', position: 3, unscheduled: 1 },
  { type: 'test_handoff', label: '转测', position: 4, unscheduled: 1 },
  { type: 'close', label: '结项', position: 5, unscheduled: 0 },
];

export async function up(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE iterations ADD COLUMN owner_id VARCHAR(36)');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN node_type VARCHAR(32)');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN owner_id VARCHAR(36)');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN not_applicable INTEGER NOT NULL DEFAULT 0');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN unscheduled INTEGER NOT NULL DEFAULT 0');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN completed_at DATETIME');
  await knex.raw('ALTER TABLE iteration_milestones ADD COLUMN completed_by VARCHAR(36)');
  await knex.raw('CREATE UNIQUE INDEX IF NOT EXISTS idx_iteration_milestones_node ON iteration_milestones(iteration_id, node_type)');

  const iterations = await knex('iterations').select('id', 'start_date', 'end_date');
  const now = new Date();
  for (const it of iterations) {
    const rows = NODES.map((n) => ({
      id: `ms-${n.type}-${it.id}`,
      iteration_id: it.id,
      node_type: n.type,
      label: n.label,
      date: n.type === 'close' ? it.end_date : it.start_date,
      position: n.position,
      owner_id: null,
      not_applicable: 0,
      unscheduled: n.unscheduled,
      completed_at: null,
      completed_by: null,
      created_at: now,
      updated_at: now,
    }));
    await knex('iteration_milestones')
      .insert(rows)
      .onConflict(['iteration_id', 'node_type'])
      .ignore();
  }
}

export async function down(knex: Knex): Promise<void> {
  // 固定节点是本迁移补的；自定义节点（node_type 为空）保留。
  await knex('iteration_milestones').whereNotNull('node_type').del();
  await knex.raw('DROP INDEX IF EXISTS idx_iteration_milestones_node');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN completed_by');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN completed_at');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN unscheduled');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN not_applicable');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN owner_id');
  await knex.raw('ALTER TABLE iteration_milestones DROP COLUMN node_type');
  await knex.raw('ALTER TABLE iterations DROP COLUMN owner_id');
}
