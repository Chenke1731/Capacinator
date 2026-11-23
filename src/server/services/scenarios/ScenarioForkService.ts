import type { Knex } from 'knex';
import { randomUUID } from 'node:crypto';

/**
 * I22b 债-2（P1）：场景分叉的写入路径。
 *
 * 旧实现五处逐行 `await trx(...).insert(...)`：SQLite 单写锁下，持锁时间随
 * 行数线性增长；几百行分配就是几百次写事务。本服务按表收集后分块批量插入，
 * 每张表的语句数 = ceil(行数 / CHUNK)，与行数不再线性相关。
 *
 * 事务边界仍由调用方持有（控制器 `db.transaction`），快照读与写入同事务，
 * 保证复制源一致；失败整笔回滚，不留半个场景。
 */

/** 50 行 × 14 列 = 700 个绑定参数，低于 SQLite 旧版 999 变量上限。 */
export const FORK_INSERT_CHUNK = 50;

async function insertChunked(
  trx: Knex.Transaction,
  table: string,
  rows: Record<string, any>[]
): Promise<void> {
  for (let i = 0; i < rows.length; i += FORK_INSERT_CHUNK) {
    await trx(table).insert(rows.slice(i, i + FORK_INSERT_CHUNK));
  }
}

export class ScenarioForkService {
  async forkFromParent(
    trx: Knex.Transaction,
    scenarioId: string,
    parentScenarioId: string
  ): Promise<void> {
    if (parentScenarioId === 'baseline-0000-0000-0000-000000000000') {
      // 基线分支：历史可能在 project_assignments，也可能已在 baseline 切片里
      // （e2e 的合并种子走后者，project_assignments 为空）。两边取并集并按
      // 身份去重，保证从基线分叉不会得到空世界。
      const baseAssignments = await trx('project_assignments').select('*');
      const baselineScenarioRows = await trx('scenario_project_assignments')
        .where('scenario_id', parentScenarioId)
        .whereNot('change_type', 'removed');

      const seenKeys = new Set<string>();
      const assignmentRows: Record<string, any>[] = [];
      // baseId 只允许来自 project_assignments 的行携带：baseline 切片行没有
      // 对应的基线行，悬空值会违反外键。
      const pushAssignment = (assignment: Record<string, any>, baseId: string | null) => {
        const key = `${assignment.project_id}:${assignment.person_id}:${assignment.role_id}:${assignment.phase_id || 'null'}`;
        if (seenKeys.has(key)) return;
        seenKeys.add(key);
        assignmentRows.push({
          id: randomUUID(),
          scenario_id: scenarioId,
          project_id: assignment.project_id,
          person_id: assignment.person_id,
          role_id: assignment.role_id,
          phase_id: assignment.phase_id,
          allocation_percentage: assignment.allocation_percentage,
          // IP-04a/F02: 分支事实保真——paused 不被默认值激活、主投入不丢、
          // computed 日期随行复制
          status: assignment.status || 'active',
          is_primary: assignment.is_primary ?? 0,
          assignment_date_mode: assignment.assignment_date_mode,
          start_date: assignment.start_date,
          end_date: assignment.end_date,
          computed_start_date: assignment.computed_start_date ?? null,
          computed_end_date: assignment.computed_end_date ?? null,
          notes: assignment.notes,
          change_type: 'added',
          base_assignment_id: baseId,
          created_at: new Date(),
          updated_at: new Date()
        });
      };

      for (const assignment of baseAssignments) {
        pushAssignment(assignment, assignment.id);
      }
      for (const assignment of baselineScenarioRows) {
        pushAssignment(assignment, assignment.base_assignment_id || null);
      }
      await insertChunked(trx, 'scenario_project_assignments', assignmentRows);

      const phases = await trx('project_phases_timeline').select('*');
      const phaseRows = phases.map((phase) => ({
        id: randomUUID(),
        scenario_id: scenarioId,
        project_id: phase.project_id,
        phase_id: phase.phase_id,
        start_date: phase.start_date,
        end_date: phase.end_date,
        notes: phase.notes,
        change_type: 'added',
        base_phase_timeline_id: phase.id,
        created_at: new Date(),
        updated_at: new Date()
      }));
      await insertChunked(trx, 'scenario_project_phases', phaseRows);
      return;
    }

    // 从父场景分叉：保留除身份/时间戳/场景归属外的全部事实字段
    const parentAssignments = await trx('scenario_project_assignments')
      .where('scenario_id', parentScenarioId);
    const assignmentRows = parentAssignments.map((row) => {
      const copy = { ...row };
      delete copy.id;
      delete copy.scenario_id;
      delete copy.created_at;
      delete copy.updated_at;
      return {
        ...copy,
        id: randomUUID(),
        scenario_id: scenarioId,
        created_at: new Date(),
        updated_at: new Date()
      };
    });
    await insertChunked(trx, 'scenario_project_assignments', assignmentRows);

    const parentPhases = await trx('scenario_project_phases')
      .where('scenario_id', parentScenarioId);
    const phaseRows = parentPhases.map((row) => {
      const copy = { ...row };
      delete copy.id;
      delete copy.scenario_id;
      delete copy.created_at;
      delete copy.updated_at;
      return {
        ...copy,
        id: randomUUID(),
        scenario_id: scenarioId,
        created_at: new Date(),
        updated_at: new Date()
      };
    });
    await insertChunked(trx, 'scenario_project_phases', phaseRows);
  }
}
