/**
 * LifecycleService — 事项生命周期状态机 (2026-09-21 设计契约)
 *
 * 设计侧:  pending_rat 待RAT → nok NOK ⇄ designing 设计中 ──(准入)──► backlog
 * 开发侧:  backlog 待排序 → scheduled 已排序 → in_iteration 已启动迭代 → delivered 已交付
 * 终态:    cancelled 裁决取消 (任意非终态可进, 暂停全部分配+取消池)
 * 退回:    backlog/scheduled/in_iteration → designing (开发分配可 暂停/释放/保留)
 *
 * 产能语义 (为什么这些状态值得存在):
 *   pending_rat / nok   不占产能 (排队/阻塞)
 *   designing           SE 粗估消耗
 *   backlog             不占 (沙盘候选)
 *   scheduled           开发池占位消耗 —— 排序的实体化就是建池
 *   in_iteration        实名+池消耗
 *   delivered/cancelled 不占
 *
 * 准入 (designing → backlog): AR 编号可选 (正式需求填, 普通事项留空), 有则落档。
 */

import { workdaysBetween, workMonths } from '../calc/workCalendar.js';
import { BASELINE_SCENARIO_ID, effectiveAssignments } from '../calc/effectiveAssignments.js';
import {
  loadPlanningFacts,
  applyPlanningFacts,
  type PlanningFactsMap
} from '../board/planningFacts.js';

export const LIFECYCLE_STATES = [
  'pending_rat',
  'nok',
  'designing',
  'backlog',
  'scheduled',
  'in_iteration',
  'delivered',
  'cancelled'
] as const;

export type LifecycleState = (typeof LIFECYCLE_STATES)[number];

export const STATE_LABELS: Record<LifecycleState, string> = {
  pending_rat: '待RAT',
  nok: 'NOK',
  designing: '设计中',
  backlog: '待排序',
  scheduled: '已排序',
  in_iteration: '已启动迭代',
  delivered: '已交付',
  cancelled: '裁决取消'
};

/** 侧别: 状态机前半段属设计侧, 后半段属开发侧 */
export function sideOf(state: LifecycleState): 'design' | 'dev' | null {
  if (state === 'pending_rat' || state === 'nok' || state === 'designing') return 'design';
  if (state === 'backlog' || state === 'scheduled' || state === 'in_iteration') return 'dev';
  return null; // delivered / cancelled
}

/**
 * Historical reference: the pre-2026-09-21 guarded flow. The state machine no
 * longer ENFORCES this path (the human owns the flow, any jump is allowed);
 * it survives as documentation of the blessed sequence, and the advisory
 * warnings (computeWarnings) flag jumps whose side effects are missing.
 */
export const BLESSED_FLOW: Record<LifecycleState, LifecycleState[]> = {
  pending_rat: ['nok', 'designing', 'cancelled'],
  nok: ['pending_rat', 'designing', 'cancelled'],
  designing: ['nok', 'backlog', 'cancelled'],
  backlog: ['scheduled', 'designing', 'cancelled'],
  scheduled: ['in_iteration', 'designing', 'cancelled'],
  in_iteration: ['delivered', 'designing', 'cancelled'],
  delivered: [],
  cancelled: []
};

/** Dev-side role names — same source of truth as EstimationService. */
export const DEV_SIDE_ROLE_NAMES = ['开发'];

/**
 * 迭代挂接判据（2026-11-26，迭代页重排第一批；设计 §6 左栏口径）。
 * 只看需求自身的字段：挂接 id / 旧文本迭代标 / 已 join 到行上的窗口。
 * NO_ITERATION 告警与 GET /api/projects 的 iteration_attached 都走这一处，
 * 两个面不能各算各的。
 */
export function isIterationAttached(project: any): boolean {
  return Boolean(
    project?.iteration_id
    || String(project?.iteration_label ?? '').trim()
    || (project?.iter_start_date && project?.iter_end_date)
  );
}

export interface TransitionInput {
  projectId: string;
  to: LifecycleState;
  external_number?: string | null;
  iteration_label?: string | null;
  /** 进入迭代时选迭代(吸收 iteration_label 文本,设计 §9) */
  iteration_id?: string | null;
  note?: string | null;
  /** Only for 退回 (→ designing): what to do with dev-side assignments */
  dev_assignments_action?: 'pause' | 'release' | 'keep';
  /** Only for → scheduled: create the dev pool row that embodies the scheduling */
  pool?: {
    role_id: string;
    headcount: number;
    start_date?: string | null;
    end_date?: string | null;
    notes?: string | null;
  };
  actor?: string | null;
}

