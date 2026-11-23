# 需求台 board 页 UI 评审详卡（I21 系列）

> 2026-11-22 自 `ledger.md` 热账拆出：热账行只留"结论+指针"保可读性，完整问题卡在本文件。
> 基线提交 `9a89986f`；认领入口仍是 ledger.md（I21a / I21b / I21c 三行待处理）。
> 用户 2026-11-22 已接受默认包，本卡裁决冻结，无需再逐条确认。

## 1. 评审事实与限制

- **结论**：阻塞（P0 0 / P1 3 / P2 8 / NIT 3）。机器门禁全绿，但 3 个 P1 均不在现有守卫切面——守卫盲区本身入账（见 §3-⑩、§6）。
- **材料**：用户截图 2026-11-22 16:23，≈2547 CSS 宽、浅色 zh-CN，35 项需求 / 11 AR / 待裁决 6 / 待配人 18 / 有冲突 13 / 排期逾期 3。
- **覆盖**：独立盲评 5 组视口×语言×主题；`verify-states` projects profile **127/127 全绿**（双主题悬停/聚焦/对比度/遮挡/越界/贴锚）。

### judged 三节

| 节 | 通过 | 命中（对应问题） | N/A |
|---|---|---|---|
| §交互与状态 IX-1..IX-7 | IX-1（IME 守卫在位）、IX-6（加载/失败/空态）、IX-7（重复手势实测：列宽拖两次 52→82→112、筛选 chip 连点、SR 折叠连点） | IX-4→F-14（截断仅 title）、IX-5→F-01（只读格吞估算） | IX-2（本页无多字段提交表单；行内错误归 F-03）、IX-3（路由焦点归详情路由，本页未测） |
| §数据可视化 DV-1..DV-8 | DV-2/4/6/7 | DV-8→F-10（缺字段计数显 0） | DV-1/3/5（本页无图表/坐标轴/泳道） |
| §界面文案 CP-1..CP-4 | CP-1、CP-4 | CP-2→F-03（数字静默改写无提示）、CP-3→F-12（空态无动作） | — |

### 已验证勿重复修

- states 127/127（双主题悬停/聚焦/对比度/遮挡/越界/贴锚）；
- IX-7 重复手势（列宽拖两次/筛选 chip 连点/SR 折叠连点）；
- IX-1 IME 守卫（编号/版本/规模/人力/视图命名 Enter 均判 isImeComposing）；
- 加载骨架/失败重试/筛选空态（`9a89986f` 本批交付，IX-6/DV-6 判通过）。

### 证据缺口

1. 截图 35/13 场景未在评审 fixture（34 行/0 冲突/0 逾期）复现——冲突行级形态靠代码+截图举证；做实需用户提供截图对应场景/参考日。
2. board-feed 是否恒给 `has_conflict`/`is_overdue` 待服务端确认；不保证则 F-10 先上"未知"态。
3. 截图 5 行橙左边条但无告警 chip，与"同数组同源渲染"的代码矛盾——需在用户场景复现判定（裁切还是不同构建）。
4. 优先级表头"优…"疑 `req-col-widths-v5` 本地持久化窄宽（截图名称列亦窄于 640 上限）——双击手柄重置复验；默认 52px zh 仍紧、en "Priority" 更宽。

### 未覆盖（下轮复核范围）

弹窗/气泡/侧栏内部完整走查；board-feed 失败重试路径；>200 行与滚动中编辑；深色观感（本轮只做硬失败抽样）；en 视觉（只核表头/宽度）；1366 键盘顺序；输入法真实组合态；后端冲突明细。

## 2. 裁决（用户 2026-11-22 接受默认包）

- **F-04** = 最小行内徽章 + 侧栏风险区，**不新增列**（布尔先行；"谁超载/超多少"待服务端补字段）。
- **F-08** = 密集格去首字头像、换 6px Okabe-Ito 色点。
- **F-11** = 键盘止血版；完整网格化延后另立项。
- **本批不动**：默认列集、行点击行为、en 列名（"Staffing" 随实名投入格改完复看）。
- **明确不做**：换主题、整页重设计、后端计算改动。
- 出口：I21a 关 3×P1 → 评审转"通过"；I21b 交付已接受可视信号 → 交付完成；I21c 打磨（P2/NIT 随批不单独阻塞）。

## 3. I21a 第一批：正确性/可达性修复（阻塞）

**完成块（2026-11-23，`051d1beb`；颜色证据 `aa41034d`）**

