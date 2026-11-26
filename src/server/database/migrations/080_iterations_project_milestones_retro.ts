import { Knex } from 'knex';

/**
 * 080 — 迭代的所属项目、关键日期、复盘（设计 §4.1/§4.2/§4.6）
 *
 * - iterations.project_name 可空文本列：不建项目主数据表（现有模型里没有可引用的项目实体）。
 * - iteration_milestones 独立表：名称自由文本 + 日期，落在迭代窗口内（服务端校验）。
 * - iterations.retro_date / retro_summary：迭代结束后的复盘，可空，不参与计算。
 *
 * 加列一律走原生 ADD COLUMN（knex alterTable 在 SQLite 上会重建表，见 063a 注释）；
 * 回退去列同理走原生 DROP COLUMN——自带 SQLite 3.51 支持，且不触发 projects.iteration_id
 * 的"删时置空"（构建器去列是建新表、删原表的路径，见设计 4.3）。
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('ALTER TABLE iterations ADD COLUMN project_name VARCHAR(100)');
  await knex.raw('ALTER TABLE iterations ADD COLUMN retro_date DATE');
  await knex.raw('ALTER TABLE iterations ADD COLUMN retro_summary TEXT');
  await knex.schema.createTable('iteration_milestones', (table) => {
    table.string('id', 36).primary();
    table.string('iteration_id', 36).notNullable()
      .references('id').inTable('iterations').onDelete('CASCADE');
    table.string('label', 50).notNullable();
    table.date('date').notNullable();
    table.integer('position').notNullable().defaultTo(0);
    table.timestamps(true, true);
    table.index(['iteration_id'], 'idx_iteration_milestones_iteration');
  });
}

export async function down(knex: Knex): Promise<void> {
  await knex.schema.dropTableIfExists('iteration_milestones');
  await knex.raw('ALTER TABLE iterations DROP COLUMN retro_summary');
  await knex.raw('ALTER TABLE iterations DROP COLUMN retro_date');
  await knex.raw('ALTER TABLE iterations DROP COLUMN project_name');
}
