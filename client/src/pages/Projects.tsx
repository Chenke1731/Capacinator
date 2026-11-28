import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { isImeComposing } from '../lib/ime';
import { useVirtualizer } from '@tanstack/react-virtual';
import { flattenTrees, type FlatRow } from '../lib/demandTree';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Plus, Edit2, Trash2, Tag, ChevronDown, ChevronRight, Search, X, GitBranch, CornerDownRight, Info, MoreHorizontal, SlidersHorizontal, AlertTriangle, Clock } from 'lucide-react';
import { DropdownMenu, DropdownMenuTrigger, DropdownMenuContent, DropdownMenuItem, DropdownMenuCheckboxItem, DropdownMenuLabel, DropdownMenuSeparator } from '../components/ui/dropdown-menu';
import { api } from '../lib/api-client';
import { asList } from '../lib/apiPayload';
import { conflictTooltip, overdueLine } from '../lib/riskDetails';
import { queryKeys } from '../lib/queryKeys';
import { keepBoardData } from '../lib/boardPlaceholder';
import { invalidateSchedulingReads } from '../lib/invalidateSchedulingReads';
import { PriorityCell, TagsCell, ComponentCell } from '../components/boards/EditableCells';
import { KlocCell, EffortCell, RoleCell, PrimaryDevCell, VersionPart, ReleaseCell, IterationCell } from '../components/boards/BoardCells';
import { CellEmpty, titleWithGap } from '../components/boards/CellEmpty';
import { useCellSave } from '../components/boards/useCellSave';
import { boardGaps } from '../lib/boardGaps';
import { ReqCheckbox } from '../components/boards/ReqCheckbox';
import { RowDetailDrawer } from '../components/boards/RowDetailDrawer';
import { BulkActionBar } from '../components/boards/BulkActionBar';
import { FilterSelect } from '../components/ui/FilterSelect';
import { FormSelect } from '../components/ui/FormSelect';
import { BoardNotifications } from '../components/boards/BoardNotifications';
import { ErrorMessage } from '../components/ui/ErrorMessage';
import ProjectModal from '../components/modals/ProjectModal';
import { LifecycleCellControls } from '../components/lifecycle/LifecycleCellControls';
import { TagManagerDialog } from '../components/tags/TagManagerDialog';
import { useModal } from '../hooks/useModal';
import { useMutationFailureToaster } from '../hooks/useMutationFailureToaster';
import { useScenario } from '../contexts/ScenarioContext';
import { useIntakeCapture } from '../contexts/IntakeCaptureContext';
import { useUser } from '../contexts/UserContext';
import { TASK_VIEW_IDS, countByTaskView, taskViewPredicate, type TaskViewId } from '../lib/taskViews';
import { categoryOfTypeName } from '../lib/projectCategories';
import {
  REQ_COLUMNS, REQ_WIDTHS_STORE, clampWidth, sanitizeColWidths,
  COL_PRESET_IDS, COL_PRESET_STORE,
  TIER_HIDDEN, tierOf,
  REQ_USER_TOGGLEABLE, REQ_HIDDEN_STORE, sanitizeColHidden, resolveHiddenCols,
  type ReqColKey, type ColPresetId
} from '../lib/reqBoardColumns';
import type { Project } from '../types';
import './Projects.css';

/**
 * 需求台 (2026-09-21 分流裁决) — 项目导航 → 需求 tab.
 *
 * 信息密度重做: 名称(子类型+标签) | 状态(就地推进) | 人力(两侧实名+池 FTE) |
 * 版本(产品·RP 两段内联可编辑) | 优先级 | 负责人 | 操作(图标+二次确认删除)。
 * 平铺不做版本分组(2026-09-22 裁决): 版本/交付计划两列已携带该信息,
 * 版本维度改由工具栏筛选表达; 行内只呈现 SR/AR 粒度事项本体; 告警行淡黄底+短词。
 * 砍掉: 起止日期列 / 查看详情按钮(行点击即详情) / 人力分配旧弹窗。
 */

/** 优先级/负责人/标签三列由 EditableCells 提供(锚定气泡就地编辑) */

/** I21b/F-04: 冲突/逾期的最小行内信号。悬停给明细（I33）：谁超负荷、这个人被分了多少、
 *  本需求占多少；逾期是计划完成日与天数。行上没有明细（老缓存行）时回落到通用提示；
 *  整表在行详情侧栏"风险"区。
 *  放在状态格内：图标 16px，不与名称格的标签/AR 按钮抢宽。 */
function RiskIcons({ row }: { row: Record<string, any> }) {
  const { t } = useTranslation();
  const conflict = row.has_conflict === true;
  const overdue = row.is_overdue === true;
  if (!conflict && !overdue) return null;
  return (
    <span className="req-risk-icons">
      {conflict && (
        <span className="req-risk-icon req-risk-icon--conflict" data-testid="risk-icon-conflict"
              role="img" aria-label={t('projects:board.riskConflict')} title={conflictTooltip(row) ?? t('projects:board.riskConflictHint')}>
          <AlertTriangle size={12} />
        </span>
      )}
      {overdue && (
        <span className="req-risk-icon req-risk-icon--overdue" data-testid="risk-icon-overdue"
              role="img" aria-label={t('projects:board.riskOverdue')} title={overdueLine(row) ?? t('projects:board.riskOverdueHint')}>
          <Clock size={12} />
        </span>
      )}
    </span>
  );
}

/** 需求编号列（原名"外部编号"，2026-11-25 用户裁决改名）: 每行(顶层/SR/子行)统一就地编辑,
    自由文本——前缀(SRxxx/ARxxx)自述粒度,混排世界粒度是事项属性不是树结构位置(2026-09-22 裁决)。
    需求编号是 SE 分析、分解后才有的: 已排序/已启动还没有编号时,格子显示橙色"待分解"
    (规则在服务端,见 lib/boardGaps)。已启动的需求可以改编号、不能清空——这里先拦,服务端同样把关。 */
function NumberPart({ project, onSaved }: { project: any; onSaved: () => void }) {
  const { t } = useTranslation();
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState('');
  // 保存走单元格的统一出口(2026-11-25 盲评 F6): 失败进看板上方的"保存失败"提示条(带重试),
  // 不再无声无息——此前只有成功分支,失败时输入框停在没存上的值上
  const { save } = useCellSave(onSaved);
  const value = (project.external_number ?? '') as string;
  const gap = boardGaps(project).number;
  const started = project.lifecycle_state === 'in_iteration';
  // 已启动的需求编号可改不可清(2026-11-25 用户裁决): 输入框一清空就在下面说明原因
  const clearedOnStarted = started && draft.trim() === '' && value.trim() !== '';
  if (editing) {
    return (
      <span className="req-inline-edit">
        <input
          className="inline-edit-input req-number-input inline-edit-input--expand"
          value={draft}
          style={{ width: `${Math.max(4, draft.length + 2)}ch` }}
          autoFocus
          aria-invalid={clearedOnStarted || undefined}
          placeholder={t('projects:number.placeholder')}
          onChange={(e) => { setDraft(e.target.value); e.target.size = Math.max(2, e.target.value.length + 1); }}
          onBlur={() => {
            const trimmed = draft.trim();
            // 清空不保存: 关掉编辑面,编号原样保留(原因在输入框清空时已经写在下面)。
            // 不留一个失焦的编辑面——去点别的格子时会同时出现两个编辑面(盲评 F7)
            if (trimmed !== value && !clearedOnStarted) {
              // external_number 不在共享的 Project 类型里(遗留自由文本列),与组件格同法绕过实体类型
              save(t('projects:board.colNumber'), () =>
                api.projects.update(project.id, { external_number: trimmed || null } as unknown as Partial<Project>)
              );
            }
            setEditing(false);
          }}
          onKeyDown={(e) => {
            if (e.key === 'Enter' && !isImeComposing(e)) (e.target as HTMLInputElement).blur();
            if (e.key === 'Escape') setEditing(false);
          }}
        />
        {clearedOnStarted && <span className="req-inline-edit-error" role="alert">{t('projects:number.keepWhenStarted')}</span>}
      </span>
    );
  }
  return (
    <span className="req-edit-cell req-edit-cell--number req-col--number" onClick={(e) => e.stopPropagation()}>
      <button type="button" tabIndex={-1} className="req-number-part req-editable"
              data-testid="number-edit-btn"
              title={value ? `${value} · ${t('projects:number.hint')}` : titleWithGap(t('projects:number.hint'), gap, t)}
              onClick={() => { setDraft(value); setEditing(true); }}>
        {/* 还没有编号、也还没到该分解的阶段: 弱化显示内部序号(列表截图永远携带可指代标识) */}
        {value || (gap === 'decompose'
          ? <CellEmpty gap="decompose" />
          : <span className="text-muted">CAP-{project.seq_number}</span>)}
      </button>
    </span>
  );
}

/** 版本筛选"未排"哨兵: 筛出 product_version/release_version 为空的事项 */
const VERSION_NONE = '__none__';

/* 列模型(REQ_COLUMNS/档位隐藏集/列预设)已提取至 ../lib/reqBoardColumns——
   表头↔数据列对齐守卫(scripts/verify-req-board-alignment.mjs)与页面同源取期望集,
   改列集/档位只动那一处。表头/行侧隐藏一律走 .req-col--{key} 类选择器,
   禁 nth-child(预设缩短表头 DOM 后位置选择器命中错列,E1 事故;lint:ui 规则 13 拦截)。 */
/** U20 返回上下文键: { scrollTop, selected[] } — sessionStorage(会话内有效) */
const REQ_BOARD_CTX = 'req-board-ctx-v1';
/** 表头文字的键,按列顺序。表头和列开关菜单共用这一份——两处各写一遍就会漂移。 */
const REQ_COL_HEAD: ReadonlyArray<readonly [string, ReqColKey]> = [
  ['projects:board.colName', 'name'],
  ['projects:board.colNumber', 'number'],
  ['projects:board.colComponent', 'component'],
  ['projects:lifecycleColumn', 'lifecycle'],
  ['projects:board.colKloc', 'kloc'],
  ['projects:board.colEffort', 'effort'],
  ['projects:board.colSe', 'se'],
  ['projects:board.colMde', 'mde'],
  ['projects:board.colVersion', 'version'],
  ['projects:board.colRelease', 'release'],
  ['projects:board.colIteration', 'iter'],
  ['projects:board.colPriority', 'priority'],
  ['projects:board.colPrimary', 'primary'],
  ['common:actions', 'actions']
];
/** 批量端点单次上限(与服务端 ProjectsController batch-* 校验同步;
 *  超限走本地报错而非服务端 400——用户看到的必须是本地化文案) */
const BATCH_LIMIT = 2000;

function ColumnGrip({ colKey, widths, setWidths }: {
  colKey: ReqColKey;
  widths: Partial<Record<ReqColKey, number>>;
  setWidths: React.Dispatch<React.SetStateAction<Partial<Record<ReqColKey, number>>>>;
}) {
  const { t } = useTranslation();
  const col = REQ_COLUMNS.find((c) => c.key === colKey)!;
  const persist = (next: Partial<Record<ReqColKey, number>>) =>
    localStorage.setItem(REQ_WIDTHS_STORE, JSON.stringify(next));

  const onPointerDown = (e: React.PointerEvent<HTMLSpanElement>) => {
    e.stopPropagation();
    const el = e.currentTarget;
    el.setPointerCapture(e.pointerId);
    el.classList.add('req-col-grip--active');
    document.body.classList.add('req-col-dragging');
    const startX = e.clientX;
    // 从实际渲染宽起步(fr 列也准),拖拽增量叠加
    const startW = el.parentElement?.getBoundingClientRect().width ?? col.def[0];
    let last = widths;
    const move = (ev: PointerEvent) => {
      const next = clampWidth(col, startW + ev.clientX - startX);
      setWidths((prev) => {
        last = { ...prev, [colKey]: next };
        return last;
      });
    };
    const up = () => {
      el.classList.remove('req-col-grip--active');
      document.body.classList.remove('req-col-dragging');
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      persist(last);
    };
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
  };

  const reset = (e: React.MouseEvent) => {
    e.stopPropagation();
    setWidths((prev) => {
      const next = { ...prev };
      delete next[colKey];
      persist(next);
      return next;
    });
  };

  return (
    <span
      className="req-col-grip"
      data-testid={`col-grip-${colKey}`}
      title={t('projects:board.resizeHint')}
      onPointerDown={onPointerDown}
      onDoubleClick={reset}
    />
  );
}

/** SR→AR 树: 无父=顶层(普通需求或 SR),有父=子行(AR)。
    聚合(规模/人力/状态分布)直接由子行数据求和——单一数据源,汇总恒等于子行之和。 */