| 项 | 结果 | 证据 / 变异 |
|---|---|---|
| ① F-03 数字静默改写 | 严格解析（只收十进制整数/小数）；`1,5`/`12k`/`abc` 保持编辑面 + `role=alert` 行内错误、不发 mutation；`1.5` 正常保存 | 组件测试；变异=恢复 parseFloat → 红（实测 F-01/F-03 各 1 条红） |
| ② F-01 未派人估算 | 有估算未派 → 值 + "未派"标记；无估算仍 "—" | 组件测试；变异=退回仅 person 分支 → 红 |
| ③ F-02 筛选可访问名 | 六个筛选 + 个人视图 select + 重置按钮全部 aria-label | DOM 全量断言（七个 select 逐个非空） |
| ④ F-09 已排序胶囊 | `--primary-light` 全库未定义（computed 透明）→ 改绑已定义的 `--status-info-soft`/`--status-info-text`（双主题） | 静态 CSS 契约（变异=改回 `--primary-light` → 红）+ states projects 155/155 |
| ⑤ F-10 未知计数 | `has_conflict`/`is_overdue` 任一缺失 → chip 显 "—" + `data-unknown` + title"数据不可用"；字段齐全才显计数 | 组件测试（缺字段断言 "—"，补齐后计数为 1） |
| ⑥ F-05 手柄命中 | 透明命中区 24×24（`right:-12px`、`top:50%` 居中），视觉线仍 3px | 静态 CSS 契约（变异=10px → 红）；浏览器对齐脚本覆盖布局 |
| ⑦ 计数文案 | zh"共 35 项需求 + 11 个 AR" / en"35 requirements + 11 AR"（"含"删除） | 组件测试字符串断言 |
| ⑧ 实名投入承接 | 格子 title = `姓名 · pct% · 起→止 · 编辑提示`；侧栏 = `姓名 · pct% · 起→止`（1366 隐藏列时侧栏是唯一路径） | 组件测试（title 含 100%/起止；侧栏含 100%） |
| ⑨ 优先级表头 | 52→56px，该列左右各 2px（en "Priority" 文本 50px：56-8=48 截断；改后 56-4=52 通过） | alignment 新增文本 Range 切片（不用 scrollWidth）+ en-US 1366/1600 两例；修前 `50>48` 红 → 修后 12/12 绿 |
| ⑩ 守卫接线 | 组件测试（F-01/F-03/F-02/F-10）、静态 CSS 契约（F-05/F-09，各自变异红）、表头文本 Range（红→绿） | client 103 suites/1813 tests；verify:affected（含 i18n parity）；lint:ui；tsc；pre-commit |

残留：F-05 未新增 states 的 pointerdown-only 枚举切片，以"静态 CSS 契约 + 浏览器 alignment"替代（已在台账留痕）；深色/en 的视觉全量未跑（states projects 双主题已过，en 只核了表头宽度）。

范围与逐项卡（位置 / 现象 / 修复目标 / 验收）：

### ① F-03 数字行内编辑静默改写（P1）

- 位置：`client/src/components/boards/BoardCells.tsx:59-75、120-136`。
- 现象/复现：`parseFloat` 解析——`1,5` → 存 1、`12k` → 存 12；`abc` → NaN 时直接关编辑面，无提示不提交。
- 修复目标：严格校验（Number，或逗号小数归一后接受）；非法输入保持编辑面 + 行内错误，不提交。
- 验收：组件测试 `1,5`/`abc`/`12k` 均不发 mutation、显示错误、原值不变；`1.5` 正常保存。

### ② F-01 未派人估算不可见（P1）

- 位置：`BoardCells.tsx:343-357`（RoleCell 仅"已派人"分支渲染人月）；`client/src/lib/taskViews.ts:38-43`（待配人谓词恰计 `de.se>0 && !se_assignment` 的行）。
- 现象：点"待配人 18"，SE/MDE 格显示"—"，与"无估算"同符号。
- 修复目标：未派人仍显示估算值 + 显式"未派"标记；派人与工作量编辑仍走气泡。
- 验收：`de.se=1.1, se_assignment=null` → 格内含 `1.1` 且有未派标记；`de.se=null` → "—"；待配人筛选结果每行可读估算。

### ③ F-02 六个筛选 select 无可访问名称（P1）

- 位置：`client/src/pages/Projects.tsx:1034-1092`（状态/标签/组件/子类型/版本/交付计划）；同页 1197 行 col-preset-select 有 `aria-label` 反证。
- 现象：读屏听到连续"组合框"，无从筛选。
- 修复目标：补可访问名称（重置按钮一并核对）。
- 验收：axe/Playwright 断言 `.projects-toolbar select` 全部非空名称、`select-name` 零违例。

