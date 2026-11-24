/**
 * 需求工时原语（I31，2026-11-24）：一个定义，所有报表共用。
 *
 * 此前报表里有两套算法：
 * - 视图 project_demands_view.demand_hours（数据库里写死的 日历日 × 5/7，结束日当天不计），
 *   需求页的总需求 / 三张分组表 / 趋势线和缺口页的趋势线在读它；
 * - 角色缺口（I28）按真实工作日算，因为需求要和产能相减，而产能一直按真实工作日算。
 * 同一个月两个数差 1%~7%（31 天的月份高估、23 个工作日的 12 月低估），恰好满负荷的月份会
 * 显示成"略缺"或"略富"。
 *
 * 现在全部走这里：
 * - 工时 = 投入比例 × 与所选时间段相交的工作日 × 8（workCalendar.demandHoursInWindow，
 *   含两端、只剔除周末——与产能同一本日历）；
 * - "总需求"只算落在所选日期内的部分（按月分摊后求和），等于趋势线各月之和。此前它取的是
 *   "与窗口有重叠的需求的整段工时"，缺省窗口下 5868 对 趋势合计 4668；
 * - 没填起止时间的需求没有工时：不进任何窗口（缺口页另行披露，见 calc/roleGaps.ts）。
 *
 * 场景切片：baseline（缺省）= 旧表轨道 + baseline 场景行；分支 = 该分支的行；开放池需求没有
 * 场景维度，两种情况都计入（需求页此前在分支下会漏掉它们）。
 *
 * 视图里的 demand_hours 一列还在（数据库视图重建需另开迁移），但报表不再读它。
 * 断言：tests/integration/api/report-monthly-timeline.test.ts。
 */
import type { Knex } from 'knex';
import { BASELINE_SCENARIO_ID } from './effectiveAssignments.js';
import { demandHoursInWindow, monthRanges } from './workCalendar.js';

export interface DemandWindow {
  startDate: string;
  endDate: string;
}

/** 报表用得到的需求行字段（起止日期已由视图按 fixed / phase / 项目 aspiration 解析） */
export interface DemandRow {
  project_id: string;
  project_name: string | null;
  project_type_id: string | null;
  project_type_name: string | null;
  role_id: string;
  role_name: string | null;
  allocation_percentage: number;
  start_date: string | null;
  end_date: string | null;
  source_type: string | null;
}

export interface DemandSlice {
  scenarioId?: string;
  includeAllScenarios?: boolean;
  scenarioType?: string;
}

const DEMAND_COLUMNS = [
  'project_id', 'project_name', 'project_type_id', 'project_type_name',
  'role_id', 'role_name', 'allocation_percentage', 'start_date', 'end_date', 'source_type',
];

