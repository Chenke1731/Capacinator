/**
 * 角色产能缺口原语（按日期范围；I28，2026-11-24 重写）。
 *
 * 旧实现没有时间维度：需求 = 全部在职分配的投入比例合计，产能 = 当前人数 × 可用率。
 * 结果缺口分析页的卡片带着日期筛选却不随它变化（开发库实测：只看 10 月与只看次年 1 月，
 * 汇总完全相同），同一个角色还可能"11 月缺、1 月闲"却按整段净额显示成不缺。
 *
 * 口径（本文件是唯一实现，缺口页 / 产能页 / 仪表盘 / 导出都从这里取数）：
 * - 窗口按自然月切开，首尾两个月只取与窗口相交的部分；
 * - 需求（小时）= 投入比例 × 该月与需求相交的工作日 × 8（workCalendar.demandHoursInWindow，
 *   与产能同一套工作日口径——用日历日 × 5/7 会给满负荷的角色凭空造出 1%~5% 的缺口。
 *   注意：需求月度时间线与"总需求"仍沿用视图的 日历日 × 5/7，同一个月份两边相差
 *   1%~5%，统一口径另见台账）；
 * - 产能（小时）= 角色下每个在职人员的分段产能（capacitySegments.segmentedWorkHours，
 *   已批准的可用率覆盖折减，待审批不折减），各角色之和等于容量时间线；
 * - 缺口与富余按"角色 × 月"分别取，不抵消：11 月缺、12 月闲，两个数都报；
 * - 状态看最缺的那个月：缺口超过 0.5 个全职当量 → GAP，有缺口 → TIGHT，否则 OK；
 *   角色下没有人、却有需求（含没填时间的开放需求）→ GAP；
 * - 没填起止时间的需求没有工时，不进任何窗口，但按角色返回 unscheduled_demand_fte，
 *   调用方必须把它显示出来，不许静默丢掉。
 *
 * 场景切片沿用 D15 的口径：baseline（缺省）= 旧表轨道 + baseline 场景行；分支 = 该分支的行；
 * 开放池需求没有场景维度，两种情况都计入。
 *
 * - 人员的产能只归一个角色（主角色；一个角色都没有的人归到 UNASSIGNED_ROLE_ID 这一行），
 *   所以各角色产能之和恒等于容量时间线；
 * - 全职当量的分母固定按 8 小时 / 天（与需求工时同一个常数）：日工时设成 6 小时的人满投入时
 *   产能是 0.75、需求是 1.0。开发库全员 8 小时，无影响；兼职应写在可用率上。
 * - contractor / consultant 不再乘 0.8：权威产能口径里没有这个折扣。
 *
 * 断言：tests/integration/api/report-scenario-slice.test.ts（场景切片）、
 * tests/integration/api/role-gaps-window.test.ts（窗口、分摊、不抵消、覆盖、未排期）。
 *
 * 遗留：数据库视图 capacity_gaps_view（迁移 077）和 services/capacity/CapacityCalculator.ts
 * 里各有一套不看时间的同类计算，运行时已无读取方；它们与本原语长期不一致，删除需另开迁移。
 */
import type { Knex } from 'knex';
import { BASELINE_SCENARIO_ID } from './effectiveAssignments.js';
import { fetchApprovedAvailabilityOverrides } from './availabilityOverrides.js';
import { segmentedWorkHours } from './capacitySegments.js';
import {
  HOURS_PER_WORKDAY,
  defaultPlanningWindow,
  demandHoursInWindow,
  monthRanges,
  workdaysBetween,
} from './workCalendar.js';

/** 日期范围（含两端）。两个字段都省略 = 默认规划窗口（本月 1 日 ~ 未来三个月末） */
export interface GapWindow {
  startDate?: string;
  endDate?: string;
}