interface ProjectTree {
  project: any;
  children: any[];
  agg: {
    count: number;
    kloc: number | null;
    pm: number | null;
    effortPm: number | null;
    sePm: number | null;
    mdePm: number | null;
    sePersons: string[];
    mdePersons: string[];
    primaryPersons: string[];
    /** 子行交付计划(RP)去重升序——批 2D: 父行交付计划列改显发布聚合,
     *  不再复用迭代窗口(旧实现两列同值,56px 还截断,E5) */
    releaseVersions: string[];
    states: Array<{ state: string | null; count: number }>;
  } | null;
}

function aggregateChildren(children: any[]): ProjectTree['agg'] {
  if (children.length === 0) return null;
  const round2 = (n: number) => Math.round(n * 100) / 100;
  let kloc: number | null = null;
  let effortPm: number | null = null;
  let sePm: number | null = null;
  let mdePm: number | null = null;
  const sePersons = new Set<string>();
  const mdePersons = new Set<string>();
  const primaryPersons = new Set<string>();
  const releaseVersions = new Set<string>();
  const stateCount = new Map<string | null, number>();
  for (const c of children) {
    const e = c.estimation_summary;
    if (e) {
      kloc = round2((kloc ?? 0) + Number(e.kloc || 0));
      effortPm = round2((effortPm ?? 0) + Number(e.pm || 0));
    }
    const de = c.design_estimates;
    if (de) {
      sePm = round2((sePm ?? 0) + Number(de.se ?? 0));
      mdePm = round2((mdePm ?? 0) + Number(de.mde ?? 0));
    }
    if (c.se_assignment?.person_name) sePersons.add(c.se_assignment.person_name);
    if (c.mde_assignment?.person_name) mdePersons.add(c.mde_assignment.person_name);
    if (c.primary_dev?.person_name) primaryPersons.add(c.primary_dev.person_name);
    if (c.release_version) releaseVersions.add(String(c.release_version));
    const key = c.lifecycle_state ?? null;
    stateCount.set(key, (stateCount.get(key) ?? 0) + 1);
  }
  return {
    count: children.length,
    kloc,
    pm: effortPm,
    effortPm,
    sePm,
    mdePm,
    sePersons: [...sePersons],
    mdePersons: [...mdePersons],
    primaryPersons: [...primaryPersons],
    releaseVersions: [...releaseVersions].sort(),
    states: [...stateCount.entries()]
      .map(([state, count]) => ({ state, count }))
      .sort((a, b) => b.count - a.count || String(a.state).localeCompare(String(b.state)))
  };
}


/** SR 行交付计划尾行: 子行迭代窗口的最早起~最晚止(派生只读,设计 §3) */
function aggIterWindow(children: any[]): { start: string; end: string; names: string[] } | null {
  const its = children.map((c) => c.iteration).filter(Boolean);
  if (its.length === 0) return null;
  const start = its.map((i) => i.start_date).sort()[0];
  const end = its.map((i) => i.end_date).sort().reverse()[0];
  const names = [...new Set(its.map((i) => i.name))];
  return { start, end, names };
}

function buildTree(rows: any[]): ProjectTree[] {
  const childrenOf = new Map<string, any[]>();
  const tops: any[] = [];
  const byId = new Map(rows.map((r) => [r.id, r]));
  for (const r of rows) {
    const parent = r.parent_id ? byId.get(r.parent_id) : undefined;
    if (parent) {
      const list = childrenOf.get(r.parent_id) ?? [];
      list.push(r);
      childrenOf.set(r.parent_id, list);
    } else {
      tops.push(r);
    }
  }
  return tops.map((project) => {
    const children = childrenOf.get(project.id) ?? [];
    return { project, children, agg: aggregateChildren(children) };
  });
}

/** 平铺排序: 优先级 → 产品版本 → 交付版本 → 名称; 未排版本沉底(文本排序天然正确) */
function sortTrees(trees: ProjectTree[]): ProjectTree[] {
  const sink = (v: unknown) => String(v ?? '').trim() || '\uffff';
  return [...trees].sort((a, b) => {
    const pa = a.project.priority ?? 5;
    const pb = b.project.priority ?? 5;
    if (pa !== pb) return pa - pb;
    const byProduct = sink(a.project.product_version).localeCompare(sink(b.project.product_version));
    if (byProduct) return byProduct;
    const byRelease = sink(a.project.release_version).localeCompare(sink(b.project.release_version));
    if (byRelease) return byRelease;
    return String(a.project.name).localeCompare(String(b.project.name));
  });
}

