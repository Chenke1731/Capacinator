/**
 * 需求台"这一步该有没有"的格内映射（2026-11-25 用户裁决）。
 *
 * 空格子分两级：空着 = 一条淡短横线；按这条需求现在的阶段该有、却还没有 = 橙色空位写明待办。
 * "缺不缺"的规则本身在服务端（LifecycleService.computeWarningsForProject），这里只做
 * "提醒码 → 落在哪一格"的映射：同一份 lifecycle_warnings 既驱动上方任务视图的计数，
 * 也驱动行内的橙色空位，上下不会对不上。
 *
 * 只映射能在本格直接补的缺口。回填类（DESIGN_NOT_BACKFILLED 等）与问题类（节奏不符等）
 * 不占格子——它们不是"这一格空着"，走状态旁的提醒图标与行详情。
 */
import type { ReqColKey } from './reqBoardColumns';

export type BoardGap = 'decompose' | 'staffing' | 'estimate' | 'iteration';

/** 提醒码 → 缺口种类。 */
const WARNING_GAP: Record<string, BoardGap> = {
  NO_ITERATION_NUMBER: 'decompose', // 需求编号是 SE 分析、分解后才有的
  NO_DEV_DEMAND: 'staffing',        // 已排序：连人数占位都没有
  NO_NAMED_DEV: 'staffing',         // 已启动：没有实名投入
  NO_LOC_ESTIMATE: 'estimate',
  NO_DESIGN_ESTIMATE: 'estimate',
  NO_ITERATION: 'iteration'
};

/** 缺口种类 → 落在哪一列。设计估算在 SE 列，代码量估算在代码规模列。 */
function columnOf(code: string, gap: BoardGap): ReqColKey {
  if (code === 'NO_DESIGN_ESTIMATE') return 'se';
  if (gap === 'estimate') return 'kloc';
  if (gap === 'decompose') return 'number';
  if (gap === 'staffing') return 'primary';
  return 'iter';
}

/** 一行里每一列的缺口（没有缺口的列不出现）。 */
export type BoardGaps = Partial<Record<ReqColKey, BoardGap>>;

export function boardGaps(row: { lifecycle_warnings?: unknown } | null | undefined): BoardGaps {
  const warnings = Array.isArray(row?.lifecycle_warnings) ? (row!.lifecycle_warnings as string[]) : [];
  const gaps: BoardGaps = {};
  for (const code of warnings) {
    const gap = WARNING_GAP[code];
    if (!gap) continue;
    const col = columnOf(code, gap);
    // 同一列已有缺口时保留先出现的：同一列的两种缺口不会同时成立
    // （如 NO_DEV_DEMAND 与 NO_NAMED_DEV 互斥于不同阶段）
    if (!(col in gaps)) gaps[col] = gap;
  }
  return gaps;
}
