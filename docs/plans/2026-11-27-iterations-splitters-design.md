# 迭代页分隔条：未排需求栏 / 项目名称列（方案与测试详细设计）

- 日期：2026-11-27
- 状态：方案待实施（交给另一个模型执行；本文自包含，不需要看对话记录）
- 范围：`/iterations` 页面的两条可拖分隔条
  - **A**：左栏"未排需求"与时间表之间
  - **B**：时间表内"项目"名称列与日期区之间
- 明确不做：应用左侧导航栏的宽度（全局外壳，另立功能）；抽屉；任何数据写入

---

## 1. 目标与验收口径

用户在宽屏上经常看到左栏需求名/标记被截断、时间表项目名被截断。目标：让用户自己分配这两处宽度，页面其余部分自动重排，刷新/重开后保持。

验收以用户能核验的说法写：

1. 拖 A 的分隔条，左栏变宽/变窄，时间表让位；松手后刷新页面仍是这个宽度。
2. 拖 B 的表头分隔条，项目列变宽/变窄，日期区让位；表头与每一行的项目列始终对齐；今天线、段、关键日期跟着重排。
3. 双击任一分隔条恢复默认；拖动中按 Esc 取消；键盘左右键可微调。
4. 在 20px 浏览器字号、1366 与 2549 宽度下，左栏和项目列在各自最小/最大宽度下不横向溢出、不压字、不遮挡。
5. 默认外观除多出两条分隔线外不变；不产生任何接口写入。

---

## 2. 现状（实现前必须先核对的代码事实）

### 2.1 布局

- `client/src/pages/Iterations.tsx`：`<div className="it-board">` 内依次是 `<UnassignedPool/>` 与 `<IterationTimeline/>`。
- `client/src/pages/Iterations.css`：
  - `.it-board{ display:flex; gap:1.25rem; container-type:inline-size; }`
  - `.itp{ flex:0 0 17rem; }`；`@container (min-width:84rem)` → 20rem，`@container (min-width:110rem)` → 23rem（容器是 `.it-board`）。
  - `.itl{ flex:1; min-width:0; display:flex; flex-direction:column; overflow:hidden; }`
  - `.itl-scroll{ flex:1; overflow:auto; }`；`.itl-head{ position:sticky; top:0; z-index:4; }`
  - `.itl-gutter-head{ width:8.5rem; position:sticky; left:0; z-index:6; border-right:...; }`
  - `.itl-lane-name{ width:8.5rem; position:sticky; left:0; z-index:5; border-right:...; }`
  - `.itl-lane-body{ flex:1; min-width:0; position:relative; }`
  - `.itl-today-line` 的 `left` 在 TSX 里写死 `calc(8.5rem + (100% - 8.5rem) * pct)`。
  - 段摘要的显示阈值是 `@container (max-width:19rem/15rem/13rem/6rem/2rem)`，**容器是每段 `.itl-bar` 自己**（段宽；规划期已有的机制）。左栏/项目列缩放改变段的像素宽度，阈值自动跟着变；本次不要把它搬走。

### 2.2 时间表计算

`client/src/components/iterations/IterationTimeline.tsx`：

- `const GUTTER_REM = 8.5;`
- `laneWidth` 在 `useLayoutEffect` 里量：`inner.clientWidth - GUTTER_REM*rootRem`；依赖只有 `[range, rootRem, lanes.length]`——**容器宽度变化不会重算**。
- `anchorScroll()`、锚点滚动、`backToTodayVisible` 都用 `GUTTER_REM*rootRem` 算轨道宽。
- `inner.style.minWidth = max(avail, range.days*MIN_DAY_REM*rootRem) + gutter`。
- 段的 `left/width` 是相对轨道的百分比；关键日期标签避让用 `laneWidth`。
- 没有 `ResizeObserver`。

### 2.3 左栏