export function Projects() {
  const navigate = useNavigate();
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const { currentScenario } = useScenario();
  const { openCapture } = useIntakeCapture();

  /** U20 URL 视图状态: 筛选/任务视图/同类告警/列预设入 URL——可分享、
   *  刷新/返回即恢复;后续变化 replace 写回(不刷历史栈) */
  const [searchParams, setSearchParams] = useSearchParams();
  const urlFilters = {
    search: searchParams.get('q') ?? '',
    lifecycle_state: searchParams.get('lc') ?? '',
    tag_id: searchParams.get('tag') ?? '',
    component: searchParams.get('comp') ?? '',
    subtype: searchParams.get('sub') ?? '',
    product_version: searchParams.get('pv') ?? '',
    release_version: searchParams.get('rv') ?? ''
  };
  const [filters, setFilters] = useState(urlFilters);
  /** 搜索框本地值(U20: 初始与 URL q 同步——恢复时框内可见关键词) */
  const [searchInput, setSearchInput] = useState(urlFilters.search);
  /** U15 任务视图(2026-10-17): ''=全部;谓词/计数单一真相在 lib/taskViews,
   *  七视图只组织服务端行事实(生命周期态/告警码/分配估算/冲突/逾期标志) */
  const [taskView, setTaskView] = useState<TaskViewId | ''>(() => {
    const v = searchParams.get('tv') ?? '';
    return (TASK_VIEW_IDS as readonly string[]).includes(v) ? (v as TaskViewId) : '';
  });
  /** I02g 逾期参考日：告警深链携带，board-feed 与 Dashboard 用同一参考日 */
  const [referenceDate, setReferenceDate] = useState(() => searchParams.get('reference_date') ?? '');
  /** U16 列预设: localStorage 持久化,非法值回落默认档 */
  const [colPreset, setColPreset] = useState<ColPresetId>(() => {
    const fromUrl = searchParams.get('preset') ?? '';
    if ((COL_PRESET_IDS as readonly string[]).includes(fromUrl)) return fromUrl as ColPresetId;
    try {
      const v = JSON.parse(localStorage.getItem(COL_PRESET_STORE) ?? 'null');
      return (COL_PRESET_IDS as readonly string[]).includes(v) ? (v as ColPresetId) : 'default';
    } catch {
      return 'default';
    }
  });
  const applyColPreset = (v: ColPresetId) => {
    setColPreset(v);
    localStorage.setItem(COL_PRESET_STORE, JSON.stringify(v));
  };
  /** 列开关(2026-11-25 用户裁决): 默认档下用户自己藏掉的列,自动记住。算"现在隐藏哪些列"
   *  只在 lib/reqBoardColumns.resolveHiddenCols 一处(预设 > 用户开关 > 档位)。 */
  const [colHidden, setColHidden] = useState<ReqColKey[]>(() => {
    try {
      return sanitizeColHidden(JSON.parse(localStorage.getItem(REQ_HIDDEN_STORE) ?? '[]'));
    } catch {
      return [];
    }
  });
  const applyColHidden = (next: ReqColKey[]) => {
    setColHidden(next);
    localStorage.setItem(REQ_HIDDEN_STORE, JSON.stringify(next));
  };
  const toggleCol = (key: ReqColKey) =>
    applyColHidden(colHidden.includes(key) ? colHidden.filter((k) => k !== key) : [...colHidden, key]);
  /** U16 行详情侧栏: 承接被预设/窄视口隐藏的字段 */
  const [detailRow, setDetailRow] = useState<Record<string, any> | null>(null);
  /** U17 只看同类: 按告警码过滤——接入属性管线(chips 计数随筛选联动) */
  const [warningFilter, setWarningFilter] = useState(searchParams.get('warn') ?? '');
  const closeDetail = () => { setDetailRow(null); };

  /** U20 URL 写回: 任一视图状态变化 → replace 到当前查询串(空值不写)。
   *  deps 不含 searchParams——写回不回流,无环 */
  useEffect(() => {
    const next: Record<string, string> = {};
    if (filters.search) next.q = filters.search;
    if (filters.lifecycle_state) next.lc = filters.lifecycle_state;
    if (filters.tag_id) next.tag = filters.tag_id;
    if (filters.component) next.comp = filters.component;
    if (filters.subtype) next.sub = filters.subtype;
    if (filters.product_version) next.pv = filters.product_version;
    if (filters.release_version) next.rv = filters.release_version;
    if (taskView) next.tv = taskView;
    if (referenceDate) next.reference_date = referenceDate;
    if (warningFilter) next.warn = warningFilter;
    if (colPreset !== 'default') next.preset = colPreset;
    setSearchParams(Object.keys(next).length > 0 ? next : {}, { replace: true });
  }, [filters, taskView, referenceDate, warningFilter, colPreset, setSearchParams]);
  /** U15 个人视图: 任务视图+属性筛选快照,localStorage 按 profile 分键(保存/恢复/删除) */
  const { currentUser } = useUser();
  const personalViewsKey = `capacinator-req-personal-views:${currentUser?.id ?? 'default'}`;
  const [personalViews, setPersonalViews] = useState<{ name: string; taskView: TaskViewId | ''; colPreset?: ColPresetId; colHidden?: ReqColKey[]; filters: Record<string, string> }[]>([]);
  const [appliedPersonalView, setAppliedPersonalView] = useState('');
  const [namingView, setNamingView] = useState(false);
  const [viewName, setViewName] = useState('');
  useEffect(() => {
    try {
      setPersonalViews(JSON.parse(localStorage.getItem(personalViewsKey) ?? '[]'));
    } catch {
      setPersonalViews([]);
    }
    setAppliedPersonalView('');
    setNamingView(false);
    setViewName('');
  }, [personalViewsKey]);
  const [collapsedSR, setCollapsedSR] = useState<Set<string>>(new Set());
  /** 搜索防抖: 击键只更新本地值,150ms 静默后才触发全量过滤/排序/树重建 */
  useEffect(() => {
    const id = setTimeout(() => setFilters((prev) => (prev.search === searchInput ? prev : { ...prev, search: searchInput })), 150);
    return () => clearTimeout(id);
  }, [searchInput]);
  const [decomposeParent, setDecomposeParent] = useState<any | null>(null);
  const [confirmingDelete, setConfirmingDelete] = useState<string | null>(null);
  const [tagManagerOpen, setTagManagerOpen] = useState(false);
  /** 就地保存反馈: 行 flash(版本两列同样走行反馈,平铺后无组头可跳) */
  const [flashId, setFlashId] = useState<string | null>(null);
  /** I51: 定位请求先挂起——清筛选可能换服务端查询，等目标行真的进入当前数据再闪 */
  const [pendingLocateId, setPendingLocateId] = useState<string | null>(null);
  /** 同一行连续保存时 flashId 不变，用递增 token 重开 900ms 反馈窗口 */
  const [flashNonce, setFlashNonce] = useState(0);

  const addProjectModal = useModal();
  const editProjectModal = useModal();
  const [editingProject, setEditingProject] = useState<Project | null>(null);

  const { data: projects, isLoading, isFetching, isPlaceholderData, error, refetch } = useQuery({
    // board-feed 裸 {data} 信封与 list 分页信封不同形——专用键,不再借
    // list 键(2026-10-13 缓存键守卫首战: 同签名换端点即互投毒)
    queryKey: queryKeys.projects.boardFeed(filters.lifecycle_state, currentScenario?.id, referenceDate),
    queryFn: async () => {
      // board-feed (P7): the whole board in one slim request — projection
      // audited against the board's 14 cells + tree/filter/category inputs.
      // Replaces the loop-paging stopgap that itself replaced limit:200.
      const response = await api.projects.boardFeed({
        ...(filters.lifecycle_state ? { lifecycle_state: filters.lifecycle_state } : {}),
        ...(referenceDate ? { reference_date: referenceDate } : {})
      });
      // sendSuccess wraps once ({success, data}), the controller once more
      // ({data: rows, total}) — unwrap to the rows array either way.
      const payload = (response.data as any)?.data;
      const rows: any[] = asList(payload);
      return rows.map((project) => ({
        ...project,
        project_type: project.project_type_name
          ? { id: project.project_type_id, name: project.project_type_name, color_code: project.project_type_color_code }
          : undefined
      }));
    },
    // I51: 切筛选时保留上一份看板——工具栏与表格不卸载，焦点留在刚操作的筛选框；
    // 首载没有上一份数据，仍走骨架。只在场景/参考日不变时沿用占位，避免把上一
    // 个场景的行短暂当成当前场景的结果。isFetching 另给 aria-busy。
    placeholderData: (previousData, previousQuery) =>
      keepBoardData(previousData, previousQuery?.queryKey, currentScenario?.id),
    enabled: !!currentScenario
  });

  const { data: tagsData, isPending: tagsPending } = useQuery({
    queryKey: queryKeys.tags.list(),
    queryFn: async () => (await api.tags.list()).data
  });
  const tags = (tagsData?.data as any[]) || [];

  // I51: URL/保存视图引用已删除标签时，筛选值仍在但 options 里没有它——补一个
  // 明确可见的“已删除的标签”项（不静默丢筛选，EXP-005 筛选可见），选中“全部”即清除。
  // 标签列表未 settle 时不误标“已删除”：加载中/失败各给一个可辨识的状态（评审 F4）。
  const tagFilterOptions = useMemo(() => {
    const options = tags.map((tag) => ({ value: String(tag.id), label: String(tag.name) }));
    if (!filters.tag_id) return options;
    if (tagsData === undefined) {
      options.unshift({
        value: filters.tag_id,
        label: tagsPending ? t('projects:tags.filterLoading') : t('projects:tags.filterUnavailable')
      });
    } else if (!options.some((o) => o.value === filters.tag_id)) {
      options.unshift({ value: filters.tag_id, label: t('projects:tags.filterDeleted') });
    }
    return options;
  }, [tags, tagsData, tagsPending, filters.tag_id, t]);

  // Controlled component dimension (066): resolve component names for
  // display/filtering; rows predating the backfill fall back to their
  // legacy free-text component value so nothing disappears.
  const { data: componentsData } = useQuery({
    queryKey: queryKeys.components.list(),
    queryFn: async () => {
      const response = await api.components.list();
      const payload = response.data;
      return asList(payload);
    }
  });
  const componentNameById = useMemo(() => {
    const m = new Map<string, string>();
    for (const c of (componentsData as any[]) || []) m.set(String(c.id), String(c.name));
    return m;
  }, [componentsData]);

  const deleteProjectMutation = useMutation({
    mutationFn: (id: string) => api.projects.delete(id),
    onSuccess: () => {
      setConfirmingDelete(null);
      queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
    }
  });

  // Category scoping (需求台) + client filters
  // 组件/版本选项来自全量需求(不受各自筛选影响),排序稳定
  const demandRows = useMemo(
    () => (projects ?? [])
      .filter((p: any) => categoryOfTypeName(p.project_type_name) === 'demand')
      .map((p: any) => ({
        ...p,
        component: p.component_id ? (componentNameById.get(String(p.component_id)) ?? '') : (p.component ?? '')
      })),
    [projects, componentNameById]
  );
  const distinctOf = (field: 'component' | 'product_version' | 'release_version') =>
    [...new Set(demandRows.map((p: any) => String(p[field] ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh'));
  const componentOptions = useMemo(() => distinctOf('component'), [demandRows]);
  const subtypeOptions = useMemo(
    () => [...new Set(demandRows.map((p: any) => String(p.project_sub_type_name ?? '').trim()).filter(Boolean))]
      .sort((a, b) => a.localeCompare(b, 'zh')),
    [demandRows]
  );
  const productOptions = useMemo(() => distinctOf('product_version'), [demandRows]);
  const releaseOptions = useMemo(() => distinctOf('release_version'), [demandRows]);

  // U15: 属性匹配单源——trees 与 chips 计数共用(计数随筛选上下文走,
  // 与表格数一致);任务视图谓词在 client/src/lib/taskViews.ts 单一真相。
  const attrMatch = useMemo(() => {
    const versionMatch = (value: unknown, filter: string) => {
      const v = String(value ?? '').trim();
      return filter === VERSION_NONE ? v === '' : v === filter;
    };
    return (p: any) => {
      if (filters.search) {
        // 名称包含,或引用码精确命中(#序号)——截图指代到检索的闭环
        const q = filters.search.trim().toLowerCase();
        const byCode = /^(?:#|CAP-)(\d+)$/i.exec(q);
        const hit = String(p.name).toLowerCase().includes(q)
          || String(p.external_number ?? '').toLowerCase().includes(q)
          || (byCode && Number(byCode[1]) === p.seq_number);
        if (!hit) return false;
      }
      if (warningFilter && !(p.lifecycle_warnings ?? []).includes(warningFilter)) return false;
      if (filters.tag_id && !(p.tags ?? []).some((tag: any) => String(tag.id) === String(filters.tag_id))) return false;
      if (filters.component && String(p.component ?? '') !== filters.component) return false;
      if (filters.subtype && String(p.project_sub_type_name ?? '') !== filters.subtype) return false;
      if (filters.product_version && !versionMatch(p.product_version, filters.product_version)) return false;
      if (filters.release_version && !versionMatch(p.release_version, filters.release_version)) return false;
      return true;
    };
  }, [filters.search, filters.tag_id, filters.component, filters.subtype, filters.product_version, filters.release_version, warningFilter]);

  /** U15 chips 计数: 属性筛选后的行集 × 七视图行级谓词(非树口径——
   *  chip 直接回答"多少件事待处理",树上下文由表格自己表达) */
  const taskCounts = useMemo(
    () => countByTaskView(demandRows.filter(attrMatch)),
    [demandRows, attrMatch]
  );

  /** I21a/F-10: 风险两视图依赖服务端布尔字段——字段缺失时计数不可信，
   *  必须显"数据不可用"而不是 0（0 会被读成"确认无冲突/无逾期"）。 */
  const taskViewUnknown = useMemo(() => {
    const rows = demandRows.filter(attrMatch);
    return {
      hasConflict: rows.some((r: any) => r.has_conflict == null),
      overdue: rows.some((r: any) => r.is_overdue == null)
    };
  }, [demandRows, attrMatch]);

  /** U19 树筛选谓词(单源): trees 保留逻辑与命中高亮共用同一 match */
  const treeFilterActive = Boolean(
    filters.search || filters.tag_id || filters.component || filters.subtype
    || filters.product_version || filters.release_version || taskView || warningFilter
  );
  const matchRow = useMemo(
    () => (p: any) => attrMatch(p) && (!taskView || taskViewPredicate(taskView, p)),
    [attrMatch, taskView]
  );
  /** U19 命中行集合(筛选期才有——区分真命中与树语义保留的上下文行) */
  const hitIds = useMemo(
    () => (treeFilterActive ? new Set(demandRows.filter(matchRow).map((p: any) => p.id as string)) : null),
    [treeFilterActive, demandRows, matchRow]
  );
  /** U19 命中路径自动展开: 有命中子行的 SR 在筛选期不折叠 */
  const srAutoExpand = useMemo(() => {
    if (!hitIds) return new Set<string>();
    const s = new Set<string>();
    for (const r of demandRows) {
      if (r.parent_id && hitIds.has(r.id)) s.add(r.parent_id);
    }
    return s;
  }, [hitIds, demandRows]);

  // SR→AR: 筛选作用于行(父或任一子命中 → 整树保留); 平铺排序 优先级→版本→名称
  const trees = useMemo(() => {
    const match = matchRow;
    const anyFilter = treeFilterActive;
    if (!anyFilter) return sortTrees(buildTree(demandRows));
    // 命中父或任一子 → 父及其全部子行保留
    const childrenOf = new Map<string, any[]>();
    for (const r of demandRows) {
      if (!r.parent_id) continue;
      const list = childrenOf.get(r.parent_id) ?? [];
      list.push(r);
      childrenOf.set(r.parent_id, list);
    }
    // 保留命中的父(或任一子命中的父) + 这些父的全部子行
    const keptParents = demandRows.filter(
      (p: any) => !p.parent_id && (match(p) || (childrenOf.get(p.id) ?? []).some(match))
    );
    const keptIds = new Set(keptParents.map((p: any) => p.id));
    const keptChildren = demandRows.filter((p: any) => p.parent_id && keptIds.has(p.parent_id));
    return sortTrees(buildTree([...keptParents, ...keptChildren]));
  }, [demandRows, matchRow, treeFilterActive]);

  /** 表格容器宽(余量→列间距 分配的基础;jsdom 无 ResizeObserver 时跳过) */
  const [containerW, setContainerW] = useState(0);
  const tableRef = useRef<HTMLDivElement>(null);
  const searchInputRef = useRef<HTMLInputElement>(null);
  /** 首帧量宽竞态根治: colVars 是渲染期 memo,ResizeObserver 的 state 到达
   *  晚于首帧定格(紧凑档实测卡死在原始列宽→横滚 71px)。layout effect 在
   *  paint 前同步校正宽度,diff 才 set 避免循环;ResizeObserver 仍管窗口 resize。 */
  useLayoutEffect(() => {
    const el = tableRef.current;
    if (el && Math.abs(el.clientWidth - containerW) > 1) setContainerW(el.clientWidth);
  });

  /** 虚拟化平铺(P5+P6 根治): 树 → 均匀行序列,折叠态决定子行是否入列。
   *  U19: 筛选期命中路径自动展开(collapsedSR 本体不动——快照/恢复见下) */
  const flatRows = useMemo(
    () => flattenTrees(
      trees,
      treeFilterActive ? new Set([...collapsedSR].filter((id) => !srAutoExpand.has(id))) : collapsedSR
    ),
    [trees, collapsedSR, treeFilterActive, srAutoExpand]
  );

  /** U20 同级位次: 同优先级顶层行按显示顺序 1..k——"同级先后"显式化
   *  (P 级表达等级,位次表达队列序;实际调序依赖 D10 裁决,本批只展示) */
  const priorityRanks = useMemo(() => {
    const m = new Map<string, number>();
    const counters = new Map<number, number>();
    for (const r of flatRows) {
      if (r.kind === 'child') continue;
      const p = Math.min(5, Math.max(1, Number(r.project.priority) || 5));
      const k = (counters.get(p) ?? 0) + 1;
      counters.set(p, k);
      m.set(String(r.project.id), k);
    }
    return m;
  }, [flatRows]);

  /** U19 折叠快照/恢复: 进入筛选态前存原折叠,清除筛选恢复(用户在筛选期
   *  的手动折叠不被覆盖,恢复以进入前状态为准——回到"我原来的视角") */
  const wasFilteredRef = useRef(false);
  const preFilterCollapsedRef = useRef<Set<string> | null>(null);
  useEffect(() => {
    if (treeFilterActive && !wasFilteredRef.current) {
      preFilterCollapsedRef.current = new Set(collapsedSR);
    } else if (!treeFilterActive && wasFilteredRef.current && preFilterCollapsedRef.current) {
      setCollapsedSR(new Set(preFilterCollapsedRef.current));
      preFilterCollapsedRef.current = null;
    }
    wasFilteredRef.current = treeFilterActive;
  }, [treeFilterActive]);
  /** U20 滚动恢复(初始偏移): 从会话上下文读回,交 virtualizer 挂载期应用——
   *  effect 内写 scrollTop 在 SPA 返回路径被挂载测量回零(实机探针实证),
   *  initialOffset 是虚拟列表管线下唯一无竞态的恢复口 */
  const [initialScrollTop] = useState(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(REQ_BOARD_CTX) ?? 'null');
      return Number(saved?.scrollTop ?? 0) || 0;
    } catch {
      return 0;
    }
  });
  const rowVirtualizer = useVirtualizer({
    count: flatRows.length,
    initialOffset: initialScrollTop,
    getScrollElement: () => tableRef.current,
    // 实测两档稳定行高(child 40 / sr+plain 43)且单行省略号锁定——固定
    // 尺寸免去 measureElement 的 mount→measure→recalculate 级联回流
    // (快速滚动时实测 11 个 long task、最坏 640ms 的主凶)。
    estimateSize: (i) => (flatRows[i].kind === 'child' ? 40 : 43),
    overscan: 10, // 编辑中滚动不丢行的缓冲(编辑态无全局信号,以距离兜底)
    getItemKey: (i) => flatRows[i].project.id,
  });
  /** U20 直写兜底通道: jsdom 无 ResizeObserver,virtualizer 的 initialOffset
   *  不落元素——一次性直写让无头环境可测;真浏览器 SPA 返回路径此直写会被
   *  挂载测量回零,由 initialOffset 主通道兜住(双通道幂等无害) */
  const directRestoreRef = useRef(false);
  useEffect(() => {
    if (directRestoreRef.current || initialScrollTop <= 0 || flatRows.length === 0 || !tableRef.current) return;
    directRestoreRef.current = true;
    tableRef.current.scrollTop = initialScrollTop;
  }, [initialScrollTop, flatRows.length]);
  // 保存反馈(flash)的行可能在视口外——先滚过去再闪
  const flashTargetIndex = flashId ? flatRows.findIndex((r) => r.project.id === flashId) : -1;
  useEffect(() => {
    if (flashTargetIndex >= 0) rowVirtualizer.scrollToIndex(flashTargetIndex, { align: 'auto' });
  }, [flashTargetIndex, rowVirtualizer]);

  useEffect(() => {
    if (typeof ResizeObserver === 'undefined') return;
    const el = tableRef.current;
    if (!el) return; // loading 期表未渲染,依赖 projects 数据到位后重挂
    const ro = new ResizeObserver(() => setContainerW(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [projects]);


  /** 空态文案分支用: 是否有任何筛选在活跃(与 trees memo 内部口径一致) */
  const anyFilterActive = Boolean(
    filters.search || filters.tag_id || filters.component || filters.subtype
    || filters.product_version || filters.release_version || filters.lifecycle_state
    || taskView || warningFilter
  );

  // ── U15 个人视图动作: 快照=任务视图+列布局+属性筛选(含未防抖搜索词),恢复全量回放 ──
  // 批 3H: 快照纳入 colPreset——"保存视图"名实相符(旧实现只存筛选,切了列布局的
  // 用户恢复视图时列布局被静默丢掉);旧 localStorage 条目缺字段回落 'default'
  const persistPersonalViews = (next: typeof personalViews) => {
    setPersonalViews(next);
    localStorage.setItem(personalViewsKey, JSON.stringify(next));
  };
  const savePersonalView = () => {
    const name = viewName.trim();
    if (!name) return;
    const snapshot = {
      name,
      taskView,
      colPreset,
      // 2026-11-25: 自己藏掉的列也是这张表的一部分,随视图一起存
      colHidden,
      filters: { ...filters, search: searchInput }
    };
    persistPersonalViews([...personalViews.filter((v) => v.name !== name), snapshot]);
    setAppliedPersonalView(name);
    setNamingView(false);
    setViewName('');
  };
  const restorePersonalView = (name: string) => {
    setAppliedPersonalView(name);
    const v = personalViews.find((x) => x.name === name);
    if (!v) return;
    setSearchInput(v.filters.search ?? '');
    setFilters({
      search: v.filters.search ?? '',
      lifecycle_state: v.filters.lifecycle_state ?? '',
      tag_id: v.filters.tag_id ?? '',
      component: v.filters.component ?? '',
      subtype: v.filters.subtype ?? '',
      product_version: v.filters.product_version ?? '',
      release_version: v.filters.release_version ?? ''
    });
    setTaskView(v.taskView ?? '');
    applyColPreset((v as { colPreset?: ColPresetId }).colPreset ?? 'default');
    // 旧视图没有记列开关: 沿用现在的开关,不清空
    if (v.colHidden !== undefined) applyColHidden(sanitizeColHidden(v.colHidden));
  };
  const deletePersonalView = () => {
    if (!appliedPersonalView) return;
    persistPersonalViews(personalViews.filter((v) => v.name !== appliedPersonalView));
    setAppliedPersonalView('');
  };

  /** Q3: chip 点击=按标签过滤,再点同枚取消(GitHub 式) */
  const toggleTagFilter = (tagId: string | number) => {
    setFilters((prev) => ({ ...prev, tag_id: prev.tag_id === String(tagId) ? '' : String(tagId) }));
  };

  const toggleSR = (id: string) => {
    setCollapsedSR((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };

  const handleEditProject = (project: Project) => {
    setEditingProject(project);
    editProjectModal.open();
  };

  const twoClickDelete = (project: any) => {
    if (confirmingDelete !== project.id) {
      setConfirmingDelete(project.id);
      setTimeout(() => setConfirmingDelete((cur) => (cur === project.id ? null : cur)), 3000);
      return;
    }
    deleteProjectMutation.mutate(project.id);
  };

  const invalidate = () => {
    queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
    // I02k：项目日期/字段编辑后统一失效利用率/报表/看板读侧
    void invalidateSchedulingReads(queryClient);
  };

  // ── 批量选择模型(2026-10-11): 统一闭包——勾 SR=整棵子树入选; ──
  // 全部操作(含删除)作用于同一集合,条上计数=实际作用行数(含折叠子行);
  // 筛选/折叠变化不丢选择;删除成功后仅移除已删 id,更新后保持(允许链式)。
  /** U20 返回上下文: 详情返回/会话内重进——滚动位与选择集可恢复 */
  const ctxDirtyRef = useRef(false);
  const [selectedIds, setSelectedIds] = useState<Set<string>>(() => {
    try {
      const saved = JSON.parse(sessionStorage.getItem(REQ_BOARD_CTX) ?? 'null');
      return new Set<string>(Array.isArray(saved?.selected) ? saved.selected : []);
    } catch {
      return new Set<string>();
    }
  });
  const toggleIds = (ids: string[], select: boolean) => {
    ctxDirtyRef.current = true; // U20: 有过选择交互,卸载时才值得写上下文
    setSelectedIds((prev) => {
      const next = new Set(prev);
      for (const id of ids) {
        if (select) next.add(id);
        else next.delete(id);
      }
      return next;
    });
  };
  const triState = (ids: string[]): boolean | 'indeterminate' => {
    let hit = 0;
    for (const id of ids) if (selectedIds.has(id)) hit += 1;
    return hit === 0 ? false : hit === ids.length ? true : 'indeterminate';
  };
  /** 全选作用域=当前筛选结果全部行(含折叠子行),从 trees 直接取 */
  const viewRowIds = useMemo(
    () => trees.flatMap((tr) => [tr.project.id, ...tr.children.map((c: any) => c.id)]),
    [trees]
  );
  const selectedList = useMemo(() => [...selectedIds], [selectedIds]);
  /** 行索引(全量需求行,不受当前筛选影响——选择可跨筛选存续) */
  const rowById = useMemo(() => new Map(demandRows.map((r: any) => [r.id as string, r])), [demandRows]);

  /** I51: 定位行进入当前数据后再闪；清筛选可能换服务端查询，不能按点击当下就开定时。
   *  高亮本身的 900ms 消退统一由下面的 effect 负责，避免两处各写一份定时。 */
  useEffect(() => {
    if (!pendingLocateId) return;
    // 旧表（占位数据）里目标行在不在、排在哪儿都不作数：等当前键真正 settle。
    // 新键第一次取数时 data 为 undefined + isLoading，不能据此判"行不存在"
    // （清参考日会让键换掉且没有占位；评审 F1）。
    if (isPlaceholderData || isLoading || projects === undefined) return;
    if (error) {
      setPendingLocateId(null);
      return;
    }
    if (!rowById.has(pendingLocateId)) {
      // 真实结果已到且没有这一行（例如已被删除）：丢弃，别等以后刷新时突然闪
      setPendingLocateId(null);
      return;
    }
    // 目标可能是折叠 SR 下的子行：先展开祖先，否则有数据也不在 flatRows 里（评审 F2）
    const parentId = rowById.get(pendingLocateId)?.parent_id;
    if (parentId) {
      setCollapsedSR((prev) => {
        if (!prev.has(String(parentId))) return prev;
        const next = new Set(prev);
        next.delete(String(parentId));
        return next;
      });
    }
    setFlashId(pendingLocateId);
    setFlashNonce((n) => n + 1);
    setPendingLocateId(null);
  }, [pendingLocateId, rowById, isPlaceholderData, isLoading, projects, error, collapsedSR]);

  useEffect(() => {
    if (!flashId) return;
    const timer = window.setTimeout(() => setFlashId((cur) => (cur === flashId ? null : cur)), 900);
    return () => window.clearTimeout(timer);
  }, [flashId, flashNonce]);
  /** 选中项身上出现过的标签并集(标签气泡"移除"段候选) */
  const tagsOnSelection = useMemo(() => {
    const s = new Set<string>();
    for (const id of selectedIds) {
      for (const tg of rowById.get(id)?.tags ?? []) s.add(String(tg.id));
    }
    return s;
  }, [selectedIds, rowById]);
  /** U18 选择可见性: 可见行集合/可见选中数/选中行原文(清单与预检用) */
  const visibleRowIdSet = useMemo(() => new Set(viewRowIds), [viewRowIds]);
  const visibleSelectedCount = useMemo(
    () => [...selectedIds].filter((id) => visibleRowIdSet.has(id)).length,
    [selectedIds, visibleRowIdSet]
  );
  const selectionRowsRaw = useMemo(
    () => [...selectedIds].map((id) => rowById.get(id)).filter(Boolean) as Array<Record<string, any>>,
    [selectedIds, rowById]
  );
  /** U18 定位对象: 清全部筛选让目标回视野,复用 flash 滚动+闪烁 */
  const locateSelected = (id: string) => {
    setSearchInput('');
    setFilters({
      search: '', lifecycle_state: '', tag_id: '', component: '', subtype: '',
      product_version: '', release_version: ''
    });
    setTaskView('');
    setReferenceDate('');
    setWarningFilter('');
    setFlashId(null);
    setPendingLocateId(id);
  };

  /** 选择集↔活数据对账(2026-10-11 审视#1): 任何删除路径(行内删/详情页删/
   *  批量删/外部改库)在数据刷新后自动移出已消失行——否则死 id 毒化后续批量
   *  (全有或全无 400,报错含用户看不见的 UUID)。基准=demandRows(全量行,
   *  不受筛选影响,跨筛选存续语义不变)。 */
  useEffect(() => {
    if (projects === undefined) return; // U20: 加载中行集为空——不清刚恢复的选择
    setSelectedIds((prev) => {
      if (prev.size === 0) return prev;
      const alive = new Set(demandRows.map((r: any) => r.id as string));
      let changed = false;
      const next = new Set<string>();
      for (const id of prev) {
        if (alive.has(id)) next.add(id);
        else changed = true;
      }
      return changed ? next : prev;
    });
  }, [demandRows, projects]);
  /** U20 上下文保存: 选择集变化即存,卸载清理时再存一次(带最新滚动位)——
   *  详情页返回/重进即恢复;对账 effect 剔除已消失行防死 id */
  /** 滚动位持续记入 ref——卸载清理时 tableRef.current 已被 React 摘成 null,
   *  直接读元素必得 0(实机 goBack 探针实证);onScroll 实时镜像最稳。
   *  dirty 门控: 只有本挂载发生过真实交互(选择/滚动)才写——挂载零写,
   *  StrictMode 开发期双跑与"进页即出"都不会把预存上下文清成空载 */
  const scrollPosRef = useRef(0);
  useEffect(() => {
    const save = () => {
      if (!ctxDirtyRef.current) return;
      try {
        sessionStorage.setItem(REQ_BOARD_CTX, JSON.stringify({
          scrollTop: scrollPosRef.current,
          selected: [...selectedIds]
        }));
      } catch { /* 隐私模式等存储异常静默 */ }
    };
    save();
    return save;
  }, [selectedIds]);


  const batchDeleteMutation = useMutation({
    mutationFn: (ids: string[]) => {
      if (ids.length > BATCH_LIMIT) {
        throw new Error(t('projects:board.bulkTooMany', { n: ids.length, limit: BATCH_LIMIT }));
      }
      return api.projects.batchDelete(ids);
    },
    onSuccess: (resp: any) => {
      // axios 信封 {success, data:{deleted, items}} → 双层解包(防御取形)
      const payload = resp?.data?.data ?? resp?.data ?? {};
      const deleted = new Set<string>((payload.items ?? []).map((i: any) => i.id));
      setSelectedIds((prev) => new Set([...prev].filter((id) => !deleted.has(id))));
      invalidate();
      showOkToast(t('projects:board.bulkDeleted', { n: payload.deleted ?? 0 }));
    }
  });
  const batchUpdateMutation = useMutation({
    mutationFn: ({ ids, patch }: { ids: string[]; patch: Record<string, unknown> }) => {
      if (ids.length > BATCH_LIMIT) {
        throw new Error(t('projects:board.bulkTooMany', { n: ids.length, limit: BATCH_LIMIT }));
      }
      return api.projects.batchUpdate(ids, patch);
    },
    onSuccess: (resp: any) => {
      invalidate();
      // 批量挂接/解除同样改迭代归属: 迭代卡统计服务端实时算自 projects
      // (GET /iterations),只失效 projects 时迭代卡陈旧最长 5 分钟(2026-10-13 审计)
      queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
      const payload = resp?.data?.data ?? resp?.data ?? {};
      const n = payload.updated ?? 0;
      const skipped = payload.skipped ?? 0;
      showOkToast(skipped > 0
        ? t('projects:board.bulkUpdatedSkip', { n, skip: skipped })
        : t('projects:board.bulkUpdated', { n }));
    }
  });
  const batchPending = batchDeleteMutation.isPending || batchUpdateMutation.isPending;

  // ── 列宽拖拽状态: localStorage 初始化,容器挂 CSS 变量驱动全部行/断点 ──
  // 批 2C: v5 键名不变,旧宽度经 sanitizeColWidths 按新 min/max 消毒
  // (用户拖过的宽度保留,低于新地板的抬到地板;未知键剔除)
  const [colWidths, setColWidths] = useState<Partial<Record<ReqColKey, number>>>(() => {
    try {
      return sanitizeColWidths(JSON.parse(localStorage.getItem(REQ_WIDTHS_STORE) ?? '{}'));
    } catch {
      return {};
    }
  });
  const colMenuTriggerRef = useRef<HTMLButtonElement>(null);
  /* "下一次列宽菜单关闭时不滚动地还焦点"——由自适应列宽置位（见菜单上的 onCloseAutoFocus）。 */
  const stayAtLeftEdge = useRef(false);

  /* I21b/F-06: 键盘可达的列宽入口（表头 Radix 菜单）——
     重置=清空持久化；自适应=按当前渲染行的内容宽取每列最大值并夹到 min/max */
  const resetAllWidths = () => {
    setColWidths({});
    localStorage.removeItem(REQ_WIDTHS_STORE);
  };
  const autoFitWidths = () => {
    const table = tableRef.current;
    if (!table) return;
    const next: Partial<Record<ReqColKey, number>> = {};
    /* I33: 让浏览器按"内容本来需要多宽"排一次版来量——把这些列的轨道临时改成 max-content。
       不能量单元格的 scrollWidth：编号、迭代这类格子的内容是在里面的按钮里被省略号截断的，
       格子自己从不"溢出"，scrollWidth 永远等于当前列宽（旧实现因此对每列只是"再加 8px"，
       点完还是截断）。
       量法上的三个要点（实测踩过）：
       - 每一行是独立的网格，max-content 只给出"这一行"的内容宽，所以要逐行取最大值，
         不能只读表头格的宽度（那是表头文字自己的宽）；
       - 名称列与迭代列是 minmax(变量, 上限)：上限也要临时放开，否则有富余空间时轨道会被
         拉到上限，量出偏大的值；
       - 名称格是尺寸容器（container-type: inline-size，渐进披露的锚点），浏览器按"没有内容"
         算它的内在宽度（恒为 0）。这一列改为自己加总：先把它放到上限宽，让格子里的内容
         全部展开（渐进披露：列越宽露出的越多，窄的时候量到的是被压缩后的宽），再把各子项
         的宽度 + 外边距 + 间距 + 内边距加起来。
       只处理当前渲染出来的列（虚拟列表只渲染视口附近的行）。
       量完必须恢复：React 只在它认得的值变化时才重写内联样式，临时值不恢复会留到
       下一次列宽变化。 */
    const rendered = REQ_COLUMNS.filter((col) =>
      Array.from(table.querySelectorAll<HTMLElement>(`.requirements-row .req-col--${col.key}`)).some((cell) => cell.getClientRects().length)
    );
    /** 单行 flex 格子的内容宽（给尺寸容器格子用：浏览器量不出它的内在宽度）。
     *  带 data-fit-min 的子项是弹性内容（标签列表：列越宽露出越多），按下限计。 */
    const flexRowContentWidth = (cell: HTMLElement): number => {
      const style = getComputedStyle(cell);
      let sum = 0;
      let count = 0;
      for (const child of Array.from(cell.children)) {
        if (!(child instanceof HTMLElement) || child.getClientRects().length === 0) continue;
        const childStyle = getComputedStyle(child);
        const min = parseFloat(childStyle.minWidth);
        const width = child.hasAttribute('data-fit-min') && Number.isFinite(min)
          ? Math.min(min, child.getBoundingClientRect().width)
          : child.getBoundingClientRect().width;
        sum += width + (parseFloat(childStyle.marginLeft) || 0) + (parseFloat(childStyle.marginRight) || 0);
        count += 1;
      }
      const gap = count > 1 ? (count - 1) * ((parseFloat(style.columnGap) || parseFloat(style.gap)) || 0) : 0;
      // 每个子项再留 1px 给亚像素取整：实测有名字只差 1px，末字仍被省略号截掉
      return (parseFloat(style.paddingLeft) || 0) + (parseFloat(style.paddingRight) || 0) + sum + gap + count;
    };
    const contentWidth = (cell: HTMLElement): number =>
      getComputedStyle(cell).containerType === 'normal' ? cell.getBoundingClientRect().width : flexRowContentWidth(cell);
    const saved: Array<{ property: string; previous: string }> = [];
    const openUp = (property: string, value: string) => {
      saved.push({ property, previous: table.style.getPropertyValue(property) });
      table.style.setProperty(property, value);
    };
    try {
      for (const col of rendered) {
        openUp(`--req-w-${col.key}`, col.key === 'name' ? `${col.max}px` : 'max-content');
      }
      // 迭代列是 minmax(变量, 上限)：上限也要临时放开，否则有富余空间时轨道会被拉到上限，量出偏大的值
      if (rendered.some((col) => col.key === 'iter')) openUp('--req-cap-iter', 'max-content');
      for (const col of rendered) {
        const head = table.querySelector<HTMLElement>(`.requirements-thead .req-col--${col.key}`);
        // 名称列是按固定上限宽打开的，表头格的宽度就是那个上限，不能拿来当初值
        let natural = col.key === 'name' ? 0 : (head?.getBoundingClientRect().width ?? 0);
        for (const cell of table.querySelectorAll<HTMLElement>(`.requirements-row .req-col--${col.key}`)) {
          if (cell.getClientRects().length) natural = Math.max(natural, contentWidth(cell));
        }
        if (natural > 0) next[col.key] = clampWidth(col, Math.ceil(natural) + 8);
      }
    } finally {
      for (const { property, previous } of saved) {
        if (previous) table.style.setProperty(property, previous);
        else table.style.removeProperty(property);
      }
    }
    setColWidths(next);
    localStorage.setItem(REQ_WIDTHS_STORE, JSON.stringify(next));
    stayAtLeftEdge.current = true;
  };
  /* 三档阈值/档位隐藏集唯一真相在 lib/reqBoardColumns(tierOf/TIER_HIDDEN),
     与 App.css @media 断点同源;对齐守卫从同一模块取期望集,勿在此复制 */
  const vw = typeof window !== 'undefined' ? window.innerWidth : 1600;
  const tier = tierOf(vw);
  const showAll = tier === 'showAll';
  const compact = tier === 'compact';
  /** U16 预设隐藏集 = 预设集 ∪ 紧凑档集(批 2C: 中档不并——预设是列精选,
   *  评估@中档必须能显示代码规模,预算 1104+24+11×8=1216≤1298 ✓);
   *  null=默认档且用户没藏列,渲染全列,由 CSS 类隐藏(:not(--preset) 作用域)按视口档管。
   *  默认档 + 用户藏了列(2026-11-25 列开关): 档位隐藏 ∪ 用户隐藏,模板改由 JS 生成。
   *  规则在 lib/reqBoardColumns.resolveHiddenCols,守卫与页面同源。 */
  const hiddenCols: Set<ReqColKey> | null = useMemo(
    () => resolveHiddenCols({ preset: colPreset, tier, userHidden: colHidden }),
    [colPreset, tier, colHidden]
  );
  const colVisible = (key: ReqColKey) => !hiddenCols?.has(key);
  const colVars = useMemo(() => {
    const vars: Record<string, string> = {};
    /* 渲染可见集(宽度变量/模板只给它): 预设=预设∪紧凑档; 默认=全列
       (CSS 隐藏的列 display:none 不占轨;模板轨道数与守卫期望集一致) */
    const renderHidden: readonly ReqColKey[] = hiddenCols ? [...hiddenCols] : TIER_HIDDEN[tier];
    const visible = REQ_COLUMNS.filter((c) => !renderHidden.includes(c.key));
    const tierIdx = showAll ? 0 : compact ? 2 : 1;
    /* 尾部 spacer 轨常驻 1fr: 名称列封顶 640(旧 1.2fr 无上限,2552 默认涨到
       788px 而编号/交付仍 56 截断——E4)。gaps=可见列间+spacer 前=visible.length。
       行左右基轨 24(原 28,批 2C 让位地板:中档 1176+24+12×8=1296≤1298)。 */
    const nGaps = Math.max(1, visible.length);
    const rawWidths = visible.map((c) => colWidths[c.key] ?? c.def[tierIdx]);
    const fixedTracks = 24 + rawWidths.reduce((a, b) => a + b, 0);

    /* 余量分配(2026-09-23 用户裁决"左松右紧"原样保留): 优先均匀摊进列间距
       (8 起 24 封顶);def 即地板,默认态不存在低于地板的列,无回补阶段 */
    let gap = 8;
    if (containerW > 0) {
      const fitGap = Math.floor((containerW - fixedTracks) / nGaps);
      gap = Math.max(8, Math.min(24, fitGap));
    }
    vars['--req-gap'] = `${gap}px`;
    let total = 24;
    visible.forEach((c, i) => {
      vars[`--req-w-${c.key}`] = `${rawWidths[i]}px`;
      total += rawWidths[i];
    });
    total += gap * nGaps;

    /* 拖过的列=钉死: 名称轨上限锁为拖宽值(未拖=640 封顶);cap 列同理;
       拖宽超出容器走 --req-total 横滚(用户裁决权,D5b②)。等比微缩路径
       废除(批 2C): 默认态档位预算已保证零横滚,触发即 bug */
    for (const c of visible) {
      const w = colWidths[c.key];
      if (w === undefined) continue;
      if (c.key === 'name') vars['--req-name-max'] = `${w}px`;
      else if ((c as any).kind === 'cap') vars[`--req-cap-${c.key}`] = `${w}px`;
    }

    /* 预设模板: JS 按渲染可见集生成 grid-template 覆盖 CSS 字面量
       (默认档不设此变量=CSS 原路径);name=minmax(地板,未拖 640/拖过钉死) */
    if (hiddenCols) {
      const tracks = visible.map((c) => {
        const w = colWidths[c.key] ?? c.def[tierIdx];
        if (c.key === 'name') return `minmax(${w}px, ${colWidths.name !== undefined ? `${colWidths.name}px` : 'var(--req-name-max, 640px)'})`;
        if ((c as any).kind === 'cap') {
          const cap = colWidths[c.key] ?? (c as any).cap[tierIdx];
          return `minmax(${w}px, ${cap}px)`;
        }
        return `${w}px`;
      });
      vars['--req-template'] = `${tracks.join(' ')} 1fr`;
    }

    vars['--req-total'] = `${total}px`;
    return vars as React.CSSProperties;
  }, [colWidths, tier, showAll, compact, containerW, hiddenCols]);

  /** 批量操作成功反馈(2026-10-11): 与失败 toast 同形态。
   *  失败面由 useMutationFailureToaster 承担(2026-10-16 lint 清):
   *  旧 errorToast 链唯一写入口 showErrorToast 已无人调用,整链摘除 */
  const [okToast, setOkToast] = useState<string | null>(null);
  const showOkToast = (msg: string) => {
    setOkToast(msg);
    window.setTimeout(() => setOkToast(null), 3000);
  };
  // IP-06a/U02: 全量 mutation 失败提示 + 重试。旧订阅比较 'rejected'(v5 实为
  // 'error')永不触发——生命周期推进/KLOC 保存/选人 503 均无任何反馈
  const { failure: mutationFailure, dismiss: dismissMutationFailure } = useMutationFailureToaster(queryClient);

  const flashRow = (id: string) => {
    // invalidate 后 rerender 可能吞掉同步 setState;下一帧再闪(2026-09-23 P1)
    // 消退定时统一在 flashId 的 effect 里（I51），nonce 让同一行连续保存也重开窗口。
    requestAnimationFrame(() => { setFlashId(id); setFlashNonce((n) => n + 1); });
  };

  /** 行内保存统一出口: 刷新 + 行 flash (可选 field/value 兼容 ReleaseCell 回调形) */
  const handleCellSaved = (projectId: string, _field?: string, _value?: string | null) => {
    invalidate();
    flashRow(projectId);
  };

  /* 加载态: 按表格列形给占位(不是三条通栏色块)——用户能预期即将出现的结构 */
  if (isLoading) return (
    <div className='projects-board req-skeleton' aria-busy='true'>
      <div className='req-skeleton-head' />
      {[1,2,3,4,5,6].map(i => (
        <div key={i} className='req-skeleton-row'>
          <span className='req-skeleton-cell' style={{ width: '34%' }} />
          <span className='req-skeleton-cell' style={{ width: '10%' }} />
          <span className='req-skeleton-cell' style={{ width: '12%' }} />
          <span className='req-skeleton-cell' style={{ width: '9%' }} />
          <span className='req-skeleton-cell' style={{ width: '9%' }} />
        </div>
      ))}
    </div>
  );
  /* 出错态: 说明发生了什么,并给一次就地重试;不把整页留白当结果 */
  if (error) return (
    <div className='projects-board'>
      <ErrorMessage message={(error as any)?.message || t('projects:loadError')} />
      <div className='req-error-actions'>
        <button type='button' className='board-ghost-btn' onClick={() => { void refetch(); }}>
          {t('projects:board.retryLoad')}
        </button>
      </div>
    </div>
  );

  return (
      <div className={`projects-board ${selectedIds.size > 0 ? 'has-bulk' : ''}`}
         aria-busy={isFetching || undefined}
         data-placeholder={isPlaceholderData ? 'true' : undefined}>
      {/* 单行工具栏(静区): 计数 + 搜索 | 筛选 | 动作 —— 40px 栅格,主色仅"新建"一处 */}
      <div className="projects-toolbar" data-testid="filter-bar">
        <span className="board-count" aria-live={isPlaceholderData ? 'polite' : undefined}>
          {(() => {
            // U19: 筛选期区分 真命中/连同上下文(树语义保留的父与兄弟)
            if (treeFilterActive && hitIds && hitIds.size < flatRows.length) {
              return t('projects:board.countHitContext', { hit: hitIds.size, total: flatRows.length });
            }
            const arCount = trees.reduce((n, tr) => n + tr.children.length, 0);
            return arCount > 0
              ? t('projects:board.countSummaryWithAr', { count: trees.length, ar: arCount })
              : t('projects:board.countSummary', { count: trees.length });
          })()}
          {/* I51: 占位期计数还是上一档的，明确写出"更新中"，不让人把旧数当新结论 */}
          {isPlaceholderData && <span className="board-updating"> · {t('projects:board.updating')}</span>}
        </span>
        <div className="board-search" onClick={() => searchInputRef.current?.focus()}>
          <Search size={14} className="board-search-icon" />
          <input
            ref={searchInputRef}
            data-testid="search-input"
            className="board-search-input"
            placeholder={t('projects:searchPlaceholder')}
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
          />
        </div>
        <FilterSelect
          testId="lifecycle-filter"
          label={t('projects:lifecycle.filterLabel')}
          value={filters.lifecycle_state}
          onChange={(v) => setFilters((prev) => ({ ...prev, lifecycle_state: v }))}
          options={['pending_rat', 'nok', 'designing', 'backlog', 'scheduled', 'in_iteration', 'delivered', 'cancelled'].map(
            (s) => ({ value: s, label: t(`projects:lifecycle.state.${s}`) })
          )}
        />
        <FilterSelect
          testId="tag-filter"
          label={t('projects:tags.filterLabel')}
          value={filters.tag_id}
          onChange={(v) => setFilters((prev) => ({ ...prev, tag_id: v }))}
          options={tagFilterOptions}
        />
        <FilterSelect
          testId="component-filter"
          label={t('projects:board.filterComponent')}
          value={filters.component}
          onChange={(v) => setFilters((prev) => ({ ...prev, component: v }))}
          options={componentOptions.map((c) => ({ value: c, label: c }))}
        />
        <FilterSelect
          testId="subtype-filter"
          label={t('projects:board.filterSubtype')}
          value={filters.subtype}
          onChange={(v) => setFilters((prev) => ({ ...prev, subtype: v }))}
          options={subtypeOptions.map((v) => ({ value: v, label: v }))}
        />
        {/* 版本维度以筛选表达(2026-09-22 裁决: 不做分组头,两列已携带信息) */}
        <FilterSelect
          testId="product-filter"
          label={t('projects:board.colVersion')}
          value={filters.product_version}
          onChange={(v) => setFilters((prev) => ({ ...prev, product_version: v }))}
          options={[
            ...productOptions.map((v) => ({ value: v, label: v })),
            // 筛选里的"没有产品版本"一项有自己的词条: 占位词条是输入框里的示例(如 B),不是这个意思
            { value: VERSION_NONE, label: t('projects:version.filterNoneProduct') }
          ]}
        />
        <FilterSelect
          testId="release-filter"
          label={t('projects:board.colRelease')}
          value={filters.release_version}
          onChange={(v) => setFilters((prev) => ({ ...prev, release_version: v }))}
          options={[
            ...releaseOptions.map((v) => ({ value: v, label: v })),
            { value: VERSION_NONE, label: t('projects:version.filterNoneRelease') }
          ]}
        />
        {(filters.search || filters.lifecycle_state || filters.tag_id || filters.component || filters.subtype
          || filters.product_version || filters.release_version || taskView || warningFilter) && (
          <button
            data-testid="reset-filters"
            className="board-reset"
            title={t('projects:board.resetFilters')}
            aria-label={t('projects:board.resetFilters')}
            onClick={() => { setSearchInput('');
              setFilters({
              search: '', lifecycle_state: '', tag_id: '', component: '', subtype: '',
              product_version: '', release_version: ''
            }); setTaskView(''); setReferenceDate(''); setWarningFilter(''); }}
          >
            <X size={13} />
          </button>
        )}
        <div className="board-toolbar-right">
          <button className="board-ghost-btn board-toolbar-secondary" onClick={() => setTagManagerOpen(true)}>
            <Tag size={14} />
            {t('projects:tags.manageButton')}
          </button>
          {/* I01 快速录入：与顶栏/Alt+N 同一捕捉 Dialog（板内按钮被板级 reset，须带 hit-24） */}
          <button className="board-ghost-btn board-toolbar-secondary" onClick={openCapture} data-testid="board-capture-btn">
            <Plus size={14} />
            {t('intake:capture.boardButton')}
          </button>
          {/* 2026-11-22 窄窗口(<1440): 两个低频入口收进"更多",让搜索/任务队列/新增
              优先;Radix 菜单自带键盘、点外关闭、Esc 与焦点管理 */}
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <button className="board-ghost-btn board-more-btn" data-testid="board-more-btn"
                      aria-label={t('projects:board.moreActions')}>
                <MoreHorizontal size={15} />
                {t('projects:board.moreActions')}
              </button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end" className="board-more-menu">
              <DropdownMenuItem onSelect={() => setTagManagerOpen(true)}>
                <Tag size={14} />
                {t('projects:tags.manageButton')}
              </DropdownMenuItem>
              <DropdownMenuItem onSelect={openCapture}>
                <Plus size={14} />
                {t('intake:capture.boardButton')}
              </DropdownMenuItem>
            </DropdownMenuContent>
          </DropdownMenu>
          <button className="board-primary-btn" onClick={addProjectModal.open}>
            <Plus size={15} />
            {t('projects:board.addRequirement')}
          </button>
        </div>
      </div>

      {/* U15 任务视图行(2026-10-17,IP-06d): 六个事实锚定的队列入口——点选过滤
          (树语义:AR 命中保 SR 上下文),再点取消;计数随属性筛选上下文(与表格
          同源,lib/taskViews 单一真相)。右侧个人视图:保存/恢复/删除本页上下文 */}
      <div className="task-views" data-testid="task-views" role="group" aria-label={t('projects:taskViews.groupLabel')}>
        <span className="task-views-label">{t('projects:taskViews.groupLabelOverlap')}</span>
        <button
          type="button"
          data-testid="task-view-all"
          className="task-view-chip hit-24"
          aria-pressed={taskView === ''}
          onClick={() => { setTaskView(''); setReferenceDate(''); }}
        >
          {t('projects:taskViews.all')}
        </button>
        {TASK_VIEW_IDS.map((v) => {
          const unknown = (v === 'hasConflict' || v === 'overdue') && taskViewUnknown[v];
          return (
          <Fragment key={v}>
          {v === 'hasConflict' && <span className="task-views-sep" aria-hidden="true" />}
          <button
            type="button"
            data-testid={`task-view-${v}`}
            /* 批 3F: 风险队列(hasConflict/overdue)非零时上色——"正常信息轻,待处理
               问题重";零值保持中性(健康不与待办抢注意力,旧实现 13/3 与 18 同灰) */
            className={`task-view-chip hit-24${(v === 'hasConflict' || v === 'overdue') && taskCounts[v] > 0 ? ` task-view-chip--alert task-view-chip--${v === 'hasConflict' ? 'conflict' : 'overdue'}` : ''}`}
            aria-pressed={taskView === v}
            title={t(`projects:taskViews.${v}Hint`)}
            onClick={() => setTaskView((cur) => (cur === v ? '' : v))}
          >
            {t(`projects:taskViews.${v}`)}
            <span
              className="task-view-count"
              data-unknown={unknown || undefined}
              title={unknown ? t('projects:taskViews.unknownCount') : undefined}
            >
              {unknown ? '—' : taskCounts[v]}
            </span>
          </button>
          </Fragment>
          );
        })}
        {warningFilter && (() => {
          const count = demandRows.filter((p: any) => attrMatch(p) && (p.lifecycle_warnings ?? []).includes(warningFilter)).length;
          return (
            <span className="task-view-chip warn-filter-pill" data-testid="warn-filter-pill">
              {t(`projects:lifecycle.warnings.${warningFilter}`, { defaultValue: warningFilter })}
              <span className="task-view-count">{count}</span>
              <button
                type="button"
                data-testid="warn-filter-clear"
                className="warn-filter-clear hit-24"
                title={t('projects:board.resetFilters')}
                onClick={() => setWarningFilter('')}
              >
                <X size={11} />
              </button>
            </span>
          );
        })()}
        <div className="personal-views">
          <FormSelect
            testId="col-preset-select"
            ariaLabel={t('projects:colPresets.label')}
            value={colPreset}
            onChange={(value) => applyColPreset(value as ColPresetId)}
            options={COL_PRESET_IDS.map((p) => ({ value: p, label: t(`projects:colPresets.${p}`) }))}
          />
          <FormSelect
            testId="personal-view-select"
            ariaLabel={t('projects:taskViews.myViews')}
            value={appliedPersonalView}
            onChange={restorePersonalView}
            emptyLabel={t('projects:taskViews.myViews')}
            options={personalViews.map((v) => ({ value: v.name, label: v.name }))}
          />
          {namingView ? (
            <>
              <input
                data-testid="personal-view-name"
                className="personal-view-name"
                value={viewName}
                placeholder={t('projects:taskViews.namePlaceholder')}
                onChange={(e) => setViewName(e.target.value)}
                onKeyDown={(e) => e.key === 'Enter' && !isImeComposing(e) && savePersonalView()}
              />
              <button type="button" data-testid="personal-view-confirm" className="board-ghost-btn" onClick={savePersonalView}>
                {t('projects:taskViews.confirmSave')}
              </button>
            </>
          ) : (
            <button type="button" data-testid="personal-view-save" className="board-ghost-btn" onClick={() => setNamingView(true)}>
              {t('projects:taskViews.save')}
            </button>
          )}
          <button
            type="button"
            data-testid="personal-view-delete"
            className="board-ghost-btn"
            disabled={!appliedPersonalView}
            onClick={deletePersonalView}
          >
            {t('projects:taskViews.delete')}
          </button>
        </div>
      </div>

      <div
        ref={tableRef}
        className={`requirements-table ${selectedIds.size > 0 ? 'requirements-table--bulk' : ''} ${hiddenCols ? 'requirements-table--preset' : ''}`}
        data-testid="requirements-table"
        style={colVars}
        onScroll={(e) => {
          scrollPosRef.current = e.currentTarget.scrollTop;
          if (e.currentTarget.scrollTop > 0) ctxDirtyRef.current = true;
        }}
      >
        <div className="requirements-thead">
          <span className="req-select req-select--head req-col--select" data-col="select">
            <ReqCheckbox
              checked={viewRowIds.length > 0 ? triState(viewRowIds) : false}
              onToggle={(next) => toggleIds(viewRowIds, next)}
              label={t('projects:board.selectAll')}
              disabled={viewRowIds.length === 0}
            />
          </span>
          {REQ_COL_HEAD.filter(([, colKey]) => colVisible(colKey)).map(([key, colKey]) => (
            <span key={colKey} data-col={colKey} className={`req-col--${colKey}${['lifecycle', 'priority', 'actions'].includes(colKey) ? ' col-c' : ['kloc', 'effort'].includes(colKey) ? ' col-r' : ''}`}
                  title={t(`projects:board.colHints.${colKey}`, { defaultValue: t(key) })}>
              {t(key)}
              {colKey === 'actions' && (
                <DropdownMenu>
                  <DropdownMenuTrigger asChild>
                    <button
                      type="button"
                      ref={colMenuTriggerRef}
                      className="req-col-menu-btn"
                      aria-label={t('projects:board.columnMenu')}
                      title={t('projects:board.columnMenuHint')}
                    >
                      <SlidersHorizontal size={12} />
                    </button>
                  </DropdownMenuTrigger>
                  {/* 自适应之后表格通常比容器宽。菜单关闭时默认把焦点还给入口钮并把它滚进视野——入口钮在表格
                      最右端，表格就被横向滚到右边，勾选框列和名称开头不在画面里。自适应之后改为不滚动地
                      还焦点，并把横向滚动归零。 */}
                  <DropdownMenuContent
                    align="end"
                    onCloseAutoFocus={(event) => {
                      if (!stayAtLeftEdge.current) return;
                      stayAtLeftEdge.current = false;
                      event.preventDefault();
                      colMenuTriggerRef.current?.focus({ preventScroll: true });
                      if (tableRef.current) tableRef.current.scrollLeft = 0;
                    }}
                  >
                    {/* 列开关(2026-11-25 用户裁决): 逐列勾选显示或隐藏,勾完不关菜单。
                        选择/名称/状态/操作不在列表里(没有它们表格不成表)。
                        预设下由预设决定;窗口窄时按档位隐藏的列不在这里强行显示(宽度预算)。 */}
                    <DropdownMenuLabel className="req-col-menu-label">{t('projects:board.columnsToShow')}</DropdownMenuLabel>
                    {REQ_USER_TOGGLEABLE.map((toggleKey) => {
                      const [labelKey] = REQ_COL_HEAD.find(([, k]) => k === toggleKey) ?? [''];
                      const byPreset = colPreset !== 'default';
                      const byTier = TIER_HIDDEN[tier].includes(toggleKey);
                      return (
                        <DropdownMenuCheckboxItem
                          key={toggleKey}
                          // 勾选状态 = 这一列现在实际显不显示。默认档且用户没藏列时渲染不拦任何列
                          // (由 CSS 按档位藏),所以这里要看档位,否则窄窗口下被藏的列会显示成已勾选
                          checked={hiddenCols ? colVisible(toggleKey) : !byTier}
                          disabled={byPreset || byTier}
                          onCheckedChange={() => toggleCol(toggleKey)}
                          onSelect={(event) => event.preventDefault()}
                          data-testid={`col-toggle-${toggleKey}`}
                          title={
                            byPreset ? t('projects:board.colTogglePreset')
                              : byTier ? t('projects:board.colToggleNarrow')
                              : t(`projects:board.colHints.${toggleKey}`, { defaultValue: t(labelKey) })
                          }
                        >
                          {t(labelKey)}
                        </DropdownMenuCheckboxItem>
                      );
                    })}
                    <DropdownMenuSeparator />
                    <DropdownMenuItem onSelect={resetAllWidths}>{t('projects:board.resetWidths')}</DropdownMenuItem>
                    <DropdownMenuItem onSelect={autoFitWidths}>{t('projects:board.autoFitWidths')}</DropdownMenuItem>
                  </DropdownMenuContent>
                </DropdownMenu>
              )}
              {colKey !== 'actions' && ( /* 2026-09-23 修: 硬编码 i<10 漏掉后加的列 */
                <ColumnGrip colKey={colKey} widths={colWidths} setWidths={setColWidths} />
              )}
            </span>
          ))}
        </div>

        {/* 平铺呈现 SR/AR 粒度事项本体(2026-09-22 裁决: 版本维度走筛选,不做分组头)。
            虚拟化改造(P5+P6 根治): 行渲染逻辑保留原三分支 JSX,外层换 virtualizer。 */}
        {(() => {
          const renderFlatRow = (row: FlatRow) => {
          const project = row.project;
          // 提醒不再在行上另画记号（2026-11-25 用户裁决）：缺什么标在缺的那一格（橙色空位），
          // 有问题标在状态旁（RiskIcons）。原先名称格的提醒小字与左侧竖条只画在顶层行和 SR 行，
          // 子行上什么都看不到，且一行缺几样时只写第一条。
          const isSR = row.kind === 'sr';
          const srCollapsed = isSR && collapsedSR.has(project.id);

          if (row.kind === 'plain') {
          const hitCls = hitIds ? (hitIds.has(project.id) ? 'requirements-row--hit' : 'requirements-row--context') : '';
          return (
            <div
              key={project.id}
              className={`requirements-row ${hitCls} ${project.id === flashId ? 'requirements-row--flash' : ''}`}
              onClick={() => { scrollPosRef.current = tableRef.current?.scrollTop ?? scrollPosRef.current; navigate(`/projects/${project.id}`); }}
            >
              <span className="req-select req-col--select" onClick={(e) => e.stopPropagation()}>
                <ReqCheckbox
                  checked={selectedIds.has(project.id)}
                  onToggle={(next) => toggleIds([project.id], next)}
                  label={t('projects:board.selectRow', { name: project.name })}
                />
              </span>
              <span className="requirements-name req-col--name">
                <span className="requirements-name-text" title={project.name} tabIndex={0} role="button"
                      onKeyDown={(e) => {
                        if ((e.key === 'Enter' && !isImeComposing(e)) || e.key === ' ') {
                          e.preventDefault();
                          e.stopPropagation();
                          setDetailRow(project);
                        }
                      }}>{project.name}</span>
                <TagsCell project={project} allTags={tags} onSaved={() => handleCellSaved(project.id)} onFilterByTag={toggleTagFilter} activeTagId={filters.tag_id} />
                <button type="button" tabIndex={-1} className="req-ar-add" title={t('projects:board.decompose')}
                        aria-label={t('projects:board.decompose')}
                        onClick={(e) => { e.stopPropagation(); setDecomposeParent(project); }}>
                  <GitBranch size={12} />
                </button>
              </span>

              {colVisible('number') && <NumberPart project={project} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('component') && <ComponentCell project={project} options={componentOptions} onSaved={() => handleCellSaved(project.id)} />}

              <span className="req-cell-center req-col--lifecycle" onClick={(e) => e.stopPropagation()}>
                <LifecycleCellControls project={project} />
                <RiskIcons row={project} />
              </span>

              {colVisible('kloc') && <KlocCell project={project} kloc={project.estimation_summary?.kloc ?? null} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('effort') && <EffortCell project={project} pm={project.estimation_summary?.pm ?? null} overridden={project.estimation_summary?.pm_overridden} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('se') && <RoleCell roleName="se" person={project.se_assignment} pm={project.design_estimates?.se ?? null} project={project} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('mde') && <RoleCell roleName="mde" person={project.mde_assignment} pm={project.design_estimates?.mde ?? null} project={project} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('version') && <VersionPart project={project} field="product_version"
                placeholder={t('projects:version.productPlaceholder')}
                hint={t('projects:version.productTitle')}
                onSaved={() => handleCellSaved(project.id)} />}
              {colVisible('release') && <ReleaseCell project={project} onSaved={() => handleCellSaved(project.id)} />}
              {colVisible('iter') && <IterationCell project={project} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('priority') && <PriorityCell project={project} rank={priorityRanks.get(project.id)} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('primary') && <PrimaryDevCell primary={project.primary_dev} project={project} onSaved={() => handleCellSaved(project.id)} />}

              <span className="requirements-actions req-col--actions" onClick={(e) => e.stopPropagation()}>
                <button
                  className="req-icon-btn"
                  data-testid="row-detail-btn"
                  title={t('projects:rowDetail.open')}
                  aria-label={t('projects:rowDetail.open')}
                  onClick={(e) => { e.stopPropagation(); setDetailRow(project); }}
                >
                  <Info size={14} />
                </button>
                <button
                  className="req-icon-btn"
                  title={t('common:edit')}
                  aria-label={t('common:edit')}
                  onClick={() => handleEditProject(project)}
                >
                  <Edit2 size={14} />
                </button>
                <button
                  className={`req-icon-btn ${confirmingDelete === project.id ? 'req-icon-btn--confirm' : ''}`}
                  title={confirmingDelete === project.id ? t('common:confirm') : t('common:delete')}
                  aria-label={confirmingDelete === project.id ? t('common:confirm') : t('common:delete')}
                  onClick={() => twoClickDelete(project)}
                >
                  {confirmingDelete === project.id ? t('common:confirm') : <Trash2 size={14} />}
                </button>
              </span>
            </div>
          );
          }

          if (isSR) {
          // ── SR 折叠头行: 汇总只读(=子行之和,同一数据源);状态列=子行分布 ──
          const agg = row.agg!;
          // 勾 SR=整棵子树入选(三态框),与批量删除的后代闭包语义一致
          const subtreeIds = [project.id as string, ...(row.children ?? []).map((c: any) => c.id as string)];
          const hitCls = hitIds ? (hitIds.has(project.id) ? 'requirements-row--hit' : 'requirements-row--context') : '';
          return (
            <div
              key={project.id}
              className={`requirements-row requirements-row--sr ${hitCls} ${project.id === flashId ? 'requirements-row--flash' : ''}`}
              onClick={() => { scrollPosRef.current = tableRef.current?.scrollTop ?? scrollPosRef.current; navigate(`/projects/${project.id}`); }}
            >
              <span className="req-select req-col--select" onClick={(e) => e.stopPropagation()}>
                <ReqCheckbox
                  checked={triState(subtreeIds)}
                  onToggle={(next) => toggleIds(subtreeIds, next)}
                  label={t('projects:board.selectTree', { name: project.name, count: subtreeIds.length - 1 })}
                />
              </span>
              <span className="requirements-name req-col--name">
                <button
                  type="button"
                  className="req-sr-toggle"
                  title={t('projects:board.srToggleHint')}
                  aria-label={t('projects:board.srToggleHint')}
                  aria-expanded={!srCollapsed}
                  onClick={(e) => { e.stopPropagation(); toggleSR(project.id); }}
                >
                  {srCollapsed ? <ChevronRight size={15} /> : <ChevronDown size={15} />}
                </button>
                <span className="requirements-name-text" title={project.name}>{project.name}</span>
                <span className="req-sr-note">{t('projects:board.arCountNote', { count: agg.count })}</span>
                <TagsCell project={project} allTags={tags} onSaved={() => handleCellSaved(project.id)} onFilterByTag={toggleTagFilter} activeTagId={filters.tag_id} />
                <button type="button" tabIndex={-1} className="req-ar-add" title={t('projects:board.decompose')}
                        aria-label={t('projects:board.decompose')}
                        onClick={(e) => { e.stopPropagation(); setDecomposeParent(project); }}>
                  <GitBranch size={12} />
                </button>
              </span>

              {colVisible('number') && <NumberPart project={project} onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('component') && <ComponentCell project={project} options={componentOptions} onSaved={() => handleCellSaved(project.id)} />}

              <span className="req-cell-center req-state-dist req-col--lifecycle">
                {/* 批 3G: 组状态封顶 top2+"另 N 态"——flex-wrap 多态时撑破 43px
                   固定虚拟行高(Projects.tsx:643/1647),且长串难扫读;title 全量 */}
                {agg.states.slice(0, 2).map((s: any) => (
                  <span key={s.state ?? 'none'} className="req-state-dist-item"
                        title={t('projects:board.srStateDistTitle', {
                          count: s.count,
                          state: s.state ? t(`projects:lifecycle.state.${s.state}`) : '—'
                        })}>
                    {s.count}·{s.state ? t(`projects:lifecycle.state.${s.state}`) : '—'}
                  </span>
                ))}
                {agg.states.length > 2 && (
                  <span
                    className="req-state-dist-item"
                    title={agg.states.map((s: any) => `${s.count}·${s.state ? t(`projects:lifecycle.state.${s.state}`) : '—'}`).join(' ')}
                  >
                    {t('projects:board.srStatesMore', { count: agg.states.length - 2 })}
                  </span>
                )}
                <RiskIcons row={project} />
              </span>

              {/* SR 规模/人月(2026-09-23 用户裁决"参数都可调"):
                  显示 = SR 自身值 ?? 子行聚合; 偏差 = 两者都有且不等 → 琥珀告警 */}
              {colVisible('kloc') && <KlocCell project={project}
                kloc={project.estimation_summary?.kloc ?? agg.kloc}
                derived={project.estimation_summary?.kloc == null && agg.kloc != null}
                deviated={project.estimation_summary?.kloc != null && agg.kloc != null && project.estimation_summary.kloc !== agg.kloc}
                childTotal={agg.kloc}
                onSaved={() => handleCellSaved(project.id)} />}

              {colVisible('effort') && <EffortCell project={project}
                pm={project.estimation_summary?.pm ?? agg.effortPm}
                derived={project.estimation_summary?.pm == null && agg.effortPm != null}
                deviated={project.estimation_summary?.pm != null && agg.effortPm != null && project.estimation_summary.pm !== agg.effortPm}
                childTotal={agg.effortPm}
                onSaved={() => handleCellSaved(project.id)} />}

              {/* SR 的 SE/MDE/实名投入是子行聚合(只读): 空着只画短横线,不画橙色空位——那一格补不了,
                  缺口在子行上各自提示 */}
              {colVisible('se') && <span className="req-role req-role--agg req-col--se" title={t('projects:roleCell.srTooltip', { role: 'SE', persons: agg.sePersons.join('、') || '—' })}>
                {agg.sePm != null
                  ? <span className="req-role-pm">Σ{agg.sePm}{agg.sePersons.length > 1 ? `·${agg.sePersons.length}人` : ''}</span>
                  : <CellEmpty />}
              </span>}

              {colVisible('mde') && <span className="req-role req-role--agg req-col--mde" title={t('projects:roleCell.srTooltip', { role: 'MDE', persons: agg.mdePersons.join('、') || '—' })}>
                {agg.mdePm != null
                  ? <span className="req-role-pm">Σ{agg.mdePm}{agg.mdePersons.length > 1 ? `·${agg.mdePersons.length}人` : ''}</span>
                  : <CellEmpty />}
              </span>}

              {colVisible('version') && <VersionPart project={project} field="product_version"
                placeholder={t('projects:version.productPlaceholder')}
                hint={t('projects:version.productTitle')}
                onSaved={() => handleCellSaved(project.id)} />}
              {colVisible('release') && <ReleaseCell project={project} onSaved={() => handleCellSaved(project.id)}
                srReleases={{ own: project.release_version ?? null, children: agg.releaseVersions }} />}
              {colVisible('iter') && <IterationCell project={project} onSaved={() => handleCellSaved(project.id)}
                readOnlyWindow={aggIterWindow(row.children ?? [])} />}

              {colVisible('priority') && <PriorityCell project={project} rank={priorityRanks.get(project.id)} onSaved={() => handleCellSaved(project.id)} />}
              {colVisible('primary') && <span className="req-primary req-primary--agg req-col--primary" title={agg.primaryPersons.join('、') || undefined}>
                {agg.primaryPersons.length > 0
                  ? <span className="req-primary-person">{agg.primaryPersons.length}人</span>
                  : <CellEmpty />}
              </span>}

              <span className="requirements-actions req-col--actions" onClick={(e) => e.stopPropagation()}>
                <button
                  className="req-icon-btn"
                  data-testid="row-detail-btn"
                  title={t('projects:rowDetail.open')}
                  aria-label={t('projects:rowDetail.open')}
                  onClick={(e) => { e.stopPropagation(); setDetailRow(project); }}
                >
                  <Info size={14} />
                </button>
                <button
                  className="req-icon-btn"
                  title={t('common:edit')}
                  aria-label={t('common:edit')}
                  onClick={() => handleEditProject(project)}
                >
                  <Edit2 size={14} />
                </button>
                <button
                  className={`req-icon-btn ${confirmingDelete === project.id ? 'req-icon-btn--confirm' : ''}`}
                  title={confirmingDelete === project.id ? t('common:confirm') : t('common:delete')}
                  aria-label={confirmingDelete === project.id ? t('common:confirm') : t('common:delete')}
                  onClick={() => twoClickDelete(project)}
                >
                  {confirmingDelete === project.id ? t('common:confirm') : <Trash2 size={14} />}
                </button>
              </span>
            </div>
          );
          }

          // ── AR 子行: 平铺后独立渲染单元(原 .requirements-children 容器无自身样式,虚线边框转由 --child 类承担) ──
          /* 批 3G: 子行名称去父前缀显示差异段(父名+分隔符剥离;非前缀关系/剥空回退全名)
             ——旧实现子行重复父长前缀,列窄时截断后多行同名,辨识度归零;
             title/搜索/详情仍用全名 */
          const childDisplayName = (child: any, parent?: any) => {
            const parentName = parent?.name;
            if (!parentName || typeof child.name !== 'string' || !child.name.startsWith(parentName)) return child.name;
            const rest = child.name.slice(parentName.length).replace(/^[\s:：\-—·/]+/, '');
            return rest || child.name;
          };
          const renderChildRow = (child: any, parent?: any) => (
                  <div
                    key={child.id}
                    className={`requirements-row requirements-row--child ${hitIds ? (hitIds.has(child.id) ? 'requirements-row--hit' : 'requirements-row--context') : ''} ${child.id === flashId ? 'requirements-row--flash' : ''}`}
                    onClick={() => { scrollPosRef.current = tableRef.current?.scrollTop ?? scrollPosRef.current; navigate(`/projects/${child.id}`); }}
                  >
                    <span className="req-select req-col--select" onClick={(e) => e.stopPropagation()}>
                      <ReqCheckbox
                        checked={selectedIds.has(child.id)}
                        onToggle={(next) => toggleIds([child.id], next)}
                        label={t('projects:board.selectRow', { name: child.name })}
                      />
                    </span>
                    <span className="requirements-name requirements-name--child req-col--name">
                      <CornerDownRight size={13} className="req-child-arrow" />
                      <span className="requirements-name-text" title={child.name} tabIndex={0} role="button"
                            onKeyDown={(e) => {
                              if ((e.key === 'Enter' && !isImeComposing(e)) || e.key === ' ') {
                                e.preventDefault();
                                e.stopPropagation();
                                setDetailRow(child);
                              }
                            }}>{childDisplayName(child, parent)}</span>
                      <TagsCell project={child} allTags={tags} onSaved={() => handleCellSaved(child.id)} onFilterByTag={toggleTagFilter} activeTagId={filters.tag_id} />
                    </span>

                    {colVisible('number') && <NumberPart project={child} onSaved={() => handleCellSaved(child.id)} />}

                    {colVisible('component') && <ComponentCell project={child} options={componentOptions} onSaved={() => handleCellSaved(child.id)} />}

                    <span className="req-cell-center req-col--lifecycle" onClick={(e) => e.stopPropagation()}>
                    <LifecycleCellControls project={child} />
                    <RiskIcons row={child} />
                  </span>

                    {colVisible('kloc') && <KlocCell project={child} kloc={child.estimation_summary?.kloc ?? null} onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('effort') && <EffortCell project={child} pm={child.estimation_summary?.pm ?? null} overridden={child.estimation_summary?.pm_overridden} onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('se') && <RoleCell roleName="se" person={child.se_assignment} pm={child.design_estimates?.se ?? null} project={child} onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('mde') && <RoleCell roleName="mde" person={child.mde_assignment} pm={child.design_estimates?.mde ?? null} project={child} onSaved={() => handleCellSaved(child.id)} />}

                    {colVisible('version') && <VersionPart project={child} field="product_version"
                      placeholder={t('projects:version.productPlaceholder')}
                      hint={t('projects:version.productTitle')}
                      onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('release') && <ReleaseCell project={child} onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('iter') && <IterationCell project={child} onSaved={() => handleCellSaved(child.id)} />}

                    {colVisible('priority') && <PriorityCell project={child} onSaved={() => handleCellSaved(child.id)} />}
                    {colVisible('primary') && <PrimaryDevCell primary={child.primary_dev} project={child} onSaved={() => handleCellSaved(child.id)} />}

                    <span className="requirements-actions req-col--actions" onClick={(e) => e.stopPropagation()}>
                      <button
                        className="req-icon-btn"
                        data-testid="row-detail-btn"
                        title={t('projects:rowDetail.open')}
                  aria-label={t('projects:rowDetail.open')}
                        onClick={(e) => { e.stopPropagation(); setDetailRow(child); }}
                      >
                        <Info size={14} />
                      </button>
                      <button
                        className="req-icon-btn"
                        title={t('common:edit')}
                  aria-label={t('common:edit')}
                        onClick={() => handleEditProject(child)}
                      >
                        <Edit2 size={14} />
                      </button>
                      <button
                        className={`req-icon-btn ${confirmingDelete === child.id ? 'req-icon-btn--confirm' : ''}`}
                        title={confirmingDelete === child.id ? t('common:confirm') : t('common:delete')}
                  aria-label={confirmingDelete === child.id ? t('common:confirm') : t('common:delete')}
                        onClick={() => twoClickDelete(child)}
                      >
                        {confirmingDelete === child.id ? t('common:confirm') : <Trash2 size={14} />}
                      </button>
                    </span>
                  </div>
          );

          return renderChildRow(project, row.parent);
          };

          return (
            <div
              className="requirements-virtual-body"
              style={{ height: rowVirtualizer.getTotalSize(), position: 'relative', minWidth: 'var(--req-total, 0)' }}
              data-testid="requirements-virtual-body"
            >
              {rowVirtualizer.getVirtualItems().map((vi) => (
                <div
                  key={flatRows[vi.index].project.id}
                  data-index={vi.index}
                  style={{ position: 'absolute', top: 0, left: 0, width: '100%', height: flatRows[vi.index].kind === 'child' ? 40 : 43, transform: `translateY(${vi.start}px)` }}
                >
                  {renderFlatRow(flatRows[vi.index])}
                </div>
              ))}
            </div>
          );
        })()}

        {trees.length === 0 && (
          <div className="requirements-empty">
            {/* I55: 占位期保留同一空态块（按钮也不撤），只把文案换成“更新中…”；
                不再整块隐藏造成高度抖动。 */}
            {isPlaceholderData
              ? t('projects:board.updating')
              : anyFilterActive
                ? t('projects:board.emptyFiltered')
                : t('projects:board.empty')}
            {/* I55：同一个按钮节点换标签/动作，不用两个条件分支——否则点“清除筛选”
                后节点被换掉、焦点丢失（评审阻断项）。 */}
            <button
              type="button"
              className={anyFilterActive
                ? 'board-ghost-btn requirements-empty-clear'
                : 'board-primary-btn requirements-empty-add'}
              onClick={anyFilterActive
                ? () => { setSearchInput('');
                  setFilters({
                    search: '', lifecycle_state: '', tag_id: '', component: '', subtype: '',
                    product_version: '', release_version: ''
                  }); setTaskView(''); setReferenceDate(''); setWarningFilter(''); }
                : addProjectModal.open}
            >
              {anyFilterActive ? <X size={15} /> : <Plus size={15} />}
              {anyFilterActive ? t('projects:board.clearFilters') : t('projects:board.addRequirement')}
            </button>
          </div>
        )}

        {/* 批量条驻滚动容器内(2026-10-21): sticky 让位取代 fixed 悬浮——
            2026-10-11 预裁 fixed 盖交互件=缺陷,sticky 结构获让位豁免;
            BarPop 气泡走 PopoverPortal 不受滚动容器裁剪 */}
        {selectedIds.size > 0 && (
          <BulkActionBar
            count={selectedIds.size}
            pending={batchPending}
            onClear={() => setSelectedIds(new Set())}
            onBatchUpdate={(patch) => batchUpdateMutation.mutate({ ids: selectedList, patch })}
            onBatchDelete={() => batchDeleteMutation.mutate(selectedList)}
            allTags={tags}
            tagsOnSelection={tagsOnSelection}
            visibleCount={visibleSelectedCount}
            selectionRows={selectionRowsRaw}
            visibleIds={visibleRowIdSet}
            onClearHidden={() => setSelectedIds((prev) => new Set([...prev].filter((id) => visibleRowIdSet.has(id))))}
            onLocate={locateSelected}
          />
        )}
      </div>

      <ProjectModal
        isOpen={addProjectModal.isOpen}
        onClose={addProjectModal.close}
        onSuccess={invalidate}
      />

      <ProjectModal
        isOpen={editProjectModal.isOpen}
        onClose={() => {
          setEditingProject(null);
          editProjectModal.close();
        }}
        editingProject={editingProject ?? undefined}
        onSuccess={invalidate}
      />

      <ProjectModal
        isOpen={!!decomposeParent}
        onClose={() => setDecomposeParent(null)}
        onSuccess={() => { setDecomposeParent(null); invalidate(); }}
        presetParentId={decomposeParent?.id}
        presetParentName={decomposeParent?.name}
      />

      <TagManagerDialog isOpen={tagManagerOpen} onClose={() => setTagManagerOpen(false)} />

      {/* U16 行详情侧栏: 承接预设/窄视口隐藏字段(只读,Esc 关闭) */}
      {detailRow && (
        <RowDetailDrawer
          row={detailRow}
          priorityLabel={priorityRanks.get(detailRow.id) != null
            ? `P${Math.min(5, Math.max(1, Number(detailRow.priority) || 5))}·${priorityRanks.get(detailRow.id)}`
            : `P${Math.min(5, Math.max(1, Number(detailRow.priority) || 5))}`}
          childRows={demandRows.filter((p: any) => p.parent_id === detailRow.id)}
          onClose={closeDetail}
          onFilterWarning={(code) => { setWarningFilter(code); closeDetail(); }}
        />
      )}

      {/* toast 堆叠容器(2026-10-11 审视#4): 成功/失败同位叠加改为纵向堆叠,
          几何(定位/居中/让位)收敛到容器一处 */}
      <BoardNotifications success={okToast} />
      {mutationFailure && (
        <div className="req-toast-stack">
          <div
            className="req-error-toast"
            role="alert"
            style={{ display: 'flex', alignItems: 'center', gap: '0.5rem' }}
          >
            <span>{mutationFailure.message}</span>
            {mutationFailure.canRetry && (
              <button
                type="button"
                className="btn btn-sm"
                onClick={mutationFailure.retry}
              >
                {t('common:retry')}
              </button>
            )}
            <button
              type="button"
              className="btn btn-sm btn-ghost"
              onClick={dismissMutationFailure}
              aria-label={t('common:close')}
            >
              ×
            </button>
          </div>
        </div>
      )}
    </div>
  );
}
