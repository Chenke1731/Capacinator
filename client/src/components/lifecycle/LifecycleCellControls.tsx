import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { ChevronDown } from 'lucide-react';
import { useQuery } from '@tanstack/react-query';
import { PopoverPortal } from '../PopoverPortal';
import { queryKeys } from '../../lib/queryKeys';
import { api } from '../../lib/api-client';
import { asList } from '@/lib/apiPayload';
import { useLifecycleTransition } from './useLifecycleTransition';
import { stateLabelKey } from './LifecycleBanner';
import { LifecycleStateList } from './LifecycleStateList';
import { FormSelect } from '../ui/FormSelect';

/**
 * LifecycleCellControls — 列表页就地推进生命周期 (2026-09-21 用户裁决:
 * 状态流转必须在列表页直接可操作, 不进详情).
 *
 * 交互(2026-11-25 用户裁决起只有一个入口):
 *  - 状态徽章带下拉箭头, 点开 = 全量状态菜单 (非模态, fixed 定位不被表格裁剪):
 *    选下一态即推进; NOK; 退回三选(暂停/释放/保留); 取消(二次点击确认);
 *    待排序选"已排序"→ 就地展开人数占位小表单(日期留空=项目周期)。
 *  - 徽章旁原有一个一点即生效的"›"推进钮。它长得像"展开", 浏览时容易误点,
 *    而推进之后多数情况退不回去, 所以并进了菜单: 从点 1 下变成点 2 下。
 *  - 没有需求编号时"已启动"置灰并注明"需先分解"(唯一的硬门槛, 服务端同样把关)。
 */

type PopoverMode = 'actions' | 'reopen' | 'schedule';

