# I24 保存提示条透明 → 语义颜色工具类全站未生效（2026-11-23）

触发：用户截图——人员工作负载页保存后，右下角"分配已保存 / 撤销"提示框是透明的（浅色主题），问是否符合预期。
定级 A2：触及全站样式生成机制这一共享契约；同类 97 文件 / 504 处。

## 事实与影响

- 提示条（默认外观）的计算底色是 `rgba(0,0,0,0)`，双主题；失败外观同样透明、文字还是正文色（和普通提示没区别）；需求页表头"操作"列的小菜单（重置列宽 / 自适应列宽）没有底色，菜单项与下方行的图标叠字。
- 根因不在提示条：`bg-background` / `text-muted-foreground` / `bg-popover` 等 19 个语义色名 × `bg|text|border|ring|fill…` 的工具类，样式产物里一条规则都没有（0 条）。全站使用 504 处 / 97 文件，自 2025-07 迁移 shadcn（`2b0ddec4`）起从未生效。
- 大部分页面看着正常的原因：index.css / App.css / 页面样式是**未分层** CSS，压过 utilities 层，兜住了绝大多数元素；个别类还被手工补过——App.css `.text-muted`（有效）、Import.css `.text-primary`（取的是正文色，且只在访问过导入页之后才生效）、Assignments.css `.text-secondary`（同样随页面样式加载才生效）。

## 直接原因

Tailwind v4 是 CSS 优先配置：入口 `@import "tailwindcss"` 不加载 `tailwind.config.js`，其中 `theme.extend.colors` 的语义色映射从未被读取。

## 同类清单（即修复范围）

按类计数（前几位）：`text-muted-foreground` 109、`text-muted` 63（已有全局类）、`text-primary` 51、`text-secondary` 37、`text-destructive` 37、`text-foreground` 22、`bg-primary` 18、`border-destructive` 17、`bg-muted/50` 12、`bg-secondary` 11、`bg-background` 11、`bg-muted` 10……

同名令牌三套并存，取值互有出入：

| 定义处 | 形态 | 生效范围 |
|---|---|---|
| `globals.css` `:root` / `.dark` | HSL 三元组，`@layer base` | 全局（被下面两套覆盖） |
| `lib/theme-config.ts` `applyTheme` | HSL 三元组，写到 `<html>` 内联样式 | `<html>` 上是它 |
| `index.css` `[data-theme]` 令牌块 | 十六进制 | `<body>` 起是它（项目色板的事实标准） |

## 修复

1. `client/src/globals.css`：`@theme inline` 把语义色名接到 index.css 令牌——background / popover → `--bg-primary`，card → `--card-bg`，primary → `--primary`，secondary / muted / accent → `--bg-tertiary`，destructive → `--danger`，border → `--border-color`，input → `--input-border`，ring → `--primary`，各 `-foreground` → `--text-primary`（实底上的字 → `--solid-foreground`）。必须 `inline`：值写进每条工具类、按使用处解析；非 inline 的 `@theme` 会在 `:root` 上求值一次，`--primary` 在那里是三元组。
2. `client/src/index.css`：`.text-primary` / `.text-secondary` / `.text-destructive` 三个未分层类，全站唯一定义，分别取 `--primary-text` / `--text-secondary` / `--status-danger-text`——作"文字"用的前景令牌（深色主题下与作底色的 `--primary` / `--danger` 取值不同；`@theme` 一名一色表达不了）。放在 index.css（早于 App.css 与页面样式），后加载的同特异度页面规则仍然获胜，不会抢走状态色。
3. 删除 Import.css `.text-primary` / `.text-accent`（后者全站零使用）与 Assignments.css `.text-secondary`；`lint-ui-css.mjs` 工具类白名单清零、`text-destructive` 列入全局工具类；页面作用域基线去掉陈旧的 `.text-secondary`。
4. `toast.tsx`：成功外观的深色底 `green-900/20` → `green-950`（同一类问题——提示条浮在表格上，半透明会把下面的按钮和数字透上来）；失败外观的实底改走 `--status-danger-solid`（鲜色 `--danger` 在深色下配白字只有 3.76:1）。
5. `AuditLog.css`：深色主题"创建"徽标改用 `--status-success-text`。统计卡片有了实底后，原 `--success` 绿字的对比度从 5.52:1 掉到 axe 判不足 4.5（与既有 delete 徽标的处理一致，修后 8.16:1）。
6. `badge.tsx`：默认 / 危险两个实底改走项目的"实心底 + 白字"令牌（`--primary-solid` / `--status-danger-solid`），与同文件 success / warning 写法一致。语义类生效后，原来透明的实底第一次有了颜色，深色主题下白字 4.46 / 3.76:1 被视觉矩阵的 axe 报出（project-detail 深色 6 个组合）。
7. `verify-map.mjs`：`page-css-scope-baseline.json` 此前未登记（一改就 "Unmapped path"，走不了受影响验证）→ 新增 `page-css-scope` 检查并登记自测。

