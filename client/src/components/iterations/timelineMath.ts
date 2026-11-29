/**
 * 迭代时间表的纯函数（设计 §7）。位置与长度按日期百分比计算，行排布、
 * 名称避让、并行判定、负载摘要都在这里，组件只负责渲染。
 */

export const DAY_MS = 86_400_000;

export type RangePreset = 'p3m' | 'p6m' | 'quarter';

export interface TimelineRange {
  start: string;
  end: string;
  days: number;
}

export interface RangeIteration {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
}

export interface LoadRow {
  role: string;
  person: string;
  person_id?: string;
  items: number;
  pm: number;
  alloc_pct?: number;
  intensity_pct: number | null;
  window: { start: string; end: string };
}

export interface BarGeometry {
  left: number;
  width: number;
  cutLeft: boolean;
  cutRight: boolean;
}

export const pad2 = (n: number): string => String(n).padStart(2, '0');

/** 本地日期的 YYYY-MM-DD（不用 toISOString：东八区零点会倒退一天） */
export function toLocalISO(date: Date): string {
  return `${date.getFullYear()}-${pad2(date.getMonth() + 1)}-${pad2(date.getDate())}`;
}

export function parseISODate(iso: string): Date {
  return new Date(`${iso}T00:00:00`);
}

/** 本地日历日的序号（按日对齐，跨夏令时也稳定） */
export function dayNumber(iso: string): number {
  return Math.round(parseISODate(iso).getTime() / DAY_MS);
}

/** 含首尾的天数：同一天 = 1 */
export function daysBetween(startISO: string, endISO: string): number {
  return dayNumber(endISO) - dayNumber(startISO) + 1;
}

export function addDays(iso: string, n: number): string {
  const d = parseISODate(iso);
  d.setDate(d.getDate() + n);
  return toLocalISO(d);
}

export interface QuarterInfo {
  start: string;
  end: string;
  nextEnd: string;
}

/** 自然季度（与迭代季度标签 quarterOf 同口径：按日历月，不是财年季） */
export function quarterOfDate(iso: string): QuarterInfo {
  const d = parseISODate(iso);
  const qStartMonth = Math.floor(d.getMonth() / 3) * 3;
  const start = new Date(d.getFullYear(), qStartMonth, 1);
  const next = new Date(d.getFullYear(), qStartMonth + 3, 1);
  const afterNext = new Date(d.getFullYear(), qStartMonth + 6, 1);
  const endOf = (firstOfNext: Date) => addDays(toLocalISO(firstOfNext), -1);
  return { start: toLocalISO(start), end: endOf(next), nextEnd: endOf(afterNext) };
}

/** 三档范围（设计 7.2）：近 3 个月 = 今天前 30 天到后 60 天；近 6 个月 = 前 60 到后 120；本季度 + 下季度 */
export function buildRange(preset: RangePreset, todayISO: string): TimelineRange {
  let start: string;
  let end: string;
  if (preset === 'p3m') {
    start = addDays(todayISO, -30);
    end = addDays(todayISO, 60);
  } else if (preset === 'p6m') {
    start = addDays(todayISO, -60);
    end = addDays(todayISO, 120);
  } else {
    const q = quarterOfDate(todayISO);
    start = q.start;
    end = q.nextEnd;
  }
  return { start, end, days: daysBetween(start, end) };
}

/** 日期在范围里的百分比位置（可超出 0..100，由调用方裁剪） */
export function pctOf(iso: string, range: TimelineRange): number {
  return ((dayNumber(iso) - dayNumber(range.start)) / range.days) * 100;
}

/** 段的几何：与范围相交的部分；两侧截断标记 */
export function barGeometry(startISO: string, endISO: string, range: TimelineRange): BarGeometry {
  const cutLeft = startISO < range.start;
  const cutRight = endISO > range.end;
  const left = Math.max(0, pctOf(startISO, range));
  const right = Math.min(100, pctOf(endISO, range) + 100 / range.days);
  return { left, width: Math.max(0, right - left), cutLeft, cutRight };
}

export function intersectsRange(it: RangeIteration, range: TimelineRange): boolean {
  return it.end_date >= range.start && it.start_date <= range.end;
}

export function isOutOfRange(it: RangeIteration, range: TimelineRange): boolean {
  return it.end_date < range.start || it.start_date > range.end;
}

export type Phase = 'future' | 'current' | 'past';

export function phaseOf(startISO: string, endISO: string, todayISO: string): Phase {
  if (todayISO < startISO) return 'future';
  if (todayISO > endISO) return 'past';
  return 'current';
}

/** 同一项目里时间重叠的迭代上下错开：贪心放到第一个"最后一段已结束"的子行 */
export function packSubRows<T extends RangeIteration>(items: T[]): T[][] {
  const sorted = [...items].sort((a, b) => a.start_date.localeCompare(b.start_date) || a.name.localeCompare(b.name));
  const rows: T[][] = [];
  for (const it of sorted) {
    const row = rows.find((r) => r[r.length - 1].end_date < it.start_date);
    if (row) row.push(it);
    else rows.push([it]);
  }
  return rows;
}

