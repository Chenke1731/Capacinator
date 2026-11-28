import type { Response } from 'express';
import { BaseController, RequestWithContext } from './BaseController.js';
import { notificationScheduler } from '../../services/NotificationScheduler.js';
import { PhaseTemplateValidationService, type PhaseUpdateRequest } from '../../services/PhaseTemplateValidationService.js';
import { CustomPhaseManagementService, type CustomPhaseData, type PhaseUpdateData } from '../../services/CustomPhaseManagementService.js';
import { validateProjectSubType } from '../../services/projects/projectTypeValidation.js';
import { inheritProjectPhases } from '../../services/projects/phaseInheritance.js';
import { LifecycleService } from '../../services/lifecycle/LifecycleService.js';
import { computeProjectConflicts } from '../../services/board/projectConflictFlags.js';
import { overdueDays, overdueProjects, resolveOverdueReferenceDate } from '../../services/projects/overdueProjects.js';
import { AssignmentRecalculationService, type AssignmentDateChange } from '../../services/AssignmentRecalculationService.js';
import { resolveScenarioId, effectiveAssignments, activeAssignmentsInScenario } from '../../services/calc/effectiveAssignments.js';
import { matchResourceTemplates, type ResourceTemplateLike } from '../../services/projects/resourceTemplateMatch.js';
import { logger } from '../../services/logging/config.js';

// Alias for backward compatibility
type RequestWithLogging = RequestWithContext;

export class ProjectsController extends BaseController {
  /**
   * Create a new ProjectsController
   */
  constructor() {
    super({ enableLogging: true });
  }
  /** projects 客户端可写列(2026-10-13 全库审计 E1 根治: 白名单制——黑名单
   *  漏一个就漏一片)。列集经真实迁移库核对(行键×迁移源交叉);漂移守卫见
   *  tests/unit/server/controllers/projectsWritableColumns.test.ts——新增
   *  可写列必须同步两侧 */
  static readonly WRITABLE_COLUMNS = [
    'name', 'description', 'project_type_id', 'project_sub_type_id', 'current_phase_id',
    'parent_id', 'owner_id', 'location_id', 'component_id', 'component', 'external_number',
    'priority', 'product_version', 'release_version', 'include_in_demand',
    'aspiration_start', 'aspiration_finish', 'iteration_id'
  ] as const;

  /** 专门通道处理的载荷键(标签合并/估算映射),不算未知键,不告警 */
  private static readonly HANDLED_PAYLOAD_KEYS = new Set([
    'tag_ids', 'se_estimate_pm', 'mde_estimate_pm', 'estimated_kloc', 'estimated_pm'
  ]);

  private pickWritable(body: Record<string, any>, allowId: boolean): Record<string, any> {
    const writable = new Set<string>(ProjectsController.WRITABLE_COLUMNS);
    const out: Record<string, any> = {};
    const dropped: string[] = [];
    for (const [k, v] of Object.entries(body ?? {})) {
      if (k === 'id' && allowId) { out.id = v; continue; }
      if (writable.has(k)) out[k] = v;
      else if (!ProjectsController.HANDLED_PAYLOAD_KEYS.has(k)) dropped.push(k);
    }
    if (dropped.length) {
      logger.warn('projects write dropped non-writable keys', { dropped: dropped.slice(0, 10) });
    }
    return out;
  }

  /**
   * I02m：HTTP JSON 里的日期只能是字符串，服务层契约是 Date。camelCase 与
   * snake_case 统一过这里；非法日期返回 invalid，由端点映射 400。
   */
  private parseOptionalDate(value: unknown): { date?: Date; invalid: boolean } {
    if (value === undefined || value === null || value === '') return { invalid: false };
    if (value instanceof Date) {
      return Number.isNaN(value.getTime()) ? { invalid: true } : { date: value, invalid: false };
    }
    const date = new Date(String(value));
    return Number.isNaN(date.getTime()) ? { invalid: true } : { date, invalid: false };
  }

  /**
   * Per-project side summaries for the list's 人力 column (batched):
   * named FTE from active assignments (SE → design side, others → dev),
   * pool FTE from open pool placeholders.
   */
  private async attachStaffingSummaries(projects: any[], scenarioId: string): Promise<void> {
    const ids = projects.map((p: any) => p.id);
    const blank = () => ({
      design: { named: 0, pool: 0, named_detail: [] as any[] },
      dev: { named: 0, pool: 0, named_detail: [] as any[] }
    });
    const summaries = new Map<string, any>();
    for (const p of projects) summaries.set(p.id, blank());
    if (ids.length === 0) return;

    const sideOf = (roleName: string) => (roleName === 'SE' ? 'design' : 'dev');

    const namedRows = await effectiveAssignments(this.db, scenarioId)
      .join('roles as r', 'av.role_id', 'r.id')
      .join('people as pe', 'av.person_id', 'pe.id')
      .whereIn('av.project_id', ids)
      .where('av.status', 'active')
      .select('av.project_id', 'r.name as role_name', 'av.allocation_percentage', 'pe.name as person_name');
    for (const row of namedRows) {
      const s = summaries.get(row.project_id);
      if (!s) continue;
      const fte = (row.allocation_percentage ?? 0) / 100;
      const side = s[sideOf(row.role_name)];
      side.named += fte;
      side.named_detail.push({ name: row.person_name, fte });
    }

    const poolRows = await this.db('project_pool_demands as pmd')
      .join('roles as r', 'pmd.role_id', 'r.id')
      .whereIn('pmd.project_id', ids)
      .where('pmd.status', 'open')
      .select('pmd.project_id', 'r.name as role_name', 'pmd.headcount');
    for (const row of poolRows) {
      const s = summaries.get(row.project_id);
      if (!s) continue;
      s[sideOf(row.role_name)].pool += row.headcount ?? 0;
    }

    const round2 = (n: number) => Math.round(n * 100) / 100;
    for (const p of projects) {
      const s = summaries.get(p.id);
      p.staffing_summary = {
        design: {
          named: round2(s.design.named),
          pool: round2(s.design.pool),
          named_detail: s.design.named_detail
            .sort((a: any, b: any) => b.fte - a.fte)
            .map((d: any) => ({ name: d.name, fte: round2(d.fte) }))
        },
        dev: {
          named: round2(s.dev.named),
          pool: round2(s.dev.pool),
          named_detail: s.dev.named_detail
            .sort((a: any, b: any) => b.fte - a.fte)
            .map((d: any) => ({ name: d.name, fte: round2(d.fte) }))
        }
      };
    }
  }