- `UnassignedPool.tsx` 的行是 flex：grip(1rem) + P 徽标 + 名称(flex 1, ellipsis) + 状态徽标 + 主开发(`.itp-dev` flex 0 1 5rem) + 挂接按钮（绝对定位，悬停显示）。
- 父行（`itp-group`）只有名称 + 状态徽标 + "由子项聚合"。
- `.itp` 自身不是容器，行内没有按栏宽隐藏列的规则。

### 2.4 可复用的现成写法

- 需求台列宽拖拽：`client/src/pages/Projects.tsx` 的 `ColumnGrip`（指针捕获、`clampWidth`、`localStorage` 持久化、双击复位）；CSS `.req-col-grip`（24×24 透明命中区 + 3px 视觉线）与 `body.req-col-dragging`（全局 `col-resize` + `user-select:none`）。
- 宽度消毒：`client/src/lib/reqBoardColumns.ts` 的 `sanitizeColWidths` / `clampWidth`。
- 页面拖动行时不用 body 类（页面作用域守卫要求选择器在 `.iterations-page` 下）：`.iterations-page:has(.itp-row--dragging) *{ cursor:grabbing }`。分隔条沿用这个写法，不要新增 body 类。

---

## 3. 交互设计

### 3.1 A：未排需求 ↔ 时间表

| 项 | 定稿 |
|---|---|
| 位置 | 两栏之间；板子 `gap` 改 0，由分隔条自身占 1.5rem（24px@16px，30px@20px） |
| 视觉 | 中间 2px 竖线（`--border-color`），悬停/聚焦变 `--primary`；透明命中区 1.5rem 见方 |
| 宽度单位 | rem（随浏览器字号缩放）；默认 `null` = 沿用现有 17/20/23rem 响应式 |
| 范围 | 最小 14rem；最大 `min(30rem, 板宽×45%)`；窗口缩放时钳制 |
| 持久化 | `localStorage['iterations-pool-width-v1']`，存一个数字（rem）或删除表示默认 |
| 双击 | 清除用户值 → 回到响应式默认 |
| 键盘 | ←/→ ±0.5rem；Shift+←/→ ±2rem；Home/End 到最小/最大 |
| Esc | 取消本次拖动，恢复按下时的值，不写存储 |
| 拖动时 | 时间表保持当前 `scrollLeft`（只做钳制），不跳回"今天" |
| 左栏内容 | 低于 16rem 隐藏主开发列与"由子项聚合"，名称继续省略号；挂接按钮仍悬停显示 |
| 与行拖拽 | 分隔条不在 `.itp-row` 内，按下不会启动行拖拽；行拖拽靠近边界不会改宽度 |

### 3.2 B：项目名称列 ↔ 日期区

| 项 | 定稿 |
|---|---|
| 位置 | 表头 `.itl-gutter-head` 右边缘；表身只画线（项目列右边框），不接手势 |
| 视觉 | 同 A；表头吸顶、项目列吸左，分隔条跟着吸左，层级高于月份表头 |
| 宽度单位 | rem；默认 8.5rem |
| 范围 | 最小 6.5rem；最大 `min(16rem, 时间表宽×35%)` |
| 持久化 | `localStorage['iterations-gutter-width-v1']` |
| 双击 / 键盘 / Esc | 同 A |
| 拖动时 | **保持滚动位置不变**（不补 `scrollLeft`）；日期区随列宽缩放，不跳回起点或今天。实施修正（2026-11-27）：原设计的"补 Δ"在滚动范围不足时会被钳制，形成半补偿——轨道缩放本身就会改变各日期的 x，补偿并不能让所有日期都不动 |
| 表头/行对齐 | 同一个 CSS 变量 `--itl-gutter`，表头与每行项目列宽度必须相等（±1px） |

### 3.3 共用分隔条组件

新建 `client/src/components/iterations/PaneSplitter.tsx`（页面内组件，放 `components/iterations/`，不要放 `pages/` 子目录——`verify-map` 只映射 `pages/*.tsx`）。

