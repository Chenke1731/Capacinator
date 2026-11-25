import { useState } from 'react';
import { PopoverPortal } from '../PopoverPortal';
import { isImeComposing } from '../../lib/ime';
import { PersonDot } from './EditableCells';
import { useTranslation } from 'react-i18next';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { fetchPersonUtilization, personUtilizationRowsFrom } from '../../lib/personUtilizationData';
import { useScenario } from '../../contexts/ScenarioContext';
import { useCellPopover } from '../../hooks/useCellPopover';
import { saveWithRetry } from '../../lib/retryableSave';
import { useCellSave } from './useCellSave';
import { CellEmpty, titleWithGap } from './CellEmpty';
import { boardGaps } from '../../lib/boardGaps';
import { asList } from '@/lib/apiPayload';

/**
 * 看板新格件(BOARD_REDESIGN_2026-09-23,实施日志 D2):
 * 评估链三格(代码规模 KLOC / 人力·评估人月 / SE·MDE 人+粗估)与
 * 实名投入格。B3a 阶段为白板化只读;交互(弹层/就地编辑)在 B3c-B3e 逐步点亮。
 *
 * 排版契约: 值=12.5 mono/主色 或 姓名+值; 注记=11/次色; SR 行由页面侧
 * 传入聚合值(只读,设计 §1)。
 */


/** 区间工作日数(与服务端 IterationStats 同口径,设计 §0.3) */
function workdaysBetween(start: string, end: string): number {
  const a = new Date(start + 'T00:00:00');
  const b = new Date(end + 'T00:00:00');
  let days = 0;
  for (let t = new Date(a); t <= b; t.setDate(t.getDate() + 1)) {
    const dow = t.getDay();
    if (dow !== 0 && dow !== 6) days++;
  }
  return Math.max(days, 1);
}

/** I21a/F-03: 数字格严格解析——只接受十进制整数/小数；`1,5`/`12k`/`abc` 返回 null。 */
export function parseStrictNumber(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+(?:\.\d+)?$/.test(trimmed)) return null;
  const value = Number(trimmed);
  return Number.isFinite(value) ? value : null;
}

/** 代码规模: KLOC 就地编辑(2026-09-23 裁决)——写入最新 LOC 评估记录,
 *  人月自动换算;pm 手动覆盖不被重置(覆盖是明确意图) */
