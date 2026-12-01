# Test Selection Card：分级测试的决策函数

Status: proposed（2026-11-18，试点中）
Owner: Claude/ZCode 会话
Applies to: 所有代码/UI/契约/工具链改动

## 为什么要有这张卡

T0/T1/T2 只描述**执行时机和成本档位**，不回答"这个改动为什么需要这一档"。若把层级当成安全等级，每个局部修复都会被推到全量验证，形成"验证占 60-67%"的既有审计结论。

分级测试的正确决策函数是：

> 先列出可预见故障模式，再为每个故障模式选择**能让它显形的最低成本 oracle**；只有低层环境无法复现该故障时才升级，所有故障模式都有会红的测试后停止。

层级不是声望，证据才是。

## 理论依据

- **Risk-Based Testing**：测试强度由 `风险 = 故障概率 × 影响面` 决定，不由"是不是 UI/后端"决定。
- **Test Pyramid / Testing Trophy**：大量便宜单元/组件测试，少量集成，更少 E2E，全量回归留给里程碑。
- **Oracle Problem**：测试只能回答它能观察的问题。SQLite 类型亲和性需要真实 SQLite；浮层遮挡需要真实浏览器几何；输入归一化只需要纯函数。
- **FMEA**：每个机制切片先问"会怎么坏、用户看到什么、什么测试让坏法显形"。
- **边际信息增益**：一个测试值得跑的条件不是"可能有用"，而是它能排除一个尚未排除的故障假设。若更便宜的测试已能排除同一假设，高成本测试被支配，不跑。

## Test Selection Card（写码前必填）

```text
## Test Selection Card

Changed:
  一句话说明改动。

Fault hypotheses:
  H1: 该改动可能怎样坏。
  H2: 还可能怎样坏。

Oracles:
  H1 → 哪个测试/检查会让 H1 变红（最低成本环境）。
  H2 → 哪个测试/检查会让 H2 变红。

Not run:
  states/visual/E2E/verify:pr 等——逐项写"观察不到哪个 H"或"更低成本测试已覆盖"。

Stop condition:
  每个 H 都有一个会红的 oracle，且没有剩余未覆盖故障假设。
```

硬规则：

1. 每个测试必须绑定一个故障假设；说不出它会红的原因就不跑。
2. 高层测试必须证明一个低层无法证明的故障假设。
3. `verify:pr` 是批末/提交点动作，不是每个小修后的默认动作。
4. 共享面（全局 CSS、共享组件、API 契约、缓存键、审计/verify 工具）单独成批，不混入局部 UI 修复。

### 已填：迭代页第一批（迁移 080 + 迭代写接口，2026-11-26）

```text
Changed:
  迭代加所属项目、关键日期（独立表）、复盘；写接口按合并后的值校验、关键日期三态、
  删除同事务清关键日期；迁移 080 加列建表，回退走原生去列。

Fault hypotheses:
  H1: 迁移回退用构建器去列 → 重建表触发 projects.iteration_id 的"删时置空"，所有挂接丢失。
  H2: PUT 只改开始日期时把迭代写成结束早于开始；改名字撞到别的迭代。
  H3: 关键日期整体替换写错（不清旧行、或越界日期被写入）。
  H4: 复盘写入/清空失效（null 被当成"不动"）。
  H5: 删迭代后关键日期残留（外键未生效时）。

Oracles:
  H1 → IterationsWrite.integration.test.ts「迁移 080 回退」：up→down 后断言 projects.iteration_id 仍是 it-1（真 SQLite + 外键开）。
  H2 → 同文件「PUT 只改开始日期」「PUT 改名」：400 明细 start_after_end / 409。
  H3 → 同文件「关键日期三态」「创建：关键日期落在窗口外 → 400」。
  H4 → 同文件「复盘：写入后可读出，null 清空」。
  H5 → 同文件「删除：同一事务清掉关键日期」。

Not run:
  states/visual/E2E/verify:pr：本切片只有服务端与迁移，页面未改；对话框在下一片提交，页面重排批再跑 E2E 与视觉基线。

Stop condition:
  H1–H5 各有会红 oracle 且当前全绿；无剩余未覆盖假设。
```

