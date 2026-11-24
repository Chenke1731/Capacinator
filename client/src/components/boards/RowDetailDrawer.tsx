import { useEffect, useRef, type ReactNode } from 'react';
import { createPortal } from 'react-dom';
import { X } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { locateFieldOf } from '../../lib/warningActions';
import { conflictDroppedCount, conflictPeople, formatPct, overdueLine, personRoleLabel, utilizationPct } from '../../lib/riskDetails';

/**
 * U16 行详情侧栏(2026-10-18,IP-06d): 列预设/窄视口下隐藏的字段在此完整承接。
 * 可键盘到达——行内按钮打开,Esc/关闭钮关闭,打开时焦点落关闭钮;只读呈现,
 * 编辑仍在格子与详情页(侧栏不复制编辑态)。字段直读 board-feed 行事实,
 * 无新增请求;告警给全文,不再依赖 title 悬停。
 *
 * U17(2026-10-18 第四批): 告警区升格为问题面板——每码一张卡片:
 * 原因(既有全文)/排产影响/推荐动作 + 对应字段定位(字段卡高亮) +
 * “只看同类问题”(回调宿主设筛选)。卡片内容是建议,不是生命周期门禁。
 */
export function RowDetailDrawer({ row, childRows, focusSection, onClose, onFilterWarning, priorityLabel }: {
  row: Record<string, any>;
  childRows?: Record<string, any>[];
  /** 'warnings' = 由告警 chip 进入,滚动聚焦告警区 */
  focusSection?: 'warnings' | null;
  onClose: () => void;
  onFilterWarning?: (code: string) => void;
  /** I21b/③: 与表格同格式的优先级标签（P2·9） */
  priorityLabel?: string;
}) {
  const { t } = useTranslation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const warnRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    closeRef.current?.focus();
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && onClose();
    document.addEventListener('keydown', onKey);
    if (focusSection === 'warnings' && warnRef.current) {
      warnRef.current.scrollIntoView?.({ block: 'start' }); // jsdom 无此 API,可选调用
    }
    return () => document.removeEventListener('keydown', onKey);
  }, [onClose, focusSection]);

  const warnings: string[] = Array.isArray(row.lifecycle_warnings) ? row.lifecycle_warnings : [];
  /* I33 风险明细：直读 board-feed 行；残缺条目由 riskDetails 丢弃并把丢弃的人数报出来，不会显示"undefined%" */
  const conflictList = conflictPeople(row);
  const conflictDropped = conflictDroppedCount(row);
  const overdueText = overdueLine(row);
  const iter = row.iteration;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  /* I21b/③: 组行聚合从既有 childRows 就地算——侧栏与表格同口径 */
  const sumDesign = (kind: 'se' | 'mde') => {
    let sum: number | null = null;
    for (const c of childRows ?? []) {
      const v = c.design_estimates?.[kind];
      if (v != null) sum = round2((sum ?? 0) + Number(v));
    }
    return sum;
  };
  const childSe = sumDesign('se');
  const childMde = sumDesign('mde');
  const se = [
    row.se_assignment
      ? `${row.se_assignment.person_name} · ${row.se_assignment.allocation_pct}%`
      : (row.design_estimates?.se != null ? `${t('projects:rowDetail.estimateOnly')} ${row.design_estimates.se}pm` : null),
    childSe != null ? `Σ ${childSe}pm` : null
  ].filter(Boolean).join(' · ') || '—';
  const mde = [
    row.mde_assignment
      ? `${row.mde_assignment.person_name} · ${row.mde_assignment.allocation_pct}%`
      : (row.design_estimates?.mde != null ? `${t('projects:rowDetail.estimateOnly')} ${row.design_estimates.mde}pm` : null),
    childMde != null ? `Σ ${childMde}pm` : null
  ].filter(Boolean).join(' · ') || '—';
  const childPrimaryCount = new Set(
    (childRows ?? []).map((c: any) => c.primary_dev?.person_name).filter(Boolean)
  ).size;
  const primary = row.primary_dev
    ? [
        row.primary_dev.person_name,
        row.primary_dev.allocation_pct != null ? `${row.primary_dev.allocation_pct}%` : null,
        row.primary_dev.start_date || row.primary_dev.end_date
          ? `${row.primary_dev.start_date ? String(row.primary_dev.start_date).slice(0, 10) : '?'} → ${row.primary_dev.end_date ? String(row.primary_dev.end_date).slice(0, 10) : '?'}`
          : null
      ].filter(Boolean).join(' · ')
    : childPrimaryCount > 0
      ? t('projects:rowDetail.primaryHeadcount', { count: childPrimaryCount })
      : t('projects:primaryDev.none');
  const childIterations = (childRows ?? []).map((c: any) => c.iteration).filter(Boolean);
  const childIterNames = [...new Set(childIterations.map((i: any) => i.name))];
  const childIterStart = childIterations.map((i: any) => i.start_date).filter(Boolean).sort()[0];
  const childIterEnd = childIterations.map((i: any) => i.end_date).filter(Boolean).sort().at(-1);
  const iterText = iter
    ? `${iter.name}${iter.start_date ? ` (${iter.start_date} → ${iter.end_date ?? '?'})` : ''}`
    : childIterNames.length
      ? `${childIterNames.join('、')}${childIterStart ? ` (${childIterStart} → ${childIterEnd ?? '?'})` : ''}`
      : t('projects:iteration.unscheduled');
  const tags = (row.tags ?? []).map((tag: any) => tag.name).join('、') || '—';
  /* 批 2D/2E: 组行只读聚合从既有 childRows 就地算(零状态传递)——
     release 聚合 + 父子估值对比(键盘可达的解释入口,补齐 title 悬停) */
  const childReleases = [...new Set((childRows ?? []).map((c: any) => c.release_version).filter(Boolean))];
  const sumBy = (pick: (e: any) => number | null | undefined) => {
    let sum: number | null = null;
    for (const c of childRows ?? []) {
      const v = pick(c.estimation_summary);
      if (v != null) sum = round2((sum ?? 0) + Number(v));
    }
    return sum;
  };
  const childKloc = sumBy((e) => e?.kloc);
  const childPm = sumBy((e) => e?.pm);
  const diffPart = (own: number | null | undefined, child: number | null) =>
    own != null && child != null && own !== child ? t('projects:rowDetail.childEstimateDiff', { diff: round2(own - child) }) : '';
  /** U17: 当前行告警的定位字段集合——字段卡高亮即“定位对应字段” */
  const locateFields = new Set(warnings.map((w) => locateFieldOf(w)).filter(Boolean) as string[]);

  const Field = ({ fieldKey, label, children: content }: { fieldKey: string; label: string; children: ReactNode }) => (
    <div
      data-field={fieldKey}
      className={`row-detail-field${locateFields.has(fieldKey) ? ' row-detail-field--locate' : ''}`}
    >
      <dt>{label}</dt>
      <dd>{content}</dd>
    </div>
  );

  return createPortal(
    <aside
      data-testid="row-detail-drawer"
      className="row-detail-drawer"
      role="dialog"
      aria-label={t('projects:rowDetail.title', { name: row.name })}
    >
      <div className="row-detail-head">
        <strong className="row-detail-title">{row.name}</strong>
        <button
          type="button"
          ref={closeRef}
          className="req-icon-btn"
          title={t('projects:rowDetail.close')}
          onClick={onClose}
        >
          <X size={14} />
        </button>
      </div>
      <dl className="row-detail-fields">
        <Field fieldKey="number" label={t('projects:board.colNumber')}>
          {row.external_number || (row.seq_number != null ? `CAP-${row.seq_number}` : '—')}
        </Field>
        <Field fieldKey="component" label={t('projects:board.filterComponent')}>{row.component || '—'}</Field>
        <Field fieldKey="subtype" label={t('projects:board.filterSubtype')}>{row.project_sub_type_name || '—'}</Field>
        <Field fieldKey="lifecycle" label={t('projects:lifecycleColumn')}>
          {row.lifecycle_state ? t(`projects:lifecycle.state.${row.lifecycle_state}`) : '—'}
        </Field>
        <Field fieldKey="kloc" label={t('projects:board.colKloc')}>
          {row.estimation_summary?.kloc ?? '—'}
        </Field>
        <Field fieldKey="effort" label={t('projects:board.colEffort')}>
          {row.estimation_summary?.pm ?? '—'}
        </Field>
        <Field fieldKey="se" label={t('projects:board.colSe')}>{se}</Field>
        <Field fieldKey="mde" label={t('projects:board.colMde')}>{mde}</Field>
        <Field fieldKey="version" label={t('projects:board.colVersion')}>{row.product_version || '—'}</Field>
        <Field fieldKey="release" label={t('projects:board.colRelease')}>{row.release_version || (childReleases.length ? childReleases.join('、') : t('projects:version.releasePlaceholder'))}</Field>
        <Field fieldKey="iter" label={t('projects:board.colIteration')}>
          {iterText}
        </Field>
        <Field fieldKey="priority" label={t('projects:board.colPriority')}>{priorityLabel ?? '—'}</Field>
        <Field fieldKey="primary" label={t('projects:board.colPrimary')}>{primary}</Field>
        <Field fieldKey="tags" label={t('projects:tags.label')}>{tags}</Field>
      </dl>
      {childRows && childRows.length > 0 && (
        <div className="row-detail-child-estimate">
          <div className="row-detail-children-title">{t('projects:rowDetail.childEstimateTitle')}</div>
          <div className="row-detail-child-estimate-row">
            {t('projects:rowDetail.childEstimateKloc', {
              own: row.estimation_summary?.kloc ?? '—',
              child: childKloc ?? '—',
              diff: diffPart(row.estimation_summary?.kloc, childKloc)
            })}
          </div>
          <div className="row-detail-child-estimate-row">
            {t('projects:rowDetail.childEstimatePm', {
              own: row.estimation_summary?.pm ?? '—',
              child: childPm ?? '—',
              diff: diffPart(row.estimation_summary?.pm, childPm)
            })}
          </div>
        </div>
      )}
      {/* I33 风险明细：冲突 = 谁 / 利用率（人员页那个数；可用率不是 100% 的人另列分配与可用率）/ 本需求占多少
          （整表，悬停提示只给前几人）；逾期 = 计划完成日与天数。直读 board-feed 行，无新增请求；
          行上没有明细时回落到通用提示 */}
      {(row.has_conflict === true || row.is_overdue === true) && (
        <div className="row-detail-warnings" data-testid="drawer-risk">
          <div className="row-detail-warnings-title">{t('projects:rowDetail.riskSection')}</div>
          {row.has_conflict === true && (
            <div className="row-detail-warn-card" data-testid="drawer-risk-conflict">
              <div className="row-detail-warn-cause">
                {conflictList.length > 0
                  ? t('projects:rowDetail.riskConflictTitle', { count: conflictList.length })
                  : t('projects:board.riskConflict')}
              </div>
              {conflictList.length > 0 ? (
                <>
                  <table
                    className="row-detail-risk-table"
                    aria-label={t('projects:rowDetail.riskConflictTitle', { count: conflictList.length })}
                  >
                    <colgroup>
                      <col className="row-detail-risk-col-person" />
                      <col className="row-detail-risk-col-load" />
                      <col className="row-detail-risk-col-share" />
                    </colgroup>
                    <thead>
                      <tr>
                        <th scope="col">{t('projects:rowDetail.riskConflictPersonCol')}</th>
                        <th scope="col" className="row-detail-risk-num" title={t('projects:rowDetail.riskConflictLoadTitle')}>
                          {t('projects:rowDetail.riskConflictLoadCol')}
                        </th>
                        <th scope="col" className="row-detail-risk-num" title={t('projects:rowDetail.riskConflictShareTitle')}>
                          {t('projects:rowDetail.riskConflictShareCol')}
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {conflictList.map((person) => {
                        const roleLabel = personRoleLabel(person);
                        return (
                          <tr key={person.person_id}>
                            <td>
                              <span className="row-detail-risk-part">{person.person_name}</span>
                              {roleLabel && <span className="row-detail-risk-part row-detail-risk-role">{roleLabel}</span>}
                            </td>
                            <td className="row-detail-risk-num">
                              <span className="row-detail-risk-nowrap row-detail-risk-over">{formatPct(utilizationPct(person))}%</span>
                              {person.availability_pct !== 100 && (
                                <>
                                  <span className="row-detail-risk-sub">{t('projects:rowDetail.riskConflictAlloc', { total: formatPct(person.person_total_pct) })}</span>
                                  <span className="row-detail-risk-sub">{t('projects:rowDetail.riskConflictAvail', { available: formatPct(person.availability_pct) })}</span>
                                </>
                              )}
                            </td>
                            <td className="row-detail-risk-num row-detail-risk-share">{formatPct(person.allocation_pct)}%</td>
                          </tr>
                        );
                      })}
                    </tbody>
                  </table>
                  {conflictDropped > 0 && (
                    <div className="row-detail-warn-impact" data-testid="drawer-risk-conflict-dropped">
                      {t('projects:rowDetail.riskConflictDropped', { count: conflictDropped })}
                    </div>
                  )}
                  <div className="row-detail-warn-impact">{t('projects:rowDetail.riskConflictFootnote')}</div>
                </>
              ) : (
                <div className="row-detail-warn-impact">{t('projects:rowDetail.riskConflictHint')}</div>
              )}
            </div>
          )}
          {row.is_overdue === true && (
            <div className="row-detail-warn-card" data-testid="drawer-risk-overdue">
              <div className="row-detail-warn-cause">{t('projects:board.riskOverdue')}</div>
              <div className="row-detail-warn-impact">{overdueText ?? t('projects:rowDetail.riskOverdueHint')}</div>
            </div>
          )}
        </div>
      )}
      <div ref={warnRef} data-warn-section className="row-detail-warnings">
        <div className="row-detail-warnings-title">{t('projects:rowDetail.warnings')}</div>
        {warnings.length === 0 && <div className="row-detail-warn-empty">{t('projects:rowDetail.noWarnings')}</div>}
        {warnings.map((w) => (
          <div key={w} className="row-detail-warn-card">
            <div className="row-detail-warn-cause">{t(`projects:lifecycle.warnings.${w}`, { defaultValue: w })}</div>
            <div className="row-detail-warn-impact">
              <span className="row-detail-warn-k">{t('projects:rowDetail.impact')}</span>
              {t(`projects:lifecycle.warningImpact.${w}`, { defaultValue: '' })}
            </div>
            <div className="row-detail-warn-action">
              <span className="row-detail-warn-k">{t('projects:rowDetail.action')}</span>
              {t(`projects:lifecycle.warningAction.${w}`, { defaultValue: '' })}
            </div>
            <div className="row-detail-warn-ops">
              {locateFieldOf(w) && (
                <span className="row-detail-warn-locate">{t('projects:rowDetail.locateField')}: {t(`projects:rowDetail.fieldName.${locateFieldOf(w)}`, { defaultValue: locateFieldOf(w) })}</span>
              )}
              {onFilterWarning && (
                <button type="button" data-testid="filter-same-warn" className="board-ghost-btn" onClick={() => onFilterWarning(w)}>
                  {t('projects:rowDetail.filterSame')}
                </button>
              )}
            </div>
          </div>
        ))}
      </div>
      {childRows && childRows.length > 0 && (
        <div className="row-detail-children">
          <div className="row-detail-children-title">
            {t('projects:rowDetail.children', { count: childRows.length })}
          </div>
          <ul>
            {childRows.map((c) => (
              <li key={c.id}>{c.name}</li>
            ))}
          </ul>
        </div>
      )}
    </aside>,
    document.body
  );
}