### ④ F-09 "已排序"胶囊背景透明

- 位置：`client/src/App.css:1095`（scheduled 双主题 computed background `rgba(0,0,0,0)`，其余 7 态有软底）。
- 修复目标：绑双主题有效软底令牌。
- 验收：8 个 `.lifecycle-state-badge--*` 双主题 background alpha>0；改回透明必红。

### ⑤ F-10 未知计数不得显 0（UI 半边）

- 位置：`taskViews.ts:44-49`（`=== true`）；EXP-005 同族第 2 次，按"同族≥2 提议升级 GUARD"。
- 修复目标：缺字段 chip 显"—/数据不可用"；服务端字段恒在确认另行。
- 验收：fixture 行 `has_conflict: undefined` → chip 非 0。

### ⑥ F-05 列宽手柄命中区 10×13

- 位置：`App.css:2335-2341` + `Projects.tsx:157-165`（span onPointerDown，pointer-only）。
- 修复目标：透明命中区 ≥24×24，视觉线保持 3px。
- 验收：rect ≥24×24；states 新增 pointerdown-only 控件枚举切片，缩回 10px 必红。

### ⑦ 计数文案口径

- 位置：`Projects.tsx:1011-1019`（countSummaryWithAr：count=trees.length 顶层、ar=子项，实际 46 行）。
- 现象：zh"共 35 项需求 · 含 11 个 AR"的"含"事实错误。
- 修复目标："35 项需求 + 11 个 AR"（en 同步）。
- 验收：字符串断言。

### ⑧ 实名投入百分比承接

- 位置：`BoardCells.tsx` PrimaryDevCell 渲染 `姓名 · pct%`，但 `App.css:1567-1581` `.req-primary{overflow:hidden}` + 1582 `.req-primary-person{flex:none}` + 96px 列宽把 `%` 裁掉（截图"张 张前端 · 31"）；`RowDetailDrawer.tsx:46-47` 侧栏只显"姓名 → 结束日"（无 pct、无起始日），而 en colHints.primary 承诺 "window in the row details"。
- 影响：1366 紧凑档藏 primary 列（reqBoardColumns TIER_HIDDEN.compact）侧栏成唯一路径——该宽度下投入比例全页不可见。
- 修复目标：侧栏补 `姓名·31%·起止` + 格子 title 补全值（**不加宽**，1600 列预算仅余 6px）。
- 验收：1366 侧栏含百分比；title 含全值。

### ⑨ 优先级表头复验

- 位置：reqBoardColumns REQ_COLUMNS.priority def 52 + App.css 表头 padding-right 8 + grip right:-5 宽 10。
- 步骤：先双击手柄重置复验（疑本地持久化窄宽）；默认也截则 zh 52→56（中档 1292+4=1296≤1298、紧凑 1052+4=1056≤1066）+ en 短标签（"Priority" 49px 需更宽或换短词）。
- **判截断必须用文本 Range——表头 scrollWidth 恒 +5px 是 grip 右溢假阳性（EXP-016 教训）**。

### ⑩ 守卫随批接线 + 变异自证

未派人估算可见（退回仅 person 分支渲染必红）、数字输入不静默（恢复 parseFloat 必红）、筛选有可访问名称（删一个 aria-label → axe 红）、纯 pointer 控件命中 ≥24、未知计数不显 0、表头文本不省略（文本 Range）；批末 T1。

## 4. I21b 第二批：解释面/一致性（交付完成线）

**完成块（2026-11-23，`79aab4bf`；颜色证据 `7e27181c`）**