### 已填：迭代页第一批（新建/编辑对话框，2026-11-26）

```text
Changed:
  新建/编辑对话框（所属项目输入建议、立项日/结项日、关键日期多行）；替换旧页面的就地新建与就地编辑入口；
  api-client 补迭代类型；中英文案。

Fault hypotheses:
  H1: 关键日期越界或日期顺序颠倒仍能提交（前端不拦、后端也没拦住）。
  H2: 提交载荷丢了项目名或关键日期（旧接口只认 name/start/end 时静默丢弃）。
  H3: 编辑时没预填全（项目、关键日期漏填）。
  H4: 服务端 409/400 明细没有落到字段上，用户不知道哪一项错了。
  H5: 输入法输入中方向键/回车误选项目建议。

Oracles:
  H1 → IterationFormDialog.test.tsx「结项日早于立项日」「关键日期必须落在窗口内」。
  H2 → 同文件「创建：带所属项目与关键日期…」断言完整载荷。
  H3 → 同文件「编辑：预填…」。
  H4 → 同文件「服务端 409」「服务端 400 明细」。
  H5 → 组件的组合态守卫（onCompositionStart/End + isComposing）与 tests/unit/meta/ime-enter-guard 扫描；建议列表是自绘的，不走原生 datalist。

Not run:
  states/visual/E2E：对话框属新页面交付范围，第二批重排时统一跑状态检查、弹窗操作区检查与视觉基线；本次用真实页面截图人眼核对过一次。

Stop condition:
  H1–H5 各有会红 oracle 且当前全绿。
```

### 已填：迭代页第一批（审计与读数纠正，2026-11-26）

```text
Changed:
  迭代写操作在事务提交后写审计（迭代一行 + 关键日期逐行）；负载读数改为按请求所属场景切片、
  按人员编号聚合、今天取本地日期；需求列表加 iteration_attached；审计白名单五处 + REQUIRED_TABLES。

Fault hypotheses:
  H1: 审计调用被静默跳过（req 上没有 logAuditEvent，或某个环境白名单漏了表）。
  H2: 多场景的分配叠加到同一人；同名的两个人被合并成一行。
  H3: 今天取 UTC 日期，本地零点前后差一天。

Oracles:
  H1 → check-audit-whitelist（逐环境有效集含本批表）+ 写路径测试断言审计调用；开发库真实调用后查 audit_logs（交付前跑一次）。
  H2 → IterationsWrite 集成测试「GET：…按场景切片」「同名的人按编号分开」。
  H3 → IterationsController.r05「今天按服务器本地日期取」。

Not run:
  states/visual/E2E：页面重排批统一跑；接口新形状的界面呈现由第二批组件测试覆盖。

Stop condition:
  H1–H3 各有会红 oracle 且当前全绿。
```

### 已填：迭代页第二、三批（页面重排 + 拖动，2026-11-27）

```text
Changed:
  整页重排（左栏、时间表、抽屉、挂接菜单、锚点）；拖动挂接；时间表数学抽成纯函数；
  视觉基线重录；守卫夹具（routes 就绪选择器、ui-profiles 两档、check-control-box 的迭代页条目）同步。

Fault hypotheses:
  H1: 时间表位置/长度/范围/行排布算错（跨月跨年、截断、重叠排布）。
  H2: 左栏口径与橙标跟服务端不一致（已挂的进了左栏、橙标计数不对）。
  H3: 挂接（点选或拖动）写入错、重复提交、或写完不刷新。
  H4: 抽屉的负载/并行/复盘呈现与数据不符（null 显示成 0、并行按迭代窗口算）。
  H5: 键盘与视觉守卫回归（抽屉焦点、命中 <24、对比度、标签碰撞、弹窗底部操作区）。

Oracles:
  H1 → timelineMath.test.ts（16 条）+ 页面组件测试里的时间表渲染。
  H2 → Iterations.test.tsx「左栏口径」。
  H3 → 「点选挂接」「拖动挂接」（含 Esc 取消与 0.3rem 阈值）「移出需求」。
  H4 → 「抽屉：负载按窗口分组、强度算不出写 —」。
  H5 → verify:states（两档全量）+ verify:visual（两档四组合，基线已重录）+ check-control-box + check-dialog-footers，全部绿。

Not run:
  E2E 全量：页面级冒烟在提交点跑；全量 E2E 留给 T2（按里程碑触发规则）。

Stop condition:
  H1–H5 各有会红 oracle 且当前全绿。
```

