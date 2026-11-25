# I19a 安全与凭证治理——移出热账的原文

> 2026-11-25 自热账 [ledger.md](ledger.md) I19a 行原样移出（该行约 2.1KB，超出"单行目标 ≤600B"；热账当时已超 30KB）。两个长格如下，未改一字。

**逐项说明（原第 4 格）**

`888f45d`。删除 `.mcp.json`（Jenkins+shadcn，含明文 token/TLS 关闭）；取消跟踪 `.env.development/.qa/.staging/.production`（保留 `.env.test`/`.env.e2e` 测试模板并标注）；`.env.example` 具体 key 改占位符；新增 `scripts/setup-env.mjs`（`--self-test`/`--rotate`，dev 已轮换 JWT/ENCRYPTION）；新增 `gitleaks.toml`+`.gitleaksignore`+pre-commit staged 扫描；新增 `scripts/security-audit.mjs`（secrets/deps/signatures）；新增 `scripts/rotate-encryption-key.mjs`；取消跟踪 `ssl/dev.capacinator.com.key` 并忽略 `ssl/*.key`；`security/osv-baseline.json`+`signature-exceptions.json`。**审计脱敏递归已修（`a86adde6`）**：`filterSensitiveFields` 递归对象/数组 + 键名大小写不敏感，嵌套 `profile.password`/`history[].token` 不再原样入审计；变异回浅层必红。**键名变体已修（`b08d7368`）**：按词段匹配 `api_key`/`access_token`/`client_secret`/`refreshToken`，password/secret 任一词段、token/hash/key 仅末段（tokenCount/hashAlgorithm/keyName 不误脱）。**依赖存量已分诊清偿（`ff3d9e01`）**：critical/high 160→109、总告警 310→219；simple-git 升 4.1.0 后零告警，其余兼容升级；knex 因类型破坏回退。

**验证计数（原第 5 格）**

`gitleaks git --pre-commit --staged` 0；`gitleaks git` 全史 0；OSV 310 findings（160 critical/high）已基线、新增 0；`npm audit signatures` 1 个过期 key 有书面例外；`rotate-encryption-key --check/--rotate` 开发库 0 行通过；pre-commit 全门禁过
