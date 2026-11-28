import { quarterOf, monthsOf, intensityPct } from '../../services/iteration/IterationStats.js';
import {
  CHECKLIST_LABELS,
  CHECKLIST_NODE_TYPES,
  CHECKLIST_POSITION,
  CAN_BE_NOT_APPLICABLE,
  checklistSummary,
  checklistView,
  normalizeChecklistInput,
  readinessFor,
  sortChecklist,
  type ChecklistInput,
  type ChecklistNodeType,
  type ChecklistRow,
} from '../../services/iteration/checklist.js';
import { activeAssignmentsInScenario, resolveScenarioId } from '../../services/calc/effectiveAssignments.js';
import { toISODateLocal } from '../../utils/isoDate.js';
import { BaseController, RequestWithContext } from './BaseController.js';

type RequestWithLogging = RequestWithContext;

/** 400 的结构化明细：客户端按 reason 取文案、把错误落到字段上（设计 4.4） */
type ValidationDetail = { field: string; reason: string };
type MilestoneRow = ChecklistRow & {
  owner_name?: string | null;
  completed_by_name?: string | null;
};

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
const MAX_MILESTONES = 20;
const MAX_RETRO_SUMMARY = 4000;

const isIsoDate = (value: unknown): value is string =>
  typeof value === 'string' && ISO_DATE.test(value) && !Number.isNaN(Date.parse(`${value}T00:00:00`));

const trimOrNull = (value: unknown): string | null => {
  if (value == null) return null;
  const text = String(value).trim();
  return text === '' ? null : text;
};

const sameRow = (a: any, b: any) => JSON.stringify({
  node_type: a.node_type, label: a.label, date: a.date, position: a.position,
  owner_id: a.owner_id, not_applicable: a.not_applicable, unscheduled: a.unscheduled,
  completed_at: a.completed_at, completed_by: a.completed_by,
}) === JSON.stringify({
  node_type: b.node_type, label: b.label, date: b.date, position: b.position,
  owner_id: b.owner_id, not_applicable: b.not_applicable, unscheduled: b.unscheduled,
  completed_at: b.completed_at, completed_by: b.completed_by,
});

/**
 * 迭代域控制器(设计 §3/§9, BOARD_REDESIGN_2026-09-23)。
 *
 * 2026-11-28（I56）：关键日期升级为六节点检查清单——固定节点 + 自定义节点、
 * 手动完成/撤销/不适用、5 天风险、节点负责人、需求准备度。编辑按 id/node_type
 * 更新，不再整批删除重建，避免改一次日期就丢完成状态。
 */
export class IterationsController extends BaseController {
  private async nameTaken(name: string, excludeId?: string): Promise<boolean> {
    const rows = await this.db('iterations').select('id', 'name');
    const key = name.trim().toLowerCase();
    return rows.some((r: any) => String(r.name).trim().toLowerCase() === key && r.id !== excludeId);
  }

  private milestoneRows(iterationId: string): Promise<MilestoneRow[]> {
    return this.db('iteration_milestones as m')
      .leftJoin('people as owner', 'm.owner_id', 'owner.id')
      .leftJoin('people as completer', 'm.completed_by', 'completer.id')
      .where('m.iteration_id', iterationId)
      .select(
        'm.id', 'm.iteration_id', 'm.node_type', 'm.label', 'm.date', 'm.position',
        'm.owner_id', 'm.not_applicable', 'm.unscheduled', 'm.completed_at', 'm.completed_by',
        'owner.name as owner_name', 'completer.name as completed_by_name',
      );
  }

  /** 兼容旧调用/审计：只取原始字段。 */
  private milestonesFor = async (iterationId: string) => this.milestoneRows(iterationId);

  private invalid(res: any, details: ValidationDetail[]) {
    return res.status(400).json({ error: 'Validation error', message: '迭代参数不合法', details });
  }