## 迭代快检（替代逐项手拼命令）

```bash
# 改动文件 → lint/typecheck/Jest related/U1/U3；CSS 改动追加 U2 strict；i18n 改动跑 locale parity。
# Jest related 含 server 代码关联的真实 SQLite 集成测试（--findRelatedTests 按导入图选中，实测约 3.5s）
node scripts/verify-affected.mjs --changed

# 只看计划，不执行
node scripts/verify-affected.mjs --changed --dry-run

# 显式文件；可选 visual/e2e
node scripts/verify-affected.mjs --files client/src/pages/People.tsx
node scripts/verify-affected.mjs --files client/src/pages/People.tsx --visual

# states/U4 是批末（T1）档，迭代期显式开启：映射到的 profile / 全量矩阵 / U4 状态矩阵
node scripts/verify-affected.mjs --changed --with-states
node scripts/verify-affected.mjs --changed --all-states
node scripts/verify-affected.mjs --changed --with-u4
```

`verify-affected` 是迭代期入口，不是批末门禁；states/U4、`verify:pr`、
全量 visual 在批末/里程碑跑一次。多 profile states 用
`node scripts/verify-states-many.mjs --profiles a,b,c --parallel 3`；五核心页的
loading/empty/500/403 用 `verify-state-completeness --pages ... --strict`。
迭代期 U1/U3 默认只跑 1366/en-US（最长标签 + 最严宽度），T1 跑完整 1366/1600 × zh/en；
需要提前跑全矩阵时加 `--full-invariants`。

选测的"必须选中什么"由 `verify-tier --self-test` 与 `npm run verify:map` 的反例行守住
（改到 `scripts/lib/verify-map.mjs` 时自动触发）：server 代码必须选中关联集成测试、
workload 组件必须选中工作台 E2E（手势对 states 不可见）、页面目录下的样式表与测试文件必须可分类。

## 升级与停止

| 改动面 | 最低充分 oracle | 允许升级的条件 |
|---|---|---|
| 局部逻辑/文案/禁用条件 | targeted Jest + typecheck | 触碰共享组件、契约或异步状态 |
| CSS/布局几何 | lint:ui + `verify-invariants --id U1,U3 --changed` + 受影响 states profile | 默认像素外观变化才 visual；新浮层/裁剪才浏览器几何/E2E |
| 跨路由/共享 CSS | `verify-css-isolation --all --strict`（CSS/共享原语改动）+ lint:ui 所有权守卫 | 非 CSS 页面改动不跑；新共享类/重复 owner 仍由 lint:ui 拦 |
| API 契约/信封 | `verify-invariants --id D2 --static-only` + targeted integration | 新端点多契约面才全量后端回归 |
| 交互状态机/手势 | 状态×事件矩阵 + 重复手势测试 + focused review | 新页面、共享原语或跨页行为才 full review |
| 浮层/贴锚/遮挡 | 贴锚/遮挡/焦点 targeted 浏览器测试 + states floatingRoot | 跨页面/新导航路径才 E2E 套件 |
| 服务端契约/数据库语义 | 真实 schema 集成测试 | 影响多契约面才全量后端回归 |
| 审计/verify 工具链 | selftest + 变异自证 + 受影响 profile | 独立提交；必要时才全量 |

