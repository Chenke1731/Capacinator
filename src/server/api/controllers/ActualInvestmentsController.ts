import type { Response } from 'express';
import { BaseController, RequestWithContext } from './BaseController.js';
import { BASELINE_SCENARIO_ID, resolveScenarioId } from '../../services/calc/effectiveAssignments.js';

/**
 * ActualInvestmentsController — 实投入月帐(计划 vs 实际的闭环)。
 *
 * 两个口径(2026-09-22 真实人力排序表借鉴):
 * - 计划 planned: 当月有效实名分配 FTE(与事项台月窗口同一重叠规则;
 *   池不计——池是计划杠杆,不是实际投入)
 * - 实际 actual: 月末快照(snapshot, 自动可刷新)或主管改写(manual, 快照不覆盖)
 */
export class ActualInvestmentsController extends BaseController {
  private static MONTH_RE = /^\d{4}-(0[1-9]|1[0-2])$/;

  private badMonth(res: Response) {
    res.status(400).json({ error: 'Validation error', message: 'month must be YYYY-MM' });
  }

  /** 任意月份的分配重叠占比(与 AffairsBoard monthOverlapFraction 同口径) */
  private monthPlannedFte(rows: any[], month: string): number {
    const [y, m] = month.split('-').map(Number);
    const mStart = new Date(y, m - 1, 1).getTime();
    const mEnd = new Date(y, m, 0, 23, 59, 59).getTime();
    let sum = 0;
    for (const a of rows) {
      const s = a.start ? new Date(`${a.start}T00:00:00`).getTime() : null;
      const e = a.end ? new Date(`${a.end}T23:59:59`).getTime() : null;
      const effS = s && s > mStart ? s : mStart;
      const effE = e && e < mEnd ? e : mEnd;
      if (effE <= effS) continue;
      sum += ((a.allocation_percentage ?? 0) / 100) * ((effE - effS) / (mEnd - mStart));
    }
    return Math.round(sum * 100) / 100;
  }

  private async activeAssignments(projectId: string, scenarioId: string): Promise<any[]> {
    const rows = await this.db('assignments_view as av')
      .where('av.project_id', projectId)
      .where('av.status', 'active')
      .where('av.scenario_id', scenarioId)
      .select(
        'av.allocation_percentage',
        this.db.raw('COALESCE(av.computed_start_date, av.start_date) as start'),
        this.db.raw('COALESCE(av.computed_end_date, av.end_date) as end')
      );
    return rows.map((r: any) => ({
      ...r,
      start: r.start ? String(r.start).slice(0, 10) : null,
      end: r.end ? String(r.end).slice(0, 10) : null
    }));
  }

  /** 行 + 每行实时算的计划值(单一载荷给 UI 的 计划vs实际) */
  list = this.asyncHandler(async (req: RequestWithContext, res: Response) => {
    const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
    const result = await this.executeQuery(async () => {
      const rows = await this.db('project_actual_investments')
        .where('project_id', req.params.projectId)
        .orderBy('month', 'desc')
        .select();
      const assignments = await this.activeAssignments(req.params.projectId, scenarioId);
      return {
        data: rows.map((r: any) => ({ ...r, planned_fte: this.monthPlannedFte(assignments, r.month) }))
      };
    }, res, 'Failed to list actual investments');
    if (result) this.sendSuccess(req, res, result, undefined);
  });

  /** 月末快照: 只补缺失/刷新旧快照,manual 行绝不覆盖(条件写入,不靠先读再写) */
  snapshot = this.asyncHandler(async (req: RequestWithContext, res: Response) => {
    const month = String(req.body?.month ?? '');
    if (!ActualInvestmentsController.MONTH_RE.test(month)) return this.badMonth(res);
    const result = await this.executeQuery(async () => {
      // D2/I50: 快照是"实际投入"的事实账——写入固定按基线，不把分支假设写进月账；
      // 展示用的计划值（list/setManual 响应）才跟请求场景。
      const assignments = await this.activeAssignments(req.params.projectId, BASELINE_SCENARIO_ID);
      const fte = this.monthPlannedFte(assignments, month);
      const existing = await this.db('project_actual_investments')
        .where({ project_id: req.params.projectId, month })
        .first();
      if (existing && existing.source === 'manual') {
        return { data: { ...existing, skipped: true } };
      }
      // IP-07e/§4-298: 快照刷新也改变月账真相——记审计(动作+前后值);
      // skipped 不记(无变化)
      // IP-07b/C10: source=snapshot 必须写进更新条件本身——读到旧快照后、写入前,
      // 并发 setManual 可能把行改成 manual;无条件 UPDATE 会覆盖人工值
      let row: any;
      if (existing) {
        [row] = await this.db('project_actual_investments')
          .where({ id: existing.id, source: 'snapshot' })
          .update({ fte, updated_at: new Date(), version: this.db.raw('version + 1') })
          .returning('*');
        if (row) {
          await (req as any).logAuditEvent('project_actual_investments', String(row.id), 'UPDATE', existing, row);
        }
      } else {
        try {
          [row] = await this.db('project_actual_investments')
            .insert({ project_id: req.params.projectId, month, fte, source: 'snapshot' })
            .returning('*');
          await (req as any).logAuditEvent('project_actual_investments', String(row.id), 'CREATE', undefined, row);
        } catch (e: any) {
          // 插入竞速输给并发写入(唯一约束):落到下方守卫更新,manual 行跳过
          if (!/unique/i.test(String(e?.message ?? e))) throw e;
        }
      }
      if (!row) {
        // 守卫更新前读旧值(竞速赢家的 snapshot 行)供审计前后值
        const pre = await this.db('project_actual_investments')
          .where({ project_id: req.params.projectId, month, source: 'snapshot' })
          .first();
        [row] = await this.db('project_actual_investments')
          .where({ project_id: req.params.projectId, month, source: 'snapshot' })
          .update({ fte, updated_at: new Date(), version: this.db.raw('version + 1') })
          .returning('*');
        if (row) {
          await (req as any).logAuditEvent('project_actual_investments', String(row.id), 'UPDATE', pre, row);
        }
      }
      if (!row) {
        const current = await this.db('project_actual_investments')
          .where({ project_id: req.params.projectId, month })
          .first();
        return { data: { ...current, skipped: true } };
      }
      return { data: { ...row, planned_fte: fte } };
    }, res, 'Failed to snapshot actual investment');
    if (result) this.sendSuccess(req, res, result, undefined);
  });

