# 后端评审经验库（experiences）

> 规则：每条经验都必须能追溯到一次事故或一次裁决；`GUARD` 必须附断言草案与变异自证；
> `enforced` 后必须删除对应人工检查项（禁止人机双源）。
> 本文件由 `npm run verify:backend-review` 校验完整性；新增条目走 patch diff 审批，评审员不得直接修改。
> 种子条目（EXP-B01~B06）来自改进计划 §7 台账已记录的真实事故，2026-11-11 随 backend-reviewer 机制建立时入库。

```yaml exp
id: EXP-B01
source: incident/2026-10-15-v2-import-writes-legacy-table（IP-02b 发现，IP-05d 修复）
class: 写路径×读侧切片
mechanism_slice: write-path × scenario-slice-read
disposition: GUARD
guard: enforced — scripts/check-legacy-table-writes.mjs（G2，pre-commit 聚合 verify:backend-gates）：生产代码禁写 project_assignments（白名单=迁移/seed 整类豁免 + 工具端点/备份/生命周期兼容逐条理由）；SELF_TEST 4/4
verification: done（2026-11-11，I01v v2/v3）— 变异自证：注入未授权 `trx('project_assignments').del()` → 脚本红；真实扫描绿（白名单 4 条）；G2 之外导出/导入/备份链路逐条核过；I02a 销账后白名单 3 条、SELF_TEST 改夹具白名单（不与真实清单耦合）
status: enforced
note: V2 导入写旧表 project_assignments，运行时 0 行，导入分配对切片读侧完全不可见（IP-02b 台账遗留列）；IP-05d 已修导入落表。2026-11-11 场一评审同族第 2 次命中：AssignmentRecalculationService 全服务读写旧表且零生产调用（探针：'project' enum 已删 INSERT 被 CHECK 拒、recalc 恒 0 行；CLAUDE.md:158 仍宣称其负责级联）——同族 ≥2，G2 已落地（I01v）。D18=B 已执行（I02a）：服务重写为只读 scenario_project_assignments 的 computed 刷新，冻结条目销账；新增 G-E `scripts/check-write-path-registry.mjs` 防"改调度输入不刷新 computed"复发
```

```yaml exp
id: EXP-B02
source: incident/2026-10-15-daybefore-utc-pitfall（IP-02d 途中修）
class: 日期边界×UTC序列化
mechanism_slice: date-boundary × toISOString-utc-shift
disposition: GUARD
guard: enforced — scripts/check-reports-dates.mjs（G3，pre-commit 聚合）：reports 服务禁 toISOString().split('T')[0] 裸写，日期串统一 toISODateLocal/storedDateToIso；SELF_TEST 4/4（裸写/双引号变体红，原语/注释绿）。范围局限：仅 services/reports 目录、仅该写法（其他目录按需另立）
verification: done（2026-11-11，I01v v1/v4）— 调用面收敛实测：ReportDataService 裸写×6→toISODateLocal（含 :931 月桶边界 2027-01-01→2026-12-31 实害）；变异自证：脚本 SELF_TEST 注入裸写→红
status: enforced
note: IP-02d SE 窗口计算中 dayBefore 的 toISOString UTC 时区坑——本地零点倒退一天；修复时已收敛进统一窗口计算。2026-11-11 场一评审同族第 2 次命中：ReportDataService.ts:931 月桶边界 UTC 偏移（2027-01-01→2026-12-31 实测）+:45 缺省今天——同文件 :28-30 已有 toISODateLocal 原语未推广。G3 原拟 reports 服务静态断言，已落地（I01v），台账"实体 6 条"计数由此对齐为 6（G1/G2/G3/INV-1/INV-2≡G4/INV-4）
```

```yaml exp
id: EXP-B03
source: incident/2026-11-10-personutilization-fixture-date-aging（I01 全量 Jest 发现，存量未修）
class: 测试夹具×日期老化
mechanism_slice: test-fixture × absolute-date-pinning
disposition: GUARD
guard: proposed — 覆盖日期窗口的测试夹具必须相对"今天"生成或显式冻结假时钟（jest fake timers / 固定 today 注入）；禁止钉死绝对月份（如 2026-10 窗口），窗口滚出即红
verification: pending — 变异自证：把夹具钉死 2026-10 并将假时钟拨到 2026-12，用例必须变红；相对化后拨钟必须仍绿
status: candidate
checklist_item: 日期窗口夹具是否相对化或冻结时钟（人工项；守卫上线后删除）
note: personUtilizationView 2 例存量红：夹具钉 2026-10 窗口已滚出，stash 干净 HEAD 同样红（I01 台账 I01a 行记录）。2026-11-11 更新（交付评审 R9）：批 B a0c8161 已改 windowAroundToday(±7) 相对窗口，隔离自跑 8/8 绿；本守卫（静态禁绝对月份）仍 candidate，检查项保留
```

