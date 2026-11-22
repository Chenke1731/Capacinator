/**
 * 需求台列模型(2026-11-22 批 1A/1B): 列定义/档位隐藏集/列预设的唯一真相。
 *
 * 为什么从 Projects.tsx 提取: 表头↔数据列对齐守卫(scripts/verify-req-board-alignment.mjs)
 * 必须与页面同源取期望集——内联在组件 useMemo 里的隐藏集守卫拿不到,复制一份
 * 则改列集时守卫会"合法地"变红(E1 预设表头错位事故的复核结论 GUARD-4)。
 *
 * 结构约束(批 1A 立规,lint:ui 规则 13 拦截):
 * - 表头/行侧网格项都挂 `req-col--{key}` 类; 档位隐藏只允许按类选择器
 *   (`.requirements-thead > .req-col--X, .requirements-row > .req-col--X`),
 *   禁止 nth-child 定位隐藏——预设会缩短表头 DOM,位置选择器随之命中错列。
 */

/** 列宽拖拽: 表头右缘手柄,拖=调宽窄(钳制 min/max),双击=重置该列;localStorage 持久化。
    列宽走 CSS 变量(--req-w-*),thead/row/两断点模板统一引用,一处设置处处生效;
    总量(--req-total)做行 min-width 兜底——拖宽不挤压他列,超出容器横向滚动。 */
export const REQ_COLUMNS = [
  /* B3a 列集(设计 §1): 选择|名称|编号|组件|状态|代码规模|人力|SE|MDE|版本规划|交付计划|迭代|优先级|实名投入|操作
     选择列(2026-10-11 批量操作): 前置 26px,预算由名称列让位(210→186)净零。
     预算(2026-11-22 批 1B 重算,iter 转正 96px/version 让位):
     全列 1374+28+14×8=1514≤1516@1840(批 2C 再按内容地板重划);
     中档(藏组件) 1162+28+13×8=1294≤1298@1600;
     紧凑(藏 编号/组件/版本/交付/实名) 898+28+9×8=998≤1066@1366——
     紧凑档不再留 0 宽轨(旧 iter def[2]=0 表头竖排压优先级,E3)。
     方法: defs+28+8×nGaps≤容器-2; 富余走 gap 放宽(8→24,左松右紧) */
  { key: 'select', def: [26, 26, 26], min: 26, max: 26 },
  { key: 'name', def: [186, 186, 186], min: 120, max: 640 },
  { key: 'number', def: [80, 80, 0], min: 56, max: 200 },
  { key: 'component', def: [72, 84, 0], min: 72, max: 240 },
  { key: 'lifecycle', def: [170, 170, 130], min: 170, max: 420 },
  { key: 'kloc', def: [64, 64, 64], min: 56, max: 120 },
  { key: 'effort', def: [56, 64, 64], min: 52, max: 120 },
  { key: 'se', def: [82, 78, 88], min: 72, max: 160 },
  { key: 'mde', def: [82, 78, 88], min: 72, max: 160 },
  { key: 'version', def: [56, 56, 56], min: 56, max: 200 },
  { key: 'release', def: [56, 56, 62], min: 48, max: 200 },
  { key: 'iter', def: [60, 60, 96], min: 60, max: 200, kind: 'cap', cap: [90, 88, 96] }, /* 迭代窗口(2026-09-23 拆列;2026-11-22 紧凑档 0→96 转正) */
  { key: 'priority', def: [44, 44, 44], min: 40, max: 120 },
  { key: 'primary', def: [56, 56, 0], min: 56, max: 200 },
  /* 3 钮 40px 命中档(3×40px)+2 间距(2×8px)=136px；紧凑档降 32px 命中
     (3×32+2×8=112px)——窄屏换名称/迭代空间(批 1B),宽屏维持 144px。 */
  { key: 'actions', def: [144, 144, 112], min: 64, max: 200 }
] as const;
export type ReqColKey = (typeof REQ_COLUMNS)[number]['key'];
/** v5: 列集变更(前置选择列)必须 bump 版本,旧宽度按旧列预算调优,残留会挤压名称列 */
export const REQ_WIDTHS_STORE = 'req-col-widths-v5';

export const clampWidth = (col: (typeof REQ_COLUMNS)[number], w: number) =>
  Math.round(Math.min(col.max, Math.max(col.min, w)));

export type ReqTier = 'showAll' | 'medium' | 'compact';
/** 档位阈值与 App.css @media 断点同源: ≥1680 全列 / [1560,1680) 中档 / <1560 紧凑。
 *  页面与守卫都从这里取档,勿在别处复制阈值(批 2C 重划断点时只改这里+App.css)。 */
export const tierOf = (vw: number): ReqTier => (vw >= 1680 ? 'showAll' : vw < 1560 ? 'compact' : 'medium');
/** 档位隐藏集(2026-11-22 批 1B): 紧凑档藏 编号/组件/版本/交付/实名(iter 转正 96px)。
 *  中档藏组件;全列不藏。预设联合口径 = 预设集 ∪ 档位集(窄视口不破预算)。 */
export const TIER_HIDDEN: Record<ReqTier, readonly ReqColKey[]> = {
  showAll: [],
  medium: ['component'],
  compact: ['number', 'component', 'version', 'release', 'primary']
};

/** U16 列预设(2026-10-18,IP-06d): 评估/配人/交付三预设聚焦当前任务域。
 *  非默认预设=JS 渲染驱动隐藏(∪当前档位隐藏集);默认档由 CSS 类选择器
 *  (.req-col--{key})按视口档隐藏。选择/名称/状态/操作四列任何预设不藏
 *  (受保护集)。隐藏字段由 RowDetailDrawer 侧栏完整承接,不靠 title。 */
export const COL_PRESET_IDS = ['default', 'estimate', 'staffing', 'delivery'] as const;
export type ColPresetId = (typeof COL_PRESET_IDS)[number];
export const COL_PRESET_HIDDEN: Record<Exclude<ColPresetId, 'default'>, readonly ReqColKey[]> = {
  estimate: ['component', 'iter', 'primary'],
  staffing: ['number', 'component', 'version', 'release', 'iter'],
  delivery: ['number', 'component', 'kloc', 'effort', 'se', 'mde']
};
export const COL_PRESET_STORE = 'req-col-preset-v1';
