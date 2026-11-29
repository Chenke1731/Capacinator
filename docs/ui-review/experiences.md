# UI 评审经验库（experiences）

> 规则：每条经验都必须能追溯到一次事故或一次裁决；`GUARD` 必须附断言草案与变异自证；
> `enforced` 后必须删除对应人工检查项（禁止人机双源）。
> 本文件由 `npm run verify:ui-review` 校验完整性；新增条目走 patch diff 审批，评审员不得直接修改。

```yaml exp
id: EXP-001
source: incident/2026-11-10-capture-btn-hover-clip
class: 几何贴边×悬停位移
mechanism_slice: hover-geometry × ancestor-boundary
disposition: GUARD
guard: proposed — 两级判定：hover 后 rect 距最近滚动容器边界顶边 <4px 即 FAIL（硬底线）；4px ≤ gap < --page-top-gap 记契约漂移 WARN；同排控件高度差 >2px 记 WARN（等高/中线裁决未编号，不用"必须相等"）
verification: 部分落地 — verify:states checkHoverGeometry（hover-crosses-container-top，<4px）自 9e5a934 常驻并含注入自证；target-top-gap-token/elementFromPoint 命中/row-height 2px 容差三断言在 collect-ui-evidence 2026-11-10.3（29 checks），--inject hover-lift 变异红；迁常驻 profile 时须与 ui-state-audit 抽共享 helper，防双源漂移
status: candidate
checklist_item: 悬停位移是否越界（人工项；守卫上线后删除）
note: 录入按钮顶边与 tab 栏零间距(100/100)、44 vs 40 高度族、hover translateY(-1px)+阴影越界，视觉呈“顶部被截断”。2026-11-10 evidence bundle 三轮盲评同族第 2 次命中（HEAD 9f70977 bundle target 3×P1 复现同一数字）；修复后工作区 gap=8/无位移/40×4 全绿
```

```yaml exp
id: EXP-002
source: incident/2026-11-10-dialog-close-and-primary-btn
class: 级联层错位（Tailwind utilities vs 未分层 app CSS）
mechanism_slice: cascade-layers × unlayered-element-rules
disposition: GUARD
guard: enforced — lint:ui 规则 9（2026-11-13）：从 TSX 的 `<DialogContent className="...">` 提取字面量业务类，CSS 同元素选择器（`.foo`/`.foo:hover`，不含 `.foo .child`）禁止声明 position/inset/top/right/bottom/left/transform；叠加 SmartAssignmentModal CSS 契约测试与 e2e 几何断言（position=fixed/水平居中/不越视口）。局限：`className={cn(...)}` 动态拼接不在静态扫描面，需人工核
verification: done（2026-11-13）— 变异自证：给 `.smart-assignment-modal` 重新注入 `position: relative` → lint:ui 红并点名该选择器；移除后绿；SELF_TEST 6 例通过（同元素定位红、子元素定位/内部尺寸/伪元素定位绿）
status: enforced
note: 未分层 `button{position:relative}` 压掉 `absolute right-4 top-4`（关闭钮掉流 + 底部空行）；`button{background:var(--bg-secondary)}` 压掉 `bg-blue-600 text-white`（主次按钮同灰）。2026-11-13 同族第 3 次：`.smart-assignment-modal { position: relative }` 压掉 DialogContent 的 `fixed`，弹窗掉到文档流底部（I02n）；规则 9 把防线从“单个组件类”泛化到所有 DialogContent 业务类
```

```yaml exp
id: EXP-003
source: incident/2026-11-10-legacy-modal-selector
class: 全局遗留选择器误伤组件树
mechanism_slice: global-structural-selector × component-tree
disposition: GUARD
guard: proposed — lint:ui：全局 CSS 禁止使用 `[role="dialog"] > ...` 这类结构选择器命中组件内部节点；旧模态类选择器仅允许命中显式 `.modal-*` 类
verification: pending — 变异自证：恢复 `[role="dialog"] > div:first-child` 规则，静态检查必须报错
status: candidate
checklist_item: 全局 CSS 是否出现结构选择器（人工项；lint 规则上线后删除）
note: `modal-common.css` 的 `[role="dialog"] > div:first-child` 给所有 Radix 弹层 DialogHeader 套了边框/圆角/阴影，造成“框中框”
```

```yaml exp
id: EXP-004
source: review/2026-11-10-intake-pilot（F2 清空仍提交 + F3 弹窗空/服务端回落，同根因两处）
class: 显示值×提交值分叉（回落链）
mechanism_slice: form-field-value × payload-fallback-chain
disposition: GUARD
guard: proposed — collect-ui-evidence：capture（清空字段后 payload 不得回落解析值；chips 仅在"解析值即提交值"时显示）；triage（行有 expected_start 时弹窗预填且 payload 携带，说明文案与实际行为一致）
verification: reproduced 2026-11-10 — HEAD 9f70977 bundle 29 checks 中 6×P1 红（capture-source-ref/expected-finish、triage-start-divergence/note-consistency 等）；修复 2b6bd6d（D13/D14 裁决 a）后 --only capture,triage 8/8 绿；单测 stash 暂存修复复证先红后绿；守卫迁常驻 profile 待做
status: candidate
checklist_item: 表单派生值是否经 `field || parsed` 回落或"硬编码空+服务端回落"提交（人工项；守卫上线后删除）
note: QuickCaptureDialog `refValue || singleParsed?.source_ref` 清空后复活旧值；IntakeTriageDialog 硬编码 setExpectedStart('') + 服务端 `inStart ?? intake.expected_start` 回落——UI 承诺“不生成阶段”而服务端实际生成。与 D11（缺省≠null）同族：显式编辑必须可见生效；裁决见 D13/D14
```

```yaml exp
id: EXP-005
source: review/2026-11-10-intake-pilot（states 4×P1：counts 失败显 0 / 空筛冒充全局空 / 209 静默截断 / 1366 详情缺列）
class: 查询状态×摘要/空态/分页矩阵
mechanism_slice: query-state × summary-empty × pagination × breakpoint-parity
disposition: GUARD
guard: proposed — collect-ui-evidence states：counts 失败不得显示 0 且必须有可重试错误；筛选无结果不得显示全局空态；total>已显示行数必须有指示+分页；断点隐藏列必须在只读详情承接
verification: reproduced 2026-11-10 — HEAD 9f70977 bundle states 4×P1 红；修复 696b62f 后 `--only all` 28/28 绿；verify:states intake 双主题 PASS；守卫迁常驻 profile 待做
status: candidate
checklist_item: 列表页摘要/空态是否按 query 成败与筛选状态区分、截断是否有指示（人工项；守卫上线后删除）
note: `countsQuery.data ?? {new:0,…}` 失败静默兜底 0（U05 同族）；空态单分支吞掉"无匹配"（G-11）；API limit 200 截断无指示（G-04）；1366 隐藏列不进详情（G-05，U16 同族）。bundle 首次把四态做成可重复断言
```

```yaml exp
id: EXP-006
source: series/2026-11-10~11-d03-batches（消费证据六次命中：B1 G-D PTD badge/checkbox 族、B2 G-1 People badge-info、B3 G-1 ProjectTypeDetails form-group、批A NUCLEAR"同值冗余"实为生效值异值、批D visual 活簇误判+模板非直缀漏网）
class: 消费证据×保留决策（存在≠消费）
mechanism_slice: consumption-evidence × preservation-decision
disposition: GUARD
guard: 方案评审门禁（enforced as process gate）— 任何"作用域化保留/差量保留"决策必须附消费证据 file:line，且消费判定必须覆盖四类非字面构造：①i18next 复数/区间后缀折叠 ②常量组映射（ENUM_GROUPS 经 i18n.exists 全动态）③模板串非 t() 直缀（helper-return/const 赋值）④定义面≠生效面（!important 层压下的真实生效值）；零消费只允许删除清账
verification: 六次命中回放 — 每例按"存在≠消费"回放均被拒：PTD badge 族 TSX 零引用、People badge-info 全库仅 1 处消费、PTD form-group 三组零消费、NUCLEAR label 块异值生效（删而不吸收则 13 label 漂移）、visual 簇 16 键活消费、lifecycle.state.* 63 键经 helper-return 模板消费（不修正扫描器则全站显原始键串）
status: candidate
note: 台账 I01i/I01j/I01k/I01n/I01q 五行均有"第 N 次普查修正"记录；配套工具 check-i18n-dead-keys.mjs 已实现四类折叠判定。enforced 化为机器门禁的路径：方案 diff 扫描保留类关键词时强制检查消费证据节存在性（未做，触发条件=下一次保留类方案）
```

```yaml exp
id: EXP-007
source: series/2026-11-11（删文件×守卫台账解绑四次命中：B3 G-2 Login.css/ProjectAllocations 预估 8 实际 42、I01l ScenarioComparison 死页 19+getPriorityColor 5、批B G-1 Charts.css fixture 动态 import 尾巴、批D personUtilizationView 台账豁免销账）
class: 删文件×守卫台账解绑
mechanism_slice: file-deletion × guard-ledger
disposition: GUARD
guard: 方案必填节（enforced as process gate）— 删除任何源文件前：①grep tests/ 台账 JSON（color-debt/state-budget/axe-exceptions）枚举将孤儿化的注册身份数目 ②grep 全库动态导入字符串（await import 含 fixtures）③删除后逐指纹 --resolve-orphan + 对应 --check 绿；三者写入方案 C 步骤
verification: 四次命中回放 — B3 不解绑则 verify:colors checkLedger"Orphan still in ledger"必红（CI 实锤）；批B fixture 动态 import 不删则 vite 构建炸+verify-chart-colors 崩；tokenize 解绑在消费者消亡后"Invaliate rename mapping/no matching consumer"红（批D 实测改判 delete）
status: candidate
note: 台账 I01k/I01l/I01o/I01q 均有 EXP-NEW-2 命中记录。机器化路径：pre-commit 钩子检测 staged 删除的源文件 × 台账 JSON 引用（未做，触发条件=下一次删文件批）
```

```yaml exp
id: EXP-008
source: incident/2026-11-11-PhaseTimelineStyles-shadow-stylesheet（D-04 Stage 2 评审 G-1 发现：运行时 <style> 注入 .modal-content/.form-* 全局定义，规则 2/6 只扫 .css 全盲——D-03 三批清理从未见过这个第二样式源）
class: 注入样式×共享类定义（守卫边界按扩展名划定而非样式来源）
mechanism_slice: injected-style-tag × shared-class-definitions
disposition: GUARD
guard: lint:ui 规则 8 — tsx `<style>{...}</style>` 文本块提取（正则够用级），复用规则 6 左端锚点与规则 2 工具类判据；命中共享类/工具类即报；INJECTED_STYLE_ALLOWLIST 冻结存量（当前为空）
verification: SELF_TEST 4 例生产函数直调 — `<style>.badge{}</style>` 必红 / `.x-page .form-group` 必绿 / `.btn-sm` 必红 / 无 style 块必绿；PhaseTimelineStyles 事故实例回放即红；上线后生产扫描零违例
status: enforced
note: 同族前身：规则 2/6 以 .css 扩展名划定守卫边界，注入式 `<style>` 是零覆盖盲区——教训是守卫边界应按"样式定义来源"而非文件类型划定。批 D 执行中该家族整个死代码删除（PhaseTimeline.tsx 零导入者），注入源消失，规则 8 作为防线常驻
```

```yaml exp
id: EXP-009
source: review/2026-11-11-i02b-plan（U25 People status URL 方案评审 G1：Projects.tsx:317-326/355-373 是"初始复制+全量写回"现成反例，Back/Forward 不恢复且抹掉无关参数）
class: URL状态×派生/镜像双源
mechanism_slice: search-params × derived-state × replace-scope
disposition: GUARD
guard: proposed — URL 过滤器必须由 searchParams 纯派生；禁止 useState(initialFromUrl) 镜像；写回 clone 后只改目标键并 {replace:true}；测试覆盖 navigate(-1)/navigate(1) 与无关参数保留
verification: pending — 变异自证：copy-init 镜像→Back/Forward 用例红；setSearchParams(object) 全量写回→无关参数保留用例红。I02b 实施时 People 页已按此形落地（useSearchParams 纯派生 + clone 写回 + 非法值清理），守卫本体待机器化
status: candidate
checklist_item: 列表页 URL 过滤是否派生而非镜像、写回是否保留无关参数（人工项；守卫上线后删除）
note: U25 原缺陷=深链参数被丢弃；若用镜像写法会把"可分享 URL"做成"仅首次挂载有效"。I02b/People 为正面范例，Projects.tsx 为反例（预存，未改）
```

```yaml exp
id: EXP-010
source: review/2026-11-11-i02b-plan（U25/D1：fully-allocated 仅 URL 可达，无卡片=无标识；筛选子集被误读为全量名册）
class: 筛选状态×可见性
mechanism_slice: url-filter × active-indicator × clear-action
disposition: GUARD
guard: proposed — 任何生效的列表筛选必须在 DOM 有可见标识（文字/药丸）与清除动作；toggle 卡必须 aria-pressed；筛选空态不得用全局空文案（EXP-005 同族第二面）
verification: pending — 变异自证：去掉药丸/aria-pressed→DOM 断言红；筛选 0 行改用 common:noData→空态断言红。I02b 已实现：People 药丸（activeFilter/clearStatusFilter）+ aria-pressed + noMatchesForStatus 专属空态 + 加载/失败态区分
status: candidate
checklist_item: URL 筛选是否有可见标识与清除（人工项；守卫上线后删除）
note: Projects warn-filter-pill 是可复用模式；EXP-005 管"空与失败"，本条管"非空但隐筛"
```