## 验证（实测）

- **修复前后计算样式对照**（同一脚本跑两套前端：HEAD 工作树 :3121 对工作区 :3120；22 个页面基态 + 15 个页面的浮层，各双主题）：带语义类的元素 2558 + 138 个，外观变化 216 + 22 = 238 处，其余约 91% 被未分层样式覆盖、不变。变化归类：
  - 弱化文字与表头变浅灰（`--text-muted`：浅色 #6b7280 / 深色 #b3b8c1）；
  - 仪表盘卡片取 `--card-bg` 底，左侧色条、图标圆底出现，图标带主色 / 危险色；
  - 仪表盘两条告警变红字红框；
  - 对话框说明文字变浅灰、必填星号变红；
  - 下拉触发钮的焦点环由正文色改为主色；
  - 需求页列宽菜单有了实底面板。
- **截图人眼**（修复前后各一套）：提示条 3 外观 × 2 主题、仪表盘、人员、分配、需求页对话框、列宽菜单、审计页。
- **状态检查** 9 档全过：dashboard / people / assignments / assignments-1366 / audit-log / locations / components / person-workload / projects（合计 527s，其中 projects 444s）。audit-log 深色首跑红（上面的"创建"徽标），修后 10/10。
- **受影响验证** `verify-affected --changed` 全过（156s，含 U1/U3 与 U2 隔离 strict）。
- **颜色守卫**：palette / timeline 证据已刷新（67s / 19s），`verify:colors` PASS（340 identities，0 pending）。
- **视觉矩阵**（冒烟 78s；分片全量 160 组合，243s 一轮，共两轮）：首轮像素 6 红 + axe 6 红——axe 6 个是 project-detail 深色的 Badge 危险实底（上面的第 6 项，修后清零）；像素里 dashboard 深色 2 组合是本次卡片抬升所致；**projects 4 组合（3.5–6.6%）与本次无关**——基线录于 11-22 16:53，之后 I21a/b/c（11-23 08:06–09:24）改了需求台的工具栏 / 表头 / 标签却没有重录。修 Badge 后复跑 794/800；重录 projects 与 dashboard 两档基线（113s），复跑各 20/20 PASS（112s）。
- 未跑：映射到的 5 条分配 / 导入流程 E2E——它们验证流程不验证颜色，页面样式类的删除不影响其断言；对应页面由 U1/U3/U2 与状态检查覆盖。

## 守卫

`tests/unit/meta/semantic-color-contracts.test.ts`，三层各自会红的原因不同（变异自证 4 例，各自必红）：

| 层 | 断言 | 会红的变异 |
|---|---|---|
| 编译层（机制） | 用项目自己的 postcss 配置真编译 globals.css；源码里出现过的每个语义类，产物里必须有对应规则；`.bg-background` 必须内联令牌值 | 映射块整体失效 → "no generated rule for …"；改成非 inline 的 `@theme` → 抽查红 |
| 映射层 | `@theme inline` 里每个 `--color-*` 指向的令牌，在浅 / 深两个令牌块都有定义 | `--card-bg` → `--card-bg-x` → 红（此时编译层仍绿） |
| 归属层 | 三个文字色类全站只在 index.css 定义一次，取值是前景令牌 | Import.css 再定义 `.text-primary` → 红 |

守卫限度：守不住"映射取值好不好看"（人眼与 verify-states）。

## 残余（未修）