```yaml exp
id: EXP-B04
source: incident/2026-11-10-intake-counts-route-order（I01 HTTP 合同批）
class: 路由序×子路由吞噬
mechanism_slice: route-registration-order × param-route-shadow
disposition: GUARD
guard: api 合同测试：子路由（/counts 等）必须注册在参数路由 :id 之前，新增子路由附路由序断言（对 /api/intake 先打 /counts 再打 /:id，:id 分支不得 200 吞并）
verification: done — I01 HTTP 合同测试 12/12 含"counts 路由序不被 :id 吞"用例（分支 43c969e，服务集成批）
status: enforced
note: routes/intake.ts 初版 :id 先于 /counts 注册，GET /counts 会被当 id 解析；合同测试固化路由序——但测试是镜像注册序（自建 router 复刻顺序）而非 import 生产 router，生产 routes/intake.ts 自身改序不会红（守卫强度限制：评审触及路由文件时须核对生产注册序）。同族警惕：任何资源路由新增子路由时复发
```

```yaml exp
id: EXP-B05
source: incident/2026-10-16-availability-100-fallback（ReportDataService.ts:693 注释自认；台账 456 行遗留列"||100 族未动"）
class: 缺省回退×合法零值
mechanism_slice: default-fallback × explicit-zero-swallowed
disposition: GUARD
guard: enforced — scripts/check-numeric-defaults.mjs（INV-2≡G4，pre-commit 聚合）：生产代码 `|| 非零数字字面量` 必须双栏归类（合法参数缺省逐条理由 / 存量缺陷冻结 0 条——I02a 清零），未分类即红；SELF_TEST 5/5。局限：按 file::literal 聚合（同文件同字面量共享豁免），`||0` 不扫（数值上≡??0）
verification: done（2026-11-11，I01v v1/v3/v4）— 两场评审探针红证：AssignmentRecalculationService.ts:317（0% 人员+50% 分配→无冲突，场一 BR-F03）+ phaseInheritance.ts:65 `|| 30` 吞 0 天模板（场二 F3，同族第 2 活跃实例，修共享原语即双修 ProjectsController 同链）+ ReportDataService.ts:620/626/636/668 `||8` 四处（BR-F07）；INV-2 落地实测：全库 32 命中全归类，注入 `|| 30` 变异红证，同批修 CustomPhaseManagementService:395（同族第 3 实例）+AssignmentsController:1049（C09 族）
status: enforced
note: `person.default_availability_percentage || 100`（AssignmentRecalculationService.ts:317）吞显式 0%；ReportDataService.ts:693 注释自认同类（"可用率 || 100 回退（显式 0% 被吞）"）。与 R07"合法 0 全保留"同族——本条是 backend-reviewer 试点第一场盲评对象。INV-2 已落地（I01v），常驻检查项移除；I02a 重写该服务后 `|| 100` 命中消失，FROZEN 清零（冻结条目与代码同步销账）
```

```yaml exp
id: EXP-B06
source: incident/2026-10-16-lint-zero-pipe-masking（lint 清零批教训，台账 453 行）
class: 验证命令×管道掩码
mechanism_slice: shell-pipeline × exit-code-masking
disposition: NIT
expires: 2027-02-10
status: candidate
note: 后台验证命令带 `| tail` 掩码退出码+截断失败详情，终验须 `set -o pipefail` + 全输出留档。属会话/命令约定，暂无物理守卫；若同族再犯升级为 GUARD（候选方向：验证命令白名单 hook）
```

```yaml exp
id: EXP-B07
source: incident/2026-11-11-i01-intake-audit-whitelist-silent-skip（backend-review 试点场二 F1，A 级探针）
class: 审计白名单×新表静默
mechanism_slice: audit-whitelist × new-table-silent-skip
disposition: GUARD
guard: enforced — scripts/check-audit-whitelist.mjs（INV-1，pre-commit 聚合）两态形：主断言=新增审计表（REQUIRED_TABLES）⊆ 白名单并集（config 默认+各 .env 解析）；普查报告=在编控制器审计表名中不在并集者逐条输出供台账裁决（不静默冻结）；SELF_TEST 4/4
verification: done（2026-11-11，I01v v2）— 探针 isTableAudited("demand_intake")=false 对照 ("projects")=true；HTTP 断言（capture 后 audit_log 有行）修复前必红已实证（.env.test 移除 demand_intake → 审计套件 5/6 红）；普查实绩=存量 6 表立案 D21
status: enforced
note: 白名单外仅 debug 日志静默跳过（enhancedAuditMiddleware.ts:182-185）；设计稿 §4.4 承诺 INTAKE_* 审计与 §7"不改白名单"裁决组合=承诺必然落空；裁决 D16=A（加白名单+action 对齐，与 F4 await 同批落地）。INV-1 已上线（I01v），常驻检查项移除
```