export class LifecycleError extends Error {
  statusCode: number;
  constructor(message: string, statusCode = 400) {
    super(message);
    this.statusCode = statusCode;
  }
}

export class LifecycleService {
  private db: any;

  constructor(db: any) {
    this.db = db;
  }

  private async devSideRoleIds(trx: any): Promise<string[]> {
    const rows = await trx('roles').whereIn('name', DEV_SIDE_ROLE_NAMES).select('id');
    return rows.map((r: any) => r.id);
  }

  /** Is there dev-side demand (open pool or active assignment) for the project? */
  private async hasDevSideDemand(trx: any, projectId: string): Promise<boolean> {
    const devRoleIds = await this.devSideRoleIds(trx);
    if (devRoleIds.length === 0) return false;

    const pool = await trx('project_pool_demands')
      .where({ project_id: projectId, status: 'open' })
      .whereIn('role_id', devRoleIds)
      .first('id');
    if (pool) return true;

    const spa = await trx('scenario_project_assignments')
      .where({ project_id: projectId, status: 'active' })
      .whereIn('role_id', devRoleIds)
      .first('id');
    if (spa) return true;

    const pa = await trx('project_assignments')
      .where({ project_id: projectId, status: 'active' })
      .whereIn('role_id', devRoleIds)
      .first('id');
    return Boolean(pa);
  }