  /**
   * 任务选择模式投影（工作台 v2 §13.1）：GET /api/projects?selection=1 的
   * 行形状。只服务人员工作台的任务选择弹窗——真实层级/状态/角色需求/日期/
   * 人力摘要/SE·MDE 槽位，裁掉 tags/告警/评估/看板等列表页负载。
   *
   * 口径裁决（§20.1 + Claude 复评盯点 1）：
   * - role_demand 只来自 project_allocation_overrides（显式覆盖）或其继承的
   *   resource_templates；单位换算为人头（percentage/100）；percentage 为
   *   NULL 显示"未配置"（required_headcount=null，不得给 0）；
   * - assigned_summary 按**请求场景**过滤且**不限状态**（同业务键查重=任意
   *   状态 + phase NULL 显式判等，与服务端 findDuplicateAssignment 同构）；
   * - single_person_slots 与服务端 SE/MDE 单人制谓词同构：scenario+project+
   *   role+status='active'，不按 phase/person 过滤；
   * - timeline_start/end 只用于展示；project 模式写入窗口一律取 aspiration。
   */
  private async buildSelectionRows(projects: any[], scenarioId: string): Promise<any[]> {
    const blank = () => ({
      role_demands: [] as any[],
      assigned_summary: [] as any[],
      single_person_slots: [] as any[]
    });
    const extras = new Map<string, ReturnType<typeof blank>>();
    for (const p of projects) extras.set(p.id, blank());
    // 祖先行（include_ancestors 补齐）只导航：不查摘要，输出恒为空（实现保证，
    // 不靠夹具碰巧无数据——后端评审 F3）
    const ids = projects.filter((p: any) => p.is_ancestor !== true).map((p: any) => p.id);
    if (ids.length === 0) {
      return projects.map((p: any) => ({ ...p, ...blank(), has_children: Number(p.child_count ?? 0) > 0 }));
    }

    // 阶段时间线存在性（决定默认 phase 模式）+ 包络
    const timelineRows = await this.db('project_phases_timeline')
      .whereIn('project_id', ids)
      .select('project_id')
      .min('start_date as min_start')
      .max('end_date as max_end')
      .groupBy('project_id');
    const timelineByProject = new Map<string, any>(timelineRows.map((r: any) => [r.project_id, r]));

    // 角色需求：显式覆盖优先；无任何覆盖行的项目回落到类型资源模板
    const overrideRows = await this.db('project_allocation_overrides as pao')
      .join('roles', 'pao.role_id', 'roles.id')
      .whereIn('pao.project_id', ids)
      .select('pao.project_id', 'pao.phase_id', 'pao.role_id', 'roles.name as role_name', 'pao.allocation_percentage', 'pao.is_inherited');
    const overrideProjects = new Set(overrideRows.map((r: any) => r.project_id));
    const roundHeadcount = (pct: unknown) =>
      pct === null || pct === undefined || !Number.isFinite(Number(pct))
        ? null
        : Math.round((Number(pct) / 100) * 100) / 100;
    for (const row of overrideRows) {
      extras.get(row.project_id)?.role_demands.push({
        role_id: row.role_id,
        role_name: row.role_name,
        phase_id: row.phase_id,
        required_headcount: roundHeadcount(row.allocation_percentage),
        source: row.allocation_percentage === null || row.allocation_percentage === undefined ? 'unconfigured' : (row.is_inherited ? 'template' : 'override')
      });
    }
    const templateFallbackProjects = projects.filter(
      (p: any) => extras.has(p.id) && p.is_ancestor !== true && !overrideProjects.has(p.id) && p.project_type_id
    );
    if (templateFallbackProjects.length > 0) {
      const typeIds = [...new Set(templateFallbackProjects.map((p: any) => p.project_type_id))];
      const subTypeIds = templateFallbackProjects.map((p: any) => p.project_sub_type_id).filter(Boolean);
      const templateRows: Array<ResourceTemplateLike & Record<string, any>> = await this.db('resource_templates as rt')
        .join('roles', 'rt.role_id', 'roles.id')
        .where((builder: any) => {
          builder.whereIn('rt.project_type_id', typeIds);
          // 预筛：同 sub_type 或 NULL 通配（精确/通配优先级由共享匹配器裁决）
          if (subTypeIds.length > 0) {
            builder.where((b: any) => b.whereIn('rt.project_sub_type_id', [...new Set(subTypeIds)]).orWhereNull('rt.project_sub_type_id'));
          } else {
            builder.whereNull('rt.project_sub_type_id');
          }
        })
        .select('rt.project_type_id', 'rt.project_sub_type_id', 'rt.phase_id', 'rt.role_id', 'roles.name as role_name', 'rt.allocation_percentage');
      for (const project of templateFallbackProjects) {
        // 与 initialize 共用同一匹配规则（F5 裁决 A）：精确 sub_type 优先，NULL 通配
        for (const row of matchResourceTemplates(templateRows, {
          project_type_id: project.project_type_id,
          project_sub_type_id: project.project_sub_type_id ?? null,
        })) {
          extras.get(project.id)?.role_demands.push({
            role_id: row.role_id,
            role_name: row.role_name,
            phase_id: row.phase_id,
            required_headcount: roundHeadcount(row.allocation_percentage),
            source: row.allocation_percentage === null || row.allocation_percentage === undefined ? 'unconfigured' : 'template'
          });
        }
      }
    }

    // F4（DeepSeek P2 #4）：角色需求携带阶段自身的时间线窗口——phase 草稿
    // 默认用"需求阶段"的精确日期，而不是整项目包络（四月阶段不再计入三月
    // 负荷）；阶段无时间线时为 null，由客户端回落项目包络或提示。
    const demands = [...extras.values()].flatMap((extra) => extra.role_demands);
    const demandPhaseIds = [...new Set(demands.map((d: any) => d.phase_id).filter(Boolean))];
    const phaseWindow = new Map<string, { start: string | null; end: string | null }>();
    if (demandPhaseIds.length > 0) {
      const phaseRows = await this.db('project_phases_timeline')
        .whereIn('project_id', ids)
        .whereIn('phase_id', demandPhaseIds)
        .select('project_id', 'phase_id', 'start_date', 'end_date');
      for (const row of phaseRows) {
        phaseWindow.set(`${row.project_id}::${row.phase_id}`, {
          start: row.start_date ? String(row.start_date).slice(0, 10) : null,
          end: row.end_date ? String(row.end_date).slice(0, 10) : null,
        });
      }
    }
    // 每个需求行都带这两个键（无阶段/无时间线=null），客户端无需容错缺键
    for (const [projectId, extra] of extras.entries()) {
      for (const demand of extra.role_demands as Array<Record<string, any>>) {
        const window = demand.phase_id ? phaseWindow.get(`${projectId}::${demand.phase_id}`) : undefined;
        demand.phase_start_date = window?.start ?? null;
        demand.phase_end_date = window?.end ?? null;
      }
    }

    // 已分配摘要：按请求场景切片，任意状态（同键查重口径）
    const assignedRows = await this.db('assignments_view as av')
      .join('people as pe', 'av.person_id', 'pe.id')
      .where('av.scenario_id', scenarioId)
      .whereIn('av.project_id', ids)
      .select('av.id', 'av.project_id', 'av.role_id', 'av.phase_id', 'av.person_id', 'pe.name as person_name', 'av.allocation_percentage', 'av.status');
    for (const row of assignedRows) {
      extras.get(row.project_id)?.assigned_summary.push({
        id: row.id,
        role_id: row.role_id,
        phase_id: row.phase_id,
        person_id: row.person_id,
        person_name: row.person_name,
        allocation_percentage: Number(row.allocation_percentage ?? 0),
        status: row.status
      });
    }

    // SE/MDE 槽位：与服务端 create 谓词同构（scenario+project+role+active）。
    // 占用者的比例/阶段/日期模式一并透出——工作台"撤销替换"要按完整字段重建旧行。
    const slotRows = await this.db('scenario_project_assignments as spa')
      .join('roles as r', 'spa.role_id', 'r.id')
      .join('people as pe', 'spa.person_id', 'pe.id')
      .where('spa.scenario_id', scenarioId)
      .whereIn('spa.project_id', ids)
      .where('spa.status', 'active')
      .whereIn('r.name', ['SE', 'MDE'])
      .select(
        'spa.project_id',
        'spa.role_id',
        'r.name as role_name',
        'spa.id as incumbent_assignment_id',
        'spa.person_id as incumbent_person_id',
        'pe.name as incumbent_person_name',
        'spa.version as incumbent_version',
        'spa.allocation_percentage as incumbent_allocation',
        'spa.phase_id as incumbent_phase_id',
        'spa.assignment_date_mode as incumbent_date_mode',
        'spa.start_date as incumbent_raw_start_date',
        'spa.end_date as incumbent_raw_end_date',
        this.db.raw('COALESCE(spa.computed_start_date, spa.start_date) as incumbent_start_date'),
        this.db.raw('COALESCE(spa.computed_end_date, spa.end_date) as incumbent_end_date')
      );
    for (const row of slotRows) {
      extras.get(row.project_id)?.single_person_slots.push({
        role_id: row.role_id,
        role_name: row.role_name,
        incumbent_assignment_id: `spa-${row.incumbent_assignment_id}`,
        incumbent_person_id: row.incumbent_person_id,
        incumbent_person_name: row.incumbent_person_name,
        incumbent_version: Number(row.incumbent_version ?? 1),
        incumbent_allocation_percentage: Number(row.incumbent_allocation ?? 0),
        incumbent_phase_id: row.incumbent_phase_id ?? null,
        incumbent_assignment_date_mode: row.incumbent_date_mode ?? 'fixed',
        incumbent_start_date: row.incumbent_start_date ?? null,
        incumbent_end_date: row.incumbent_end_date ?? null,
        incumbent_raw_start_date: row.incumbent_raw_start_date ?? null,
        incumbent_raw_end_date: row.incumbent_raw_end_date ?? null
      });
    }

    return projects.map((p: any) => {
      const timeline = timelineByProject.get(p.id);
      const extra = extras.get(p.id) ?? blank();
      return {
        id: p.id,
        name: p.name,
        parent_id: p.parent_id ?? null,
        child_count: Number(p.child_count ?? 0),
        has_children: Number(p.child_count ?? 0) > 0,
        lifecycle_state: p.lifecycle_state ?? null,
        project_type_name: p.project_type_name ?? null,
        project_sub_type_name: p.project_sub_type_name ?? null,
        is_ancestor: p.is_ancestor === true,
        timeline_start: p.is_ancestor === true ? null : (timeline?.min_start ?? null),
        timeline_end: p.is_ancestor === true ? null : (timeline?.max_end ?? null),
        aspiration_start: p.aspiration_start ?? null,
        aspiration_finish: p.aspiration_finish ?? null,
        has_phase_timeline: Boolean(timeline),
        role_demands: extra.role_demands,
        assigned_summary: extra.assigned_summary,
        single_person_slots: extra.single_person_slots
      };
    });
  }

  /**
   * 规模列数据源(2026-09-22 用户真实人力排序表借鉴): 每项目最新一条评估
   * (project_estimations)换算 KLOC 与人月。只读呈现,评估仍在详情页做——
   * 计算同权,呈现分流。
   */
  private async attachEstimationSummaries(projects: any[]): Promise<void> {
    const ids = projects.map((p: any) => p.id);
    if (ids.length === 0) return;
    const rows = await this.db('project_estimations')
      .whereIn('project_id', ids)
      .orderBy('id')
      .select('project_id', 'estimated_loc', 'loc_rate_per_pm', 'estimated_pm');
    const latest = new Map<string, any>();
    for (const row of rows) latest.set(row.project_id, row); // id 升序遍历,后者覆盖=id 最大=最新
    const round2 = (n: number) => Math.round(n * 100) / 100;
    for (const p of projects) {
      const e = latest.get(p.id);
      if (!e || !Number.isFinite(Number(e.estimated_loc))) {
        p.estimation_summary = null;
        continue;
      }
      const loc = Number(e.estimated_loc);
      const rate = Number(e.loc_rate_per_pm) || 500;
      // pm: 手动覆盖优先(2026-09-23 裁决"换算给默认,手动可覆盖"),NULL=换算
      const pmOverride = e.estimated_pm != null ? Number(e.estimated_pm) : null;
      p.estimation_summary = {
        kloc: round2(loc / 1000),
        pm: pmOverride ?? round2(loc / rate),
        pm_overridden: pmOverride != null
      };
    }
  }

