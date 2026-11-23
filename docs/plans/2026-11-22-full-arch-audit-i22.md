# 全库架构与技术债评审详卡（I22 系列）

> 2026-11-22，用户授权全量评审（原话：「全量审视本项目源码设计架构和实现逻辑，进行代码 review，要站在 committer 和项目负责人的角度来看，当前实现扩展性是否好……还有哪些代码技术债，或不利于你来开发的地方，是否可以……开启多个 agent 并行识别」）。
> 评审基线：`899560d7`（main）。规模：前端 9.0 万 / 后端 7.9 万 / 测试 13.4 万 / 脚本 2.4 万行；47 页面、约 40 控制器、67 迁移、178 脚本。

## 1. 评审事实与限制

- 执行方式：4 个只读评审代理并行（后端架构 / 前端架构 / 数据层 / 测试与工具链），各带必答问题清单与工具预算（≤25–60 次调用），产出要求 file:line 证据。
- 背书抽查：对四线头部结论逐条读源码对行号核对，5/5 属实；计数口径误差 ±10% 以内（any 前端 ~430/后端 ~520、res.json 179 处等按两种口径复测一致）。
- **一处代理误报已修正**：测试链代理称「无任何提交钩子」——实际 `git config core.hooksPath = .githooks`，代理只查了默认 `.git/hooks`。修正后的真实强制面：pre-commit 约 20 项静态守卫（迁移不可变、staged 密钥扫描、根/生产双配置 tsc、客户端类型预算、缓存键配对、IME 守卫、UI 契约接线、CSS 作用域、台账查重等）+ pre-push 架构守卫（阻断）与布局体检（advisory）+ commitlint，均物理生效；**语义层（ESLint、全部测试、客户端构建、E2E）仅存在于手动 `verify:pr`，零强制**。
- 证据分级：全部发现以静态代码证据（file:line）为准；未做运行时性能实测、渲染重渲染取证、生产库行为核验。
- **领单前复核修正（2026-11-22，债-14 批次）**：两处结论与代码现状不符，已在 §3④ / §5 就地标注——ExcelImporter V1 并非零生产引用（`ImportController.ts:4/271/500/687` 仍直接实例化）；`scenario_project_assignments` 也并非只有 `scenario_id` 前缀索引（`001_baseline_schema.ts` 建表已有 person_id/project_id/role_id 单列索引）。领用 I22a/I22c 前按修正后的范围复核，勿按原文直接删除。

## 2. 总评与冻结裁决

| 领域 | 评级 | 一句话瓶颈 |
|---|---|---|
| 后端 | 一般 | 写路径三件套（写-刷新-登记）有变异红证守卫；但 33/37 控制器直持 `db: any`（BaseController.ts:78），领域逻辑住在 2000 行级控制器，读侧 scenario 过滤无收敛约束（20 文件直查切片表） |
| 前端 | 一般 | 原语骨架齐全（queryKeys 工厂/shared 类型/useModalForm/apiPayload）；但每个强原语旁有旁路（约 30 处字面量缓存键、约 430 处 any、三套表单模式），26 个 >500 行组件（最大 PersonWorkload 3434 行） |
| 数据层 | 一般 | FK 全开、WAL、统一迁移链、dev/e2e 同源；切片表索引缺口 + 双表结构分叉 + 回填迁移无事务 |
| 测试链 | 存在但分层 | 静态守卫物理生效、核心服务有真实 DB 必红式集成测试；语义层零强制 + E2E 静默跳过 |

无 P0。扩展性真实形状：新增实体 = 12–15 文件 + 5 张手维护注册表（路由挂载、审计白名单×3 环境、缓存键配对、页面注册、API 文档）；修 bug 三层迷雾（防御解析 + any + 缓存键旁路）。