  /**
   * Execute a transition with its side effects, all in one transaction.
   *
   * 2026-09-21 revision (user ruling): the human owns the flow — ANY state
   * may jump to ANY other state. The old hard TRANSITIONS guard is gone;
   * unreasonable jumps are surfaced as advisory warnings instead
   * (see computeWarnings). Only same-state and unknown states are rejected,
   * and target-state semantics (pool creation, pause/release, auto-cancel)
   * still apply.
   */
  async transition(input: TransitionInput): Promise<{ project: any; event: any }> {
    if (!LIFECYCLE_STATES.includes(input.to)) {
      throw new LifecycleError(`unknown lifecycle state '${input.to}'`);
    }

    return this.db.transaction(async (trx: any) => {
      const project = await trx('projects').where('id', input.projectId).first();
      if (!project) {
        throw new LifecycleError('project not found', 404);
      }
      if (project.lifecycle_state == null) {
        throw new LifecycleError(
          'lifecycle tracking is not applicable to this project (standing item)'
        );
      }
      const from = project.lifecycle_state as LifecycleState;
      if (from === input.to) {
        throw new LifecycleError(`project is already in '${STATE_LABELS[from]}'`);
      }

      const projectUpdate: Record<string, any> = {
        lifecycle_state: input.to,
        updated_at: trx.fn.now()
      };
      const eventRow: Record<string, any> = {
        project_id: input.projectId,
        from_state: from,
        to_state: input.to,
        note: input.note ?? null,
        actor: input.actor ?? null
      };

      switch (input.to) {
        case 'backlog': {
          // 准入: 编号 optional — 前缀(SRxxx/ARxxx)自述粒度,混排世界
          // 顶层事项既可能是 SR 也可能是 AR(2026-09-22 泛化裁决)
          if (input.external_number != null && String(input.external_number).trim() !== '') {
            projectUpdate.external_number = String(input.external_number).trim();
            eventRow.external_number = projectUpdate.external_number;
          }
          break;
        }

        case 'scheduled': {
          // 排序即建池 stays the blessed path (body.pool creates it in the
          // same call), but scheduling WITHOUT dev-side demand is no longer
          // blocked — it surfaces as the NO_DEV_DEMAND warning instead
          // (2026-09-21: human owns the flow, system advises).
          if (input.pool) {
            const headcount = Number(input.pool.headcount);
            if (!(headcount > 0 && headcount <= 10)) {
              throw new LifecycleError('pool.headcount must be between 0 and 10');
            }
            const role = await trx('roles').where('id', input.pool.role_id).first();
            if (!role) {
              throw new LifecycleError('pool.role_id does not exist');
            }
            await trx('project_pool_demands').insert({
              project_id: input.projectId,
              role_id: input.pool.role_id,
              headcount,
              start_date: input.pool.start_date || null,
              end_date: input.pool.end_date || null,
              notes: input.pool.notes || null,
              status: 'open',
              created_by: input.actor ?? null
            });
          }
          break;
        }

        case 'in_iteration': {
          // 需求编号门禁(2026-11-25 用户裁决:"没有这个需求编号禁止进入迭代开发阶段")。
          // 这是"人掌握流程、系统只提醒"之下唯一的硬门槛: 需求编号由 SE 分析、分解后产生,
          // 是落地开发的前提。页面在编号缺失时把"已启动"置灰, 这里是不依赖页面的兜底。
          if (!String(project.external_number ?? '').trim()) {
            throw new LifecycleError(
              'requirement number is missing: decompose the requirement before it can start',
              409
            );
          }
          if (input.iteration_id != null && String(input.iteration_id).trim() !== '') {
            // 迭代结构化选择(吸收 iteration_label 手填,设计 §9): 写挂接+注记事件。
            // 不存在的迭代显式 400(四口径统一 3/4,2026-10-13 全库审计: 原先
            // 静默吞掉仍流转 in_iteration);读走 trx 与事务同连接
            const iter = await trx('iterations').where({ id: input.iteration_id }).first();
            if (!iter) {
              throw new LifecycleError(`iteration '${input.iteration_id}' not found`, 400);
            }
            projectUpdate.iteration_id = iter.id;
            projectUpdate.iteration_label = null; // 旧文本字段退役,留列兼容历史
            eventRow.iteration_label = iter.name;
            eventRow.note = `迭代: ${iter.name}（${iter.start_date}~${iter.end_date}）`;
          } else if (input.iteration_label != null && String(input.iteration_label).trim() !== '') {
            projectUpdate.iteration_label = String(input.iteration_label).trim();
            eventRow.iteration_label = projectUpdate.iteration_label;
          }
          break;
        }

        case 'delivered': {
          // Open pools are meaningless after delivery
          await trx('project_pool_demands')
            .where({ project_id: input.projectId, status: 'open' })
            .update({ status: 'cancelled', updated_at: trx.fn.now() });
          break;
        }

        case 'cancelled': {
          // 全释放: pause every active assignment (rows preserved for audit),
          // cancel every open pool.
          await trx('scenario_project_assignments')
            .where({ project_id: input.projectId, status: 'active' })
            .update({ status: 'paused', updated_at: trx.fn.now() });
          await trx('project_assignments')
            .where({ project_id: input.projectId, status: 'active' })
            .update({ status: 'paused', updated_at: trx.fn.now() });
          await trx('project_pool_demands')
            .where({ project_id: input.projectId, status: 'open' })
            .update({ status: 'cancelled', updated_at: trx.fn.now() });
          break;
        }

        case 'designing': {
          // 退回设计 (方案倒退): dev assignments get paused / released / kept.
          // AR number is retained — the requirement stays analyzed.
          const action = input.dev_assignments_action ?? 'keep';
          if (action !== 'pause' && action !== 'release' && action !== 'keep') {
            throw new LifecycleError(`invalid dev_assignments_action '${action}'`);
          }
          if (action !== 'keep') {
            const devRoleIds = await this.devSideRoleIds(trx);
            if (devRoleIds.length > 0) {
              if (action === 'pause') {
                await trx('scenario_project_assignments')
                  .where({ project_id: input.projectId, status: 'active' })
                  .whereIn('role_id', devRoleIds)
                  .update({ status: 'paused', updated_at: trx.fn.now() });
                await trx('project_assignments')
                  .where({ project_id: input.projectId, status: 'active' })
                  .whereIn('role_id', devRoleIds)
                  .update({ status: 'paused', updated_at: trx.fn.now() });
              } else {
                await trx('scenario_project_assignments')
                  .where({ project_id: input.projectId })
                  .whereIn('role_id', devRoleIds)
                  .del();
                await trx('project_assignments')
                  .where({ project_id: input.projectId })
                  .whereIn('role_id', devRoleIds)
                  .del();
              }
            }
            eventRow.note = [
              input.note ?? null,
              `dev assignments ${action === 'pause' ? 'paused' : 'released'}`
            ].filter(Boolean).join(' — ');
          }
          break;
        }

        default:
          break; // pending_rat / nok: pure state changes
      }

      const [event] = await trx('project_lifecycle_events').insert(eventRow);
      const [updated] = await trx('projects')
        .where('id', input.projectId)
        .update(projectUpdate)
        .returning('*');

      return { project: updated, event: { ...eventRow, id: event } };
    });
  }