停止条件是"所有 H 有专属且会红的 oracle"，不是"所有可用门禁都绿"。

## 案例

### 输入归一化 bug（如 `2026-12-1` 被拒）

故障假设：归一化错误、错误文案不清晰。
Oracle：`normalizeIsoDateInput` 单测 + WorkloadRangePanel 用例。
不跑 states/visual/verify:pr：它们观察不到这两个 H，且默认关闭态像素不变。

### 锚定浮层（如日历从 inline 改 popover）

新增故障假设：不贴锚、视口越界、被裁剪、外点不关、焦点不回。
Oracle：贴锚/遮挡/焦点 targeted 浏览器测试 + states floatingRoot + 一条几何 E2E。
不跑全页面 E2E/verify:pr：未改变既有流程；共享审计工具误报另开批修。

### SQLite 布尔过滤 bug（`is_approved='true'`）

故障假设：字符串绑定与 SQLite 0/1 存储不匹配。
Oracle：真实 migrations + SQLite 集成测试（修前红）。
Mock controller 单测不可作为 oracle：它复现不了数据库类型亲和性。

### 表格列宽预算（动作列把表头/行压成竖排）

故障假设：动作列 min-content 超出预算时，自动布局优先压数据列，表头换行、行高膨胀；共享类（如全局 `.status-indicator`）泄漏进页面单元格；en-US 长词放大问题。
Oracle：1366/1600 浏览器几何测试——表头行数、表头/行高上限、动作列宽与占比、按钮是否溢出单元格。
像素基线不能充当这个 oracle：它只证明"和上次一样"，会把坏布局冻结成正确；先过绝对几何阈值，再采基线。
反例：People 五文本按钮动作列实测 min-content≈456px，表头 80.5px、行高 82px；压缩动作列后同为 1366 视口表头 48px、行高 74–78px。

### 跨路由 CSS 残留（共享类在 A→B 后变样）

故障假设：页面 A 的懒加载 CSS 在 SPA 切到 B 后仍常驻，覆盖 B 的共享类（`.project-info`、`.btn`、`.info-value`、`.status-indicator`）。
Oracle：`verify-css-isolation --all --trace`：先 fresh 每路由 computed-style 指纹，再同一 SPA 会话累计导航比对；必要时按源路由回溯。
不使用 full reload：它会销毁前一路由的 document，天然看不到残留。
像素基线不能覆盖：同一路由在新会话里可能完全正常，只有路由顺序触发时才变。

### 动作语义与 API 信封

故障假设：图标按钮无可访问名/小目标；动作列堆多个文字按钮；native confirm 绕过主题/焦点；新端点裸数组、客户端重新长出防御解析。
Oracle：`verify-invariants --id U3`（静态 native dialog + DOM 动作）+ `--id D2 --static-only`（控制器/客户端 AST）。

### 视觉产物：版本化基线，不版本化每轮截图（2026-11-21）

故障假设：每轮 `verify-visual` 都会重写 `tests/visual/reports/visual-*.png`（168 张/22MB）与 `visual-*.json`（43 个/1.3MB），但没有任何读取方或 hash 锚点（svg-chart-guard 自生成自己的报告）——版本化它们的唯一后果是每次有意改版多 ~23MB 历史 + 一遍重采/提交。`bulk-*.png`/`lifecycle-*.png`（8 张）连 JSON 引用都没有。只有 `palette-*.png`/`timeline-*.png` 被 color-debt 账本 hash 锚定，必须继续版本化。
Oracle：删掉附件后重跑单个组合——`dashboard` 4 组合像素判定 0.00%、附件自动重建（已验证）。
决定：每轮视觉产物（`visual-*.png/json`、`bulk/lifecycle-*.png`）移出 git（.gitignore），本地照常生成；基线、states JSON、颜色证据链继续提交。
待决（基线子集化）：观察 1–2 次全量重采——若单次仍改 >100 个文件或 >25MB，按"事故史 + 规则盲区"选 10–11 个 profile（people/projects/assignments/dashboard/reports×4/roadmap/project-detail(-phases)/person-workload/scenarios-rich）做像素基线子集，约 40 组合；否则维持全量。注意基线缺失当前是硬失败，子集化需配 subset 策略。
已实施（提速）：视觉矩阵每组合的固定 1800ms 等待收敛为 400ms（networkidle 已等数据/图片安静，assertProfileReady + fonts.ready + 动画冻结 + 300ms 收尾）。同输入实测：分片全量 300.8s → **247.1s（−17.9%）**，160/160 组合像素判定全 0.00%，冒烟 3/3。