| 项 | 结果 | 证据 / 变异 |
|---|---|---|
| ① F-04 行级风险信号 | 冲突/逾期在状态格内各给 16px 图标（AlertTriangle / Clock，`role=img` + title/aria-label）；侧栏新增"风险"区（布尔先行，无 who/how much）；名称格不被挤占（旧文本徽章会顶掉 AR 按钮，states 实测硬裁切） | 组件测试（筛选后冲突行有图标；侧栏风险区文本）；states 双主题 103/103 |
| ② F-08 首字头像 | 密集格改 6px Okabe-Ito 色点；人名不再重复首字，宽度让给 %/人月 | 组件测试（`.req-person-dot` 存在、`.req-avatar` 不在密集格）；CSS 契约（变异 5px 红） |
| ③ 侧栏同口径 | priority 用表格的 `P{level}·{rank}`；release/iteration/primary 空值词与表格一致；SR 行补子行聚合（SE Σ、MDE Σ、迭代名+窗口、主投入人数） | 组件测试（Alpha 侧栏：表格优先级文本、Σ1.5/Σ0.8、1 primary dev、两个迭代名） |
| ④ 任务视图说明 | 可见"任务视图（计数可重叠）"标签；风险两项前加分隔线 | 组件测试（标签文本 + `.task-views-sep`） |
| ⑤ F-06 列宽键盘入口 | 表头 actions 格新增 Radix 菜单（重置列宽 / 自适应列宽）；自适应按渲染行内容宽取值并夹 min/max；触发器 24×24 | 组件测试（打开菜单→重置后 localStorage 清空；Radix 按钮即键盘可达）；实现自适应但未加专项断言 |
| ⑥ F-07 同排等高 | 个人视图 select/按钮/命名框统一 32；工具栏搜索输入 40 与 select 同高 | 静态 CSS 契约（变异 26/5px 红）；states 同排等高切片 103/103 |

**守卫修复（本批实证）**：states 发现式点击原先缓存 (x,y)；布局变化后"未投入格"的坐标落到批量删除钮，触发 2 次被隔离的 `POST /api/projects/batch-delete`，只读走查红。改为每次点击前按类名族重新定位 + 落点破坏性文案二次校验；修复后 states projects 103/103、零业务写请求，`--selftest` 12/12。**布局类批次必须重跑 states**。

验证：client 103 suites / 1818 tests；board alignment 12/12（含 en-US 文本 Range）；states projects 103/103（双主题、零写）；颜色证据已 refresh。残留：F-04 的"谁超载/超多少"待服务端字段；F-06 自适应无专项断言；states 检查条数随开发库数据/触发器而变（零失败为准）。

### ① F-04 冲突/逾期行级信号（已裁决最小形态）

- 位置：`taskViews.ts:44-49`（仅筛选谓词）；行类无 conflict/overdue（`Projects.tsx:1295-1400`）；侧栏无风险区。截图橙左边条是 lifecycle 告警非冲突。
- 现象：点"有冲突 13"后 13 行无原因，需 13 次开详情。
- 修复目标：行内最小徽章（名称/状态附近、不加列）+ 侧栏风险区；布尔先行。
- 验收：冲突 fixture（真实场景或合成布尔行）筛选后每行有可见信号、侧栏有风险区；做实需用户场景/参考日。

### ② F-08 首字头像（已裁决换色点）

- 位置：`BoardCells.tsx:88-100、348-352`。
- 现象：Avatar 首字与姓名首字重复（"沈沈设计/张张前端"）且占 78/96px 格约 20px，挤掉 %/人月。
- 修复目标：密集格去首字、换 6px Okabe-Ito 色点（与 §3-⑧ 联动）。
- 验收：截图复验无重复字 + 百分比/人月可读。

### ③ 侧栏与表格同口径

- 位置：`RowDetailDrawer.tsx:119`（`{row.priority ?? '—'}` 裸数字 2，表格是 P2·9；rank 在 Projects.tsx priorityRanks 未传侧栏）；空值词侧栏统一"—" vs 表格"未排/未排迭代/未投入"；SR 组行侧栏缺迭代窗口/SE·MDE Σ/主投入人数聚合（childRows 已入参可就地算）。
- 修复目标：共享 formatter + 补聚合。
- 验收：同字段表格/侧栏同格式。

### ④ 任务视图分组与可重叠说明

- 位置：`Projects.tsx:1193-1244`。
- 现象：chip 计数行级可重叠（6+7+18+13+3+6+11=64 与"共 35"并列易读成互斥分区）；groupLabel"任务视图"仅 aria-label 不可见；风险两项与待办混排。
- 修复目标：可见"任务视图（计数可重叠）"标签 + 风险两项分隔。
- 验收：DOM 断言。

### ⑤ F-06 列宽键盘入口

- 位置：`Projects.tsx:109-165`（ColumnGrip 无 tabIndex/role、仅 pointer）。
- 修复目标：表头 Radix 菜单"重置/自适应列宽"（复用原语，键盘免费）。
- 验收：键盘脚本不碰指针可重置列宽。

### ⑥ F-07 同排等高

- 位置：`Projects.tsx:1193-1244` + `App.css:2133-2135`（个人视图行 26/32 混排）；工具栏搜索输入 38 vs 其余 40。
- 修复目标：个人视图行统一 32（用户偏好 26 可改）。
- 验收：同排交互元素 rect 高差 ≤2px，注入混高必红。