```ts
interface PaneSplitterProps {
  value: number;            // rem
  min: number;
  max: number;
  step?: number;            // 默认 0.5
  bigStep?: number;         // 默认 2
  label: string;            // aria-label
  onChange: (next: number) => void;
  onCommit?: (next: number) => void;  // pointerup / 键盘 / Home / End
  onReset?: () => void;     // 双击
  testId: string;
  className?: string;
}
```

行为契约：

- `role="separator"`、`aria-orientation="vertical"`、`tabIndex=0`、`aria-valuemin/max/now`（now 取 0.5 的倍数）。
- `pointerdown`（主键）→ `setPointerCapture`，记录 `startX/startValue`，加 `it-split--dragging`；`pointermove` → `clamp(startValue + (clientX-startX)/rootRem)`；`pointerup` → `onCommit`；`Esc`/`pointercancel`/`window.blur` → 取消（恢复 `startValue`，不提交）；`dblclick` → `onReset`。
- 键盘：←/→（Shift 加大步长）、Home/End；`preventDefault`；每次按键提交。
- `rootRem` 读 `document.documentElement` 的 `font-size`（测试环境 20px 也要正确）。
- 拖动期间的全局光标用页面作用域：`.iterations-page:has(.it-split--dragging) *{ cursor:col-resize!important; user-select:none!important; }`。
- 不写 CSS transition（拖动要即时）。

### 3.4 状态 × 事件矩阵（直接操作，交付前必须逐格走）

| 状态 \ 事件 | pointerdown | pointermove | pointerup | Esc | 双击 | ←/→ | Home/End | 窗口缩放 | 刷新 |
|---|---|---|---|---|---|---|---|---|---|
| 静息 | 记录起点、捕获 | — | — | — | 复位 | 微调并提交 | 到端点并提交 | 钳制显示 | 读存储 |
| 悬停 | 同上 | — | — | — | 复位 | — | — | — | — |
| 聚焦 | 同上 | — | — | — | 复位 | 微调 | 到端点 | — | — |
| 拖动中 | — | 实时改宽 | 提交并写存储 | 取消、恢复起点 | — | — | — | 继续拖动，按新上限钳制（不自动取消；失焦才取消） | — |
| 已提交 | 新起点 | — | 提交 | — | 复位 | 微调 | 到端点 | 钳制 | 保持 |
| 已复位 | 新起点 | — | 提交 | — | 无变化 | 微调 | 到端点 | 默认 | 默认 |

**重复手势行**：同一分隔条连续拖两次（中间不刷新、不保存），第二次从第一次提交的宽度继续；B 还要连续拖两次后检查表头/行仍对齐、今天线仍在正确位置、滚动位置不跳。

---

## 4. 技术设计

### 4.1 文件清单

| 文件 | 改动 |
|---|---|
| `client/src/components/iterations/PaneSplitter.tsx` | 新建：分隔条原语（A/B 共用） |
| `client/src/pages/Iterations.tsx` | 板子加 `boardRef`、池宽状态、`<PaneSplitter>`；把 `widthRem` 传给池 |
| `client/src/components/iterations/UnassignedPool.tsx` | 新增 `widthRem?: number \| null`；非空时给 `.itp` 写内联 `flexBasis` |
| `client/src/components/iterations/IterationTimeline.tsx` | 新增 `gutterRem` 状态；`GUTTER_REM` 常量改状态；加 `ResizeObserver`；不补滚动位置（见 3.2）；表头放 B 分隔条；今天线用变量 |
| `client/src/pages/Iterations.css` | 板子 `gap:0`；`.it-split*`；项目列宽度改 `var(--itl-gutter)`；左栏窄宽隐藏规则；**保留**段的 `container-type` |
| `client/src/i18n/locales/{zh-CN,en-US}/iterations.json` | `split.poolLabel`、`split.gutterLabel`、`split.resetHint` |
| `tests/unit/meta/iterations-splitters-css-contracts.test.ts` | 新建：CSS 变量/容器/命中区契约 |
| `client/src/components/iterations/__tests__/PaneSplitter.test.tsx` | 新建：原语单测 |
| `client/src/pages/__tests__/Iterations.test.tsx` | 增：A/B 集成、持久化、钳制、复位 |
| `tests/e2e/suites/features/iterations/iterations-splitters.spec.ts` | 新建：真实浏览器手势/对齐/滚动稳定 |
| `scripts/lib/verify-map.mjs` | `Iterations.e2e` 加新 spec；`jest:source-contracts` 加新契约测试 |
| `tests/e2e/.collection-floor.json` | 主档 +1（新 spec 的用例数） |
| 视觉基线 | 重录 `iterations-*` 与 `iterations-1366-*` 共 8 张 |

