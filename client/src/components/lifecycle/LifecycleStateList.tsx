import { useState } from 'react';
import type { KeyboardEvent as ReactKeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Check, ChevronRight } from 'lucide-react';
import { stateLabelKey } from './LifecycleBanner';

/**
 * LifecycleStateList — 全量状态选择器 (2026-09-21 用户裁决: 状态选择不受
 * 流程约束, 任意跳转; 不合理之处由服务端告警提示, 不拦截).
 *
 * 特殊交互:
 *  - 当前态高亮不可点
 *  - 从开发侧跳"设计中" → 就地展开 暂停/释放/保留 三选
 *  - "裁决取消" → 行内二次点击确认
 *  - 待排序选"已排序" → (仅当宿主提供 onSchedule) 就地展开人数占位小表单。
 *    原"›"推进钮走的就是这条"排期时顺带占人数"的路; 需求台并入口径后由菜单承接。
 *    行详情的横幅不传 onSchedule, 行为不变。
 *  - "已启动"在 startBlocked 时置灰并注明原因: 没有需求编号不能进入已启动
 *    (2026-11-25 用户裁决,"只提醒不拦截"之下唯一的硬门槛; 服务端同样把关)。
 */
const ALL_STATES = [
  'pending_rat',
  'nok',
  'designing',
  'backlog',
  'scheduled',
  'in_iteration',
  'delivered',
  'cancelled'
] as const;

const DESIGN_SIDE = new Set(['pending_rat', 'nok', 'designing']);

export function LifecycleStateList({
  current,
  isPending,
  onTransition,
  onReopen,
  onSchedule,
  startBlocked = false
}: {
  current: string;
  isPending: boolean;
  onTransition: (to: string) => void;
  /** dev-side → designing: parent switches to the reopen drill */
  onReopen: () => void;
  /** backlog → scheduled: open the headcount-placeholder form instead of jumping straight away */
  onSchedule?: () => void;
  /** no requirement number yet: "started" is offered but locked, with the reason */
  startBlocked?: boolean;
}) {
  const { t } = useTranslation();
  const [confirmingCancel, setConfirmingCancel] = useState(false);
  const fromDevSide = !DESIGN_SIDE.has(current);

  // 菜单的键盘行为(2026-11-25 盲评 F1): 声明了 role="menu",方向键就要能在项间走。
  // 只在可操作的项之间循环; 当前态那一行和锁定的"已启动"不可聚焦,跳过。
  // Tab 不拦——焦点走出弹层由宿主关闭弹层。preventScroll 见宿主的"滚动即关"。
  const onKeyDown = (e: ReactKeyboardEvent<HTMLDivElement>) => {
    if (!['ArrowDown', 'ArrowUp', 'Home', 'End'].includes(e.key)) return;
    const items = Array.from(e.currentTarget.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])'));
    if (items.length === 0) return;
    const index = items.indexOf(document.activeElement as HTMLElement);
    const next = e.key === 'Home' ? 0
      : e.key === 'End' ? items.length - 1
        : e.key === 'ArrowDown' ? (index + 1) % items.length
          : (index - 1 + items.length) % items.length;
    e.preventDefault();
    items[next]?.focus({ preventScroll: true });
  };

  return (
    <div className="lc-state-list" data-testid="lc-state-list" role="menu" onKeyDown={onKeyDown}>
      <div className="lc-popover-title">{t('projects:lifecycle.selectorTitle')}</div>
      <div className="lc-popover-column">
        {ALL_STATES.map((s) => {
          const isCurrent = s === current;
          const isReopen = s === 'designing' && fromDevSide;
          const isSchedule = s === 'scheduled' && current === 'backlog' && !!onSchedule;
          const isStartLocked = s === 'in_iteration' && startBlocked;
          const isCancel = s === 'cancelled';

          if (isCurrent) {
            return (
              <div key={s} className="lc-state-row lc-state-row--current" role="menuitem" aria-current="true">
                <Check size={13} />
                {t(stateLabelKey(s))}
                <span className="lc-state-current-tag">{t('projects:lifecycle.currentLabel')}</span>
              </div>
            );
          }
          if (isReopen || isSchedule) {
            return (
              <button
                key={s}
                type="button"
                role="menuitem"
                className="lifecycle-btn lc-state-row"
                data-testid={isSchedule ? 'state-schedule' : 'state-reopen'}
                disabled={isPending}
                onClick={isSchedule ? onSchedule : onReopen}
              >
                {t(stateLabelKey(s))}
                <ChevronRight size={13} className="ml-auto opacity-50" aria-hidden="true" />
              </button>
            );
          }
          if (isStartLocked) {
            return (
              <button
                key={s}
                type="button"
                role="menuitem"
                className="lifecycle-btn lc-state-row lc-state-row--locked"
                data-testid="state-start-locked"
                aria-disabled="true"
                disabled
                title={t('projects:lifecycle.startBlocked')}
              >
                {t(stateLabelKey(s))}
                <span className="lc-state-lock-note">{t('projects:lifecycle.startBlocked')}</span>
              </button>
            );
          }
          if (isCancel) {
            return (
              <button
                key={s}
                type="button"
                role="menuitem"
                className={`lifecycle-btn lc-state-row lc-state-row--danger ${confirmingCancel ? 'lifecycle-btn--confirming' : ''}`}
                disabled={isPending}
                onClick={() => {
                  if (!confirmingCancel) {
                    setConfirmingCancel(true);
                    setTimeout(() => setConfirmingCancel(false), 3000);
                    return;
                  }
                  onTransition('cancelled');
                }}
              >
                {confirmingCancel ? t('projects:lifecycle.action.confirmCancel') : t(stateLabelKey(s))}
              </button>
            );
          }
          return (
            <button
              key={s}
              type="button"
              role="menuitem"
              className="lifecycle-btn lc-state-row"
              disabled={isPending}
              onClick={() => onTransition(s)}
            >
              {t(stateLabelKey(s))}
            </button>
          );
        })}
      </div>
    </div>
  );
}