**冻结裁决（工程决策，按项目授权由实现方自决；用户可否决）**：
- **D-1 审计持久性 → outbox 表 + 重试**。三选项中：同事务写审计与「单连接池禁事务内审计」约束冲突；接受现状则与「生产永不绕过审计」承诺永久背离。outbox 在低写量下成本可控。（已落地：提交后 enqueue + 内联投递/定时重试；残余崩溃窗口与死信策略见 §3①）
- **D-2 DI 脚手架 → 删除**（ControllerFactory + ServiceContainer ~370 行，生产零接线，36/41 路由直接 new）。接线收益不抵改造成本；用户如要求真接线则改判。
- **维持既有裁决不动**：信封存量约 149 响应位按触碰轮换；响应类型双头按触碰钉契约测试；迁移编号不重排（新增一律取当前最大值+1——034/035 重复为历史遗留）。

## 3. I22a 第一批：低风险还债（两 P1 + 防线可信度）

### ① 债-1 生产审计可静默丢失（P1）
- 位置：`src/server/middleware/enhancedAuditMiddleware.ts:149-151`（catch 只 `req.logger?.error`）、`:210-215`、`:478-481` 同模式，无重试无补偿。
- 影响：业务写提交成功 + 审计写失败 = 审计行永久丢失且不可见，客户端收 2xx；与 AGENTS「Never bypass audit logging in production」背离。
- 修复目标：按 D-1 落 audit outbox（请求事务内落 pending 行，异步投递重试）；补守卫「2xx 响应必伴随审计行或 outbox 行」。
- 验收：集成测试注入 audit_log 写故障 → 断言 outbox 行存在且最终投递；守卫变异自证（去掉 outbox 写必红）。
- **已完成（2026-11-23，`325b8512`）**：`AuditService.logChange` 统一入口——构造审计行（脱敏在入队前）→ 写 `audit_outbox` → 内联投递 `audit_log`；投递失败保留队列行（`attempts`/`last_error`/`next_attempt_at`，5s→5min 退避），启动扫一次 + 30s unref 循环重试；投递幂等（同 id + `ON CONFLICT DO NOTHING`）。迁移 079 幂等建表，down 打印未投递条数。`deliver()` 的全部 DB 调用在失败边界内（评审 G-1：pending 读取失败不再穿透 `logChange`，变异自证红）；自动审计 catch 明确记录「no audit row and no outbox row」。证据：trigger 中断 `audit_log` 插入 → 2xx 保持 + outbox 行存在；清障并过期退避后投递成功且队列清空；幂等重投不重复；集成 5/5、去 enqueue 变异 4/4 红、G-1 变异红；审计套件 24/24（269 条）、服务端全量 186/3325、verify:affected/arch/后端门禁全绿；聚焦后端评审 P0 0/P1 0 放行。**残余**：① enqueue 在业务提交之后（评审 D-2）——提交到 enqueue 之间的进程崩溃仍会丢审计，彻底关闭需把 117 个调用点改为带 trx 的事务内入队，单连接池下属独立改造；② outbox 行无限重试（封顶退避）+ backlog error 日志，不做死信/TTL（评审 D-3）——队列行是审计意图，丢弃等于丢审计；③ enqueue 本身失败时自动审计路径仍只能记日志（评审 D-1，响应已发出），不变量按「enqueue 成功后 2xx ⇒ audit|outbox」表述。

### ② 债-3 缓存键字面量旁路（P1）
- 位置：约 30 处手写字面量键；3 处真实旧值窗口——`client/src/pages/RoleDetails.tsx:27`（`['role',id]` 与 `Roles.tsx:47` 失效的 `queryKeys.roles.all`=`['roles']` 前缀不匹配）、`pages/Iterations.tsx:428`（锚点键在 `['projects']` 前缀外）、`components/intake/IntakeTriageDialog.tsx:65`（`['people-active-intake']` 在 `['people']` 前缀外）；`lib/invalidateSchedulingReads.ts:24` 注释已点名 `['people-utilization']` 旧键特判与迁移清单。
- 影响：全局 staleTime 5 分钟（App.tsx:54）下每个前缀错配 = 最长 5 分钟用户可见旧数据；verify-cache-keys 只看工厂键，风险全在守卫盲区。
- 修复目标：字面量键逐批迁入 `lib/queryKeys.ts` 工厂；守卫补「字面量键即报」静态切片（存量冻结计数只降不升）。
- 验收：迁移清单文件 grep 零字面量键；守卫 SELF_TEST（注入字面量键必红、工厂键绿）。
- **已完成（2026-11-22，`2e3ee8d4`）**：三处真实旧值窗口迁移——RoleDetails detail 改 `queryKeys.roles.detail(id)` 且字段编辑失效 `roles.all`（双向覆盖）、Iterations 锚点改 `projects.detail(id)`、Intake 活跃人员改 `people.list({is_active:'true',limit:500})`。守卫新增第三类切片（`queryKey`/`invalidateQueries` 字面量数组即报），存量冻结于 `scripts/lib/cache-key-literals-baseline.json`（27 处 / 25 键，只降不升，`--update-baseline` 下调）；`--selftest` 7 例（字面量必红/工厂绿/冻结放行/超量报红/下调提示）；已注册 TOOLING_SELFTESTS，基线 JSON 与 frozen 清单在 tier map 各自选中守卫。旧代码空基线跑出 31 处，其中 4 处为上述目标（RoleDetails role×2、Iterations project、Intake people-active-intake），修后 27 处。验证：客户端 103 suites / 1809 tests 绿，`verify:affected --changed --skip-browser` 全绿。

