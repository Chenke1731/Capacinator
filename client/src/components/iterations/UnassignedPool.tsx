import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { ChevronDown, GripVertical } from 'lucide-react';
import { api } from '../../lib/api-client';
import { asList } from '../../lib/apiPayload';
import { queryKeys } from '../../lib/queryKeys';
import { categoryOfTypeName } from '../../lib/projectCategories';
import { isAttachedClient } from '../../lib/iterationAttach';
import { useToast } from '../../hooks/use-toast';
import { ToastAction } from '../ui/toast';
import { Button } from '../ui/button';
import { DropdownMenu, DropdownMenuContent, DropdownMenuGroup, DropdownMenuItem, DropdownMenuLabel, DropdownMenuSeparator, DropdownMenuTrigger } from '../ui/dropdown-menu';
import { phaseOf, summarizeLoad, type LoadRow } from './timelineMath';
import { useAllProjects } from './useAllProjects';

export interface PoolIteration {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  project_name?: string | null;
  stats?: { item_count?: number; load?: LoadRow[] };
}

interface UnassignedPoolProps {
  iterations: PoolIteration[];
  today: string;
  anchorProjectId?: string | null;
  onAttachFailed?: () => void;
  /** 用户拖出来的宽度（rem）；null/undefined = 由 CSS 响应式决定 */
  widthRem?: number | null;
  sectionRef?: React.Ref<HTMLElement>;
}

const TERMINAL = new Set(['delivered', 'cancelled']);

interface PoolRow {
  id: string;
  name: string;
  short: string;
  priority: number;
  state: string;
  alert: boolean;
  primaryDev: string;
}

interface PoolEntry {
  kind: 'family' | 'row';
  head?: PoolRow;
  item?: PoolRow;
  kids: PoolRow[];
  sort: { priority: number; name: string };
}

const shortName = (name: string, parentName: string): string =>
  name.startsWith(`${parentName}:`) ? name.slice(parentName.length + 1) : name;

/**
 * 左栏：未排需求（设计 §6）。
 * 口径 = 需求类 ∧ 服务端 iteration_attached 为 false ∧ 非终态；橙色竖条用服务端
 * NO_ITERATION 告警（含父需求行）。挂接用自绘菜单，选一个即保存，可撤销。
 */
