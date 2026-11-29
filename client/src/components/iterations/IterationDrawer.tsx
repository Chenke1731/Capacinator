import React, { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { TriangleAlert, X } from 'lucide-react';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { workdaysBetween } from '../../utils/workdays';
import type { IterationMilestone, IterationReadiness, IterationRiskSummary } from '../../lib/api-client';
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
  milestones?: IterationMilestone[];
  risk_summary?: IterationRiskSummary;
  readiness?: IterationReadiness;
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
const NOT_APPLICABLE_NODES = new Set(['deliverable_review', 'code', 'integration', 'test_handoff']);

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
  const [statusError, setStatusError] = useState<{ id: string; message: string } | null>(null);

  useEffect(() => {
    setConfirmingDelete(false);
    setRemoveError(null);
    setStatusError(null);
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

  const statusMutation = useMutation({
    mutationFn: ({ milestoneId, status }: { milestoneId: string; status: 'done' | 'pending' | 'not_applicable' }) =>
      api.iterations.updateMilestoneStatus(iteration!.id, milestoneId, status),
    onSuccess: () => { setStatusError(null); invalidate(); },
    onError: (err: any, variables) => setStatusError({
      id: variables.milestoneId,
      message: err?.response?.data?.message ?? t('iterations:drawer.statusFailed'),
    }),
  });

  const groups = useMemo(() => {
    const rows = iteration?.stats?.load ?? [];
    return {
      pre: rows.filter((r) => windowWord(r, iteration!.start_date, today) === 'pre'),
      inWindow: rows.filter((r) => windowWord(r, iteration!.start_date, today) === 'in'),
    };
  }, [iteration, today]);

  if (!iteration) return null;

  const allMilestones = iteration.milestones ?? [];
  const fixedMilestones = allMilestones.filter((m) => m.node_type);
  const customMilestones = allMilestones.filter((m) => !m.node_type);
  const riskSummary: IterationRiskSummary = iteration.risk_summary ?? {
    overdue: allMilestones.filter((m) => m.risk === 'overdue').length,
    due_soon: allMilestones.filter((m) => m.risk === 'due_soon').length,
    completed: allMilestones.filter((m) => m.status === 'done').length,
    not_applicable: allMilestones.filter((m) => m.not_applicable).length,
    unscheduled: allMilestones.filter((m) => m.status === 'unscheduled').length,
    upcoming: allMilestones.filter((m) => m.risk === 'upcoming').length,
  };
  const readiness: IterationReadiness = iteration.readiness ?? {
    total: items.length,
    in_iteration: 0,
    backlog: 0,
    delivered: 0,
    other: items.length,
  };
  const hasRisk = riskSummary.overdue > 0 || riskSummary.due_soon > 0;
  const canMarkNotApplicable = (m: IterationMilestone) => !m.node_type || NOT_APPLICABLE_NODES.has(m.node_type);
  // 第一行只放状态词，第二行放补充信息：一行里挤"状态 · 确认人 · 时间"会超出状态列被截断
  const milestoneStatusText = (m: IterationMilestone) => {
    if (m.not_applicable) return t('iterations:drawer.msNa');
    if (m.status === 'done') return t('iterations:drawer.msDone');
    if (m.status === 'unscheduled') return t('iterations:drawer.msUnscheduled');
    if (m.risk === 'overdue') return t('iterations:drawer.msOverdue', { count: Math.abs(m.risk_days ?? 0) });
    if (m.risk === 'due_soon') return m.risk_days === 0 ? t('iterations:drawer.msDueToday') : t('iterations:drawer.msDueIn', { count: m.risk_days ?? 0 });
    return t('iterations:drawer.msUpcoming');
  };
  const milestoneMeta = (m: IterationMilestone) => {
    if (m.status === 'done' && !m.not_applicable) {
      const when = m.completed_at ? new Date(m.completed_at) : null;
      const time = when && !Number.isNaN(when.getTime())
        ? `${String(when.getMonth() + 1).padStart(2, '0')}-${String(when.getDate()).padStart(2, '0')} ${String(when.getHours()).padStart(2, '0')}:${String(when.getMinutes()).padStart(2, '0')}`
        : '';
      // 已完成的行写"谁确认 · 什么时候"；没有记录确认人时只写时间，不留空的分隔点
      // （业务路由目前不识别操作人，所以只写时间是常态）。
      const who = m.completed_by_name?.trim();
      return who && time ? t('iterations:drawer.msDoneMeta', { who, time }) : (who ?? time);
    }
    return ownerText(m);
  };
  const milestoneClass = (m: IterationMilestone) => `itd-ms-row--${m.not_applicable ? 'na' : m.status === 'done' ? 'done' : m.risk}`;
  const ownerText = (m: IterationMilestone) => m.owner_name ?? (m.owner_id ? t('iterations:drawer.ownerUnassigned') : t('iterations:drawer.noOwner'));
  // 风险数量连同节点名写在上方横幅里；这里只列不算风险的几类，同一个数不出现两次、同一个状态一种叫法
  const msSummary = [
    riskSummary.completed ? t('iterations:drawer.msSummaryDone', { count: riskSummary.completed }) : '',
    riskSummary.not_applicable ? t('iterations:drawer.msSummaryNa', { count: riskSummary.not_applicable }) : '',
    riskSummary.unscheduled ? t('iterations:drawer.msSummaryUnscheduled', { count: riskSummary.unscheduled }) : '',
  ].filter(Boolean).join(' · ');
  // 横幅说出是哪几个节点：只给数量时，使用者得自己到下面找红字行
  const RISK_NAMES_SHOWN = 4;
  const riskNames = (risk: 'overdue' | 'due_soon') => {
    const labels = allMilestones.filter((m) => m.risk === risk).map((m) => m.label);
    return labels.length > RISK_NAMES_SHOWN ? `${labels.slice(0, RISK_NAMES_SHOWN).join('、')}…` : labels.join('、');
  };

  const milestoneRow = (m: IterationMilestone) => {
    const pending = statusMutation.isPending && statusMutation.variables?.milestoneId === m.id;
    const error = statusError?.id === m.id ? statusError.message : null;
    return (
      <div key={m.id} className={`itd-ms-row ${milestoneClass(m)}`} data-testid={`itd-ms-${m.id}`} data-status={m.not_applicable ? 'na' : m.status}>
        <span className={`itd-ms-dot itd-ms-dot--${m.not_applicable ? 'na' : m.status === 'done' ? 'done' : m.risk}`} aria-hidden="true" />
        <span className="itd-ms-name" title={m.label}>{m.label}</span>
        <span className="itd-ms-date">{m.not_applicable ? '—' : m.date?.slice(5) ?? t('iterations:drawer.msUnscheduled')}</span>
        <span className="itd-ms-status">
          {milestoneStatusText(m)}
          <small>{milestoneMeta(m)}</small>
        </span>
        <span className="itd-ms-actions">
          {m.status === 'done' ? (
            <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => statusMutation.mutate({ milestoneId: m.id, status: 'pending' })}>
              {t('iterations:drawer.undo')}
            </Button>
          ) : m.not_applicable ? (
            <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => statusMutation.mutate({ milestoneId: m.id, status: 'pending' })}>
              {t('iterations:drawer.restore')}
            </Button>
          ) : (
            <>
              <Button type="button" variant="outline" size="sm" disabled={pending} onClick={() => statusMutation.mutate({ milestoneId: m.id, status: 'done' })}>
                {t('iterations:drawer.confirm')}
              </Button>
              {canMarkNotApplicable(m) && (
                <Button type="button" variant="ghost" size="sm" disabled={pending} onClick={() => statusMutation.mutate({ milestoneId: m.id, status: 'not_applicable' })}>
                  {t('iterations:drawer.markNa')}
                </Button>
              )}
            </>
          )}
        </span>
        {error && <p className="itd-error" role="alert">{error}</p>}
      </div>
    );
  };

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

          {hasRisk && (
            <div className={`itd-risk-banner ${riskSummary.overdue > 0 ? 'is-overdue' : 'is-due'}`} role="status" data-testid="itd-risk-banner">
              <TriangleAlert size={14} aria-hidden="true" />
              {riskSummary.overdue > 0 && <span>{t('iterations:drawer.riskOverdue', { count: riskSummary.overdue, names: riskNames('overdue') })}</span>}
              {riskSummary.overdue > 0 && riskSummary.due_soon > 0 && <span className="itd-risk-sep">·</span>}
              {riskSummary.due_soon > 0 && <span>{t('iterations:drawer.riskDue', { count: riskSummary.due_soon, names: riskNames('due_soon') })}</span>}
            </div>
          )}

          <section className="itd-block">
            <div className="itd-block-head">
              <span>{t('iterations:drawer.milestonesTitle')}</span>
              {msSummary && <small>{msSummary}</small>}
            </div>
            <div className="itd-ready" data-testid="itd-ready">
              {t('iterations:drawer.readiness', { total: readiness.total, started: readiness.in_iteration, backlog: readiness.backlog, delivered: readiness.delivered })}
              {/* "其他"是系统里的兜底分类：写出这三类之外每一条需求的实际状态 */}
              {readiness.other_states?.length
                ? readiness.other_states.map((s) => t('iterations:drawer.readinessState', { state: t(`projects:lifecycle.state.${s.state}`, { defaultValue: s.state }), count: s.count })).join('')
                : readiness.other > 0 ? t('iterations:drawer.readinessOther', { count: readiness.other }) : ''}
            </div>
            {fixedMilestones.map((m) => milestoneRow(m))}
            {customMilestones.length > 0 && (
              <div className="itd-ms-custom-head">{t('iterations:drawer.customNodes')}</div>
            )}
            {customMilestones.map((m) => milestoneRow(m))}
          </section>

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