```yaml exp
id: EXP-011
source: review/2026-11-11-i02b-plan（D2：070 视图 WHERE is_active=true，summary.people 全量含停用；高利用告警 9/12=75% 漏报、KPI 对不上）
class: 比例口径×人口来源
mechanism_slice: kpi-ratio × population-source × inactive-people
disposition: GUARD
guard: proposed — 以 utilization_status 分档的比例/KPI，分母必须与分档人口一致（利用率行总数）；测试夹具必含至少 1 名停用人员
verification: verified（I02b 实施）— useCriticalAlerts 高利用分母与 EnhancedKPIs 资源效率/准确率分母均改 utilizationPopulation；单测含"在用 10 + 停用 2，9/10=90% 仍报"反例（旧 9/12=75% 漏报）；变异：分母改回 summary.people→该用例红。机器化静态断言待做
status: candidate
checklist_item: 比例型 KPI 的分母是否与分档人口一致（人工项；静态断言上线后删除）
note: 同族风险点：任何新"利用率百分比/比例"必须经 utilizationPopulation，禁止 summary.people
```

```yaml exp
id: EXP-012
source: review/2026-11-12-i02h-plan（U23 锚点四态；项目详情只有 iteration_id 无迭代名，"已挂接→落地无反馈"）
class: 上下文跳转×静默 no-op
mechanism_slice: url-intent × silent-no-op
disposition: GUARD
guard: proposed — 带 projectId 锚点的跳转必须对「命中/已满足/不满足/找不到」四态各给可见文案或高亮；断言：四态 fixture 渲染后均有 banner 或高亮，且不存在"已挂接却无反馈"分支
verification: implemented 2026-11-12（I02h）— Iterations 四态 banner+高亮、Roadmap 无阶段/未找到 banner；组件测试覆盖四态；变异自证：删已挂接分支→用例红
status: candidate
checklist_item: 锚点跳转四态是否各有可见反馈（人工项；机器化后删除）
note: U23 方案原文「若已被挂接则忽略」被评审否决——静默 no-op 等于入口失信；EXP-010 同族（状态可见性）
```

```yaml exp
id: EXP-013
source: review/2026-11-12-i02h-plan（U24-B 沉底区行内挂接：onChange 即写会随箭头键误发、成功后行卸载丢焦点）
class: 行内写控件×提交触发/卸载
mechanism_slice: inline-write × commit-trigger
disposition: GUARD
guard: proposed — 成功后行会卸载的行内写控件禁止裸 onChange 提交；必须显式确认或 pending 串行化+失败回滚+焦点转移；断言：连续两次 change 只发一次写、失败后显示值回退、成功后 focus 不在 body
verification: implemented 2026-11-12（I02h）— select+确认钮；change 不发请求、pending 禁用、失败回滚占位+行内错误、成功 toast；测试覆盖
status: candidate
checklist_item: 行内写控件是否显式确认/pending/回滚（人工项；机器化后删除）
note: 与 EXP-004 同族（显示值≠持久值），新增「卸载导致焦点丢失/并发写」面
```

```yaml exp
id: EXP-014
source: review/2026-11-12-i02h-plan（SR 聚合父行永久死控件 + 卡头 stats 与展开清单双源计数）
class: 聚合语义×行级写入口/计数
mechanism_slice: aggregate-row × write-affordance × dual-source-count
disposition: GUARD
guard: proposed — 行级写控件必须排除有子项的父行；卡头 stats 与展开清单必须同一 lifecycle 谓词；断言：SR+AR 夹具中父行无可写控件（或只读说明），挂非生命周期项目的卡头计数===行数
verification: implemented 2026-11-12（I02h）— 父行 select 禁用+聚合说明；cardItems 加 lifecycle 谓词；测试覆盖（p1 禁用/p3 排除）
status: candidate
checklist_item: 聚合行写入口与卡头/清单计数是否同源（人工项；机器化后删除）
note: 夹具实测 42 条未排中 5 条为 SR 父行（含 in_iteration 仍列未排）；服务端 ProjectsController 对父行一律 400
```

```yaml exp
id: EXP-015
source: incident/2026-11-13-person-details-heading-css-leak（I02p；用户截图：工作负载标题白字不可见）
class: 跨页样式×全局 CSS 泄漏
mechanism_slice: css-global-lifetime × shared-class-collision
disposition: GUARD
guard: enforced — scripts/check-css-duplicates.mjs（A：跨文件重复 class 基线，新增重复/新增 owner 红）+ scripts/check-page-css-scope.mjs（B：登记页面新增顶层选择器必须以页面根类开头，存量冻结）+ tests/unit/client/PeoplePersonDetails.css.test.ts（C 静态归属）+ tests/e2e/suites/integration/person-details-theme.spec.ts（真实 People→PersonDetails 路由切换后标题对比度≥4.5）；两条静态守卫入 lint:ui 与 pre-commit
verification: done 2026-11-13（I02p）— 重新向 People.css 注入 `.insights-section .section-header h2` → B 守卫红；A SELF_TEST 4/4（新重复/新增 owner 必红）；CSS 契约测试 2/2；client 全量 81 套件 1596/0；e2e 路由对比度用例已入仓（本批未启动 e2e server 执行）
status: enforced
note: People.css 改版后遗留整套 insights/action 通用类；People.css 全局常驻，`.insights-section .section-header h2`（0,2,1）覆盖 PersonDetails.css 的 `.section-header h2`（0,1,1），浅色主题 `--bg-primary`=白 → 白字白底。既有 lint:ui 只检查注册共享类，visual/states 直接打开目标路由不经过 People.css 已加载状态，因此全绿漏检。新守卫只冻结存量重复；彻底方案是页面 CSS 全部根类作用域化/CSS Modules，存量按 A/B 基线逐步清理
```

```yaml exp
id: EXP-016
source: review/2026-11-14-workbench-v2（G-02：states 报 18 处 hover-crosses-container-top——重复 data-testid 的泳道 bar 被 selector 整键配对，default 基线取"最后一条"而 hover 行取"第一条"，"0.0 (was 44.8)"为串键假阳性）
class: 守卫键控×重复 testid 列表元素
mechanism_slice: state-diff-keying × repeated-testid
disposition: GUARD
guard: enforced — scripts/lib/ui-state-audit.mjs checkHoverGeometry 改为 selector#ordinal 分组配对（同 selector 多元素按序匹配，数量不齐跳过不猜）
verification: done 2026-11-14 — 修复前 person-workload profile 18 处假阳性红；修复后同 profile 绿且 static-top-gap 真实项独立暴露（gantt-body 4px 顶隙修复）
status: enforced
note: 一切"按 selector 对两态行做 diff"的守卫都必须带序数消歧——列表渲染的同类元素（泳道 bar/表格行）天然重复 testid。真位移与假阳性必须能分离，否则交付闸恒红会诱发烧基线惯性
```

```yaml exp
id: EXP-017
source: review/2026-11-14-workbench-v2（G-01：泳道 bar 设计 18px 实渲染 40px——design-system `button{min-width/min-height:40px}` 全局规则压过组件 height；同泳道 ≥2 条 bar 必然重叠 20px、点击上半区命中上一条）
class: 全局元素规则×button 型自定义控件
mechanism_slice: global-element-sizing × button-typed-custom-control
disposition: GUARD
guard: enforced — tests/e2e/suites/integration/person-workload.spec.ts 几何断言：全部 [data-testid=pw-gantt-bar/pw-ghost-bar] 计算高度 ≤20px 堆叠间距且同泳道 rect 零相交
verification: done 2026-11-14 — lint:ui 规则 9（unlayered 元素规则）只管 position 类属性，尺寸属性是盲区；E2E 断言直接锁渲染结果（min-height 重置删除即红）
status: enforced
note: 新增 button 型控件（数据条/迷你图/链接式按钮）必须显式重置全局 button 尺寸规则或接受 40px 家族——EXP-002 同根因不同属性面（此前是 utilities 分层，这次是尺寸）。候选后续：lint 规则扩展到"组件类声明 height<40px 且作用于 button 时须同块重置 min-height"（2026-11-24 续：表单控件一侧的尺寸静态面已落地为 lint:ui 规则 14，见 EXP-035；button 自身的尺寸族仍由 E2E 几何断言守）
```

```yaml exp
id: EXP-018
source: review/2026-11-14-workbench-v2（G-03：弹窗遮罩 z=60 低于 AppHeader z=1000，aria-modal=true 下场景切换器仍可点击，弹窗内切场景静默重绑）
class: 层序阶梯×全局 chrome 遮挡
mechanism_slice: overlay-z-index × global-chrome-ladder
disposition: GUARD
guard: enforced — PersonWorkload.css 注释锚定 App.css 层序阶梯"模态档"；弹窗打开时 header 交互钮不可点由 E2E 弹窗流覆盖（间接）
verification: partial 2026-11-14 — z 提到 1100；elementFromPoint 专项断言未单列（后续候选）
status: candidate
note: 页面级弹窗的 z-index 不能只看页面内邻居，必须查 App.css 全局层序阶梯（header 1000/模态档）；aria-modal 是对读屏的承诺，指针可达性必须同真。新浮层入仓前先对照阶梯表选档
```

```yaml exp
id: EXP-019
source: review/2026-11-14-workbench-v2（G-04：focus-trap effect 依赖 inline onClose，父组件任一重渲染触发 cleanup 把焦点夺回遮罩后按钮，trap 逃逸）
class: 焦点归还×不稳定回调依赖
mechanism_slice: focus-return-cleanup × unstable-dep-rerun
disposition: GUARD
guard: enforced — 组件测试：弹窗打开时父组件 rerender（onClose 换身份）后 activeElement 仍在 dialog 内
verification: done 2026-11-14 — 修复=onClose 入 ref、effect 仅依赖 open 翻转；测试红绿有效
status: enforced
note: "cleanup 里做焦点归还"的 effect 凡依赖父级 inline 回调都有此雷——归还只应发生在 open 翻转/卸载，回调一律 ref 化。同族：ESC 处理器同样走 ref
```

```yaml exp
id: EXP-020
source: review/2026-11-14-workbench-v2-round2（DeepSeek P2：行编辑把开始日改到结束日之后，实时预览 workloadTimeline 抛错整页崩溃）
class: 实时预览×任意输入安全
mechanism_slice: realtime-preview × arbitrary-input-safety
disposition: GUARD
guard: enforced — workloadTimeline 对倒置区间按 min/max 归一（asOf/缺区间仍 throw）；单测断言倒置输入语义等价正序输入；页面测试逐键中间态（开始日越过结束日）页面存活 + 显示"日期顺序无效"提示
verification: done 2026-11-14 — 原实现 throw → 组件测试红（整页崩溃）；原语归一后绿
status: enforced
note: "契约函数主动 throw"对批处理正确，对**实时预览**是雷：逐键渲染必然经过中间态。规矩=用户可编辑输入进入原语前不得假定有序/完整；原语级 total 化（一处修，N 调用点安全）优先于调用点防御
```

```yaml exp
id: EXP-021
source: review/2026-11-14-workbench-v2-round2（DeepSeek P2：首次 UNKNOWN 回读也失败后无任何重新核对入口，草稿永久锁定）
class: 锁定态×无出口
mechanism_slice: locked-state × no-exit
disposition: GUARD
guard: enforced — DraftCommitBar 锁定态矩阵测试（9 用例）：confirm 禁用且非提交中时必须存在至少一个可用按钮；UNKNOWN→[重新核对]（按草稿原场景回读）、FAILED→[重试失败]、CONFLICT/INVALID/失配→[清空]；SUBMITTING 为设计例外（在途无出口，文案在位）
verification: done 2026-11-14 — 矩阵在加 [重新核对] 前 UNKNOWN 用例红；加后绿；页面用例覆盖"回读失败→锁定→网络恢复→核对命中解锁"
status: enforced
note: 任何"禁用主操作"的状态都必须在 UI 上给出用户可执行的下一步——注释里写"等用户手动重试"而入口不存在是缺陷。矩阵枚举（状态×可用动作）是覆盖证明，单点用例不算
```

```yaml exp
id: EXP-022
source: review/2026-11-14-workbench-v2-round2（DeepSeek P2：阶段草稿用整项目包络，四月阶段计入三月负荷）
class: 派生日期×来源优先级
mechanism_slice: derived-dates × source-priority
disposition: GUARD
guard: enforced — selection=1 role_demands 携带需求阶段时间线窗口（phase_start_date/phase_end_date）；createDraftFromTask phase 模式优先级=需求阶段窗口→任务包络→null；integration 断言窗口下发，单测断言优先级与回落
verification: done 2026-11-14 — 集成 10/10、单测 25/25
status: enforced
note: "显示包络"（时间线 MIN/MAX 只用于展示）与"写入窗口"必须区分；派生日期默认值要有明确优先级链，且链路每一跳都有测试（需求窗口存在/缺失/无阶段）
```

