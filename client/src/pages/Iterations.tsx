import React, { useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { CalendarRange } from 'lucide-react';
import { api } from '../lib/api-client';
import { asList } from '../lib/apiPayload';
import { queryKeys } from '../lib/queryKeys';
import { categoryOfTypeName } from '../lib/projectCategories';
import { isAttachedClient } from '../lib/iterationAttach';
import { LoadingSpinner } from '../components/ui/LoadingSpinner';
import { ErrorMessage } from '../components/ui/ErrorMessage';
import { Button } from '../components/ui/button';
import { IterationFormDialog } from '../components/iterations/IterationFormDialog';
import { IterationDrawer } from '../components/iterations/IterationDrawer';
import { IterationTimeline, type IterationTimelineRow } from '../components/iterations/IterationTimeline';
import { UnassignedPool } from '../components/iterations/UnassignedPool';
import { PaneSplitter } from '../components/iterations/PaneSplitter';
import { clampRem, useStoredRem } from '../components/iterations/useStoredRem';
import { useAllProjects } from '../components/iterations/useAllProjects';
import { parallelEntries, sharedPeople, toLocalISO } from '../components/iterations/timelineMath';
import './Iterations.css';

/**
 * 迭代页（设计 §5–§15）。两栏占满：左栏未排需求、右栏按项目分行的排产时间表，
 * 点段开右侧抽屉（含复盘），点选或拖拽挂接。旧的就地 CRUD 卡已由对话框取代。
 */

const TERMINAL = new Set(['delivered', 'cancelled']);

type AnchorState =
  | { kind: 'none' }
  | { kind: 'loading' }
  | { kind: 'missing' }
  | { kind: 'unsupported' }
  | { kind: 'aggregate' }
  | { kind: 'ended'; state: string }
  | { kind: 'assigned'; iterationId: string; iterationName: string }
  | { kind: 'highlight' };

export function Iterations() {
  const { t } = useTranslation();
  const [searchParams] = useSearchParams();
  const anchorProjectId = searchParams.get('projectId');
  const today = toLocalISO(new Date());
  const [formOpen, setFormOpen] = useState(false);
  const [formTarget, setFormTarget] = useState<IterationTimelineRow | null>(null);
  const [openId, setOpenId] = useState<string | null>(null);
  const boardRef = useRef<HTMLDivElement | null>(null);
  const poolRef = useRef<HTMLElement | null>(null);
  const [boardW, setBoardW] = useState(0);
  const [autoPoolRem, setAutoPoolRem] = useState(17);

  // 左栏/时间表分隔条（设计 2026-11-27）：池宽记忆 14–30rem，上限同时受板宽 45% 约束。
  const rootRem = typeof document !== 'undefined'
    ? Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16
    : 16;
  const poolPref = useStoredRem('iterations-pool-width-v1', { min: 14, max: 30, fallback: null });
  const maxPoolRem = Math.max(14, boardW ? Math.min(30, (boardW * 0.45) / rootRem) : 30);
  const poolWidthRem = poolPref.value == null ? null : clampRem(poolPref.value, 14, maxPoolRem);

  // 没有用户值时，拖动要从眼睛看到的响应式宽度起步（17/20/23rem）
  useLayoutEffect(() => {
    const el = poolRef.current;
    if (!el) return;
    const rem = el.getBoundingClientRect().width / rootRem;
    if (rem > 0) setAutoPoolRem(rem);
  }, [boardW, poolWidthRem, rootRem]);

  const { data: itersResp, isLoading, error } = useQuery({
    queryKey: queryKeys.iterations.list(),
    staleTime: 0,
    queryFn: async () => (await api.iterations.list()).data,
  });
  const iterations: IterationTimelineRow[] = useMemo(() => asList<IterationTimelineRow>(itersResp), [itersResp]);

  // 页面先渲染加载态，板子在数据回来后才挂载：依赖里必须带上 isLoading，
  // 否则首次 effect 拿不到 boardRef，板宽永远 0、左栏 45% 上限失效。
  useLayoutEffect(() => {
    const el = boardRef.current;
    if (!el) return;
    const update = () => setBoardW(el.clientWidth);
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const ro = new ResizeObserver(update);
    ro.observe(el);
    return () => ro.disconnect();
  }, [isLoading]);

  const { data: allProjectsResp } = useAllProjects();
  const allProjects = useMemo(() => asList<any>(allProjectsResp), [allProjectsResp]);

  const anchorQuery = useQuery({
    queryKey: queryKeys.projects.detail(anchorProjectId ?? ''),
    enabled: Boolean(anchorProjectId),
    queryFn: () => api.projects.get(anchorProjectId!),
  });

  const parentIds = useMemo(() => new Set(allProjects.map((p: any) => p.parent_id).filter(Boolean)), [allProjects]);

  const anchor: AnchorState = useMemo(() => {
    if (!anchorProjectId) return { kind: 'none' };
    if (anchorQuery.isLoading) return { kind: 'loading' };
    if (anchorQuery.isError) return { kind: 'missing' };
    const detail: any = (anchorQuery.data as any)?.data ?? anchorQuery.data;
    if (!detail?.id) return { kind: 'missing' };
    if (categoryOfTypeName(detail.project_type_name) !== 'demand') return { kind: 'unsupported' };
    if (parentIds.has(detail.id)) return { kind: 'aggregate' };
    if (detail.lifecycle_state && TERMINAL.has(detail.lifecycle_state)) return { kind: 'ended', state: detail.lifecycle_state };
    if (isAttachedClient(detail)) {
      const it = iterations.find((x) => x.id === detail.iteration_id);
      return { kind: 'assigned', iterationId: detail.iteration_id, iterationName: it?.name ?? '' };
    }
    return { kind: 'highlight' };
  }, [anchorProjectId, anchorQuery.isLoading, anchorQuery.isError, anchorQuery.data, parentIds, iterations]);

  const parallelMap = useMemo(() => parallelEntries(iterations as any), [iterations]);
  const sharedMap = useMemo(() => {
    const m = new Map<string, { count: number; with: string[] }>();
    for (const it of iterations) m.set(it.id, sharedPeople(parallelMap.get(it.id)));
    return m;
  }, [iterations, parallelMap]);

  const openIteration = openId ? iterations.find((x) => x.id === openId) ?? null : null;
  const openItems = useMemo(
    () => (openIteration ? allProjects.filter((p: any) => p.iteration_id === openIteration.id && p.lifecycle_state) : []),
    [openIteration, allProjects],
  );

  const openForm = (it: IterationTimelineRow | null) => {
    setFormTarget(it);
    setFormOpen(true);
  };

  if (isLoading) return <LoadingSpinner />;
  if (error) return <ErrorMessage message={(error as any)?.message || String(error)} />;

  const anchorBanner = anchor.kind !== 'none' && anchor.kind !== 'loading' && anchor.kind !== 'highlight' ? (
    <div className={`it-anchor it-anchor--${anchor.kind}`} role="status" data-testid="iterations-anchor-banner">
      <span>
        {anchor.kind === 'assigned' && t('iterations:anchor.assigned', { name: anchor.iterationName })}
        {anchor.kind === 'unsupported' && t('iterations:anchor.unsupported')}
        {anchor.kind === 'aggregate' && t('iterations:anchor.aggregate')}
        {anchor.kind === 'missing' && t('iterations:anchor.missing')}
        {anchor.kind === 'ended' && t('iterations:anchor.ended', { state: t(`projects:lifecycle.state.${anchor.state}`, { defaultValue: anchor.state }) })}
      </span>
      {anchor.kind === 'assigned' && (
        <Button type="button" variant="outline" size="sm" data-testid="iterations-anchor-view-iteration" onClick={() => setOpenId(anchor.iterationId)}>
          {t('iterations:anchor.viewTimeline')}
        </Button>
      )}
      {anchor.kind === 'unsupported' && (
        <Button type="button" variant="outline" size="sm" onClick={() => { window.location.href = '/projects'; }}>
          {t('iterations:anchor.gotoProjects')}
        </Button>
      )}
    </div>
  ) : null;

  return (
    <div className="iterations-page">
      <header className="it-head">
        <div>
          <h1>{t('iterations:title')}</h1>
          <p className="it-subtitle">{t('iterations:page.subtitle')}</p>
        </div>
        <div className="it-head-actions">
          <Button type="button" onClick={() => openForm(null)} data-testid="it-new-iteration">
            <CalendarRange size={15} aria-hidden="true" />
            {t('iterations:newIteration')}
          </Button>
        </div>
      </header>

      {anchorBanner}

      <div className="it-board" ref={boardRef}>
        <UnassignedPool
          iterations={iterations as any}
          today={today}
          anchorProjectId={anchor.kind === 'highlight' ? anchorProjectId : null}
          widthRem={poolWidthRem}
          sectionRef={poolRef}
        />
        <PaneSplitter
          className="it-split--pool"
          testId="it-split-pool"
          value={poolWidthRem ?? autoPoolRem}
          min={14}
          max={maxPoolRem}
          label={t('iterations:split.poolLabel')}
          title={`${t('iterations:split.poolLabel')} · ${t('iterations:split.resetHint')}`}
          onChange={poolPref.setValue}
          onCommit={poolPref.commit}
          onReset={() => poolPref.commit(null)}
        />
        <IterationTimeline
          iterations={iterations}
          today={today}
          anchorIterationId={anchor.kind === 'assigned' ? anchor.iterationId : null}
          openIterationId={openId}
          sharedByIteration={sharedMap}
          onOpen={setOpenId}
          onCreate={() => openForm(null)}
        />
      </div>

      <IterationDrawer
        iteration={openIteration as any}
        today={today}
        items={openItems}
        parallel={openId ? parallelMap.get(openId) ?? [] : []}
        onClose={() => setOpenId(null)}
        onEdit={(it) => { setOpenId(null); openForm(it as any); }}
      />

      <IterationFormDialog
        open={formOpen}
        iteration={formTarget as any}
        projectNames={iterations.map((it: any) => it.project_name).filter(Boolean)}
        onClose={() => setFormOpen(false)}
      />
    </div>
  );
}

export default Iterations;