export function LifecycleCellControls({ project }: { project: any }) {
  const { t } = useTranslation();
  const state: string = project.lifecycle_state;
  const transition = useLifecycleTransition(project.id);

  const [mode, setMode] = useState<PopoverMode | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pos, setPos] = useState({ top: -9999, left: -9999 });
  const anchorRef = useRef<HTMLSpanElement>(null);
  const badgeRef = useRef<HTMLButtonElement>(null);
  const anchorRectRef = useRef<DOMRect | null>(null);
  const popRef = useRef<HTMLDivElement>(null);

  // Pool form state (schedule popover)
  const [poolForm, setPoolForm] = useState({ role_id: '', headcount: '2', start_date: '', end_date: '' });

  const { data: roles } = useQuery({
    queryKey: queryKeys.roles.list(),
    queryFn: async () => {
      const response = await api.roles.list();
      const payload = response.data as any;
      return asList(payload);
    },
    enabled: mode === 'schedule'
  });
  const roleList = asList(roles);
  const devRole = roleList.find((r: { id: string; name: string }) => r.name === '开发');
  useEffect(() => {
    if (devRole && !poolForm.role_id) setPoolForm((f) => ({ ...f, role_id: devRole.id }));
  }, [devRole?.id]);

  // Close on outside pointer-down / Escape
  useEffect(() => {
    if (!mode) return;
    // 角色下拉（FormSelect）的内容 portal 到 body：焦点/点击/滚动落在它上面
    // 不算离开本弹层——否则下拉一打开就被当成"焦点出去了"直接关掉整个弹层
    const isOwnUi = (target: EventTarget | null) => {
      if (!(target instanceof Node)) return false;
      if (popRef.current?.contains(target) || anchorRef.current?.contains(target)) return true;
      return target instanceof Element && !!target.closest('[role="listbox"]');
    };
    const onDown = (e: MouseEvent) => {
      if (isOwnUi(e.target)) return;
      closePopover();
    };
    const onKey = (e: KeyboardEvent) => {
      if (e.key !== 'Escape') return;
      // 下拉展开时 ESC 先收起下拉（它自己处理），不连带关闭弹层
      if (e.target instanceof Element && e.target.closest('[role="listbox"]')) return;
      closePopover();
      // 焦点归还徽章: 弹层里的菜单项随弹层卸载,不还焦点,焦点就掉到页面顶上
      badgeRef.current?.focus();
    };
    // 滚动即关: 位置只在打开那一刻算一次(见下),表格一滚弹层就留在原地、对不上所在的行——
    // 与单元格气泡(useCellPopover)同一口径。弹层自己的内部滚动不算。
    const onScroll = (e: Event) => {
      if (isOwnUi(e.target)) return;
      closePopover();
    };
    document.addEventListener('mousedown', onDown);
    document.addEventListener('keydown', onKey);
    document.addEventListener('scroll', onScroll, true);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('keydown', onKey);
      document.removeEventListener('scroll', onScroll, true);
    };
  }, [mode]);

  function closePopover() {
    setMode(null);
    setError(null);
  }

  function openPopover(next: PopoverMode) {
    anchorRectRef.current = anchorRef.current?.getBoundingClientRect() ?? null;
    setError(null);
    setMode(next);
  }

  // 这个弹层声明了菜单角色,就要有菜单的键盘行为(2026-11-25 盲评 F1): 打开即把焦点移到
  // 第一个可操作项,方向键在项间走(LifecycleStateList),焦点走出弹层就关(见弹层的 onBlur)。
  // 徽章本身不进 Tab 序——整张看板只有名称是键盘入口(每行 ≤5 个停点),键盘从行详情进状态。
  // preventScroll: 聚焦若带动滚动,会被上面的"滚动即关"当成表格滚了而立刻关掉
  useLayoutEffect(() => {
    if (!mode) return;
    popRef.current?.querySelector<HTMLElement>('button:not([disabled]), input, select')?.focus({ preventScroll: true });
  }, [mode]);

  // Position the popover against its REAL rendered height (same frame, no
  // flicker). Strategy: below the anchor → above if below doesn't fit → the
  // roomier side clamped into the viewport when neither fits. The popover
  // never detaches from its anchor and never leaves the screen.
  useLayoutEffect(() => {
    if (!mode) return;
    const rect = anchorRectRef.current;
    const el = popRef.current;
    if (!rect || !el) return;

    const width = el.offsetWidth; /* 自适应宽度(2026-09-23),不再硬编码 270 */
    const h = el.offsetHeight;
    const margin = 6;
    const spaceBelow = window.innerHeight - rect.bottom - margin - 8;
    const spaceAbove = rect.top - margin - 8;

    let top: number;
    if (h <= spaceBelow) {
      top = rect.bottom + margin;
    } else if (h <= spaceAbove) {
      top = rect.top - h - margin;
    } else {
      top = spaceBelow >= spaceAbove ? rect.bottom + margin : rect.top - h - margin;
      top = Math.max(8, Math.min(top, window.innerHeight - h - 8));
    }

    const left = Math.max(8, Math.min(rect.left, window.innerWidth - width - 12));
    setPos({ top, left });
  }, [mode]);

  const doTransition = (to: string, extra: Record<string, unknown> = {}) => {
    setError(null);
    transition.mutate(
      { to, ...extra },
      {
        /* React Query invalidate 与组件重渲染竞争;用 setTimeout 确保
           重渲染完成后再关弹窗(rAF 不够——实测仍被吞, 2026-09-23) */
        onSuccess: () => setTimeout(() => closePopover(), 100),
        onError: (err: any) =>
          setError(err?.response?.data?.error || err?.message || t('projects:lifecycle.quick.transitionFailed'))
      }
    );
  };

  const warnings: string[] = Array.isArray(project.lifecycle_warnings) ? project.lifecycle_warnings : [];
  // 需求编号门禁(2026-11-25): 没有编号不能进入已启动——与服务端同一判断,这里是看得见的提前告知
  const startBlocked = !String(project.external_number ?? '').trim();

  const btn = 'lifecycle-btn';
  const btnPrimary = 'lifecycle-btn lifecycle-btn-primary';

  return (
    <span
      ref={anchorRef}
      className="lifecycle-cell"
      onClick={(e) => e.stopPropagation()} // row click must not fire from the controls
    >
      {/* 状态是一个带下拉箭头的按钮(死线已迁出状态列,逾期警示走告警层)。SR 行不进此格(页面侧状态分布)。 */}
      <span className="lifecycle-cell-badges">
        <span className={`lifecycle-capsule lifecycle-capsule--${state}`}>
          <button
            ref={badgeRef}
            type="button"
            tabIndex={-1}
            className={`lifecycle-state-badge lifecycle-state-badge--${state} lifecycle-badge-btn`}
            data-testid="lifecycle-badge-btn"
            aria-haspopup="menu"
            aria-expanded={mode !== null}
            onClick={() => (mode ? closePopover() : openPopover('actions'))}
            title={
              warnings.length > 0
                ? `${t('projects:lifecycle.quick.more')} · ${t('projects:lifecycle.warningDot')}: ${warnings.map((w) => t(`projects:lifecycle.warnings.${w}`)).join('；')}`
                : t('projects:lifecycle.quick.more')
            }
          >
            {t(stateLabelKey(state))}
            <ChevronDown size={12} className="lifecycle-badge-caret" aria-hidden="true" />
          </button>
        </span>
      </span>

      {mode && (
        <PopoverPortal>
        <div
          ref={popRef}
          className={`lc-popover ${mode === 'actions' ? 'lc-state-pop' : ''}`}
          style={{ top: pos.top, left: pos.left }}
          onBlur={(e) => {
            // 焦点走到弹层和徽章之外(如 Tab 离开)就关。焦点掉到页面上(点了不可聚焦的地方)
            // 不在这里处理——那由上面的外点处理,免得弹层内容切换时自己把自己关掉。
            // 角色下拉的内容 portal 到 body：焦点进下拉不算离开（同上面的 isOwnUi 口径）
            const next = e.relatedTarget as Element | null;
            if (!next) return;
            if (popRef.current?.contains(next) || anchorRef.current?.contains(next)) return;
            if (next.closest('[role="listbox"]')) return;
            closePopover();
          }}
        >
          {/* ---- schedule form (待排序 → 已排序: 顺带填人数占位) ---- */}
          {mode === 'schedule' && (
            <>
              <div className="lc-popover-title">{t('projects:lifecycle.scheduleForm.title')}</div>
              <div className="lc-popover-form">
                <label>
                  {t('projects:lifecycle.scheduleForm.role')}
                  <FormSelect
                    testId="lc-popover-role-select"
                    value={poolForm.role_id}
                    onChange={(value) => setPoolForm({ ...poolForm, role_id: value })}
                    emptyLabel={t('projects:staffing.selectRole')}
                    options={roleList.map((r: { id: string; name: string }) => ({ value: r.id, label: r.name }))}
                  />
                </label>
                <label>
                  {t('projects:lifecycle.scheduleForm.headcount')}
                  <input
                    type="number" min="0.5" max="10" step="0.5"
                    value={poolForm.headcount}
                    onChange={(e) => setPoolForm({ ...poolForm, headcount: e.target.value })}
                  />
                </label>
                <div className="lc-popover-dates">
                  <label>
                    {t('common:startDate')}
                    <input type="date" value={poolForm.start_date}
                           placeholder={t('projects:lifecycle.quick.dateAuto')}
                           onChange={(e) => setPoolForm({ ...poolForm, start_date: e.target.value })} />
                  </label>
                  <label>
                    {t('common:endDate')}
                    <input type="date" value={poolForm.end_date}
                           onChange={(e) => setPoolForm({ ...poolForm, end_date: e.target.value })} />
                  </label>
                </div>
                <button
                  type="button"
                  className={btnPrimary}
                  disabled={transition.isPending || !poolForm.role_id}
                  onClick={() =>
                    doTransition('scheduled', {
                      pool: {
                        role_id: poolForm.role_id,
                        headcount: Number(poolForm.headcount),
                        start_date: poolForm.start_date || null,
                        end_date: poolForm.end_date || null
                      }
                    })
                  }
                >
                  {t('projects:lifecycle.scheduleForm.confirm')}
                </button>
                <div className="lc-popover-hint">{t('projects:lifecycle.quick.dateAutoHint')}</div>
              </div>
            </>
          )}

          {/* ---- reopen options (退回三选) ---- */}
          {mode === 'reopen' && (
            <>
              <div className="lc-popover-title">{t('projects:lifecycle.reopenForm.title')}</div>
              <div className="lc-popover-column">
                <button type="button" className={btn} disabled={transition.isPending}
                        onClick={() => doTransition('designing', { dev_assignments_action: 'pause' })}>
                  {t('projects:lifecycle.reopenForm.pauseDev')}
                </button>
                <button type="button" className="lifecycle-btn lifecycle-btn-danger" disabled={transition.isPending}
                        onClick={() => doTransition('designing', { dev_assignments_action: 'release' })}>
                  {t('projects:lifecycle.reopenForm.releaseDev')}
                </button>
                <button type="button" className={btn} disabled={transition.isPending}
                        onClick={() => doTransition('designing', { dev_assignments_action: 'keep' })}>
                  {t('projects:lifecycle.reopenForm.keepDev')}
                </button>
              </div>
              <div className="lc-popover-hint">{t('projects:lifecycle.reopenForm.hint')}</div>
            </>
          )}

          {/* ---- full state selector (flow-free, warnings advise) ---- */}
          {mode === 'actions' && (
            <LifecycleStateList
              current={state}
              isPending={transition.isPending}
              startBlocked={startBlocked}
              onTransition={(to) => doTransition(to)}
              onReopen={() => setMode('reopen')}
              onSchedule={() => setMode('schedule')}
            />
          )}

          {error && <div className="lc-popover-error">{error}</div>}
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}
