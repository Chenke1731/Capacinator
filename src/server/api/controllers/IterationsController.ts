import { quarterOf, monthsOf, intensityPct } from '../../services/iteration/IterationStats.js';
import { activeAssignmentsInScenario, resolveScenarioId } from '../../services/calc/effectiveAssignments.js';
import { toISODateLocal } from '../../utils/isoDate.js';
import { BaseController, RequestWithContext } from './BaseController.js';

type RequestWithLogging = RequestWithContext;

/** 400 的结构化明细：客户端按 reason 取文案、把错误落到字段上（设计 4.4） */
type ValidationDetail = { field: string; reason: string };
type MilestoneInput = { label: string; date: string };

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

/**
 * 迭代域控制器(设计 §3/§9, BOARD_REDESIGN_2026-09-23)。
 *
 * 迭代 = 执行窗口的唯一日期真相;季度由 start_date 派生(年份.RP+季度,工作月
 * 口径与人月推导见设计 §0.3)。装载统计供迭代页 v1: 事项数/SE·MDE·开发人月/
 * 状态分布/按人汇总(MDE 防爆表 = 人月÷迭代时长>100% 琥珀,§0.5)。
 *
 * 2026-11-26（迭代页重排第一批）：加所属项目、关键日期、复盘。写路径按"合并后的值"
 * 校验（PUT 只改开始日期也要拦住结束早于开始），关键日期整体替换，写操作在同一事务里。
 */
export class IterationsController extends BaseController {
  /** start_date → "26.RP4" 式季度标签(派生,不落库) */
  // IP-02a: quarterOf/workdaysBetween 原私有复制品为死代码,已删;
  // 统一从 IterationStats(→workCalendar) 导入

  private async nameTaken(name: string, excludeId?: string): Promise<boolean> {
    const rows = await this.db('iterations').select('id', 'name');
    const key = name.trim().toLowerCase();
    return rows.some((r: any) => String(r.name).trim().toLowerCase() === key && r.id !== excludeId);
  }

  private milestonesFor = async (iterationId: string) =>
    this.db('iteration_milestones')
      .where({ iteration_id: iterationId })
      .orderBy('date')
      .orderBy('position')
      .select('id', 'label', 'date');

  /** 关键日期入参归一：null/[] 视为清空；数组按顺序取名称与日期 */
  private normalizeMilestones(value: unknown): MilestoneInput[] {
    if (value == null) return [];
    if (!Array.isArray(value)) return [];
    return value.map((m: any) => ({ label: String(m?.label ?? '').trim(), date: String(m?.date ?? '') }));
  }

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

  /**
   * 校验合并后的值（现有行 ∪ 请求体）。partial=true 时 name 可不带（沿用现有行）。
   * 关键日期只在请求里带数组时才校验"落在窗口内"，窗口用合并后的起止日期。
   */
  private validate(merged: any, opts: { partial: boolean }): ValidationDetail[] {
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
    if (Array.isArray(merged.milestones)) {
      if (merged.milestones.length > MAX_MILESTONES) details.push({ field: 'milestones', reason: 'too_many' });
      merged.milestones.forEach((m: any, i: number) => {
        const label = typeof m?.label === 'string' ? m.label.trim() : '';
        if (!label) details.push({ field: `milestones[${i}].label`, reason: 'label_required' });
        else if (label.length > 50) details.push({ field: `milestones[${i}].label`, reason: 'label_too_long' });
        if (!isIsoDate(m?.date)) details.push({ field: `milestones[${i}].date`, reason: 'date_invalid' });
        else if (isIsoDate(merged.start_date) && isIsoDate(merged.end_date) && (m.date < merged.start_date || m.date > merged.end_date)) {
          details.push({ field: `milestones[${i}].date`, reason: 'date_out_of_window' });
        }
      });
    } else if (merged.milestones !== undefined && merged.milestones !== null) {
      details.push({ field: 'milestones', reason: 'milestones_invalid' });
    }
    return details;
  }

  getAll = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
    const iterations = await this.db('iterations').orderBy('start_date', 'desc').select();