```yaml exp
id: EXP-B08
source: incident/2026-11-11-i01-floating-audit-crash（试点场二 F4，A 级探针 exit code 1）
class: 浮动审计Promise×进程退出
mechanism_slice: floating-promise × audit-rethrow
disposition: GUARD
guard: enforced — scripts/check-audit-await.mjs（INV-4，pre-commit 聚合）：src/server 生产代码 `.logAuditEvent` 直接调用点必须 await，否则红；SELF_TEST 4/4（浮动/await/多行/成员访问）。局限：别名调用/方括号访问/logBulkAuditEvents 不在扫描面（人工核）
verification: done（2026-11-11，I01v v2）— 探针（dev 模式+drop audit_log）实证未 await→Unhandled Rejection→exit(1)；7 处 intake 调用补 await 后失败进错误路径（intake-audit R5 用例固化 500+重试 409）
status: enforced
note: middleware 审计失败 re-throw + enhancedErrorHandler dev/test exit(1)、production 仅 log 静默丢失；createBatch 200 条=200 个浮动 Promise 放大面。INV-4 已上线（I01v），常驻检查项移除
```

```yaml exp
id: EXP-B09
source: incident/2026-11-11-report-scenario-stacking（试点场一 BR-F01，A 级探针）
class: 报表聚合×场景叠加
mechanism_slice: report-aggregate × scenario-stacking
disposition: GUARD
guard: enforced — tests/integration/api/report-scenario-slice.test.ts（G1，server-integration 套件常驻）：A=baseline 原语 vs capacity_gaps_view 逐列对等（1.8FTE/1.3FTE 非空断言防抄写漂移）；B=建未改动分支前后四报表（dashboard/capacity/gaps/demand 缺省头）逐一相等；C=显式 baseline 头≡缺省头+branch 头敏感；D=baseline 行缺失态旧表轨道行仍计入（评审 N10）
verification: done（2026-11-11，I01v v1/v4）— 真迁移探针红证：baseline 0.6 FTE/86h → 分支后 1.2/172；**变异自证**：去场景过滤→B/C 红（A 绿，A 只比对 CTE 抄写）；去 Contractor 0.8 折扣→A 红 B/C 绿
status: enforced
note: 缺省路径 applyScenarioFilter 直接 return + capacity_gaps_view/person_utilization 系视图无场景维度；裁决 D15=B（弃聚合视图改 activeAssignmentsInScenario 原语内联）。G1 已落地（I01v），常驻检查项移除
```

```yaml exp
id: EXP-B10
source: incident/2026-11-11-doc-claim-dead-wiring（试点场一 BR-F02）
class: 文档宣称×死接线
mechanism_slice: architecture-doc × actual-call-graph
disposition: DECISION
decision: D18=B（2026-11-12 用户裁决：低频审视/月度排产画像，选择接线切片轨）——已执行 I02a：服务重写为 scenario_project_assignments 的 computed 刷新，CLAUDE.md Cascading Updates 段改写，G-E 写点注册表守卫落地
status: retired
note: AssignmentRecalculationService 零生产调用（grep 仅 skip 测试）、读写已废弃旧表、引用已被迁移 024 删除的 'project' enum（INSERT 被 CHECK 拒、recalc 恒 0 行）；而 CLAUDE.md 仍宣称其负责阶段→分配级联，后续 agent 按文档接线会写废弃表。D18 前置条件已执行：CLAUDE.md:158 已标注实际零调用（I01v v2）。D18=B 执行后本决策关闭：文档与活接线一致（新服务只读写切片表），不再构成误导风险
```

```yaml exp
id: EXP-B11
source: incident/2026-11-11-partial-refactor-primitive-not-adopted（试点场一 BR-F04/F07）
class: 部分重构×原语未推广
mechanism_slice: partial-refactor × primitive-not-adopted
disposition: GUARD
guard: enforced — 修复点名的行后必须收敛同文件/同族调用面，静态扫描承载（G3=scripts/check-reports-dates.mjs；G4/INV-2=scripts/check-numeric-defaults.mjs，均入 pre-commit 聚合）——只改增量行不改调用面=新旧口径并存
verification: done（2026-11-11，I01v）— ReportDataService 同文件收敛：??8 推广至 :620/626/636/668（原与 :729 并存）、toISODateLocal 推广至 :45/:227/:228/:230/:931/:932（原与 :28-30 并存）；两守卫 SELF_TEST 4/4+5/5、真实扫描绿
status: enforced
note: 两处"正确原语就在同文件"却未被新代码采用——修复批必须含调用面收敛，不是只改被点名行。G3/G4 已上线（I01v），常驻检查项移除
```

