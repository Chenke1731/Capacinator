/**
 * 路线图月份表头的几何（2026-11-28 版面体检修正）。
 *
 * 旧实现给每个月补 `Math.max(width, 60)`：首月从视口中间开始时，4 月只剩
 * 十几像素，却被撑到 60px，直接盖在 5 月格子上，标签被后一个不透明格子
 * 涂掉。这里只返回视口内真实的一段；标签是否显示由调用方按宽度判断。
 */
const DAY_MS = 1000 * 60 * 60 * 24;

export interface TimelineMonthCell {
  date: Date;
  left: number;
  width: number;
}

export function buildTimelineMonthCells(
  startDate: Date,
  endDate: Date,
  pixelsPerDay: number
): TimelineMonthCell[] {
  const totalDays = (endDate.getTime() - startDate.getTime()) / DAY_MS;
  const monthsToShow = Math.ceil(totalDays / 30);
  const position = (date: Date) =>
    Math.max(0, ((date.getTime() - startDate.getTime()) / DAY_MS) * pixelsPerDay);

  return Array.from({ length: monthsToShow }, (_, i) => {
    const date = new Date(startDate.getFullYear(), startDate.getMonth() + i, 1);
    const nextDate = new Date(date.getFullYear(), date.getMonth() + 1, 1);
    const left = position(date);
    return { date, left, width: Math.max(0, position(nextDate) - left) };
  });
}

/** 12px 字号下按字符数估一个安全宽度；放不下就不画标签，绝不撑宽格子。 */
export function monthLabelFits(width: number, label: string): boolean {
  return width >= label.length * 10 + 4;
}
