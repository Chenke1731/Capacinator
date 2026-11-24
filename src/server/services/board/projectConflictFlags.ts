/**
 * 看板"有冲突"标志与明细（U15 IP-06d 起步；2026-11-24 台账 I33 补明细并收口径）。
 *
 * 口径：某条需求有一个**今天正在进行**的活跃分配，落在一位**当前超负荷**的人员身上
 * → 该需求 has_conflict，并列出这个人。排产要看的三件事都在明细里：谁、这个人现在
 * 被分了多少（可用率多少）、本需求占多少。
 *
 * 两半都与人员页同源：
 * - 人员是否超负荷、分配与可用率各是多少：personUtilizationRows——人员页利用率接口与报表
 *   共用的读取原语，按选定场景取数（基线走 person_utilization_view，分支按场景切片重算）。
 *   注意人员页**显示**的是利用率 = 分配 ÷ 可用率；这里的 person_total_pct 是分配比例
 *   （利用率公式的分子），界面按同一公式换算后再显示；
 * - 本需求占多少：同一场景切片里今天在起止日期内的活跃分配比例之和。窗口判据与
 *   person_utilization_view 的分子逐字相同（null 日期 = 全窗）。
 *   守恒：每个超负荷人员在各需求上的占比之和 = 这个人的分配比例（有集成测试钉住）。
 *
 * 已知差异（不在本处修，见台账 I33）：
 * - 窗口按 SQLite date('now')（UTC 日），与视图同钟；同一响应里的逾期天数按本机日期算
 *   （overdueProjects）。东八区 00:00–08:00 两者差一天。保持与人员页一致优先。
 * - 同一行的 SE/MDE 格子（attachBoardPlanning）不分场景、不看日期，分支场景里格子里的
 *   人和明细里的人可以不同（存量读路径）。
 * - 基线场景若被停用：assignments_view 不再返回基线行，这里就没有冲突，而人员页仍显示超载。
 *
 * 边界（每条都有测试钉住，tests/integration/api/board-feed.test.ts）：
 * - 恰好 100% 不算超负荷（严格大于线，与视图判档一致）；
 * - 分配已结束或还没开始的不算：人员页的负荷不计它们，这里若仍标冲突，明细就会出现
 *   "有冲突但本需求不占负荷"的自相矛盾。dev 库实测 36 条"需求 × 超负荷人员"里 4 条
 *   分配早已结束（最晚 11-03），此前都被标了冲突；
 * - 比例为 0 的分配不算；
 * - 标志与明细出自同一次计算：有标志必有明细，明细里每人的占比都大于 0；
 * - 跟着请求头里的场景走（此前只看基线，分支里调完分配看板不变）。
 *
 * 前端只组织结果，不重算容量。
 */
import { BASELINE_SCENARIO_ID, activeAssignmentsInScenario } from '../calc/effectiveAssignments.js';
import { personUtilizationRows } from '../calc/personUtilization.js';

export interface ProjectConflictPerson {
  person_id: string;
  person_name: string;
  /** 本需求分配给该人员时的角色名，多个用逗号连接；没填角色时为空串 */
  role_names: string;
  /** 本需求当前占这个人的比例（%） */
  allocation_pct: number;
  /** 这个人当前的总分配比例（%）——人员页利用率 = 分配 ÷ 可用率 的分子 */
  person_total_pct: number;
  /** 这个人当前的可用率（%） */
  availability_pct: number;
}

/** 今天在分配的起止日期内（与 person_utilization_view 分子的窗口判据逐字相同） */
function inWindow(alias: string): string {
  const start = `COALESCE(${alias}.computed_start_date, ${alias}.start_date)`;
  const end = `COALESCE(${alias}.computed_end_date, ${alias}.end_date)`;
  return `(${start} IS NULL OR date(${start}) <= date('now')) AND (${end} IS NULL OR date(${end}) >= date('now'))`;
}

/**
 * 选定场景里今天正在进行的活跃分配，按 需求 × 人员 汇总比例。
 * 基线走 assignments_view：它把旧表（project_assignments）行的 scenario_id 记成基线 id，
 * 一次查询同时覆盖旧表与基线切片，与视图分子的取数集相同；分支直接读场景切片表。
 */
async function runningShareRows(db: any, scenarioId: string): Promise<any[]> {
  const baseline = scenarioId === BASELINE_SCENARIO_ID;
  const alias = baseline ? 'av' : 'spa';
  const query = baseline
    ? db('assignments_view as av').where('av.scenario_id', scenarioId)
    : activeAssignmentsInScenario(db, scenarioId);
  return query
    .leftJoin('roles as r', `${alias}.role_id`, 'r.id')
    .where(`${alias}.status`, 'active')
    .whereRaw(inWindow(alias))
    .groupBy(`${alias}.project_id`, `${alias}.person_id`)
    // 占比为 0 的分配不占负荷，不构成冲突
    .havingRaw(`SUM(${alias}.allocation_percentage) > 0`)
    .select(`${alias}.project_id`, `${alias}.person_id`)
    .sum(`${alias}.allocation_percentage as allocation_pct`)
    .select(db.raw(`COALESCE(GROUP_CONCAT(DISTINCT r.name), '') as role_names`));
}

/**
 * 需求 id → 超负荷人员明细（超得多的排前面；同负荷时本需求占比大的排前面）。
 * 没有冲突的需求不在 Map 里。
 */
export async function computeProjectConflicts(
  db: unknown,
  scenarioId: string = BASELINE_SCENARIO_ID
): Promise<Map<string, ProjectConflictPerson[]>> {
  const byProject = new Map<string, ProjectConflictPerson[]>();

  const overloaded = new Map<string, { name: string; total: number; availability: number }>();
  for (const row of await personUtilizationRows(db, scenarioId)) {
    if (row.utilization_status !== 'Over-allocated') continue;
    overloaded.set(String(row.person_id), {
      name: String(row.person_name ?? ''),
      total: Number(row.total_allocation_percentage ?? 0),
      availability: Number(row.current_availability_percentage ?? 0)
    });
  }
  if (overloaded.size === 0) return byProject;

  for (const row of await runningShareRows(db, scenarioId)) {
    const person = overloaded.get(String(row.person_id));
    if (!person) continue;
    const key = String(row.project_id);
    const list = byProject.get(key) ?? [];
    list.push({
      person_id: String(row.person_id),
      person_name: person.name,
      role_names: String(row.role_names ?? ''),
      allocation_pct: Number(row.allocation_pct ?? 0),
      person_total_pct: person.total,
      availability_pct: person.availability
    });
    byProject.set(key, list);
  }

  // 可用率为 0 的人不会进 overloaded（判档是 Unavailable），分母在这里恒大于 0
  const loadRatio = (person: ProjectConflictPerson) => person.person_total_pct / person.availability_pct;
  for (const list of byProject.values()) {
    list.sort(
      (a, b) =>
        loadRatio(b) - loadRatio(a) ||
        b.allocation_pct - a.allocation_pct ||
        a.person_name.localeCompare(b.person_name, 'zh-Hans-CN')
    );
  }
  return byProject;
}

/** 有冲突的需求 id 集合——明细的键集，与明细永不打架 */
export async function computeProjectConflictFlags(
  db: unknown,
  scenarioId: string = BASELINE_SCENARIO_ID
): Promise<Set<string>> {
  return new Set((await computeProjectConflicts(db, scenarioId)).keys());
}