```yaml exp
id: EXP-023
source: incident/2026-11-14-workload-batch-entry-silent-disabled（用户截图：点"批量调整比例"无反应；根因=存在未结束的行编辑/交接时按钮 disabled，阻止原因在按钮下方的表内、常不在视口）
class: 入口静默禁用×阻止原因不可见
mechanism_slice: silent-disabled-entry × offscreen-blocking-reason
disposition: GUARD
guard: enabled — 批量入口不再 disabled：行编辑/交接未结束时点击 → 明确警告 + 滚动并聚焦到那个表单（不丢输入）；进入批量后滚到明细表并聚焦首个比例输入；页面回归测试断言"点击必有可见结果（进入批量或警告）且编辑输入保留"
verification: done 2026-11-14 — 浏览器实测：编辑中点击 → 警告文案 + 编辑保留 + 焦点落编辑输入；取消后点击 → 批量输入出现 + 焦点落首个输入；client 1703/0
status: candidate
note: 与 EXP-012/EXP-021 同族（入口失信）。规则：`disabled` 只允许用于"用户就在眼前、原因自明"的瞬时态；若阻止原因可能在视口外（表格行、表单项），必须改为可点击+反馈+跳转。类扫描提示：批量入口是当前唯一"阻止原因离屏"的按钮；其余 disabled 均有就地可见原因（保存中/无权/无数据）
```

```yaml exp
id: EXP-024
source: incident/2026-11-14-workload-batch-placement（用户把"批量调整比例"误读为上方"全员配置"面板的操作；按钮实际编辑下方当前人员表）
class: 操作入口×邻近误导（位置即范围）
mechanism_slice: action-anchor × adjacency-misattribution
disposition: GUARD
guard: enabled — 批量入口并入其编辑对象"计入当前工作负载"标题区（区块内断言：入口位于 #pw-current-title 所在 section）；进入批量自动收起只读的全员配置面板；只读面板行提供"调整此人"跳转到对应人员页（跨人员编辑的正路）
verification: done 2026-11-14 — 浏览器实测：入口在新位置、旧独立条移除、面板行跳转生效、进入批量面板自动收起且焦点落首个输入；页面回归新增 I03f 用例；visual 重采 20/20；states PASS
status: candidate
note: 按钮必须与其作用对象同区块；当只读投影（跨人员面板）与可编辑对象（本人员表）同屏且入口夹在两者之间时，位置会被读成作用域。跨对象编辑需求给"导航到正路"，而不是把写能力塞进只读投影
```

```yaml exp
id: EXP-025
source: review/2026-11-22-demand-board-cell-popovers（盲评 delivery：气泡开着滚动看板，单元格上移 120/300px 而气泡停在 y 374–583；此时点选项改的仍是原来那一行的项目）
class: 固定定位气泡随滚动容器脱锚
mechanism_slice: fixed-anchor × scroll-detach × once-computed-position
disposition: GUARD
guard: enabled — useCellPopover 打开期间在捕获阶段监听 scroll，锚点矩形相对打开时位移 >0.5px 即关闭（气泡自身内部滚动不动锚点，不受影响）。断言：E2E tests/e2e/suites/tables/demand-board-cell-popovers.spec.ts「滚动看板后气泡 hidden」+ 钩子单测 client/src/hooks/__tests__/useCellPopover.test.ts「锚点移动→open=false；不动锚点的滚动→保持打开」
verification: done 2026-11-22 — 变异自证：移除 scroll 监听 → 单测 1 红、E2E 1 红（滚动后气泡仍 visible），恢复后绿；开发栈探针：滚动 120/300px 后气泡消失（修复前停在 y 374–583）
status: enforced
note: 位置只在打开时按锚点矩形算一次；看板的滚动容器是内层（window.scrollY 恒 0），只听 window 滚动抓不到；scroll 不冒泡，必须捕获。裁决 D-1 取「滚动即关」而非「跟随重定位」：最简，且重定位后仍有遮住邻行的问题。与 EXP-024 同族提示（操作入口×邻近误导）：悬空的列表浮在别的行上，会被读成在编辑那一行。盲评原编号 F1 / G-A / EXP-NEW-1
```

```yaml exp
id: EXP-026
source: review/2026-11-22-demand-board-cell-popovers（盲评 delivery：气泡 A 开着，Tab 到相邻单元格按 Enter，两个 .pri-pop 同时可见且重叠 167px；开发期自检 querySelector 取到别人的气泡，误标 selfcheck-fail）
class: 外点关闭只听鼠标按下×键盘激活
mechanism_slice: mousedown-only-outside-close × keyboard-activation
disposition: GUARD
guard: enabled — useCellPopover 另听 click（捕获阶段）：目标既不在锚点内也不在本气泡内即关闭。捕获是必须的：单元格容器对 click 调 stopPropagation（防止点单元格触发行点击），冒泡阶段的 document 监听收不到键盘触发的 click。断言：E2E 同文件「Enter 打开第二个单元格后 .lc-popover 恰为 1」+ 钩子单测「经 stopPropagation 包装的元素派发 click → open=false」
verification: done 2026-11-22 — 变异自证：移除 click/scroll 两个监听 → 单测 2 红、E2E 1 红；第一版用冒泡监听时单测全绿而真实浏览器里是 2 个气泡——单测加上 stopPropagation 包装后才能区分捕获与冒泡；开发栈探针修复后键盘路径 1 个（修复前 2 个）
status: enforced
note: 键盘激活（Enter/空格）只派发 click、没有 mousedown；「外点关闭」必须同时覆盖 mousedown 与 click，且要考虑 React 合成事件里的 stopPropagation 会截断后续原生冒泡。jsdom 没有真实的停止传播链，单测绿不代表浏览器里成立——这类问题只有真实浏览器用例能抓。盲评原编号 F3 / G-C / EXP-NEW-2
```

```yaml exp
id: EXP-027
source: review/2026-11-22-demand-board-cell-popovers（盲评 delivery：气泡里选中即存，choose() 先关气泡再 await、无 catch；接口失败时气泡已关、按钮恢复、界面无任何提示，单元格仍是旧值）
class: 选中即存×失败零反馈
mechanism_slice: close-before-await × no-catch × direct-call-outside-mutation-cache
disposition: GUARD
guard: enabled — 看板单元格的写入统一走 useCellSave（client/src/components/boards/useCellSave.ts）：经 React Query mutation（项目页已有的失败提示条只观察 mutation 缓存）、瞬时失败（断网/超时/5xx/429）自动重试两次、提示带字段名（projects:cellSave.failed）、重试按钮用同一请求再发一次。裁决 D-2：用户选「重试」。断言：单测 tests/unit/client/components/boards/useCellSave.test.tsx（成功一次 / 瞬时失败重试两次后提示 / 非瞬时失败不重试并显示服务端原因 / 手动重试一次后按钮消失 / 重试成功提示消失）+ client/src/lib/__tests__/retryableSave.test.ts + E2E 同文件「断线两次后自动重试成功且无提示；一直 409 时提示条出现并可重试一次」
verification: done 2026-11-22 — 变异自证：useCellSave 退回直接调接口（修复前写法）→ 单测 6 红、E2E 1 红（单元格停在 P3）；去掉自动重试 → 单测 1 红。修复范围 = 当时的全量清单：BoardCells.tsx 与 EditableCells.tsx 共 9 个函数 14 处写入
status: enforced
note: 失败提示机制只认它看得见的通道——绕过通道的写入失败是静默的，写的时候不会发现。改测试模拟时注意：不带 response 的错误等同于断网，会被重试；要模拟 4xx 就带上 response.status。盲评原编号 F7 / G-E / EXP-NEW-3
```

```yaml exp
id: EXP-028
source: review/2026-11-22-demand-board-owner-row（盲评 delivery：owner 行淡底在子行/需求行上被行族 :hover 覆盖，同一状态按行族变样；CSS 注释写"悬停时 :hover 底色优先"，与实现相反）
class: 行级状态标记×同特异度源序竞争
mechanism_slice: row-state-marker × equal-specificity-source-order × row-family-hover
disposition: GUARD
guard: proposed — 给看板行加状态样式时，若同一行类族里存在书写在后、特异度相同的 :hover/:focus 规则会覆盖它，须提特异度（如 .requirements-row.requirements-row[data-…]）或把状态规则移到族规则之后；断言草案 = 静态扫描 App.css 中 .requirements-row* 的状态规则与普通/需求/子行/警示行的 :hover 规则，按"同选择器族 + 特异度相等 + 书写顺序在后"配对报错（机制切片与 lint:ui 规则 6/7 的 owner×顺序面相邻，但对象是"行族悬停覆盖状态"）
verification: partial 2026-11-22 — 已修（提交 65539852：owner 规则特异度 (0,3,0)；四种行 × 悬停 × 双主题实测淡底与环都在）；缺口 = 真实浏览器用例只有普通行，没有常驻断言覆盖子行/需求行/警示行，故不标 enforced
status: candidate
note: 主色 7% 的 owner 淡底被 .requirements-row--sr:hover / --child:hover（同特异度、书写在后）盖掉，plain/warned 却保留——同一状态四种行两种样子；修后统一。教训：行级状态样式的"存在与否"不能由行族或悬停决定；注释里写的"优先级更高/悬停优先"不可信，要量 computed style。盲评原编号 U-1 / D-1
```

```yaml exp
id: EXP-029
source: review/2026-11-22-demand-board-owner-row（盲评 delivery：标记断言只查 outlineStyle !== 'none'，把描边改成透明或 0 宽时仍绿——环实际不可见）
class: 状态标记测试×只测声明不测计算可见
mechanism_slice: state-marker-test × computed-visibility-assertion
disposition: GUARD
guard: enforced — E2E（tests/e2e/suites/tables/demand-board-cell-popovers.spec.ts）在气泡打开时读 owner 行的 computed outlineWidth / outlineColor 与行底，断言宽度 ≥1px、颜色 alpha ≥0.3、合成对比度 ≥2:1；同用例另断言关闭后标记消失、重开重新出现、换行后恰 1 行被标且属于新行
verification: done 2026-11-22 — 变异自证三处：outline-color: transparent → 红（alpha 0 < 0.3）；outline-width: 0 → 红（宽度 0 < 1）；去掉标记 effect → 红（属性缺失）；恢复后全绿。单测另覆盖"只在打开时标记 / 行重渲染后重新标记 / 锚点无行时无害"
status: enforced
note: "样式声明存在"和"屏幕上看得见"是两件事：outline-style 与 width/color 独立，transparent 或 0 宽仍报 solid。状态高亮的断言要落到 computed 值（宽度/alpha/与背景的合成对比度），只查类名或"是否声明过"等于没测。同族思路见 EXP-025/EXP-026 的"探针必须自证看到了东西"。盲评原编号 U-3 / EXP-NEW
```

```yaml exp
id: EXP-030
source: user/2026-11-23-toast-transparent（用户截图：保存后右下角提示框透明；追查发现 bg-background / text-muted-foreground 等语义工具类全站 504 处 / 97 文件，自 2025-07 起一条规则都没生成，各层视觉守卫全绿 16 个月）
class: 工具类被使用×样式产物里没有对应规则
mechanism_slice: source-utility-usage × generated-rule-absence × unlayered-css-masking
disposition: GUARD
guard: enabled — tests/unit/meta/semantic-color-contracts.test.ts 三层：编译层（用项目自己的 postcss 配置真编译 globals.css，源码里出现过的每个语义类产物里必须有规则，且 .bg-background 必须内联令牌值）/ 映射层（@theme inline 的每个 --color-* 指向浅、深两个令牌块都定义过的令牌）/ 归属层（.text-primary / .text-secondary / .text-destructive 全站只在 index.css 定义一次）
verification: done 2026-11-23 — 变异自证四例各自必红：映射块整体失效 → 编译层 "no generated rule for …"；改成非 inline 的 @theme → 抽查红；--card-bg 改指未定义令牌 → 映射层红而编译层仍绿；Import.css 再定义 .text-primary → 归属层红。修复前后计算样式对照（2558 + 138 个带语义类元素，238 处变化逐类审阅）；状态检查 9 档全过；视觉矩阵：语义类生效后新暴露 1 处 axe 对比度（Badge 危险实底深色白字 3.76:1），已改走项目的实心底令牌
status: enforced
note: "类名写对了"和"样式生效了"是两件事。Tailwind v4 是 CSS 优先配置，不读 tailwind.config.js——迁移后配置文件还在、类名也在，但产物里没有规则。没被发现，是因为项目自己的未分层样式压过 utilities 层、兜住了约 91% 的元素，只靠工具类上色的地方（提示条、下拉菜单底色）才露出；各层守卫量的是"看得见的元素合不合规"，不量"用到的类有没有生成"。查这类问题从"产物里有没有这条规则"入手，不从报缺陷的那个组件入手；修复范围按"同一批没生成的类"枚举。生效之后要再过一遍对比度：原来透明的实底一旦有了颜色，上面的白字才第一次被真正量到。同根教训见 EXP-029（声明存在 ≠ 屏幕上看得见）
```