export interface RoleGapRow {
  role_id: string;
  role_name: string;
  people_count: number;
  window_start: string;
  window_end: string;
  /** 窗口内合计（小时） */
  total_demand_hours: number;
  total_capacity_hours: number;
  /** 按月分别取、不抵消：各月缺口之和 / 各月富余之和 */
  shortage_hours: number;
  surplus_hours: number;
  /** 窗口平均全职当量 = 工时 / (8 × 窗口工作日) */
  total_demand_fte: number;
  total_capacity_fte: number;
  /** 最缺的那个月 */
  peak_shortage_month: string | null;
  peak_shortage_hours: number;
  peak_shortage_fte: number;
  /** 最缺月份的缺口占该月产能的百分比；该月产能为 0 时记 100 */
  peak_shortage_pct: number;
  /** 没填起止时间的需求（全职当量合计，含开放池需求）——不进上面的工时 */
  unscheduled_demand_fte: number;
  people_with_reduced_availability: number;
  status: 'GAP' | 'TIGHT' | 'OK';
}

interface DemandRow {
  role_id: string;
  project_id: string;
  allocation_percentage: number;
  start_date: string | null;
  end_date: string | null;
  source_type: string | null;
}

/** 累加产生的浮点噪声（1e-14 量级）不是缺口 */
const EPSILON_HOURS = 1e-6;
const round = (value: number, digits = 2) => Math.round(value * 10 ** digits) / 10 ** digits;

/** 解析窗口：给了起点和终点就用它，否则用默认规划窗口 */
export function resolveGapWindow(window: GapWindow = {}): { startDate: string; endDate: string } {
  if (window.startDate && window.endDate) {
    return { startDate: window.startDate, endDate: window.endDate };
  }
  return defaultPlanningWindow();
}

/** 需求视图的场景切片谓词：(选定场景的行) OR (开放池需求) */
function applyScenarioSlice(query: Knex.QueryBuilder, scenarioId: string): Knex.QueryBuilder {
  const isBaseline = scenarioId === BASELINE_SCENARIO_ID;
  return query.where((slice) => {
    slice
      .where((own) => {
        if (isBaseline) {
          own.whereNull('scenario_id').orWhere('scenario_id', scenarioId);
        } else {
          own.where('scenario_id', scenarioId);
        }
      })
      .orWhere('source_type', 'pool');
  });
}

/**
 * 窗口内有起止时间的需求行（与窗口相交）。
 * 供角色矩阵与项目级缺口共用，避免两处各写一遍筛选条件。
 */
export async function fetchDemandRowsInWindow(
  db: Knex,
  scenarioId: string,
  window: { startDate: string; endDate: string }
): Promise<DemandRow[]> {
  const rows = await applyScenarioSlice(db('project_demands_view'), scenarioId)
    .whereNotNull('start_date')
    .whereNotNull('end_date')
    .where('start_date', '<=', window.endDate)
    .andWhere('end_date', '>=', window.startDate)
    .select('role_id', 'project_id', 'allocation_percentage', 'start_date', 'end_date', 'source_type');
  return rows as DemandRow[];
}

/** 没填起止时间的需求行（按场景切片；进不了任何窗口的工时） */
async function fetchUnscheduledDemandRows(db: Knex, scenarioId: string): Promise<DemandRow[]> {
  const rows = await applyScenarioSlice(db('project_demands_view'), scenarioId)
    .where((w) => {
      w.whereNull('start_date').orWhereNull('end_date');
    })
    .select('role_id', 'project_id', 'allocation_percentage', 'start_date', 'end_date', 'source_type');
  return rows as DemandRow[];
}

/** 一个角色都没有的在职人员：他们的产能归到这一行，不让它从角色表里消失 */
export const UNASSIGNED_ROLE_ID = '__unassigned__';
const UNASSIGNED_ROLE_NAME = '(no role)';

interface CapacityOwner {
  roleId: string | null;
  person_id: string;
  dailyHours: number;
  defaultPct: number;
}

/**
 * 每个在职人员恰好归到一个角色，产能只计一次——各角色产能之和才等于容量时间线：
 * 主角色（person_roles.is_primary，与利用率报表同口径）；没有主角色但只有一个角色就用它；
 * 有多个角色又没有主角色时按角色名取第一个；一个角色都没有 → roleId 为 null。
 */