- 变体形式（`hover:text-destructive`、`[&>svg]:text-destructive`、`text-primary/80`）取线条色而非文字色；AssignmentTable 两处 `hover:text-primary/80` 因未分层基类优先而无效。
- `<button>` 上的 `bg-primary` / `bg-destructive` / `border-input` / `text-*` 仍被 index.css 未分层元素规则压掉（主按钮呈灰色、下拉触发钮无边框）——另一族，dialog.css 注释里记过同款，本批未动。
- 深色主题下 `bg-destructive` 鲜色实底 + 白字 3.76:1（`--danger` #ef4444）、`bg-primary` 4.46:1——带白字的实底必须用 `--status-danger-solid` / `--primary-solid`（Badge 与提示条已改；`<button>` 上同类写法因被元素规则压掉而暂未显形）。
- `tailwind.config.js` 与 `lib/theme-config.ts` 仍是无人读取 / 重复的旧定义。
- 表头与说明文字变浅灰属于可见变化：若更偏好原来的深色表头，改 `--color-muted-foreground` 一行即可回去（代价是弱化文字的层级消失）。

## 同族排查（第二批；用户："还有没有同类问题？"）

机制定义：**样式写了，但运行时不产生效果**。四种扫描，均带自证（注入一个必然无效的名字 / 类名必被报，已知有效的必不报）：

| 扫描 | 结果 |
|---|---|
| ① 静态：引用的每个变量在源码里有没有定义 | 16 个名字从未定义（`--primary-light`、`--primary-rgb`、`--text-disabled`、`--info-bg`、`--color-error`…；其中 `--b-fs-caption` 带 12px 兜底值） |
| ② 运行时：22 个页面 + 浮层里每个元素的每个类名，有没有任何规则引用 | 颜色类工具类 0 个无规则；另有提示条 / 对话框的进出场动画类（`data-[state=open]:animate-in` 等）无规则 |
| ③ 静态：源码里的颜色类工具类，"生成了规则"或"项目样式表定义了类"至少占一头 | 只剩 KPICard.tsx（无人引用）里的 `bg-success` 等状态类；`text-tertiary` 等 4 条是 `var(--text-tertiary)` 的误报 |
| ④ 运行时真值：把被引用的变量在页面上求值 | 19 个名字在 `<body>` 上解析不出可用值——其中 `--focus-ring-color`、`--info`、`--secondary` 是"有定义但不是颜色"（HSL 三段数值，没套 `hsl()`） |

修复（提交见台账行）：

| 修法 | 位置 |
|---|---|
| 补定义 `--primary-light: var(--badge-primary-bg)`（双主题） | 生命周期气泡当前行（App.css）、阶段模板"添加阶段"悬停、导出卡片顶条、需求报表场景条 |
| 补定义 `--text-disabled: var(--text-muted)`（双主题） | 禁用页签文字、审计页禁用按钮 |
| `--focus-ring-color: var(--primary)` → `var(--primary-text)`（design-system.css `:root`） | 全站键盘焦点环 |
| `rgba(var(--primary-rgb), a)` → `color-mix(in srgb, var(--primary) a%, transparent)` ×6；斑马纹同理 | 导入页选择框 / 复选框聚焦光晕、帮助卡渐变、分配页行内编辑光晕、enhanced-table（无使用方） |
| 审计页：`--info-bg` / `--info` → `--status-info-soft` / `--status-info-text`；`--text-on-primary` → `--solid-foreground`；`--secondary` / `--text-on-secondary` / `--secondary-hover` → `--bg-secondary` / `--text-primary` / `--bg-tertiary`；主按钮底色用 `--primary-solid` | AuditLog.css |
| 地点页：`--color-error` → `--status-danger-text`；`--color-primary` / `--color-primary-dark` → `--primary-solid` / `--primary-hover` | Locations.css |
| `--danger-color` → `--status-danger-border`；`--gray-100` → `--bg-tertiary`；`--border-primary` → `--border-color` | App.css、Assignments.css、ProjectDemandChart.tsx |
| `var(--b-fs-caption, 12px)` → `var(--text-xs)`（原本有兜底值，无可见变化） | IntakeInbox.css、QuickCaptureDialog.css |