```yaml exp
id: EXP-031
source: user/2026-11-23-same-family-sweep（用户问"还有没有同类问题"；对"写了但没生效"这个机制做全站排查：样式表里引用的变量在页面上解析不出颜色，那句声明被浏览器整句丢弃且没有任何报错）
class: 样式声明引用了无效变量×浏览器静默丢弃
mechanism_slice: var()-reference × undefined-or-non-color-value × silent-declaration-drop
disposition: GUARD
guard: enabled — scripts/check-css-vars.mjs 三条规则：R1 引用了从未定义的变量；R2 颜色属性里直接引用"在 <body> 上不是颜色"的变量（globals.css / theme-config.ts 把名字定义成 "H S% L%" 三段数值，要套 hsl() 才是颜色；经 @theme inline 生成的 --color-* 别名只挂在 <html> 上求值，同属此类）；R3 只挂在 :root 的别名指向 <html> 上的三元组名字（别名在 <html> 上求值后继承下去）。R1 有只降不升基线（scripts/lib/css-vars-baseline.json），R2/R3 无基线。接线：pre-commit、verify-affected（client/src 任意源文件变更即选）、TOOLING_SELFTESTS
verification: done 2026-11-23 — 自测注入 R1×2 / R2×4 / R3×2 必红、干净样本 8 组必绿；真实文件上还原三处原缺陷（焦点环别名 → R3 + 两处消费方 R2；审计"更新"徽标 var(--info) → R2；报错描边 var(--danger-color) → R1）各自必红。运行时复验：全站键盘 Tab 走查三个页面，"既无轮廓也无阴影"的焦点元素从 4 个降到 0；状态矩阵 40/40
status: enforced
note: 两个容易误判的求值点。① 同一个变量名在 <html> 和 <body> 上可以是两种值：lib/theme-config.ts 用内联样式把 --primary 等写在 <html> 上（HSL 三段数值），index.css 的 [data-theme] 块到 <body> 才重新定义成十六进制——所以只挂在 :root 的别名 `--a: var(--primary)` 求出来的是一串数值，而写在 `:root, [data-theme]` 块里的别名没事。② 浏览器对这种声明不报错、不回退到低优先级规则，而是让该属性变成初始值：更高特异度规则里一句无效的 box-shadow，会把全局 input:focus 的光晕也一起吃掉。查这类问题用"把每个被引用的变量在页面上求值"的探针（静态扫描看不出 <html>/<body> 两层），别从"某个组件不好看"入手。同根：EXP-029、EXP-030
```

```yaml exp
id: EXP-032
source: ledger/2026-11-23-i25-capacity-trend（台账 I25；2026-11-22 评审挖出未排期，用户"再领取一个"时领取。容量页签"产能趋势"三点里有两点是组件里按 +2% / +5% 编的，"峰值月份"写死 N/A；同文件的"需求趋势"在 U10 修过同类（×0.95 / ×0.90 假衰减），"缺口趋势(预测)"至今仍按 ×0.8 / ×0.5 编点）
class: 趋势图按固定比例从快照编点
mechanism_slice: chart-series × derived-from-snapshot-by-constant-factor × backend-time-series-unused
disposition: GUARD
guard: enabled — tests/unit/meta/report-trend-contracts.test.ts：① 产能页签把 data.timeline 交给 buildCapacityTrend、源码里不再有字面趋势数组、峰值卡片不写死；② 全组件零容忍（2026-11-24 I27 起）：任何 `{ period: … }` 点不得是"某个值 × 常数"，正则不锚定行首；③ 缺口页签把 data.timeline 交给 buildGapTrend、GapsReport 渲染 data.gapTrend、两种语言文案不再把趋势叫"预测"。纯函数行为在 client/src/pages/__tests__/CapacityTrend.test.tsx 与 GapTrend.test.tsx。接线：jest:source-contracts（ReportsTabContent.tsx 变更即选）
verification: done 2026-11-23 — 变异：还原编造数组 / 写死 N/A 的卡片 / 多编一个非缺口的趋势点 → 各自必红。真实数据手算核对：12 人 × 8 小时 × 22 个工作日 = 2112、× 23 = 2208，与后端时间线逐月一致；页面上"总产能 8352"= 四个月之和。流程用例 capacity-report-accuracy 改为"卡片 = 页面自己收到的时间线之和"。2026-11-24（I27，9e3f0fb3）：锚定行首的旧正则放过了一个内联写出的编造点 → 改为位置无关后变异必红；缺口流程用例改为按页面收到的接口数据断言（每点缺口 = 需求 − 产能、三条线各 N 个点、零线、图例）
status: enforced
note: 编出来的趋势点有个共同形态——横轴是"本月 / 下月 / 三个月后"这种相对标签，纵轴是某个当前快照乘一个好看的小数。看到相对标签先问"这个点对应的数据在哪"：后端常常已经算了（这里是 calculateCapacityTimeline），只是前端没接。修的时候不要停在被告发的那一张图：同一个文件里同一只手的另外两张（需求、缺口）就是修复范围，一次枚举完。另一个连带：快照值的单位（小时 / 天）与页面的日期窗口（月）不一致时，卡片上那个"小时"是误导——把趋势换成真实月度数据后，这个口径差会立刻显形，要一并把单位标出来。2026-11-24（I27）补一条：真实数据上线不等于同页口径一致——缺口页顶部卡片按角色统计、不看时间，和"当月、所有角色合计"的趋势线会读出相反结论（台账 I28）。换了口径要把同页每个数字的口径对一遍，图注写清"所有角色合计"
```

```yaml exp
id: EXP-033
source: ledger/2026-11-23-i26-people-candidates（台账 I26，由 7d641bd3 修「新增需求」对话框两个空下拉时发现的同族：「添加人员」的上级下拉只有"无"、/projects/new 的负责人只有"无负责人"；四处下拉都按"角色名含 manager / owner / lead"或 is_supervisor 筛人，而人员列表接口不返回 roles、is_supervisor、can_own_projects，角色名还是中文——2025-07 写入后筛出来一直是空的）
class: 下拉候选项×按接口不返回的字段筛选
mechanism_slice: options-list × filter-on-absent-field × silently-empty
disposition: GUARD
guard: enabled — tests/unit/meta/people-options-contracts.test.ts 两层：① 全库扫描 client/src，旧筛法谓词零出现（角色名子串匹配、is_supervisor === true、can_own_projects === true、suitable_project_types）；② 四个消费方（ProjectModal / PersonModal / PersonNew / ProjectNew）都必须从 lib/peopleOptions 取候选。推导本身在 client/src/lib/peopleOptions.ts（不筛掉人、只排序），行为由 client/src/lib/__tests__/peopleOptions.test.ts 与 PersonModal.test.tsx 两条钉住。接线：jest:source-contracts（共用推导或任一消费方变更即选）
verification: done 2026-11-24 — 变异：还原旧筛法 → PersonModal 两条红；加回一句 is_supervisor === true → 全库扫描红；去掉一个消费方的 import → 接线红。实测三处下拉从"只有'无'"变为列出全部在职人员（各 12 人）
status: enforced
note: 空下拉不报错、不崩，测试夹具只要给了那个字段就一直是绿的——这四处筛选的夹具都写着 is_supervisor: true / roles: [...]，而真实接口从不返回。查下拉为空，先把接口真实返回的键打印出来，再对照筛选用到的字段；夹具要照真实响应写。修法上把"筛选"换成"排序"：不丢掉任何人，只把更合适的排在前面——"只列某些人"的意图在没有可靠字段时宁可不筛。同根（按过时口径过滤成空）：EXP 里 I25 修复的"项目类型只列子类型"（7d641bd3）。顺带修掉的同处缺陷：筛掉了"已选中的上级本人"，编辑时当前上级不在自己的下拉里
```

```yaml exp
id: EXP-034
source: incident/2026-11-24-i27-blind-green（台账 I27 / I29；缺口趋势换成真实月度数据后，报表五个页面的显示检查与画面对照全部通过——但两套检查回放的是 tests/visual/fixtures/runtime-data.json 里改接口之前录的返回，页面上画的仍是旧图；把录制刷新后又发现对照档只截首屏，新图在首屏以下，从头到尾不在画面里）
class: 检查回放录制数据×被测返回已变
mechanism_slice: recorded-fixture-replay × backend-response-change × stale-fixture-blind-pass
disposition: GUARD
guard: enforced（2026-11-25，I29）— ① 三张趋势图加了 `.chart-trend` 标记，三个滚动对照档（`reports-demand-trend` / `-capacity-trend` / `-gaps-trend`）先用 `scrollInto` 滚到趋势卡片再截图；12 张基准逐张打开确认图在画面里；矩阵 40 → 43 档，页面映射与显示检查同步登记。② `scripts/lib/ui-profiles.mjs` 的 `warnIfReportFixturesStale()`：回放前比较"录制文件最后一次提交"与"报表计算代码（ReportDataService / demandHours / roleGaps / workCalendar / capacitySegments / availabilityOverrides / effectiveAssignments）最后一次提交"的 git 时间戳，录制更旧时在运行开头打一行提示并点名过期的接口键（不拦门，git 不可用时安静跳过）
verification: done 2026-11-25 — 变异：需求趋势图高度 300 → 240，`reports-demand-trend` 的 1366 两档像素红（3.42% / 3.75%），1600 两档 0.23~0.32% 仍在阈值内（三栏并排、变化占比小）——1366 是敏感档，任一档红即整轮失败；回滚后 0.00%。② 的 git 时间戳比较用一次实跑核对（当前录制比报表代码新 → 不提示）；提示分支未在现场触发（需要一次"改了后端但没刷录制"的提交才会出现）
status: enforced
note: 回放录制的检查回答的是"页面在一份固定数据下有没有变样"，不回答"数据对不对"，也不自动覆盖"后端返回变了"这种改动。改了某个接口的返回再去跑这类检查，先把该接口的录制键从真实接口重刷一遍，否则全绿只说明旧数据下页面没变。判断有没有被覆盖，看被改的元素是否真在截图里——首屏以下的元素不在。本批的替代做法：直接对真实接口实拍并量数（三条线各四个点、图注对比度浅色 4.83 / 深色 8.91、两种宽度无横向溢出）
```

```yaml exp
id: EXP-035
source: incident/2026-11-24-i30-control-box-font-scale（台账 I30；用户截图：报表页"所有类型 / 所有地点"两个下拉的文字上下被裁。根因是控件盒单位制混用——字号与上下内边距是 rem、随浏览器默认字号缩放，高度却精确钉在 px 令牌 --input-min-height（40px）；使用者浏览器默认字号是 20px，一行字约 25px + 内边距 20px 装不进框。2026-11-10"同排等高"批（3425766c / 906336e0 / 9e5a934b）把三处筛选行的 height 写死时引入，此前这些控件高度自适应）
class: 控件盒单位制混用×浏览器默认字号
mechanism_slice: px-height-token × rem-font-and-padding × browser-default-font-size
disposition: GUARD
guard: enabled — ① lint:ui 规则 14（scripts/lint-ui-css.mjs，已接 pre-commit / verify-affected）：14a 作用于表单控件的规则里，精确 height 不得含 px 字面量或 px 值令牌（min-height 不限——盒子能随内容长大；复选框 / 单选 / 开关的固定尺寸豁免）；14b 这类 height 引用的令牌，定义值不得是 px。② 渲染时兜底 scripts/check-control-box.mjs（C1 文字装得下——不依赖声明来源，CSS / Tailwind 高度类 / 内联 style 一视同仁；C2 筛选行与表格操作列等高；C3 标准字号不回退），在 16 / 20 / 150% 三档根字号下量，接在 verify-tier 的批次档（改到样式时）与里程碑档。白名单 2 条存量（路线图表头日期框、迭代行挂接下拉：各属一整组 px 定尺寸的紧凑工具条，到 150% 仍装得下一行字），150% 档盯防，2026-12-31 到期二选一（整组换 rem / 把 px 高度写进契约）；第三条时间轴日期框续查为废弃样式，已删
verification: done 2026-11-24 — 变异：--input-min-height 还原成 40px → 规则 14 报 6 处（FilterBar / 报表筛选行 / 共用下拉触发钮），恢复后 0 处；自测 10 例 + px 令牌口径 4 例。全站 36 个页面状态 × 16/20px 前后对照：20px 下原生下拉裁字 12 个页签 → 0，16px 下筛选行控件仍为 40px；标准字号下 21 个页面逐元素比对，除报表页头缩进外全等。运行时检查（续）：真实文件变异——令牌还原 40px → 7 组红、人员页图标钮样式还原 → C2 操作列红、挂接下拉压到 18px @150% → 42 处红；恢复后 31 组全绿
status: enforced
note: 三个容易再踩的点。① 使用者的浏览器字号不一定是默认值——全站检查都在 16px 下做，rem 与 px 混用的控件只在把字号调大的使用者那里出问题，本机默认条件下永远复现不了；用户报"文字被截 / 挤 / 重叠"，先把根字号设成 20px 看一眼。② 改全局尺寸令牌前先列出它的全部消费者：第一版把 --button-min-height 也改成 rem，顶栏图标按钮从 40 长到 50、撑出 40px 高的顶栏，整遍对照作废；收窄成只动输入框令牌、行内按钮显式改用同一个令牌才干净。③ "同排等高"要在任意字号下成立，行里的按钮和输入框必须吃同一个会缩放的高度；按钮令牌有意保持 px（全局 button 都吃它），所以筛选行按钮要显式指向输入框令牌，不能各吃各的
```