  /**
   * 看板规划数据源(BOARD_REDESIGN_2026-09-23 §9): 迭代挂接/设计粗估分量/
   * SE·MDE 分配/开发主投入——批量为列表页挂载。分配读 assignments_view
   * (场景感知,与人力汇总同源);主投入标记在场景分配表(063c)。
   */
  private async attachBoardPlanning(projects: any[], scenarioId: string): Promise<void> {
    const ids = projects.map((p: any) => p.id);
    if (ids.length === 0) return;

    const iterRows = await this.db('projects as p')
      .leftJoin('iterations as i', 'p.iteration_id', 'i.id')
      .whereIn('p.id', ids)
      .select('p.id as pid', 'i.id as iter_id', 'i.name as iter_name',
              'i.start_date as iter_start', 'i.end_date as iter_end');
    const iterBy = new Map(iterRows.map((r: any) => [r.pid, r]));

    const deRows = await this.db('project_design_estimations')
      .whereIn('project_id', ids).orderBy('id')
      .select('project_id', 'se_estimate_pm', 'mde_estimate_pm');
    const deBy = new Map<string, any>();
    for (const r of deRows) deBy.set(r.project_id, r); // id 升序遍历,后者=id 最大=最新(与写入口径一致)

    const roleRows = await effectiveAssignments(this.db, scenarioId)
      .join('roles as r', 'av.role_id', 'r.id')
      .join('people as pe', 'av.person_id', 'pe.id')
      .whereIn('av.project_id', ids)
      .where('av.status', 'active')
      .whereIn('r.name', ['SE', 'MDE'])
      .orderBy('av.id')
      .select('av.id as av_id', 'av.project_id', 'r.name as role_name', 'pe.name as person_name',
              'av.allocation_percentage', 'av.start_date', 'av.end_date');
    const seBy = new Map<string, any>();
    const mdeBy = new Map<string, any>();
    for (const r of roleRows) {
      (r.role_name === 'SE' ? seBy : mdeBy).set(r.project_id, {
        id: r.av_id,
        person_name: r.person_name,
        allocation_pct: Number(r.allocation_percentage ?? 0),
        start_date: r.start_date ?? null,
        end_date: r.end_date ?? null
      });
    }

    // 实名投入（主投入）只在场景切片里取；id 保持场景表的数值 id，前端按它撤出。
    const primaryRows = await activeAssignmentsInScenario(this.db, scenarioId)
      .join('people as pe', 'spa.person_id', 'pe.id')
      .join('roles as r', 'spa.role_id', 'r.id')
      .whereIn('spa.project_id', ids)
      .where('spa.is_primary', 1)
      .orderBy('spa.id')
      .select('spa.id as spa_id', 'spa.project_id', 'pe.name as person_name', 'r.name as role_name',
              'spa.allocation_percentage', 'spa.start_date', 'spa.end_date');
    const primaryBy = new Map(primaryRows.map((r: any) => [r.project_id, r]));

    for (const p of projects) {
      const it: any = iterBy.get(p.id);
      p.iteration = it?.iter_id
        ? { id: it.iter_id, name: it.iter_name, start_date: it.iter_start, end_date: it.iter_end }
        : null;
      const de: any = deBy.get(p.id);
      p.design_estimates = de
        ? { se: de.se_estimate_pm ?? null, mde: de.mde_estimate_pm ?? null }
        : null;
      p.se_assignment = seBy.get(p.id) ?? null;
      p.mde_assignment = mdeBy.get(p.id) ?? null;
      const pr: any = primaryBy.get(p.id);
      // 告警推导用的行内事实(告警计算不回表)
      p.iter_start_date = it?.iter_start ?? null;
      p.iter_end_date = it?.iter_end ?? null;
      p.primary_dev_name = pr?.person_name ?? null;
      p.primary_dev_end = pr?.end_date ?? null;
      p.mde_person_name = mdeBy.get(p.id)?.person_name ?? null;
      p.se_estimate_pm = de?.se_estimate_pm ?? null;
      p.se_pct = seBy.get(p.id)?.allocation_pct ?? null;
      p.primary_dev = pr
        ? { id: pr.spa_id, person_name: pr.person_name, role_name: pr.role_name,
            allocation_pct: Number(pr.allocation_percentage ?? 0),
            start_date: pr.start_date ?? null, end_date: pr.end_date ?? null }
        : null;
    }
  }

  /** SR→AR 一层父子: 父必须存在且自身无父(禁止 SR 套 SR),禁止自引用。
      返回错误文案或 null;调用方以 400 响应(语义错误不是服务器错误)。 */
  private async validateParent(projectId: string | null, parentId: string | null): Promise<string | null> {
    if (!parentId) return null;
    if (parentId && projectId && parentId === projectId) {
      return 'Project cannot be its own parent';
    }
    const parent = await this.db('projects').where('id', parentId).first();
    if (!parent) {
      return 'Parent project not found';
    }
    if (parent.parent_id) {
      return 'Only one level of decomposition is allowed (the parent is already an AR child)';
    }
    return null;
  }

  getAll = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const page = Math.max(parseInt(req.query.page as string, 10) || 1, 1);
    // Clamp per-request size — the demand board paginates in 500-row
    // pages, so 2000 is the protective ceiling (a single runaway
    // request must not drag the whole table).
    const limit = Math.min(parseInt(req.query.limit as string, 10) || 50, 2000);
    // 任务选择模式（工作台 v2 §13.1）：scope=demand 映射 include_in_demand=1，
    // scope=all 不加需求过滤；祖先补齐仍走 include_ancestors=1，跨页勾选由
    // 前端保存 selectedTaskIds，服务端只负责当前页。
    const selectionMode = req.query.selection === '1' || req.query.selection === 'true';
    const filters: Record<string, unknown> = {
      location_id: req.query.location_id,
      project_type_id: req.query.project_type_id,
      priority: req.query.priority,
      include_in_demand: req.query.include_in_demand,
      // 路线图/看板筛选(2026-10-13 全库审计: 客户端一直在发,服务端只认
      // 四个键静默丢弃其余,筛选框形同虚设)
      owner_id: req.query.owner_id,
      lifecycle_state: req.query.lifecycle_state
    };
    if (selectionMode) {
      // scope 是选择模式的唯一需求过滤真源：demand=收窄，其余（含缺省）=全量，
      // 原始 include_in_demand 参数不再直通（防旧调用方残留参数静默收窄"全量"）
      filters.include_in_demand = req.query.scope === 'demand' ? '1' : undefined;
    }

