# UI & 交互评审报告：利用率报表动作弹窗（2026-12-03）

- 范围：`ReduceLoadModal`（减少负荷）、`AddProjectsModal`（添加项目）、`UtilizationReport.tsx`、`ReportsTabContent.tsx`、中英文文案
- 阶段：delivery（首轮盲评 → 修复 F1–F9 与 D1/D2 → 复核放行）
- 复核结论：**放行**（P0：0，P1：0，原 F1–F9 全部关闭，新增 1 条非阻塞 P3 `[NIT]` F10）

## judged 三节逐 ID（复核最新状态）
| 节 | 通过 | 问题 | N/A（附理由） |
|---|---|---|---|
| §交互与状态判据 IX-1..IX-7 | 5（IX-1、IX-2、IX-4、IX-5、IX-6） | 0 | IX-3（页内模态无路由切换；确认态按钮切换焦点已修妥）；IX-7（无拖拽/缩放等直接操作多步手势） |
| §数据可视化契约 DV-1..DV-8 | 4（DV-2、DV-6、DV-7、DV-8） | 0 | DV-1、DV-3、DV-4、DV-5（两弹窗不含坐标轴/柱条/折线/泳道图） |
| §界面文案契约 CP-1..CP-4 | 4（CP-1、CP-2、CP-3、CP-4） | 0 | 无 |

## 逐项核销（F1–F9 & D1–D2）
| 原 ID | 原等级 | 核销状态 | 处置摘要 |
|---|---|---|---|
| F1 | P0 `[GUARD]` | 已关闭 | 两弹窗拉取 `personAssignments` 均透传 `status='active'` + `start_date`/`end_date`，使用窗口隔离缓存键 `queryKeys.reports.utilizationPersonAssignments`；`AddProjectsModal` 判起止日期与报表窗口交集，不重叠时不虚增预计利用率并给出提示 |
| F2 | P1 `[GUARD]` | 已关闭 | `AddProjectsModal` 补 4 个字段级错误、`aria-invalid`/`aria-describedby` 与首错聚焦滚入；`ReduceLoadModal` 输入非法比例立即显示行内红字与 `aria-invalid` |
| F3 | P1 `[GUARD]` | 已关闭 | `AddProjectsModal` 按 `personId` 一次性初始化，`roles` 异步到达仅在空值时补填；父页 `EMPTY_ROLES` 稳定引用 |
| F4 | P1 `[GUARD]` | 已关闭 | `ReduceLoadModal` 改为全弹窗互斥锁 `anyBusy = busyId !== null`；HTTP 409 冲突自动 `refetch()` 并清陈旧草稿提示核对 |
| F5 | P2 `[GUARD]` | 已关闭 | 移除二次确认切入时聚焦「取消」，取消返回聚焦该行「移除」 |
| F6 | P2 `[GUARD]` | 已关闭 | `AddProjectsModal` 处理 `personAssignments` 的加载态与失败可重试告警 |
| F7 | P2 `[NIT]` | 已关闭 | `ReduceLoadModal` 单项比例徽章 `<=100%` 用中性样式，仅 `>100%` 亮危险色 |
| F8 | P2 `[NIT]` | 已关闭 | 区分搜索空态（含「清除搜索」按钮）与无项目空态；超 500 提示截断；加载态改用固定高度 3 卡骨架 |
| F9 | P2 `[NIT]` | 已关闭 | 接入 `i18n-error.ts` 本地化错误并附重试提示；缺失项目名回落本地化「未命名项目」 |
| D1 / D2 | 裁决 | 已落实 | D1 采纳分配后保持打开支持连续分配；D2 保持 100% 基线与主报表一致 |

## 复核非阻塞项
- **F10（P3 `[NIT]`）**：`AddProjectsModal` 连续分配使总利用率 `>100%` 时，横幅已改为切换为红色超载告警（`util-modal-banner--danger` + `AlertTriangle`），并补单测覆盖（12/12 PASS）。

## 证据截图
- `docs/evidence/2026-12-03-utilization-modals/zh-light-20px-reduce-2x-2549x1300-light-zh-CN.png`
- `docs/evidence/2026-12-03-utilization-modals/zh-light-20px-add-2x-2549x1300-light-zh-CN.png`
- `docs/evidence/2026-12-03-utilization-modals/zh-dark-20px-reduce-2x-2549x1300-dark-zh-CN.png`
- `docs/evidence/2026-12-03-utilization-modals/zh-dark-20px-add-2x-2549x1300-dark-zh-CN.png`
- `docs/evidence/2026-12-03-utilization-modals/en-light-20px-reduce-2x-2549x1300-light-en-US.png`
- `docs/evidence/2026-12-03-utilization-modals/en-light-20px-add-2x-2549x1300-light-en-US.png`
- `docs/evidence/2026-12-03-utilization-modals/zh-1366-16px-reduce-2x-1366x768-light-zh-CN.png`
- `docs/evidence/2026-12-03-utilization-modals/zh-1366-16px-add-2x-1366x768-light-zh-CN.png`