  /** 审计：由 enhancedAuditMiddleware 注入到请求上；直接调用控制器（单测）时缺省跳过。
   *  一律在事务提交后写（单连接池里，事务内写审计会互相等待，见 AGENTS 级联一节）。 */
  private async audit(
    req: any,
    table: string,
    recordId: string,
    action: 'CREATE' | 'UPDATE' | 'DELETE',
    before?: any,
    after?: any,
  ) {
    await req?.logAuditEvent?.(table, recordId, action, before, after);
  }

  private validateIteration(merged: any, opts: { partial: boolean }): ValidationDetail[] {
    const details: ValidationDetail[] = [];
    const name = typeof merged.name === 'string' ? merged.name.trim() : '';
    if (!opts.partial || merged.name !== undefined) {
      if (!name) details.push({ field: 'name', reason: 'name_required' });
      else if (name.length > 255) details.push({ field: 'name', reason: 'name_too_long' });
    }
    if (!isIsoDate(merged.start_date)) details.push({ field: 'start_date', reason: 'date_invalid' });
    if (!isIsoDate(merged.end_date)) details.push({ field: 'end_date', reason: 'date_invalid' });
    if (isIsoDate(merged.start_date) && isIsoDate(merged.end_date) && merged.end_date < merged.start_date) {
      details.push({ field: 'end_date', reason: 'start_after_end' });
    }
    if (merged.project_name !== undefined && merged.project_name !== null) {
      if (typeof merged.project_name !== 'string') details.push({ field: 'project_name', reason: 'project_name_invalid' });
      else if (merged.project_name.trim().length > 100) details.push({ field: 'project_name', reason: 'project_name_too_long' });
    }
    if (merged.retro_date !== undefined && merged.retro_date !== null && !isIsoDate(merged.retro_date)) {
      details.push({ field: 'retro_date', reason: 'date_invalid' });
    }
    if (merged.retro_summary !== undefined && merged.retro_summary !== null) {
      if (typeof merged.retro_summary !== 'string') details.push({ field: 'retro_summary', reason: 'retro_summary_invalid' });
      else if (merged.retro_summary.length > MAX_RETRO_SUMMARY) details.push({ field: 'retro_summary', reason: 'retro_summary_too_long' });
    }
    return details;
  }

  /**
   * 校验检查清单：固定节点顺序、窗口、未排期/不适用；自定义节点名称/日期/窗口。
   * existing 用于“请求没带的固定节点沿用现有日期”，不改变数据库。
   */
  private validateChecklist(
    input: ChecklistInput[],
    existing: ChecklistRow[],
    window: { start: string; end: string },
  ): ValidationDetail[] {
    const details: ValidationDetail[] = [];
    if (input.length > MAX_MILESTONES + CHECKLIST_NODE_TYPES.length) {
      details.push({ field: 'milestones', reason: 'too_many' });
    }
    const byType = new Map<string, ChecklistRow>();
    for (const row of existing) if (row.node_type) byType.set(row.node_type, row);
    const effective: Partial<Record<ChecklistNodeType, { date: string | null; notApplicable: boolean }>> = {};

    for (const type of CHECKLIST_NODE_TYPES) {
      const item = input.find((x) => x.node_type === type);
      const row = byType.get(type);
      if (item?.not_applicable && !CAN_BE_NOT_APPLICABLE.has(type)) {
        details.push({ field: `milestones.${type}.not_applicable`, reason: 'not_applicable_not_allowed' });
      }
      if (type !== 'start' && type !== 'close' && item?.date && !isIsoDate(item.date)) {
        details.push({ field: `milestones.${type}.date`, reason: 'date_invalid' });
      } else if (type !== 'start' && type !== 'close' && item?.date && isIsoDate(item.date) && (item.date < window.start || item.date > window.end)) {
        details.push({ field: `milestones.${type}.date`, reason: 'date_out_of_window' });
      }
      let date: string | null;
      if (type === 'start') date = window.start;
      else if (type === 'close') date = window.end;
      else if (item?.not_applicable) date = row?.date ?? null;
      else if (item?.date) date = item.date;
      else if (item && !item.date) date = null;
      else date = row && !row.unscheduled && !row.not_applicable ? row.date : null;
      effective[type] = { date, notApplicable: Boolean(item?.not_applicable ?? row?.not_applicable) };
    }

    let previous: { type: ChecklistNodeType; date: string } | null = null;
    for (const type of CHECKLIST_NODE_TYPES) {
      const state = effective[type];
      if (!state || state.notApplicable || !state.date) continue;
      if (previous && state.date < previous.date) {
        details.push({ field: `milestones.${type}.date`, reason: 'milestone_order_invalid' });
      }
      previous = { type, date: state.date };
    }

    input.forEach((item, index) => {
      if (item.node_type) return;
      if (item.id && !existing.some((row) => row.id === item.id && !row.node_type)) {
        details.push({ field: `milestones[${index}].id`, reason: 'not_found' });
      }
      if (!item.label) details.push({ field: `milestones[${index}].label`, reason: 'label_required' });
      else if (item.label.length > 50) details.push({ field: `milestones[${index}].label`, reason: 'label_too_long' });
      if (!item.not_applicable) {
        if (!item.date || !isIsoDate(item.date)) details.push({ field: `milestones[${index}].date`, reason: 'date_invalid' });
        else if (item.date < window.start || item.date > window.end) {
          details.push({ field: `milestones[${index}].date`, reason: 'date_out_of_window' });
        }
      }
    });
    return details;
  }