```yaml exp
id: EXP-036
source: incident/2026-11-24-i30-focus-guard-exemption（台账 I30；用户截图：报表页鼠标点空白处后整块内容区留一圈主色描边，导出按钮压在左竖线上。scripts/verify-focus-rings.mjs 静态面 A（2026-11-22 折叠钮紫竖条事故后加，已接 pre-commit）本来就扫 :focus 画环，也扫到了 .unified-tab-content:focus，却把它列进"程序化聚焦容器"豁免——理由是"切 tab 后代码把焦点放进内容区"。对照代码：面板 tabIndex={0}，全库没有对它的 focus() 调用，鼠标点面板空白处即获得焦点）
class: 守卫豁免×理由未经代码核实
mechanism_slice: guard-exemption × unverified-assumption × blind-at-the-failing-element
disposition: GUARD
guard: enabled — verify-focus-rings.mjs 静态面 A 的豁免改为必须带代码证据（hasProgrammaticEvidence）：豁免类名须出现在 TSX 里同一元素声明 tabIndex={-1} 的标签上，证据缺失的豁免不生效。名单只剩 pw-commit-bar（DraftCommitBar.tsx 声明 tabIndex={-1}，PersonWorkload.tsx 里 commitBarRef.current?.focus() 主动聚焦）
verification: done 2026-11-24 — 变异 A：面板还原 :focus → 静态面报 1 处、--strict exit 1；变异 B：把 unified-tab-content 加回豁免名单但无代码证据 → 仍报 1 处；合法邻近 .pw-commit-bar:focus 不误报；当前代码 0 处
status: enforced
note: 复审一条守卫链要连豁免名单一起看——"写了、接线了"不等于"该场景会红"，这次守卫恰好只在出事的那个元素上让路。豁免是一份断言（"这个元素只会被代码聚焦"），不是注释，必须能对着代码核实；把它写成判据（tabIndex 值 + 声明位置），代码一漂移豁免自动失效。反例：我核对 .pw-commit-bar 是否还存在时，grep 输出被 head 截断，误判成死规则、把它的 :focus 改成了 :focus-visible，事后查到 PersonWorkload.tsx:573 才还原——否定性结论（"代码里没有"）必须看完整输出再下
```

```yaml exp
id: EXP-037
source: incident/2026-11-24-i30-side-edge-flush（台账 I30；报表页顶栏没有左边距，导出按钮贴着页签内容面板左边缘（间距 0），同页筛选带内容缩进 17px、下方卡片 33px；设置页全部内容贴面板左右边缘 0px，「保存」按钮被键盘焦点框压线（独立评审发现——我的贴边普查只查了面板顶部 160px）。面板的键盘焦点框画在边缘内侧 2px。EXP-001 之后加的贴边检查只量"悬停后距容器顶边"，左右边缘是盲区；页签外壳只把顶部留白收成契约 --page-top-gap，左右留白各页自定：项目 38 / 人员 40 / 报表顶栏 0 / 设置 0）
class: 几何贴边×容器侧边边缘
mechanism_slice: control × container-side-boundary × inset-contract-missing
disposition: GUARD
guard: enabled — scripts/check-control-box.mjs 的 C4（评审配方）：对每个页签面板，沿左右边缘内侧 1px、每 6px 取 elementsFromPoint，排除面板自身与它的祖先，栈顶是交互元素或含直接文字即 FAIL；下边缘不查（滚动内容在那里被裁是正常的），加载态不计。已登记自测并接在 verify-tier 批次档（改到样式或共用控件时）与里程碑档（无条件），全部 22 个页签页在 20px 档量
verification: done 2026-11-24 — 真实文件变异：报表页头缩进去掉 → 6 组红（C4，5 个报表页签）；设置页内边距还原 → 4 组红（C4：「保存」按钮与标题贴左边缘）；恢复后全绿。自证里 C4 另有一份注入必红
status: enforced
note: "贴边"事故的第三次命中（EXP-001 顶边、收件箱录入按钮顶边、这次左右边）。页签外壳把顶部留白收成了共享契约，左右留白没有，同一个页面里三种缩进（0 / 17 / 33）就是这么来的。修法不是给按钮补一个边距，而是让它与下方第一行控件对齐（报表页头取筛选带同样的缩进，设置页根容器给 1.5rem）。检查范围要跟着契约走：契约只写了顶边，检查就只量顶边——补契约的同时补检查面。普查同族时别把"贴边"默认成只发生在页头：我只量了面板顶部 160px，设置页贴边是独立评审沿全高做命中测试才找到的
```

```yaml exp
id: EXP-038
source: incident/2026-11-24-i30-selftest-negative-space（台账 I30 余项；给 check-control-box 加"表格操作列按钮等高"断言时，Math.min 漏了展开符——相等的高度被当成 NaN 比较，全量 31 组里 11 组误报。自证当时是绿的：它的"干净页面"只放了报表页，而报表页没有表格操作列，新断言在自证里一次都没走到"相等"这个分支）
class: 自证干净样本×断言负空间
mechanism_slice: selftest-clean-sample × assertion-never-exercised × typo-stays-green
disposition: GUARD
guard: enabled — scripts/check-control-box.mjs --selftest 的干净样本按断言的负空间选页：报表页（筛选行 / 页签面板 / 图表 / 页头）、人员页（表格操作列，一格四颗钮）、迭代页 150% 档（挂接下拉，须先点开卡片）。每条断言除了"注入必红"，都要在干净样本里真的跑过"应当通过"的那一侧；跑不到的准备动作会让对应的必红用例缺项（150% 档那条同时证明不是空转）
verification: done 2026-11-24 — 把 Math.min 的展开符再去掉 → 自证「干净页面」报 1 条误报而红（之前同一处笔误在自证里是绿的）；恢复后 6 例全过
status: enforced
note: "注入必红"只证明检查会报，不证明它在该安静的时候安静。给检查脚本加一条新断言时，先问干净样本里有没有一个页面会让它走到"相等 / 装得下 / 没压到"的那一侧；没有就补页面。否则断言里的笔误要到全量实跑才暴露——这次好在是接线的同一轮，否则就是下一次批次档莫名其妙 11 组红
```

```yaml exp
id: EXP-039
source: incident/2026-11-24-i30-allowlist-dead-rule（台账 I30 余项；lint:ui 规则 14 的白名单里有一条 .timeline-date-picker，备注写的是"当前页面状态不渲染，未量到"，到期复核的打算是"先让它渲染出来再量"。续查：全库没有任何组件使用这个类名，它是废弃样式——"没渲染"其实是"不存在"）
class: 白名单条目×未查运行时可达性
mechanism_slice: allowlist-entry × unverified-reachability × dead-rule-frozen-with-expiry
disposition: GUARD
guard: enabled — lint:ui 规则 14c（scripts/lint-ui-css.mjs）：控件盒白名单条目的类名必须出现在 client/src 的组件源码里（不含测试与夹具），否则直接报"不可达，删规则与白名单"。白名单只收"活着且确实暂时不改"的违例；活着的条目备注要带量测数字与到期时的二选一（I30 留下的两条：整组 px 紧凑工具条一起换 rem，或把 px 高度写进契约），并有运行时盯防（check-control-box 的 150% 档）
verification: done 2026-11-24 — 变异：把已删除的 .timeline-date-picker 加回白名单 → 规则 14c 报 1 处、exit 1；当前两条（.header-date-picker、.it-attach-select）均可达，0 处
status: enforced
note: 把一条废弃样式登记进白名单，等于给自己安排了一次"到期前先把它救活再量"的返工。"当前状态不渲染"是观察不是结论——渲染与否取决于路由、数据、交互前置，而静态查可达性（全库 grep 类名，含动态拼接，排除测试与归档）更快也更确定。同一次续查里白名单从 3 条缩到 2 条，保留的两条各自写明理由，而不是笼统的"冻结到期转红"
```

```yaml exp
id: EXP-040
source: incident/2026-11-24-native-select-arrow（用户截图：需求工具栏六个筛选下拉的箭头紧贴右边框。实测 Chromium 下箭头右缘距边框内侧约 2px（16px 与 20px 根字号下相同，用户截图上约 1.7px），文字距左边框约 10px；同批首轮探针曾报"20px 下 1px、16px 下 3px"，是量法有误（参考点与阈值不一致、未过变异自证），该数字已被带进提交说明，以本条为准；同类"浏览器画箭头"的下拉主页面有 52 个。改为全局自绘箭头时，既有规则里的 background / padding 简写把新箭头图和右侧留位清掉；追查发现导入页 .import-container .form-select 的 background 简写早已把 .form-select 自带的箭头清没——该页下拉一直没有箭头，无人发现）
class: 下拉规则里的 CSS 简写×清掉别处写好的长写
mechanism_slice: select-scoped-rule × css-shorthand × longhand-erase（background-image / padding-right）
disposition: GUARD
guard: proposed — lint:ui 新规则：选择器含 select 类型选择器、或含已登记的下拉类名（form-select / board-select / it-attach-select / scenario-select）的规则，规则体出现 background 简写即报红（改 background-color 长写）；padding 简写允许，但同一规则或其后同特异性及以上的规则必须给该下拉补 padding-right。类名清单是登记表，新增下拉类须登记
verification: partial 2026-11-24 — 守卫未实现。原缺陷红证：给 .lc-popover-form select 注入 background:transparent（即改回简写），像素级几何 oracle 报"没有箭头图"；同一 oracle 另三处变异（箭头贴边 / 右内边距收到 8px / 还原浏览器原生）各自必红。守卫落地时须补：.import-container .form-select 改回简写必红、只写 background-color 的邻近规则绿、SELF_TEST
status: candidate
note: 简写不是"设一个值"，是"把这一组长写全部重置一遍"。全局给某类元素新增长写规则（箭头图、留位）之后，所有同元素规则里的简写都成了清掉它的手——而且清掉后页面不报错，只是少一个箭头、挤掉一段留白。排查要把规则体一起列出来（只看选择器名会漏掉 input, select 这种共享规则），并且要构造藏在面板 / 弹窗里的表单来量，默认页面上看不到它们
```

```yaml exp
id: EXP-041
source: review/2026-11-24-i33-risk-detail（台账 I33，a12067bf；冲突明细侧栏的脚注、表头说明与后端注释都写"与人员页一致"，侧栏列的却是"分配 / 可用"两个原始数，而人员页显示的是 分配 ÷ 可用率——可用率不是 100% 的人两边对不上。开发库 8 位超负荷人员可用率恰好都是 100%，真实数据核对与走查都发现不了，盲评读 People.tsx 的显示函数才指出）
class: 跨页口径声明×未核对对方显示的口径
mechanism_slice: cross-page-consistency-claim × displayed-derived-ratio × raw-values-shown
disposition: GUARD
guard: enabled — client/src/lib/__tests__/riskDetails.test.ts：利用率 = 分配 ÷ 可用率 × 100（"the number the People page shows"），可用率 0 显示"—"；client/src/pages/__tests__/Projects.test.tsx 钉侧栏对可用率非 100% 的人另列分配与可用率；tests/integration/api/board-feed.test.ts H2 钉明细里的分配与可用率等于 personUtilizationRows（人员页接口原样返回的函数）的同人两字段
verification: done 2026-11-25 — 变异：utilizationPct 改成直接返回分配比例 → riskDetails 单测红；去掉可用率 0 的分支 → 单测红。H2 随实现先红后绿
status: enforced
note: "与某页一致"是可证伪的声明，写进界面之前先打开那一页的显示函数看它渲染的是什么——原始值、派生比率还是别的。原始数据全是整数巧合（可用率 100%）时，"同源"不等于"同显示"。同批做法：列的定义写进常显说明，而不是只放在悬停提示里
```

```yaml exp
id: EXP-042
source: review/2026-11-24-i33-risk-detail（台账 I33；页面检查回放的录制数据里没有冲突 / 逾期行，侧栏"风险"区从未被任何渲染时刻的检查走过；新用例夹具里两人可用率又都是 100%，可用率非 100% 这一支也没有测试走到）
class: 录制数据×目标状态缺失
mechanism_slice: recorded-data × target-state-missing × never-exercised
disposition: DECISION
decision: I33 详卡 §4（2026-11-24，实现侧自决并留痕）——runtime-data.json 的 board-feed 键从运行中的服务重刷（47 → 48 行，15 行有冲突、3 行逾期）；不加"录制必须含目标状态"的守卫：哪些状态该在录制里没有通用答案，仍靠 EXP-034 的流程（改了接口返回就刷录制键）。真实数据里没有可用率非 100% 的超负荷人员，这一支只由单测与走查覆盖
status: enforced
note: 与 EXP-034 不是一回事：那条是"录旧了"，这条是"从未录到"。回放录制的检查全绿时，先问录制里有没有你要看的那一行
```

```yaml exp
id: EXP-043
source: review/2026-11-24-i33-risk-detail（台账 I33；逾期天数按地址里的参考日算、冲突负荷按今天算，而页面上没有显示参考日——从首页告警带着历史参考日进来时，"已逾期 N 天"读者会拿今天去数）
class: 同一面板内两个指标参照日不同源
mechanism_slice: panel-metric × reference-date-source × mixed-window
disposition: GUARD
guard: enabled — client/src/lib/__tests__/riskDetails.test.ts：参考日不是今天时文案带"截至 <日期>"、是今天时不带；tests/integration/api/board-feed.test.ts H6 钉逾期行带 overdue_reference_date、不逾期的行不带
verification: done 2026-11-25 — 变异：去掉 overdueLine 里的参考日分支 → 单测红
status: enforced
note: 指标依赖一个页面上看不见的参数（地址参数、全局状态）时，要么把它显示出来，要么别让两个指标各用各的。天数还要写明是日历日
```

```yaml exp
id: EXP-044
source: review/2026-11-24-i33-dialog-footer（台账 I33，001f0bad 的盲评；贴底操作区修好了"按钮可见"，却在报告者条件下让键盘焦点落到被操作区完全盖住的控件上、弹窗不滚动——「添加人员」的"状态"、「新建分配」的"可计费分配"，后者默认勾选、不滚动看不到）
class: 贴底操作区×被盖住的控件×焦点
mechanism_slice: sticky-footer × covered-control × focus-scroll
disposition: GUARD
guard: enabled — scripts/check-dialog-footers.mjs D4：可滚动弹窗从第一个字段逐次 Tab 到进入操作区，每一步焦点控件下沿在操作区上沿之上（14 弹窗 × 3 条件；接批次档与里程碑档）；契约测试钉 scroll-padding 与组件里的 onFocus 兜底
verification: done 2026-11-25 — 自证：把焦点保护两层拿掉（scroll-padding 归零 + 捕获阶段截住 focusin）→ D4 报「status 控件下沿 857 / 操作区上沿 788」；干净 0 条
status: enforced
note: 浏览器只看控件在不在滚动视口里，不知道下面贴着一块操作区；而且对"已经在视口里"的控件不为焦点滚动——样式层的 scroll-padding 只在浏览器决定要滚的时候才起作用，组件里要有兜底。修"看得见"时同时问"点得到吗、键盘到得了吗"
```