async function capacityOwners(db: Knex): Promise<CapacityOwner[]> {
  const people = await db('people')
    .where('is_active', 1)
    .select('id', 'default_hours_per_day', 'default_availability_percentage');
  const memberships = await db('person_roles as pr')
    .join('roles as r', 'r.id', 'pr.role_id')
    .select('pr.person_id', 'pr.role_id', 'pr.is_primary', 'r.name as role_name')
    .orderBy('r.name', 'pr.role_id');

  const rolesByPerson = new Map<string, Array<{ roleId: string; isPrimary: unknown }>>();
  for (const m of memberships as Array<Record<string, unknown>>) {
    const list = rolesByPerson.get(String(m.person_id)) ?? [];
    list.push({ roleId: String(m.role_id), isPrimary: m.is_primary });
    rolesByPerson.set(String(m.person_id), list);
  }

  // nullish 而非 ||：显式 0 是真 0；缺省走 schema 默认
  return (people as Array<Record<string, unknown>>).map((person) => {
    const personId = String(person.id);
    const roles = rolesByPerson.get(personId) ?? [];
    const roleId = (roles.find((r) => r.isPrimary === 1 || r.isPrimary === true) ?? roles[0])?.roleId ?? null;
    return {
      roleId,
      person_id: personId,
      dailyHours: (person.default_hours_per_day as number | null) ?? 8,
      defaultPct: (person.default_availability_percentage as number | null) ?? 100,
    };
  });
}

/**
 * 各角色在日期范围内的产能缺口。第三个参数必须显式写出（传 {} 表示默认规划窗口），
 * 让每个调用点都能看清自己统计的是哪段时间。
 */