  private async ensureFixedRows(
    trx: any,
    iterationId: string,
    start: string,
    end: string,
    now: Date,
    ownerId: string | null = null,
  ): Promise<void> {
    const existing = await trx('iteration_milestones')
      .where({ iteration_id: iterationId }).whereNotNull('node_type').select('node_type');
    const have = new Set(existing.map((r: any) => r.node_type));
    const missing = CHECKLIST_NODE_TYPES.filter((type) => !have.has(type));
    if (!missing.length) return;
    await trx('iteration_milestones').insert(missing.map((type) => ({
      id: `ms-${type}-${iterationId}`,
      iteration_id: iterationId,
      node_type: type,
      label: CHECKLIST_LABELS[type],
      date: type === 'close' ? end : start,
      position: CHECKLIST_POSITION[type],
      owner_id: ownerId,
      not_applicable: 0,
      unscheduled: type === 'close' ? 0 : 1,
      completed_at: null,
      completed_by: null,
      created_at: now,
      updated_at: now,
    })));
  }

  /**
   * 按 id/node_type 同步检查清单：固定六行始终存在；自定义行有 id 更新、消失的删除、
   * 新行插入；完成字段不动。start 跟随开始日（除非请求给了不同日期），close 跟随结束日。
   */
  private async syncChecklist(
    trx: any,
    iterationId: string,
    input: ChecklistInput[],
    window: { start: string; end: string },
    now: Date,
    previousStart: string | null,
    ownerId: string | null = null,
    isCreate = false,
  ): Promise<void> {
    await this.ensureFixedRows(trx, iterationId, window.start, window.end, now, ownerId);
    const rows = await trx('iteration_milestones').where({ iteration_id: iterationId });
    const byType = new Map<string, any>();
    for (const row of rows) if (row.node_type) byType.set(row.node_type, row);

    for (const type of CHECKLIST_NODE_TYPES) {
      const item = input.find((x) => x.node_type === type);
      const row = byType.get(type);
      if (!row) continue;
      let date = row.date;
      let unscheduled = row.unscheduled;
      let notApplicable = row.not_applicable;
      if (type === 'start') {
        const follow = !item?.date || item.date === previousStart || item.date === window.start;
        date = follow ? window.start : item!.date!;
        unscheduled = 0;
        notApplicable = 0;
      } else if (type === 'close') {
        date = window.end;
        unscheduled = 0;
        notApplicable = 0;
      } else if (item) {
        notApplicable = item.not_applicable && CAN_BE_NOT_APPLICABLE.has(type) ? 1 : 0;
        if (notApplicable) {
          date = row.date || window.start;
          unscheduled = 0;
        } else if (item.date) {
          date = item.date;
          unscheduled = 0;
        } else {
          date = window.start;
          unscheduled = 1;
        }
      }
      await trx('iteration_milestones').where({ id: row.id }).update({
        label: CHECKLIST_LABELS[type],
        date,
        unscheduled,
        not_applicable: notApplicable,
        owner_id: item && item.owner_id != null
          ? item.owner_id
          : item && item.owner_id === null && !isCreate
            ? null
            : (row.owner_id ?? ownerId ?? null),
        position: CHECKLIST_POSITION[type],
        updated_at: now,
      });
    }

    const keepCustomIds = new Set<string>();
    let customIndex = 0;
    for (const item of input) {
      if (item.node_type) continue;
      const position = customIndex++;
      if (item.id) {
        const row = rows.find((r: any) => r.id === item.id && !r.node_type);
        if (!row) continue;
        keepCustomIds.add(item.id);
        await trx('iteration_milestones').where({ id: item.id }).update({
          label: item.label || row.label,
          date: item.date || row.date,
          owner_id: item.owner_id !== undefined ? item.owner_id : row.owner_id,
          not_applicable: item.not_applicable ? 1 : 0,
          position,
          updated_at: now,
        });
      } else {
        const id = `ms-custom-${iterationId}-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
        keepCustomIds.add(id);
        await trx('iteration_milestones').insert({
          id,
          iteration_id: iterationId,
          node_type: null,
          label: item.label,
          date: item.date || window.start,
          position,
          owner_id: item.owner_id ?? null,
          not_applicable: item.not_applicable ? 1 : 0,
          unscheduled: 0,
          completed_at: null,
          completed_by: null,
          created_at: now,
          updated_at: now,
        });
      }
    }
    await trx('iteration_milestones')
      .where({ iteration_id: iterationId })
      .whereNull('node_type')
      .whereNotIn('id', [...keepCustomIds])
      .del();
  }

  private async readinessForIteration(iterationId: string) {
    const rows = await this.db('projects')
      .where({ iteration_id: iterationId })
      .whereNotNull('lifecycle_state')
      .select('lifecycle_state');
    const counts = new Map<string, number>();
    for (const row of rows) counts.set(row.lifecycle_state, (counts.get(row.lifecycle_state) ?? 0) + 1);
    return readinessFor([...counts.entries()].map(([state, count]) => ({ state, count })));
  }

  private async auditMilestoneDiff(
    req: any,
    before: MilestoneRow[],
    after: MilestoneRow[],
  ): Promise<void> {
    const beforeById = new Map(before.map((row) => [row.id, row]));
    const afterById = new Map(after.map((row) => [row.id, row]));
    for (const row of before) {
      const next = afterById.get(row.id);
      if (!next) await this.audit(req, 'iteration_milestones', row.id, 'DELETE', row, undefined);
      else if (!sameRow(row, next)) await this.audit(req, 'iteration_milestones', row.id, 'UPDATE', row, next);
    }
    for (const row of after) {
      if (!beforeById.has(row.id)) await this.audit(req, 'iteration_milestones', row.id, 'CREATE', undefined, row);
    }
  }

  getAll = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
    const iterations = await this.db('iterations').orderBy('start_date', 'desc').select();
    const todayISO = toISODateLocal(new Date());

    const items = await this.db('projects')
      .whereNotNull('iteration_id')
      .whereNotNull('lifecycle_state')
      .select('id', 'name', 'iteration_id', 'lifecycle_state', 'priority', 'parent_id');

    const estRows = await this.db('project_estimations').orderBy('created_at').orderBy('id')
      .select('project_id', 'estimated_loc', 'loc_rate_per_pm', 'estimated_pm');
    const devPm = new Map<string, number>();
    for (const r of estRows) {
      if (r.estimated_pm != null && Number.isFinite(Number(r.estimated_pm))) {
        devPm.set(r.project_id, Math.round(Number(r.estimated_pm) * 100) / 100);
        continue;
      }
      const loc = Number(r.estimated_loc);
      if (Number.isFinite(loc)) devPm.set(r.project_id, Math.round((loc / (Number(r.loc_rate_per_pm) || 500)) * 100) / 100);
    }
    const deRows = await this.db('project_design_estimations').orderBy('created_at').orderBy('id')
      .select('project_id', 'se_estimate_pm', 'mde_estimate_pm');
    const designEst = new Map<string, { se: number | null; mde: number | null }>();
    for (const r of deRows) designEst.set(r.project_id, { se: r.se_estimate_pm, mde: r.mde_estimate_pm });

    const roleRows = await activeAssignmentsInScenario(this.db, scenarioId)
      .join('roles as r', 'spa.role_id', 'r.id')
      .join('people as pe', 'spa.person_id', 'pe.id')
      .whereIn('r.name', ['SE', 'MDE'])
      .select('spa.project_id', 'spa.person_id', 'r.name as role_name', 'pe.name as person_name', 'spa.allocation_percentage');

    const msRows = await this.db('iteration_milestones as m')
      .leftJoin('people as owner', 'm.owner_id', 'owner.id')
      .leftJoin('people as completer', 'm.completed_by', 'completer.id')
      .select(
        'm.id', 'm.iteration_id', 'm.node_type', 'm.label', 'm.date', 'm.position',
        'm.owner_id', 'm.not_applicable', 'm.unscheduled', 'm.completed_at', 'm.completed_by',
        'owner.name as owner_name', 'completer.name as completed_by_name',
      );
    const milestonesBy = new Map<string, MilestoneRow[]>();
    for (const m of msRows) {
      const list = milestonesBy.get(m.iteration_id) ?? [];
      list.push(m);
      milestonesBy.set(m.iteration_id, list);
    }

    const data = iterations.map((it: any) => {
      const mine = items.filter((p: any) => p.iteration_id === it.id);
      const round2 = (n: number) => Math.round(n * 100) / 100;
      let sePm = 0, mdePm = 0, devPmSum = 0;
      for (const p of mine) {
        const de = designEst.get(p.id);
        if (de) { sePm += Number(de.se ?? 0); mdePm += Number(de.mde ?? 0); }
        devPmSum += devPm.get(p.id) ?? 0;
      }
      const stateDist = new Map<string, number>();
      for (const p of mine) stateDist.set(p.lifecycle_state, (stateDist.get(p.lifecycle_state) ?? 0) + 1);
      const states = [...stateDist.entries()].map(([state, count]) => ({ state, count }));

      const months = monthsOf(it.start_date, it.end_date);
      const byRolePerson = new Map<string, { role: string; person: string; person_id: string; items: number; pm: number; alloc_pct: number }>();
      for (const r of roleRows) {
        if (!mine.some((p: any) => p.id === r.project_id)) continue;
        const key = `${r.role_name}::${r.person_id}`;
        if (!byRolePerson.has(key)) byRolePerson.set(key, { role: r.role_name, person: r.person_name, person_id: r.person_id, items: 0, pm: 0, alloc_pct: 0 });
        const rec = byRolePerson.get(key)!;
        rec.items += 1;
        rec.alloc_pct += Number(r.allocation_percentage ?? 0);
        const de = designEst.get(r.project_id);
        rec.pm += Number((r.role_name === 'SE' ? de?.se : de?.mde) ?? 0);
      }
      const dayBefore = (iso: string) => {
        const d = new Date(iso + 'T00:00:00');
        d.setDate(d.getDate() - 1);
        return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
      };
      const load = [...byRolePerson.values()].map((r) => {
        const sePreStart = r.role === 'SE' && it.start_date > todayISO;
        const winStart = sePreStart ? todayISO : it.start_date;
        const winEnd = sePreStart ? dayBefore(it.start_date) : it.end_date;
        return {
          ...r, pm: round2(r.pm),
          alloc_pct: Math.round(r.alloc_pct * 10) / 10,
          intensity_pct: intensityPct(r.pm, winStart, winEnd),
          window: { start: winStart, end: winEnd },
        };
      });

      const milestones = sortChecklist(milestonesBy.get(it.id) ?? []).map((row) => checklistView(row, todayISO));
      return {
        ...it,
        milestones,
        risk_summary: checklistSummary(milestonesBy.get(it.id) ?? [], todayISO),
        readiness: readinessFor(states),
        unestimated_count: mine.filter((p: any) => !devPm.has(p.id)).length,
        quarter: quarterOf(it.start_date),
        stats: {
          item_count: mine.length,
          se_pm: round2(sePm),
          mde_pm: round2(mdePm),
          dev_pm: round2(devPmSum),
          months,
          states,
          load,
        },
      };
    });

    res.json({ data });
  });

  create = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const body = req.body ?? {};
    const merged = {
      name: body.name,
      start_date: body.start_date,
      end_date: body.end_date,
      project_name: body.project_name,
    };
    const details = this.validateIteration(merged, { partial: false });
    const input = normalizeChecklistInput(body.milestones);
    if (!details.length) details.push(...this.validateChecklist(input, [], { start: body.start_date, end: body.end_date }));
    if (details.length) return this.invalid(res, details);

    const name = String(body.name).trim();
    if (await this.nameTaken(name)) {
      return res.status(409).json({ error: 'Conflict', message: '同名迭代已存在' });
    }

    const id = `iter-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const now = new Date();
    const projectName = trimOrNull(body.project_name);
    await this.db.transaction(async (trx: any) => {
      await trx('iterations').insert({
        id,
        name,
        start_date: body.start_date,
        end_date: body.end_date,
        project_name: projectName,
        owner_id: (req as any).user?.id ?? null,
        created_at: now,
        updated_at: now,
      });
      await this.syncChecklist(trx, id, input, { start: body.start_date, end: body.end_date }, now, null, (req as any).user?.id ?? null, true);
    });
    const created = await this.db('iterations').where({ id }).first();
    const rows = await this.milestoneRows(id);
    const todayISO = toISODateLocal(new Date());
    const milestones = sortChecklist(rows).map((row) => checklistView(row, todayISO));
    await this.audit(req, 'iterations', id, 'CREATE', undefined, created);
    for (const row of rows) await this.audit(req, 'iteration_milestones', row.id, 'CREATE', undefined, row);
    res.status(201).json({ success: true, data: { ...created, milestones, risk_summary: checklistSummary(rows, todayISO), readiness: await this.readinessForIteration(id) } });
  });

  update = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const { id } = req.params;
    const existing = await this.db('iterations').where({ id }).first();
    if (!existing) { res.status(404).json({ error: 'Not Found', message: '迭代不存在' }); return; }
    const body = req.body ?? {};
    const merged = {
      name: body.name !== undefined ? body.name : existing.name,
      start_date: body.start_date !== undefined ? body.start_date : existing.start_date,
      end_date: body.end_date !== undefined ? body.end_date : existing.end_date,
      project_name: body.project_name !== undefined ? body.project_name : existing.project_name,
      retro_date: body.retro_date !== undefined ? body.retro_date : existing.retro_date,
      retro_summary: body.retro_summary !== undefined ? body.retro_summary : existing.retro_summary,
    };
    const details = this.validateIteration(merged, { partial: true });
    const beforeRows = await this.milestoneRows(id);
    const input = body.milestones !== undefined ? normalizeChecklistInput(body.milestones) : null;
    if (input) details.push(...this.validateChecklist(input, beforeRows, { start: merged.start_date, end: merged.end_date }));
    if (details.length) return this.invalid(res, details);

    if (body.name !== undefined) {
      const newName = String(body.name).trim();
      const changed = newName.toLowerCase() !== String(existing.name).trim().toLowerCase();
      if (changed && await this.nameTaken(newName, id)) {
        return res.status(409).json({ error: 'Conflict', message: '同名迭代已存在' });
      }
    }

    const now = new Date();
    const patch: any = { updated_at: now };
    if (body.name !== undefined) patch.name = String(body.name).trim();
    if (body.start_date !== undefined) patch.start_date = body.start_date;
    if (body.end_date !== undefined) patch.end_date = body.end_date;
    if (body.project_name !== undefined) patch.project_name = trimOrNull(body.project_name);
    if (body.retro_date !== undefined) patch.retro_date = body.retro_date == null ? null : body.retro_date;
    if (body.retro_summary !== undefined) patch.retro_summary = body.retro_summary == null ? null : String(body.retro_summary);

    await this.db.transaction(async (trx: any) => {
      await trx('iterations').where({ id }).update(patch);
      if (input) {
        await this.syncChecklist(
          trx, id, input,
          { start: merged.start_date, end: merged.end_date },
          now, existing.start_date, existing.owner_id ?? null,
        );
      } else {
        // 没带 milestones：固定节点仍跟随新的开始/结束日，其余保持。
        await this.ensureFixedRows(trx, id, merged.start_date, merged.end_date, now, existing.owner_id ?? null);
        await trx('iteration_milestones').where({ iteration_id: id, node_type: 'start' })
          .update({ date: merged.start_date, unscheduled: 0, updated_at: now });
        await trx('iteration_milestones').where({ iteration_id: id, node_type: 'close' })
          .update({ date: merged.end_date, unscheduled: 0, updated_at: now });
      }
    });

    const updated = await this.db('iterations').where({ id }).first();
    const afterRows = await this.milestoneRows(id);
    const todayISO = toISODateLocal(new Date());
    await this.audit(req, 'iterations', id, 'UPDATE', existing, updated);
    await this.auditMilestoneDiff(req, beforeRows, afterRows);
    res.json({
      success: true,
      data: {
        ...updated,
        milestones: sortChecklist(afterRows).map((row) => checklistView(row, todayISO)),
        risk_summary: checklistSummary(afterRows, todayISO),
        readiness: await this.readinessForIteration(id),
      },
    });
  });

  updateMilestoneStatus = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const { id, milestoneId } = req.params;
    const status = String(req.body?.status ?? '');
    if (!['done', 'pending', 'not_applicable'].includes(status)) {
      return res.status(400).json({ error: 'Validation error', message: '状态不合法', details: [{ field: 'status', reason: 'status_invalid' }] });
    }
    const row = await this.milestoneRows(id).then((rows) => rows.find((r) => r.id === milestoneId));
    if (!row) { res.status(404).json({ error: 'Not Found', message: '关键日期不存在' }); return; }
    if (status === 'not_applicable' && row.node_type && !CAN_BE_NOT_APPLICABLE.has(row.node_type)) {
      return res.status(400).json({
        error: 'Validation error', message: '该节点不能标为不适用',
        details: [{ field: 'status', reason: 'not_applicable_not_allowed' }],
      });
    }
    const now = new Date();
    const patch = status === 'done'
      ? { completed_at: now, completed_by: (req as any).user?.id ?? null, not_applicable: 0 }
      : status === 'not_applicable'
        ? { completed_at: null, completed_by: null, not_applicable: 1 }
        : { completed_at: null, completed_by: null, not_applicable: 0 };
    await this.db('iteration_milestones').where({ id: milestoneId }).update({ ...patch, updated_at: now });
    const after = await this.milestoneRows(id).then((rows) => rows.find((r) => r.id === milestoneId));
    await this.audit(req, 'iteration_milestones', milestoneId, 'UPDATE', row, after);
    const todayISO = toISODateLocal(new Date());
    res.json({ success: true, data: after ? checklistView(after, todayISO) : null });
  });

  remove = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const { id } = req.params;
    const existing = await this.db('iterations').where({ id }).first();
    if (!existing) { res.status(404).json({ error: 'Not Found', message: '迭代不存在' }); return; }
    const attached = await this.db('projects').where({ iteration_id: id }).count('* as n').first();
    if (Number(attached?.n ?? 0) > 0) {
      res.status(400).json({
        error: 'Validation error',
        message: `仍有 ${attached.n} 个事项挂靠该迭代,请先转移再删除`,
      });
      return;
    }
    const removedMs = await this.milestonesFor(id);
    await this.db.transaction(async (trx: any) => {
      await trx('iteration_milestones').where({ iteration_id: id }).del();
      await trx('iterations').where({ id }).del();
    });
    for (const m of removedMs) await this.audit(req, 'iteration_milestones', m.id, 'DELETE', m, undefined);
    await this.audit(req, 'iterations', id, 'DELETE', existing, undefined);
    res.json({ success: true });
  });
}