  /** Update 编号 / iteration fields without a state change (inline edits in the banner). */
  async updateFields(
    projectId: string,
    fields: { external_number?: string | null; iteration_label?: string | null }
  ): Promise<any> {
    const project = await this.db('projects').where('id', projectId).first();
    if (!project) throw new LifecycleError('project not found', 404);

    const update: Record<string, any> = { updated_at: this.db.fn.now() };
    if (fields.external_number !== undefined) {
      const nextNumber = fields.external_number != null && String(fields.external_number).trim() !== ''
        ? String(fields.external_number).trim()
        : null;
      // 已启动的需求必须保留需求编号(2026-11-25 用户裁决): 可以改成别的编号,不能清空
      if (nextNumber === null && project.lifecycle_state === 'in_iteration') {
        throw new LifecycleError('a started requirement must keep its requirement number', 409);
      }
      update.external_number = nextNumber;
    }
    if (fields.iteration_label !== undefined) {
      update.iteration_label = fields.iteration_label != null && String(fields.iteration_label).trim() !== ''
        ? String(fields.iteration_label).trim()
        : null;
    }

    const [updated] = await this.db('projects').where('id', projectId).update(update).returning('*');
    return updated;
  }

  /** Event history, newest first. */
  async listEvents(projectId: string): Promise<any[]> {
    return this.db('project_lifecycle_events')
      .where('project_id', projectId)
      .orderBy('created_at', 'desc')
      .orderBy('id', 'desc')
      .select('*');
  }

  /**
   * Advisory warnings for the project's CURRENT state (状态告警 — the human
   * owns the flow; the system flags unreasonable spots, never blocks).
   * Returns machine codes; the client maps them to localized text.
   *
   * Codes:
   *  - NO_DEV_DEMAND     scheduled without an open dev pool or an active dev
   *                      assignment — capacity not locked. 已排序只要求"有人数
   *                      占位或实名投入"(2026-11-25 用户裁决: 已排序 = 开发节奏已定,
   *                      可能还没落实到具体开发人员)
   *  - NO_NAMED_DEV      in_iteration without an active dev-side assignment — a
   *                      started item must name who does the work; a pool
   *                      placeholder alone does not count (2026-11-25 用户裁决)
   *  - NO_LOC_ESTIMATE   scheduled/in_iteration without an LOC estimation
   *  - NO_DESIGN_ESTIMATE designing without a rough design estimate
   *  - DESIGN_NOT_BACKFILLED dev-side state, design estimate exists but the
   *                      actual design effort was never backfilled
   *  - DELIVERED_NOT_BACKFILLED delivered with an LOC estimation but no
   *                      post-delivery backfill
   *  - ITER_RHYTHM_MISMATCH iteration quarter ≠ hand-written RP (B5)
   *  - ITER_OVER_DEADLINE iteration window end > design deadline (B5)
   *  - ITER_ENDED_UNDONE iteration window past, item undelivered (B5)
   *  - DEV_NO_MDE primary dev assigned but no MDE pairing (B5)
   *  - ASSIGN_AFTER_DELIVERY primary dev window ends after iteration (B5 遗留)
   *  - SE_WONT_MAKE_IT SE estimate exceeds capacity before iteration start (B5 遗留)
   *  - NO_ITERATION_NUMBER scheduled/in_iteration without a requirement number.
   *                      前缀自述粒度(SR/AR 同待,2026-09-22 混排裁决)。需求编号是 SE
   *                      分析、分解后才有的,所以从已排序起就提醒(2026-11-25 用户裁决);
   *                      进入已启动时它是硬门槛,见 transition
   *  - NO_ITERATION      in_iteration without an attached iteration (2026-11-25
   *                      用户裁决: 这种情况一般不该存在,提醒即可)
   */
  async computeWarnings(projectId: string, scenarioId: string = BASELINE_SCENARIO_ID): Promise<string[]> {
    const project = await this.db('projects').where('id', projectId).first();
    if (!project || project.lifecycle_state == null) return [];
    // 迭代域告警读 iter_*/se_*/primary_*；单条路径也必须先取规划事实（EXP-B26）。
    const facts = await loadPlanningFacts(this.db, [projectId], scenarioId);
    applyPlanningFacts(project, facts.get(projectId));
    const inputs = await this.warningInputs([projectId], scenarioId);
    return this.computeWarningsForProject(project, inputs);
  }

