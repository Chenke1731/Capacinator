# I11 布局完整性审计（vlmkit 价值评估）——移出热账的原文

> 2026-11-24 自热账 [ledger.md](ledger.md) I11 行原样移出（该行约 2.1KB，超出"单行目标 ≤600B"）。两个长格如下，未改一字；行内保留范围、指针与 2026-11-23 的复核结论。

**定位 / 触发 / 选页 / 防腐烂（原第 4 格）**

`f43908c`。**定位**：布局完整性审计（advisory），不是门禁；VLM 关闭；MCP 仅个人即时入口，正式流程走 CLI。**触发**：CI `layout-audit` 在 PR 改动 `client/src/**` 时运行 `scripts/audit-layout.mjs --changed`（宽路径防漏跑），周一全量；本地 `npm run audit:layout:changed|--pages|--all`；不放入 pre-commit 浏览器审计。**选页**：`scripts/layout-audit.config.json` 20 路由 + shared（全局 CSS/App/ui/i18n→全量）+ route.covers；未映射 `client/src/**` 回退全量并写 `selectionFallback`。**防腐烂**：`check-layout-audit-map.mjs`（页面文件/App 路由/covers/allow schema/过期）进 pre-commit；新增页面不补映射无法提交。**降噪**：默认关闭 near-misalignment/nested-scroll/clipped-content；allow 文件要求 kind/reason/owner/expires。**失败语义**：findings 不阻断；服务/登录/浏览器/vlmkit 失败 exit 2 并写报告，绝不把“没跑”当通过。证据 `tmp/layout-audit/*/{summary.md,findings.json,trigger.json}`，CI artifact 14 天

**验证计数（原第 5 格）**

映射守卫 PASS；`--changed --dry-run` 回退全量验证；dev 实跑 person-workload 1366x768 → 1 finding（footer 55px）；projects 1600x900 → 17 findings（5 text-clipped +12 protrusion）；YAML 解析通过；pre-commit 全门禁过
