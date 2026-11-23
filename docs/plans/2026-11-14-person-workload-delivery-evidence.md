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

## I06（2026-11-24 移出时的原文）

> 与上面两行同理：单行约 2.9KB，超出热账"单行目标 ≤600B"的约定；2026-11-24 为给 I27 之后的新行腾位置原样移出。两个长格如下，未改一字。

**交付说明（原第 4 格）**

`7c15a6a`（S4/S7/S8 + 评审修复）+`4a10773`（D-01/D-03 披露与 minimap 轴）。S4：`POST /api/assignments/:id/convert` 单事务（版本先行校验→墓碑/direct/角色/阶段校验→目标键查重→SE/MDE 槽位→字段继承（status/notes/change_type/base_assignment_id；SE/MDE 清 is_primary）→computed 派生→条件删除 rows=1→插入→DELETE/CREATE 审计同事务）；前端 committed 面板转换表单（direct 隐藏、角色/阶段选择、字段校验复用、phase 目标窗口/影响预览、加载/失败/重试、失败焦点归位、在途全局互斥）。S7：window.confirm 全部替换 ConfirmDialog（删除含对象身份、清空草稿、异步离页确认含 ghost/面板/行编辑/批量/交接/在途，修饰键/新窗口放行、direct 暂停恢复、丢弃行编辑/切换对象）。S8：默认窗口 clamp(最远 committed/ghost end, asOf+3..12 月)；>6 月热区月粒度；覆盖查询随窗口扩展；minimap=max(12 月,窗口)；远未来/超 12 月行给范围外定位（点击扩展）。评审 P0 修复：转换/撤销替换审计对标记 `[composite]`，AuditService 拒绝逐条撤销、审计页隐藏按钮；异步确认随人员切换清空；动作确认全部走 danger。P1：错误信封补 message、转换校验不再 `\|\| undefined`、phase 缓存形状统一、转换预览/失败焦点、深链 `tr[...]` 聚焦、长行范围外入口

**验证计数（原第 5 格）**

后端集成 **12/12**（成功/DUPLICATE/SLOT/VERSION 先于查重/审计失败回滚/复合审计不可撤销/角色不存在/无 timeline/墓碑/SE primary/分支 direct 404）；client 全量 **91 suites / 1763 passed**（新增 S4/S7/S8 与评审守卫：转换成功/409/空比例/倒置日期/phase 预览/加载失败/在途互斥/人员切换清空确认/行编辑离页/长行定位/深链焦点）；全量 Jest **5022 passed / 0 failed**（140 skipped）；person-workload E2E **5/5**；visual **20/20**（diff≤0.27%）；verify:states PASS；check-collection **360/160**；verify:cache PASS；lint 0 error；typecheck root/client 0；pre-commit 全门禁过