export function KlocCell({ project, kloc, derived, deviated, childTotal, onSaved }: { project: any; kloc: number | null; derived?: boolean; deviated?: boolean; childTotal?: number | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const mutation = useMutation({
    mutationFn: (v: number | null) => api.projects.update(project.id, { estimated_kloc: v } as any),
    onSuccess: async () => {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
      onSaved();
    }
  });
  if (editing) {
    return (
      <span className="req-inline-edit">
        <input
          className="inline-edit-input req-kloc-input inline-edit-input--expand"
          value={draft}
          autoFocus
          aria-invalid={invalid || undefined}
          placeholder={t('projects:scale.editPlaceholder')}
          onChange={(e) => { setDraft(e.target.value); setInvalid(false); e.target.size = Math.max(2, e.target.value.length + 1); }}
          onBlur={() => {
            const trimmed = draft.trim();
            if (trimmed === '') {
              // 删空 = 清除自身值,回退到子行聚合推导(2026-09-29 用户裁决"恢复默认计算")
              setInvalid(false);
              if (kloc != null) mutation.mutate(null);
              else setEditing(false);
              return;
            }
            const n = parseStrictNumber(trimmed);
            if (n == null) {
              // I21a/F-03: 非法输入保持编辑面并显示错误,绝不静默改写
              setInvalid(true);
              return;
            }
            setInvalid(false);
            if (n !== kloc) mutation.mutate(n);
            else setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') { setInvalid(false); setEditing(false); }
          }}
        />
        {invalid && <span className="req-inline-edit-error" role="alert">{t('projects:board.invalidNumber')}</span>}
      </span>
    );
  }
  /* 批 2E: 偏差/派生时 title 直接给"父级 vs 子项合计"数值对比——
     悬停是快捷面,键盘可达的完整解释在行详情侧栏的父子估值块 */
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const title = [
    deviated && childTotal != null && kloc != null
      ? t('projects:scale.deviationCompare', { own: kloc, child: childTotal, diff: round2(kloc - childTotal) })
      : childTotal != null ? t('projects:scale.childTotal', { child: childTotal }) : null,
    derived ? t('projects:scale.derivedHint') : null,
    !deviated && !derived ? t('projects:scale.tooltip') : null
  ].filter(Boolean).join(' · ');
  const gap = boardGaps(project).kloc;
  return (
    <button type="button" tabIndex={-1} className={`req-kloc req-editable req-col--kloc ${deviated ? 'req-kloc--deviated' : ''}`}
            title={titleWithGap(title, gap, t)}
            onClick={(e) => { e.stopPropagation(); setDraft(kloc != null ? String(kloc) : ''); setEditing(true); }}>
      {kloc != null ? <span className="req-kloc-num">{derived ? 'Σ' : ''}{kloc}K{deviated ? '!' : ''}</span> : <CellEmpty gap={gap} />}
    </button>
  );
}

/** 人力: 开发人月。自动换算给默认,手动编辑覆盖(存 estimated_pm);
 *  pm_overridden=true 显示编辑值,否则显示换算值 */
export function EffortCell({ project, pm, overridden, derived, deviated, childTotal, onSaved }: { project: any; pm: number | null; overridden?: boolean; derived?: boolean; deviated?: boolean; childTotal?: number | null; onSaved: () => void }) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const [invalid, setInvalid] = useState(false);
  const mutation = useMutation({
    mutationFn: (v: number | null) => api.projects.update(project.id, { estimated_pm: v } as any),
    onSuccess: async () => {
      setEditing(false);
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
      onSaved();
    }
  });
  if (editing) {
    return (
      <span className="req-inline-edit">
        <input
          className="inline-edit-input req-effort-input inline-edit-input--expand"
          value={draft}
          autoFocus
          aria-invalid={invalid || undefined}
          placeholder={t('projects:effort.editPlaceholder')}
          onChange={(e) => { setDraft(e.target.value); setInvalid(false); e.target.size = Math.max(2, e.target.value.length + 1); }}
          onBlur={() => {
            const trimmed = draft.trim();
            if (trimmed === '') {
              // 删空 = 清除覆盖值,回退到自动换算/子行聚合(2026-09-29"恢复默认计算")
              setInvalid(false);
              if (overridden) mutation.mutate(null);
              else setEditing(false);
              return;
            }
            const n = parseStrictNumber(trimmed);
            if (n == null) {
              // I21a/F-03: 非法输入保持编辑面并显示错误,绝不静默改写
              setInvalid(true);
              return;
            }
            setInvalid(false);
            if (n !== pm) mutation.mutate(n);
            else setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') { setInvalid(false); setEditing(false); }
          }}
        />
        {invalid && <span className="req-inline-edit-error" role="alert">{t('projects:board.invalidNumber')}</span>}
      </span>
    );
  }
  const round2 = (n: number) => Math.round(n * 100) / 100;
  const title = [
    deviated && childTotal != null && pm != null
      ? t('projects:effort.deviationCompare', { own: pm, child: childTotal, diff: round2(pm - childTotal) })
      : childTotal != null ? t('projects:effort.childTotal', { child: childTotal }) : null,
    derived ? t('projects:effort.derivedHint') : null,
    overridden ? t('projects:effort.overriddenHint') : null,
    !deviated && !derived && !overridden ? t('projects:effort.tooltip') : null
  ].filter(Boolean).join(' · ');
  return (
    <button type="button" tabIndex={-1} className={`req-effort req-editable req-col--effort ${overridden ? 'req-effort--overridden' : ''} ${deviated ? 'req-effort--deviated' : ''}`}
            title={title}
            onClick={(e) => { e.stopPropagation(); setDraft(pm != null ? String(pm) : ''); setEditing(true); }}>
      {pm != null ? <span className="req-effort-num">{derived ? 'Σ' : ''}{pm}{deviated ? '!' : ''}</span> : <CellEmpty />}
    </button>
  );
}