export async function roleCapacityGaps(db: Knex, scenarioId: string, window: GapWindow = {}): Promise<RoleGapRow[]> {
  const resolved = resolveGapWindow(window);
  const months = monthRanges(resolved.startDate, resolved.endDate);
  if (months.length === 0) return [];

  const roleList = (await db('roles').select('id', 'name').orderBy('name')) as Array<{ id: string; name: string }>;
  const owners = await capacityOwners(db);
  if (owners.some((owner) => owner.roleId === null)) {
    roleList.push({ id: UNASSIGNED_ROLE_ID, name: UNASSIGNED_ROLE_NAME });
  }
  const personIds = [...new Set(owners.map((m) => m.person_id))];
  const overridesByPerson = await fetchApprovedAvailabilityOverrides(
    db,
    personIds,
    resolved.startDate,
    resolved.endDate
  );
  const [demandRows, unscheduledRows] = await Promise.all([
    fetchDemandRowsInWindow(db, scenarioId, resolved),
    fetchUnscheduledDemandRows(db, scenarioId),
  ]);

  // 角色 × 月 的需求
  const demand = new Map<string, Map<string, number>>();
  const addDemand = (roleId: string, month: string, hours: number) => {
    if (hours <= 0) return;
    let byMonth = demand.get(roleId);
    if (!byMonth) {
      byMonth = new Map<string, number>();
      demand.set(roleId, byMonth);
    }
    byMonth.set(month, (byMonth.get(month) ?? 0) + hours);
  };
  for (const row of demandRows) {
    if (!row.start_date || !row.end_date) continue;
    for (const m of months) {
      addDemand(row.role_id, m.month, demandHoursInWindow(row.allocation_percentage, row.start_date, row.end_date, m.start, m.end));
    }
  }

  // 角色 × 月 的产能 + 窗口内有降时的人数
  const capacity = new Map<string, Map<string, number>>();
  const reducedPeople = new Map<string, Set<string>>();
  for (const member of owners) {
    const roleId = member.roleId ?? UNASSIGNED_ROLE_ID;
    const overrides = overridesByPerson.get(member.person_id) ?? [];
    if (overrides.some((o) => o.availability_percentage < 100)) {
      if (!reducedPeople.has(roleId)) reducedPeople.set(roleId, new Set());
      reducedPeople.get(roleId)!.add(member.person_id);
    }
    for (const m of months) {
      let byMonth = capacity.get(roleId);
      if (!byMonth) {
        byMonth = new Map<string, number>();
        capacity.set(roleId, byMonth);
      }
      byMonth.set(m.month, (byMonth.get(m.month) ?? 0) + segmentedWorkHours(
        { start: m.start, end: m.end },
        member.defaultPct,
        overrides,
        member.dailyHours
      ));
    }
  }

  const unscheduledByRole = new Map<string, number>();
  for (const row of unscheduledRows) {
    unscheduledByRole.set(row.role_id, (unscheduledByRole.get(row.role_id) ?? 0) + (row.allocation_percentage || 0) / 100);
  }

  const windowWorkdays = workdaysBetween(resolved.startDate, resolved.endDate);
  const windowFteHours = windowWorkdays > 0 ? windowWorkdays * HOURS_PER_WORKDAY : 0;

  const result: RoleGapRow[] = roleList.map((role) => {
    const people = owners.filter((m) => (m.roleId ?? UNASSIGNED_ROLE_ID) === role.id);
    const demandByMonth = demand.get(role.id) ?? new Map<string, number>();
    const capacityByMonth = capacity.get(role.id) ?? new Map<string, number>();

    let totalDemand = 0;
    let totalCapacity = 0;
    let shortage = 0;
    let surplus = 0;
    let peak: { month: string; hours: number; capacity: number } | null = null;
    for (const m of months) {
      const d = demandByMonth.get(m.month) ?? 0;
      const c = capacityByMonth.get(m.month) ?? 0;
      totalDemand += d;
      totalCapacity += c;
      if (d - c > EPSILON_HOURS) {
        shortage += d - c;
        if (!peak || d - c > peak.hours) peak = { month: m.month, hours: d - c, capacity: c };
      } else if (c - d > EPSILON_HOURS) {
        surplus += c - d;
      }
    }

    const unscheduled = unscheduledByRole.get(role.id) ?? 0;
    const peakMonth = peak ? months.find((m) => m.month === peak.month) : undefined;
    const peakFteHours = peakMonth ? workdaysBetween(peakMonth.start, peakMonth.end) * HOURS_PER_WORKDAY : 0;
    const peakFte = peak && peakFteHours > 0 ? peak.hours / peakFteHours : 0;
    const peakPct = peak ? (peak.capacity > 0 ? (peak.hours / peak.capacity) * 100 : 100) : 0;
    const uncovered = people.length === 0 && (totalDemand > EPSILON_HOURS || unscheduled > 0);
    const status: RoleGapRow['status'] = uncovered || peakFte > 0.5 ? 'GAP' : peakFte > 0 ? 'TIGHT' : 'OK';

    return {
      role_id: role.id,
      role_name: role.name,
      people_count: new Set(people.map((p) => p.person_id)).size,
      window_start: resolved.startDate,
      window_end: resolved.endDate,
      total_demand_hours: round(totalDemand),
      total_capacity_hours: round(totalCapacity),
      shortage_hours: round(shortage),
      surplus_hours: round(surplus),
      total_demand_fte: windowFteHours > 0 ? round(totalDemand / windowFteHours, 4) : 0,
      total_capacity_fte: windowFteHours > 0 ? round(totalCapacity / windowFteHours, 4) : 0,
      peak_shortage_month: peak?.month ?? null,
      peak_shortage_hours: round(peak?.hours ?? 0),
      peak_shortage_fte: round(peakFte, 4),
      peak_shortage_pct: round(peakPct),
      unscheduled_demand_fte: round(unscheduled, 4),
      people_with_reduced_availability: reducedPeople.get(role.id)?.size ?? 0,
      status,
    };
  });

  // 缺口最大的在前；没有缺口的按名称
  return result.sort((a, b) => {
    if (b.shortage_hours !== a.shortage_hours) return b.shortage_hours - a.shortage_hours;
    return a.role_name.localeCompare(b.role_name);
  });
}