```yaml exp
id: EXP-045
source: review/2026-11-24-i33-dialog-footer（台账 I33；贴底停在滚动容器内容盒的底边，弹窗自己的底部内边距那 30px 露出正在滚过的内容，被弹窗下沿切断）
class: 滚动容器内边距区×贴底停位
mechanism_slice: scroll-container-padding-strip × sticky-stop-position × painted-content
disposition: GUARD
guard: enabled — scripts/check-dialog-footers.mjs D5：贴底时操作区带向下平移的实心阴影（深度 ≥ 内边距带高度），滚到末尾与不滚动时不带；契约测试钉写法并要求带子 pointer-events: none
verification: done 2026-11-25 — 自证：box-shadow 置 none → D5 报"遮盖向下 0px，这一条带有 30px"；另一条弯路自证：改用伸到操作区下方的伪元素来盖 → 它算进可滚动范围（多 10px），滚到末尾消失后停位变化 → D2 当场报红
status: enforced
note: 盖住一条带的办法不止一种，选不参与布局、不进可滚动范围的那种（实心阴影）；伪元素是真实盒子，会改滚动范围。带子还要 pointer-events: none——伪元素默认参与命中测试，罩住的控件点不到（场景页的状态检查抓到，283b176e）。量 scroll-state 容器查询的结果要等两帧：同一段脚本里改完滚动位置立刻读，读到的是滚动前的状态
```

```yaml exp
id: EXP-046
source: review/2026-11-24-i33-dialog-footer（台账 I33；001f0bad 的改动前后对照只比了"操作区按钮在不在可视区"和"不滚动的弹窗逐像素相同"，没有比"滚动起点看得见的表单控件"——修复把报告者条件下原本露出的最后一行换成了被盖住）
class: 修复目标指标×被挤走的可见性
mechanism_slice: fix-target-metric × displaced-visibility × before-after-scope
disposition: DECISION
decision: I33 详卡 §1（2026-11-25）——不加"改动前后滚动起点可见控件集合只增不减"的对照检查；后果由 check-dialog-footers 的 D4（焦点可见）与 D6（滚动起点有"下面还有内容"的提示）承担
status: enforced
note: 改动前后对照的清单要包括"修复目标之外、同一块区域里原本看得见的东西"：可见的控件集合和它们的位置。只对照目标指标，等于把新问题留给下一位评审
```

```yaml exp
id: EXP-047
source: review/2026-11-24-i33-dialog-footer（台账 I33；check-dialog-footers 只查清单里的 14 个弹窗，没有"全部已登记或已豁免"的检查；本次改了 IntakeTriageDialog 的操作区，它却没有任何渲染证据——入口只在 status=new 的录入行上，开发库里没有）
class: 检查清单×清单外成员无豁免记录
mechanism_slice: check-family-list × unlisted-member × exemption-without-expiry
disposition: DECISION
decision: I33 详卡 §1（2026-11-25）——不在本批加"每个弹窗要么在清单、要么在带理由和到期日的豁免表里"的提交时刻静态检查；未量的三个（IntakeTriageDialog、TagManagerDialog、ScenarioMergeModal）记在详卡
status: enforced
note: 与 EXP-036、EXP-039 同族相邻（那两条是"白名单 / 豁免条目本身没核实"，这条是"清单外的没人管"）。清单型守卫上线时，同时写下"什么不在清单里、为什么、什么时候回来看"
```

```yaml exp
id: EXP-048
source: review/2026-11-24-i33-board（台账 I33，看板整页盲评；浏览器字号 20px 下默认列宽截断迭代窗口、外部编号、组件名——列宽是 px 定值、字号是 rem。16px 下迭代与组件 0 处截断）
class: 表格列宽px×字号rem×浏览器默认字号
mechanism_slice: px-column-width × rem-font × browser-default-font-size
disposition: DECISION
decision: D33（2026-11-25，用户裁决：维持现状）——默认列宽保持 px 定值，不随浏览器字号放大；被截的文字用列宽菜单的"自适应列宽"解决（79ad844d、b877d67a）。实现侧推荐的"文字类列随字号放大 + 收起组件 / 版本 / 代码规模"未被采纳，量测数字与理由留档在 I33 详卡 §6。别再向用户提这件事
status: enforced
note: 与 EXP-035 同机制，换的是宽度这个属性面：lint:ui 规则 14 只管表单控件高度，check-control-box 只量控件盒，都量不到表格列。给用户出选择题时先量再劝（同 EXP-B22）：把每个做法在用户自己的窗口和字号下的列数、横向滚动、被截行数列成表，用户一眼能判断值不值；推荐被否也是结论——记下理由，下次别重新提
```

```yaml exp
id: EXP-049
source: review/2026-11-24-i33-board（台账 I33，看板整页盲评；任务视图芯片"有冲突 13"，接口里冲突标记是 15 行。举证：芯片数的是本看板上的需求类型行；多出的 2 行是别的项目类型的常驻事项，不在这块看板上显示）
class: 摘要计数谓词×行标记谓词各算各的
mechanism_slice: summary-count-predicate × row-marker-predicate × hidden-rows
disposition: DECISION
decision: I33 详卡 §6（2026-11-25）——不改：芯片口径与本页行一致。"别的项目类型的常驻事项有冲突但没有任何地方显示"记为已知缺口
status: enforced
note: 同屏两个数不一致时，先举证差在哪几行，再决定是改数还是写口径说明。差出来的行往往指向一个没人显示的角落
```

```yaml exp
id: EXP-050
source: review/2026-11-24-i33-board（台账 I33；作为证据的 20px 截图里工具栏被裁、两个下拉顶部被切、"默认 / 我的视图"出现两份，评审据读图提出质疑；评审自己把根字号设成 20px、等布局稳定后量，工具栏四向被裁为 0。取证脚本在改根字号后立刻截了图）
class: 取证时机×改根字号后布局未稳定
mechanism_slice: capture-timing × root-font-change × unsettled-layout
disposition: NIT
expires: 2026-12-31
status: candidate
note: 改根字号的截图先等布局稳定（至少两帧）再截；交给评审的证据被自己的取证方式污染，评审会把它当产品问题追一轮
```

```yaml exp
id: EXP-051
source: incident/2026-11-25-demand-board-filter-lists（需求页筛选栏六个原生下拉换成基于 Radix 下拉菜单原语的自绘列表。实测 1366 宽度下最右一个列表右缘伸出窗口 0–16px，原语的避让纹丝不动，也不报错）
class: 固定定位面板类×原语定位容器×零尺寸
mechanism_slice: popover-position × primitive-wrapper-size × collision-avoidance
disposition: GUARD
guard: enabled — tests/unit/meta/filter-select-contracts.test.ts「list takes part in sizing the positioning wrapper」：.lc-popover.board-filter-pop 必须声明 position 为 relative（.lc-popover 自身是 fixed，被这条有意覆盖；复合选择器让这次覆盖不依赖样式表的加载顺序）
verification: done 2026-11-25 — 变异：把该条改回 position 为 fixed 并去掉高度上限 → 契约测试恰好 2 条红（本条与 EXP-053 那条），其余 10 条绿；恢复后 12 条全绿。真实页面：改前 1366 / 1360 / 1350 宽度下列表右缘伸出窗口 0–16px，改后稳定留 8px
status: enforced
note: 定位原语（Radix 的 popper）量的不是浮层元素本身，而是它外面那层定位容器。把一个靠 fixed 贴屏的面板类挂到原语的内容元素上，面板脱离文档流，容器量出来是 0×0——原语从此永远认为"放得下"，不避让、不翻转、不报错。复用既有面板类做原语的内容前先看它的 position，是 fixed 或 absolute 就在复合选择器里改回占位。排查时的陷阱：列表已经摆好之后手工调用定位库能正确避让，那证明不了接入是对的（那时容器已经被内容撑开或坐标已经是相对的）
```

```yaml exp
id: EXP-052
source: incident/2026-11-25-demand-board-filter-lists（同一批。先实测到鼠标点选后框上留一圈键盘焦点环；为压住它拦掉了焦点归还，盲评又查出之后按 Tab 会跳回页头）
class: 脚本焦点×操作方式×焦点环与Tab起点
mechanism_slice: primitive-focus-return × input-modality × ring-and-tab-start
disposition: GUARD
guard: enabled — 组件单测「after choosing with the pointer the box takes the focus back…」（鼠标点选后框必须拿回焦点，且 data-modality 为 pointer）；契约测试「focus that came from the pointer draws no ring…」与「row ring is drawn only while the keyboard is driving…」
verification: done 2026-11-25 — 变异：在 onCloseAutoFocus 开头加回"鼠标操作时不归还焦点" → 单测恰好 1 条红，其余 10 条绿；恢复后 11 条全绿。真实页面：鼠标点选后框有焦点、box-shadow 为 none，按 Tab 到下一个筛选框（改前跳到页头的主题切换钮）
status: enforced
note: 菜单原语打开列表时把焦点交给行（鼠标悬停也会），关闭时把焦点送回触发器，浏览器对这种脚本焦点按"键盘焦点"画环。为了"鼠标不留环"而拦掉焦点归还，是把一个看得见的问题换成一个更隐蔽的问题——焦点落到 body，下一次 Tab 从文档开头走。让焦点照常归还，用组件自己记录的操作方式（pointer / keyboard）决定画不画环。切换操作方式时，框和列表内容上都要监听指针按下：只在指针移动或框的 pointerdown 上切，键盘打开后鼠标原地点击一行（没有 pointermove）就会留环
```

```yaml exp
id: EXP-053
source: review/2026-11-25-demand-board-filter-lists（盲评 G-3。录制数据里每个列表最多 9 项，开发时看不出来；让接口返回 40 个标签后复现）
class: 浮层高度上限×视口与下方可用高度
mechanism_slice: popover-max-height × available-room-below × entry-count
disposition: GUARD
guard: enabled — 契约测试「list opens under the box … never taller than the room below the box」：.lc-popover.board-filter-pop 的 max-height 必须取 var(--radix-dropdown-menu-content-available-height)
verification: done 2026-11-25 — 变异：去掉这条 max-height → 契约测试红（与 EXP-051 同一次变异里 2 条红）；恢复后绿。真实页面（接口返回 40 个标签，1907×892 与 1366×768）：列表高 700.5 / 576.5px，下缘距窗口 7.5px，内部可滚动；End 键滚到并选中最后一项，鼠标在列表内滚动不带动页面
status: enforced
note: 通用弹层类的 max-height 多半写成按整个视口算，那是给贴屏用的。同一个类挂到从页面中部打开的下拉列表上，条目一多（这里约 22 项起）就伸出窗口下沿，而列表自己的滚动要到视口高度才触发——够不着的条目永远够不着。造长列表要造"真数据"（让接口多返回）：直接在页面里克隆行，原语不认识克隆出来的行，键盘、滚动都验证不到
```

```yaml exp
id: EXP-054
source: review/2026-11-25-demand-board-filter-lists（盲评 G-5。汇报里写了"控件盒检查三档字号通过"，但那份日志的 9 组全是带参数的 /projects?tab=…，没有不带参数的 /projects——需求看板本身没被量过）
class: 检查页面名单×未含承载改动的页面
mechanism_slice: check-job-list × changed-page × log-read-as-coverage
disposition: GUARD
decision: 2026-11-25 我定，没有问用户——需求看板工具栏保持 40px 一档，不随字号长到 50px。理由：这一排的搜索框、筛选框、按钮本来就都是 40px，只有搜索框因为内边距泄漏而变高，修的是泄漏，不是改密度；契约"同排等高，字号调大时仍然同高"的目标已经满足（16 / 20 / 24 / 28 / 32px 下整排 40px，再往上搜索框与筛选框被同一个字号撑到同样高）；使用者字号下整排长到 50px，与他"看板太挤"的反馈相反；这件事不需要他改变任何用法，所以不是他的决策（用户 2026-11-25：不要增加他的决策成本，拿不准就评审后自己定）
guard: enabled — scripts/check-control-box.mjs：页面名单加入 /projects（16 / 20 / 24px 三档）；C2 的行选择器加入 .projects-toolbar；搜索框是"外壳式输入框"（输入框四边无边框、透明，直接父元素带边框），量外层盒子，且只在输入框撑满盒子内腔时才这样量；这一行带文字的按钮也查"装得下一行"；这一行至少量到 8 个控件（ROW_FLOORS），量不到即 C0 红。样式由 tests/unit/meta/req-board-css-contracts.test.ts F-07 钉住
verification: done 2026-11-25 — 加名单、还没修时：/projects 在 16 / 20 / 24px 三档都红（42 / 44.5 / 53 对 40）。修后 34 组全过。自证里四条注入各自恰好在对口的断言上变红：输入框叠回全局内边距 → C2 不等高 [44.5, 40]；工具栏整行隐藏 → C0 没量到登记过的行；输入框缩到 20px 贴底 → C2 没有撑满外层盒子；筛选框压到 18px → C1 按钮装不下一行
status: enforced
note: 一份 PASS 日志只能替它真正量过的页面作证。拿检查结果当覆盖证据之前，先看日志里的页面路径是不是承载改动的那一个；按关键字过滤更容易漏（ONLY=projects 匹配到七个页签加收件箱，恰好漏掉不带参数的 /projects）。给名单加成员时同步加两样，否则新成员是空转的（三方评审 2026-11-25 指出，其中一条是我自己写宽了、误报 31 处之后才改对的）：这一行至少量到几个控件的数量下限，并且只对登记了这一行的页面生效；换了量测对象（从输入框改量外层盒子）之后，被让开的那部分几何——输入框有没有撑满盒子——要另有一条断言看着。"守卫空转 / 把日志当覆盖"这一族已有 EXP-038、EXP-047，本条是第三次命中
```

