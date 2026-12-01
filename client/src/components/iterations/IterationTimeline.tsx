import React, { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { TriangleAlert, Users } from 'lucide-react';
import { Button } from '../ui/button';
import { Tabs, TabsList, TabsTrigger } from '../ui/tabs';
import { isImeComposing } from '../../lib/ime';
import { DropdownMenu, DropdownMenuContent, DropdownMenuItem, DropdownMenuLabel, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { PaneSplitter } from './PaneSplitter';
import { clampRem, useStoredRem } from './useStoredRem';
import type { IterationMilestone } from '../../lib/api-client';
import {
  buildRange,
  barGeometry,
  daysBetween,
  dayNumber,
  estimateTextWidth,
  intersectsRange,
  isOutOfRange,
  packSubRows,
  pctOf,
  phaseOf,
  placeLabels,
  summarizeLoad,
  windowWord,
  type LabelBox,
  type LabelPlacement,
  type LoadRow,
  type RangePreset,
  type TimelineRange,
  toLocalISO,
} from './timelineMath';

export interface IterationTimelineRow {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  project_name?: string | null;
  retro_date?: string | null;
  unestimated_count?: number;
  milestones?: IterationMilestone[];
  stats?: {
    item_count?: number;
    dev_pm?: number;
    load?: LoadRow[];
  };
}

interface IterationTimelineProps {
  iterations: IterationTimelineRow[];
  today: string;
  anchorIterationId?: string | null;
  openIterationId?: string | null;
  sharedByIteration: Map<string, { count: number; with: string[] }>;
  onOpen: (id: string) => void;
  onCreate: () => void;
}

const MIN_DAY_REM = 0.4;
const UNSPECIFIED = '\u0000unspecified';
const GUTTER_MIN = 6.5;
const GUTTER_MAX = 16;
const GUTTER_DEFAULT = 8.5;

export function IterationTimeline({
  iterations,
  today,
  anchorIterationId,
  openIterationId,
  sharedByIteration,
  onOpen,
  onCreate,
}: IterationTimelineProps) {
  const { t } = useTranslation();
  const [preset, setPreset] = useState<RangePreset>('p3m');
  const [customRange, setCustomRange] = useState<TimelineRange | null>(null);
  const [hoveredId, setHoveredId] = useState<string | null>(null);
  const [laneWidth, setLaneWidth] = useState(0);
  const [scrollW, setScrollW] = useState(0);
  const scrollRef = useRef<HTMLDivElement | null>(null);
  const innerRef = useRef<HTMLDivElement | null>(null);
  const gutterPref = useStoredRem('iterations-gutter-width-v1', { min: GUTTER_MIN, max: GUTTER_MAX, fallback: GUTTER_DEFAULT });

  const range = useMemo(() => customRange ?? buildRange(preset, today), [customRange, preset, today]);
  const rootRem = typeof document !== 'undefined' ? parseFloat(getComputedStyle(document.documentElement).fontSize) || 16 : 16;
  const maxGutter = Math.max(GUTTER_MIN, scrollW ? Math.min(GUTTER_MAX, (scrollW * 0.35) / rootRem) : GUTTER_MAX);
  const gutter = clampRem(gutterPref.value ?? GUTTER_DEFAULT, GUTTER_MIN, maxGutter);
  const gutterPx = gutter * rootRem;

  const inRange = useMemo(() => iterations.filter((it) => intersectsRange(it, range)), [iterations, range]);
  const outOfRange = useMemo(
    () => iterations.filter((it) => isOutOfRange(it, range)).sort((a, b) => b.start_date.localeCompare(a.start_date)),
    [iterations, range],
  );

  // 一个项目一行；同一项目里时间重叠的迭代上下错开成子行
  const lanes = useMemo(() => {
    const byProject = new Map<string, IterationTimelineRow[]>();
    for (const it of inRange) {
      const key = it.project_name?.trim() || UNSPECIFIED;
      const list = byProject.get(key) ?? [];
      list.push(it);
      byProject.set(key, list);
    }
    const phaseSort = (list: IterationTimelineRow[]) => {
      const has = (p: string) => list.some((it) => phaseOf(it.start_date, it.end_date, today) === p);
      const firstOf = (p: string) => list.filter((it) => phaseOf(it.start_date, it.end_date, today) === p).map((it) => it.start_date).sort()[0];
      const lastEnd = list.map((it) => it.end_date).sort().slice(-1)[0];
      return { has, firstOf, lastEnd };
    };
    return [...byProject.entries()]
      .map(([project, list]) => ({ project, rows: packSubRows(list) }))
      .sort((a, b) => {
        if (a.project === UNSPECIFIED) return 1;
        if (b.project === UNSPECIFIED) return -1;
        const A = phaseSort(a.rows.flat());
        const B = phaseSort(b.rows.flat());
        if (A.has('current') !== B.has('current')) return A.has('current') ? -1 : 1;
        if (A.has('current')) return A.firstOf('current').localeCompare(B.firstOf('current'));
        if (A.has('future') !== B.has('future')) return A.has('future') ? -1 : 1;
        if (A.has('future')) return A.firstOf('future').localeCompare(B.firstOf('future'));
        return B.lastEnd.localeCompare(A.lastEnd);
      });
  }, [inRange, today]);

  // 表身铺满可用宽度；日宽不足下限时横向滚动（设计 7.2）。
  // 2026-11-27：容器宽度变化（左栏分隔条/窗口）不经过 range 变化，必须用尺寸观察器重算，
  // 否则标签避让与"回到今天"会用到过期宽度。
  const measure = useCallback(() => {
    const scroll = scrollRef.current;
    const inner = innerRef.current;
    if (!scroll || !inner) return;
    setScrollW(scroll.clientWidth);
    const avail = Math.max(0, scroll.clientWidth - gutterPx);
    inner.style.minWidth = `${Math.max(avail, range.days * MIN_DAY_REM * rootRem) + gutterPx}px`;
    setLaneWidth(Math.max(0, inner.clientWidth - gutterPx));
  }, [gutterPx, range.days, rootRem, lanes.length]);

  useLayoutEffect(() => {
    measure();
    const el = scrollRef.current;
    if (!el || typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(measure);
    ro.observe(el);
    return () => ro.disconnect();
  }, [measure]);

  // 滚动起点：今天前 7 天对齐左边缘（今天不在范围里就对范围起点）
  const anchorScroll = () => {
    const scroll = scrollRef.current;
    const inner = innerRef.current;
    if (!scroll || !inner) return;
    const track = inner.clientWidth - gutterPx;
    if (track <= 0) return;
    const offsetDays = dayNumber(today) - dayNumber(range.start) - 7;
    scroll.scrollLeft = Math.max(0, (offsetDays / range.days) * track);
  };

  useEffect(() => {
    anchorScroll();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [range.start, range.end, today, rootRem]);

  // 锚点：把目标段滚到可视区（不负责打开抽屉，页面调用 onOpen）
  useEffect(() => {
    if (!anchorIterationId) return;
    const it = iterations.find((x) => x.id === anchorIterationId);
    if (!it || !intersectsRange(it, range)) return;
    const scroll = scrollRef.current;
    const inner = innerRef.current;
    if (!scroll || !inner) return;
    const track = inner.clientWidth - gutterPx;
    const x = (pctOf(it.start_date, range) / 100) * track;
    scroll.scrollLeft = Math.max(0, x - track / 3);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [anchorIterationId, range.start, range.end]);

  // 名称避让：只在"会同时显示"的名称之间判（进行中的段 + 鼠标所在段）；同段撞了换第二行
  const placements = useMemo(() => {
    if (!laneWidth) return new Map<string, LabelPlacement>();
    const boxes: LabelBox[] = [];
    for (const [laneIndex, lane] of lanes.entries()) {
      for (const it of lane.rows.flat()) {
        const phase = phaseOf(it.start_date, it.end_date, today);
        const visible = phase === 'current' || hoveredId === it.id || openIterationId === it.id;
        if (!visible) continue;
        const geo = barGeometry(it.start_date, it.end_date, range);
        for (const m of it.milestones ?? []) {
          if (!m.date || m.date < range.start || m.date > range.end) continue;
          const at = (dayNumber(m.date) - dayNumber(it.start_date) + 0.5) / daysBetween(it.start_date, it.end_date);
          const x = ((geo.left + at * geo.width) / 100) * laneWidth;
          // 有风险的节点先留名字；已完成的其次；没风险的在挤的时候让位
          const priority = m.risk === 'overdue' ? 0 : m.risk === 'due_soon' ? 1 : m.status === 'done' ? 2 : 3;
          boxes.push({ key: `${it.id}-${m.id}`, owner: it.id, x, width: estimateTextWidth(m.label, 0.75 * rootRem), hovered: hoveredId === it.id, lane: laneIndex, priority });
        }
      }
    }
    return placeLabels(boxes, 0.5 * rootRem);
    // openIterationId 必须在依赖里：抽屉开着（含键盘打开）的迭代要画节点名，漏了它，打开历史迭代时
    // 名字会沿用打开前的避让结果（2026-12-01 三方评审 Codex 抓到）
  }, [lanes, laneWidth, range, hoveredId, openIterationId, today, rootRem]);

  const months = useMemo(() => {
    const out: Array<{ key: string; label: string; left: number; width: number }> = [];
    const startDate = new Date(`${range.start}T00:00:00`);
    let cursor = new Date(startDate.getFullYear(), startDate.getMonth(), 1);
    while (toLocalISO(cursor) <= range.end) {
      const mStart = toLocalISO(cursor);
      const next = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 1);
      const left = Math.max(0, pctOf(mStart, range));
      const right = Math.min(100, pctOf(toLocalISO(next), range));
      if (right > left) {
        out.push({
          key: mStart,
          label: `${cursor.getMonth() === 0 ? `${cursor.getFullYear()} 年 ` : ''}${cursor.getMonth() + 1} 月`,
          left,
          width: right - left,
        });
      }
      cursor = next;
    }
    return out;
  }, [range]);

  const todayPct = pctOf(today, range);
  const todayInRange = todayPct >= 0 && todayPct <= 100;
  const todayPillText = t('iterations:timeline.todayPill', { date: today.slice(5) });
  const backToTodayVisible = useMemo(() => {
    const scroll = scrollRef.current;
    const inner = innerRef.current;
    if (!scroll || !inner || !todayInRange) return false;
    const track = inner.clientWidth - gutterPx;
    const x = (todayPct / 100) * track;
    return x < scroll.scrollLeft || x > scroll.scrollLeft + (scroll.clientWidth - gutterPx);
  }, [todayPct, todayInRange, rootRem, laneWidth, range, gutterPx]);

  const showIteration = (it: IterationTimelineRow) => {
    if (isOutOfRange(it, range)) {
      const start = it.start_date < range.start ? it.start_date : range.start;
      const end = it.end_date > range.end ? it.end_date : range.end;
      setCustomRange({ start, end, days: daysBetween(start, end) });
      setPreset('p3m');
    }
    onOpen(it.id);
  };

  const msIcon = <TriangleAlert size={13} aria-hidden="true" />;

  return (
    <section className="itl" aria-label={t('iterations:timeline.aria')} style={{ '--itl-gutter': `${gutter}rem` } as React.CSSProperties}>
      <div className="itl-toolbar">
        <Tabs
          value={customRange ? 'custom' : preset}
          onValueChange={(v) => {
            if (v === 'custom') return;
            setCustomRange(null);
            setPreset(v as RangePreset);
          }}
        >
          <TabsList aria-label={t('iterations:timeline.rangeAria')}>
            <TabsTrigger value="p3m">{t('iterations:timeline.tabP3m')}</TabsTrigger>
            <TabsTrigger value="p6m">{t('iterations:timeline.tabP6m')}</TabsTrigger>
            <TabsTrigger value="quarter">{t('iterations:timeline.tabQuarter')}</TabsTrigger>
            {customRange && <TabsTrigger value="custom">{t('iterations:timeline.tabCustom')}</TabsTrigger>}
          </TabsList>
        </Tabs>
        {outOfRange.length > 0 && (
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button type="button" variant="link" size="sm" data-testid="itl-out-of-range">
                {t('iterations:timeline.outOfRange', { count: outOfRange.length })}
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="start" className="max-h-72 overflow-y-auto">
              <DropdownMenuLabel>{t('iterations:timeline.outOfRangeTitle')}</DropdownMenuLabel>
              {outOfRange.map((it) => (
                <DropdownMenuItem key={it.id} onSelect={() => showIteration(it)} data-testid={`itl-out-of-range-${it.id}`}>
                  <span className="flex-1">{it.project_name ? `${it.project_name} · ` : ''}{it.name}</span>
                  <span className="ml-3 text-xs text-[var(--text-secondary)]">{it.start_date} ~ {it.end_date}</span>
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        )}
        <span className="itl-range-text">{range.start} ~ {range.end}</span>
        <span className="itl-toolbar-grow" />
        {backToTodayVisible && (
          <Button type="button" variant="outline" size="sm" onClick={anchorScroll} data-testid="itl-back-today">
            {t('iterations:timeline.backToToday')}
          </Button>
        )}
        <span className="itl-legend itl-legend--over">{msIcon}{t('iterations:timeline.legendOver')}</span>
        <span className="itl-legend itl-legend--shared"><Users size={13} aria-hidden="true" />{t('iterations:timeline.legendShared')}</span>
        {/* 每种会画出来的菱形在图例里各有一个名字：空心实线 = 未到，虚线 = 不适用；未排期的节点没有日期，时间线上不画 */}
        <span className="itl-legend"><span className="itl-legend-diamond itl-legend-diamond--done" aria-hidden="true" />{t('iterations:timeline.legendDone')}</span>
        <span className="itl-legend"><span className="itl-legend-diamond itl-legend-diamond--overdue" aria-hidden="true" />{t('iterations:timeline.legendOverdue')}</span>
        <span className="itl-legend"><span className="itl-legend-diamond itl-legend-diamond--due" aria-hidden="true" />{t('iterations:timeline.legendDue')}</span>
        <span className="itl-legend"><span className="itl-legend-diamond" aria-hidden="true" />{t('iterations:timeline.legendUpcoming')}</span>
        <span className="itl-legend"><span className="itl-legend-diamond itl-legend-diamond--na" aria-hidden="true" />{t('iterations:timeline.legendNa')}</span>
        <span className="itl-legend"><span className="itl-legend-line" aria-hidden="true" />{todayInRange ? t('iterations:timeline.today', { date: today.slice(5) }) : t('iterations:timeline.todayOutside')}</span>
      </div>

      {iterations.length === 0 ? (
        <div className="itl-empty" data-testid="itl-empty">
          <div className="itl-empty-title">{t('iterations:timeline.emptyTitle')}</div>
          <p className="itl-empty-hint">{t('iterations:timeline.emptyHint')}</p>
          <Button type="button" onClick={onCreate}>{t('iterations:newIteration')}</Button>
        </div>
      ) : lanes.length === 0 ? (
        <div className="itl-empty" data-testid="itl-empty-range">
          <div className="itl-empty-title">{t('iterations:timeline.emptyRangeTitle')}</div>
          <p className="itl-empty-hint">{t('iterations:timeline.emptyRangeHint')}</p>
        </div>
      ) : (
        <div className="itl-scroll" ref={scrollRef} data-testid="itl-scroll">
          <div className="itl-inner" ref={innerRef}>
            <div className="itl-head">
              <div className="itl-gutter-head">
                {t('iterations:timeline.projectColumn')}
                <PaneSplitter
                  className="it-split--gutter"
                  testId="it-split-gutter"
                  value={gutter}
                  min={GUTTER_MIN}
                  max={maxGutter}
                  label={t('iterations:split.gutterLabel')}
                  title={`${t('iterations:split.gutterLabel')} · ${t('iterations:split.resetHint')}`}
                  onChange={gutterPref.setValue}
                  onCommit={gutterPref.commit}
                  onReset={() => gutterPref.commit(null)}
                />
              </div>
              <div className="itl-months">
                {months.map((m) => {
                  const hideLabel = m.width < 3;
                  return (
                    <div key={m.key} className="itl-month" style={{ left: `${m.left}%`, width: `${m.width}%` }}>
                      {hideLabel ? '' : <span>{m.label}</span>}
                    </div>
                  );
                })}
                {todayInRange && (
                  <span className="itl-today-pill" style={{ left: `${todayPct}%` }}>{todayPillText}</span>
                )}
              </div>
            </div>
            <div className="itl-body">
              {todayInRange && <div className="itl-today-line" style={{ left: `calc(var(--itl-gutter) + (100% - var(--itl-gutter)) * ${todayPct / 100})` }} />}
              {lanes.map((lane) => (
                <div className="itl-lane" key={lane.project}>
                  <div className="itl-lane-name">
                    <span>{lane.project === UNSPECIFIED ? t('iterations:timeline.unspecifiedProject') : lane.project}</span>
                    <small>{t('iterations:timeline.countIterations', { count: lane.rows.flat().length })}</small>
                  </div>
                  <div className="itl-lane-body" style={{ height: `${lane.rows.length * 6.5}rem` }}>
                    {months.map((m) => (
                      <span key={m.key} className="itl-month-line" style={{ left: `${m.left}%` }} />
                    ))}
                    {lane.rows.flat().map((it) => {
                      const phase = phaseOf(it.start_date, it.end_date, today);
                      const geo = barGeometry(it.start_date, it.end_date, range);
                      const rowIndex = lane.rows.findIndex((r) => r.includes(it));
                      const load = it.stats?.load ?? [];
                      const summary = summarizeLoad(load);
                      const tight = summary.tight;
                      const shared = sharedByIteration.get(it.id);
                      const todo = phase === 'past' && !it.retro_date;
                      const milestoneAt = (date: string) => ((dayNumber(date) - dayNumber(it.start_date) + 0.5) / daysBetween(it.start_date, it.end_date)) * 100;
                      const plain = [
                        it.name,
                        t('iterations:timeline.items', { count: it.stats?.item_count ?? 0 }),
                        t('iterations:timeline.devPm', { value: Math.round((it.stats?.dev_pm ?? 0) * 10) / 10 }),
                        summary.over ? t('iterations:timeline.over', { count: summary.over }) : null,
                        tight ? `${tight.person} ${tight.role} ${tight.intensity_pct}%` : null,
                        shared?.count ? t('iterations:timeline.sharedTip', { names: shared.with.map((n) => `「${n}」`).join('、'), count: shared.count }) : null,
                        todo ? t('iterations:timeline.todoRetro') : null,
                      ].filter(Boolean).join(' · ');
                      const labels = (it.milestones ?? []).filter((m): m is IterationMilestone & { date: string } => Boolean(m.date) && m.date! >= range.start && m.date! <= range.end);
                      const risks = (it.milestones ?? []).filter((m) => m.risk === 'overdue' || m.risk === 'due_soon');
                      const riskOverdue = risks.some((m) => m.risk === 'overdue');
                      const riskTitle = risks.map((m) => `${m.label} ${m.date ?? ''}`).join('；');
                      const milestoneClass = (m: IterationMilestone) => {
                        if (m.not_applicable) return 'itl-ms--na';
                        if (m.status === 'done') return 'itl-ms--completed';
                        if (m.risk === 'overdue') return 'itl-ms--overdue';
                        if (m.risk === 'due_soon') return 'itl-ms--due';
                        return 'itl-ms--upcoming';
                      };
                      const labelClass = (m: IterationMilestone) => {
                        if (m.not_applicable) return 'itl-ms-label--na';
                        if (m.status === 'done') return 'itl-ms-label--completed';
                        if (m.risk === 'overdue') return 'itl-ms-label--overdue';
                        if (m.risk === 'due_soon') return 'itl-ms-label--due';
                        return 'itl-ms-label--upcoming';
                      };
                      const milestoneTitle = (m: IterationMilestone) => {
                        const state = m.not_applicable
                          ? t('iterations:timeline.na')
                          : m.status === 'done'
                            ? t('iterations:timeline.done')
                            : m.risk === 'overdue'
                              ? t('iterations:timeline.overdue', { count: Math.abs(m.risk_days ?? 0) })
                              : m.risk === 'due_soon'
                                ? (m.risk_days === 0 ? t('iterations:timeline.dueToday') : t('iterations:timeline.dueIn', { count: m.risk_days ?? 0 }))
                                : t('iterations:timeline.upcoming');
                        return `${m.label} ${m.date ?? ''} · ${state}`;
                      };
                      // 这条迭代是不是"焦点所在"：进行中、鼠标所在、或抽屉正开着——只有这些迭代画节点名，
                      // 其余迭代的菱形变淡，和当前迭代的分清归属
                      const focused = phase === 'current' || hoveredId === it.id || openIterationId === it.id;
                      return (
                        <React.Fragment key={it.id}>
                          <div
                            className={`itl-bar itl-bar--${phase} ${geo.cutLeft ? 'itl-bar--cut-left' : ''} ${geo.cutRight ? 'itl-bar--cut-right' : ''}`}
                            style={{ left: `${geo.left}%`, width: `${geo.width}%`, top: `calc(${rowIndex} * 6.5rem + 0.6rem)` }}
                            data-testid={`itl-bar-${it.id}`}
                            data-phase={phase}
                            role="button"
                            tabIndex={0}
                            title={plain}
                            aria-label={plain}
                            onClick={() => onOpen(it.id)}
                            onKeyDown={(e) => {
                              if (isImeComposing(e)) return;
                              if (e.key === 'Enter' || e.key === ' ') {
                                e.preventDefault();
                                onOpen(it.id);
                              }
                            }}
                            onMouseEnter={() => setHoveredId(it.id)}
                            onMouseLeave={() => setHoveredId((cur) => (cur === it.id ? null : cur))}
                          >
                            <span className="itl-bar-top">
                              <span className="itl-bar-name">{it.name}</span>
                              {summary.over > 0 && <span className="itl-flag itl-flag--over" title={t('iterations:timeline.over', { count: summary.over })}>{msIcon}</span>}
                              {shared?.count ? <span className="itl-flag itl-flag--shared" title={t('iterations:timeline.sharedTip', { names: shared.with.map((n) => `「${n}」`).join('、'), count: shared.count })}><Users size={13} aria-hidden="true" /></span> : null}
                              {risks.length > 0 && (
                                <span className={`itl-flag itl-flag--milestone ${riskOverdue ? 'itl-flag--milestone-overdue' : 'itl-flag--milestone-due'}`} title={riskTitle}>
                                  {msIcon}<b>{risks.length}</b>
                                </span>
                              )}
                            </span>
                            <span className="itl-bar-meta">
                              <span className="itl-meta-count">{t('iterations:timeline.items', { count: it.stats?.item_count ?? 0 })}</span>
                              <span className="itl-meta-pm">{t('iterations:timeline.devPm', { value: Math.round((it.stats?.dev_pm ?? 0) * 10) / 10 })}</span>
                              {it.unestimated_count ? <span className="itl-meta-unest">{t('iterations:timeline.unestimated', { count: it.unestimated_count })}</span> : null}
                              {summary.over ? <span className="itl-meta-over">{t('iterations:timeline.over', { count: summary.over })}</span> : null}
                              {tight && <span className="itl-meta-tight">{tight.person} {tight.role} {tight.intensity_pct}%<span className="itl-meta-window"> {windowWord(tight, it.start_date, today) === 'pre' ? t('iterations:timeline.windowPre') : t('iterations:timeline.windowIn')}</span></span>}
                              {todo && <span className="itl-meta-todo">{t('iterations:timeline.todoRetro')}</span>}
                            </span>
                            {labels.map((m) => (
                              <span
                                key={m.id}
                                className={`itl-ms ${milestoneClass(m)}${focused ? '' : ' itl-ms--dim'}`}
                                style={{ left: `${milestoneAt(m.date)}%` }}
                                title={milestoneTitle(m)}
                              />
                            ))}
                          </div>
                          <span className={`itl-ms-labels ${focused ? 'itl-ms-labels--on' : ''}`} style={{ left: `${geo.left}%`, width: `${geo.width}%`, top: `calc(${rowIndex} * 6.5rem + 4.2rem)` }}>
                            {labels.map((m) => {
                              const placement = placements.get(`${it.id}-${m.id}`);
                              const rowClass = placement?.row === 1 ? 'itl-ms-label--r2' : '';
                              const hidden = placement?.hidden === true;
                              return (
                                <span
                                  key={m.id}
                                className={`itl-ms-label ${labelClass(m)} ${rowClass} ${hidden ? 'itl-ms-label--hide' : ''}`}
                                style={{ left: `${milestoneAt(m.date)}%` }}
                                title={milestoneTitle(m)}
                                >
                                  {m.label}
                                </span>
                              );
                            })}
                          </span>
                        </React.Fragment>
                      );
                    })}
                  </div>
                </div>
              ))}
            </div>
          </div>
        </div>
      )}
    </section>
  );
}