### 4.2 存储

- 键：`iterations-pool-width-v1`、`iterations-gutter-width-v1`；值是 JSON 数字（rem）。
- 读取消毒：非有限数/字符串/超范围 → 回默认；用 `clamp` 与当前 `min/max`。
- 写入只在提交时（pointerup/键盘/Home/End）；拖动过程不写。
- 版本号进键名；布局语义变化时 bump（参考 `req-col-widths-v5`）。

### 4.3 A 的接线

```tsx
// Iterations.tsx
const boardRef = useRef<HTMLDivElement>(null);
const [boardW, setBoardW] = useState(0);
useLayoutEffect(() => {
  const el = boardRef.current; if (!el) return;
  const update = () => setBoardW(el.clientWidth);
  update();
  if (typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(update); ro.observe(el);
  return () => ro.disconnect();
}, []);

const [poolW, setPoolW] = useStoredRem('iterations-pool-width-v1', 14, Math.min(30, boardW * 0.45 / rootRem), null);

<div className="it-board" ref={boardRef}>
  <UnassignedPool widthRem={poolW} ... />
  <PaneSplitter className="it-split it-split--pool" testId="it-split-pool"
    value={poolW ?? currentAutoWidth} min={14} max={...}
    onChange={setPoolW} onCommit={commitPool} onReset={resetPool} label={t('iterations:split.poolLabel')} />
  <IterationTimeline ... />
</div>
```

- `currentAutoWidth`：未拖过时用 `getComputedStyle`/实测的当前 flex-basis（17/20/23rem），让拖动从眼睛看到的宽度起步，而不是从 0。
- `UnassignedPool` 的 `.itp` 内联：`style={widthRem ? { flexBasis: `${widthRem}rem`, flexGrow: 0, flexShrink: 0 } : undefined}`；内联覆盖容器查询，复位后删内联回到响应式。
- 左栏内容：`.itp{ container-type:inline-size; }`；`@container (max-width:16rem){ .itp-dev,.itp-note{ display:none; } }`。注意 `.itp` 自己的 20/23rem 规则仍由外层 `.it-board` 容器决定（元素不能查询自己）。

### 4.4 B 的接线

```tsx
// IterationTimeline.tsx
const [gutter, setGutter] = useStoredRem('iterations-gutter-width-v1', 6.5, Math.min(16, scrollW * 0.35 / rootRem), 8.5);
const gutterPx = gutter * rootRem;

<section className="itl" style={{ '--itl-gutter': `${gutter}rem` } as React.CSSProperties}>
  <div className="itl-head">
    <div className="itl-gutter-head">
      {t('iterations:timeline.projectColumn')}
      <PaneSplitter className="it-split it-split--gutter" testId="it-split-gutter" ... />
    </div>
    <div className="itl-months">...</div>
  </div>
  ...
  {todayInRange && <div className="itl-today-line" style={{ left: `calc(var(--itl-gutter) + (100% - var(--itl-gutter)) * ${todayPct / 100})` }} />}
```

CSS：