守卫：同排等高嵌套组切片、侧栏/表格同格式断言、冲突筛选行可见原因。交付前焦点复核。

## 5. I21c 第三批：键盘止血 + 打磨（不阻塞"通过"）

**完成块（2026-11-23，`ce11e56c`；颜色证据 `06c78a05`）**

| 项 | 结果 | 证据 / 变异 |
|---|---|---|
| ① F-11 键盘止血 | 每行 Tab 停点 = checkbox + 名称（普通/子行，Enter/Space 开侧栏）或 SR 展开钮 + 3 个行操作 = ≤5；全部格子编辑器（KLOC/人力/版本/角色/主投入/迭代/优先级/标签/组件/编号/AR 新增）、生命周期徽章/推进钮、告警 chip 均 `tabIndex=-1`；指针与气泡行为不变 | 组件测试遍历每行可聚焦元素 ≤5；名称 Enter 打开侧栏；IME 守卫过 |
| ② F-12 空态动作 | 全局空态内新增"新增需求"按钮，直接开新建弹窗 | 组件测试（空数据 → `.requirements-empty-add` → 弹窗） |
| ③ F-13 SR 分布单位 | 每个分布项 title = "N 项 · 状态"（en "N item(s) · state"） | 文案键 + 现有 SR 渲染测试 |
| ④ F-14 名称截断 | 名称本身是键盘入口（Enter/Space 开行详情），不再只有 title | 同 ① 的键盘用例 |
| ⑤ 打磨 | KLOC/人力列右对齐 + tabular-nums；行内图标按钮补 aria-label；en 主投入列 "Staffing"→"Lead dev"；看板新建按钮文案统一"新增需求" | 静态 CSS 契约（数字对齐）+ 行操作 aria-label 断言 + 表头测试 |

验证：client 103 suites / 1822 tests；states projects 159/159（双主题、零业务写）；board alignment 12/12；IME Enter 守卫通过；颜色证据已 refresh。残留：每行 ≤5 是 DOM tabindex 断言（jsdom 无真实 Tab 序列），浏览器端未加键盘脚本；"项目/需求"术语只在看板内统一（全局 ProjectModal/其他页面仍用"项目"，属产品级改名）；完整网格化 roving 仍另立项。

### ① F-11 键盘止血（已裁决先止血）

- 位置：`Projects.tsx:1301-1626`（单行 14–16 Tab 停点；34 顶层+11 AR ≈500+，无 grid/roving）。
- 修复目标：每行只留 checkbox/名称/行操作入 Tab，其余经行详情/编辑入口（侧栏已键盘可达）；完整网格化另立项。
- 验收：每行停点 ≤5；键盘可从行进详情/编辑。

### ② 三件 NIT

- F-12 全局空态无就地动作（`Projects.tsx:1646-1665`——空态块内加"新增项目"）；
- F-13 SR 分布"2·待排序"无单位/title（`Projects.tsx:1456-1471`——加"项"或 title）；
- F-14 名称截断仅 title（`Projects.tsx:1317/1426/1571`——行详情已承接全文，名称至少给键盘可达入口）。

### ③ 打磨

数字列右对齐 + tabular-nums（`App.css:2937` 表头 `.col-r` 已右对齐、行格左对齐不一致）；行内图标按钮补 aria-label（现仅 title）；术语收敛（快速录入/新增项目、项目/需求）；en 列名复看（"Staffing" 宽于 Primary Dev，候选 Primary / Lead dev）。

### ④ 里程碑

T2 按既有 t2-* tag 阈值机械触发，本批不主动跑。

## 6. 复核触发

I21a 关闭 → P1 切片复核；I21b 关闭 → 可视信号复核；里程碑 T2 按既有触发；改默认列集/行点击/board-feed 字段契约 → 整页重新评审。

## 7. 经验候选（未写 experiences.md，待用户批准）

- EXP-NEW-1 未派人估算吞值（unassigned-estimate × render-branch → GUARD，F-01）；
- EXP-NEW-2 数字输入静默改写（numeric-input × silent-coercion → GUARD，F-03）；
- EXP-NEW-3 状态徽章令牌解析为透明（state-badge × token-resolution → GUARD，F-09）；
- EXP-NEW-4 同排嵌套控件高度分层（same-row-height × nested-group → GUARD，F-07）；
- EXP-NEW-5 表头截断假阳性（truncation-detect × absolute-grip，scrollWidth 恒 +5px → 工具修正：文本 Range）；
- EXP-005 同族第 2 次（计数缺失显 0），提议升级 GUARD。
