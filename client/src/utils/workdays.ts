/**
 * 工作日 / 日历日原语（I36，2026-11-25）：与报表同一本日历。
 *
 * 服务端实现在 src/server/services/calc/workCalendar.ts；客户端此前在
 * components/boards/BoardCells.tsx 里有一份私有副本（带"至少 1 天"的钳制）。
 * 这里收敛到一处：口径 = 区间含两端、只剔除周末；同日 = 1，纯周末 / 无效区间 = 0。
 * 需要"至少 1 天"的调用方（月换算）自己钳制，不写进原语。
 */

function parseDay(iso: string): Date | null {
  if (typeof iso !== 'string' || iso.trim() === '') return null;
  const d = new Date(iso.length === 10 ? `${iso}T00:00:00` : iso);
  return Number.isNaN(d.getTime()) ? null : d;
}

/** 区间工作日数（含两端，只剔除周末）；同日 = 1，纯周末 / 无效区间 = 0 */
export function workdaysBetween(startISO: string, endISO: string): number {
  const start = parseDay(startISO);
  const end = parseDay(endISO);
  if (!start || !end || end < start) return 0;
  let days = 0;
  for (const cursor = new Date(start); cursor <= end; cursor.setDate(cursor.getDate() + 1)) {
    const dayOfWeek = cursor.getDay();
    if (dayOfWeek !== 0 && dayOfWeek !== 6) days += 1;
  }
  return days;
}

/** 区间日历天数（含两端）；同日 = 1，无效区间 = 0 */
export function calendarDaysBetween(startISO: string, endISO: string): number {
  const start = parseDay(startISO);
  const end = parseDay(endISO);
  if (!start || !end || end < start) return 0;
  return Math.round((end.getTime() - start.getTime()) / 86400000) + 1;
}