```css
/* 段摘要的容器（.itl-bar 的 container-type）是既有机制，保留 */
.iterations-page .itl-gutter-head{ width:var(--itl-gutter, 8.5rem); }
.iterations-page .itl-lane-name{ width:var(--itl-gutter, 8.5rem); }
.iterations-page .it-split--gutter{ position:absolute; right:-0.75rem; top:50%; transform:translateY(-50%); width:1.5rem; height:1.5rem; z-index:7; }
```

JS 替换：

- 所有 `GUTTER_REM * rootRem` → `gutterPx`。
- `measure()`（新）：

```tsx
const measure = useCallback(() => {
  const scroll = scrollRef.current, inner = innerRef.current;
  if (!scroll || !inner) return;
  const avail = Math.max(0, scroll.clientWidth - gutterPx);
  inner.style.minWidth = `${Math.max(avail, range.days * MIN_DAY_REM * rootRem) + gutterPx}px`;
  setLaneWidth(Math.max(0, inner.clientWidth - gutterPx));
}, [gutterPx, range.days, rootRem]);

useLayoutEffect(() => {
  measure();
  const el = scrollRef.current;
  if (!el || typeof ResizeObserver === 'undefined') return;
  const ro = new ResizeObserver(measure);
  ro.observe(el);
  return () => ro.disconnect();
}, [measure]);
```

- 滚动位置：**不补偿**（实施修正，见 3.2）；只保留尺寸重算：

- `anchorScroll`、锚点滚动、`backToTodayVisible` 的依赖加 `gutter`/`gutterPx`。
- 段摘要的容器是**每段 `.itl-bar` 自己**（规划期已有的 `container-type: inline-size`）：阈值按"这一段有多宽"隐藏，左栏/项目列缩放改变段宽时自动跟着变。**不要**把它搬到 `.itl-lane-body`/`.itl`/板子（实施核对时发现原设计把最近的容器误读成了板子）。

### 4.5 兼容与回滚

- 无接口、无数据库、无审计影响；只写 `localStorage`。
- 默认 `null`/8.5rem 时外观与现在一致（多两条分隔线）；删除分隔条代码与两个存储键即可回滚。
- 旧存储键不存在，无迁移；版本号在键名里。

---

## 5. 测试详细设计

### 5.1 故障假设与最低成本会红 oracle

| # | 故障假设 | 单测/组件 | 真实浏览器 | 静态/契约 |
|---|---|---|---|---|
| H1 | 拖动不改宽或增量算错（px/rem、起始宽度） | PaneSplitter：move +120px@20px → +6rem | 拖 120px，池宽 +120px（±2px） | — |
| H2 | 松手不持久化/刷新不恢复 | 提交写 mock 存储 | 刷新后宽度不变 | 键名契约 |
| H3 | 容器变宽后时间表不重算（标签撞、回到今天错） | ResizeObserver mock → measure 被调 | 拖宽后标签不叠、`itl-back-today` 可见性正确 | 契约：`ResizeObserver` 存在 |
| H4 | 段摘要的容器被移除或搬走（摘要不再按段宽让位） | — | 窄段上摘要隐藏；拖窄时间表后同一段的摘要按新段宽让位 | 契约：`.itl-bar` 保留 `container-type: inline-size` |
| H5 | 表头与行项目列错位 | — | 表头右边缘 == 行项目列右边缘（±1px） | 契约：两处都用 `var(--itl-gutter)`，无 8.5rem 字面量 |
| H6 | 今天线位置公式未随 gutter 变 | — | 今天线 left == gutter + track×pct（±1px） | 契约：today-line 用变量 |
| H7 | 拖 B 时滚动位置跳变/图表跳回起点 | — | 拖前/后 `scrollLeft` 不变（±1），不跳 0 或今天；表头/行仍对齐 | — |
| H8 | 左栏最小宽度溢出/压字 | — | 14rem@20px：池内无横向滚动、名称省略号、按钮可点 | 契约：`.itp` 容器 + 16rem 隐藏规则 |
| H9 | 分隔条命中区 <24px / 对比度/遮挡 | — | 状态检查 + axe | 契约：1.5rem 命中区 |
| H10 | Esc/双击/键盘失效 | PaneSplitter 全覆盖 | 真实手势各一次 | — |
| H11 | 重复手势第二次从 0 开始 | — | 连续拖两次，第二次从上次宽度继续 | — |
| H12 | 按分隔条启动行拖拽，或反之 | — | 按分隔条不移动行；行拖到边界不改宽 | — |
| H13 | 窗口缩小后超上限 | clamp 单测 | 拖到最大后缩窗，宽度 ≤ 新上限 | — |
| H14 | 刷新/换字号后宽度语义错（px 当 rem） | 单测用 20px 根字号 | 20px 下重跑 H1 | — |

