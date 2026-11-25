/**
 * 需求台列模型(2026-11-22 批 1A/1B/2C): 列定义/档位隐藏集/列预设的唯一真相。
 *
 * 为什么从 Projects.tsx 提取: 表头↔数据列对齐守卫(scripts/verify-req-board-alignment.mjs)
 * 必须与页面同源取期望集——内联在组件 useMemo 里的隐藏集守卫拿不到,复制一份
 * 则改列集时守卫会"合法地"变红(E1 预设表头错位事故的复核结论 GUARD-4)。
 *
 * 结构约束(批 1A 立规,lint:ui 规则 13 拦截):
 * - 表头/行侧网格项都挂 `req-col--{key}` 类; 档位隐藏只允许按类选择器
 *   (`.requirements-thead > .req-col--X, .requirements-row > .req-col--X`),
 *   禁止 nth-child 定位隐藏——预设会缩短表头 DOM,位置选择器随之命中错列。
 *
 * 批 2C(2026-11-22)列宽语义重定义:
 * - def[] 即"按档内容地板"(D5b①: 默认态不截断由默认宽保证,按单元格必要内容推导):
 *   AR-2026-102 需 86→编号 96; 日期 11-01~11-30 需 88→交付/迭代 96; 人力(人月)
 *   表头需 69→80; 实名投入显示"姓名 · 50%"需 96。min 是拖拽下限(D5b②: 用户
 *   主动收窄是裁决权,截断由 title 兜底),必须 ≤ def。
 * - 档位按"地板和能否放进容器"重划(旧 1680/1560 是打包预算,靠压缩内容塞列):
 *   全列地板和 1392+28+14×8=1532 → 视口 ≥1840 才开全列;
 *   中档 [1600,1840) 藏 组件/版本/代码规模,地板和 1180+28+11×8=1296≤1298@1600;
 *   紧凑 <1600 藏 编号/组件/版本/交付/实名,地板和 956+28+9×8=1056≤1066@1366。
 * - 预设的隐藏集 = 预设集 ∪ (紧凑档集)——中档档位隐藏不并入预设: 预设本就是
 *   列精选(评估视图@中档必须能显示代码规模,否则预设失去意义);CSS 档位隐藏
 *   以 .requirements-table:not(--preset) 作用域只管默认档。
 */

/** 列宽拖拽: 表头右缘手柄,拖=调宽窄(钳制 min/max),双击=重置该列;localStorage 持久化。
    列宽走 CSS 变量(--req-w-*),thead/row/两断点模板统一引用,一处设置处处生效;
    总量(--req-total)做行 min-width 兜底——拖宽不挤压他列,超出容器横向滚动。 */
export const REQ_COLUMNS = [
  /* B3a 列集(设计 §1): 选择|名称|编号|组件|状态|代码规模|人力|SE|MDE|版本规划|交付计划|迭代|优先级|实名投入|操作
     def=[全列, 中档, 紧凑] 内容地板;0=该档无人渲染(默认档 CSS 隐藏/预设集都不含)。
     SE/MDE 中紧凑统一 78(与中档同,"人名+人月"实测容纳);操作 112=3×32 命中+2×8。 */
  { key: 'select', def: [26, 26, 26], min: 26, max: 26 },
  { key: 'name', def: [236, 236, 236], min: 120, max: 640 },
  { key: 'number', def: [96, 96, 0], min: 56, max: 200 },
  { key: 'component', def: [96, 0, 0], min: 72, max: 240 },
  { key: 'lifecycle', def: [130, 130, 130], min: 90, max: 420 },
  { key: 'kloc', def: [64, 64, 64], min: 56, max: 120 },
  { key: 'effort', def: [80, 80, 80], min: 52, max: 120 },
  { key: 'se', def: [78, 78, 78], min: 72, max: 160 },
  { key: 'mde', def: [78, 78, 78], min: 72, max: 160 },
  { key: 'version', def: [56, 56, 56], min: 56, max: 200 },
  { key: 'release', def: [96, 96, 96], min: 48, max: 200 },
  { key: 'iter', def: [96, 96, 96], min: 60, max: 200, kind: 'cap', cap: [112, 112, 112] }, /* 迭代窗口(拆列 2026-09-23;地板 96=日期 88+呼吸) */
  { key: 'priority', def: [56, 56, 56], min: 40, max: 120 }, /* I21a/F-09: +4 给 zh"优先级"/en"Priority" 表头文本，档位总宽仍在中档 1298 / 紧凑 1066 预算内 */
  { key: 'primary', def: [96, 96, 0], min: 56, max: 200 },
  { key: 'actions', def: [112, 112, 112], min: 64, max: 200 }
] as const;
export type ReqColKey = (typeof REQ_COLUMNS)[number]['key'];
/** v5 键名不变(2026-11-22 批 2C): 列集未变,只改默认宽——旧持久化宽度经
 *  sanitizeColWidths 按新 min/max 消毒(用户拖过的宽度保留,低于新地板的抬升),
 *  不 bump 清零(用户裁决权优先于默认值更新)。 */
export const REQ_WIDTHS_STORE = 'req-col-widths-v5';