/** 版本/交付计划各自内联可编辑(两列); onSaved 回报字段与新值 */
export function VersionPart({ project, field, placeholder, hint, onSaved }: {
  project: any;
  field: 'product_version' | 'release_version';
  placeholder: string;
  /** title 用长文案;placeholder 只管显示(交付列占位改"—"后 title 仍需语义,P9) */
  hint: string;
  onSaved: (field: 'product_version' | 'release_version', value: string | null) => void;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  const updateMutation = useMutation({
    mutationFn: (patch: Record<string, string | null>) => api.projects.update(project.id, patch),
    onSuccess: (_data, patch) => {
      setEditing(false);
      onSaved(field, (patch[field] as string | null) ?? null);
    }
  });
  const value = (project[field] ?? '') as string;
  if (editing) {
    return (
      <input
        className="inline-edit-input inline-edit-input--expand"
        value={draft}
        style={{ width: `${Math.max(4, draft.length + 2)}ch` }}
        autoFocus
        placeholder={placeholder}
        onChange={(e) => { setDraft(e.target.value); e.target.size = Math.max(2, e.target.value.length + 1); }}
        onBlur={() => {
          const trimmed = draft.trim();
          if (trimmed !== value) updateMutation.mutate({ [field]: trimmed || null });
          else setEditing(false);
        }}
        onKeyDown={(e) => {
          if (e.key === 'Enter' && !isImeComposing(e)) (e.target as HTMLInputElement).blur();
          if (e.key === 'Escape') setEditing(false);
        }}
      />
    );
  }
  return (
    <span className={`req-edit-cell req-edit-cell--${field === 'release_version' ? 'release' : 'version'} req-col--${field === 'release_version' ? 'release' : 'version'}`} onClick={(e) => e.stopPropagation()}>
      <button type="button" tabIndex={-1} className="projects-version-part projects-version-part--single"
              title={hint}
              onClick={() => { setDraft(value); setEditing(true); }}>
        {/* 文字单独成段: 悬停时右内边距给铅笔让位,放不下就截成省略号(.projects-version-text) */}
        {value ? <span className="projects-version-text">{value}</span> : <CellEmpty />}
      </button>
    </span>
  );
}

/** SE/MDE 格(B3d,设计 §5): `王工 0.5`——人 primary + 粗估 mono 次色。
    弹层三段: ①工作量(可改,写最新粗估记录 D3) ②派生窗口(SE=今天→迭代开工;
    MDE=迭代窗口) ③派给(选人+占用%默认=人月÷工作月,写分配,负载体系吃)。 */
export function RoleCell({
  roleName, person, pm, project, onSaved
}: {
  roleName: 'se' | 'mde';
  person: { id: string; person_name: string; allocation_pct: number } | null;
  pm: number | null;
  project: any;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { currentScenario } = useScenario();
  const pop = useCellPopover('role-pop', 268, 360);
  const [pmDraft, setPmDraft] = useState('');
  const [q, setQ] = useState('');
  const { save, busy: saving } = useCellSave(onSaved);
  // 确认草稿有自己的就地错误提示（气泡不关、草稿保留），所以不进页面级的失败提示条。
  const [draftBusy, setDraftBusy] = useState(false);
  const busy = saving || draftBusy;
  // U13 两段式(2026-10-17,IP-06d):点候选只进草稿,预览负荷后确认才写入
  const [draft, setDraft] = useState<{ personId: string; personName: string; pct: number; start: string; end: string } | null>(null);
  const [draftError, setDraftError] = useState(false);
  const isSe = roleName === 'se';
  const label = isSe ? 'SE' : 'MDE';
  // 保存失败提示里的字段名（SE / MDE 列）
  const columnLabel = t(isSe ? 'projects:board.colSe' : 'projects:board.colMde');

  const { data: rolesResp } = useQuery({
    queryKey: queryKeys.roles.list(),
    queryFn: async () => {
      const response = await api.roles.list();
      const payload: any = response.data;
      return asList(payload);
    },
    enabled: pop.open
  });
  const roleList = asList(rolesResp);
  const role = roleList.find((r: any) => r.name === label);

  const { data: peopleResp, isLoading: peopleLoading, isError: peopleError, refetch: refetchPeople } = useQuery({
    queryKey: queryKeys.people.list(),
    queryFn: async () => ((await api.people.list({ limit: 500, is_active: 'true' })).data as any)?.data ?? [],
    enabled: pop.open
  });
  const people: any[] = Array.isArray(peopleResp) ? peopleResp : [];

  // U13 预览数据源:今日快照口径的当前负荷/可用率(弹层内如实标注口径)。
  // 该端点是信封规范前的裸数组直出(台账在册)——标准防御解析
  const { data: utilResp } = useQuery({
    // I02b/G3：与 People 页同一场景化键 + 同一归一 helper（复评#1：同键载荷必须同形）
    queryKey: queryKeys.people.utilization(currentScenario?.id),
    queryFn: fetchPersonUtilization,
    enabled: pop.open && !!currentScenario
  });
  const utilByPerson = new Map<string, any>(
    (personUtilizationRowsFrom(utilResp) as any[]).map((u: any) => [String(u.person_id), u])
  );
  const needle = q.trim().toLowerCase();
  const candidates = people
    .filter((pe) => !needle || String(pe.name).toLowerCase().includes(needle))
    .sort((a, b) => Number(b.primary_role_name === label) - Number(a.primary_role_name === label))
    .slice(0, 8);

  // 派生窗口+工作月推导(2026-09-29 语义修正: SE 分析与迭代无关)
  // SE: 默认 今天→+30天; 挂了迭代则以迭代开工为参考终点(可改)
  // MDE: 迭代窗口; 未挂迭代时 默认 今天→+30天(不再门禁,分析可能早于/晚于多个迭代)
  const iter = project.iteration;
  const today = new Date();
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const plus30 = new Date(Date.now() + 30 * 24 * 3600 * 1000);
  const window = isSe
    ? { start: iso(today), end: iter ? iter.start_date : iso(plus30) }
    : (iter
        ? { start: iter.start_date, end: iter.end_date }
        : { start: iso(today), end: iso(plus30) });
  const workdays = window ? workdaysBetween(window.start, window.end) : 0;
  const months = Math.round((workdays / 21.75) * 100) / 100;
  const pmVal = pmDraft !== '' ? Number(pmDraft) || 0 : (pm ?? 0);
  // U14(2026-10-17):0 工作量不产出建议(旧兜底 100 会把 0pm 包装成
  // 有效 100% 占用);months<=0 同样不给——入口由 zeroWorkload 禁用
  const suggestPct = months > 0 ? Math.min(200, Math.round(((pmVal || 0) / months) * 100)) : 0;
  const zeroWorkload = !(pmVal > 0) || months <= 0;
  // U13 草稿预览:当前负荷(今日快照口径)+本次增加=调整后;超可用率=冲突
  const draftUtil = draft ? utilByPerson.get(draft.personId) : undefined;
  const currentLoad = draftUtil ? Number(draftUtil.total_allocation_percentage ?? 0) : null;
  const availability = draftUtil ? Number(draftUtil.current_availability_percentage ?? 100) : null;
  const afterLoad = currentLoad != null && draft ? currentLoad + draft.pct : null;
  const overAvailability = availability != null && afterLoad != null && afterLoad > availability;

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
    onSaved();
  };

  const savePm = () => {
    const v = Number(pmDraft);
    if (!Number.isFinite(v)) return;
    save(columnLabel, () =>
      api.projects.update(project.id, (isSe ? { se_estimate_pm: v } : { mde_estimate_pm: v }) as any)
    );
  };

  // U13:确认草稿才写入;失败保留草稿可重试(不关弹层)
  const confirmDraft = async () => {
    if (!role || !draft) return;
    setDraftBusy(true);
    setDraftError(false);
    try {
      await saveWithRetry(() =>
        api.assignments.create({
          project_id: project.id,
          person_id: draft.personId,
          role_id: role.id,
          allocation_percentage: draft.pct,
          assignment_date_mode: 'fixed',
          start_date: draft.start,
          end_date: draft.end,
          status: 'active'
        } as any)
      );
      setDraft(null);
      pop.setOpen(false);
      invalidate();
    } catch {
      setDraftError(true); // 草稿保留,操作者可调整后重试
    } finally { setDraftBusy(false); }
  };

  const detach = () => {
    if (!person?.id) return;
    save(columnLabel, () => api.assignments.delete(person.id));
  };

  const gap = boardGaps(project)[roleName];
  return (
    <span ref={pop.anchorRef} onClick={(e) => e.stopPropagation()}>
      <button type="button" tabIndex={-1} aria-expanded={pop.open} className={`req-role req-role--${roleName} req-col--${roleName} req-editable`}
              title={person ? `${label} · ${person.person_name}` : titleWithGap(t('projects:roleCell.pickHint', { role: label }), gap, t)}
              onClick={() => { setPmDraft(pm != null ? String(pm) : ''); setQ(''); pop.toggle(); }}>
        {person ? (
          <>
            <PersonDot name={person.person_name} />
            <span className="req-role-person">{person.person_name}</span>
            {pm != null && <span className="req-role-pm">{pm}</span>}
          </>
        ) : pm != null ? (
          /* I21a/F-01: 未派人仍显示估算值——"待安排"筛选下 SE/MDE 不能与"无估算"同符号。
             人名的位置画一条短横线（原"未派"二字，2026-11-25 统一成短横线） */
          <>
            <span className="req-role-pm">{pm}</span>
            <CellEmpty className="req-empty-dash--after" />
          </>
        ) : (
          <CellEmpty gap={gap} />
        )}
      </button>

      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover role-pop" style={pop.style}>
          <div className="lc-popover-title">{label}{t('projects:roleCell.titleSuffix')}</div>
          {/* 草稿态隐藏 PM 估算编辑区(2026-10-17 U13 走查实锤):它是分配的前置
              流程,聚焦子流程无需再改估算;实测草稿面板 449px 超出锚下方可用
              352px,隐藏本块(116px)后 333px 恰好完整入框,Confirm 不再落到
              滚动折叠线下。Cancel 后回到候选态即恢复 */}
          {!draft && (
          <div className="lc-popover-form role-pop-pm">
            <label>{t('projects:roleCell.pmLabel')}
              <input type="number" min="0" step="0.1" value={pmDraft}
                     onChange={(e) => setPmDraft(e.target.value)} onBlur={savePm} style={{ width: 72 }} />
              {t('projects:roleCell.pmUnit')}
            </label>
            <div className="lc-popover-hint">
              {isSe
                ? t('projects:roleCell.seWindow', { end: window.end, days: workdays })
                : t('projects:roleCell.mdeWindow', { start: window.start, end: window.end, months })}
              {!iter && t('projects:roleCell.defaultWindowNote')}
            </div>
          </div>
          )}

          <div className="lc-popover-title">{t('projects:roleCell.assignTitle')}</div>
          {person && (
            <div className="role-pop-current">
              <span>{person.person_name} · {person.allocation_pct}%</span>
              <button type="button" className="role-pop-detach" disabled={busy} onClick={detach}>
                {t('projects:roleCell.detach')}
              </button>
            </div>
          )}
          {zeroWorkload ? (
            /* U14:0 工作量不生成可提交建议——先补估算 */
            <div className="lc-popover-hint role-pop-zero">
              {t('projects:roleCell.estimateFirst')}
            </div>
          ) : draft ? (
            /* U13 草稿摘要:预览负荷/窗口可编辑,确认才写入 */
            <div className="role-pop-draft" aria-label={t('projects:roleCell.assignmentDraft')}>
              <div className="role-pop-draft-title">
                {t('projects:roleCell.assignmentDraft')} · {draft.personName}
              </div>
              <dl className="role-pop-draft-loads">
                <div>
                  <dt>{t('projects:roleCell.currentLoad')}</dt>
                  <dd>{currentLoad != null ? `${currentLoad}%` : '—'}</dd>
                </div>
                <div>
                  <dt>{t('projects:roleCell.thisAdd')}</dt>
                  <dd>
                    <input type="number" min={0} max={200} step={5}
                           aria-label={t('projects:roleCell.thisAdd')}
                           value={draft.pct}
                           onChange={(e) => setDraft({ ...draft, pct: Math.max(0, Math.min(200, Number(e.target.value) || 0)) })} />
                    %
                  </dd>
                </div>
                <div>
                  <dt>{t('projects:roleCell.afterLoad')}</dt>
                  <dd className={overAvailability ? 'role-pop-over' : undefined}>
                    {afterLoad != null ? `${afterLoad}%` : '—'}
                  </dd>
                </div>
              </dl>
              {/* 超载警告独立整行(2026-10-17 U13 走查实锤): 原先内联在第三列
                  dd 里, 268px 弹层三列均分后每列仅 ~80px, 警告文案折行既把
                  面板撑出锚下可用高度(Confirm 落进折叠线), 又横向溢出被弹层
                  右缘裁掉("exceeds availabi…")——挪出网格, 数值列恒一行高 */}
              {overAvailability && (
                <div className="role-pop-over">
                  {t('projects:roleCell.exceedsAvailability', { availability: availability ?? 0 })}
                </div>
              )}
              <div className="role-pop-draft-window">
                <label>
                  {t('projects:roleCell.windowStart')}
                  <input type="date" value={draft.start}
                         onChange={(e) => setDraft({ ...draft, start: e.target.value })} />
                </label>
                <label>
                  {t('projects:roleCell.windowEnd')}
                  <input type="date" value={draft.end}
                         onChange={(e) => setDraft({ ...draft, end: e.target.value })} />
                </label>
              </div>
              {draftError && <div className="role-pop-draft-error">{t('projects:roleCell.assignFailed')}</div>}
              <div className="role-pop-draft-actions">
                <button type="button" className="btn btn-sm" disabled={busy}
                        onClick={() => setDraft(null)}>
                  {t('common:cancel')}
                </button>
                <button type="button" className="btn btn-sm btn-primary" disabled={busy}
                        onClick={confirmDraft}>
                  {t('projects:roleCell.confirm')}
                </button>
              </div>
            </div>
          ) : (
            <>
              <div className="cell-pop-search">
                <input placeholder={t('projects:roleCell.searchPerson')} value={q}
                       onChange={(e) => setQ(e.target.value)} />
              </div>
              <div className="iter-pop-list">
                {candidates.map((pe) => (
                  <button key={pe.id} type="button" className="cell-pop-item"
                          disabled={busy || !role}
                          onClick={() => setDraft({
                            personId: pe.id, personName: pe.name,
                            pct: suggestPct, start: window.start, end: window.end
                          })}>
                    <span className="cell-pop-item-label">{pe.name}</span>
                    <span className="cell-pop-item-meta">{pe.primary_role_name}</span>
                    {pe.primary_role_name === label && <span className="role-pop-match">{label}</span>}
                  </button>
                ))}
                {peopleLoading ? (
                  <div className="lc-popover-hint">{t('projects:roleCell.loadingPeople')}</div>
                ) : peopleError ? (
                  <div className="role-pop-draft-error" role="alert">
                    {t('projects:roleCell.loadFailed')}
                    <button type="button" className="role-pop-detach" onClick={() => { void refetchPeople(); }}>
                      {t('common:retry')}
                    </button>
                  </div>
                ) : candidates.length === 0 ? (
                  <div className="lc-popover-hint">{t('projects:roleCell.noMatch')}</div>
                ) : null}
              </div>
              {window && (
                <div className="lc-popover-hint">
                  {t('projects:roleCell.suggest', { pct: suggestPct, pm: pmVal || 0, months })}
                </div>
              )}
            </>
          )}
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}

/** 实名投入(B3e,设计 §4): 主投入开发 + 投入窗口。
    弹层: 选人(开发优先) + 起止日期(默认=迭代窗口) + 开发池 ±0.5 步进(池机制
    收进此处) + 撤出。D11: 次要开发分配列表延后至详情页强化(看板只显主投入)。 */
export function PrimaryDevCell({ primary, project, onSaved }: {
  primary: { id: string; person_name: string; allocation_pct: number; start_date: string | null; end_date: string | null } | null;
  project: any;
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const pop = useCellPopover('primary-pop', 268, 340);
  const [q, setQ] = useState('');
  // 选人/解除 与 池步进 各自一个出口：两处的"忙碌"互不牵连（与改动前一致）。
  const staffingSave = useCellSave(onSaved);
  const poolSave = useCellSave(onSaved);
  const busy = staffingSave.busy;
  const poolBusy = poolSave.busy;
  const staffingLabel = t('projects:board.colPrimary');

  const { data: rolesResp } = useQuery({
    queryKey: queryKeys.roles.list(),
    queryFn: async () => {
      const response = await api.roles.list();
      const payload: any = response.data;
      return asList(payload);
    },
    enabled: pop.open
  });
  const roleList = asList(rolesResp);
  const devRole = roleList.find((r: any) => r.name === '开发');

  const { data: peopleResp, isLoading: peopleLoading, isError: peopleError, refetch: refetchPeople } = useQuery({
    queryKey: queryKeys.people.list(),
    queryFn: async () => ((await api.people.list({ limit: 500, is_active: 'true' })).data as any)?.data ?? [],
    enabled: pop.open
  });
  const people: any[] = Array.isArray(peopleResp) ? peopleResp : [];
  const needle = q.trim().toLowerCase();
  const candidates = people
    .filter((pe) => !needle || String(pe.name).toLowerCase().includes(needle))
    .sort((a, b) => Number(b.primary_role_name === '开发') - Number(a.primary_role_name === '开发'))
    .slice(0, 8);

  const iter = project.iteration;
  const iso = (d: Date) => d.toISOString().slice(0, 10);
  const defStart = primary?.start_date ?? iter?.start_date ?? iso(new Date());
  const defEnd = primary?.end_date ?? iter?.end_date ?? iso(new Date(Date.now() + 30 * 86400000));

  // 开发池(继承旧 StaffingCell 语义): 开发角色 open 池行 ±0.5
  const poolHeadcount = (() => {
    const pools = project.staffing_summary?.dev?.pool ?? 0;
    return Number(pools);
  })();

  const assign = (personId: string) => {
    if (!devRole) return;
    staffingSave.save(staffingLabel, async () => {
      // 服务端保证主投入互斥(新建为主时自动清旧主标记)
      await api.assignments.create({
        project_id: project.id,
        person_id: personId,
        role_id: devRole.id,
        allocation_percentage: 100,
        assignment_date_mode: 'fixed',
        start_date: defStart,
        end_date: defEnd,
        status: 'active',
        is_primary: true
      } as any);
      pop.setOpen(false);
    });
  };

  const detach = () => {
    if (!primary?.id) return;
    staffingSave.save(staffingLabel, () =>
      api.assignments.update(primary.id, { is_primary: false } as any)
    );
  };

  const stepPool = (delta: number) => {
    if (!devRole) return;
    // 每次尝试都先读当前值再写：重试时按最新状态重算，不会多加一格。
    poolSave.save(staffingLabel, async () => {
      const pools = ((await api.poolDemands.listByProject(project.id)).data as any)?.data ?? [];
      const mine = pools.find((pp: any) => pp.status === 'open' && pp.role_id === devRole.id);
      const current = mine ? Number(mine.headcount) : 0;
      const next = Math.round(Math.max(0, Math.min(10, current + delta)) * 10) / 10;
      if (!mine && next > 0) {
        await api.poolDemands.create(project.id, { role_id: devRole.id, headcount: next });
      } else if (mine && next <= 0) {
        await api.poolDemands.delete(mine.id);
      } else if (mine) {
        await api.poolDemands.update(mine.id, { headcount: next });
      }
    });
  };

  const gap = boardGaps(project).primary;
  return (
    <span ref={pop.anchorRef} className="req-primary-wrap req-col--primary" onClick={(e) => e.stopPropagation()}>
      <button type="button" tabIndex={-1} aria-expanded={pop.open} className="req-primary req-editable"
              title={primary
                ? [
                    primary.person_name,
                    `${primary.allocation_pct}%`,
                    primary.start_date
                      ? `${String(primary.start_date).slice(0, 10)} → ${primary.end_date ? String(primary.end_date).slice(0, 10) : '?'}`
                      : null,
                    t('projects:primaryDev.editHint')
                  ].filter(Boolean).join(' · ')
                : titleWithGap(t('projects:primaryDev.hint'), gap, t)}
              onClick={() => { setQ(''); pop.toggle(); }}>
        {primary ? (
          <>
            <PersonDot name={primary.person_name} />
            <span className="req-primary-person">{primary.person_name} · {primary.allocation_pct}%</span>
            {primary.start_date && (
              <span className="req-primary-window">
                {String(primary.start_date).slice(5)}{primary.end_date ? `~${String(primary.end_date).slice(5)}` : '~'}
              </span>
            )}
          </>
        ) : (
          <CellEmpty gap={gap} />
        )}
      </button>

      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover primary-pop" style={pop.style}>
          <div className="lc-popover-title">{t('projects:primaryDev.title')}</div>
          {primary && (
            <div className="role-pop-current">
              <span>{primary.person_name} · {primary.allocation_pct}% · {String(primary.start_date).slice(5)}~{String(primary.end_date).slice(5)}</span>
              <button type="button" className="role-pop-detach" disabled={busy} onClick={detach}>
                {t('projects:roleCell.detach')}
              </button>
            </div>
          )}
          <div className="cell-pop-search">
            <input placeholder={t('projects:roleCell.searchPerson')} value={q} onChange={(e) => setQ(e.target.value)} />
          </div>
          <div className="iter-pop-list">
            {candidates.map((pe) => (
              <button key={pe.id} type="button" className="cell-pop-item" disabled={busy || !devRole}
                      onClick={() => assign(pe.id)}>
                <span className="cell-pop-item-label">{pe.name}</span>
                <span className="cell-pop-item-meta">{pe.primary_role_name}</span>
              </button>
            ))}
            {peopleLoading ? (
              <div className="lc-popover-hint">{t('projects:roleCell.loadingPeople')}</div>
            ) : peopleError ? (
              <div className="role-pop-draft-error" role="alert">
                {t('projects:roleCell.loadFailed')}
                <button type="button" className="role-pop-detach" onClick={() => { void refetchPeople(); }}>
                  {t('common:retry')}
                </button>
              </div>
            ) : candidates.length === 0 ? (
              <div className="lc-popover-hint">{t('projects:roleCell.noMatch')}</div>
            ) : null}
          </div>
          {iter && (
            <div className="lc-popover-hint">{t('projects:primaryDev.windowHint', { start: defStart.slice(5), end: defEnd.slice(5) })}</div>
          )}
          <div className="lc-popover-title">{t('projects:primaryDev.poolTitle')}</div>
          <div className="staff-pop-row">
            <span className="staff-pop-side">{t('projects:staffing.devFull')}</span>
            <span className="staff-stepper">
              <button className="staff-stepper-btn" disabled={poolBusy || poolHeadcount <= 0}
                      onClick={() => stepPool(-0.5)} title="-0.5">−</button>
              <span className="staff-stepper-val">{poolHeadcount.toFixed(1)}</span>
              <button className="staff-stepper-btn" disabled={poolBusy}
                      onClick={() => stepPool(0.5)} title="+0.5">＋</button>
            </span>
          </div>
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}

/** 交付计划复合格(B3c,设计 §3): 主行=RP(可编辑), 尾行=迭代窗口(派生唯一日期真相)。
    实施日志 D9: 列宽 76-84px 装不下"名+区间",尾行只显区间(mono 11px),
    全名进 title 与弹层;点击尾行=迭代选择弹层(按季度分组/解除挂接/内联新建)。 */
export function ReleaseCell({ project, onSaved, srReleases }: {
  project: any;
  onSaved: (field: 'product_version' | 'release_version', value: string | null) => void;
  /** SR 组行(批 2D): own=SR 自身 release_version, children=子行 RP 去重。
   *  显示 = own ?? 聚合(单值直出/多值"首值 +N"),与 KlocCell own??agg 同构——
   *  旧实现复用迭代窗口,交付计划/迭代两列同值且 56px 截断(E5)。 */
  srReleases?: { own: string | null; children: string[] } | null;
}) {
  const { t } = useTranslation();
  if (srReleases) {
    const list = srReleases.children;
    const display = srReleases.own
      ?? (list.length === 1 ? list[0] : list.length > 1 ? `${list[0]} +${list.length - 1}` : null);
    const title = t('projects:release.srHint', { own: srReleases.own ?? '—', list: list.join('、') || '—' });
    return (
      <span className="req-release req-col--release">
        {display
          ? <span className="req-iter-val" title={title}>{display}</span>
          : <CellEmpty />}
      </span>
    );
  }
  return (
    <span className="req-release req-col--release">
      <VersionPart project={project} field="release_version"
        placeholder={t('projects:version.releasePlaceholder')} hint={t('projects:version.releaseTitle')}
        onSaved={onSaved} />
    </span>
  );
}

/** 迭代窗口列(2026-09-23 用户裁决"时间单独挪出去"): 承载迭代挂接/解除/
 *  内联新建,交付计划列回归纯 RP 版本号 */
export function IterationCell({ project, onSaved, readOnlyWindow }: {
  project: any;
  onSaved: () => void;
  /** SR 聚合行: 子行迭代窗口 min~max(派生只读) */
  readOnlyWindow?: { start: string; end: string; names: string[] } | null;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const pop = useCellPopover('iter-pop', 264, 340);
  const [newName, setNewName] = useState('');
  const [newStart, setNewStart] = useState('');
  const [newEnd, setNewEnd] = useState('');
  const iterationSave = useCellSave(onSaved);
  const busy = iterationSave.busy;
  const iterationLabel = t('projects:board.colIteration');

  const { data: itersResp } = useQuery({
    queryKey: queryKeys.iterations.list(),
    queryFn: async () => (await api.iterations.list()).data,
    enabled: pop.open
  });
  const iterations: any[] = asList(itersResp);

  const attach = useMutation({
    mutationFn: (iterationId: string | null) =>
      api.projects.update(project.id, { iteration_id: iterationId } as any),
    onSuccess: () => {
      pop.setOpen(false);
      queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
      // 迭代卡统计/负载服务端实时算自 projects(GET /iterations):挂接或解除
      // 后不失效 ['iterations'],卡面与气泡列表陈旧最长 5 分钟(2026-10-13 审计)
      queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
      onSaved();
    }
  });

  const createAndAttach = () => {
    if (!newName.trim() || !newStart || !newEnd) return;
    const name = newName.trim();
    iterationSave.save(iterationLabel, async () => {
      const res: any = await api.iterations.create({ name, start_date: newStart, end_date: newEnd });
      // 创建信封是 {success, data: row}(axios res.data=body,再 .data 才是行):
      // 原先取 res.data.id/res.id 恒 undefined,只建不挂(2026-10-13 全库审计)
      const id = res?.data?.data?.id;
      if (id) {
        await api.projects.update(project.id, { iteration_id: id } as any);
        // 与上面挂接 mutation 的成功处理一致：迭代卡统计/负载服务端实时算自
        // projects(GET /iterations),挂接后同样失效 ['iterations']
        await queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
        pop.setOpen(false);
      }
      setNewName(''); setNewStart(''); setNewEnd('');
    });
  };

  const fmt = (d: string) => String(d).slice(5);
  const it = project.iteration;
  // SR 聚合窗只读: 空着也不画橙色空位——那一格补不了,子行上各自会提示
  const gap = readOnlyWindow ? undefined : boardGaps(project).iter;

  return (
    <span ref={pop.anchorRef} className="req-iter-cell req-col--iter" onClick={(e) => e.stopPropagation()}>
      {readOnlyWindow ? (
        <span className="req-iter-val" title={t('projects:iteration.srHint', {
          range: `${fmt(readOnlyWindow.start)}~${fmt(readOnlyWindow.end)}`,
          names: readOnlyWindow.names.join('、') || '—'
        })}>
          {fmt(readOnlyWindow.start)}~{fmt(readOnlyWindow.end)}
        </span>
      ) : (
        <button
          type="button"
          tabIndex={-1}
          className={`req-iter-val req-editable ${it ? '' : 'is-empty'}`}
          title={it ? `${it.name} | ${it.start_date}~${it.end_date}` : titleWithGap(t('projects:iteration.pickHint'), gap, t)}
          aria-expanded={pop.open} onClick={pop.toggle}
        >
          {it ? `${fmt(it.start_date)}~${fmt(it.end_date)}` : <CellEmpty gap={gap} />}
        </button>
      )}

      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover iter-pop" style={pop.style}>
          <div className="lc-popover-title">{t('projects:iteration.pickTitle')}</div>
          <div className="iter-pop-list">
            {iterations.length === 0 && <div className="lc-popover-hint">{t('projects:iteration.empty')}</div>}
            {iterations.map((iter2) => (
              <button
                key={iter2.id}
                type="button"
                className={`iter-pop-item ${project.iteration_id === iter2.id ? 'iter-pop-item--active' : ''}`}
                disabled={attach.isPending}
                onClick={() => attach.mutate(iter2.id)}
              >
                <span className="iter-pop-quarter">{iter2.quarter}</span>
                <span className="iter-pop-name">{iter2.name}</span>
                <span className="iter-pop-window">{fmt(iter2.start_date)}~{fmt(iter2.end_date)}</span>
                {iter2.stats && <span className="iter-pop-count">{iter2.stats.item_count}{t('projects:iteration.itemUnit')}</span>}
              </button>
            ))}
            {it && (
              <button type="button" className="iter-pop-item iter-pop-item--detach" disabled={attach.isPending}
                      onClick={() => attach.mutate(null)}>
                {t('projects:iteration.detach')}
              </button>
            )}
          </div>
          <div className="lc-popover-title">{t('projects:iteration.createTitle')}</div>
          <div className="iter-pop-form iter-pop-create">
            <input placeholder={t('projects:iteration.namePlaceholder')} value={newName}
                   onChange={(e) => setNewName(e.target.value)} />
            <div className="iter-pop-dates">
              <input type="date" value={newStart} onChange={(e) => setNewStart(e.target.value)} />
              <span>~</span>
              <input type="date" value={newEnd} onChange={(e) => setNewEnd(e.target.value)} />
            </div>
            <button type="button" className="board-primary-btn iter-pop-create-btn"
                    disabled={busy || !newName.trim() || !newStart || !newEnd}
                    onClick={createAndAttach}>
              {t('projects:iteration.createAndAttach')}
            </button>
          </div>
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}
