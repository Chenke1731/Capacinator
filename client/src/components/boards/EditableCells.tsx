import { useMemo, useState } from 'react';
import { PopoverPortal } from '../PopoverPortal';
import { isImeComposing } from '../../lib/ime';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { Check, Pencil, Plus, Search, X } from 'lucide-react';
import { api } from '../../lib/api-client';
import type { Project } from '../../types';
import { queryKeys } from '../../lib/queryKeys';
import { useCellPopover } from '../../hooks/useCellPopover';
import { saveWithRetry } from '../../lib/retryableSave';
import { useCellSave } from './useCellSave';
import { CellEmpty } from './CellEmpty';

/**
 * 需求台行内编辑三件套: 优先级 / 负责人 / 标签。
 * 交互词汇与人力气泡同源(useCellPopover 锚定气泡),选中即存、点外即收;
 * 呈现态保持只读密度,悬停铅笔提示可编辑。裁决(2026-09-22):
 * 负责人简版(姓名+主角色) / 标签气泡内可新建 / 不做拖拽排序。
 */

const PRIORITY_LABELS = ['highest', 'high', 'medium', 'low', 'lowest'] as const;

export function PriorityCell({ project, onSaved, rank }: { project: any; onSaved: () => void; rank?: number }) {
  const { t } = useTranslation();
  const pop = useCellPopover('pri-pop', 180, 260);
  const { save, busy } = useCellSave(onSaved);
  const level = Math.min(5, Math.max(1, Number(project.priority) || 5));

  const choose = (p: number) => {
    pop.setOpen(false);
    if (p === level) return;
    save(t('projects:board.colPriority'), () => api.projects.update(project.id, { priority: p }));
  };

  return (
    <span ref={pop.anchorRef} className="req-edit-cell req-edit-cell--pri req-col--priority" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        tabIndex={-1}
        data-testid="priority-edit-btn"
        className={`req-pri req-pri--${level} req-editable`}
        disabled={busy}
        title={t('projects:prioritySelect.hint')}
        aria-expanded={pop.open} onClick={pop.toggle}
      >
        P{level}
        {rank != null && <span className="req-pri-rank" title={t('projects:board.rankHint')}>·{rank}</span>}
      </button>
      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover cell-pop pri-pop" data-testid="priority-popover" style={pop.style}>
          <div className="lc-popover-title">{t('projects:prioritySelect.title')}</div>
          <div className="cell-pop-list">
            {[1, 2, 3, 4, 5].map((p) => (
              <button
                key={p}
                type="button"
                className={`cell-pop-item ${p === level ? 'cell-pop-item--active' : ''}`}
                onClick={() => choose(p)}
              >
                <span className={`req-pri req-pri--${p}`}>P{p}</span>
                <span className="cell-pop-item-label">{t(`projects:priorityLevel.${PRIORITY_LABELS[p - 1]}`)}</span>
                {p === level && <Check size={13} className="cell-pop-check" />}
              </button>
            ))}
          </div>
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}

/** 人员头像(2026-09-23 借鉴裁决 A): 首字圆标,色相按名字哈希稳定落
 *  Okabe-Ito(≤8 色有界,单团队无碰撞);底色淡染与标签 chip 同语言,
 *  配合色彩纪律(裁决 B)不新增饱和噪音。 */
const OKABE_ITO = ['#E69F00', '#56B4E9', '#009E73', '#F0E442', '#0072B2', '#D55E00', '#CC79A7', '#999999'];
const personColor = (name: string): string => {
  let h = 5381;
  for (const ch of name) h = ((h * 31) + (ch.codePointAt(0) ?? 0)) >>> 0;
  return OKABE_ITO[h % OKABE_ITO.length];
};
export function Avatar({ name }: { name: string }) {
  const c = personColor(name);
  const ratio = tagInkRatio(c);
  return (
    <span
      className="req-avatar"
      aria-hidden
      style={{
        color: `color-mix(in srgb, ${c} ${Math.round(ratio * 100)}%, var(--tag-ink))`,
        background: `${c}1f`
      }}
    >
      {name.slice(0, 1)}
    </span>
  );
}

/** I21b/F-08: 密集格不用首字头像（与姓名首字重复、挤占 %/人月），
 *  只留 6px Okabe-Ito 色点做人员识别。 */
export function PersonDot({ name }: { name: string }) {
  return <span className="req-person-dot" aria-hidden style={{ background: personColor(name) }} />;
}

export function OwnerCell({ project, onSaved }: { project: any; onSaved: () => void }) {
  const { t } = useTranslation();
  const pop = useCellPopover('owner-pop', 262, 380);
  const [q, setQ] = useState('');
  const { save, busy } = useCellSave(onSaved);

  const { data: peoplePayload } = useQuery({
    queryKey: queryKeys.people.lists(),
    queryFn: async () => (await api.people.list({ limit: 500, is_active: 'true' })).data as any,
    enabled: pop.open
  });
  const people = useMemo(
    () =>
      ((peoplePayload?.data ?? []) as any[])
        .slice()
        .sort((a, b) => String(a.name).localeCompare(String(b.name), 'zh')),
    [peoplePayload]
  );
  const needle = q.trim().toLowerCase();
  const filtered = needle ? people.filter((p) => String(p.name).toLowerCase().includes(needle)) : people;

  const choose = (id: string | null) => {
    pop.setOpen(false);
    const current = project.owner_id ? String(project.owner_id) : null;
    if (current === (id ? String(id) : null)) return;
    save(t('projects:ownerSelect.title'), () => api.projects.update(project.id, { owner_id: id ?? undefined }));
  };

  return (
    <span ref={pop.anchorRef} className="req-edit-cell req-edit-cell--owner" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        data-testid="owner-edit-btn"
        className={`requirements-owner-btn req-editable ${project.owner_name ? '' : 'is-empty'}`}
        disabled={busy}
        title={t('projects:ownerSelect.hint')}
        aria-expanded={pop.open} onClick={pop.toggle}
      >
        {project.owner_name ? (
          <>
            <Avatar name={project.owner_name} />
            <span>{project.owner_name}</span>
          </>
        ) : (
          t('projects:ownerSelect.none')
        )}
      </button>
      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover cell-pop owner-pop" data-testid="owner-popover" style={pop.style}>
          <div className="lc-popover-title">{t('projects:ownerSelect.title')}</div>
          <div className="cell-pop-search">
            <Search size={12} aria-hidden />
            <input
              autoFocus
              value={q}
              placeholder={t('projects:ownerSelect.searchPlaceholder')}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="cell-pop-list">
            {project.owner_id && (
              <button type="button" className="cell-pop-item cell-pop-item--danger" onClick={() => choose(null)}>
                <X size={13} />
                <span className="cell-pop-item-label">{t('projects:ownerSelect.clear')}</span>
              </button>
            )}
            {filtered.map((p) => {
              const active = String(p.id) === String(project.owner_id);
              return (
                <button
                  key={p.id}
                  type="button"
                  className={`cell-pop-item ${active ? 'cell-pop-item--active' : ''}`}
                  onClick={() => choose(p.id)}
                >
                  <Avatar name={p.name} />
                  <span className="cell-pop-item-label">{p.name}</span>
                  {active && <Check size={13} className="cell-pop-check" />}
                </button>
              );
            })}
            {filtered.length === 0 && <div className="cell-pop-empty">{t('projects:ownerSelect.empty')}</div>}
          </div>
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}

/** 标签 chip 文字色: 向 --tag-ink 收敛的比例按色彩亮度自适应——
 *  亮色(琥珀/黄)多收敛保 AA(2026-09-22 用户实测"预留"暴露: 固定 68% 时
 *  琥珀 ~3.1:1 不达标),较深类别色保留 66% 并向主题文字色收敛。 */
function tagInkRatio(color?: string | null): number {
  if (!color || !/^#[0-9a-f]{6}$/i.test(color)) return 0.66;
  const n = parseInt(color.slice(1), 16);
  const lin = [16, 8, 0].map((sh) => {
    const c = ((n >> sh) & 255) / 255;
    return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
  });
  const lum = 0.2126 * lin[0] + 0.7152 * lin[1] + 0.0722 * lin[2];
  // 0.68 left the gray avatar at 4.48:1 on its actual translucent surface.
  return lum > 0.4 ? 0.42 : 0.66;
}

export function TagsCell({
  project,
  allTags,
  onSaved,
  onFilterByTag,
  activeTagId
}: {
  project: any;
  allTags: any[];
  onSaved: () => void;
  /** 2026-09-22 Q3 裁决: chip 点击=按此标签过滤(GitHub 式),再点同枚取消 */
  onFilterByTag: (tagId: string | number) => void;
  activeTagId?: string;
}) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const pop = useCellPopover('tags-pop', 262, 400);
  const [q, setQ] = useState('');
  const [draftName, setDraftName] = useState('');
  const { save, busy } = useCellSave(onSaved);

  const currentIds = new Set<string>((project.tags ?? []).map((tg: any) => String(tg.id)));
  const needle = q.trim().toLowerCase();
  const visible = needle
    ? allTags.filter((tg) => String(tg.name).toLowerCase().includes(needle))
    : allTags;

  const commit = (nextIds: Set<string>) => {
    // tag_ids 是 junction 载荷(update 端点特有),不在 Project 实体列集
    save(t('projects:tags.label'), () =>
      api.projects.update(project.id, { tag_ids: [...nextIds] } as unknown as Partial<Project>)
    );
  };

  const toggle = (tagId: string | number) => {
    if (busy) return;
    const key = String(tagId);
    const next = new Set(currentIds);
    if (next.has(key)) next.delete(key);
    else next.add(key);
    commit(next);
  };

  /** 新建标签并直接打上; 重名(409 带 data)时复用已有标签 */
  const createAndAdd = () => {
    const name = draftName.trim();
    if (!name || busy) return;
    const hit = allTags.find((tg) => tg.name === name);
    save(t('projects:tags.label'), async () => {
      let tag = hit;
      if (!tag) {
        try {
          tag = ((await saveWithRetry(() => api.tags.create({ name }))).data as any)?.data;
          await queryClient.invalidateQueries({ queryKey: queryKeys.tags.list() });
        } catch (err: any) {
          tag = err?.response?.data?.data;
          // 不是"重名可复用"的失败：建标签没成功就到此为止，由提示条说明。
          if (!tag) throw err;
        }
      }
      const next = new Set(currentIds);
      next.add(String(tag.id));
      // tag_ids 是 junction 载荷(update 端点特有),不在 Project 实体列集
      await api.projects.update(project.id, { tag_ids: [...next] } as unknown as Partial<Project>);
      setDraftName('');
    });
  };

  const tags: any[] = project.tags ?? [];
  /* 2026-09-22 Q1-B 裁决: 标签迁入名称格行尾(弹性列吸收长度,不占独立列预算);
     Q1+Q5 联立: 标签治理(只放正交属性)后常态 1-2 枚全量可见,超出折叠 +N
     (点击 +N 即达全量编辑弹层,不止 title) */
  return (
    /* data-fit-min：列宽菜单"自适应列宽"量名称格时，这一块按下限（只留加号钮）计——
       标签是弹性内容，列越宽露出越多；按全量计会把名称列一路撑到上限 */
    <span ref={pop.anchorRef} className="req-tags-inline" data-fit-min onClick={(e) => e.stopPropagation()}>
      {/* 裁切下沉(2026-10-11 L2 裁决): chips 子容器吸收收窄压力,+/铅笔为
          直接子项永不入裁切——曾整容器 overflow:hidden 把加号钮裁到可见宽 0 */}
      <span className="req-tags-chips">
        {tags.slice(0, 2).map((tag: any) => (
          <button
            key={tag.id}
            type="button"
            tabIndex={-1}
            className={`req-tag req-tag--filter ${String(activeTagId) === String(tag.id) ? 'req-tag--filtering' : ''}`}
            title={t('projects:tagSelect.filterHint')}
            /* 批 3F: 标签只留色点,文字中性——彩色文字与琥珀告警/红字 P1 抢注意力
               (DV-2 判定问句: 去掉文字色读数不变=装饰);过滤态圈线随 currentColor 转中性,
               点内颜色仍在,足够辨认 */
            style={{ color: 'var(--text-secondary)' }}
            onClick={(e) => { e.stopPropagation(); onFilterByTag(tag.id); }}
          >
            <span className="req-tag-dot" style={{ background: tag.color || 'var(--tag-default-color)' }} />
            <span>{tag.name}</span>
          </button>
        ))}
        {tags.length > 2 && (
          <button
            type="button"
            tabIndex={-1}
            className="req-tag req-tag--more"
            title={tags.slice(2).map((tg: any) => tg.name).join('、')}
            onClick={(e) => { e.stopPropagation(); pop.toggle(); }}
          >
            +{tags.length - 2}
          </button>
        )}
      </span>
      {tags.length === 0 && (
        <button
          type="button"
          tabIndex={-1}
          className="req-tag req-tag--add"
          title={t('projects:tagSelect.addTitle')}
          aria-label={t('projects:tagSelect.addTitle')}
          onClick={(e) => { e.stopPropagation(); pop.toggle(); }}
        >
          +
        </button>
      )}
      <button
        type="button"
        tabIndex={-1}
        data-testid="tags-edit-btn"
        className="req-pencil req-pencil--act"
        title={t('projects:tagSelect.hint')}
        aria-label={t('projects:tagSelect.hint')}
        onClick={(e) => { e.stopPropagation(); pop.toggle(); }}
      >
        <Pencil size={10} aria-hidden />
      </button>
      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover cell-pop tags-pop" data-testid="tags-popover" style={pop.style}>
          <div className="lc-popover-title">{t('projects:tagSelect.title')}</div>
          <div className="cell-pop-search">
            <Search size={12} aria-hidden />
            <input
              value={q}
              placeholder={t('projects:tagSelect.searchPlaceholder')}
              onChange={(e) => setQ(e.target.value)}
            />
          </div>
          <div className="cell-pop-list">
            {visible.map((tg) => {
              const active = currentIds.has(String(tg.id));
              return (
                <button
                  key={tg.id}
                  type="button"
                  className={`cell-pop-item ${active ? 'cell-pop-item--active' : ''}`}
                  onClick={() => toggle(tg.id)}
                >
                  <span className="cell-pop-tagdot" style={{ background: tg.color || 'var(--text-secondary)' }} />
                  <span className="cell-pop-item-label">{tg.name}</span>
                  <span className="cell-pop-item-meta">{t('projects:tagSelect.usageCount', { count: tg.project_count ?? 0 })}</span>
                  {active && <Check size={13} className="cell-pop-check" />}
                </button>
              );
            })}
            {visible.length === 0 && <div className="cell-pop-empty">{t('projects:tagSelect.empty')}</div>}
          </div>
          <div className="cell-pop-new">
            <input
              value={draftName}
              placeholder={t('projects:tagSelect.newPlaceholder')}
              onChange={(e) => setDraftName(e.target.value)}
              onKeyDown={(e) => e.key === 'Enter' && !isImeComposing(e) && createAndAdd()}
            />
            <button
              type="button"
              className="cell-pop-new-btn"
              disabled={busy || !draftName.trim()}
              title={t('projects:tagSelect.newAdd')}
              onClick={createAndAdd}
            >
              <Plus size={14} />
            </button>
          </div>
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}

/** 所属组件: 自由文本 combobox(列出已有值+可输入新值),与版本字段同款裁决 */
export function ComponentCell({
  project,
  options,
  onSaved
}: {
  project: any;
  options: string[];
  onSaved: () => void;
}) {
  const { t } = useTranslation();
  const pop = useCellPopover('component-pop', 262, 320);
  const [draft, setDraft] = useState('');
  const { save, busy } = useCellSave(onSaved);
  const value = String(project.component ?? '').trim();

  const commit = (v: string) => {
    pop.setOpen(false);
    if (v === value) return;
    // component 是遗留自由文本列(066 组件域已迁 component_id),列外字段绕实体类型
    save(t('projects:board.colComponent'), () =>
      api.projects.update(project.id, { component: v || null } as unknown as Partial<Project>)
    );
  };

  const needle = draft.trim().toLowerCase();
  const visible = needle
    ? options.filter((c) => c.toLowerCase().includes(needle))
    : options;

  return (
    <span ref={pop.anchorRef} className="req-edit-cell req-edit-cell--component req-col--component" onClick={(e) => e.stopPropagation()}>
      <button
        type="button"
        tabIndex={-1}
        data-testid="component-edit-btn"
        className={`requirements-component-btn req-editable ${value ? '' : 'is-empty'}`}
        disabled={busy}
        title={t('projects:component.hint')}
        aria-expanded={pop.open} onClick={pop.toggle}
      >
        {value || <CellEmpty />}
      </button>
      {pop.open && (
        <PopoverPortal>
        <div className="lc-popover cell-pop component-pop" data-testid="component-popover" style={pop.style}>
          <div className="lc-popover-title">{t('projects:component.title')}</div>
          <div className="cell-pop-search">
            <Search size={12} aria-hidden />
            <input
              autoFocus
              value={draft}
              placeholder={t('projects:component.searchPlaceholder')}
              onChange={(e) => setDraft(e.target.value)}
              onKeyDown={(e) => {
                if (e.key === 'Enter' && !isImeComposing(e)) commit(draft.trim());
              }}
            />
          </div>
          <div className="cell-pop-list">
            {visible.map((c) => (
              <button
                key={c}
                type="button"
                className={`cell-pop-item ${c === value ? 'cell-pop-item--active' : ''}`}
                onClick={() => commit(c)}
              >
                <span className="cell-pop-item-label">{c}</span>
                {c === value && <Check size={13} className="cell-pop-check" />}
              </button>
            ))}
            {needle && !visible.some((c) => c === needle) && (
              <button type="button" className="cell-pop-item cell-pop-item--create" onClick={() => commit(needle)}>
                <Plus size={13} />
                <span className="cell-pop-item-label">{needle}</span>
              </button>
            )}
            {!needle && visible.length === 0 && (
              <div className="cell-pop-empty">{t('projects:component.empty')}</div>
            )}
          </div>
          {value && (
            <button type="button" className="cell-pop-item cell-pop-item--danger" onClick={() => commit('')}>
              <X size={13} />
              <span className="cell-pop-item-label">{t('projects:component.clear')}</span>
            </button>
          )}
        </div>
        </PopoverPortal>
      )}
    </span>
  );
}