**停止条件**：每个 H 都有对应会红 oracle 跑绿；H3/H5/H6/H7 要做变异自证（去掉观察器/变量/滚动归零 → 对应断言必红）。

### 5.2 组件/单元测试

`PaneSplitter.test.tsx`（jsdom 需 polyfill `PointerEvent = MouseEvent`，参考 `Iterations.test.tsx` 的拖动用例）：

1. 渲染 `role=separator`、`aria-orientation=vertical`、label、valuemin/max/now。
2. 指针拖动：down(100) → move(220) → up；20px 根字号下 `onChange(6)`、`onCommit(6)`；拖动中不提交。
3. 钳制：move 超出 max/min → 边界值。
4. Esc：down → move → Esc → 恢复起点、无 commit、`dragging` 类移除。
5. pointercancel/window blur 同上。
6. 双击 → `onReset`。
7. 键盘：→ +0.5、Shift+→ +2、Home/End；每次 `onCommit`。
8. 重复手势：第一次 up 后 value 更新，第二次 down 从新 value 起步。

`Iterations.test.tsx` 增加：

- A 存在且在池与时间表之间；初始无内联 flex-basis（auto）；拖动后 `itp` 的 `style.flexBasis` 为 `${w}rem`；提交写 `localStorage`；重挂载读回；双击清空。
- B 存在于表头；拖动后 `--itl-gutter` 变化；今天线 left 用变量；`ResizeObserver` mock 触发后 `laneWidth` 重算（可通过标签避让输出或 `itl-back-today` 可见性断言）。
- 存储消毒：非法值回默认。

### 5.3 真实浏览器（Playwright）

`tests/e2e/suites/features/iterations/iterations-splitters.spec.ts`：

- 前置：API 建一个迭代（窗口覆盖今天前后各 15 天）让时间表渲染出表头/段（空态时表头不渲染）。
- 用例 1（A）：拖 `it-split-pool` +120px → 池宽 +120px（±2）；刷新后不变；双击复位；Esc 取消；键盘 → +0.5rem。
- 用例 2（B）：拖 `it-split-gutter` +60px → 表头右缘与行项目列右缘同步（±1px）；今天线 left 与公式一致（±1px）；拖前/后 `scrollLeft` 不变（±1）、不跳 0；双击复位；Esc。
- 用例 3（重复手势）：两条各连续拖两次（中间不刷新、不保存），第二次从上次宽度继续；第二次后对齐/今天线仍正确。
- 用例 4（20px/1366 边界）：根字号设 20px，A 拖到最小 14rem、B 拖到最大；池内无横向滚动、名称省略号；截图留给人工/评审。
- 用例 5（窗口缩小钳制）：拖到最大后把视口缩到 1366，宽度 ≤ 新上限。
- 登记：`verify-map` 的 `Iterations.e2e` 加该 spec；集合台账主档 +N；`check-collection` 过。

### 5.4 状态/视觉/控件盒