  /** Batched inputs for warning computation across a page of projects. */
  private async warningInputs(projectIds: string[], scenarioId: string = BASELINE_SCENARIO_ID): Promise<Map<string, any>> {
    const inputs = new Map<string, any>();
    for (const id of projectIds) {
      inputs.set(id, {
        hasOpenDevDemand: false,
        hasNamedDev: false,
        hasDesignEstimate: false,
        designBackfilled: false,
        hasLocEstimate: false,
        locBackfilled: false
      });
    }
    if (projectIds.length === 0) return inputs;

    const devRoleIds = (await this.db('roles').whereIn('name', DEV_SIDE_ROLE_NAMES).select('id'))
      .map((r: any) => r.id);

    if (devRoleIds.length > 0) {
      const poolRows = await this.db('project_pool_demands')
        .whereIn('project_id', projectIds)
        .where('status', 'open')
        .whereIn('role_id', devRoleIds)
        .select('project_id');
      // 视图 = 全部 active 场景切片 ∪ 旧表（标基线）；再过场景谓词才是有效集合。
      const namedRows = await effectiveAssignments(this.db, scenarioId)
        .whereIn('av.project_id', projectIds)
        .where('av.status', 'active')
        .whereIn('av.role_id', devRoleIds)
        .select('av.project_id');
      const withDemand = new Set(
        [...poolRows, ...namedRows].map((r: any) => r.project_id)
      );
      // 实名投入 = 开发侧有"在职的分配"(池占位不算)
      const withNamed = new Set(namedRows.map((r: any) => r.project_id));
      for (const id of projectIds) {
        if (withDemand.has(id)) inputs.get(id).hasOpenDevDemand = true;
        if (withNamed.has(id)) inputs.get(id).hasNamedDev = true;
      }
    }

    // Latest design / LOC estimations per project (is-current flag by recency)
    const designRows = await this.db('project_design_estimations')
      .whereIn('project_id', projectIds)
      .select('project_id', 'backfilled_at', 'created_at', 'id');
    for (const id of projectIds) {
      const mine = designRows.filter((r: any) => r.project_id === id)
        .sort((a: any, b: any) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.id - a.id);
      if (mine.length > 0) {
        inputs.get(id).hasDesignEstimate = true;
        inputs.get(id).designBackfilled = Boolean(mine[0].backfilled_at);
      }
    }

    const locRows = await this.db('project_estimations')
      .whereIn('project_id', projectIds)
      .select('project_id', 'backfilled_at', 'created_at', 'id');
    for (const id of projectIds) {
      const mine = locRows.filter((r: any) => r.project_id === id)
        .sort((a: any, b: any) => (b.created_at ?? '').localeCompare(a.created_at ?? '') || b.id - a.id);
      if (mine.length > 0) {
        inputs.get(id).hasLocEstimate = true;
        inputs.get(id).locBackfilled = Boolean(mine[0].backfilled_at);
      }
    }

    return inputs;
  }