```yaml exp
id: EXP-055
source: incident/2026-11-25-demand-board-search-box-height（需求看板工具栏的搜索框在根字号 16 / 20 / 24px 下是 42 / 44.5 / 53px，同排其余控件都是 40px；原生下拉时代就这样，因为检查名单里没有这一页，一直没人量到）
class: 全局输入框内边距×外壳里的无边框输入框×浏览器字号
mechanism_slice: global-element-padding × borderless-nested-input × browser-default-font-size
disposition: GUARD
guard: enabled — tests/unit/meta/req-board-css-contracts.test.ts F-07：.board-search 的下限明确是 40px 且与 .board-select 相等；.board-search-input 只保留左右内边距（padding: 0 0.75rem）、min-height 为 0、align-self 为 stretch。运行期由 scripts/check-control-box.mjs 在 /projects 三档字号下量（见 EXP-054）
verification: done 2026-11-25 — 修前 / 修后在 16 / 20 / 24px 下实测：搜索框 42 / 44.5 / 53 → 40 / 40 / 40，同排控件全程 40；贴上沿 2px 点击，焦点落在输入框里；32px 下整排仍 40，36px 下搜索框与筛选框同为 42.5。变异：把输入框的全局内边距加回去 → 自证 C2 红 [44.5, 40]。三方评审（本机两个模型 + 只读子代理，同一份材料）结论一致：修在根因上，无 P0 / P1
status: enforced
note: "带边框的盒子 + 里面一个无边框的输入框"这种外壳结构里，输入框会吃到全局 input 规则的内边距（0.5rem，随字号长），叠在盒子自己的内边距上。16px 下只多 2px，落在等高类检查的容差边上，字号一调大才拉开——使用者的字号是 20px，看到的正是拉开之后的样子。浏览器里普查了 26 个页面、21 个无边框文字输入框，这种外壳结构只有三处：需求页搜索框（本条）、表格气泡里的搜索框与分配页的 20 个表格内编辑框（后两处都自己声明了内边距，不受影响）——清单即范围。修法只去掉造成问题的那一部分（上下内边距），左右照旧：一次把四边内边距都去掉，文字就向图标靠近了 15px，那是没有必要的可见变化（评审指出后改回）
```

```yaml exp
id: EXP-056
source: i34/2026-11-25-board-denoise（第 5 步"悬停编辑提示"。第一版把铅笔放在格子右缘、带衬底盖住文字尾巴；量测发现 SE/MDE 格"人名 + 投入"正好填满 78px 的默认列宽，悬停时最后一个数字被盖掉一半）
class: 悬停提示×内容争位
mechanism_slice: hover-affordance × content-fit × overlay-covers-content
disposition: DECISION
decision: I34 详卡 §6（2026-11-25，实现侧自决）——可编辑格的悬停铅笔不盖字，只放在本来不放字的位置：编号/组件/迭代在悬停时把右内边距加 8px（= 自适应列宽给每列的余量，自适应之后最宽的内容不会新出省略号；平时已截断的格子悬停时少显示一个字）；版本/交付/优先级贴右缘（文字离右缘至少 6px）；数字格在左缘；SE/MDE/实名投入接替行首的人员色点；空格子的短横线原地变铅笔。按内容定宽或内容正好填满的格子里，任何"盖在文字上的提示"都会在某个数据长度下压到最后一个字——先量"文字离格子边多远"，再定提示放哪
status: enforced
note: 量法：对每个可见格用 Range 取文字墨迹盒，与按钮盒比（隔离环境、真实数据、根字号 20px）。两类格子天然没有右缘空位：按钮只有文字那么宽的（组件、迭代——改为铺满格子）和文字加符号正好填满列宽的（人员三列）。代价要如实告知使用者：已截断的格子悬停时再少一个字；默认列宽偏窄（D33）时这一点更明显
```

```yaml exp
id: EXP-057
source: i34/2026-11-25-board-denoise（同上。想用"与悬停底同色"的衬底盖住被截断的文字尾巴；三种写法逐像素量下来都与悬停底差 1–2 级）
class: 同色衬底×逐像素同色假设
mechanism_slice: overlay-backdrop × color-mix × surface-variant
disposition: DECISION
decision: I34 详卡 §6——不用"同色衬底"盖内容，改结构让内容不进入提示的位置（见 EXP-056）。实测：悬停底写作 `background: color-mix(in srgb, var(--neutral-surface-tint) 10%, transparent)` 时，Chrome 把计算值给成 oklab（约 #797979 / 0.1），渲染结果比 `color-mix(同一式子, 行面)` 合成的算术值深 1 级（浅色）/ 2 级（深色）；改成"不透明行面 + 同一 10% 渐变层"仍然浅 1–2 级，并带抖动图案。衬底要跟着普通行/SR 行/子行/命中行和两个主题变，每一处都是一次合成路径的差异
status: enforced
note: 需要看起来是同一个颜色的两块，尽量让它们出自同一条 CSS 声明、同一个合成路径；做不到就别用遮盖，改结构。量同色用截图解码后的像素扫描线（一行里逐像素比对），computed color 相等不算数
```

```yaml exp
id: EXP-058
source: i34/2026-11-25-board-denoise（前端盲评 F1/F2/F3。需求台的状态徽标改成了带下拉箭头的按钮，弹层加了 role="menu" / "menuitem"，却没补菜单的键盘行为：方向键不动、焦点不进菜单、按 Tab 焦点跳走而菜单还开着；表格滚动后弹层留在原地）
class: 角色声明×键盘处理来源
mechanism_slice: aria-role-declared × keyboard-handler-origin × scroll-detach
disposition: GUARD
guard: enabled — Projects.test.tsx 的「Status menu」组：打开后焦点在第一个可操作项上，ArrowDown / ArrowUp / Home 在项间走，菜单里每个按钮都有 menuitem 角色，Esc 关闭并把焦点还给徽章，焦点走出弹层即关，表格滚动即关。实现在 LifecycleCellControls（打开即聚焦、失焦关、scroll 捕获阶段关、Esc 还焦点）与 LifecycleStateList（方向键）
verification: done 2026-11-25 — 变异：去掉"打开即聚焦" → 键盘用例红；恢复后绿。真实页面（主开发环境、根字号 20px）：7 项、首项聚焦、ArrowDown 移到下一项、Esc 后焦点在徽章、滚动表格后弹层关闭
status: enforced
note: 给自绘浮层补 ARIA 角色时，角色是对行为的承诺——同一批里把键盘行为补齐，或者不要加角色。"新浮层优先用 Radix 原语"仍是首选；这里因为弹层里要放小表单才沿用自绘
```

```yaml exp
id: EXP-059
source: i34/2026-11-25-board-denoise（前端盲评 F5 报"子行编号格、迭代格上悬停铅笔压住文字 10px"；3 倍像素截图显示文字在铅笔前截成了省略号。评审量的是文字的 Range 盒——排版宽度，被裁掉的部分并没有画出来。另：实现侧第一轮探针每族只取第一个样本，恰好都是顶层行）
class: 量法与抽样×裁剪与行族
mechanism_slice: overlap-probe × range-rect-vs-painted × sample-covers-row-kinds
disposition: DECISION
decision: I34 详卡 §7.3——判"提示是否压住文字"不以 Range 盒为准：要么看截图像素，要么拿文字的截断边界（内容盒右缘）与提示的位置比。抽样必须覆盖每一种行族（顶层 / SR / 子行）× 每一列，子行的内容通常更长
status: enforced
note: overflow: hidden + text-overflow 的元素里，文字节点的 getClientRects 仍然给完整宽度。量"画出来的部分"只有两条路：截图，或自己按内容盒裁剪。探针里每族只取第一个可见样本，等于只量了一种行
```

```yaml exp
id: EXP-060
source: ledger/I35补（2026-11-25 交付前盲评；用户批准报表图表批次后，实现只去掉图的截断，两张"高需求"表仍 slice(0,5)；提交说明与台账写成"图/表列全部项目"——17 条报表流程用例与重录的 1366 视口基准都没有覆盖表格行数）
class: 同一实体的多个呈现×各自隐式截断×无计数身份断言
mechanism_slice: one-entity × multiple-presentations × independent-truncation × count-identity
disposition: GUARD
guard: enforced — tests/e2e/suites/reports/demand-report-accuracy.spec.ts：卡片数 N 与"高需求项目"表标题（N>5 时含 top 5 of N）、tbody 行数 min(N,5) 三者绑定；渲染单测断言 16 行时标题带后缀且只有 5 个详情链。变异：还原 maxRows=5 且去后缀 → 渲染用例红；标题/行数与卡片脱钩 → 流程用例红
verification: done 2026-11-25 — 盲评按代码与状态快照（domNodes 只增加了 bar 节点）发现表行数未变；修复后报表流程用例 7 条全绿、像素两档 0.00%
status: enforced
note: 并行实现把"卡片 16、图 10"当成图表问题修掉，表是第三个呈现（slice(0,5)），没人再核对。声称"全部列出"之前，先按实体数一遍它在这页出现几次（卡片 / 图 / 表 / 导出 / 提示框），每处各自的 maxRows/slice 都要么去掉、要么在可见标题写明"前 N（共 M）"。覆盖证明要用渲染层断言：helper 长度、首屏截图、h3 可见都不算——17 条用例只查了 h3 在不在。横向条形图按行数压缩，480px 硬顶在约 28 行以下可读（16 行约 28px/行），超过就要固定行高滚动或改表格（登记在 I35）
```

```yaml exp
id: EXP-061
source: i51/2026-11-28-demand-board-interaction（筛选状态变化时整页骨架把工具栏与焦点一起卸载；评审又指出占位期旧计数无标识、空态在加载期冒充"无结果"）
class: 异步筛选×整页骨架×占位数据上下文
mechanism_slice: async-filter × skeleton-replaces-controls × placeholder-context
disposition: GUARD
guard: enforced — client/src/pages/__tests__/Projects.test.tsx 的 I51 用例：切状态筛选时 filter-bar 不卸载且焦点回到触发框；占位期 data-placeholder=true / aria-busy=true / 计数带 Updating；同键重取只有 aria-busy 不降透明；上一档为空时加载期不显示空态；client/src/lib/__tests__/boardPlaceholder.test.ts 钉住"只在同场景/参考日沿用"
verification: done 2026-11-28 — 变异：去掉 placeholderData → 工具栏用例红；data-placeholder 改绑 isFetching → 同键重取用例红；去掉 key[3]/[4] 判断 → helper 用例红
status: enforced
note: 换查询键就 return 整页骨架，会把工具栏（及其焦点）一起卸载；用户正在操作的筛选框消失，焦点掉 body。占位数据不是新结果：要限定同一上下文（场景/日期），降透明只绑占位、空态等真实结果，计数要写出"更新中"
```

```yaml exp
id: EXP-062
source: i51/2026-11-28-demand-board-interaction（定位高亮不消退；评审抓出参考日 URL 会话首次定位被"提前判缺"丢弃、折叠子行有数据但不在扁平行集里）
class: 待办定位×查询 settle 状态×可渲染行集
mechanism_slice: pending-locate × query-settle-state × renderable-row-set
disposition: GUARD
guard: enforced — Projects.test.tsx 的 I51 用例：参考日 URL 首次定位在新键 pending 时不丢、settle 后闪；折叠 SR 子行定位先展开祖先再闪；真实结果不含目标行时丢弃；定位高亮 900ms 后退；同一行连续保存用 nonce 重开窗口
verification: done 2026-11-28 — 变异：去掉 isLoading/projects 闸门 → 参考日用例红；禁用祖先展开 → 折叠用例红；去掉 flash effect → 原定位用例红
status: enforced
note: "定位"是入口承诺，不是一次 setState。清筛选可能换服务端查询：新键没 settle 前不能判"行不存在"；数据里存在 ≠ 会渲染（折叠子树）；等待的动作要能丢弃、要有超时退场，否则会变成迟到的闪烁
```

```yaml exp
id: EXP-063
source: i53/2026-11-28-board-guard-repair（看板守卫先因两个陈旧定位器崩溃、后 49/57；四组规则仍按 2026-09-23 的字阶/行高/颜色口径）
class: 守卫规则×设计变更×死条目
mechanism_slice: guard-contract × design-scale-change × dead-entries
disposition: GUARD
guard: enabled — scripts/verify-boards.mjs：字阶从当前 14/12 × 400/500 生成并检查"每个档位页面都出现"（死条目红）；行高 40/41（41=40+1px 边框）；状态色只数状态信号（身份点头像/人员点/标签点豁免，≤5/行）；气泡字号只许 12/14；详情引用码用 API 定位，避免弹层吃掉点击
verification: done 2026-11-28 — 61/61 PASS（修前崩溃、49/57）；两处 w600（激活任务视图芯片、P1 优先级）按 2026-09-23 裁决改 500；projects 视觉 20/20、像素差 ≤0.06%
status: enforced
note: 守卫红了几个月就不再是守卫——设计字阶/行高/颜色口径变了要同步改规则，并给"白名单里的值必须真的出现"的死条目断言；否则规则只是把旧设计冻住，崩溃点也没人修。身份色（头像/人员点/标签点）与状态信号要分开数
```

