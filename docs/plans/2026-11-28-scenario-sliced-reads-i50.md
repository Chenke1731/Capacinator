# I50 场景切片读数纠正（2026-11-28）

领取行与出口见 [ledger.md](ledger.md) I50。方案分析由 GLM-5.4 只读完成（12 处读点、原语收敛、守卫设计与测试矩阵），编码由 deepseek-v4.1-flash 执行。

## 机制

`assignments_view`（迁移 073）是 UNION ALL：全部 `status='active'` 的场景切片 + 全部旧表 `project_assignments` 行（后者 `scenario_id` 标成基线 id）。不按请求场景过滤的读取，在启用第二个 active 场景后会把分支行叠加进基线，或让多场景行互相覆盖（C05 同族）。

## 提交

| 提交 | 内容 |
|---|---|
| `fbdfb717` | `effectiveAssignments(db, scenarioId)` 原语；看板人力汇总 / SE·MDE / 主投入按请求场景；`getAll` / `boardFeed` / `getById` 装配前解析场景 |
| `f154f6a3` | `services/board/planningFacts.ts`：迭代、设计粗估、SE/MDE、主投入、设计死线五条批量读；告警服务自行加载或接收事实；三条项目路径与单条生命周期接口的六类迭代告警恢复触发（EXP-B26） |
| `00a34a63` | 项目详情分配、人员详情与利用率时间线、实投入计划值、迭代 SE/MDE 汇总、组件报表、基线导出按场景；场景切换全量失效查询 |
| `3f1ff928` | `scripts/check-scenario-slice-reads.mjs`（G-S）+ `scripts/lib/scenario-slice-reads-baseline.json`（9 条原始读取，只降不升）+ 后端门禁聚合 / verify-map 接线 + EXP-B26 enforced / EXP-B28；实投入竞速用例补场景列 |

## 裁决

- **D1（可见变化）**：六类迭代域告警（`SE_WONT_MAKE_IT`、`ITER_RHYTHM_MISMATCH`、`ITER_OVER_DEADLINE`、`ITER_ENDED_UNDONE`、`DEV_NO_MDE`、`ASSIGN_AFTER_DELIVERY`）首次出现在看板、项目列表、项目详情与生命周期接口。这是迭代页设计的既定行为，原先"所有 HTTP 路径都不触发"是缺陷；按领取范围实施，交付后由用户验收。
- **D2（实投入快照）**：展示用的计划值跟请求场景；月末快照写入固定基线——实际投入是事实账，分支假设不写进月账。
- **日期语义不变**：看板实名投入格仍显示需求上"谁、投入多少、哪个窗口"，不改成"今天窗口"；参考日期只用于逾期标志。与 I34 §8 记录一致。

## 验证

- 集成：`tests/integration/api/scenario-sliced-reads.test.ts` 12 例全绿。夹具让基线与分支是不同人、不同比例；H1/H10 激活第二个场景前后基线看板逐字段不变，H2 分支头返回分支的人，H3 项目详情、H3b 人员详情/时间线、H5 实投入与快照、H6 迭代汇总、H6b 组件报表、H6c 基线导出、H7–H9 告警与场景。
- 变异红证：人员详情去掉场景谓词 → H3b 红；`applyPlanningFacts` 置空迭代日期 → H8/H9 红；去掉 `activeAssignments` 的场景谓词 → G-S 红。
- 守卫：`node scripts/check-scenario-slice-reads.mjs` 9 处原始读取全部有谓词；自测 11 例；`check-backend-gates --self-test` 与 `verify-tier --self-test` 通过。
- 批次门禁：`node scripts/verify-tier.mjs --tier t1 --base main` 通过（U1/U3 241s、29 路由，0 blocking；类型检查、服务端/集成测试与门禁均绿）。实投入竞速用例因新场景列首轮红，补夹具后 4/4。
- 既有：`board-feed`、`ProjectsController`、`LifecycleService`、`ScenarioContext` 相关套件保持绿；typecheck（根/客户端预算/生产）通过。

## 开发库影响面（只读实测，2026-11-28）

46 个有生命周期的需求里，18 个会新出现至少一条迭代域提醒：`ITER_OVER_DEADLINE` 16、`ITER_ENDED_UNDONE` 4、`SE_WONT_MAKE_IT` 2、`ASSIGN_AFTER_DELIVERY` 1（同一条可有多码）。`ITER_RHYTHM_MISMATCH`、`DEV_NO_MDE` 当前数据为 0。看板/列表/详情上的状态告警图标会因此变多，属本次可见变化。

## 未做 / 已知边界

- 「待安排」芯片比格子多一类行（I34 §8）未动。
- 实名投入的"已结束分配仍算有人"未动（窗口语义按 D2 保持）。
- `AssignmentsController.getSuggestions` 仍读旧表（前端无调用方）；属存量，未纳入本批。
- `project_demands_view` / `DemandCalculationService` 的场景语义未核实，未动。
- 守卫的限度：V1 证明方法里出现过场景谓词，不证明作用在同一条查询上；行为面由集成测试兜底。