  /** Pure check: project row + warning inputs → warning codes (exported for lists). */
  computeWarningsForProject(
    project: any,
    inputs: Map<string, any>
  ): string[] {
    const state = project.lifecycle_state;
    if (!state) return [];
    const i = inputs.get(project.id);
    if (!i) return [];

    const warnings: string[] = [];
    const devSide = ['backlog', 'scheduled', 'in_iteration'].includes(state);

    // 已排序只要求"有人数占位或实名投入"; 已启动必须落实到具体的人(2026-11-25 用户裁决)
    if (state === 'scheduled' && !i.hasOpenDevDemand) {
      warnings.push('NO_DEV_DEMAND');
    }
    if (state === 'in_iteration' && !i.hasNamedDev) {
      warnings.push('NO_NAMED_DEV');
    }
    if ((state === 'scheduled' || state === 'in_iteration') && !i.hasLocEstimate) {
      warnings.push('NO_LOC_ESTIMATE');
    }
    if (state === 'designing' && !i.hasDesignEstimate) {
      warnings.push('NO_DESIGN_ESTIMATE');
    }
    if (devSide && i.hasDesignEstimate && !i.designBackfilled) {
      warnings.push('DESIGN_NOT_BACKFILLED');
    }
    if (state === 'delivered' && i.hasLocEstimate && !i.locBackfilled) {
      warnings.push('DELIVERED_NOT_BACKFILLED');
    }
    // 需求编号是 SE 分析、分解后才有的: 从已排序起就提醒(进入已启动是硬门槛,见 transition)
    if ((state === 'scheduled' || state === 'in_iteration') && !String(project.external_number ?? '').trim()) {
      warnings.push('NO_ITERATION_NUMBER');
    }
    // 已启动必须挂在迭代上。只看需求自身的字段(挂接 id / 旧文本 / 已 join 的窗口):
    // 列表与详情路径上,窗口由控制器在算告警之后才挂到行上,不能只依赖它
    const attached = isIterationAttached(project);
    if (state === 'in_iteration' && !attached) {
      warnings.push('NO_ITERATION');
    }
    // ── 迭代域告警(B5,设计 §8;迭代窗口由控制器 join 到行上,无则跳过) ──
    const iterStart = project.iter_start_date ?? null;
    const iterEnd = project.iter_end_date ?? null;
    // SE 赶不上只需要开工日(迭代可能尚未结束/单边数据)
    // IP-02d/R06: 去除未声明的 62 天截断与 /7*5 统计换算——用统一工作日历
    // 算完整"今天→开工"窗口,未截断部分不再被假装不存在
    if (iterStart && project.se_estimate_pm != null) {
      const daysLeft = Math.round((new Date(iterStart + 'T00:00:00').getTime() - Date.now()) / 86400000);
      if (daysLeft > 0) {
        const todayISO = new Date().toISOString().slice(0, 10);
        const monthsLeft = workMonths(workdaysBetween(todayISO, iterStart));
        const capacityPm = project.se_pct != null ? project.se_pct / 100 : 1;
        if (Number(project.se_estimate_pm) > monthsLeft * capacityPm) {
          warnings.push('SE_WONT_MAKE_IT');
        }
      }
    }
    if (iterStart && iterEnd) {
      // 节奏不符: 迭代派生季度 ≠ 手填 RP(26.RP4 式)
      const d = new Date(iterStart + 'T00:00:00');
      const iterQuarter = `${String(d.getFullYear()).slice(2)}.RP${Math.floor(d.getMonth() / 3) + 1}`;
      const rp = String(project.release_version ?? '').trim();
      if (rp && rp !== iterQuarter) warnings.push('ITER_RHYTHM_MISMATCH');
      // 逾期风险: 迭代窗口末 > 死线(design_deadline,评估派生)
      const dl = project.design_deadline ? String(project.design_deadline).slice(0, 10) : null;
      if (dl && iterEnd > dl) warnings.push('ITER_OVER_DEADLINE');
      // 迭代未清: 窗口已过、需求未交付仍挂靠(设计 G6)
      const today = new Date().toISOString().slice(0, 10);
      if (iterEnd < today && state !== 'delivered' && state !== 'cancelled') warnings.push('ITER_ENDED_UNDONE');
      // 无结对: 有开发主投入但无 MDE 分配(新开发交付风险,评审团一号)
      if (project.primary_dev_name && !project.mde_person_name && state !== 'delivered' && state !== 'cancelled') {
        warnings.push('DEV_NO_MDE');
      }
      // 投入晚于交付: 主投入窗口末晚于迭代窗口末(设计 §8)
      if (project.primary_dev_end && iterEnd && String(project.primary_dev_end).slice(0, 10) > iterEnd
          && state !== 'delivered' && state !== 'cancelled') {
        warnings.push('ASSIGN_AFTER_DELIVERY');
      }
    }
    return warnings;
  }

  /** Warnings for a page of project rows (batched, list-friendly).
   *  facts 可由控制器先加载（attachBoardPlanning）后传入，避免同一页重复查询；
   *  未传时自己按场景加载——告警不再依赖"调用方先挂字段"的顺序（EXP-B26）。 */
  async computeWarningsForProjects(
    projects: any[],
    options: { scenarioId?: string; facts?: PlanningFactsMap } = {}
  ): Promise<Map<string, string[]>> {
    const scenarioId = options.scenarioId ?? BASELINE_SCENARIO_ID;
    const ids = projects.filter((p) => p.lifecycle_state != null).map((p) => p.id);
    const inputs = await this.warningInputs(ids, scenarioId);
    const facts = options.facts ?? await loadPlanningFacts(this.db, ids, scenarioId);
    const out = new Map<string, string[]>();
    for (const p of projects) {
      const fact = facts.get(p.id);
      if (fact) applyPlanningFacts(p, fact);
      out.set(p.id, this.computeWarningsForProject(p, inputs));
    }
    return out;
  }
}