    const result = await this.executeQuery(async () => {
      let query = this.db('projects')
        .leftJoin('locations', 'projects.location_id', 'locations.id')
        .leftJoin('project_types', 'projects.project_type_id', 'project_types.id')
        .leftJoin('project_sub_types', 'projects.project_sub_type_id', 'project_sub_types.id')
        .leftJoin('people as owner', 'projects.owner_id', 'owner.id')
        .leftJoin('project_phases as current_phase', 'projects.current_phase_id', 'current_phase.id')
        .select(
          'projects.id',
        'projects.seq_number',
        'projects.iteration_id',
          'projects.name',
          'projects.description',
          'projects.priority',
          'projects.project_type_id',
          'projects.project_sub_type_id',
          'projects.location_id',
          'projects.owner_id',
          'projects.current_phase_id',
          'projects.aspiration_start',
          'projects.aspiration_finish',
          'projects.include_in_demand',
          'projects.data_restrictions',
          'projects.external_id',
          'projects.lifecycle_state',
          'projects.external_number',
          'projects.product_version',
          'projects.release_version',
          'projects.component',
          'projects.component_id',
          'projects.parent_id',
          this.db.raw('(SELECT COUNT(*) FROM projects child WHERE child.parent_id = projects.id) as child_count'),
          'projects.iteration_label',
          'projects.created_at',
          'projects.updated_at',
          'locations.name as location_name',
          'project_types.name as project_type_name',
          this.db.raw('COALESCE(project_sub_types.color_code, project_types.color_code) as project_type_color_code'),
          'project_sub_types.name as project_sub_type_name',
          'owner.name as owner_name',
          'current_phase.name as current_phase_name',
          // Calculate start_date and end_date from project phases timeline
          this.db.raw(`(
            SELECT MIN(start_date)
            FROM project_phases_timeline
            WHERE project_id = projects.id
          ) as start_date`),
          this.db.raw(`(
            SELECT MAX(end_date)
            FROM project_phases_timeline
            WHERE project_id = projects.id
          ) as end_date`),
          // Design deadline = 设计 phase timeline end date (lifecycle banner)
          this.db.raw(`(
            SELECT ppt.end_date FROM project_phases_timeline ppt
            JOIN project_phases pp ON ppt.phase_id = pp.id
            WHERE ppt.project_id = projects.id AND pp.name = '设计'
            ORDER BY ppt.end_date ASC LIMIT 1
          ) as design_deadline`)
        );

      // Lifecycle state filter: 'none' selects standing items without a lifecycle
      if (req.query.lifecycle_state !== undefined && req.query.lifecycle_state !== '') {
        if (req.query.lifecycle_state === 'none') {
          query.whereNull('projects.lifecycle_state');
        } else {
          query.where('projects.lifecycle_state', req.query.lifecycle_state);
        }
      }

      // Apply filters manually to avoid ambiguous column names
      Object.entries(filters).forEach(([key, value]) => {
        if (value !== undefined && value !== null && value !== '') {
          if (key === 'project_type_id') {
            query.where('projects.project_type_id', value);
          } else if (key === 'location_id') {
            query.where('projects.location_id', value);
          } else if (typeof value === 'string' && value.includes('%')) {
            query.where(`projects.${key}`, 'like', value);
          } else {
            query.where(`projects.${key}`, value);
          }
        }
      });

      // 搜索: 名称模糊匹配(走 filters 等值通道会变成全名等值,单独处理)
      if (req.query.search) {
        query.where('projects.name', 'like', `%${req.query.search}%`);
      }

      // Tag filter: ?tag_id=<id> — tags are pure classification (no calc
      // semantics); the [预留] prefix convention has been retired
      if (req.query.tag_id) {
        query.whereExists((sub: any) => {
          sub.select('*')
            .from('project_tags as pt')
            .whereRaw('pt.project_id = projects.id')
            .where('pt.tag_id', req.query.tag_id);
        });
      }

      // 选择模式树序：父行与其子行同键（COALESCE(parent_id,id)）聚簇、父行
      // 在前、名次排序稳定——平铺分页也能按层级阅读，翻页不抖动。
      if (selectionMode) {
        query = query.orderByRaw(
          'COALESCE(projects.parent_id, projects.id), CASE WHEN projects.parent_id IS NULL THEN 0 ELSE 1 END, projects.name, projects.id'
        );
      }

      // Count with the same filters as the list (cloned before pagination)
      const countQuery = query.clone().clearSelect().clearOrder();
      query = this.paginate(query, page, limit);

      const projects = await query;
      const pageIds = projects.map((p: any) => p.id);
      const pageIdSet = new Set(pageIds);
      const slim = req.query.slim === '1' || req.query.slim === 'true' || selectionMode;
      // 场景在装配阶段就要用到：看板的人力汇总 / SE·MDE / 主投入都按请求场景切片
      const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);

      // 任务挑选器（人员工作负载页）用：搜索命中项 + 祖先路径。祖先按
      // parent_id 逐层补齐（不依赖 LIMIT，也不受 2000 行看板上限影响），
      // 前端才能把命中节点放回树上而不丢父级。
      const includeAncestors = req.query.include_ancestors === '1' || req.query.include_ancestors === 'true';
      const ancestorIds = new Set<string>();
      if (includeAncestors && projects.length > 0) {
        const visited = new Set<string>();
        let frontier: string[] = projects.map((p: any) => p.parent_id).filter(Boolean);
        while (frontier.length > 0) {
          const ids = [...new Set<string>(frontier)].filter((id) => !visited.has(id));
          if (ids.length === 0) break;
          ids.forEach((id) => visited.add(id));
          const parents = await this.db('projects')
            .whereIn('id', ids)
            .select('id', 'parent_id');
          for (const parent of parents) {
            if (!pageIdSet.has(parent.id)) ancestorIds.add(parent.id);
          }
          frontier = parents.map((p: any) => p.parent_id).filter(Boolean);
        }
      }

      if (slim) {
        for (const project of projects) {
          project.tags = [];
          project.lifecycle_warnings = [];
        }
      } else {
        // Attach tags (id/name/color) to each project row
        const tagRows = pageIds.length
          ? await this.db('project_tags as pt')
              .join('tags', 'pt.tag_id', 'tags.id')
              .whereIn('pt.project_id', pageIds)
              .select('pt.project_id', 'tags.id', 'tags.name', 'tags.color')
          : [];
        const tagsByProject = new Map<string, any[]>();
        for (const row of tagRows) {
          const list = tagsByProject.get(row.project_id) ?? [];
          list.push({ id: row.id, name: row.name, color: row.color });
          tagsByProject.set(row.project_id, list);
        }

        // Advisory lifecycle warnings (状态告警) + 人力汇总 — batched for the page
        const lifecycleService = new LifecycleService(this.db);
        const warningsByProject = await lifecycleService.computeWarningsForProjects(projects);
        await this.attachStaffingSummaries(projects, scenarioId);
        await this.attachEstimationSummaries(projects);
        await this.attachBoardPlanning(projects, scenarioId);

        for (const project of projects) {
          project.tags = tagsByProject.get(project.id) ?? [];
          project.lifecycle_warnings = warningsByProject.get(project.id) ?? [];
        }
      }

      let data = projects;
      if (ancestorIds.size > 0) {
        const ancestors = await this.db('projects')
          .leftJoin('project_types', 'projects.project_type_id', 'project_types.id')
          .leftJoin('project_sub_types', 'projects.project_sub_type_id', 'project_sub_types.id')
          .whereIn('projects.id', [...ancestorIds])
          .select(
            'projects.id',
            'projects.name',
            'projects.parent_id',
            'projects.priority',
            this.db.raw('(SELECT COUNT(*) FROM projects child WHERE child.parent_id = projects.id) as child_count'),
            'projects.lifecycle_state',
            'projects.project_type_id',
            'projects.project_sub_type_id',
            'project_types.name as project_type_name',
            'project_sub_types.name as project_sub_type_name',
            'projects.aspiration_start',
            'projects.aspiration_finish'
          )
          .orderBy('projects.name');
        data = [
          ...projects,
          ...ancestors.map((row: any) => ({
            ...row,
            is_ancestor: true,
            tags: [],
            lifecycle_warnings: []
          }))
        ];
      }

      const total = await countQuery.count('* as count').first();
      const totalCount = Number(total?.count) || 0;

      // 选择模式行投影（§13.1）：裁列 + 角色需求/分配摘要/槽位，按请求场景
      if (selectionMode) {
        data = await this.buildSelectionRows(data, scenarioId);
      }

      return {
        data,
        pagination: {
          page,
          limit,
          total: totalCount,
          totalPages: Math.ceil(totalCount / limit),
          has_more: page * limit < totalCount
        }
      };
    }, req, res, 'Failed to fetch projects');

    if (result) {
      this.sendPaginatedResponse(req, res, result.data, result.pagination.total, result.pagination.page, result.pagination.limit, {
        has_more: result.pagination.has_more
      });
    }
  })

  /**
   * Board feed (P7, slim projection for the virtualized demand board):
   * the whole table in ONE request, restricted to the board's audited
   * field set (every column cell + tree/filter/category inputs). The
   * heavy text columns (description/data_restrictions/dates/…) and the
   * full detail payload stay on getById. Shares /:id route position —
   * must be mounted before it.
   */
  boardFeed = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const result = await this.executeQuery(async () => {
      const query = this.db('projects')
        .leftJoin('project_types', 'projects.project_type_id', 'project_types.id')
        .leftJoin('project_sub_types', 'projects.project_sub_type_id', 'project_sub_types.id')
        .leftJoin('people as owner', 'projects.owner_id', 'owner.id')
        .select(
          'projects.id',
          'projects.name',
          'projects.seq_number',
          'projects.external_number',
          'projects.priority',
          'projects.parent_id',
          'projects.project_type_id',
          'project_types.name as project_type_name',
          'project_types.color_code as project_type_color_code',
          'project_sub_types.name as project_sub_type_name',
          'projects.component_id',
          'projects.component',
          'projects.lifecycle_state',
          'projects.product_version',
          'projects.release_version',
          'projects.iteration_id',
          'projects.owner_id',
          'owner.name as owner_name'
        )
        .limit(2000);

      if (req.query.lifecycle_state) {
        if (req.query.lifecycle_state === 'none') {
          query.whereNull('projects.lifecycle_state');
        } else {
          query.where('projects.lifecycle_state', req.query.lifecycle_state);
        }
      }

      const projects = await query;

      // I02g：排期逾期行级标志（与 Dashboard 共用原语/参考日；iid=0、终态、
      // NULL 生命周期、无阶段均不命中）。行上同时带计划完成日与逾期天数（I33）
      const overdueReferenceDate = resolveOverdueReferenceDate(
        req.query.reference_date as string | undefined
      );
      const overdueByProject = new Map(
        (await overdueProjects(this.db, overdueReferenceDate)).map((row) => [row.project_id, row])
      );

      // Same assembly chain as getAll (board cells depend on these)
      const pageIds = projects.map((p: any) => p.id);
      const tagRows = pageIds.length
        ? await this.db('project_tags as pt')
            .join('tags', 'pt.tag_id', 'tags.id')
            .whereIn('pt.project_id', pageIds)
            .select('pt.project_id', 'tags.id', 'tags.name', 'tags.color')
        : [];
      const tagsByProject = new Map<string, any[]>();
      for (const row of tagRows) {
        const list = tagsByProject.get(row.project_id) ?? [];
        list.push({ id: row.id, name: row.name, color: row.color });
        tagsByProject.set(row.project_id, list);
      }
      const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
      const lifecycleService = new LifecycleService(this.db);
      const warningsByProject = await lifecycleService.computeWarningsForProjects(projects);
      await this.attachStaffingSummaries(projects, scenarioId);
      await this.attachEstimationSummaries(projects);
      await this.attachBoardPlanning(projects, scenarioId);
      // U15 有冲突视图: 消费 person_utilization_view 统一判档(相对可用率),
      // 超载人员的活跃分配所涉项目置位——前端只组织不重算
      // I33: 标志与明细出自同一次计算，并跟着请求头里的场景走（与人员页同源同场景）
      const conflicts = await computeProjectConflicts(this.db, scenarioId);
      for (const project of projects) {
        project.tags = tagsByProject.get(project.id) ?? [];
        project.lifecycle_warnings = warningsByProject.get(project.id) ?? [];
        const conflictPeople = conflicts.get(String(project.id));
        project.has_conflict = conflictPeople !== undefined;
        project.conflict_people = conflictPeople ?? [];
        const overdue = overdueByProject.get(String(project.id));
        project.is_overdue = overdue !== undefined;
        if (overdue) {
          project.planned_finish = overdue.planned_finish;
          project.overdue_days = overdueDays(overdue.planned_finish, overdueReferenceDate);
          // 参照日随行下发：页面从首页告警带着历史参考日进来时，界面要写出"截至哪天"
          project.overdue_reference_date = overdueReferenceDate;
        }
      }

      return {
        data: projects,
        total: projects.length,
        overdue_total: overdueByProject.size,
        overdue_reference_date: overdueReferenceDate
      };
    }, req, res, 'Failed to fetch board feed');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  getById = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id } = req.params;

    const result = await this.executeQuery(async () => {
      const project = await this.db('projects')
        .leftJoin('locations', 'projects.location_id', 'locations.id')
        .leftJoin('project_types', 'projects.project_type_id', 'project_types.id')
        .leftJoin('project_sub_types', 'projects.project_sub_type_id', 'project_sub_types.id')
        .leftJoin('people as owner', 'projects.owner_id', 'owner.id')
        .leftJoin('project_phases as current_phase', 'projects.current_phase_id', 'current_phase.id')
        .select(
          'projects.id',
        'projects.seq_number',
        'projects.iteration_id',
          'projects.name',
          'projects.description',
          'projects.priority',
          'projects.project_type_id',
          'projects.project_sub_type_id',
          'projects.location_id',
          'projects.owner_id',
          'projects.current_phase_id',
          'projects.aspiration_start',
          'projects.aspiration_finish',
          'projects.include_in_demand',
          'projects.data_restrictions',
          'projects.external_id',
          'projects.lifecycle_state',
          'projects.external_number',
          'projects.product_version',
          'projects.release_version',
          'projects.component',
          'projects.component_id',
          'projects.parent_id',
          this.db.raw('(SELECT COUNT(*) FROM projects child WHERE child.parent_id = projects.id) as child_count'),
          'projects.iteration_label',
          'projects.created_at',
          'projects.updated_at',
          'locations.name as location_name',
          'project_types.name as project_type_name',
          this.db.raw('COALESCE(project_sub_types.color_code, project_types.color_code) as project_type_color_code'),
          'project_sub_types.name as project_sub_type_name',
          'owner.name as owner_name',
          'current_phase.name as current_phase_name',
          // Calculate start_date and end_date from project phases timeline
          this.db.raw(`(
            SELECT MIN(start_date)
            FROM project_phases_timeline
            WHERE project_id = projects.id
          ) as start_date`),
          this.db.raw(`(
            SELECT MAX(end_date)
            FROM project_phases_timeline
            WHERE project_id = projects.id
          ) as end_date`),
          // Design deadline = 设计 phase timeline end date (lifecycle banner)
          this.db.raw(`(
            SELECT ppt.end_date FROM project_phases_timeline ppt
            JOIN project_phases pp ON ppt.phase_id = pp.id
            WHERE ppt.project_id = projects.id AND pp.name = '设计'
            ORDER BY ppt.end_date ASC LIMIT 1
          ) as design_deadline`)
        )
        .where('projects.id', id)
        .first();

      if (!project) {
        this.handleNotFound(req, res, 'Project');
        return null;
      }

      // Attach tags (consistent with the list endpoint)
      project.tags = await this.db('project_tags as pt')
        .join('tags', 'pt.tag_id', 'tags.id')
        .where('pt.project_id', id)
        .select('tags.id', 'tags.name', 'tags.color');

      // Get phases timeline
      const phases = await this.db('project_phases_timeline')
        .join('project_phases', 'project_phases_timeline.phase_id', 'project_phases.id')
        .select(
          'project_phases_timeline.*',
          'project_phases.name as phase_name',
          'project_phases.description as phase_description'
        )
        .where('project_phases_timeline.project_id', id)
        .orderBy('project_phases_timeline.start_date');

      // Get assignments — from assignments_view so scenario-written rows and
      // pause status are included (both base and active-scenario rows)
      const assignments = await this.db('assignments_view as av')
        .join('people', 'av.person_id', 'people.id')
        .join('roles', 'av.role_id', 'roles.id')
        .select(
          'av.*',
          'people.name as person_name',
          'roles.name as role_name'
        )
        .where('av.project_id', id)
        .orderBy('av.computed_start_date');

      // Get pool demands (role-side quantity demand without named persons)
      const pool_demands = await this.db('project_pool_demands as pmd')
        .leftJoin('roles as r', 'pmd.role_id', 'r.id')
        .where('pmd.project_id', id)
        .orderBy('pmd.created_at', 'desc')
        .select('pmd.*', 'r.name as role_name');

      // Get planners
      const planners = await this.db('project_planners')
        .join('people', 'project_planners.person_id', 'people.id')
        .select(
          'project_planners.*',
          'people.name as person_name'
        )
        .where('project_planners.project_id', id)
        .orderBy('project_planners.is_primary_planner', 'desc');

      // Advisory lifecycle warnings (状态告警) + 人力汇总
      const lifecycleService = new LifecycleService(this.db);
      const scenarioId = resolveScenarioId(req.headers['x-scenario-id']);
      const lifecycle_warnings = project.lifecycle_state != null
        ? await lifecycleService.computeWarnings(id)
        : [];
      const projectForSummary = [project];
      await this.attachStaffingSummaries(projectForSummary, scenarioId);
      await this.attachEstimationSummaries(projectForSummary);
      await this.attachBoardPlanning(projectForSummary, scenarioId);

      return {
        ...project,
        phases,
        assignments,
        pool_demands,
        planners,
        lifecycle_warnings,
        staffing_summary: projectForSummary[0].staffing_summary
      };
    }, req, res, 'Failed to fetch project');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  create = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const projectData = req.body;

    const result = await this.executeQuery(async () => {
      // Validate project type and sub-type relationship
      await validateProjectSubType(this.db, projectData.project_type_id, projectData.project_sub_type_id);
      // SR→AR 分解: 新建即挂父(仅一层)
      if (projectData.parent_id) {
        const parentErr = await this.validateParent(null, projectData.parent_id);
        if (parentErr) {
          res.status(400).json({ error: 'Validation error', message: parentErr });
          return null;
        }
      }

      // Generate ID for SQLite compatibility
      const projectId = projectData.id || `project-${Date.now()}-${Math.random().toString(36).substr(2, 9)}`;

      // tag_ids is a junction-table payload, not a projects column
      const tagIds: Array<number | string> = Array.isArray(projectData.tag_ids) ? projectData.tag_ids : [];
      // 白名单制(2026-10-13 全库审计 E1 根治): 只收真实列的客户端可写集,
      // 状态机字段/身份列/未知键一律丢弃并告警;tag_ids 在此之前已另行解析
      const sanitizedData = this.pickWritable(projectData, true);
      // parent_id 补入归一名单(2026-10-13 审计: '' 原先跳过校验直插字面空串)
      const nullableForeignKeys = ['owner_id', 'project_sub_type_id', 'current_phase_id', 'location_id', 'component_id', 'parent_id'];

      nullableForeignKeys.forEach(field => {
        if (sanitizedData[field] === '') {
          sanitizedData[field] = null;
        }
      });

      // 迭代挂接存在性校验(四口径统一 1/4,2026-10-13 全库审计): create 原先
      // 不校验任意字符串直插,而 update/batch-update 均校验;'' 归一为 null
      if ('iteration_id' in sanitizedData) {
        const iterId = sanitizedData.iteration_id || null;
        if (iterId) {
          const it = await this.db('iterations').where({ id: iterId }).first();
          if (!it) {
            res.status(400).json({ error: 'Validation error', message: 'Iteration not found' });
            return null;
          }
        }
        sanitizedData.iteration_id = iterId;
      }

      const projectTypeId = sanitizedData.project_sub_type_id ?
        (await this.db('project_sub_types').where('id', sanitizedData.project_sub_type_id).first())?.project_type_id :
        sanitizedData.project_type_id;

      // Trackable item types enter the lifecycle at 待RAT; standing types
      // (问题单支持/项目事务) have no lifecycle (NULL)
      const typeName = projectTypeId
        ? (await this.db('project_types').where('id', projectTypeId).first())?.name
        : null;
      const lifecycleEnabled = ['需求交付', '零星事项'].includes(typeName);

      // 四段写入同事务(2026-10-13 全库审计): 项目+生命周期事件+标签+阶段继承,
      // 任一失败整体回滚——不再留僵尸项目/丢整组标签
      await this.db.transaction(async (trx: any) => {
        // 引用码序号: max+1(单用户无并发竞争;唯一索引兜底拒绝重复)
        const maxRow = await trx('projects').max('seq_number as maxSeq').first();
        const nextSeq = Number(maxRow?.maxSeq ?? 0) + 1;

        const projectToInsert: Record<string, any> = {
          id: projectId,
          seq_number: nextSeq,
          ...sanitizedData,
          project_type_id: projectTypeId,
          lifecycle_state: lifecycleEnabled ? 'pending_rat' : null,
          created_at: new Date(),
          updated_at: new Date()
        };

        await trx('projects').insert(projectToInsert);

        if (lifecycleEnabled) {
          await trx('project_lifecycle_events').insert({
            project_id: projectId,
            from_state: null,
            to_state: 'pending_rat',
            note: 'auto: project created',
            actor: req.user?.id ?? null
          });
        }

        // Apply tags
        if (tagIds.length > 0) {
          await trx('project_tags').insert(
            tagIds.map((tagId) => ({ project_id: projectId, tag_id: tagId }))
          );
        }

        // Auto-inherit phases from project type
        await inheritProjectPhases(this.db, projectId, projectTypeId, trx);
      });
      
      // Fetch the created project
      const project = await this.db('projects').where('id', projectId).first();

      // Log audit event for project creation
      if (project) {
        await (req as any).logAuditEvent?.('projects', project.id, 'CREATE', undefined, project);
        this.logBusinessOperation(req, 'CREATE', 'project', project.id, {
          projectName: project.name,
          projectType: projectData.project_type_id
        });
      }

      return project;
    }, req, res, 'Failed to create project');

    if (result) {
      this.sendSuccess(req, res, result, 'Project created successfully');
    }
  })

  update = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id } = req.params;
    const updateData = req.body;

    const result = await this.executeQuery(async () => {
      // Get current project to track timeline changes
      const currentProject = await this.db('projects').where('id', id).first();
      // 存在性前置(2026-10-13 全库审计#9): 原先子表写入后才 404——不存在 id
      // 带标签/评估载荷会先落子表撞 FK 变 500
      if (!currentProject) {
        this.handleNotFound(req, res, 'Project');
        return null;
      }

      // Validate project type and sub-type relationship
      if (updateData.project_type_id || updateData.project_sub_type_id) {
        const typeId = updateData.project_type_id || currentProject?.project_type_id;
        const subTypeId = updateData.project_sub_type_id || currentProject?.project_sub_type_id;
        
        await validateProjectSubType(this.db, typeId, subTypeId);
      }

      // tag_ids is a junction-table payload, not a projects column
      const tagIdsProvided = Array.isArray(updateData.tag_ids);
      const tagIds: Array<number | string> = tagIdsProvided ? updateData.tag_ids : [];
      // 白名单制(2026-10-13 E1 根治,与 create 同一可写集——id 除外):
      // 身份列(id/seq_number/时间戳)与状态机独管字段不再靠逐条 delete 围栏
      const sanitizedData = this.pickWritable(updateData, false);

      // 迭代挂接(事实字段,设计 §0.6): 值必须存在于迭代表(空=解除挂接);
      // 有子行的 SR 其迭代列是子行聚合只读窗——不变量与 batch-update 共用
      // 同一原语 idsWithChildren(2026-10-11 审视#3: 原先单条放行批量拒绝,
      // 同一脏数据两个口径,任意客户端可直接写出批量拒绝的脏值)
      if ('iteration_id' in sanitizedData) {
        const iterId = sanitizedData.iteration_id || null;
        // 有子行的 SR 其迭代列是子行聚合只读窗(四口径统一 2/4,2026-10-13
        // 全库审计: 原先仅拦"设置",null 清挂放行——与 batch 的整行跳过口径不一)
        if ((await this.idsWithChildren([id])).has(id)) {
          res.status(400).json({
            error: 'Validation error',
            message: 'Iteration cannot be set or cleared on a requirement with child items (aggregate is read-only)'
          });
          return null;
        }
        if (iterId) {
          const it = await this.db('iterations').where({ id: iterId }).first();
          if (!it) {
            res.status(400).json({ error: 'Validation error', message: 'Iteration not found' });
            return null;
          }
        }
        sanitizedData.iteration_id = iterId;
      }
      // 需求编号(2026-11-25 用户裁决): 去空白,空白即清空。已启动的需求可以改成别的编号、
      // 不能清空——与 LifecycleService.updateFields 同一口径(两个写入口不得一个放行一个拒绝)
      if ('external_number' in sanitizedData) {
        const nextNumber = String(sanitizedData.external_number ?? '').trim() || null;
        if (nextNumber === null && currentProject.lifecycle_state === 'in_iteration') {
          res.status(409).json({
            error: 'Conflict',
            // 与 LifecycleService.updateFields 的拒绝句一字不差: 客户端按整句精确匹配翻译
            message: 'a started requirement must keep its requirement number'
          });
          return null;
        }
        sanitizedData.external_number = nextNumber;
      }
      // se/mde 粗估分量: 看板就地编辑走 update 端点,服务端映射到最新设计
      // 粗估记录(无则创建,总量=分量和;实施日志 D3/D5)——非列载荷,从原始
      // body 读(白名单 pick 已自然丢弃,不再需要 delete)
      const seEst = updateData.se_estimate_pm;
      const mdeEst = updateData.mde_estimate_pm;
      // 代码规模(kloc)/人月覆盖(estimated_pm): 看板就地编辑映射到最新 LOC
      // 评估记录(2026-09-23 裁决: 换算给默认,手动可覆盖,改规模不重置覆盖)
      const klocIn = updateData.estimated_kloc;
      const pmOverride = updateData.estimated_pm;

      // Lifecycle fields are owned by the state machine endpoints only
      // (POST /projects/:id/lifecycle/*) — never by the generic update.
      // external_number 例外: 2026-09-22 起允许就地编辑(需求台 AR 号内联),
      // lifecycle 端点的 RAT 回填语义不变。
      // (身份列/lifecycle_state/iteration_label 等已由上方 pickWritable 白名单
      //  拦截,2026-10-13 E1 根治——原先的逐条 delete 围栏退役)
      if (sanitizedData.parent_id !== undefined) {
        const parentErr = await this.validateParent(id, sanitizedData.parent_id);
        if (parentErr) {
          res.status(400).json({ error: 'Validation error', message: parentErr });
          return null;
        }
      }

      // Sanitize foreign key fields - convert empty strings to null
      // parent_id 补入归一名单(2026-10-13 审计: '' 原先跳过校验直插字面空串)
      const nullableForeignKeys = ['owner_id', 'project_sub_type_id', 'current_phase_id', 'location_id', 'component_id', 'parent_id'];
      
      nullableForeignKeys.forEach(field => {
        if (sanitizedData[field] === '') {
          sanitizedData[field] = null;
        }
      });

      // D22（I02a 交付评审 P2-3 裁决 b）：project 模式分配的 computed 依赖
      // aspiration 起止；清空或只填一半会让刷新按严格口径跳过，旧窗口继续
      // 计入利用率/缺口。存在 project 模式行时拒绝（409），用户须先改分配。
      // 不过滤 change_type='removed'：当前读侧 effectiveAssignments 未过滤
      // 墓碑，removed 行仍可能参与容量口径（NIT-6 同口径）。
      const aspirationTouched =
        'aspiration_start' in sanitizedData || 'aspiration_finish' in sanitizedData;
      if (aspirationTouched) {
        const nextStart =
          'aspiration_start' in sanitizedData
            ? sanitizedData.aspiration_start
            : currentProject.aspiration_start;
        const nextFinish =
          'aspiration_finish' in sanitizedData
            ? sanitizedData.aspiration_finish
            : currentProject.aspiration_finish;
        if (!nextStart || !nextFinish) {
          const dependents = await this.db('scenario_project_assignments')
            .where({ project_id: id, assignment_date_mode: 'project' })
            .count('* as count')
            .first();
          const dependentCount = Number(dependents?.count ?? 0);
          if (dependentCount > 0) {
            res.status(409).json({
              error: 'Conflict',
              message: `Cannot clear project dates: ${dependentCount} project-aligned assignment(s) depend on the aspiration window; change their date mode or delete them first`,
              references: { project_mode_assignments: dependentCount },
            });
            return null;
          }
        }
      }

      // 五段写入同事务(2026-10-13 全库审计): 主表+两类评估+标签先删后插,
      // 任一失败整体回滚(标签段原先 del 后 insert 失败即丢整组标签)
      // I02a/D18：aspiration 日期变化时同事务刷新 project 模式分配的 computed
      let assignmentChanges: AssignmentDateChange[] = [];
      const aspirationChanged =
        !!currentProject &&
        ((updateData.aspiration_start !== undefined &&
          String(updateData.aspiration_start ?? '') !== String(currentProject.aspiration_start ?? '')) ||
          (updateData.aspiration_finish !== undefined &&
            String(updateData.aspiration_finish ?? '') !== String(currentProject.aspiration_finish ?? '')));

      await this.db.transaction(async (trx: any) => {
        await trx('projects')
          .where('id', id)
          .update({
            ...sanitizedData,
            updated_at: new Date()
          });

        if (aspirationChanged) {
          assignmentChanges = await new AssignmentRecalculationService(this.db)
            .recalculateForProjectDateChange(id, { trx });
        }

        // 设计粗估分量落最新记录(D3): 有分量入参时写
        if (seEst !== undefined || mdeEst !== undefined) {
          const latest = await trx('project_design_estimations')
            .where({ project_id: id }).orderBy('id', 'desc').first(); // id 最大=最新(与读取口径一致)
          const nextSe = seEst !== undefined ? (Number(seEst) || null) : undefined;
          const nextMde = mdeEst !== undefined ? (Number(mdeEst) || null) : undefined;
          if (latest) {
            await trx('project_design_estimations').where({ id: latest.id }).update({
              ...(nextSe !== undefined ? { se_estimate_pm: nextSe } : {}),
              ...(nextMde !== undefined ? { mde_estimate_pm: nextMde } : {}),
              updated_at: new Date()
            });
          } else {
            await trx('project_design_estimations').insert({
              project_id: id,
              estimated_design_pm: Number(nextSe ?? 0) + Number(nextMde ?? 0),
              se_estimate_pm: nextSe ?? null,
              mde_estimate_pm: nextMde ?? null
            });
          }
        }

        // 代码规模/人月覆盖: 映射到最新 LOC 评估记录(无则创建仅含该值的记录)
        if (klocIn !== undefined || pmOverride !== undefined) {
          const latest = await trx('project_estimations')
            .where({ project_id: id }).orderBy('id', 'desc').first(); // id 最大 = 最新(与读取口径一致)
          const patch: Record<string, any> = { updated_at: trx.fn.now() };
          // null = 清除自身值(SR 回退到子行聚合推导, 2026-09-29 用户裁决恢复默认计算)
          if (klocIn !== undefined) patch.estimated_loc = klocIn === null ? null : (Number(klocIn) || 0) * 1000;
          if (pmOverride !== undefined) patch.estimated_pm = pmOverride === null ? null : (Number(pmOverride) || null);
          if (latest) {
            await trx('project_estimations').where({ id: latest.id }).update(patch);
          } else {
            await trx('project_estimations').insert({
              project_id: id,
              estimated_loc: (Number(klocIn) || 0) * 1000,
              ...(pmOverride !== undefined ? { estimated_pm: Number(pmOverride) || null } : {})
            });
          }
        }

        // Replace the project's tag set when tag_ids was provided
        if (tagIdsProvided) {
          await trx('project_tags').where('project_id', id).del();
          if (tagIds.length > 0) {
            await trx('project_tags').insert(
              tagIds.map((tagId) => ({ project_id: id, tag_id: tagId }))
            );
          }
        }
      });

      // Fetch the updated project
      const project = await this.db('projects').where('id', id).first();

      if (!project) {
        this.handleNotFound(req, res, 'Project');
        return null;
      }

      // Send timeline change notifications if dates changed
      if (currentProject && (updateData.aspiration_start || updateData.aspiration_finish)) {
        try {
          const oldStart = currentProject.aspiration_start ? new Date(currentProject.aspiration_start) : null;
          const newStart = updateData.aspiration_start ? new Date(updateData.aspiration_start) : oldStart;
          const oldEnd = currentProject.aspiration_finish ? new Date(currentProject.aspiration_finish) : null;
          const newEnd = updateData.aspiration_finish ? new Date(updateData.aspiration_finish) : oldEnd;
          
          // Only send if dates actually changed
          if ((oldStart?.getTime() !== newStart?.getTime()) || (oldEnd?.getTime() !== newEnd?.getTime())) {
            await notificationScheduler.sendProjectTimelineNotification(
              id,
              oldStart,
              newStart,
              oldEnd,
              newEnd
            );
          }
        } catch (error) {
          req.logger.error('Failed to send project timeline notification', error, {
            projectId: id,
            userId: (req as any).user?.id
          });
        }
      }

      // Log audit event for project update
      if (project) {
        await (req as any).logAuditEvent?.('projects', id, 'UPDATE', currentProject, project);
        this.logBusinessOperation(req, 'UPDATE', 'project', id, {
          projectName: project.name,
          fieldsUpdated: Object.keys(updateData)
        });
      }

      // I02a：刷新产生的分配变更逐条审计（事务提交后）
      for (const change of assignmentChanges) {
        await (req as any).logAuditEvent?.(
          'scenario_project_assignments',
          change.assignment_id,
          'UPDATE',
          { computed_start_date: change.old.start, computed_end_date: change.old.end },
          { computed_start_date: change.new.start, computed_end_date: change.new.end },
          'recomputed from project aspiration'
        );
      }

      return project;
    }, req, res, 'Failed to update project');

    if (result) {
      this.sendSuccess(req, res, result, 'Project updated successfully');
    }
  })

  delete = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id } = req.params;

    const result = await this.executeQuery(async () => {
      // Get project data before deletion for audit
      const project = await this.db('projects').where('id', id).first();
      
      if (!project) {
        this.handleNotFound(req, res, 'Project');
        return null;
      }

      // SR→AR: 有子行的父(SR)不可直接删——先分解处理子行
      const childCount = await this.db('projects').where('parent_id', id).count('* as c').first();
      if (Number(childCount?.c ?? 0) > 0) {
        res.status(409).json({
          error: 'Conflict',
          message: `Project still has ${childCount.c} child items — delete or re-parent them first`
        });
        return null;
      }

      await this.db('projects')
        .where('id', id)
        .del();

      // Log audit event for project deletion
      await (req as any).logAuditEvent?.('projects', id, 'DELETE', project, undefined);
      this.logBusinessOperation(req, 'DELETE', 'project', id, {
        projectName: project.name
      });

      return { message: 'Project deleted successfully' };
    }, req, res, 'Failed to delete project');

    if (result) {
      this.sendSuccess(req, res, result, result.message);
    }
  })

  /** 目标行中"有子行"的 id 集合——SR 聚合只读不变量的共享原语:
   *  单条 update 拒绝写入,批量 update 跳过并计数(2026-10-11 审视#3 收敛,
   *  禁止不变量散落各端点各自为政)。 */
  private async idsWithChildren(ids: string[]): Promise<Set<string>> {
    const rows = await this.db('projects').whereIn('parent_id', ids).distinct('parent_id');
    return new Set(rows.map((r: any) => r.parent_id as string));
  }

  /** not-found 报错只列前 5 个 id——2000 上限批次下全列会生成 70KB+ 消息 */
  private notFoundMessage(missing: string[]): string {
    const shown = missing.slice(0, 5).join(', ');
    return `Projects not found: ${shown}${missing.length > 5 ? ` (and ${missing.length - 5} more)` : ''}`;
  }

  /**
   * 需求台批量删除 (2026-10-11): 展开后代闭包(勾 SR 必连子树), 叶子先删
   * (避 self-FK), 单事务全有或全无; ids 不存在 → 400 不删任何行。
   * 上限 2000(2026-10-11 审视#2): 历史压测数据集 1000 行,全选批量是主交互,
   * 500 上限会在规模增长时整条断掉——2000 给 2x 余量,分块由客户端做。
   */
  batchDelete = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const ids = req.body?.ids;
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 2000 || ids.some((v: unknown) => typeof v !== 'string')) {
      res.status(400).json({
        error: 'Validation error',
        message: 'ids must be a non-empty array of at most 2000 project ids'
      });
      return;
    }
    const uniqueIds = [...new Set(ids as string[])];

    const result = await this.executeQuery(async () => {
      const roots = await this.db('projects').whereIn('id', uniqueIds).select('id', 'name', 'parent_id');
      const found = new Set(roots.map((r: any) => r.id));
      const missing = uniqueIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        res.status(400).json({
          error: 'Validation error',
          message: this.notFoundMessage(missing)
        });
        return null;
      }

      // BFS 展开后代闭包,按层收集——层序倒序即"叶子先删"序
      const levels: any[][] = [roots];
      let frontier = roots.map((r: any) => r.id);
      const seen = new Set(found);
      while (frontier.length > 0) {
        const kids = await this.db('projects').whereIn('parent_id', frontier).select('id', 'name', 'parent_id');
        const fresh = kids.filter((k: any) => !seen.has(k.id));
        if (fresh.length === 0) break;
        fresh.forEach((k: any) => seen.add(k.id));
        levels.push(fresh);
        frontier = fresh.map((k: any) => k.id);
      }
      const closure = levels.flat();

      await this.db.transaction(async (trx: any) => {
        for (let depth = levels.length - 1; depth >= 0; depth--) {
          await trx('projects').whereIn('id', levels[depth].map((r: any) => r.id)).del();
        }
      });

      // 审计失败不回滚已提交的删除(与单删同语义),但记录告警
      try {
        await (req as any).logBulkAuditEvents?.(
          closure.map((row: any) => ({
            tableName: 'projects',
            recordId: row.id,
            action: 'DELETE' as const,
            oldValues: row,
            comment: 'batch-delete'
          }))
        );
      } catch (auditError) {
        logger.warn('batch-delete audit logging failed', { error: (auditError as Error).message });
      }
      this.logBusinessOperation(req, 'BATCH_DELETE', 'projects', uniqueIds.length.toString(), {
        deleted: closure.length,
        requested: uniqueIds.length
      });

      return {
        deleted: closure.length,
        items: closure.map((r: any) => ({ id: r.id, name: r.name }))
      };
    }, req, res, 'Failed to batch delete projects');

    if (result) {
      this.sendSuccess(req, res, result, `Deleted ${result.deleted} projects`);
    }
  })

  /**
   * 需求台批量字段更新 (2026-10-11): patch 白名单——状态机字段(lifecycle_state
   * 等)一律 400 拒绝; 标签为合并语义((现有 ∪ add) − remove,区别于单条 update
   * 的全量替换); 迭代跳过有子行的 SR 行(其迭代列是子行聚合只读窗),计入 skipped。
   */
  batchUpdate = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const ids = req.body?.ids;
    const patch = req.body?.patch ?? {};
    if (!Array.isArray(ids) || ids.length === 0 || ids.length > 2000 || ids.some((v: unknown) => typeof v !== 'string')) {
      res.status(400).json({
        error: 'Validation error',
        message: 'ids must be a non-empty array of at most 2000 project ids'
      });
      return;
    }

    const ALLOWED_PATCH_KEYS = ['product_version', 'release_version', 'priority', 'iteration_id', 'add_tag_ids', 'remove_tag_ids'];
    const unknownKeys = Object.keys(patch).filter((k) => !ALLOWED_PATCH_KEYS.includes(k));
    if (unknownKeys.length > 0) {
      res.status(400).json({
        error: 'Validation error',
        message: `Unsupported patch fields: ${unknownKeys.join(', ')}`
      });
      return;
    }
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Validation error', message: 'patch must not be empty' });
      return;
    }

    const scalarPatch: Record<string, any> = {};
    const normVersion = (v: unknown) => (v === null ? null : String(v ?? '').trim() || null);
    if ('product_version' in patch) scalarPatch.product_version = normVersion(patch.product_version);
    if ('release_version' in patch) scalarPatch.release_version = normVersion(patch.release_version);
    if ('priority' in patch) {
      const p = patch.priority;
      if (!Number.isInteger(p) || p < 1 || p > 5) {
        res.status(400).json({ error: 'Validation error', message: 'priority must be an integer between 1 and 5' });
        return;
      }
      scalarPatch.priority = p;
    }
    const hasIteration = 'iteration_id' in patch;
    if (hasIteration && patch.iteration_id !== null && typeof patch.iteration_id !== 'string') {
      res.status(400).json({ error: 'Validation error', message: 'iteration_id must be a string or null' });
      return;
    }
    if (hasIteration) scalarPatch.iteration_id = patch.iteration_id;
    const tagIdList = (v: unknown, field: string) => {
      if (v === undefined) return null;
      if (!Array.isArray(v) || v.some((t) => typeof t !== 'string' && typeof t !== 'number')) {
        res.status(400).json({ error: 'Validation error', message: `${field} must be an array of tag ids` });
        return undefined;
      }
      return v.map((t) => String(t));
    };
    let addTags = tagIdList(patch.add_tag_ids, 'add_tag_ids');
    if (addTags === undefined) return;
    let removeTags = tagIdList(patch.remove_tag_ids, 'remove_tag_ids');
    if (removeTags === undefined) return;
    // 双空标签数组=无操作补丁,按空补丁拒绝(审视#11: 原先 0 行变化却回
    // "已更新 N 项");单侧空数组合法(纯添加/纯移除)
    if (addTags !== null && removeTags !== null && addTags.length === 0 && removeTags.length === 0) {
      addTags = null;
      removeTags = null;
    }
    if (Object.keys(scalarPatch).length === 0 && addTags === null && removeTags === null) {
      res.status(400).json({ error: 'Validation error', message: 'patch must not be empty' });
      return;
    }

    const uniqueIds = [...new Set(ids as string[])];

    const result = await this.executeQuery(async () => {
      const rows = await this.db('projects').whereIn('id', uniqueIds).select('id', 'name');
      const found = new Set(rows.map((r: any) => r.id));
      const missing = uniqueIds.filter((id) => !found.has(id));
      if (missing.length > 0) {
        res.status(400).json({
          error: 'Validation error',
          message: this.notFoundMessage(missing)
        });
        return null;
      }

      // 迭代/标签引用存在性前置校验(事务内 FK 失败的报错不友好)
      if (hasIteration && patch.iteration_id !== null) {
        const iter = await this.db('iterations').where({ id: patch.iteration_id }).first();
        if (!iter) {
          res.status(400).json({ error: 'Validation error', message: 'Iteration not found' });
          return null;
        }
      }
      const referencedTagIds = [...new Set([...(addTags ?? []), ...(removeTags ?? [])])];
      if (referencedTagIds.length > 0) {
        const existingTags = await this.db('tags').whereIn('id', referencedTagIds).select('id');
        const existingSet = new Set(existingTags.map((t: any) => String(t.id)));
        const bad = referencedTagIds.filter((t) => !existingSet.has(t));
        if (bad.length > 0) {
          res.status(400).json({ error: 'Validation error', message: `Tags not found: ${bad.join(', ')}` });
          return null;
        }
      }

      // 迭代跳过有子行的行(SR): 其迭代列是子行聚合只读窗,写入即脏数据
      // (有子行判定走共享原语 idsWithChildren,与单条 update 同一处不变量)。
      // 跳过按字段生效而非整行(2026-10-13 全库审计: 混合补丁 {iteration_id,
      // add_tag_ids} 中 SR 行只跳过迭代字段,其余标量与标签操作照常——原先
      // 整行踢出连纯标签操作一起吞,响应只报迭代 skip)
      const withChildren = hasIteration
        ? await this.idsWithChildren(uniqueIds)
        : new Set<string>();
      const iterRows = rows.filter((r: any) => !withChildren.has(r.id));
      const srRows = rows.filter((r: any) => withChildren.has(r.id));
      const skippedIteration = srRows.length;
      const noIterPatch: Record<string, any> = { ...scalarPatch };
      delete noIterPatch.iteration_id;

      const auditEvents: any[] = [];
      await this.db.transaction(async (trx: any) => {
        // 标量补丁一条 whereIn 完成(审视#12: 消 2000 行 2000 条同构 UPDATE 的
        // N+1);updated_at 无条件触碰——标签-only 批量不再漏时间戳,与单条
        // update 口径一致(审视#10)。迭代字段仅作用于无子行的行;其余标量
        // (priority/版本)对全部行生效
        if (Object.keys(scalarPatch).length > 0 && iterRows.length > 0) {
          await trx('projects')
            .whereIn('id', iterRows.map((r: any) => r.id))
            .update({ ...scalarPatch, updated_at: new Date() });
        }
        if (Object.keys(noIterPatch).length > 0 && srRows.length > 0) {
          await trx('projects')
            .whereIn('id', srRows.map((r: any) => r.id))
            .update({ ...noIterPatch, updated_at: new Date() });
        }
        if (addTags !== null || removeTags !== null) {
          // 标签合并语义按行算(每行现有标签不同,无法集合作业)——作用于全部
          // 选中行(标签与 SR 的迭代只读窗无关)
          for (const row of rows) {
            const current = await trx('project_tags').where('project_id', row.id).select('tag_id');
            const currentIds = current.map((t: any) => String(t.tag_id));
            const next = new Set([...currentIds, ...(addTags ?? [])].filter((t) => !(removeTags ?? []).includes(t)));
            const nextIds = [...next];
            const toAdd = nextIds.filter((t: string) => !currentIds.includes(t));
            const toRemove = currentIds.filter((t: string) => !nextIds.includes(t));
            if (toAdd.length > 0) {
              await trx('project_tags').insert(toAdd.map((tagId) => ({ project_id: row.id, tag_id: tagId })));
            }
            if (toRemove.length > 0) {
              await trx('project_tags').where('project_id', row.id).whereIn('tag_id', toRemove).del();
            }
          }
        }
      });
      // 实际收到写入的行: 标签作用于全部;标量按两组 whereIn 的命中集
      const srSet = new Set(srRows.map((r: any) => r.id));
      const touchedRows = rows.filter((r: any) =>
        (addTags !== null || removeTags !== null) ||
        (srSet.has(r.id) ? Object.keys(noIterPatch).length > 0 : Object.keys(scalarPatch).length > 0)
      );
      for (const row of touchedRows) {
        auditEvents.push({
          tableName: 'projects',
          recordId: row.id,
          action: 'UPDATE' as const,
          newValues: {
            ...(srSet.has(row.id) ? noIterPatch : scalarPatch),
            ...(addTags !== null || removeTags !== null ? { tag_ids: 'merged' } : {})
          },
          comment: 'batch-update'
        });
      }

      try {
        await (req as any).logBulkAuditEvents?.(auditEvents);
      } catch (auditError) {
        logger.warn('batch-update audit logging failed', { error: (auditError as Error).message });
      }
      this.logBusinessOperation(req, 'BATCH_UPDATE', 'projects', uniqueIds.length.toString(), {
        updated: touchedRows.length,
        skippedIteration,
        fields: Object.keys(patch)
      });

      return {
        updated: touchedRows.length,
        skipped: skippedIteration,
        items: touchedRows.map((r: any) => ({ id: r.id, name: r.name }))
      };
    }, req, res, 'Failed to batch update projects');

    if (result) {
      this.sendSuccess(req, res, result, `Updated ${result.updated} projects`);
    }
  })

  getHealth = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const result = await this.executeQuery(async () => {
      const healthData = await this.db('project_health_view').select('*');
      return healthData;
    }, req, res, 'Failed to fetch project health data');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  getDemands = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id } = req.params;

    const result = await this.executeQuery(async () => {
      const demands = await this.db('project_demands_view')
        .join('roles', 'project_demands_view.role_id', 'roles.id')
        .select(
          'project_demands_view.*',
          'roles.name as role_name'
        )
        .where('project_demands_view.project_id', id)
        .orderBy('project_demands_view.start_date');

      return demands;
    }, req, res, 'Failed to fetch project demands');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  deleteTestData = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const result = await this.executeQuery(async () => {
      // Delete test projects (ones with "Test_" in name)
      const deleted = await this.db('projects')
        .whereRaw("name LIKE ? ESCAPE '\\'", ['Test\\_%'])
        .del();

      return { message: `Deleted ${deleted} test projects` };
    }, req, res, 'Failed to delete test data');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  /**
   * Validates phase updates against template constraints
   */
  validatePhaseUpdates = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId } = req.params;
    const { updates } = req.body as { updates: PhaseUpdateRequest[] };

    if (!updates || !Array.isArray(updates)) {
      return this.sendError(req, res, 'Invalid updates array provided', 400);
    }

    const result = await this.executeQuery(async () => {
      const validationService = new PhaseTemplateValidationService(this.db);
      return await validationService.validatePhaseUpdates(projectId, updates);
    }, req, res, 'Failed to validate phase updates');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  /**
   * Validates adding a custom phase to a project
   */
  validateCustomPhase = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId } = req.params;
    const { phaseName, insertIndex } = req.body as { phaseName: string; insertIndex?: number };

    if (!phaseName) {
      return this.sendError(req, res, 'Phase name is required', 400);
    }

    const result = await this.executeQuery(async () => {
      const validationService = new PhaseTemplateValidationService(this.db);
      return await validationService.validateCustomPhaseAddition(projectId, phaseName, insertIndex);
    }, req, res, 'Failed to validate custom phase addition');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  /**
   * Gets template compliance summary for a project
   */
  getTemplateCompliance = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId } = req.params;

    const result = await this.executeQuery(async () => {
      const validationService = new PhaseTemplateValidationService(this.db);
      return await validationService.getProjectTemplateCompliance(projectId);
    }, req, res, 'Failed to get template compliance');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  /**
   * Gets project timeline with phases and their details
   */
  getProjectTimeline = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId } = req.params;

    const result = await this.executeQuery(async () => {
      // Get project phases timeline
      const timeline = await this.db('project_phases_timeline')
        .leftJoin('project_phases', 'project_phases_timeline.phase_id', 'project_phases.id')
        .select(
          'project_phases_timeline.*',
          'project_phases.name as phase_name',
          'project_phases.description as phase_description'
        )
        .where('project_phases_timeline.project_id', projectId)
        .orderBy('project_phases_timeline.start_date');

      return {
        projectId,
        phases: timeline.map((phase: any) => ({
          id: phase.id,
          phase_id: phase.phase_id,
          name: phase.phase_name,
          description: phase.phase_description,
          start_date: phase.start_date,
          end_date: phase.end_date,
          duration_days: phase.duration_days,
          phase_source: phase.phase_source,
          template_phase_id: phase.template_phase_id,
          is_deletable: phase.is_deletable,
          is_duration_customized: phase.is_duration_customized,
          is_name_customized: phase.is_name_customized,
          template_compliance_data: phase.template_compliance_data ? 
            JSON.parse(phase.template_compliance_data) : null
        }))
      };
    }, req, res, 'Failed to get project timeline');

    if (result) {
      this.sendSuccess(req, res, result);
    }
  })

  /**
   * Adds a custom phase to a project
   */
  addCustomPhase = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId } = req.params;
    // I02l：HTTP 载荷是 JSON（日期只能是字符串），服务层契约是 camelCase +
    // Date 对象——在边界归一，同时兼容 snake_case（与 project-phases 端点同形）
    const body = (req.body ?? {}) as Record<string, any>;
    const start = this.parseOptionalDate(body.startDate !== undefined ? body.startDate : body.start_date);
    const end = this.parseOptionalDate(body.endDate !== undefined ? body.endDate : body.end_date);
    if (start.invalid || end.invalid) {
      return this.sendError(req, res, 'Invalid start or end date', 400);
    }
    const phaseData: CustomPhaseData = {
      name: body.name,
      description: body.description,
      durationDays: body.durationDays ?? body.duration_days,
      startDate: start.date,
      endDate: end.date,
      insertIndex: body.insertIndex ?? body.insert_index,
      metadata: body.metadata,
    };

    if (!phaseData.name) {
      return this.sendError(req, res, 'Phase name is required', 400);
    }

    const result = await this.executeQuery(async () => {
      const phaseService = new CustomPhaseManagementService(this.db);
      return await phaseService.addCustomPhase(projectId, phaseData);
    }, req, res, 'Failed to add custom phase');

    if (result) {
      if (result.success) {
        for (const change of result.assignmentChanges ?? []) {
          await (req as any).logAuditEvent?.(
            'scenario_project_assignments',
            change.assignment_id,
            'UPDATE',
            { computed_start_date: change.old.start, computed_end_date: change.old.end },
            { computed_start_date: change.new.start, computed_end_date: change.new.end },
            'recomputed from phase timeline'
          );
        }
        this.sendSuccess(req, res, result);
      } else {
        this.sendError(req, res, result.message, 400);
      }
    }
  })

  /**
   * Updates a project phase
   */
  updateProjectPhase = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId, phaseTimelineId } = req.params;
    // I02l：同 addCustomPhase——JSON 日期字符串/蛇形字段在控制器边界归一
    const body = (req.body ?? {}) as Record<string, any>;
    const start = this.parseOptionalDate(body.startDate !== undefined ? body.startDate : body.start_date);
    const end = this.parseOptionalDate(body.endDate !== undefined ? body.endDate : body.end_date);
    if (start.invalid || end.invalid) {
      return this.sendError(req, res, 'Invalid start or end date', 400);
    }
    const updateData: PhaseUpdateData = {
      name: body.name,
      description: body.description,
      durationDays: body.durationDays ?? body.duration_days,
      startDate: start.date,
      endDate: end.date,
      metadata: body.metadata,
    };

    const result = await this.executeQuery(async () => {
      const phaseService = new CustomPhaseManagementService(this.db);
      return await phaseService.updatePhase(projectId, phaseTimelineId, updateData);
    }, req, res, 'Failed to update project phase');

    if (result) {
      if (result.success) {
        for (const change of result.assignmentChanges ?? []) {
          await (req as any).logAuditEvent?.(
            'scenario_project_assignments',
            change.assignment_id,
            'UPDATE',
            { computed_start_date: change.old.start, computed_end_date: change.old.end },
            { computed_start_date: change.new.start, computed_end_date: change.new.end },
            'recomputed from phase timeline'
          );
        }
        this.sendSuccess(req, res, result);
      } else {
        this.sendError(req, res, result.message, 400);
      }
    }
  })

  /**
   * Deletes a project phase
   */
  deleteProjectPhase = this.asyncHandler(async (req: RequestWithLogging, res: Response) => {
    const { id: projectId, phaseTimelineId } = req.params;

    const result = await this.executeQuery(async () => {
      const phaseService = new CustomPhaseManagementService(this.db);
      return await phaseService.deletePhase(projectId, phaseTimelineId);
    }, req, res, 'Failed to delete project phase');

    if (result) {
      if (result.success) {
        for (const change of result.assignmentChanges ?? []) {
          await (req as any).logAuditEvent?.(
            'scenario_project_assignments',
            change.assignment_id,
            'UPDATE',
            { computed_start_date: change.old.start, computed_end_date: change.old.end },
            { computed_start_date: change.new.start, computed_end_date: change.new.end },
            'recomputed from phase timeline'
          );
        }
        this.sendSuccess(req, res, result);
      } else {
        // I02j/P2-6：引用冲突与普通校验失败同规则不同状态码（409 vs 400）
        this.sendError(req, res, result.message, result.conflict ? 409 : 400);
      }
    }
  })
}