/** 两个闭区间的重叠天数 */
export function overlapDays(aStart: string, aEnd: string, bStart: string, bEnd: string): number {
  const start = Math.max(dayNumber(aStart), dayNumber(bStart));
  const end = Math.min(dayNumber(aEnd), dayNumber(bEnd));
  return Math.max(0, end - start + 1);
}

export interface LoadSummary {
  over: number;
  tight: LoadRow | null;
}

/** 负载摘要：超载只数算得出的行；最紧的人取强度最大的一行（null 不参与） */
export function summarizeLoad(load: LoadRow[] | undefined): LoadSummary {
  const rows = load ?? [];
  const known = rows.filter((r) => r.intensity_pct !== null && Number.isFinite(Number(r.intensity_pct)));
  const tight = known.length ? [...known].sort((a, b) => Number(b.intensity_pct) - Number(a.intensity_pct))[0] : null;
  return {
    over: known.filter((r) => Number(r.intensity_pct) > 100).length,
    tight,
  };
}

/** 未开始迭代的 SE 用"今天 → 开工前一日"窗口；其余用迭代窗口 */
export function windowWord(row: LoadRow, startISO: string, todayISO: string): 'pre' | 'in' {
  return row.role === 'SE' && startISO > todayISO ? 'pre' : 'in';
}

export interface ParallelEntry {
  person: string;
  personId?: string;
  otherId: string;
  otherName: string;
  otherWindow: { start: string; end: string };
  days: number;
}

interface IterationWithLoad extends RangeIteration {
  stats?: { load?: LoadRow[] };
}

/** 并行提示按逐人窗口判断（设计 8.5）：同一个人、两个窗口有重叠 */
export function parallelEntries(iterations: IterationWithLoad[]): Map<string, ParallelEntry[]> {
  const result = new Map<string, ParallelEntry[]>();
  for (const it of iterations) {
    const entries: ParallelEntry[] = [];
    for (const other of iterations) {
      if (other.id === it.id) continue;
      for (const a of it.stats?.load ?? []) {
        for (const b of other.stats?.load ?? []) {
          if (!a.person_id || a.person_id !== b.person_id) continue;
          if (!a.window || !b.window) continue;
          const days = overlapDays(a.window.start, a.window.end, b.window.start, b.window.end);
          if (days > 0) {
            entries.push({ person: a.person, personId: a.person_id, otherId: other.id, otherName: other.name, otherWindow: b.window, days });
          }
        }
      }
    }
    // 同一人 + 同一迭代只留一条
    result.set(it.id, entries.filter((e, i) => entries.findIndex((x) => x.personId === e.personId && x.otherId === e.otherId) === i));
  }
  return result;
}

/** 这个迭代里与别人共用了哪些人（段上的标记用） */
export function sharedPeople(entries: ParallelEntry[] | undefined): { count: number; with: string[] } {
  const list = entries ?? [];
  return {
    count: new Set(list.map((e) => e.personId ?? e.person)).size,
    with: [...new Set(list.map((e) => e.otherName))],
  };
}

/** 名称标签的横向布局：撞上时鼠标所在那一段优先、有风险的节点优先，另一段的名称隐藏；同一段撞了才换第二行 */
export interface LabelBox {
  key: string;
  owner: string;
  x: number;
  width: number;
  hovered: boolean;
  /** 所在泳道：不同泳道上下错开，横向重叠不算撞 */
  lane?: number;
  /** 越小越先占位：有风险的节点先留名字，没风险的让位 */
  priority?: number;
}

export interface LabelPlacement {
  row: 0 | 1;
  hidden: boolean;
}

export function placeLabels(items: LabelBox[], gap: number): Map<string, LabelPlacement> {
  const out = new Map<string, LabelPlacement>();
  const hit = (a: LabelBox, b: LabelBox) =>
    (a.lane ?? 0) === (b.lane ?? 0)
    && a.x - a.width / 2 < b.x + b.width / 2 + gap && b.x - b.width / 2 < a.x + a.width / 2 + gap;
  const sorted = [...items].sort((a, b) =>
    Number(b.hovered) - Number(a.hovered) || (a.priority ?? 0) - (b.priority ?? 0) || a.x - b.x);
  const rows: LabelBox[][] = [[], []];
  for (const it of sorted) {
    const first = rows[0].find((o) => hit(it, o));
    if (!first) {
      rows[0].push(it);
      out.set(it.key, { row: 0, hidden: false });
      continue;
    }
    if (first.owner !== it.owner) {
      out.set(it.key, { row: 0, hidden: true });
      continue;
    }
    const second = rows[1].find((o) => hit(it, o));
    if (!second) {
      rows[1].push(it);
      out.set(it.key, { row: 1, hidden: false });
      continue;
    }
    out.set(it.key, { row: 0, hidden: true });
  }
  return out;
}

/** 名称宽度的估算（0.75rem 字号：中文 1em、其余 0.55em） */
export function estimateTextWidth(text: string, fontSizePx: number): number {
  return [...text].reduce((w, ch) => w + (/[\u2e80-\uffff]/.test(ch) ? 1 : 0.55), 0) * fontSizePx;
}