```yaml exp
id: EXP-B12
source: review/2026-11-11-i01v-design+delivery（两轮评审新增）
class: 守卫立项×存量违例未普查
mechanism_slice: static-guard × violation-inventory-gap
disposition: GUARD
guard: proposed — 静态守卫立项批必须附"全库命中普查输出"；命中超预期时守卫形状须重设计（分栏冻结/普查报告两态），禁止把活缺陷静默塞进豁免清单。断言草案：守卫 PR/批的账目必须含普查命令与命中清单（数量+分类），SELF_TEST 覆盖"超预期命中"分支
verification: reproduced 2026-11-11 — INV-1 按首版"全量⊆白名单"落地即红（存量 6 表）；INV-2 首版"仅参数缺省合法"与实况不符（非参数活命中 6+）→双栏冻结形
status: candidate
checklist_item: 守卫立项时是否做过全库命中普查（人工项；守卫上线后删除）
```

```yaml exp
id: EXP-B13
source: review/2026-11-11-i01v-delivery（R4 同族）
class: 审计枚举扩展×消费端失步
mechanism_slice: audit-action-enum × consumer-fanout
disposition: GUARD
guard: proposed — 新增审计 action 字面量前缀（如 INTAKE_*）必须同时盘点三读者：①middleware 两处签名类型 ②AuditService 分支（UNDO 只认 CREATE/UPDATE/DELETE）③客户端撤销可用性与提示。断言草案：单测 undoSpecificChange(前缀 action 行)===false 不抛 + 客户端渲染该行无撤销按钮/undone:false 提示；静态断言审计 action 字面量集合 ⊆ 导出枚举
verification: done（2026-11-11，I01v）— intake-audit「undoSpecificChange 对 INTAKE_* 返回 false」+ AuditLog 客户端两用例（INTAKE 行无撤销入口/undone:false 提示）已实证；静态枚举断言未做（三读者为人工盘点+测试承载）
status: candidate
checklist_item: 扩展审计 action 时三读者是否同步（人工项；静态断言上线后删除）
```

```yaml exp
id: EXP-B14
source: review/2026-11-11-i01v-delivery（N1-N3 台账数值不可复现）
class: 台账证据×可复现性
mechanism_slice: ledger-evidence × reproducibility
disposition: NIT
expires: 2027-02-11
status: candidate
note: 台账证据列出现 4655/1 vs HEAD 4656/0、21/21 vs 22/22、"A/B/C 全红"vs 实际 B/C 红——根因=数字未附命令、未区分中间态与 HEAD、未标 project 范围。台账规范：数字必须附可复现命令+范围+时点；同族再现升级 GUARD。
```

