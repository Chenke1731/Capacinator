/**
 * 看板规划事实（I50）：迭代挂接、设计粗估、SE/MDE、开发主投入、设计死线。
 *
 * 两个消费方共用同一份事实：
 * - ProjectsController.attachBoardPlanning 负责把它们写到行上（看板列）；
 * - LifecycleService.computeWarnings 的迭代域告警读的正是这些字段。
 *
 * 以前告警在装配之前算，读到的全是 null，六类迭代告警在所有 HTTP 路径都不触发
 * （EXP-B26）。把加载抽到这里之后，告警自己会取事实，调用顺序不再是前提。
 *
 * 分配读一律按请求场景切片：assignments_view 并入了全部 active 场景的切片，
 * 不过场景谓词就会把分支叠加进基线（不要在调用方各自记这件事）。
 */
import { effectiveAssignments, activeAssignmentsInScenario } from '../calc/effectiveAssignments.js';

export interface PlanningAssignment {
  id: string;
  person_name: string;
  allocation_pct: number;
  start_date: string | null;
  end_date: string | null;
}

export interface PlanningPrimaryDev extends PlanningAssignment {
  role_name: string;
}

export interface PlanningIteration {
  id: string;
  name: string;
  start_date: string | null;
  end_date: string | null;
}

export interface PlanningFacts {
  iteration: PlanningIteration | null;
  design_estimates: { se: number | null; mde: number | null } | null;
  se_assignment: PlanningAssignment | null;
  mde_assignment: PlanningAssignment | null;
  primary_dev: PlanningPrimaryDev | null;
  /** 设计阶段时间线最早的结束日（与列表页 design_deadline 子查询同口径） */
  design_deadline: string | null;
}

export type PlanningFactsMap = Map<string, PlanningFacts>;

const blank = (): PlanningFacts => ({
  iteration: null,
  design_estimates: null,
  se_assignment: null,
  mde_assignment: null,
  primary_dev: null,
  design_deadline: null
});

/** 批量加载规划事实；每个请求的项目 id 都有条目（缺数据即空事实）。 */
export async function loadPlanningFacts(
  db: any,
  projectIds: string[],
  scenarioId: string
): Promise<PlanningFactsMap> {
  const facts: PlanningFactsMap = new Map();
  for (const id of projectIds) facts.set(id, blank());
  if (projectIds.length === 0) return facts;

  const iterRows = await db('projects as p')
    .leftJoin('iterations as i', 'p.iteration_id', 'i.id')
    .whereIn('p.id', projectIds)
    .select('p.id as pid', 'i.id as iter_id', 'i.name as iter_name',
            'i.start_date as iter_start', 'i.end_date as iter_end');
  for (const r of iterRows) {
    const fact = facts.get(r.pid);
    if (!fact) continue;
    fact.iteration = r.iter_id
      ? { id: r.iter_id, name: r.iter_name, start_date: r.iter_start ?? null, end_date: r.iter_end ?? null }
      : null;
  }

  const deRows = await db('project_design_estimations')
    .whereIn('project_id', projectIds).orderBy('id')
    .select('project_id', 'se_estimate_pm', 'mde_estimate_pm');
  // id 升序遍历，后者 = id 最大 = 最新（与写入口径一致）
  for (const r of deRows) {
    const fact = facts.get(r.project_id);
    if (fact) fact.design_estimates = { se: r.se_estimate_pm ?? null, mde: r.mde_estimate_pm ?? null };
  }

  const roleRows = await effectiveAssignments(db, scenarioId)
    .join('roles as r', 'av.role_id', 'r.id')
    .join('people as pe', 'av.person_id', 'pe.id')
    .whereIn('av.project_id', projectIds)
    .where('av.status', 'active')
    .whereIn('r.name', ['SE', 'MDE'])
    .orderBy('av.id')
    .select('av.id as av_id', 'av.project_id', 'r.name as role_name', 'pe.name as person_name',
            'av.allocation_percentage', 'av.start_date', 'av.end_date');
  // 单人制下同一场景每项目最多一条在职 SE / MDE；仍按 id 升序让旧数据可预测。
  for (const r of roleRows) {
    const fact = facts.get(r.project_id);
    if (!fact) continue;
    const slot: PlanningAssignment = {
      id: r.av_id,
      person_name: r.person_name,
      allocation_pct: Number(r.allocation_percentage ?? 0),
      start_date: r.start_date ?? null,
      end_date: r.end_date ?? null
    };
    if (r.role_name === 'SE') fact.se_assignment = slot;
    else fact.mde_assignment = slot;
  }

  const primaryRows = await activeAssignmentsInScenario(db, scenarioId)
    .join('people as pe', 'spa.person_id', 'pe.id')
    .join('roles as r', 'spa.role_id', 'r.id')
    .whereIn('spa.project_id', projectIds)
    .where('spa.is_primary', 1)
    .orderBy('spa.id')
    .select('spa.id as spa_id', 'spa.project_id', 'pe.name as person_name', 'r.name as role_name',
            'spa.allocation_percentage', 'spa.start_date', 'spa.end_date');
  for (const r of primaryRows) {
    const fact = facts.get(r.project_id);
    if (!fact) continue;
    fact.primary_dev = {
      id: r.spa_id,
      person_name: r.person_name,
      role_name: r.role_name,
      allocation_pct: Number(r.allocation_percentage ?? 0),
      start_date: r.start_date ?? null,
      end_date: r.end_date ?? null
    };
  }

  const deadlineRows = await db('project_phases_timeline as ppt')
    .join('project_phases as pp', 'ppt.phase_id', 'pp.id')
    .whereIn('ppt.project_id', projectIds)
    .where('pp.name', '设计')
    .groupBy('ppt.project_id')
    .select('ppt.project_id')
    .min('ppt.end_date as design_deadline');
  for (const r of deadlineRows) {
    const fact = facts.get(r.project_id);
    if (fact) fact.design_deadline = r.design_deadline ?? null;
  }

  return facts;
}

/** 把事实写到行上；告警与看板列读同一组字段。
 *  只补行上还没有的键：调用方若已显式提供规划字段（单测/预装配行），以调用方为准。 */
export function applyPlanningFacts(project: any, fact: PlanningFacts | undefined): void {
  const f = fact ?? blank();
  const setIfAbsent = (key: string, value: unknown) => {
    if (!(key in project)) project[key] = value;
  };
  setIfAbsent('iteration', f.iteration);
  setIfAbsent('design_estimates', f.design_estimates);
  setIfAbsent('se_assignment', f.se_assignment);
  setIfAbsent('mde_assignment', f.mde_assignment);
  setIfAbsent('primary_dev', f.primary_dev);
  setIfAbsent('design_deadline', f.design_deadline);
  // 告警推导用的行内事实（告警计算不回表）
  setIfAbsent('iter_start_date', f.iteration?.start_date ?? null);
  setIfAbsent('iter_end_date', f.iteration?.end_date ?? null);
  setIfAbsent('primary_dev_name', f.primary_dev?.person_name ?? null);
  setIfAbsent('primary_dev_end', f.primary_dev?.end_date ?? null);
  setIfAbsent('mde_person_name', f.mde_assignment?.person_name ?? null);
  setIfAbsent('se_estimate_pm', f.design_estimates?.se ?? null);
  setIfAbsent('se_pct', f.se_assignment?.allocation_pct ?? null);
}