## 重试策略（门禁 vs 收敛诊断，2026-11-22）

- **门禁保留重试**：`verify-affected` / `verify-tier` 的映射 E2E 用 `--retries=1`；主 config 本地 1 / CI 2，场景 config 本地 0 / CI 1。重试让偶发失败不阻塞合入，但 **exit 0 不等于首跑稳定**。
- **收敛诊断必须关重试并保留并发干扰**：
  - `npm run test:e2e:strict -- <spec> --repeat-each N --workers 4`
  - 场景 lane 追加 `--config playwright.scenario.config.ts`。
- **判定口径**：目标用例在 no-retry + repeat 下首跑全绿，才算收敛证据；一次带重试的绿、或单次全量 T2 的绿，都不单独构成收敛证明。

### 处理一个跳过用例：三步（2026-11-22）

1. **先证明入口还在**：在 `client/src` / `src/server` 搜这个用例驱动的按钮文案、选择器或路由。入口不存在 → 直接删除并在下方映射表登记替代；不要修一个已经不存在的流程。这是 2026-11-22 清债时最大的一笔可回收成本：旧"减少工作负载"入口已迁到 `/people/:id/workload`，先跑浏览器再发现，白花约 10 分钟。
2. **按行为找替代**：不要按文件名找——同一行为可能已经迁到新页面/新工作流。替代必须是正在执行的用例，不能是另一个跳过。
3. **二选一**：有替代 → 删除并写映射；无替代 → 翻正并修好，或删除并把覆盖缺口写进本文档的"残余覆盖缺口"。不允许留下裸跳过。

静态/无理由跳过现在有零基线守卫（`npm run verify:skips`，提交前只扫暂存测试文件）：整段 `describe.skip`/`it.skip`、无参数或无理由的 `test.skip()` 新增即红；带条件的 `test.skip(condition, reason)` 允许。

### 已知跳过债（2026-11-22；同日处置完毕）

原 7 个整段 `describe.skip` 死套件已按"先确认替代、再删除"政策清偿（2026-11-22）。逐套件替代映射：

| 已删除套件 | 已执行替代 |
|---|---|
| `allocation-validation.test.ts` | redline journeys（create 0/>200 拒绝）+ **新增** `tests/integration/api/assignment-allocation-bounds.test.ts`（200 边界接受 + update 路径界外拒绝 + 超载警告不阻断；真实 schema/HTTP，变异自证：放宽服务端边界必红） |
| `gaps-analysis.test.ts` | `report-scenario-slice`（roleCapacityGaps≡视图、场景切片、旧表兼容）+ `gaps-analysis-accuracy` e2e |
| `audit/service-layer-audit.test.ts` | `AuditService.simple/standalone` 单测 + INV-1/INV-4 静态守卫 + e2e 审计旅程 |
| `audit/controller-audit.test.ts` | `enhancedAuditMiddleware` 单测 + e2e 审计旅程（scenario create / assignment update 入审计日志） |
| `controllers/enhancedControllerAudit-fixed.test.ts` | 同上 |
| `import-export-workflow.test.ts` | `export-scenario` e2e（导出成功/指定场景/省略 sheets/错误/大数据）+ `complex-import-scenarios` e2e（模板下载、导入成功/回滚/大文件）+ `ExcelImporter(V2)/ImportError/importClearTables` 单测 |
| `controllers/ImportController.test.ts` | 同上（导入器单测 + e2e 导入路径） |