```yaml exp
id: EXP-B15
source: review/2026-11-13-i02a-delivery（P2-1：G-E 文件级 includes 假阴性）
class: 静态守卫×文件级假阴性
mechanism_slice: static-guard × file-scope-false-negative
disposition: GUARD
guard: enforced — scripts/check-write-path-registry.mjs（G-E，pre-commit 聚合）：敏感写点后 120 行内必须出现刷新调用；spread 写点按写点前 1500 字符调度字段上下文识别；project_phases_timeline 删除/ computed_* 写入须登记；REFRESH_WIRED/EXEMPT/DELETE_GUARDED 惰性条目红；注释先经状态机剥离（`// ... /lifecycle/*` 不再吞代码）；SELF_TEST 7/7
verification: done（2026-11-13，I02j）— 变异红证：完整删除 ProjectsController.update 刷新调用→红线 860；删除 ProjectPhasesController.update 单阶段刷新（bulk 保留）→红线 265；注入未登记 `trx('project_phases_timeline').del()` + computed spread→两类红；SELF_TEST 4 空豁免红/登记绿
status: enforced
note: 初版 G-E 用 `source.includes(refresh)` 整文件判定——删掉单阶段刷新仍绿（bulk 的调用在文件里），spread 写点/删除/computed spread 全盲；评审用四条变异证明守卫不成立。修复后守卫以写点为中心，且登记表不养死条目。同族警惕：任何"文件里出现过 X"式守卫都需 per-site 窗口与反向自证
```

```yaml exp
id: EXP-B16
source: review/2026-11-14-workbench-v2-fix（F1：076 迁移 down SQL 损坏——epc 别名/括号失衡/谓词改写，CREATE VIEW 恒语法错误）
class: 迁移可逆性×down SQL 零校验
mechanism_slice: migration-down × raw-sql-unvalidated
disposition: GUARD
guard: enforced — tests/integration/api/migration-down-contract.test.ts（G-F1）：隔离内存库跑全链 up 后，对每个纯视图族迁移（只 DROP/CREATE VIEW，无表级 DDL/数据写）按升序逐个 down+up，断言零抛错且 sqlite_master 视图数收尾一致
verification: done 2026-11-14 — 守卫先于修复上线即在真实损坏上红（near "THEN": syntax error），修复后绿（红→绿自证）；076 修入走 check-migrations-immutable 的 INTENTIONAL_AMENDMENTS 名单（up 未动+按名不重放+执行安全缺陷三条件齐备）
status: enforced
note: 手排迁移执行器只跑 up，down SQL 从未被任何测试编译或执行——损坏的 down 是"回滚链断"定时炸弹，且事务外执行会连带 DROP 掉视图。修复顺手把 077 重建 capacity_gaps_view 也纳入守卫覆盖。同族警惕：所有"重建型迁移"的 down 必须可执行，新增视图迁移自动被守卫纳管
```

```yaml exp
id: EXP-B17
source: review/2026-11-14-workbench-v2-fix（F2：approved-only 只修 person_utilization_view，roleGaps 活链路×3 与 055 capacity_gaps_view 同谓词未收敛——待审批 50% 覆盖把 1 FTE 折成 0.5）
class: 部分重构×同族调用面未收敛
mechanism_slice: capacity-line × approved-override-family
disposition: GUARD
guard: enforced — report-scenario-slice A2 用例（G-F2）：夹具插待审批 50% 覆盖，断言 roleCapacityGaps 与 capacity_gaps_view 逐列等于无覆盖基线（1.8 FTE/16h/0 降时人），批准后折减到 1.3/12h 证明夹具命中
verification: done 2026-11-14 — 变异红证：去掉 roleGaps 谓词 → Expected 1.8 Received 1.3 必红
status: enforced
note: EXP-B11 第 3 活跃实例（前两例：ReportDataService 日期、phaseInheritance）。可用率 join 家族消费方普查：4 处（fetchApprovedAvailabilityOverrides 正身、076 已修、roleGaps+055 本批修）。新口径修复必须附同族消费方清单，否则守卫只护住第一个门
```

```yaml exp
id: EXP-B18
source: review/2026-11-14-workbench-v2-round2（DeepSeek P1：客户端撤销替换=删新行+重建旧行两条独立请求，删成功+建 409 → 两人分配全丢）
class: 跨请求补偿×非事务
mechanism_slice: compensating-pair × non-transactional
disposition: GUARD
guard: enforced — POST /assignments/:id/undo-replace 单事务（版本校验→同键查重→删替换行→重建旧行），任一失败整体回滚；tests/integration/api/assignment-undo-replace.test.ts 矩阵：成功(fixed/phase)、DUPLICATE 409 回滚（替换行仍在）、VERSION 冲突、404、非法日期——**不变式：撤销失败后撤销前状态原样保留**
verification: done 2026-11-14 — 回滚用例在实现前即红（拆分两请求时删除已生效、重建 409 → 旧行丢失）；实现后绿；客户端失败保留撤销记录可重试
status: enforced
note: 客户端"先 A 后 B"的补偿操作（尤其删除+重建）必须收进服务端单事务；跨请求的原子性只能由服务端提供。类枚举（客户端 assignments 写点）：BoardCells/Assignments/ProjectDetail/PersonDetails/SmartAssignmentModal 均为独立用户动作，唯一补偿对是 undo-replace——清单即修复范围
```

```yaml exp
id: EXP-B19
source: review/2026-11-14-workbench-v2-round2（DeepSeek P2：未来已批准请假不入容量——utilization 视图只 JOIN 覆盖今天的行）
class: 部分集合×权威口径
mechanism_slice: partial-source × authoritative-capacity-set
disposition: GUARD
guard: enforced — 客户端 fetchApprovedAvailabilityOverrides(personId, window)（approved-only 窗口全集）为唯一取数原语，页面所有容量面共用；服务端 4 消费方见 EXP-B16/B17。页面测试：整窗 0% 覆盖必须使热区离开默认可用率口径
verification: done 2026-11-14 — 映射单测（未批准/畸形/倒置过滤）+ 页面用例（未来 0% 覆盖 → 热区不可用提示 + 查询参数断言）
status: enforced
note: EXP-B11 家族第 4 实例（服务端 3 处已在 B16/B17 修）；本次是客户端近似："今天生效的单一窗口"≠"窗口内 approved 全集"。凡"权威集合"在跨端消费，每端都要有全集取数原语，近似只能在原语内部登记
```

```yaml exp
id: EXP-B20
source: ledger/2026-11-24-i27-gap-trend（台账 I27，9e3f0fb3；修缺口趋势时拿真实数据对照发现：需求页签"需求趋势"每个月都远高于产能，而人手其实够用。ReportDataService.generateDemandTimeline 对每个月取"与当月有重叠的需求"的 demand_hours 整段求和——一条跨三个月的需求在三个月里各记一次全量。同一份开发库 2026-10 ~ 2027-01：旧 3131 / 5566 / 4842 / 103 小时，分摊后 1316 / 2498 / 1971 / 103）
class: 按月分桶×跨桶条目整段计入
mechanism_slice: time-bucket-aggregation × whole-span-value-per-overlapping-bucket × repeated-counting
disposition: GUARD
guard: enforced — tests/integration/api/report-monthly-timeline.test.ts（I31 起按真实工作日重写，见 EXP-B22）：A 跨两个月的需求按与当月相交的工作日分摊（50% → 10 月 88、11 月 84），不再每个月各记整段；B 窗口从月中开始时首月只算窗口内的工作日；E 缺口时间线每点 gap = 需求 − 产能。接线：tests/integration（test:server 全量 + verify-affected 的 related server-integration）
verification: done 2026-11-24 — I27 时三个变异各自必红、互不误伤（重叠天数换回整段 → 红；去掉窗口两端钳制 → 仅 B 红；缺口截到不小于 0 → 仅 C 红）。I31 重写后：把工时换回 日历日 × 5/7 → 同文件 6 条红
status: enforced
note: 按时间分桶的聚合，先问"一个条目可以跨几个桶、它在每个桶里值多少"。筛选条件是"与桶有重叠"时，SELECT 里必须是条目落在桶内的那一部分，不能是条目的整段值——否则越长的条目被放大得越多，而每个桶单独看都"合理"。核对办法是守恒：各桶之和应等于条目整段之和，差多少就是重复计数多少。I27 时为了与视图 demand_hours 对齐沿用了 日历日 × 5/7；I31（6ac45c35）起全部统一到真实工作日，守恒的对象换成"按真实工作日算的整段工时"（EXP-B22）
```

```yaml exp
id: EXP-B21
source: ledger/2026-11-24-i28-role-gaps-window（台账 I28，eef94840；用户发现缺口分析页顶部卡片不随日期范围变化。根因 roleCapacityGaps 没有时间维度：需求 = 全部在职分配的投入比例合计，产能 = 当前人数；同一个量在前端 ×160、导出 ×160、后端汇总 ×40 写成三种"小时"，仪表盘告警拿"缺口角色个数"去和 40 小时比较。开发库实测只看 10 月与只看次年 1 月汇总完全相同）
class: 带日期筛选的汇总×无时间维度的聚合
mechanism_slice: dated-filter × time-agnostic-aggregate × window-net-offset × multiple-unit-conversions
disposition: GUARD
guard: enforced — tests/integration/api/role-gaps-window.test.ts（9 条）：换窗口数字必须变；缺口与富余按 角色 × 月 分别取、不抵消并标出最缺月份，恰好满负荷的角色是"正常"；各角色产能之和 = 容量时间线；已批准覆盖折减、待审批不折减；没填时间的需求（实名与开放需求）不进工时但在缺口页 / 产能页 / 仪表盘报同一个数；只给一个日期时整体回默认窗口。接线：tests/integration（test:server 全量 + verify-affected 的 related server-integration）。前端与导出的接线由 tests/unit/meta/report-gap-hours-contracts.test.ts 钉住（jest:source-contracts）
verification: done 2026-11-24 — 变异各自必红：缺口改成整段净额 → "不抵消"与"汇总卡片"两条红（336 变 152）；丢掉没填时间的需求 → 披露与跨页一致两条红；忽略已批准覆盖 → 仅覆盖那条红；场景切片去掉开放池需求 → 红；前端加回 ×160 → 契约红；调用点不写窗口 → 契约红。真实数据核对：开发库 10 月–次年 1 月 MDE 缺 1187 小时（11 月 672）、SE 缺 493 小时；只看 1 月为 0
status: enforced
note: 四个教训。① 汇总一旦配上日期筛选，"换个窗口数字必须变"就是最便宜的可执行断言——它不关心算法对不对，先证明筛选真的生效。② 按窗口聚合不能取净额：同一角色 11 月缺、1 月闲，净额会把缺口抵消成"不缺、还富余"；缺口和富余要按 角色 × 月 分别取，状态看最缺的月。③ 需求和产能相减必须用同一本日历：需求按 日历日 × 5/7、产能按真实工作日，满负荷的角色会凭空"偏紧"。④ 一个量出现多种单位换算（×160、×40、个数当小时），说明没有人拥有它的定义——把定义收回后端一处，前端和导出只做展示；顺手修"一直没触发的告警"之前先看它会不会和已有告警重复。设计前请只读评审 colleague 过了一遍，拦下 6 条（其中"未排期需求在别的页面消失"是在真实数据上必然发生的）
```

```yaml exp
id: EXP-B22
source: ledger/2026-11-24-i31-demand-hours-one-definition（台账 I31，6ac45c35；用户问"趋势线和总需求要不要改成同一种算法"。量出来两件事：需求趋势线和缺口趋势线读视图里写死的 日历日 × 5/7，角色缺口按真实工作日，同一个月差 1%~7%（12 月有 23 个工作日，需求被少算 146 小时，趋势线显示富余 237、实际 91）；需求页"总需求"取的是"与窗口有重叠的需求的整段工时"，缺省窗口 5868 对趋势合计 4668；"有需求项目数 / 角色数"根本不看日期）
class: 同一个量多套算法×汇总卡片与它所汇总的图表口径不一
mechanism_slice: one-quantity × multiple-formulas × card-vs-chart-basis-mismatch
disposition: GUARD
guard: enforced — tests/integration/api/report-monthly-timeline.test.ts（8 条，工作日按日历手数）：趋势逐月 = 投入比例 × 相交工作日 × 8；总需求 = 各月之和且只算窗口内的部分（跨出窗口的需求 176 只算 86）；不给窗口 / 只给一头窗口；缺口趋势线与需求页同值；趋势逐月 = 角色表各角色当月之和；产能页明细行不再外发 5/7；没填时间的需求不进任何窗口。接线：tests/integration + tests/unit/meta/report-gap-hours-contracts.test.ts 的 I31 段（jest:source-contracts）
verification: done 2026-11-24 — 变异：工时换回 日历日 × 5/7 → 6 条红；总需求改回整段求和 → 5 条红（含契约）。真实数据：缺省窗口总需求 5868 → 4779（= 趋势之和）；日期选到 2000 年 1 月时需求、项目数、角色数归零（原先项目数 / 角色数仍是 17 / 3）
status: enforced
note: 三个做法。① 先量再劝：把"改与不改各是多少"用真实数据列成表，用户一眼能判断值不值；量的过程中才发现大头不是日历，而是卡片把整段工时算了进来（差 26%，日历只差 1%~7%）。② 汇总卡片与它下方的图表必须逐小时相等：把"总"定义成各月之和（逐月取整后再相加），不要另算一遍再取整——否则两边永远对不上，没人说得清哪个对；分组表各自取整，合计允许差每表 1 小时。③ 一个定义落在一个文件里（calc/demandHours.ts），所有读取方从它取数；数据库视图里的旧公式留着不读、登记为遗留（台账 I32），不急着重建视图。流程用例的教训：页面新增的说明文字不要重复卡片名——旧用例用 text=卡片名 找元素，会撞成"匹配到两个"。④ 同族补充（台账 I35 补，a1325035）：卡片数与它汇总的列表行数也要同一口径——项目需求图/表曾默认只取前 10 行而卡片数全部（同页 16 对 10）；要截断就在卡片上写明"前 N 个（共 M）"，否则列全部。
```

```yaml exp
id: EXP-B23
source: review/2026-11-24-i33-conflict-detail（台账 I33，a12067bf 的后端盲评；冲突窗口的集成夹具日期偏移全是 ±30 / 60 / 90 天，结束或开始条件漂移 29 天以内三个入口照样全绿——"今天结束算、昨天结束不算"没有被任何用例钉住）
class: 日期窗口夹具×偏移过大钉不住边界
mechanism_slice: date-window-boundary × fixture-offset-magnitude
disposition: GUARD
guard: enabled — tests/integration/api/board-feed.test.ts H1b（结束 = 今天 → 算；结束 = 昨天 → 不算；开始 = 今天 → 算）与 H1c（守恒：每个超负荷人员在各需求上的占比之和 = 他的分配比例）
verification: done 2026-11-24 — 变异：窗口结束条件 >= 改成 > → H1b 与 H1c 两例红；恢复后 10 例全过
status: enforced
note: 日期窗口的夹具要用"相对今天的 0、±1 天"把两端夹住，其余偏移只负责"明显在内 / 明显在外"。守恒断言（明细之和 = 负荷）比逐条边界更便宜：窗口谓词的任何一处手抄漂移都会让它红
```

```yaml exp
id: EXP-B24
source: review/2026-11-24-i33-conflict-detail（台账 I33；同一份 board-feed 返回里，逾期天数按本机日期算（overdueProjects），冲突窗口按 SQLite date('now') 的 UTC 日算（与 person_utilization_view 同钟）。东八区 00:00–08:00 两者差一天；读码推导，未在跨越时段实测）
class: 同一响应×本地日与UTC日混用
mechanism_slice: response-composition × local-vs-utc-day
disposition: DECISION
decision: I33 详卡 §6（2026-11-25，实现侧自决并留痕）——保持与人员页一致优先（窗口必须和视图分子的时钟相同，否则守恒不成立）；统一时钟要动视图或逾期原语，人员页与报表跟着变，另立批次
status: enforced
note: 组合两个原语的返回时，核对它们各自认为的"今天"是不是同一个：SQLite 的 date('now') 是 UTC，JS 的本地日期不是
```

```yaml exp
id: EXP-B25
source: review/2026-11-24-i33-conflict-detail（台账 I33；评审员按给定命令加 --selectProjects server-unit 跑测试入口，只跑了 1 个套件就退出 0，另两个集成套件被静默跳过；去掉项目过滤后 3 套件 24 例全绿）
class: 测试命令×项目过滤静默丢套件
mechanism_slice: test-command × project-filter-silent-skip
disposition: NIT
expires: 2026-12-31
status: candidate
note: 给评审员（或自己）写测试命令时，核对结果里的 Test Suites: N 与入口文件数；退出 0 不等于都跑了。与 EXP-B06（管道掩码）是相邻的两类：那边是输出被吞，这边是输入被过滤
```

```yaml exp
id: EXP-B26
source: i34/2026-11-25-board-denoise（第 1 步加"已启动没挂迭代"告警时发现：迭代域告警在所有 HTTP 路径上都不触发；交付前评审确认）
class: 读路径计算顺序×告警早于派生字段
mechanism_slice: warning-compute × derived-fields × call-order
disposition: GUARD
guard: enabled — tests/integration/api/scenario-sliced-reads.test.ts 的 H7/H8/H9：看板、列表、详情与单条生命周期接口上的"已启动、挂着迭代、迭代季度 ≠ 交付计划"行都必须带 ITER_RHYTHM_MISMATCH 等六类迭代告警；派生字段收敛到 src/server/services/board/planningFacts.ts，由告警服务自己加载（或接收控制器传入的事实），调用顺序不再是前提
verification: done 2026-11-28 — H8/H9 绿；变异：把 applyPlanningFacts 里的迭代日期置空 → H8/H9 红，恢复后绿
status: enforced
note: 告警/标志类计算若读"稍后才挂到行上"的字段，在单条详情路径上验证通过不代表列表路径也对——每条读路径的调用顺序都各自写了一遍，加新告警码时先把所有调用点列出来，逐个查它读的字段是何时就位的
```

```yaml exp
id: EXP-B27
source: i34/2026-11-25-board-denoise（后端盲评 B-01：同一条规则"已启动的需求不能清空编号"在两个写入口各写了一份拒绝，控制器多写了半句；客户端按整句精确匹配翻译，命中不了）
class: 同一规则×多个写入口×精确匹配文案
mechanism_slice: rule-duplicated × entry-point-message × client-exact-match-table
disposition: GUARD
guard: enabled — tests/unit/meta/requirement-number-gate-contracts.test.ts：服务（transition / updateFields）、控制器（update）与客户端精确匹配表（client/src/lib/i18n-error.ts）里的两句拒绝文案一字不差；两个入口的拒绝条件都是"编号去空白后为空 且 已启动"
verification: done 2026-11-25 — 变异：把控制器的句子改回带半句的长句 → 契约测试红（另两条用例仍绿）；恢复后绿
status: enforced
note: 一条规则落在两个写入口时，把句子当契约钉住（两个入口 + 客户端翻译表），不要靠"记得同步"。消费端按整句匹配的文案，改一个词就等于改了接口
```

```yaml exp
id: EXP-B28
source: i50/2026-11-28-scenario-sliced-reads（迭代页设计 E24/E26 遗留：assignments_view 并入全部 active 场景，未切片的读在第二个场景启用后把分支叠加进基线）
class: 并集视图×读取未按场景切片
mechanism_slice: scenario-slice × union-view × read-path
disposition: GUARD
guard: enabled — scripts/check-scenario-slice-reads.mjs（G-S，pre-commit 聚合 + 服务端改动即选）：除 effectiveAssignments.ts 外，每处 assignments_view 读取所在方法必须出现 scenario_id 谓词；原始读取按 文件×方法 计数冻结、只降不升；person_utilization_view 只允许 calc/personUtilization.ts 读。行为面：tests/integration/api/scenario-sliced-reads.test.ts 用"基线 / 分支不同人不同比例"的夹具覆盖看板、人员详情/时间线、实投入、迭代汇总、组件报表、导出与六类迭代告警
verification: done 2026-11-28 — 启用第二个场景后基线读数逐字段不变（H1/H10），分支头返回分支的人（H2）；去掉 activeAssignments 的场景谓词 → G-S 红；把迭代日期置空 → H8/H9 红；人员详情谓词缺失 → H3b 红
status: enforced
note: 共用视图把"场景可见性"藏进了 UNION ALL——读取方看不到"这里其实还有别的场景"。凡并集视图都应在读取侧强制场景谓词，最好收敛到一个原语；静态守卫只能证明方法里出现过谓词，证明不了作用在同一查询上，行为断言必须另配
```

```yaml exp
id: EXP-B29
source: i52/2026-11-28-legacy-view-removal（迁移 081 删 capacity_gaps_view 与 project_demands_view.demand_hours；GLM-5.4 复核指出 SQLite 删视图不查依赖）
class: 视图删除×库内依赖×回退文本
mechanism_slice: view-drop × in-db-dependency × down-text-equality
disposition: GUARD
guard: enabled — tests/integration/api/migration-down-contract.test.ts 的 081 用例：先建到 080，扫 sqlite_master 里除目标外是否还有 view/trigger 引用被删名字；升级后对全部视图 SELECT * LIMIT 0（错误集合不得新增）；回退后两视图的 sqlite_master.sql 与升级前逐字节相等
verification: done 2026-11-28 — 定向 28 例绿；变异：保留 capacity_gaps_view→红、保留 demand_hours→红；scoped T1 绿（14 套件/98 测试）
status: enforced
note: SQLite 的 DROP VIEW 不查依赖，引用它的视图/触发器要到查询时才报错；"运行时零读取方"不等于"库内零依赖"。删视图前先扫库内定义并对所有视图做 LIMIT 0 查询；回退要用升级前库内文本对账，而不是只相信迁移源码
```