- 默认多两条分隔线：重录 `iterations`、`iterations-1366` 两档共 8 张基线；`verify-visual` 两档绿。
- `verify-states-many --profiles iterations,iterations-1366`：分隔条作为可交互元素过目标尺寸/对比度/遮挡（`role=separator` 不在 `enumerateState` 选择器里，但 axe target-size 会查；命中区 1.5rem 保证 ≥24px）。
- `check-control-box`：`ONLY=/iterations`；分隔条不是表单控件，主要确认左栏/时间表在 16/20/150% 下不裁。
- `lint:ui`、页面作用域、输入法（分隔条无文本输入）、缓存键（无查询变化）、`check-page-css-scope` 全绿。
- 视觉走查：20px、2549 与 1366，A/B 各最小/默认/最大三档截图，按 UI 契约的 2× 裁切看首尾字符与分隔线。

### 5.5 变异自证（交付前必做）

1. 去掉 `ResizeObserver` → H3 红（拖宽后标签/回到今天断言）。
2. 拖动 B 时把 `scrollLeft` 归零 → H7 红（滚动位置跳回起点）。
3. 把 `.itl-bar` 的 `container-type` 去掉 → H4 红（摘要不再按段宽隐藏）。
4. 把表头宽度写回 8.5rem 字面量 → H5 红（表头/行错位）。
5. 把 today-line 写回常量 → H6 红。

### 5.6 验证命令（实现后按序）

```bash
npx jest --silent client/src/components/iterations/__tests__/PaneSplitter.test.tsx client/src/pages/__tests__/Iterations.test.tsx tests/unit/meta/iterations-splitters-css-contracts.test.ts
npx tsc --noEmit
node scripts/lint-ui-css.mjs && node scripts/check-page-css-scope.mjs
node scripts/verify-states-many.mjs --profiles iterations,iterations-1366 --parallel 2
UPDATE_BASELINES=1 node scripts/verify-visual.mjs --profile iterations
UPDATE_BASELINES=1 node scripts/verify-visual.mjs --profile iterations-1366
node scripts/verify-visual.mjs --profile iterations
node scripts/verify-visual.mjs --profile iterations-1366
node scripts/check-control-box.mjs   # 或 ONLY=/iterations
npx playwright test tests/e2e/suites/features/iterations/iterations-splitters.spec.ts --config playwright.config.ts
node scripts/check-collection.mjs
node scripts/check-verify-map.mjs
node scripts/verify-tier.mjs --tier t1 --base main
```

---

## 6. 实施顺序与工作量

1. 共用 `PaneSplitter` + 单测（0.5 天）。
2. A：池宽状态/存储/左栏窄宽规则 + 时间表 `ResizeObserver` + 容器查询迁移 + 页面测试 + 浏览器用例（0.5–1 天）。
3. B：gutter 变量/公式替换/滚动位置稳定 + 测试（0.5–1 天）。
4. 基线重录、集合台账、映射、文档（0.25 天）。

合计 **1.5–2 天**（含验证）。先 A 后 B：A 先验证观察器可靠，B 再接同一套；段的既有容器查询保持不动。

---

## 7. 已定的行为（不需要再问）

- 两条都记忆、都双击复位、都支持键盘；默认值不变。
- 左栏 14–30rem，项目列 6.5–16rem；上限同时受板宽/时间表宽度百分比约束。
- B 从表头拖，表身只画线；拖动时保持日期区当前位置。
- 未拖过之前沿用现有响应式默认；拖过之后用户值优先。
- 左侧导航栏不在本次范围。

## 8. 实现时容易踩的坑（给执行模型）