已处置：`tests/integration/utilization-report-api.test.ts` 删除，替换为已执行的 `tests/integration/api/utilization-report-service.test.ts`（日期窗口/聚合/aspiration 回退/超额告警/场景头）。

### 第二轮跳过清偿（2026-11-22，债-8 同批）

整段跳过文件删除，替代均为已执行套件：

| 已删除 | 已执行替代 |
|---|---|
| `tests/integration/controllers/enhancedControllerAudit.test.ts` | `tests/integration/middleware/enhancedAuditMiddleware.test.ts`（8 例真实 HTTP+SQLite）+ AuditService 单测 + e2e 审计旅程 |
| `tests/unit/server/controllers/ImportController.test.ts` | `ExcelImporter` 活跃 6 例 + `ExcelImporterV2` / `ExcelImporterV2.analyze` / `ExcelImporterV2.integration` + `export-scenario` / `complex-import-scenarios` e2e |
| `tests/unit/server/controllers/PeopleController.utilization-timeline.test.ts` | `src/server/api/controllers/__tests__/PeopleController.test.ts:448` 的 timeline 三例（含 404/日期窗口） |
| `assignment-workflows.spec.ts` 的 "bulk operations maintain data consistency" | `person-workload.spec.ts` 的批量调整用例（新工作台 `/people/:id/workload`）。旧入口 "Reduce workload" 按钮与 Smart Assignment 弹窗已无生产入口，原断言（弹窗位置/可移除项计数）无法再执行；保留它会变成永久 skip |

零散 `it.skip` 处置：PeopleController 7 例、AssignmentsController 4 例、ExcelImporter 3 个 `describe.skip` + 2 例、audit-security 3 例、ProjectPhaseDependencies 1 例、ProjectRoadmap 1 例——均先确认同主题活跃替代后删除；其中 audit-security 的敏感字段顶层脱敏由 `enhancedAuditMiddleware.test.ts:301` 覆盖，保留期由 `audit-edge-cases.test.ts:587` 覆盖，安全事件告警端点从未实现（删除的是空想测试）。ProjectRoadmap 折叠/展开同理（组件无 `collapse-toggle`）。

一例翻正并修正测试自身缺陷：`enhancedAuditMiddleware` 错误路径用例（Express 4 不接 async 拒绝 → 请求永久悬挂，改同步 throw；审计计数改为前后差值，不再假定全局为 0）。`scenario-operations` 的外键用例实测仍非确定（单跑过、全量 Jest 偶发"未抛错"；SQLite `PRAGMA foreign_keys` 是连接作用域），删除并在本段登记：约束仍由迁移声明、应用层有校验，不再保留软跳过。

E2E 条件跳过全部带理由（`test.skip(true, reason)`），不再有 `test.skip()` 空参；数据缺失时报告计为 skipped 而不是 passed。

**残余覆盖缺口（登记，不静默）**：`AuditService.filterSensitiveFields` 只对顶层字段名做精确匹配（默认 password/token/secret/key/hash），`api_key`、`auth_token`、嵌套 JSON 字符串里的敏感键目前不会脱敏。原跳过用例断言了这层能力，删除时在此登记；修复需先定敏感字段策略（派生键/嵌套解析），不能靠测试断言倒逼。（后续：2026-11-23 `a86adde6` 已改为递归脱敏、键名大小写不敏感。）

### 第三轮：场景页"批量操作"两条用例删除（2026-12-01）