两个容易踩的求值点（详见 EXP-031）：
- 同名变量在 `<html>` 与 `<body>` 上可以是两种值。`lib/theme-config.ts` 用内联样式把 `--primary` 等写在 `<html>` 上（HSL 三段数值），index.css 的 `[data-theme]` 块到 `<body>` 才重新定义成十六进制。所以只挂在 `:root` 的别名 `--a: var(--primary)` 求出来的是一串数值；写在 `:root, [data-theme]` 块里的别名没事。`@theme inline` 生成的 `--color-*` 也只挂在 `<html>` 上。
- 这种声明浏览器不报错，也不回退到低优先级规则，而是让该属性变成初始值：更高特异度规则里一句无效的 `box-shadow`，会把全局 `input:focus` 的光晕一起吃掉。

守卫：`scripts/check-css-vars.mjs`（EXP-031）。R1 未定义 / R2 颜色属性里直接引用在 `<body>` 上不是颜色的变量 / R3 只挂在 `:root` 的别名指向 `<html>` 上的三元组名字。R1 有只降不升基线（`scripts/lib/css-vars-baseline.json`，3 条：StatCard 无使用方的紫 / 粉变体 ×2、需求台 `--req-spacer` 带 1fr 兜底的占位）；R2 / R3 无基线。接线：pre-commit、verify-affected（client/src 任意源文件变更即选）、工具自测登记。变异自证：自测注入 R1×2 / R2×4 / R3×2 必红、干净样本 8 组必绿；真实文件上还原三处原缺陷各自必红（焦点环别名 → R3 + 两处消费方 R2）。

验证（实测）：键盘 Tab 走查人员 / 审计 / 地点三页 × 双主题，"既无轮廓也无阴影"的焦点元素从 4 个降到 0；状态矩阵 40/40（447s，3 并行）；视觉冒烟 20/20 + 矩阵 800/800（116s + 242s）；`verify-affected --changed` 全过（88s，含 U1/U3 与 U2 strict）；`verify:colors` 证据刷新后 PASS（65s + 20s）。截图（双主题）：审计页"更新"徽标变蓝、地点页"添加地点"变主色按钮、生命周期气泡当前行有淡紫底、人员姓名链接的键盘焦点环。

未动（已向用户说明）：
- 弹层进出场动画类同样从未生成（提示条 / 对话框 / 下拉直接出现与消失）。加动画是可见的行为变化，等用户表态。
- KPICard.tsx（无人引用）的状态类、StatCard 紫 / 粉变体（无人引用）——死代码，进基线。
- `<input>` / `<a>` 上的工具类被未分层元素规则压掉（输入框只差 6px 与 8px 圆角，不动；`<button>` 见第三批）。

## 第三批（台账残余：`<button>` 上的样式被全局元素规则压掉；用户："继续领取台账"）

范围（实测：22 个页面 + 浮层，把带工具类的按钮 / 链接 / 输入框原位克隆成 `<div>` 对比计算样式，自证：无工具类的按钮不产生记录、带 `px-3` 的按钮必报内边距）：

- 共享按钮 `ui/button.tsx`（22 个文件、43 处：主按钮 15 / 描边 27 / 危险 1）：`bg-blue-600` / `text-white` / `border-2` / `hover:*` 全被 index.css 未分层的 `button{}` 压掉——对话框里"取消"与"创建项目"的计算样式完全相同（灰底、深字、透明描边）。
- `SelectTrigger`（62 处）：`border-input` / `bg-background` / `px-3 py-2` / `text-sm` / `rounded-md` 同样被压掉，渲染成灰底、无边框、16px 字的按钮，和同一行白底描边的输入框对不上。
- 其余命中都是假阳性（克隆成 div 后宽度 / 焦点态天然不同）。

修法（UI 生成契约的"自定义控件先查全局元素规则并显式重置"，各收敛到一处）：

- 新增 `ui/button.css`：`.ui-btn.ui-btn--{variant}` 用项目令牌写底色 / 文字色 / 描边 / 内边距 / 圆角 / 字号；选择器 (0,2,0) 高于 `button:hover` (0,1,1)，不用 !important。几何对齐页面级 `.btn`：40px、14px/500、内边距 8px 16px、圆角 6px；实心底配白字用 solid 令牌。`button.tsx` 只留布局 / 过渡 / 焦点环工具类，variant / size 同时落到 `data-variant` / `data-size`。
- 新增 `ui/select.css`：`.ui-select-trigger` 重置成与原生输入框一致（`--input-bg` / `--input-border` / 6px / 内边距 0 12px / 14px / 40px；占位用弱化色；焦点态同 `input:focus`）。
- 修后实测（双主题）：对话框"创建项目"与页面主按钮逐项一致（#4f46e5 / 白字 / 14px 500 / 8px 16px / 6px / 40px）；"取消"白底描边；下拉触发钮与同行输入框同底同描边。既有 `.dialog-*` 按钮类带 !important，不受影响。