    // 挂接事项(含生命周期状态,全场景事实字段)
    const items = await this.db('projects')
      .whereNotNull('iteration_id')
      .whereNotNull('lifecycle_state')
      .select('id', 'name', 'iteration_id', 'lifecycle_state', 'priority', 'parent_id');

    // 最新评估(开发人月)与最新设计粗估分量(se/mde 人月)
    // IP-02c/R03: estimated_pm 人工覆盖优先(064"换算给默认,手动可覆盖"),
    // 旧实现只算 LOC/费率,已裁决覆盖从未进入迭代开发总量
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

    // SE/MDE 分配(按人)：只取请求所属场景的有效切片（设计 4.4 读数纠正）——
    // 旧实现读 assignments_view，会把所有启用场景的分配叠加；按人员编号聚合，
    // 同名的两个人不再被合并。
    const roleRows = await activeAssignmentsInScenario(this.db, scenarioId)
      .join('roles as r', 'spa.role_id', 'r.id')
      .join('people as pe', 'spa.person_id', 'pe.id')
      .whereIn('r.name', ['SE', 'MDE'])
      .select('spa.project_id', 'spa.person_id', 'r.name as role_name', 'pe.name as person_name', 'spa.allocation_percentage');

    // 关键日期：一次取全，按迭代分组（读取按 date, position 排序，设计 4.2）
    const msRows = await this.db('iteration_milestones')
      .orderBy('date').orderBy('position')
      .select('id', 'iteration_id', 'label', 'date');
    const milestonesBy = new Map<string, Array<{ id: string; label: string; date: string }>>();
    for (const m of msRows) {
      const list = milestonesBy.get(m.iteration_id) ?? [];
      list.push({ id: m.id, label: m.label, date: m.date });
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

      // 按人汇总(SE/MDE): 人月=其分配事项的分量和;强度%=人月÷角色窗口(月);按人员编号聚合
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
      // IP-02d/R05: SE 必须在开工前完成——强度用"今天→开工前一日"窗口
      // (含端点:开工日本身属开发);MDE/开发用迭代窗口。窗口起止随行透出,
      // 旧实现按整迭代窗口把开工前 1 人月显示成 50%(实际开工前 13 工作日 ≈167%)
      // 今天按服务器本地日期（toISOString 走 UTC，东八区零点会倒退一天）
      const todayISO = toISODateLocal(new Date());
      // 本地日期算术(toISOString 走 UTC,东八区零点会倒退一天)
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
          window: { start: winStart, end: winEnd }
        };
      });

      return {
        ...it,
        milestones: milestonesBy.get(it.id) ?? [],
        unestimated_count: mine.filter((p: any) => !devPm.has(p.id)).length,
        quarter: quarterOf(it.start_date),
        stats: {
          item_count: mine.length,
          se_pm: round2(sePm),
          mde_pm: round2(mdePm),
          dev_pm: round2(devPmSum),
          months,
          states: [...stateDist.entries()].map(([state, count]) => ({ state, count })),
          load
        }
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
      milestones: body.milestones,
    };
    const details = this.validate(merged, { partial: false });
    if (details.length) return this.invalid(res, details);

    const name = String(body.name).trim();
    if (await this.nameTaken(name)) {
      return res.status(409).json({ error: 'Conflict', message: '同名迭代已存在' });
    }

    const id = `iter-${Date.now()}-${Math.random().toString(36).slice(2, 9)}`;
    const now = new Date();
    const projectName = trimOrNull(body.project_name);
    const milestones = this.normalizeMilestones(body.milestones);
    await this.db.transaction(async (trx: any) => {
      await trx('iterations').insert({
        id,
        name,
        start_date: body.start_date,
        end_date: body.end_date,
        project_name: projectName,
        created_at: now,
        updated_at: now,
      });
      if (milestones.length) {
        await trx('iteration_milestones').insert(milestones.map((m, i) => ({
          id: `ms-${id}-${i}`,
          iteration_id: id,
          label: m.label,
          date: m.date,
          position: i,
          created_at: now,
          updated_at: now,
        })));
      }
    });
    const created = await this.db('iterations').where({ id }).first();
    const createdMs = await this.milestonesFor(id);
    await this.audit(req, 'iterations', id, 'CREATE', undefined, created);
    for (const m of createdMs) await this.audit(req, 'iteration_milestones', String(m.id), 'CREATE', undefined, m);
    res.status(201).json({ success: true, data: { ...created, milestones: createdMs } });
  });

  update = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const { id } = req.params;
    const existing = await this.db('iterations').where({ id }).first();
    if (!existing) { res.status(404).json({ error: 'Not Found', message: '迭代不存在' }); return; }
    const body = req.body ?? {};

    // 合并后的值：PUT 的字段都可选，但对窗口的校验要按"改完以后"的值来（设计 4.4）
    const merged = {
      name: body.name !== undefined ? body.name : existing.name,
      start_date: body.start_date !== undefined ? body.start_date : existing.start_date,
      end_date: body.end_date !== undefined ? body.end_date : existing.end_date,
      project_name: body.project_name !== undefined ? body.project_name : existing.project_name,
      retro_date: body.retro_date !== undefined ? body.retro_date : existing.retro_date,
      retro_summary: body.retro_summary !== undefined ? body.retro_summary : existing.retro_summary,
      milestones: body.milestones,
    };
    const details = this.validate(merged, { partial: true });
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
    // 关键日期三态：不带 = 不动；null 或 [] = 清空；数组 = 删旧插新（设计 4.2）
    const replaceMilestones = body.milestones !== undefined;
    const milestones = replaceMilestones ? this.normalizeMilestones(body.milestones) : [];
    const beforeMs = replaceMilestones ? await this.milestonesFor(id) : [];

    await this.db.transaction(async (trx: any) => {
      await trx('iterations').where({ id }).update(patch);
      if (replaceMilestones) {
        await trx('iteration_milestones').where({ iteration_id: id }).del();
        if (milestones.length) {
          await trx('iteration_milestones').insert(milestones.map((m, i) => ({
            id: `ms-${id}-${Date.now()}-${i}`,
            iteration_id: id,
            label: m.label,
            date: m.date,
            position: i,
            created_at: now,
            updated_at: now,
          })));
        }
      }
    });

    const updated = await this.db('iterations').where({ id }).first();
    const afterMs = await this.milestonesFor(id);
    await this.audit(req, 'iterations', id, 'UPDATE', existing, updated);
    if (replaceMilestones) {
      for (const m of beforeMs) await this.audit(req, 'iteration_milestones', String(m.id), 'DELETE', m, undefined);
      for (const m of afterMs) await this.audit(req, 'iteration_milestones', String(m.id), 'CREATE', undefined, m);
    }
    res.json({ success: true, data: { ...updated, milestones: afterMs } });
  });

  remove = this.asyncHandler(async (req: RequestWithLogging, res: any) => {
    const { id } = req.params;
    const existing = await this.db('iterations').where({ id }).first();
    if (!existing) { res.status(404).json({ error: 'Not Found', message: '迭代不存在' }); return; }
    const attached = await this.db('projects').where({ iteration_id: id }).count('* as n').first();
    if (Number(attached?.n ?? 0) > 0) {
      res.status(400).json({
        error: 'Validation error',
        message: `仍有 ${attached.n} 个事项挂靠该迭代,请先转移再删除`
      });
      return;
    }
    const removedMs = await this.milestonesFor(id);
    await this.db.transaction(async (trx: any) => {
      // 关键日期在同一事务里显式删除（外键级联只作兜底，设计 4.2）
      await trx('iteration_milestones').where({ iteration_id: id }).del();
      await trx('iterations').where({ id }).del();
    });
    for (const m of removedMs) await this.audit(req, 'iteration_milestones', String(m.id), 'DELETE', m, undefined);
    await this.audit(req, 'iterations', id, 'DELETE', existing, undefined);
    res.json({ success: true });
  });
}