/** 场景切片谓词：(选定场景的行) OR (开放池需求)。不给场景或要求全部 = 不筛 */
export function applyDemandScenarioSlice(
  query: Knex.QueryBuilder,
  slice: DemandSlice = {}
): Knex.QueryBuilder {
  const { scenarioId, includeAllScenarios, scenarioType } = slice;
  if (!scenarioId || includeAllScenarios) return query;
  const isBaseline = scenarioType === 'baseline' || scenarioId === BASELINE_SCENARIO_ID;
  return query.where((outer) => {
    outer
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
 * 需求行。给了 window 就只取与它相交、且有起止日期的行；不给就取全部（含没填日期的）。
 */
export async function fetchDemandRows(
  db: Knex,
  slice: DemandSlice = {},
  window?: DemandWindow
): Promise<DemandRow[]> {
  let query = applyDemandScenarioSlice(db('project_demands_view'), slice).select(DEMAND_COLUMNS);
  if (window) {
    query = query
      .whereNotNull('start_date')
      .whereNotNull('end_date')
      .where('start_date', '<=', window.endDate)
      .andWhere('end_date', '>=', window.startDate);
  }
  // 显式 await：QueryBuilder 是 thenable，直接把它当返回值交给上层会让类型与执行时机都含糊
  return (await query) as unknown as DemandRow[];
}

export type DatedDemandRow = DemandRow & { start_date: string; end_date: string };

export const hasDemandDates = (row: DemandRow): row is DatedDemandRow =>
  Boolean(row.start_date && row.end_date);

/** 一条需求落在 [from, to]（含两端）内的工时；没有日期或不相交 = 0 */
export function demandHoursWithin(
  row: Pick<DemandRow, 'allocation_percentage' | 'start_date' | 'end_date'>,
  from?: string,
  to?: string
): number {
  if (!row.start_date || !row.end_date) return 0;
  return demandHoursInWindow(Number(row.allocation_percentage) || 0, row.start_date, row.end_date, from, to);
}

/** 这些需求行覆盖的时间跨度（最早开始 ~ 最晚结束）；没有带日期的行 = null */
export function demandRowsSpan(rows: DemandRow[]): DemandWindow | null {
  let start: string | null = null;
  let end: string | null = null;
  for (const row of rows) {
    if (!hasDemandDates(row)) continue;
    if (!start || row.start_date < start) start = row.start_date;
    if (!end || row.end_date > end) end = row.end_date;
  }
  return start && end ? { startDate: start, endDate: end } : null;
}

/** 把筛选里的日期补全成一段确定的范围：缺的那一头取这些需求行的边界 */
export function resolveDemandWindow(
  filters: { startDate?: string; endDate?: string },
  rows: DemandRow[]
): DemandWindow | null {
  let candidates = rows.filter(hasDemandDates);
  if (filters.startDate) candidates = candidates.filter((row) => row.end_date >= filters.startDate!);
  if (filters.endDate) candidates = candidates.filter((row) => row.start_date <= filters.endDate!);
  const span = demandRowsSpan(candidates);
  if (!span) return null;
  return {
    startDate: filters.startDate ?? span.startDate,
    endDate: filters.endDate ?? span.endDate,
  };
}

/**
 * 按月分摊的需求工时（每条需求按与当月相交的工作日折算，首尾两个月按窗口裁剪）。
 * 各月之和 = 这些需求落在窗口内的总工时。逐月取整，调用方把"总需求"定义成各月之和，
 * 卡片与趋势线才逐小时相等。
 */
export function demandHoursByMonth(rows: DemandRow[], window: DemandWindow): Array<{ month: string; total_hours: number }> {
  const buckets = monthRanges(window.startDate, window.endDate);
  const hours = new Map<string, number>(buckets.map((bucket) => [bucket.month, 0]));
  for (const row of rows) {
    if (!hasDemandDates(row)) continue;
    const from = row.start_date > window.startDate ? row.start_date : window.startDate;
    const to = row.end_date < window.endDate ? row.end_date : window.endDate;
    if (from > to) continue;
    for (const bucket of monthRanges(from, to)) {
      hours.set(bucket.month, (hours.get(bucket.month) ?? 0) + demandHoursInWindow(
        Number(row.allocation_percentage) || 0, row.start_date, row.end_date, bucket.start, bucket.end
      ));
    }
  }
  return buckets.map((bucket) => ({ month: bucket.month, total_hours: Math.round(hours.get(bucket.month) ?? 0) }));
}

/** 这些需求落在窗口内的总工时（不取整） */
export function demandHoursTotal(rows: DemandRow[], window: DemandWindow): number {
  return rows.reduce((sum, row) => sum + demandHoursWithin(row, window.startDate, window.endDate), 0);
}

/** 按某个键分组求窗口内的工时，多的在前；返回值取整 */
export function demandHoursBy<K extends string>(
  rows: DemandRow[],
  window: DemandWindow,
  keyOf: (row: DemandRow) => K | null | undefined
): Array<{ key: K; hours: number }> {
  const totals = new Map<K, number>();
  for (const row of rows) {
    const key = keyOf(row);
    if (key === null || key === undefined) continue;
    totals.set(key, (totals.get(key) ?? 0) + demandHoursWithin(row, window.startDate, window.endDate));
  }
  return [...totals.entries()]
    .map(([key, hours]) => ({ key, hours: Math.round(hours) }))
    .filter((entry) => entry.hours > 0)
    .sort((a, b) => b.hours - a.hours || String(a.key).localeCompare(String(b.key)));
}