守卫 `tests/unit/meta/ui-primitives-css-contracts.test.ts`：① 元素规则 `button{}` 的属性集合 ⊆ 原语基础规则重置的属性集合（cursor / transition 等沿用全局默认的除外）；② 每个 variant 有 `.ui-btn.ui-btn--x` 规则且写了底色 / 文字色 / 描边色；③ 组件确实挂了类、引了样式，样式未分层、无 !important。变异：组件不挂 `ui-btn` → 红；主按钮规则去掉底色 → 红；给全局 `button{}` 加 `letter-spacing` → 两个原语同时红。接线：新增 `jest:css-contracts`（client/src 下任一 .css、`ui/button.tsx`、`ui/select.tsx`、`theme-config.ts`、`tailwind.config.js` 变更即选），顺带把读源文件的两份既有契约（需求台、语义色）接上——它们此前 `--findRelatedTests` 选不中。

### 同批顺带修：「新增需求」对话框两个下拉为空（功能缺陷）

- 现象：需求页"新增需求"（工具栏与空态两个入口）打开的对话框里，必填的"项目类型"与"项目负责人"下拉都是空的——实测展开后 0 个选项，面板只有 10px 高。从这个入口建不了需求。
- 原因：两个过滤沿用 2025-07 的旧口径。类型只留 `parent_id !== null` 的子类型，而现有数据模型里需求直接挂在顶级类型上（开发库 48 条需求的 `project_type_id` 全部指向 4 个顶级类型，子类型是另一个字段）；负责人按"角色名含 manager / owner / lead"筛，而人员列表接口不返回 `roles`（只有 `primary_role_name`），角色名也是中文。
- 修：类型列全部；负责人列全部人员，文案用主角色名（原先人人都显示"(无职位)"）。
- 守卫：`ProjectModal.test.tsx` 两条（键盘展开 Radix Select 断言选项）；还原旧过滤 → 两条必红。
- 顺带：`tests/e2e/suites/ui/modal-background-tests.spec.ts` 的"Create Project Modal"用例还按旧文案 "New Project" 找入口（I21c 已把文案统一成 "New requirement"），自 I21c 起一直红；改用入口的稳定类名 `.board-primary-btn`，15/15 过。

验证（实测）：状态矩阵 40/40（446s，3 并行）；视觉冒烟 20/20 + 全量 794/800——6 个像素差都在 `scenarios-rich` 的 create / merge-confirm 状态（按钮有了主次与危险色），逐张看过后重录该档基线，复跑 20/20；`verify-affected --changed` 全过（211s，含 U1/U3、U2 strict 与新接入的静态契约）；流程用例：redline core + modal-background 共 36 条，先 21 过 1 红（上面那条陈旧选择器），修后 15/15。

### 新发现（已登记台账，未动）

- **I25 容量报表**：趋势图"下月 / 三个月后"两点按 +2% / +5% 假设硬算（`ReportsTabContent.tsx:282-285`）；"峰值月份"汇总卡写死 N/A（`:857`）。需求报表那条已改成只用真实时间线（U10），容量这条没有。需裁决：容量趋势该展示什么。
- **I26 按"角色名含 manager / owner / lead"或 `is_supervisor` 筛人的同族**：`ProjectNew.tsx:200-211`、`PersonNew.tsx:165`、`PersonModal.tsx:224`（人员表单的"上级"下拉）。人员列表接口不返回 `roles` / `is_supervisor`，这些过滤在当前数据下同样筛不出人（静态判断，领取时实测）。
- 需求页"新增需求"对话框在 1600×900 下高 810px，底部按钮在可视区之外，要在对话框内滚动才看得到（空态入口同样）。
- 直接写 `<button>` 并靠颜色工具类上色的 18 个文件（同步 / GitHub 相关面板为主）不在本批：它们不在主页面的已渲染状态里，留待触及时改用共享 `<Button>`。