### ③ 债-8 E2E 静默跳过与 404 判定（伤「绿」的可信度）
- 位置：`tests/e2e/suites/integration/assignment-workflows.spec.ts:258-261`（early-return 显示 passed）、`:292-294`（两侧可同为 0 的平凡断言）、`:310`（无数据 test.skip 静默跳过）；`tests/e2e/helpers/error-handler.ts:242-254`（`isCriticalNetworkError` 白名单只写 `/api/recommendations`，但末行 `return error.status >= 500` 使一切 404 非致命）。
- 说明：收编项目记忆中两项「未决」——assignment-workflows:299 即上述平凡断言块；helper `/custom 404` 的路由已不存在（多轮 grep 无命中），真身是 error-handler 的 404 判定，本项一并关账。
- 修复目标：soft-return 改显式 `test.skip` 且 summary 聚合 skip 数；计数断言前先 `expect(count).toBeGreaterThan(0)`；404 判定改白名单精确匹配（非 recommendations 的 404 = critical）。
- 验收：空数据场景报告显示 skip 而非 pass；注入死路由 404 的探针用例必红。
- **已完成（2026-11-22，`271714ed`；404 半部 `09b6b980`）**：assignment-workflows 的 5 处 `console.log + return` 全部改 `test.skip(condition, reason)`（无可用人员 / 无分配人员 / 无配人 phase 行 / 首行人员不在 API，各带明确理由）；跨页计数比较前加 `apiAssignments.length > 0`（原 0 vs 0 必过）；原 `phase timeline updates affect...` 测试实际只打日志、无断言，改名 `phase-linked assignments expose their dates...` 并断言日期可见。404 白名单与死路由探针已在 `09b6b980` 落地（`network-error-policy.ts` + `tests/unit/meta/network-error-policy.test.ts`）；本轮变异复验——把 404 改回非致命后 2/6 用例红，恢复后 6/6 绿。证据：该 spec 实跑 6 条 = 4 passed / 2 skipped（phase seed 缺口 + 一条数据依赖用例），跳过项带 annotation；条件断言基线该文件 5→2（全局 307→304，只降不升）；skip-budget、collection（main 282 exact）、spec typecheck 105=105 全绿。