- `verify-map` 只映射 `client/src/pages/*.tsx`：`PaneSplitter` 必须放 `client/src/components/iterations/`，否则提交被拦。
- 页面作用域守卫：新增 CSS 选择器全部在 `.iterations-page` 下；拖动光标用 `:has(.it-split--dragging)`，不要加 body 类。
- jsdom 没有 `PointerEvent`/`ResizeObserver`：测试里 polyfill/ mock，产品代码对 `ResizeObserver` 做 `typeof` 守卫。
- 20px 字号：`rootRem` 必须读 `document.documentElement`，不要读 `.mk-root` 或写死 16。
- 空态没有表头：B 的浏览器用例必须先建一个迭代。
- 视觉基线是"和上次一样"，不是"是对的"：重录后按 2× 裁切看分隔线两侧。
- 段摘要的容器是 `.itl-bar` 自己（规划期已有），**不要**搬到 `.itl-lane-body`/`.itl`/板子；本次只保留它。原设计把最近的容器误读成板子，实施时已核对。
- 板宽未量到前（首帧 0）用静态上限 30rem，不要用 0 去钳制；`useStoredRem` 是本方案新增的小 hook（也可直接在页面里写 useState+localStorage），键名/语义按 4.2。

## 9. 实施记录（2026-11-27）

提交：
- `57dc18f7` feat(iterations): resizable pool and project-column splitters（A/B 实现、PaneSplitter/useStoredRem、CSS 变量、ResizeObserver、i18n、页面/组件/契约测试、E2E、集合台账 293、8 张视觉基线重录）
- `8eb06a8e` fix(iterations): keep the pool group alert bar straight（并行会话的相邻改动，rebase 到本提交之上；本页基线由它重录）
- `40cd181c` test(iterations): make the splitter scroll and re-measure oracles non-vacuous（B 用例先制造滚动余量；契约钉 ResizeObserver 接线）
- 后续 docs 提交记录本节。

与设计的三处实施修正：
1. **不做 scrollLeft 补偿**：轨道缩放本身改变每个日期的 x；补差值在滚动范围不足时被钳制，形成半补偿。改为保持滚动位置不变（B 用例断言 `scrollLeft` 不变）。
2. **段摘要容器保持 `.itl-bar` 自己**：原设计把最近的容器误读成板子；实测容器链是 `.itl-bar → .it-board`，阈值本就按段宽工作。删掉了多余的 `.itl-lane-body` containment。
3. **板宽观察器依赖 isLoading**：页面先渲染加载态，板子在数据回来后才挂载；首帧 `boardRef` 为空会让板宽永远 0、左栏 45% 上限失效。effect 依赖加载态，数据到达后重新观察。

验证证据（全部在提交后的树上跑过）：
- 组件/页面/契约：PaneSplitter 8 条、页面 17 条（其中分隔条 3 条）、CSS 契约 7 条（池组间距 1 + 分隔条结构 6）、来源契约全绿。
- 真实浏览器：`iterations-splitters.spec.ts` 3 条（A 拖动/刷新持久/复位/连续两次/Esc；B 表头与行对齐、`scrollLeft` 不变、连续两次、复位；20px 下 A 最小/B 最大不溢出）；`iterations-timeline.spec.ts` 1 条；共 4 条通过（49s）。
- `iterations`、`iterations-1366` 两档状态检查（各 22 相位）0 失败；两档视觉检查 20/20（8 张基线已重录）；控件盒 `/iterations` 通过；集合台账 293 精确、映射守卫通过。
- 批次门禁 `verify-tier --tier t1 --base main` 在 `57dc18f7` 通过；并行会话的相邻修复落库后，HEAD 上重跑了受影响的组件/契约/状态/视觉/两条浏览器用例，全绿。

变异自证（逐条做过，红后已还原）：
- 去掉 `ResizeObserver` 接线 → 契约红；
- `.itl-bar` 的 `container-type` 改 normal → 契约红；
- 项目列宽度改回 `8.5rem` 字面量 → 契约红；
- 今天线改回 `8.5rem` → 页面测试红；
- `measure()` 里把 `scrollLeft` 归零 → B 浏览器用例红（60 → 0）。

已知边界：分隔条只有一条 2px 视觉线（命中区 1.5rem）；B 只能从表头拖；宽度只记在本浏览器（localStorage，键含 v1）；左侧导航栏未做。
