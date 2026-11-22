import type { Knex } from 'knex';

/**
 * I22 债-1（P1）/ D-1：审计 outbox。
 *
 * 业务写提交后，审计先落 `audit_outbox`，再投递 `audit_log`；投递失败或
 * 进程在投递前退出时，行留在 outbox，由启动/定时扫描按退避重试。旧行为是
 * catch 后只写日志：业务返回 2xx，审计永久丢失且不可见。
 *
 * outbox 是队列不是账本：投递成功即删除该行；`attempts` / `last_error` /
 * `next_attempt_at` 只服务于重试与排障。id 直接复用 audit_log 的审计 id，
 * 重复投递走 ON CONFLICT DO NOTHING，天然幂等。
 */
export async function up(knex: Knex): Promise<void> {
  if (await knex.schema.hasTable('audit_outbox')) return;
  await knex.schema.createTable('audit_outbox', (table) => {
    table.string('id', 36).primary();
    table.text('payload').notNullable();
    table.integer('attempts').notNullable().defaultTo(0);
    table.text('last_error').nullable();
    table.datetime('next_attempt_at').notNullable().defaultTo(knex.fn.now());
    table.datetime('created_at').notNullable().defaultTo(knex.fn.now());
    table.index(['next_attempt_at']);
  });
}

export async function down(knex: Knex): Promise<void> {
  // Queue, not ledger: undelivered rows are audit intents that will be lost
  // when the table is dropped. Say so instead of dropping silently.
  if (await knex.schema.hasTable('audit_outbox')) {
    const row = (await knex('audit_outbox').count('* as count').first()) as { count?: number | string } | undefined;
    const pending = Number(row?.count ?? 0);
    if (pending > 0) {
      console.warn(`⚠ dropping audit_outbox with ${pending} undelivered audit row(s) — those intents are lost`);
    }
  }
  await knex.schema.dropTableIfExists('audit_outbox');
}