### ④ 债-9 切片表索引缺口（一个迁移文件）
- 位置（2026-11-22 复核修正）：`scenario_project_assignments` 建表时已有 `scenario_id`/`project_id`/`person_id`/`role_id` 单列索引（`001_baseline_schema.ts` 索引区块，430-434 行），原结论“仅 scenario_id 前缀索引”不成立；真实缺口只在复合形状——`PeopleController.ts:250` 按 person_id 计数可走单列索引，`ProjectsController.ts:418-421` 的 `project_id + is_primary + status`、`services/demand/DemandCalculationService.ts:147-157` 的 `scenario_id + status + start/end` 才可能需要复合索引。
- 修复目标：先对上述两类查询跑 EXPLAIN QUERY PLAN，证明仍全表扫后再补 `spa(project_id, is_primary)` / `spa(scenario_id, status, start_date)`；不成立则不写迁移。down 可逆。
- 验收：集成测试 EXPLAIN QUERY PLAN 断言目标查询不再全表扫（以实测计划为准，不以原结论为准）。
- **已完成（2026-11-22，`e9a06d04`）**：开发库真实数据（47 行分配 / 48 项目 / 12 人员）EXPLAIN QUERY PLAN——① `project_id IN + is_primary + status` 走 `..._project_id_index`；② `scenario_id + status + 日期窗` 走 `..._scenario_id_index`；③ `person_id` 计数走 covering `..._person_id_index`。全部 SEARCH、无 SCAN，按裁决不写迁移。改为计划守卫 `tests/integration/__tests__/scenario-assignment-index-plans.test.ts`：断言四个索引存在（含 `spa_primary_unique` 的 `WHERE is_primary = 1`）且三类计划必须是 `SEARCH ... USING INDEX`（表名或别名），`SCAN` 即红；变异自证——DROP `project_id_index` 后计划变为 `SCAN spa USING INDEX spa_primary_unique`，守卫打印该计划失败。验证：集成测试 4/4、typecheck 0、`verify:affected --changed --skip-browser` 绿、pre-commit 全门禁过。

**出口** = 2×P1 消除（①②）+ 字面量键清零与守卫切片上线 + E2E 空数据/死路由显性化 + EXPLAIN 断言绿 + 批末 T1。

## 4. I22b 第二批：结构性还债（搭载功能批，不单开重写批）

- 债-2 场景分叉逐行插入（P1）：`ScenariosController.ts:952-1010` 五个循环逐行 `await trx(...).insert(...)`，SQLite 单写锁下持锁随行数线性增长。修复 = 逐表批量 insert 下沉服务（先例：`AssignmentRecalculationService.ts:80-81` 分组合并注释）。守卫 = 分叉集成测试记 query 计数，断言 insert 语句数 ≤ 分组常数；变异自证 = 还原逐行必红。**已完成（2026-11-23，`a86adde6`）**：写入下沉 `ScenarioForkService`，按表分块 50 行/语句；集成守卫在真实迁移库统计 INSERT（250 条分配 = 5 条语句，逐行 = 250），变异改 1 行/块必红；场景相关 15 suites/341 tests + 全量 server 189/3332 绿。
- 债-6 巨型文件族：后端 ProjectsController 1949 行/79 处直查 db（另 Assignments 1699、Scenarios、ResourceTemplates；F2 领域逻辑下沉服务，calc 原语层先例）；前端 26 个 >500 行组件（PersonWorkload 3434/Scenarios 1856/Projects 1758，先 Projects.tsx 列/选择/视图三块本地态下沉）。均随功能批渐进迁移。
- 债-5 信封冻结守卫：controllers 新增 `res.json(<裸/自定义形状>)` 即红，存量 ~149 位冻结清单；客户端 apiPayload 消费计数只降不升。**已完成（2026-11-23，`aab5e589`）**：`scripts/check-response-envelope.mjs` 按 AST 分类 res.json 实参——信封对象字面量放行，数组/自定义对象定违例，变量/调用等不可证明形状计为未验证；存量冻结 86 处/15 控制器，只降不升，已进提交门禁与 tier map；18 例自检，探针控制器 `res.json([])`/`res.json({items})` 必红。
- 债-4 any 基线：top3 文件起步（前端 Projects.tsx 42/BoardCells 27/PersonDetails 22；后端 ProjectsController 74）建只降不升计数基线，为组件/控制器拆分提供安全网。**已完成（2026-11-23，`4d0948e5`）**：`scripts/check-any-baseline.mjs` 冻结四个文件的 AST AnyKeyword 数（Projects.tsx 50 / BoardCells 30 / PersonDetails 23 / ProjectsController 97，合计 200），只降不升；8 例自检，探针 `: any` 必红；已进提交门禁与 tier map。
- 债-14 Context value 未 memo：`ScenarioContext.tsx:74`、`UserContext.tsx:136-144`、`WorkingScenarioContext.tsx`；useMemo/useCallback 止住 18 消费文件全树重渲染（极廉价，可提前进 I22a 尾巴）。**已完成（2026-11-22，`ed21c030`）**：三个 provider 的 value 与回调加 memo，空场景数组提为模块常量；新增 `ContextValueStability.test.tsx` 5 例（3 条无关重渲染零渲染断言在旧代码上 3/3 红，2 条更新传播），客户端全量 101 suites / 1778 tests 绿。