  /** 主管改写(manual): 实际投入的真相以人为准 */
  setManual = this.asyncHandler(async (req: RequestWithContext, res: Response) => {
    const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
    const month = String(req.body?.month ?? '');
    const fte = Number(req.body?.fte);
    const expectedVersion = req.body?.expected_version; // IP-07c 乐观锁令牌(可选)
    if (!ActualInvestmentsController.MONTH_RE.test(month)) return this.badMonth(res);
    if (!(fte >= 0) || fte > 50) {
      res.status(400).json({ error: 'Validation error', message: 'fte must be a number between 0 and 50' });
      return;
    }
    const result = await this.executeQuery(async () => {
      // IP-07e/§4-298: 人工月账写入全路径记审计(修改者经 logAuditEvent 的
      // req.user 带入);409 冲突无变化不记
      // IP-07c/F06: 带令牌=原子版本比较,过期 409(载荷含当前值,前端保留草稿);
      // 无令牌=旧覆盖行为(兼容),version 仍递增保证令牌永远可比
      if (expectedVersion !== undefined) {
        const existing = await this.db('project_actual_investments')
          .where({ project_id: req.params.projectId, month })
          .first();
        if (!existing) {
          // 无行: 令牌无从比较,直插(同月竞速由唯一约束兜底,极窄窗口记台账)
          const [row] = await this.db('project_actual_investments')
            .insert({ project_id: req.params.projectId, month, fte, source: 'manual', created_by: (req as any).user?.id ?? null })
            .returning('*');
          await (req as any).logAuditEvent('project_actual_investments', String(row.id), 'CREATE', undefined, row);
          const assignments = await this.activeAssignments(req.params.projectId, scenarioId);
          return { data: { ...row, planned_fte: this.monthPlannedFte(assignments, month) } };
        }
        const hit = await this.db('project_actual_investments')
          .where({ id: existing.id, version: Number(expectedVersion) })
          .update({ fte, source: 'manual', updated_at: new Date(), version: this.db.raw('version + 1') });
        if (hit === 0) {
          const current = await this.db('project_actual_investments').where({ id: existing.id }).first();
          return { __conflict: true, current };
        }
        const row = await this.db('project_actual_investments').where({ id: existing.id }).first();
        await (req as any).logAuditEvent('project_actual_investments', String(row.id), 'UPDATE', existing, row);
        const assignments = await this.activeAssignments(req.params.projectId, scenarioId);
        return { data: { ...row, planned_fte: this.monthPlannedFte(assignments, month) } };
      }
      // 无令牌 merge 路径:先读旧行供审计前后值(也区分 CREATE/UPDATE 动作)
      const preRow = await this.db('project_actual_investments')
        .where({ project_id: req.params.projectId, month })
        .first();
      const [row] = await this.db('project_actual_investments')
        .insert({
          project_id: req.params.projectId,
          month,
          fte,
          source: 'manual',
          created_by: (req as any).user?.id ?? null
        })
        .onConflict(['project_id', 'month'])
        .merge({ fte, source: 'manual', updated_at: new Date(), version: this.db.raw('version + 1') })
        .returning('*');
      await (req as any).logAuditEvent(
        'project_actual_investments',
        String(row.id),
        preRow ? 'UPDATE' : 'CREATE',
        preRow,
        row
      );
      const assignments = await this.activeAssignments(req.params.projectId, scenarioId);
      return { data: { ...row, planned_fte: this.monthPlannedFte(assignments, month) } };
    }, res, 'Failed to save actual investment');
    if ((result as any)?.__conflict) {
      const current = (result as any).current;
      res.status(409).json({
        error: 'Version conflict',
        message: 'This month was modified by someone else. Review the current value and retry.',
        current
      });
      return;
    }
    if (result) this.sendSuccess(req, res, result, undefined);
  });

  /** 清除某月记录(manual 或 snapshot)。IP-07e: 删除记审计(前值),空删不记 */
  remove = this.asyncHandler(async (req: RequestWithContext, res: Response) => {
    const month = String(req.params.month ?? '');
    if (!ActualInvestmentsController.MONTH_RE.test(month)) return this.badMonth(res);
    const result = await this.executeQuery(async () => {
      const existing = await this.db('project_actual_investments')
        .where({ project_id: req.params.projectId, month })
        .first();
      if (!existing) {
        return { data: { month } };
      }
      await this.db('project_actual_investments')
        .where({ id: existing.id })
        .del();
      await (req as any).logAuditEvent('project_actual_investments', String(existing.id), 'DELETE', existing, undefined);
      return { data: { month } };
    }, res, 'Failed to remove actual investment');
    if (result) this.sendSuccess(req, res, result, undefined);
  });
}