`scenarios/basic-operations.spec.ts` 的 "Bulk Operations" 两条（批量选择、批量删除）按三步处置后删除：场景页没有批量选择/批量删除的界面（`client/src` 里批量操作条只挂在项目/需求看板），也没有对应接口（`routes/scenarios.ts` 无 bulk 路由），属于空想测试。它们此前每次都走 `else` 分支跳过；全量验证实录里 `button:has-text("Select")` 在重载后的瞬间命中过一次，用例从"跳过"变成 10 秒点击超时失败。无已执行替代；场景页将来加入批量操作时需补端到端用例。集合台账场景 lane 145 → 143。

## 测试实现经验（EXP-T01…T07，2026-11-22 入库）

都是本仓库已实际踩过并修过的坑；写 E2E/集成测试前对照本节，能省一轮诊断。

**EXP-T01 `networkidle` 紧跟动作会等"动作之前"的网络。** `click()` 刚发起请求时网络本来就是 idle，`waitForLoadState('networkidle')` 立刻返回，读到的是旧列表。用数据锚点（目标行/卡片可见）或 `expect.poll` 等目标条件，不要拿 networkidle 当数据就绪信号。实证：`scenario-data-refresh.spec.ts:173` 的项目必须在切换前后可见，单次读取会抢在 board-feed 重取之前。

**EXP-T02 多选择器顺序读取 = 跨提交快照。** 循环里逐个 `isVisible()` + `textContent()` 会跨越 React 渲染提交，读到"后缀子集"（utilization 用例实测 5/2/2 读成 2）。要么一个 `expect(...).toBeVisible()` 锚定后一次性 `evaluate` 原子读，要么只读单值并 poll。

**EXP-T03 `retries=1` 会把确定性失败伪装成 flaky。** 门禁保留重试是为了不阻塞合入，但"exit 0"不证明首跑稳定。收敛诊断必须 `--retries=0` + `--repeat-each` + 保留并发干扰（`npm run test:e2e:strict`），否则一次带重试的绿不算证据。实证：assignment 审计用例删掉审计写入后仍 3/3 重试绿，隔离后 3/3 确定性红。

**EXP-T04 虚拟化列表的 DOM 行数不是总数。** 需求台只渲染视口内的行，其他并行 spec 增删项目会让"渲染行数"漂移（全套 w5 实测 12→11，单跑必过）。断言固定种子项目/ID 的存活，或从 API 读总数；不要比较两次 `.requirements-row` 的 count。

**EXP-T05 并行 lane 里的异步下载要单独给预算。** 导出 xlsx 由服务端现场生成，10s 的动作超时在 workers=5 下会先于 `download` 事件触发（全套偶发、单跑通过）。`page.waitForEvent('download', { timeout: 30000 })`；不要把动作超时当下载预算。

**EXP-T06 `--list` 会触发 config reporter 写产物。** 对 Playwright config 跑 `npx playwright test --list` 会按 config 挂的 html/json/junit reporter 重写 `test-results/*`，把上次真实运行的每条时长覆盖成 0 时长空壳。要计数用 `--reporter=list`；要时长读 config 自带的 JSON，并在其他分析前另存一份。

**EXP-T07 Playwright 路径过滤的"0 测试"两种行为不对称。** 非 spec 路径 `--list` 打印 "Total: 0 tests" 且 exit 0；同一命令真实运行会先启动整个 E2E world（global setup + webServer）再 `Error: No tests found.` exit 1。把 helper/非 spec 路径传给 lane 执行器既浪费又必红；spec 路径要在分类层判定，不能靠 Playwright 兜底。


## 代理预算

Explore/评审子代理派发时必须给预算和问题清单；无预算的"全面查一遍"会自然扩展成审计。

- Explore 默认 ≤20 次工具调用 / ≤5 分钟；已知文件直接读，不再全库扫。
- focused review 默认 ≤20 次工具调用 / ≤6 分钟，只查本卡 H 对应机制。
- full review 仅用于新页面、共享原语、跨页行为或 focused review 发现 P1/共享面风险后的升级。

试点期间不新增 pre-commit 拦截。连续两次仍全量跑或漏跑专属 oracle，再考虑结构化检查器。