export function UnassignedPool({ iterations, today, anchorProjectId, widthRem, sectionRef }: UnassignedPoolProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { toast } = useToast();
  const [errorByProject, setErrorByProject] = useState<Record<string, string>>({});

  const { data: projectsResp, isLoading } = useAllProjects();

  const entries = useMemo<PoolEntry[]>(() => {
    const all = asList<any>(projectsResp);
    const pool = all.filter((p) => categoryOfTypeName(p.project_type_name) === 'demand'
      && p.lifecycle_state && !TERMINAL.has(p.lifecycle_state) && !isAttachedClient(p));
    const parentIds = new Set(all.map((p: any) => p.parent_id).filter(Boolean));
    const heads = pool.filter((p: any) => parentIds.has(p.id));
    const headIds = new Set(heads.map((p: any) => p.id));
    const row = (p: any, parentName?: string): PoolRow => ({
      id: p.id,
      name: p.name,
      short: parentName ? shortName(p.name, parentName) : p.name,
      priority: p.priority ?? 5,
      state: p.lifecycle_state,
      alert: Array.isArray(p.lifecycle_warnings) && p.lifecycle_warnings.includes('NO_ITERATION'),
      primaryDev: p.primary_dev?.person_name ?? '',
    });
    const byParent = new Map<string, any[]>();
    for (const p of pool) {
      if (headIds.has(p.id)) continue;
      const key = p.parent_id ?? '';
      byParent.set(key, [...(byParent.get(key) ?? []), p]);
    }
    const out: PoolEntry[] = [];
    for (const head of heads) {
      const kids = byParent.get(head.id) ?? [];
      if (!kids.length) continue;
      out.push({
        kind: 'family',
        head: row(head),
        kids: kids.sort((a, b) => (a.priority ?? 5) - (b.priority ?? 5) || String(a.name).localeCompare(String(b.name)))
          .map((k) => row(k, head.name)),
        sort: { priority: head.priority ?? 5, name: head.name },
      });
    }
    for (const [parentId, rows] of byParent) {
      if (parentId && headIds.has(parentId)) continue;
      for (const p of rows) out.push({ kind: 'row', item: row(p), kids: [], sort: { priority: p.priority ?? 5, name: p.name } });
    }
    out.sort((a, b) => a.sort.priority - b.sort.priority || a.sort.name.localeCompare(b.sort.name));
    return out;
  }, [projectsResp]);

  const leaves = entries.flatMap((e) => (e.kind === 'family' ? e.kids : e.item ? [e.item] : []));
  const alertCount = entries.reduce((n, e) => n
    + (e.kind === 'family' ? (e.head?.alert ? 1 : 0) : (e.item?.alert ? 1 : 0))
    + e.kids.filter((k) => k.alert).length, 0);
  const waitingCount = leaves.length;
  const showDevColumn = leaves.some((r) => r.primaryDev) || entries.some((e) => e.head?.primaryDev);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
  };

  const attachMutation = useMutation({
    mutationFn: ({ projectId, iterationId }: { projectId: string; iterationId: string | null }) =>
      api.projects.update(projectId, { iteration_id: iterationId } as any),
    onSuccess: (_data, vars) => {
      invalidate();
      setErrorByProject((cur) => {
        const next = { ...cur };
        delete next[vars.projectId];
        return next;
      });
      const name = iterations.find((it) => it.id === vars.iterationId)?.name ?? '';
      if (!vars.iterationId) return;
      toast({
        title: t('iterations:pool.attached', { name }),
        action: (
          <ToastAction altText={t('iterations:pool.undo')} onClick={() => attachMutation.mutate({ projectId: vars.projectId, iterationId: null })}>
            {t('iterations:pool.undo')}
          </ToastAction>
        ),
      });
    },
    onError: (err: any, vars) => {
      setErrorByProject((cur) => ({ ...cur, [vars.projectId]: err?.response?.data?.message ?? t('iterations:pool.attachFailed') }));
    },
  });

  // 拖动挂接（设计 10.2）：指针事件；0.3rem 位移才算开始；已结束的段不是放置目标；
  // 写入中禁用把手；Esc / 指针被收回 → 取消；边缘自动滚动。
  const dragRef = useRef<any>(null);
  const listenersRef = useRef<{ move?: any; up?: any; cancel?: any; key?: any }>({});
  const [draggingId, setDraggingId] = useState<string | null>(null);
  const [dragBlocked, setDragBlocked] = useState(false);

  useEffect(() => { setDragBlocked(attachMutation.isPending); }, [attachMutation.isPending]);

  const clearDragVisuals = () => {
    document.querySelectorAll('.itl-bar--drop').forEach((el) => el.classList.remove('itl-bar--drop'));
  };

  const detachListeners = () => {
    const l = listenersRef.current;
    if (l.move) window.removeEventListener('pointermove', l.move);
    if (l.up) window.removeEventListener('pointerup', l.up);
    if (l.cancel) window.removeEventListener('pointercancel', l.cancel);
    if (l.key) window.removeEventListener('keydown', l.key, true);
    listenersRef.current = {};
  };

  const finishDrag = (iterationId?: string) => {
    const d = dragRef.current;
    dragRef.current = null;
    detachListeners();
    setDraggingId(null);
    clearDragVisuals();
    if (d?.started && iterationId) {
      attachMutation.mutate({ projectId: d.rowId, iterationId });
    }
  };

  const barUnder = (x: number, y: number): HTMLElement | null => {
    const el = document.elementFromPoint(x, y) as HTMLElement | null;
    const bar = el?.closest('[data-testid^="itl-bar-"]') as HTMLElement | null;
    return bar && bar.dataset.phase !== 'past' ? bar : null;
  };

  const startDrag = (ev: React.PointerEvent, row: PoolRow) => {
    if (dragBlocked || ev.button !== 0) return;
    if ((ev.target as HTMLElement).closest('button, a, input, [role="menuitem"]')) return;
    const rootRem = parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
    const d = { rowId: row.id, x0: ev.clientX, y0: ev.clientY, started: false };
    dragRef.current = d;
    const move = (e: PointerEvent) => {
      if (!d.started) {
        if (Math.hypot(e.clientX - d.x0, e.clientY - d.y0) < 0.3 * rootRem) return;
        d.started = true;
        setDraggingId(d.rowId);
      }
      const scroll = document.querySelector('[data-testid="itl-scroll"]') as HTMLElement | null;
      if (scroll) {
        const r = scroll.getBoundingClientRect();
        if (e.clientX > r.right - 2 * rootRem) scroll.scrollLeft += 16;
        else if (e.clientX < r.left + 2 * rootRem) scroll.scrollLeft -= 16;
        if (e.clientY > r.bottom) scroll.scrollTop += 12;
      }
      const bar = barUnder(e.clientX, e.clientY);
      document.querySelectorAll('.itl-bar--drop').forEach((el) => { if (el !== bar) el.classList.remove('itl-bar--drop'); });
      if (bar) bar.classList.add('itl-bar--drop');
    };
    const up = (e: PointerEvent) => {
      const bar = barUnder(e.clientX, e.clientY);
      finishDrag(bar?.getAttribute('data-testid')?.replace('itl-bar-', '') ?? undefined);
    };
    const cancel = () => finishDrag();
    const key = (e: KeyboardEvent) => { if (e.key === 'Escape') { e.preventDefault(); finishDrag(); } };
    listenersRef.current = { move, up, cancel, key };
    window.addEventListener('pointermove', move);
    window.addEventListener('pointerup', up);
    window.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', key, true);
  };

  useEffect(() => () => { detachListeners(); clearDragVisuals(); }, []);

  const groups = useMemo(() => {
    const g: Record<'current' | 'future' | 'past', PoolIteration[]> = { current: [], future: [], past: [] };
    for (const it of iterations) g[phaseOf(it.start_date, it.end_date, today)].push(it);
    g.past.sort((a, b) => b.end_date.localeCompare(a.end_date));
    g.current.sort((a, b) => a.start_date.localeCompare(b.start_date));
    g.future.sort((a, b) => a.start_date.localeCompare(b.start_date));
    return g;
  }, [iterations, today]);

  const attachMenu = (row: PoolRow) => {
    const renderItem = (it: PoolIteration) => {
      const summary = summarizeLoad(it.stats?.load);
      const loadText = summary.over
        ? t('iterations:pool.loadOver', { count: summary.over })
        : summary.tight
          ? `${summary.tight.person} ${summary.tight.role} ${summary.tight.intensity_pct}%`
          : t('iterations:pool.noLoad');
      return (
        <DropdownMenuItem
          key={it.id}
          data-testid={`itp-attach-${row.id}-${it.id}`}
          onSelect={() => attachMutation.mutate({ projectId: row.id, iterationId: it.id })}
        >
          <span className="itp-menu-item">
            <span className="itp-menu-name">{it.project_name ? `${it.project_name} · ` : ''}{it.name}</span>
            <span className="itp-menu-meta">{it.start_date} ~ {it.end_date} · {t('iterations:timeline.items', { count: it.stats?.item_count ?? 0 })} · {loadText}</span>
          </span>
        </DropdownMenuItem>
      );
    };
    const group = (label: string, list: PoolIteration[]) => (list.length ? (
      <DropdownMenuGroup>
        <DropdownMenuLabel>{label}</DropdownMenuLabel>
        {list.map(renderItem)}
      </DropdownMenuGroup>
    ) : null);
    return (
      <DropdownMenu>
        <DropdownMenuTrigger asChild>
          <Button type="button" variant="outline" size="sm" className="itp-attach" aria-label={t('iterations:pool.attach')}>
            {t('iterations:pool.attach')}
            <ChevronDown size={13} aria-hidden="true" />
          </Button>
        </DropdownMenuTrigger>
        <DropdownMenuContent align="start" className="max-h-80 overflow-y-auto">
          <DropdownMenuLabel>{t('iterations:pool.pickTitle')}</DropdownMenuLabel>
          {iterations.length === 0 ? (
            <div className="itp-menu-empty">{t('iterations:pool.pickEmpty')}</div>
          ) : (
            <>
              {group(t('iterations:pool.groupCurrent'), groups.current)}
              {groups.current.length > 0 && groups.future.length > 0 && <DropdownMenuSeparator />}
              {group(t('iterations:pool.groupFuture'), groups.future)}
              {(groups.current.length > 0 || groups.future.length > 0) && groups.past.length > 0 && <DropdownMenuSeparator />}
              {group(t('iterations:pool.groupPast'), groups.past)}
            </>
          )}
        </DropdownMenuContent>
      </DropdownMenu>
    );
  };

  const rowView = (row: PoolRow, child = false) => {
    const isAnchor = anchorProjectId === row.id;
    return (
      <div
        key={row.id}
        className={`itp-row ${child ? 'itp-row--child' : ''} ${row.alert ? 'itp-row--alert' : ''} ${isAnchor ? 'itp-row--anchor' : ''} ${draggingId === row.id ? 'itp-row--dragging' : ''}`}
        data-testid={`itp-row-${row.id}`}
        title={row.alert ? t('iterations:pool.alertHint') : undefined}
        onPointerDown={(e) => startDrag(e, row)}
      >
        <span className="itp-grip" aria-hidden="true"><GripVertical size={13} /></span>
        <span className={`itp-prio itp-prio--${row.priority}`}>P{row.priority}</span>
        <Link className="itp-name" to={`/projects/${row.id}`} title={row.name}>{row.short}</Link>
        <span className={`lifecycle-state-badge lifecycle-state-badge--${row.state}`}>{t(`projects:lifecycle.state.${row.state}`, { defaultValue: row.state })}</span>
        {showDevColumn && <span className="itp-dev">{row.primaryDev || '—'}</span>}
        {attachMenu(row)}
        {errorByProject[row.id] && <span className="itp-row-error" data-testid={`itp-attach-error-${row.id}`}>{errorByProject[row.id]}</span>}
      </div>
    );
  };

  return (
    <section
      className="itp"
      aria-label={t('iterations:pool.title')}
      data-testid="itp-pool"
      ref={sectionRef}
      style={widthRem != null ? { flexBasis: `${widthRem}rem`, flexGrow: 0, flexShrink: 0 } : undefined}
    >
      <header className="itp-head">
        <div className="itp-title">
          <span className="itp-title-name">{t('iterations:pool.title')}</span>
          <span className="itp-title-num" data-testid="itp-waiting">{waitingCount}</span>
          <span className="itp-title-unit">{t('iterations:pool.countUnit')}</span>
          {alertCount > 0 && (
            <span className="itp-alert-legend" title={t('iterations:pool.alertHint')} data-testid="itp-alert-count">
              <i aria-hidden="true" />
              {t('iterations:pool.alert')}
              <b>{alertCount}</b>
            </span>
          )}
        </div>
        <p className="itp-hint">{t('iterations:pool.hint')}</p>
      </header>
      <div className="itp-body">
        {isLoading ? (
          <p className="itp-empty-hint">{t('iterations:pool.loading')}</p>
        ) : waitingCount === 0 && entries.length === 0 ? (
          <div className="itp-empty" data-testid="itp-empty">
            <div className="itp-empty-title">{t('iterations:pool.empty')}</div>
            <p className="itp-empty-hint">{t('iterations:pool.emptyHint')}</p>
            <Link className="itp-empty-link" to="/projects">{t('iterations:pool.goProjects')}</Link>
          </div>
        ) : (
          entries.map((e) => (e.kind === 'family' ? (
            <React.Fragment key={e.head!.id}>
              <div
                className={`itp-group ${e.head!.alert ? 'itp-group--alert' : ''}`}
                data-testid={`itp-group-${e.head!.id}`}
                title={t('iterations:pool.aggregateHint')}
              >
                <span className="itp-name itp-name--head" title={`${e.head!.name} · ${t('iterations:pool.aggregateHint')}`}>{e.head!.name}</span>
                <span className={`lifecycle-state-badge lifecycle-state-badge--${e.head!.state}`}>{t(`projects:lifecycle.state.${e.head!.state}`, { defaultValue: e.head!.state })}</span>
              </div>
              {e.kids.map((k) => rowView(k, true))}
            </React.Fragment>
          ) : (
            rowView(e.item as PoolRow)
          )))
        )}
      </div>
    </section>
  );
}