## 5. I22c 清障：死码删除（按复核后范围）

- **已完成（2026-11-23，`0ae52b84`）**：
  - `ControllerFactory.ts` 零外部调用（唯一引用是 ServiceContainer 内一个类型别名）→ 删除。
  - `ServiceContainer.ts` 从未实例化（`initialize`/`getInstance` 无调用点），仅作为 28 个控制器的可选构造参数类型 → 删除，`BaseController` 去 DI 管道（`ControllerDependencies`/`container` 字段/第二构造参数），28 个控制器保留原 `enableAudit`/`enableLogging` 标志、直接用全局 db；净删 468 行。
  - **ExcelImporter V1 保留并留证**：`/import/validate` 的 `validateFile` 不带 `useV2`，恒走 V1；`/import/excel` 与 `/import/analyze` 由请求体 `useV2` 切换（默认 true，但 false 仍可达）；`scripts/import-excel.js` 也用 V1。删除会改变旧调用方的导入语义，不属死码。
  - 验证：tsc 0、`verify:arch` 0、lint 0 error、全量 server **187 suites / 3330 tests** 绿、`ServiceContainer`/`ControllerFactory` 全库代码引用为零。

原范围（领单前复核修正）：ExcelImporter V1 并非零生产引用——ImportController.ts:4/271/500/687 仍直接实例化，删前先判 V1 端点可达性或迁 V2；DI 的 ControllerFactory 零外部调用可删，但 ServiceContainer 是 28 个控制器的构造参数类型，删除需同步改签名。出口 = 按修正后口径 grep 零引用 + typecheck/test 绿 + pre-commit 全门禁过。


## 6. 登记不排期（触碰时消化）

| 债 | 证据 | 处置方向 / 触发 |
|---|---|---|
| 债-7 语义层零强制 | lint/jest/build:client/E2E 仅手动 verify:pr；scenario lane 不在校验链 | pre-push 增挂测试档或极简 CI；触发 = 下一次「忘跑」回归事故或用户要求强制化 |
| 债-10 回填迁移无事务+编号重复 | 067 无 trx；062 回填后建唯一索引；034/035 前缀重复 | 写下一个数据迁移时立规范（事务包裹+幂等守卫） |
| 债-11 切片表结构分叉 | is_primary 仅切片侧（063c）；视图手工对齐两表列集 | 新增切片列时加双表列 diff 测试 |
| 债-12 单测手写 DDL | ScenariosController.branch.test.ts:52-54 | 触碰该族测试时改跑迁移链 |
| 债-13 守卫 selftest 23/59 | 36 个无自测（含 pre-push 拦截项 check-architecture） | 守卫季度救场时补；优先提交/推送链上的 |
| P3 组 | GitSyncContext.tsx:319/357 与 Login.tsx:99 整页 reload 丢状态；TicketsBoard.tsx:24-31 前端 N+1 且同请求双发；audit_log 清理仅手动路由触发+每写附 count 查询（写放大）；ResourceTemplatesController.ts:504-560 模板继承递归 O(节点×3) 查询；PeopleController.ts:295 / ProjectsController.ts:1677 无分页整表读；场景标识 2 localStorage 键+2 Context 并存；esbuild 0.21.5/0.27.2 双版本 | 触碰同文件时顺手 |

## 7. 未覆盖与复核触发

- 未做：运行时性能实测；渲染重渲染火焰图；`ProjectsController.getById` 与 api-client 类型逐键比对；模板继承 propagateTemplateToChildren 环防护确认（parent_id 成环→无限递归风险，未读全函数）；饼图欠账与 badge 12 处硬编码色行级核验。
- 复核触发：I22a 任一项返工；下一轮全量评审（同模式：4 并行代理+抽查背书）对照本卡消长。
