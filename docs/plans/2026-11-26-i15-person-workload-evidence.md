# I15 证据：人员工作负载页整体评审 10 项（用户"全修"）

> 2026-11-14 会话。本文件原为 [ledger.md](ledger.md) 的 I15 行内容（2026-11-26 拆出，台账保持 ≤30KB）。
> 提交 `84fd642`（批次锚 `821d265`）。

## 修复清单

- 排除原因徽标按 paused / ended / future 分色并提升对比度（axe 2.97 / 3.93 → 0 违规）；
- 全员配置状态按 asOf 判定"计入当前 / 已结束"；
- 窗口外 lane 显示条数标记 + 图例只显示可见状态；
- 页面内层 `<main>` 改 div（landmark 唯一）；
- 泳道 H2 使用 `--text-lg` / 600（`--text-md` 未定义漂移）；
- minimap 标签 9px → 10px、按钮 32px、可见全部月份；
- 1366 面板字段 3 列、1600 六列；
- committed 面板与 staffing 互斥；
- 主编辑面日期统一 ISO 文本（`IsoDateInput` + 严格校验）；
- 中文副标题去多余空格。

## 验证

- axe 0 违规（light/dark × 1366/1600）；
- client 92 suites / 1784 passed；全量 Jest 5042 passed / 0 failed（140 skipped）；
- person-workload E2E 6/6；visual 20/20；verify:states PASS；
- check-collection 361/160；lint 0 error；typecheck client 0。

## 备注

待用户浏览器复验；车间的 9px / 15.2px / 黄色徽标 / 嵌套 main 均已消除；`--text-md` 不再被引用。
