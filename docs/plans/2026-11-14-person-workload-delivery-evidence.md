# 人员工作负载 Phase A / B 交付证据（I04a / I05）

> 2026-11-23 自热账 [ledger.md](ledger.md) 原样移出。这两行各约 2.5KB，内容全是已提交批次的验证计数，超出热账"单行目标 ≤600B"的约定，并把热账顶到了容量上限。热账里现在只留结论、提交、验收点与指针；本文件保存移出时的原文，**未改一字**。状态与裁决以热账行为准（热账行若与本文件不一致，以热账为准，并回头修这里）。

## I04a（移出时的原文）

| 事项 | 状态 / 负责人 | 基线 | 详情 | 备注 |
|---|---|---|---|---|
| I04a / Phase A 交付（S1+S2+S6）：已提交 fixed bar 拖动/缩放 → 就地面板 → 单 PUT 保存 → 撤销 toast | 完成、待用户验收 / Claude（2026-11-14 会话，用户："开工"） | d734b8d / 干净（除 `.zcode/config.json` 用户自有改动） | `ecf0123`（主体）+`1e15efd`（验收缺口：Enter/Esc、焦点归还、24px 手柄）。新增 `committedBarDrag.ts`（纯函数边界）、`AssignmentInspector.tsx`（共享 shell/影响预览）、`CommittedInspector.tsx`（受控 committed 面板）；`WorkloadGantt` 3px 阈值、预览驱动 bar、click 抑制、窄 bar 降级仅移动、24px 两侧命中区；`PersonWorkload` 快照版本+Saving+409 保留用户值/显式刷新、脏关闭确认、逆补丁撤销、焦点归还、与行编辑/批量/ghost 互斥；i18n/CSS；设计 §5.1 的暂停恢复/交接/删除保留为行内次级入口 | client 全量 **90 suites / 1734 passed / 1 skipped**（新增 15 纯函数 + 8 拖拽 + 5 面板用例；覆盖点击预填、单 PUT 快照版本、撤销逆补丁、409+刷新、脏关闭确认、Enter/Esc、phase 派生行只读）；person-workload E2E **3/3**（真实拖动→面板→PUT→读回→撤销；临时行 API 清理）；visual person-workload **20/20**（像素≤0.5%、axe/碰撞/溢出/只读全过）；verify:states person-workload **PASS**（0 new/0 color）；check-collection **358/160**（+1 E2E 已同步 floor）；verify:cache PASS；lint 0 error；typecheck client 0；pre-commit 全门禁过。**全量 Jest：4980 passed / 0 failed**（140 skipped；I03g 守卫批 5e9bb70 修正了此前用户工作区 IME 自测反例，复跑全绿） | 待用户浏览器验收拖拽手感/手柄命中；Phase B/C 未开工 |

## I05（移出时的原文）

| 事项 | 状态 / 负责人 | 基线 | 详情 | 备注 |
|---|---|---|---|---|
| I05 / Phase B 交付（S3+S5+S6 收尾）：批量平移/暂停/恢复、跨人员上下文接力、批量撤销 | 完成、待用户验收 / Claude（2026-11-14 会话，用户："开工"） | d734b8d / 干净（除 `.zcode/config.json` 用户自有改动） | `98398dd`。新增 `lib/batchShift.ts`（day/week/month 平移、月底钳制、跳过分项、下限=`min(原start,asOf)` 与 §4.2 同谓词）+8 用例；批量工具条「整体平移/批量暂停/批量恢复」：预览冻结目标清单/字段基线/版本/计算结果、应用逐行 PUT、blocked 分项计数、部分失败保留可重试、预览标出受影响窗口；暂停/恢复一次统一确认（含 direct 计数）且逐行快照版本；S6 批量撤销（成功子集逆补丁+保存响应版本，toast 单例）；表格行保存补上撤销；S5 staffing 面板改受守卫回调（`onNavigateToPerson`，拒绝时保留源面板）、深链 `?project=&assignment=` 等数据后定位/2s 高亮/聚焦行编辑、人员切换清理旧编辑会话与 ghost、无参数返回自动收起提示 | client **91 suites / 1750 passed / 1 skipped**（+8 纯函数、+6 页面用例：平移预览/blocked/参数变更作废/暂停确认/批量撤销/行保存撤销/S5 守卫/深链）；person-workload E2E **5/5**（临时人员两条分配：预览→应用→撤销→批量暂停→恢复；S5 跨人跳转定位；均 API 清理）；visual person-workload **20/20**；verify:states **PASS**；check-collection **360/160**；verify:cache PASS；lint 0 error；typecheck client 0；全量 Jest **4996 passed / 0 failed**（140 skipped）；pre-commit 全门禁过 | 待用户浏览器验收批量手势与跨人跳转；批量暂停/恢复按设计不提供撤销；Phase C（S4 convert/S7 统一确认/S8 自适应窗口）未开工 |