```yaml exp
id: EXP-064
source: i54/2026-11-28-roadmap-date-height（I30 最后一条 px 白名单；日期框改 0.9×input token 后 20px 下比 40px 导航按钮高 5px）
class: 控件盒×全局按钮 px min-height×同排
mechanism_slice: control-box × global-button-min-height-px × same-row
disposition: DECISION
decision: 路线图表头日期框高度改为 calc(var(--input-min-height) * 0.9)（36/45/54），文字随根字号且不裁；同排导航按钮保留全局 @--button-min-height 40px。使用者 20px 字号下日期框比按钮高 5px，作为导航簇已知边界记录；若觉得不齐，整组导航按钮一起换 token，不单改日期框。
status: enforced
note: 全局 --button-min-height 是 px 保底，输入框/下拉随 --input-min-height 长；同一行只改一个控件会在使用者字号下出现 5px 级差。要么整行一起换 token，要么在台账写明已知边界并保留运行时文字装得下断言。控件盒白名单清零后，规则 14 只剩防新增，不再有到期债。
```

```yaml exp
id: EXP-065
source: i55/2026-11-28-board-placeholder-followups（I51 评审余项：参考日变化仍整页骨架；空态占位期整块隐藏造成高度抖动与动作节点替换丢焦点）
class: 占位上下文×参考日×空态动作节点
mechanism_slice: placeholder-context × reference-date × empty-action-node-identity
disposition: GUARD
guard: enforced — boardPlaceholder.test：同场景不同参考日仍沿用、换场景不沿用；Projects.test：参考日期定位时 filter-bar 不卸载且 data-placeholder=true；上一档为空时占位期空态文案 Updating、动作按钮是同一个 DOM 节点；变异：恢复参考日比较→红、隐藏空态→红
verification: done 2026-11-28 — 146 例组件/helper 绿；1366×20px 真浏览器探针：空态/占位/落定高度均 123px，占位文案 Updating，焦点留在 lifecycle-filter；两处变异红
status: enforced
note: 参考日只改逾期标志、不改需求行集合，同场景可以沿用占位；空态占位要保留同一块与同一按钮节点（两个条件分支会换节点丢焦点），只换文案与动作。高度稳定的证明是"同槽位只换字"的真浏览器量测，不是把空态藏起来
```

```yaml exp
id: EXP-066
source: incident/2026-11-27-iterations-pool-spine-shape（同一天同一条装饰的第二次用户截图：上午 c985bcff 父行告警条压字，下午用户圈出同一条的两端问"是截断吗"）
class: 装饰条×承载盒圆角（内阴影随圆角变形）
mechanism_slice: inset-edge-bar × host-border-radius（与压字那条的"装饰 × 文字净空"并列，不是同一切片）
disposition: GUARD
guard: enforced — tests/unit/meta/iterations-pool-css-contracts.test.ts 第二条：`.itp-group--alert` 内阴影贴边条所在一侧（x>0 → left）的上下两个角必须是 0；与第一条同文件、同接线（Iterations.css 变更即跑，verify-map 的 jest:source-contracts）
verification: done 2026-11-27 — 修复前新断言红（规则体只有 box-shadow），加两个直角后绿。真实页面（真实数据、根字号 20px、2550 宽、4 倍缩放逐行量）：修复前父行竖条首行落在 290.00–293.75（右移 4px），约 5px 后才回到 286.00–289.75；修复后每一行都是 286.00–289.75。深浅两主题、父行带告警子行不带（孤立一条）与都带（连成一串）两种都量过。全站 11 个主要页按同一谓词普查（内阴影贴边条 × 同侧圆角 × 裁切祖先）只命中这 2 个父行；对照：子行告警条 0 命中、修复后 0 命中
status: enforced
note: 内阴影画在元素自己的圆角盒里：父行圆角 0.25rem、条宽 0.1875rem，圆角比条宽大，条的两端各约一个圆角的高度被削成斜尖，接上子行的直条就成了半个括号。示意图（trial.js 的 .mk-group-row / .mk-group-row--alert）就是这一对规则，实现原样照搬，第一版像素基线把它录成了参照——上午修压字时重录的基线里仍有它。为什么同一天重犯：上午的同类枚举只按"文字离装饰 < 2px"一个谓词扫（tmp/paint-scan.mjs），守卫只钉"内边距 ≥ 条宽 + 2px"一个数，都没有把"竖条自己"当对象枚举失效模式（两端形状、与相邻段的接续、是否被容器裁切）。装饰件的同类清单按它自己的失效模式列，不按用户报的那个症状列；从示意图搬实现时，装饰件按设计意图（"竖条"）核对渲染结果的两端与接续，不只核对行内结构有没有丢。全库内阴影贴边条只有 3 条规则（本页 2 条 + App.css 的 .requirements-row--hit，其宿主无圆角），暂不升全站守卫；第二个页面采用"圆角行 + 内阴影贴边条"时再把普查升成渲染时刻检查
```

```yaml exp
id: EXP-067
source: layout-audit/2026-11-28-roadmap-month-header（推送前版面体检：路线图 4月标签被 5 月格子盖住，1366/1600 两档）
class: 月份表头×首月部分宽度×最小宽度撑开
mechanism_slice: partial-first-month × min-width-override × opaque-neighbor-cell
disposition: GUARD
guard: enforced — client/src/lib/__tests__/roadmapMonthCells.test.ts：首月从视口中间开始时只取可见宽度、相邻月 left 连续、放不下的标签不画；布局体检 projects-roadmap 两档 0 findings
verification: done 2026-11-28 — 修复前首月格子被 Math.max(width,60) 撑到 60px、5 月起于 14.33px，4月标签 75% 被不透明格子盖住；修复后首月 14.33px、无标签，5 月起于 14.33px，体检 0；路线图视觉 diff 0.02%（阈值内）、状态档 0 失败
status: enforced
note: 首月从视口中间开始时，给所有月份补最小 60px 会把首月格子撑进下个月，后一个不透明格子把标签涂掉。月份格宽度必须取视口内真实段；标签放不下就不画，不要用撑宽容器解决文字。版面体检的 occluded-text 会按"标签命中点被后一个格子挡住"报出，修复后同一档位归零
```

```yaml exp
id: EXP-068
source: user/2026-11-29-iterations-milestone-labels（迭代页时间线里程碑文字显示为红色小方块；与 EXP-066 同页同机制——示意图→实现丢细节——隔一天第二次）
class: 文字标签×菱形共用状态类（填充落到文字上）；状态色被基础规则盖掉（同优先级写在前面）
mechanism_slice: status-class × carrier-role(glyph/label) × cascade-order
disposition: GUARD
guard: enforced — tests/e2e/suites/features/iterations/iterations-timeline.spec.ts：遍历页面上全部 .itl-ms-label 断言无底色且不带 itl-ms--*；逾期文字色 == 逾期菱形填充色（断言设计本意，不是"某个毛病不在"）
verification: done 2026-11-29 — 变异 A（标签换回 milestoneClass）红，收到 rgb(153,27,27) 底色；变异 B（逾期文字色改回 text-secondary）红，收到 rgb(55,65,81)；还原后绿。真实开发栈 2549×20px（tmp/itl-label-audit.mjs，自证：注入事故形态报 6 个带底色、对比度 1.0）：37 个标签 / 10 个可见，0 底色、0 遮挡，文字对比度 7.09–10.31，文字色与同状态菱形填充逐个相等
status: enforced
note: 为什么没提前发现——三层各一个洞，补上任一个都能拦住。①设计只写了"按状态着色"，没写同一状态在菱形上是填充、在文字上是字色；示意图自己是对的，但它是独立实现（mk- 类），细节只活在它的样式里，照图重写时"同色"被写成"同一样式"。②ui-preflight 交付前第 3 条（2026-11-27 立，同页同机制：改动行按使用者字号 2× 裁切走查）本次未执行——规则是散文，没有东西强制它发生。③验证全绿但无一项看外观：用例只测抽屉功能；自动外观检查回放功能上线前录的旧数据，新标签在它的世界里不存在，绿是空的（"录制比代码旧"提示只覆盖 /api/reporting/*，见 ui-profiles.mjs warnIfReportFixturesStale）。最硬的证据是修的过程中又发生一次：把状态色规则从复合选择器改成单类并挪到基础规则前面 → 类型/样式/真实页面用例三项全绿并已向用户报"全过"，随后按第 3 条放大看实物才发现文字全是灰的。测试与代码出自同一个假设时，看不见这个假设的错。处置：示意图的样式块搬进产品时原样搬、不重写；UI 交付写"已验证"前必须有一张使用者字号 2× 裁切的实物图并看过；状态类用例断言意图（文字色 == 菱形填充）而非单一否定。前提教训：首版断言写"至少 6 个标签"，真实页面短条上只渲染放得下的标签（实收 2），前提要先量再写。遗留（可见行为变化，待用户表态）：--status-warning-text #92400e 与 --status-danger-text #991b1b 在 15px 文字与菱形上几乎不可分。元根因处置（同日第三轮反思）：这一族的共同条件是"结论不需要会失败的证据就能写下，写下的地方没有闸门"，已落成提交时刻的交付声明闸 scripts/check-delivery-claims.mjs（声明 × 证据绑定；规则见 CLAUDE.md「git 与提交纪律」与防线相位账本）
```

```yaml exp
id: EXP-069
source: ui-review/2026-11-29-iterations-checklist-blind-review（交付前盲评 G-1：图例把空心菱形叫"不适用 / 未排期"）
class: 图例条目 × 实际绘制形态
mechanism_slice: legend-state-set × drawn-shape-set × sample-shape
disposition: GUARD
guard: enforced — tests/e2e/suites/features/iterations/iterations-timeline.spec.ts：图例含 "Upcoming" 恰一条、不含 unscheduled
verification: done 2026-11-29 — 真实开发栈 2549×20px：图例 5 条菱形样例形态两两不同（实心绿/红/琥珀、空心实线、空心虚线），文字 已完成/已逾期/5 天内到期/未到/不适用
status: enforced
note: 给新状态加图例时按"时间线上实际会画出来的形态"逐个命名，不按状态枚举抄：未排期的节点没有日期、时间线上不画，却和"不适用"共用一条图例；通用的"关键日期"条目又和空心菱形同形。规则：每种画得出来的形态恰有一个名字，图例文案不出现时间线上不以该形态出现的词，任意两个样例外形不同
```

```yaml exp
id: EXP-070
source: ui-review/2026-11-29-iterations-checklist-blind-review（G-2：抽屉节点清单日期列与操作列按行类型错位 30–60px）
class: 每行各自成网格 × 内容不同的行
mechanism_slice: grid-auto-track × row-type × language
disposition: GUARD
guard: enforced — 同上 spec：全部 .itd-ms-date 左缘极差 ≤1px、全部主操作按钮左缘极差 ≤1px
verification: done 2026-11-29 — 修复前日期左缘按行差 53–60px；首版修复（操作列 minmax(6.8rem,auto)）中文量测全 0、真实页面用例（英文、16px）报红 62px → 8px；操作列改定宽 7.4rem（取中英文两组按钮里较宽的一组）后 zh/en × 16/20px 四种组合 8 行各列边缘极差均为 0、无截断
status: enforced
note: 一行一个网格时，auto 轨道随本行内容变化——少一个"不适用"按钮的行、状态字数不同的行，前面的 1fr 列就变宽，日期和按钮整体平移。只有状态列伸缩，其余轨道定宽。定宽值不能只按中文量：英文按钮宽 2–8px 就把"有两个按钮的行"撑开，中文全绿而英文错位；用例在英文下跑，正好兜住。状态文字放不下时换行不截断（英文 "Overdue by 14 days" 比中文宽）。已完成行一行放不下"状态 · 确认人 · 时间"，拆成状态词一行、确认人·时间一行
```

```yaml exp
id: EXP-071
source: ui-review/2026-11-29-iterations-checklist-blind-review（D-2：门户 11 月迭代"联调"已逾期、"结项"明天到期却都没有名字）
class: 名称避让把不同泳道的标签当成会相撞
mechanism_slice: label-collision × lane × risk-priority
disposition: GUARD
guard: enforced — client/src/components/iterations/__tests__/timelineMath.test.ts：不同泳道横向重叠不算撞；撞上时有风险的先留名字
verification: done 2026-11-29 — 真实开发栈 2549×20px 可见标签 10 → 16，每条进行中的迭代逾期/临期节点都带名字；悬停 12 月迭代显示全部 4 个名字（截图 tmp/milestone-risk-six-real/12-hover-2x-*）
status: enforced
note: placeLabels 把所有可见迭代的标签放进同一条一维 x 轴判撞，但不同项目的迭代上下各占一条泳道，同一个 x 上的两个名字在屏幕上相隔一行。两个迭代都有"联调"时后者被判隐藏——不是"太密"，是模型里没有泳道。排序原先只按 x，左边的已完成节点先占位；现在按 鼠标所在 > 风险优先级 > x。今天线压字同批处理：标签层 z-index 提到线之上，字周用泳道底色描一圈
```
