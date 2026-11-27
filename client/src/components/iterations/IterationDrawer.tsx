import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { X } from 'lucide-react';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { workdaysBetween } from '../../utils/workdays';
import { Button } from '../ui/button';
import { RetroDialog } from './RetroDialog';
import {
  addDays,
  phaseOf,
  windowWord,
  daysBetween,
  type LoadRow,
  type ParallelEntry,
} from './timelineMath';

interface DrawerIteration {
  id: string;
  name: string;
  start_date: string;
  end_date: string;
  project_name?: string | null;
  retro_date?: string | null;
  retro_summary?: string | null;
  unestimated_count?: number;
  milestones?: Array<{ id: string; label: string; date: string }>;
  stats?: { item_count?: number; se_pm?: number; mde_pm?: number; dev_pm?: number; load?: LoadRow[] };
}

interface IterationDrawerProps {
  iteration: DrawerIteration | null;
  today: string;
  items: any[];
  parallel: ParallelEntry[];
  onClose: () => void;
  onEdit: (it: DrawerIteration) => void;
}

const fmtPm = (v: number | null | undefined): string => String(Math.round((v ?? 0) * 10) / 10);

/** 迭代情况抽屉（设计 §8）：手写的非模态右侧栏（不用 Radix——它会圈住 Tab），点另一段只换内容 */
export function IterationDrawer({ iteration, today, items, parallel, onClose, onEdit }: IterationDrawerProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const contentRef = useRef<HTMLDivElement | null>(null);
  const retroRef = useRef<HTMLParagraphElement | null>(null);
  const retroToggleRef = useRef<HTMLButtonElement | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState(false);
  const [retroOpen, setRetroOpen] = useState(false);
  const [retroExpanded, setRetroExpanded] = useState(false);
  const [retroClamped, setRetroClamped] = useState(false);
  const [removeError, setRemoveError] = useState<string | null>(null);

  useEffect(() => {
    setConfirmingDelete(false);
    setRemoveError(null);
    setRetroExpanded(false);
  }, [iteration?.id]);

  // 复盘总结折叠到 5 行，只有真的截断了才给"展开"（短总结不出现多余按钮）。
  // jsdom 量不到高度，长文本按长度兜底，浏览器里以实际截断为准。
  useLayoutEffect(() => {
    if (!iteration?.retro_date) { setRetroClamped(false); return; }
    if (retroExpanded) return;
    const el = retroRef.current;
    if (!el) { setRetroClamped(false); return; }
    setRetroClamped(el.scrollHeight > el.clientHeight + 1);
  }, [iteration?.id, iteration?.retro_date, iteration?.retro_summary, retroExpanded]);

  const retroLongText = (iteration?.retro_summary?.length ?? 0) > 160;
  const showRetroToggle = Boolean(iteration?.retro_date && iteration?.retro_summary) && (retroClamped || retroLongText);

  // 展开后总结长高，吸底操作区会盖住"收起"——把抽屉滚到按钮露在操作区上方，
  // 否则展开容易、收起要点走一步。只补差额，不把整页滚走。
  useLayoutEffect(() => {
    if (!retroExpanded) return;
    const drawer = contentRef.current;
    const toggle = retroToggleRef.current;
    const foot = drawer?.querySelector('.itd-foot') as HTMLElement | null;
    if (!drawer || !toggle || !foot) return;
    const overlap = toggle.getBoundingClientRect().bottom - foot.getBoundingClientRect().top;
    if (overlap > 0) drawer.scrollTop += overlap + 8;
  }, [retroExpanded]);

  useEffect(() => {
    if (!iteration) return;
    const onDown = (ev: PointerEvent) => {
      const target = ev.target as HTMLElement | null;
      if (!target) return;
      if (contentRef.current?.contains(target)) return;
      if (target.closest('[data-testid="retro-dialog"]') || target.closest('[data-testid="iteration-form-dialog"]')) return;
      if (target.closest('[data-testid^="itl-bar-"]')) return; // 点另一段：只换内容
      onClose();
    };
    document.addEventListener('pointerdown', onDown, true);
    return () => document.removeEventListener('pointerdown', onDown, true);
  }, [iteration, onClose]);

  useEffect(() => {
    if (!iteration) return;
    const previous = document.activeElement as HTMLElement | null;
    contentRef.current?.focus();
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        onClose();
      }
    };
    document.addEventListener('keydown', onKey, true);
    return () => {
      document.removeEventListener('keydown', onKey, true);
      if (previous && document.contains(previous)) previous.focus();
    };
  }, [iteration?.id, onClose]);

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
  };

  const removeMutation = useMutation({
    mutationFn: (projectId: string) => api.projects.update(projectId, { iteration_id: null } as any),
    onSuccess: () => { setRemoveError(null); invalidate(); },
    onError: (err: any) => setRemoveError(err?.response?.data?.message ?? t('iterations:drawer.removeFailed')),
  });

  const deleteMutation = useMutation({
    mutationFn: (id: string) => api.iterations.delete(id),
    onSuccess: () => { invalidate(); onClose(); },
    onError: (err: any) => setRemoveError(err?.response?.data?.message ?? t('iterations:drawer.deleteFailed')),
  });

  const groups = useMemo(() => {
    const rows = iteration?.stats?.load ?? [];
    return {
      pre: rows.filter((r) => windowWord(r, iteration!.start_date, today) === 'pre'),
      inWindow: rows.filter((r) => windowWord(r, iteration!.start_date, today) === 'in'),
    };
  }, [iteration, today]);

  if (!iteration) return null;

  const phase = phaseOf(iteration.start_date, iteration.end_date, today);
  const totalDays = daysBetween(iteration.start_date, iteration.end_date);
  const elapsed = Math.min(totalDays, Math.max(0, daysBetween(iteration.start_date, today)));
  const workdaysLeft = phase === 'current' ? workdaysBetween(addDays(today, 1), iteration.end_date) : null;
  const itemCount = iteration.stats?.item_count ?? items.length;

  const loadRow = (r: LoadRow, index: number) => {
    const pct = r.intensity_pct;
    const over = pct !== null && Number(pct) > 100;
    return (
      <div key={`${r.role}-${r.person_id ?? r.person}-${index}`} className={`itd-load ${over ? 'itd-load--over' : ''} ${pct === null ? 'itd-load--none' : ''}`} title={r.alloc_pct != null ? t('iterations:drawer.alloc', { pct: r.alloc_pct }) : undefined} data-testid={`itd-load-${r.person_id ?? r.person}`}>
        <span className="itd-load-who">{r.person}</span>
        <span className="itd-role">{r.role}</span>
        <span className="itd-load-pm">{t('iterations:drawer.pmValue', { value: fmtPm(r.pm) })}</span>
        <span className="itd-load-bar">
          <span className="itd-load-track"><i style={{ width: `${pct === null ? 0 : Math.min(100, Math.max(0, Number(pct)))}%` }} /></span>
          {over && <b className="itd-load-more">+{Math.round(Number(pct) - 100)}%</b>}
        </span>
        <span className="itd-load-pct">{pct === null ? t('iterations:drawer.noData') : `${pct}%`}</span>
      </div>
    );
  };

  const loadGroup = (rows: LoadRow[], basis: 'pre' | 'in') => {
    if (!rows.length) return null;
    // 老响应/录制数据可能没有 window：回落到迭代窗口，页面不因缺字段崩
    const windowOf = (r: LoadRow) => r.window ?? { start: iteration.start_date, end: iteration.end_date };
    const start = rows.map((r) => windowOf(r).start).sort()[0];
    const end = rows.map((r) => windowOf(r).end).sort().slice(-1)[0];
    return (
      <div className="itd-load-group" data-testid={`itd-load-group-${basis}`}>
        <div className="itd-load-group-title">
          <span>{basis === 'pre' ? t('iterations:drawer.windowPre') : t('iterations:drawer.windowIn')}</span>
          <small>{start} ~ {end} · {t('iterations:drawer.workdays', { count: workdaysBetween(start, end) })}</small>
        </div>
        {rows.map(loadRow)}
      </div>
    );
  };

  return (
    <div
      ref={contentRef}
      className="itd"
      data-testid="itd-drawer"
      role="dialog"
      aria-modal="false"
      aria-labelledby="itd-title"
      tabIndex={-1}
    >
      <div className="itd-bar">
        <span className="itd-crumb">{t('iterations:drawer.title')}</span>
        <span className="itd-grow" />
        <Button type="button" variant="ghost" size="icon" aria-label={t('iterations:drawer.close')} data-testid="itd-close" onClick={onClose}>
          <X size={16} />
        </Button>
      </div>

      <h2 id="itd-title" className="itd-title">{iteration.name}</h2>
          <div className="itd-sub">
            {iteration.project_name ? `${iteration.project_name} · ` : ''}
            {t('iterations:drawer.windowLine', { start: iteration.start_date, end: iteration.end_date })}
            {workdaysLeft !== null && ` · ${t('iterations:drawer.daysLeft', { count: workdaysLeft })}`}
          </div>

          <div className="itd-progress" aria-hidden="true"><i style={{ width: `${Math.round((elapsed / totalDays) * 100)}%` }} /></div>

          <div className="itd-stats">
            <div><span className="itd-stat-num">{itemCount}</span><span className="itd-stat-label">{t('iterations:drawer.statsItems')}</span></div>
            <div><span className="itd-stat-num">{fmtPm(iteration.stats?.se_pm)}</span><span className="itd-stat-label">{t('iterations:drawer.statsSe')}</span></div>
            <div><span className="itd-stat-num">{fmtPm(iteration.stats?.mde_pm)}</span><span className="itd-stat-label">{t('iterations:drawer.statsMde')}</span></div>
            <div><span className="itd-stat-num">{fmtPm(iteration.stats?.dev_pm)}</span><span className="itd-stat-label">{t('iterations:drawer.statsDev')}</span></div>
          </div>
          {Boolean(iteration.unestimated_count) && (
            <p className="itd-note" data-testid="itd-unestimated">{t('iterations:timeline.unestimated', { count: iteration.unestimated_count })}</p>
          )}

          <section className="itd-block">
            <div className="itd-block-head">
              <span>{t('iterations:drawer.loadTitle')}</span>
              <small>{t('iterations:drawer.loadByWindow')}</small>
            </div>
            {(iteration.stats?.load ?? []).length === 0 ? (
              <p className="itd-note">{t('iterations:drawer.noLoad')}</p>
            ) : (
              <>
                {loadGroup(groups.pre, 'pre')}
                {loadGroup(groups.inWindow, 'in')}
                <p className="itd-note">{t('iterations:drawer.loadRule')}</p>
              </>
            )}
          </section>

          <section className="itd-block">
            <div className="itd-block-head"><span>{t('iterations:drawer.parallelTitle')}</span><small>{parallel.length}</small></div>
            {parallel.length === 0 ? (
              <p className="itd-note">{t('iterations:drawer.parallelNone')}</p>
            ) : (
              parallel.map((p) => (
                <div key={`${p.personId ?? p.person}-${p.otherId}`} className="itd-parallel" data-testid="itd-parallel-row">
                  <b>{p.person}</b>
                  <span>{p.otherName}（{p.otherWindow.start} ~ {p.otherWindow.end}）</span>
                  <em>{t('iterations:drawer.overlapDays', { count: p.days })}</em>
                </div>
              ))
            )}
          </section>

          <section className="itd-block">
            <div className="itd-block-head"><span>{t('iterations:drawer.itemsTitle')}</span><small>{items.length}</small></div>
            {items.length === 0 ? (
              <p className="itd-note">{t('iterations:drawer.itemsEmpty')}</p>
            ) : (
              items.map((p) => (
                <div key={p.id} className="itd-item" data-testid={`itd-item-${p.id}`}>
                  <span className={`itp-prio itp-prio--${p.priority ?? 5}`}>P{p.priority ?? 5}</span>
                  <Link className="itd-item-name" to={`/projects/${p.id}`}>{p.name}</Link>
                  {p.lifecycle_state && (
                    <span className={`lifecycle-state-badge lifecycle-state-badge--${p.lifecycle_state}`}>
                      {t(`projects:lifecycle.state.${p.lifecycle_state}`, { defaultValue: p.lifecycle_state })}
                    </span>
                  )}
                  <span className="itd-item-dev">{p.primary_dev?.person_name ?? '—'}</span>
                  <Button type="button" variant="ghost" size="sm" onClick={() => removeMutation.mutate(p.id)} disabled={removeMutation.isPending} data-testid={`itd-remove-${p.id}`}>
                    {t('iterations:drawer.remove')}
                  </Button>
                </div>
              ))
            )}
            {removeError && <p className="itd-error" role="alert">{removeError}</p>}
          </section>

          <section className="itd-block">
            <div className="itd-block-head"><span>{t('iterations:drawer.retroTitle')}</span><small>{iteration.retro_date ?? (phase === 'past' ? t('iterations:drawer.retroTodo') : t('iterations:drawer.retroNone'))}</small></div>
            {iteration.retro_date ? (
              <>
                <p ref={retroRef} className={`itd-retro${retroExpanded ? ' itd-retro--open' : ''}`} data-testid="itd-retro-summary">{iteration.retro_summary || t('iterations:drawer.noData')}</p>
                {showRetroToggle && (
                  <Button ref={retroToggleRef} type="button" variant="outline" size="sm" className="itd-retro-toggle" data-testid="itd-retro-toggle" onClick={() => setRetroExpanded((v) => !v)}>
                    {retroExpanded ? t('iterations:drawer.retroCollapse') : t('iterations:drawer.retroExpand')}
                  </Button>
                )}
                <Button type="button" variant="outline" size="sm" onClick={() => setRetroOpen(true)}>{t('iterations:drawer.retroEdit')}</Button>
              </>
            ) : phase === 'past' ? (
              <Button type="button" variant="outline" size="sm" onClick={() => setRetroOpen(true)} data-testid="itd-retro-record">{t('iterations:drawer.retroRecord')}</Button>
            ) : (
              <p className="itd-note">{t('iterations:drawer.retroNone')}</p>
            )}
          </section>

          <section className="itd-block">
            <div className="itd-block-head"><span>{t('iterations:drawer.milestonesTitle')}</span></div>
            {(iteration.milestones ?? []).length === 0 ? (
              <p className="itd-note">{t('iterations:drawer.noData')}</p>
            ) : (
              (iteration.milestones ?? []).map((m) => (
                <div key={m.id} className="itd-ms-row"><span>{m.label}</span><span>{m.date}</span></div>
              ))
            )}
          </section>

          <div className="itd-foot">
            <Button type="button" variant="outline" onClick={() => onEdit(iteration)}>{t('iterations:drawer.edit')}</Button>
            <Button
              type="button"
              variant="outline"
              disabled={itemCount > 0}
              onClick={() => {
                if (!confirmingDelete) {
                  setConfirmingDelete(true);
                  setTimeout(() => setConfirmingDelete(false), 3000);
                  return;
                }
                deleteMutation.mutate(iteration.id);
              }}
              data-testid="itd-delete"
            >
              {confirmingDelete ? t('iterations:drawer.deleteConfirm') : t('iterations:drawer.delete')}
            </Button>
            {itemCount > 0 && <span className="itd-note">{t('iterations:drawer.deleteBlocked', { count: itemCount })}</span>}
          </div>

          <RetroDialog open={retroOpen} iteration={iteration} onClose={() => setRetroOpen(false)} />
    </div>
  );
}