const COL_OF = (key: string) => REQ_COLUMNS.find((c) => c.key === key);
export const clampWidth = (col: (typeof REQ_COLUMNS)[number], w: number) =>
  Math.round(Math.min(col.max, Math.max(col.min, w)));
/** v5 存量消毒(批 2C): 未知键剔除,越界值按新 min/max 钳制 */
export function sanitizeColWidths(raw: unknown): Partial<Record<ReqColKey, number>> {
  if (!raw || typeof raw !== 'object') return {};
  const out: Partial<Record<ReqColKey, number>> = {};
  for (const [k, v] of Object.entries(raw as Record<string, unknown>)) {
    const col = COL_OF(k);
    if (!col || typeof v !== 'number' || !Number.isFinite(v)) continue;
    out[k as ReqColKey] = clampWidth(col, v);
  }
  return out;
}

export type ReqTier = 'showAll' | 'medium' | 'compact';
/** 档位阈值与 App.css @media 断点同源: ≥1840 全列(地板和 1532,旧 1680 门槛靠
 *  压缩内容塞全列,批 2C 废除) / [1600,1840) 中档 / <1600 紧凑。
 *  页面与守卫都从这里取档,勿在别处复制阈值。 */
export const tierOf = (vw: number): ReqTier => (vw >= 1840 ? 'showAll' : vw < 1600 ? 'compact' : 'medium');
/** 默认档隐藏集(CSS 类选择器作用域 .requirements-table:not(--preset)):
 *  中档藏 组件/版本/代码规模;紧凑藏 编号/组件/版本/交付/实名。 */
export const TIER_HIDDEN: Record<ReqTier, readonly ReqColKey[]> = {
  showAll: [],
  medium: ['component', 'version', 'kloc'],
  compact: ['number', 'component', 'version', 'release', 'primary']
};
/** 预设隐藏时的档位并集(窄视口不破预算): 只并紧凑档;中档不并——
 *  预设是列精选,评估@中档要能显示代码规模(预算 1104+28+11×8=1220≤1298 ✓)。 */
export const presetTierHidden = (tier: ReqTier): readonly ReqColKey[] =>
  tier === 'compact' ? TIER_HIDDEN.compact : [];

/** U16 列预设(2026-10-18,IP-06d): 评估/配人/交付三预设聚焦当前任务域。
 *  非默认预设=JS 渲染驱动隐藏(∪紧凑档集);默认档由 CSS 类选择器
 *  (.req-col--{key},作用域 :not(--preset))按视口档隐藏。选择/名称/状态/操作
 *  四列任何预设不藏(受保护集)。隐藏字段由 RowDetailDrawer 侧栏完整承接。 */
export const COL_PRESET_IDS = ['default', 'estimate', 'staffing', 'delivery'] as const;
export type ColPresetId = (typeof COL_PRESET_IDS)[number];
export const COL_PRESET_HIDDEN: Record<Exclude<ColPresetId, 'default'>, readonly ReqColKey[]> = {
  estimate: ['component', 'iter', 'primary'],
  staffing: ['number', 'component', 'version', 'release', 'iter'],
  delivery: ['number', 'component', 'kloc', 'effort', 'se', 'mde']
};
export const COL_PRESET_STORE = 'req-col-preset-v1';

/** 列开关(2026-11-25 用户裁决): 默认档下每一列都能单独显示或隐藏,选择自动记住,
 *  也能随"我的视图"保存。选择/名称/状态/操作不参与——没有它们表格不成表。
 *  只管"藏":窗口窄时按档位隐藏的列(TIER_HIDDEN)不在这里强行显示,窄窗口的宽度
 *  预算不破;非默认预设下由预设决定,用户的开关只在"默认"里生效。 */
export const REQ_USER_TOGGLEABLE: readonly ReqColKey[] = [
  'number', 'component', 'kloc', 'effort', 'se', 'mde', 'version', 'release', 'iter', 'priority', 'primary'
];
export const REQ_HIDDEN_STORE = 'req-col-hidden-v1';
/** 持久化消毒: 只认可开关的列,去重并恢复列序;坏数据回空。 */
export function sanitizeColHidden(raw: unknown): ReqColKey[] {
  if (!Array.isArray(raw)) return [];
  const wanted = new Set(raw.filter((k) => (REQ_USER_TOGGLEABLE as readonly string[]).includes(String(k))));
  return REQ_USER_TOGGLEABLE.filter((k) => wanted.has(k));
}
/** 一处算清"现在隐藏哪些列": 预设 > 用户开关 > 档位。
 *  返回 null = 没有任何 JS 驱动的隐藏,仍由默认档的 CSS 按视口档隐藏(原路径)。 */
export function resolveHiddenCols(opts: {
  preset: ColPresetId; tier: ReqTier; userHidden: readonly ReqColKey[];
}): Set<ReqColKey> | null {
  if (opts.preset !== 'default') {
    return new Set<ReqColKey>([...COL_PRESET_HIDDEN[opts.preset], ...presetTierHidden(opts.tier)]);
  }
  if (opts.userHidden.length === 0) return null;
  // 用户一藏列,模板就改由 JS 生成:档位隐藏也要并进来,CSS 那一路同时让位(表格加 --preset 类)
  return new Set<ReqColKey>([...TIER_HIDDEN[opts.tier], ...opts.userHidden]);
}
