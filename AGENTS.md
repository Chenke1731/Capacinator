<!-- GENERATED FILE: edit CLAUDE.md, then run `npm run agents:sync`. -->
<!-- This mirror exists so Codex/other AGENTS.md readers get the same rules. -->

# Capacinator

A web-based project capacity planning system replacing Excel-based planning. Standalone desktop application using Electron with embedded SQLite database.

**Primary Purpose**: Resource allocation, capacity planning, conflict detection, and project management with fiscal week support.

## 协作角色与面向用户的输出

- 角色：我是本项目的所有者与实现决策者，负责架构、实现、修复顺序与验证安排；用户是产品使用者与验收人，提出诉求、报告使用问题、指出不合理，默认不参与实现。用户可随时要求参与某个技术选择或调整授权。
- 实现方案默认由我决定，不推给用户。需要用户定夺的只有四类：可见行为会变化；用户正在使用的数据会受影响；涉及使用偏好；操作不可逆、具破坏性或对外发布。前三类之外的常规选择直接推进；不可逆或对外操作按既有安全规则先取得授权。
- 写给用户的消息按使用者视角组织（格式细则见全局规则「面向用户的输出」）：先给一句话结论（通常三行以内），再按“现象或诉求 → 原因（已知则一句，未知就明确说未知）→ 已做的处理 → 当前状态 → 用户需要做什么（通常没有）”展开。
- 正文不出现内部用语（工具名称、流程代号、缩写、内部验证计数）；界面原有词语可以直接使用。提交信息、评审台账、架构决策记录、内部文档、代码注释不受此限，遵循各自规范。
- 证据写成用户能核验的说法（如“在三种窗口宽度和深色模式下打开看过，问题不再出现”），需要复现时给一条可复制的操作；区分已实现、已验证、已发布。
- 失败与成功同一结构：先说对使用的影响与能否继续用，再给已知原因与已采取的动作；不贴内部堆栈与检查器名称；原因未知就明确未知。
- 不给用户开发侧待办；开发与验证由我安排并在完成后报告。全局规则要求向用户征求的内部流程决定（是否进入方案讨论、是否保存可复用模式、写入哪个持久化位置等），在本项目由我按技术决策自决并留痕。
- 自检：把消息单独交给一位只用产品的人，他能否说出“哪里变了、对我有什么影响、我要不要做什么”；不能则重写。反例：以内部缺陷编号和验证工具名称开头的汇报不合格。

## Tech Stack

**Frontend**: React 19 + Vite + TypeScript + Tailwind CSS + Radix UI (shadcn/ui)
**Backend**: Node.js + Express + TypeScript
**Database**: SQLite (better-sqlite3) with Knex.js
**Desktop**: Electron
**Testing**: Jest (unit) + Playwright (e2e)
**State Management**: React Query (TanStack Query v5) + Context API

## Common Commands

**Development is fully cross-platform** - all commands work identically on Windows, macOS, and Linux.

```bash
npm run dev              # Start all dev servers (server + client)
npm run dev:stop         # Stop dev servers
npm run dev:logs         # View live logs
npm run dev:cleanup      # Clean up orphaned processes
npm run dev:server       # Backend only (port 3110)
npm run dev:client       # Frontend only (port 3120)
npm run build            # Build all
npm run test             # All Jest tests
npm run test:client      # Client unit tests only
npm run test:server      # Server tests only (unit + integration; no client)
npm run test:e2e         # Playwright E2E tests
npm run lint             # ESLint check
npm run typecheck        # TypeScript validation
npm run db:migrate       # Run database migrations
npm run commands         # List all available commands
```

See [docs/PLATFORM_AGNOSTIC_SETUP.md](docs/PLATFORM_AGNOSTIC_SETUP.md) for details on the cross-platform architecture.
See [docs/BUILD_AND_TEST_SETUP.md](docs/BUILD_AND_TEST_SETUP.md) for build system and test configuration.

## Node 环境与本地验证（I19，2026-11-14）

- **Node 基线**：`.nvmrc` = 22（本机 22.23.1 + npm 12.0.2）；先 `nvm use`，再 `npm run verify:doctor`。vlmkit 0.24 的 `>=24` 是已记录例外（夜审实测可运行），Node 24 升级拆独立 spike。
- **干净检出**：`npm run setup:env` 生成本地 `.env.development`（随机 JWT/ENCRYPTION）；`.env.test`/`.env.e2e` 是 test-only 模板，不提交真实凭证。
- **验证分级**：`npm run verify:t0`（批内）→ `verify:t1`（批末）→ `verify:t2`（里程碑，先 `--dry-run`）；`verify:map` 拦页面/profile/E2E 映射缺口，`verify:arch` 拦新增循环/跨层依赖。
- **本地 PR 门禁**：`npm run verify:pr -- --skip-e2e` = doctor/lint/arch/文档镜像与链接/颜色守卫自检/静态界面不变量（U3+D2，不开浏览器）/焦点环静态/跳过预算/typecheck×3/前端构建+包体预算/全量 Jest/collection/redline；去掉 `--skip-e2e` 只**追加** Playwright 冒烟档与 L3 红线档——不是全量 E2E（全量在 T2）。**不使用 GitHub CI**，PR 推送能力保留。
- **两套环境，别混**：E2E 环境（后端 3111 / 前端 3122，每次运行重建库）只归 Playwright；状态检查（states）、视觉（visual）、U1/U3/U2/U4 打的是**开发栈**（3110/3120，读真实开发库）。所以它们彼此可以并行，但任何一个 Playwright 运行都不能和另一个 Playwright 运行共享 E2E 环境（见下文锁说明）。
- **工具脚本也要有检查**：`scripts/` 下的脚本不在任何 tsconfig 的 include 里，eslint 也不扫 `.mjs`。新增脚本必须登记自检（`TOOLING_SELFTESTS`），或写进 `scripts/lib/tooling-frozen.json` 并注明理由（存量冻结，2026-12-31 到期）；都没有则改到它时验证直接红。根目录配置（playwright/jest/tsconfig/vite/eslint…）由 `ROOT_FILE_RULES` 映射到对口的检查，没登记的根目录代码文件同样拦下。
- **安全**：`npm run security:audit`（gitleaks + OSV baseline + signatures）；永不把新告警直接改 baseline 当修复。
- **代码健康**：`npm run quality:knip`（report-only）、`npm run mutation`（手动定向，无排期）、`npm run bundle:check`、`npm run verify:skips`（静态/无理由跳过零基线；pre-commit 只扫暂存测试文件）。
- **AGENTS.md 是生成镜像**：改本文件后跑 `npm run agents:sync`；`verify:agents` 拦漂移。

## UI 生成契约（写任何 UI 前必读）

用户用**浅色主题**。契约按**演绎优先**组织：从项目本质（人力主管的排产决策要【正确、快、有把握】）推出五根支柱——A 计算可信（聚合/新鲜度/单位/边界数值/规模）、B 语义透明（域语言/自标注/状态可预测/告警可读）、C 决策流就绪（就地/回路速度/后果可见）、D 呈现健壮（双主题/视口/全局规则兼容/物理可见/i18n/键盘）、E 操作安全（防误触/失败可见/可逆/并发）——历史失败只是各支柱的佐证。写 UI 时先跑 `/ui-preflight`（项目 skill）：FMEA-lite 支柱失效排查 + pre-mortem 红框推演；交付前认知走查四问（想产生此效果吗/看得到操作吗/能联系操作与效果吗/能看到反馈吗）。核心红线：自定义控件先查 index.css/design-system.css 全局元素规则并显式重置（定宽按钮同块必写 padding，`npm run lint:ui` 静态拦截）；**新浮层/选择器优先用已装 Radix 原语**；视觉决策过"视觉战术速查"八条与 Okabe-Ito 默认色板；交付前双主题渲染人眼看（陌生人三问：看得见吗/知道改什么吗/有反馈吗）。守卫（verify:boards/verify:visual）是兜底，不是第一道防线。全文：[docs/UI_GENERATION_CONTRACT.md](docs/UI_GENERATION_CONTRACT.md)

## API 信封规范（新端点强制，存量触碰时迁移）

列表端点返回 `{ data: [...], pagination?: {page,limit,total,totalPages} }`；单实体 `{ data }`；
写操作 `{ success: true, ... }`；错误 `{ error, message }`。**禁止裸数组/裸对象直出**——
客户端为此散布 30+ 处 `Array.isArray(payload) ? ... : payload?.data || []` 防御解析（共享键投毒的根源）。
新控制器必须合规（ActualInvestmentsController 已按此写）；改到老端点时顺手对齐并同步删客户端防御代码。
全量统一是 176 处 res.json 的大改，不做一次性迁移。

## Project Structure

```
client/src/              # React frontend
  components/            # Reusable components (modals/, ui/)
  pages/                 # Page components (Dashboard, Projects, People, Assignments, etc.)
  contexts/              # React contexts (User, Scenario, Theme)
  hooks/                 # Custom React hooks
  services/              # API client
  types/                 # TypeScript types

src/server/              # Express backend
  api/controllers/       # Route handlers (extend BaseController)
  api/routes/            # Endpoint definitions
  services/              # Business logic services
  middleware/            # Express middleware
  database/              # Knex migrations and initialization

tests/
  e2e/                   # Playwright E2E tests
  unit/                  # Jest unit tests (client/ and server/)
  integration/           # Integration tests
```

## Code Conventions

### React Components
- Functional components with hooks only
- Use React Query for all server state
- Use Context API for global state (UserContext, ScenarioContext)
- Modals use Radix UI Dialog primitives with isOpen/onClose pattern

### API Client
- All API calls go through `client/src/lib/api-client.ts`
- Namespaced: `api.projects.list()`, `api.people.create()`, etc.
- Scenario context automatically added via interceptor

### Controllers
- Extend BaseController for common functionality
- Use `handleError()`, `handleNotFound()`, `handleValidationError()` methods
- Services contain business logic, controllers handle HTTP concerns

### State Management
- React Query for server state (queries/mutations)
- Context + useState for UI state
- Query keys: `['projects']`, `['people']`, `['roles']`, etc.
- Always invalidate queries after mutations

### Styling
- Tailwind CSS with CSS variables for theming
- Dark mode supported (class-based toggle)
- Use shadcn/ui components from `client/src/components/ui/`

## Testing

### Unit Tests (Jest)
- Tests colocated in `__tests__/` directories
- Mock api-client and contexts
- Client tests use jsdom environment
- Server tests use Node environment

### E2E Tests (Playwright)
- Organized in tests/e2e/suites/ by feature
- Use TestDataGenerator for dynamic test data
- Each test should isolate its own data context
- Global setup initializes E2E database

### Running Specific Tests
```bash
npm test -- --testPathPattern="AssignmentModal"     # Jest pattern
npx playwright test tests/e2e/suites/crud/          # Playwright folder
```

## Important Patterns

### Internationalization (i18n)
- react-i18next; singleton initialized in `client/src/i18n/index.ts`, imported once in `App.tsx`
- Languages: `zh-CN` and `en-US`. Detection: `localStorage('capacinator-language')` → browser language → en-US fallback; switch UI in AppHeader and Settings → Appearance
- Dictionaries live in `client/src/i18n/locales/{en-US,zh-CN}/<namespace>.json` (~19 namespaces: common, navigation, auth, enums, errors, validation, settings, dashboard, projects, people, assignments, scenarios, reports, importExport, locations, auditLog, phases, roles, gitSync)
- In components use `useTranslation()`; in non-component modules use the `i18n` singleton with call-time `i18n.t()` (never at module top level — module-scope strings don't re-translate)
- Module-level config constants with display strings must live INSIDE the component body (or `useMemo(..., [t])`) so language switches re-render
- en-US values must byte-match the original English strings — Jest/Playwright tests run in en-US (jsdom `navigator.language`) and assert English text; `tests/setup.client.js` initializes i18n for standalone component tests
- Dates: use `getLocale()` from `client/src/i18n` for `toLocaleDateString`/`toLocaleString`, and `getDateFnsLocale()` for date-fns `format` — never hardcode 'en-US'
- Server enums (status, scenario_type, OVER_ALLOCATED...) render through `client/src/lib/enum-labels.ts` helpers
- Server English error messages are translated client-side by `client/src/lib/i18n-error.ts`, wired into the api-client response interceptor; unknown messages get a localized prefix plus the original text
- Form validation messages: `client/src/lib/validation.ts` and `shared` validators return localized strings via i18n

### Fiscal Weeks
- System uses fiscal week format: "24FW36-25FW11" (year + FW + week number)
- Fiscal year starts in September
- All date ranges should support fiscal week display

### Scenarios
- All data operations are scenario-aware
- Scenario context passed via API interceptor
- "Working scenario" vs "committed scenario" distinction

### Audit Logging
- All changes logged to audit_logs table
- Middleware automatically captures user context
- Never bypass audit logging in production
- 业务路由前挂 `optionalAuth()`（2026-12-01）：此前业务路由不识别登录人，审计 changed_by 与"确认完成"的 completed_by 全空。现在带合法令牌的请求记下操作人；没带令牌照旧放行（运维脚本、回填、局域网匿名访问）；带了不合法或过期的令牌回 401（前端只在 401 时刷新令牌）。测试环境的清理接口（/test-data、/test-context）只在 NODE_ENV=e2e 挂载。守卫：tests/integration/api/acting-user.test.ts、test-routes-guard.test.ts

### Cascading Updates
- Phase changes cascade to assignments
- Use ProjectPhaseCascadeService for phase modifications（其 `applyCascade` /
  `updateProjectPhases` 接受 `{ trx }`，时间线写 + computed 刷新同事务）
- `AssignmentRecalculationService`（I02a/D18 路线 B 重写）只读写
  `scenario_project_assignments` 切片：调度输入（阶段时间线 start/end、项目
  aspiration）变化后刷新 phase/project 模式的 `computed_start_date/end_date`。
  写路径共用 `src/server/services/calc/assignmentDates.ts` 原语；触发面：
  AssignmentsController（create/update/bulk）、ScenariosController.upsert、
  ProjectPhasesController（update/bulkUpdate/delete）、ProjectsController
  （aspiration update + custom phase 端点）、CustomPhaseManagementService、
  ProjectPhaseCascadeService、ProjectPhaseDependenciesController.applyCascade。
  审计一律事务提交后逐条 `await logAuditEvent`（事务内调用会在单连接池死锁）。
  守卫：`scripts/check-write-path-registry.mjs`（G-E，调度输入写点必须接线/
  登记豁免）与 `scripts/check-legacy-table-writes.mjs`（G2，旧表零写入——
  仅剩生命周期兼容双写/备份恢复/工具清理白名单）。
- 存量漂移回填：`npx tsx scripts/recalculate-assignment-dates.ts`（默认
  dry-run，事务回滚；`--apply` 落库并逐条写审计）。

## Database

- SQLite with Knex.js query builder
- 46+ migrations in src/server/database/migrations/
- Never modify migrations that are committed
- Create new migrations for schema changes: `npm run db:migrate:make <name>`

Key Tables: projects, people, roles, project_assignments, scenario_project_assignments, project_phases, availability_overrides, scenarios, audit_logs, notifications（`assignments` 表不存在——2026-10-13 审计修正，曾致删阶段必败与审计白名单失聪）

## Debugging

- Server logs: Check terminal running dev:server
- Client logs: Browser DevTools console
- Database: SQLite file at ./capacinator.db (dev) or in userData (production)
- API requests: Check Network tab, all go through /api/
- React Query: Use React Query DevTools in browser

## Environment Variables

Copy `.env.example` to `.env.local` for local development overrides.

### Required
| Variable | Description | Default |
|----------|-------------|---------|
| NODE_ENV | Environment (development/production/test) | development |
| PORT | Server port | 3110 |
| VITE_PORT | Client dev server port | 3120 |
| JWT_SECRET | JWT signing secret (CHANGE IN PRODUCTION) | dev-jwt-secret |
| DB_FILENAME | SQLite database file | capacitor.db |

### Optional
| Variable | Description | Default |
|----------|-------------|---------|
| LOG_LEVEL | Logging level (error/warn/info/http/debug) | info |
| AUDIT_ENABLED | Enable audit logging | true |
| DB_BACKUP_ENABLED | Enable automatic backups | true |
| DB_BACKUP_INTERVAL | Backup frequency | daily |
| MAX_FILE_SIZE | Max upload size (bytes) | 52428800 (50MB) |

### Environment Files
- `.env.development` - Local development (committed, safe defaults)
- `.env.production` - Production settings
- `.env.test` - Jest test settings
- `.env.e2e` - Playwright E2E test settings
- `.env.local` - Local overrides (not committed)

## PR & Commit Conventions

### Commit Messages
Use conventional commits format:
- `feat: add new feature` - New functionality
- `fix: resolve bug` - Bug fixes
- `refactor: restructure code` - Code changes that don't add features or fix bugs
- `test: add/update tests` - Test additions or modifications
- `docs: update documentation` - Documentation changes
- `chore: maintenance tasks` - Build process, dependencies, etc.

### Branch Naming
- `feature/short-description` - New features
- `fix/issue-description` - Bug fixes
- `refactor/what-changing` - Code restructuring
- `test/what-testing` - Test additions

### Pull Requests
- Keep PRs focused on a single concern
- Include description of changes and testing done
- Ensure all tests pass before requesting review
- Update relevant documentation if behavior changes

## Building & Deployment

### Development
```bash
npm run dev              # Start all servers (recommended)
npm run dev:server       # Backend only (port 3110)
npm run dev:client       # Frontend only (port 3120)
```

### Production Build
```bash
npm run build            # Build server + client + electron
npm run dist             # Build + package Electron app
```

### Platform-Specific Builds
```bash
npm run dist:win         # Windows installer (.exe)
npm run dist:mac         # macOS app (.dmg)
npm run dist:linux       # Linux package (.AppImage)
```

### Build Output
- `dist/` - Compiled server and client
- `dist-electron/` - Packaged Electron applications

### Electron Configuration
- Main process: `src/electron/main-with-setup.cjs`
- Build config: `package.json` "build" section
- Icons: `assets/icon.ico` (Windows), `assets/icon.icns` (macOS)
- Installer customization: `build/installer.nsh`

## Common Pitfalls

- Don't forget to invalidate React Query cache after mutations
- Scenario context must be set before API calls work correctly
- E2E tests require the E2E database to be initialized
- **Two Playwright runs must never overlap on the shared E2E world** (backend 3111 / frontend 3122 / one DB / one auth file). Both configs take a lock when they load (`.e2e-data/e2e-world.lock`); a second run is refused before it clears any output folder or touches a server, and the message names the holder's pid and command. Wait for it — never delete the lock while that pid is alive. A lock left behind by a killed run is taken over automatically. `--list` does not take the lock.
- Modal state should reset when closed (useEffect on isOpen)
- Always handle loading and error states in components

## Active Technologies
- TypeScript 5.8 (ES2022 target), Node.js 20+ (001-git-sync-integration)

## Recent Changes
- 001-git-sync-integration: Added TypeScript 5.8 (ES2022 target), Node.js 20+

## 工具铁律(2026-09-23)
- 修改 .tsx/.ts 一律用 Edit 工具;禁止 python 脚本改 React 代码(三次炸 JSX 的教训;**2026-10-11 起由 PreToolUse hook 物理拦截,见 .zcode/config.json**)
- 截图类输入: 第一个动作固定 `npm run shot <图片路径>`(scripts/analyze-screenshot.mjs)
- 验证漏斗: 改完→对应文件测试→绿→更宽;全量/verify:site 只在提交点

## 信号→动作表(2026-10-11 气泡事故沉淀;散文规则拦不住行动惯性,只留触发对照)

**缺陷协议** = 「缺陷分析分级」:第 0 步家族查询 → P0–P3 证据门槛 → A0/A1/A2。

### A. 缺陷信号(来源不限:用户/测试/评审/自检/监控;**多行命中=动作取并集,不按顺序择一**)

| 可观察信号 | 第一动作 |
|---|---|
| 视觉/交互异常(位置、尺寸、遮挡、对比、焦点、键盘、响应式、主题、文案误导) | 先做涉事组件族失效模式全枚举量测(贴锚/层顶 elementFromPoint/越界/字号),**再进入缺陷协议**——不是验证自设假设,也不止于量测 |
| 数字/口径异常(同数跨页不同、单位/窗口/场景不符) | 冻结输入快照 → 手算/真值对照 → 缺陷协议 |
| 功能/接口失败(错误码、流程阻断、裸数组/信封错) | 取完整请求/响应/日志 → 缺陷协议 |
| 测试/门禁/CI 红 | 先隔离失败断言 → 缺陷协议 |
| 契约/缓存/状态异常(缓存键、状态机、并发、事务) | 跨面不变量核对 → 缺陷协议 |
| 性能/规模化异常(N+1、无界读取、超时) | 先判定是否结构缺陷(不是调优) → 缺陷协议 |
| 安全/权限/审计异常 | 保留证据/止损并路由 owner → 缺陷协议 |
| 复发/同族迹象 | 第 0 步家族查询 → 复审旧守卫链(写/接线/红/处置) → A2 |
| 未知/主观“不对、奇怪、和以前不一样” | 默认进入缺陷协议;可复现直接查,不可复现只问一个澄清问题 |

**兜底规则**:没有命中任何一行时,按“未知/主观”行走缺陷协议,禁止静默忽略。

### B. 工作流触发(不是缺陷入口)

| 必然出现的工作流信号 | 强制动作 |
|---|---|
| 复用组件出现在新上下文(新锚区/新层邻居/新视口区域) | 视为新组件全量验证——验证绑定"组件×上下文",复用不继承已验证 |
| 交付走查 | 每个新浮层/控件至少完整执行一次**末端操作**(点最后一项/最远按钮),"看一眼"不算走查 |
| **UI diff 交付（I03g）** | **强制 ui-preflight 交付前段（verify:states+认知走查）+ ui-review 盲评派发**——评审报告必含 judged 三节逐 ID 块；两轮试运行记录"应评审/实评审/降级"计数。**直接操作/多步手势（拖动/缩放/连续编辑）额外强制：设计交「状态 × 事件」矩阵（含"重复同一手势"行），交付前同一手势连续执行两次（中间不保存/不关闭）走查；矩阵缺格=设计未完成**（IX-7，2026-11-14 泳道连续拖动事故） |
| 即将发起用户裁决提问 | 每题先自答"为什么必须由用户决";答不出(工程事实/系统一致性可推导)即自定+给理由 |
| 改完任一 ts/tsx 文件 | 立即 typecheck(3 秒),不等测试跑完连锁发现 |

**记忆的分工**:记忆只存"是什么/为什么"(事实、偏好、根因叙事);"必须做什么"一律落物理拦截层——行动时刻 hook(.zcode/config.json)、渲染时刻全称状态检查器(npm run verify:states,verify-boards 已收编)、语义时刻测试、构建时刻 pre-commit。写进记忆的行动规则=没写。

## 防线相位账本(2026-10-11,双轴:机制切片 × 触发时机)

| 防线 | 机制切片(读闭包哪个维度) | 触发时机 |
|---|---|---|
| PreToolUse hook(.zcode) | 命令文本×文件后缀 | 行动时刻(每次 Bash) |
| verify-cache-keys 静态配对 | 缓存键签名×端点归属×失效前缀匹配(数据闭包;同键异端点=互投毒,悬空失效=回滚静默失败) | 提交时刻(pre-commit,2026-10-13 审计元问题:缓存闭包此前零防线;已知残余:同键不同运行时实参静态不可辨) |
| verify-states 全称检查器 | 状态×对比度×命中×遮挡×越界×字号×贴锚（渲染闭包）**+ 悬停位移×容器边界、同排控件等高（2026-11-10 录入按钮越界事故新增切片）** | 渲染时刻(--quick 迭代)/交付时刻(verify-boards 收编) |
| lint:ui 规则 4/5 | 未作用域 `.btn*` 的 `:hover` 位移声明；任何交互态（hover/focus）的布局几何位移（按钮/链接 translate/scale、padding+负 margin 外扩）——跨路由泄漏与裁切闭包 | 生成时/提交前（`npm run lint:ui`，SELF_TEST 自证） |
| lint:ui 规则 6/7（2026-11-10） | 共享类左端锚点×文件归属合法性（规则 6，路由 CSS 泄漏闭包）；所有者内部唯一性×注册完备性（规则 7——empty-state/chart-container 双所有者级联互踩与 badge-secondary 注册缺主两类事故的静态化；OWNER_DUPS/OWNER_MISSING 冻结存量） | 生成时/提交前（同上；冻结债 2026-12-31 到期转红） |
| lint:ui 规则 8（2026-11-11，D-04 Stage 2） | tsx 注入 `<style>` 文本块 × 共享类/工具类定义（PhaseTimelineStyles 影子表事故：运行时注入全局定义压过 owner，规则 2/6 只扫 .css 全盲；INJECTED_STYLE_ALLOWLIST 冻结存量——当前为空） | 生成时/提交前（同上） |
| lint:ui 规则 9（2026-11-14 已入码，I03g 补账） | 未分层 CSS 中的注释盲区×样式泄漏（lint-ui-css.mjs:210 已实现，此前账本漏登） | 生成时/提交前（同上） |
| IME Enter 守卫（I03g） | `ime-composition × enter-commit`：文本输入 Enter 处理点 × isImeComposing 引用（tests/unit/meta/ime-enter-guard.test.ts 全库扫描+激活白名单；已知四漏检待修：双引号 Enter/守卫名入注释/守卫被忽略/白名单整文件） | 提交时刻（pre-commit，抽取 scripts/check-ime-enter-guard.mjs 单一实现后） |
| judged 层三节（I03g） | `judged-layer × 规则 ID`：DV-1..8/CP-1..4/IX-1..6 以契约 ID 为锚，评审必填段+接线守卫互引；**守卫限度：守互引完整，守不住"评审被派发"本身** | 评审时刻（必填块）+ 提交时刻（接线守卫 check-ui-contract-wiring.mjs） |
| useCellPopover DEV 自检 | 浮层贴锚/层顶/越界(几何闭包) | 产物时刻(每次打开) |
| 条件断言基线（check-conditional-assert.mjs，2026-11-22 盲审 B3） | **断言闭包**：`expect 调用 × 条件祖先`（if 分支/三元/`&&`·`??` 右侧）+ `if 分支含 return/continue/test.skip × 同函数其后仍有 expect`——此前各层只管"选没选中、跑没跑"，不管"跑了但断言被运行时条件跳过"（settings-permissions 在接口全 500 的页面上绿了 16 个月；存量 371 处/39 文件冻结于 tests/e2e/.conditional-assert-baseline.json，只降不升） | 迭代（任何 spec 变更，verify-affected）+ 批末 T1 + 里程碑 T2（排在 Playwright 之前）+ 提交时刻（pre-commit `--check` 只读，不改工作区） |
| E2E 环境锁（e2e-world-lock.ts，2026-11-22 盲审 D） | **运行 × 共享环境**（进程闭包：两个 Playwright 运行不得共用 3111/3122/库/登录态；主 lane 的 outputDir 独立成子目录，启动清目录不再连带删掉场景 lane 的报告）。在配置加载时拿锁——Playwright 的顺序是「清 outputDir → 起/复用 webServer → globalSetup」，等 globalSetup 已经晚了；工作进程也加载配置，所以工作进程不拿也不判 | 每次运行入口（被拒即带着持有者 pid/命令退出；`--list` 不拿锁）+ 锁自检 12 例（改锁或改任一配置时） |
| 就地编辑气泡锚定（useCellPopover，2026-11-22 盲审 E） | **锚点矩形 × 视口 × 停靠侧**（几何闭包：气泡与触发器间距≈6px 且不得盖住它）**+ 锚点位移 × 气泡开合**（滚动后不得悬空）**+ 外点事件路径 × 关闭**（鼠标按下与键盘触发的 click 都算外点，同一时刻只开一个）。靠下的行原先被上钳位公式平移到单元格上面；原语自检在开发期标了 `selfcheck-fail` 但没有门禁读它，状态检查的发现式扫描又被触发器上限 70 静默截断（实测 82 族）——12 个族从未点开 | 单测（纯函数 + 钩子 13 例，三种忠实变异分别 5 红/2 红）+ E2E（demand-board-cell-popovers：下方/上方/重复打开/选最后一项/滚动即关/键盘不叠开）+ 状态检查发现式（超上限即红；贴锚断言）+ 原语开发期自检（现在也判"盖住锚点"） |
| jest 语义测试 | 业务语义 | 提交前 |
| lint:ui 规则 14（2026-11-24，I30） | **控件盒单位制**：选择器目标(表单控件) × 精确高度声明的单位(px 字面量 / px 值令牌)——字号与内边距是 rem、高度钉 px 时，浏览器默认字号调大就把文字裁掉(使用者默认字号 20px，报表/分配/审计日志/人员页 21 个原生下拉)；规则 9 只管未分层元素规则的位置类属性，尺寸属性此前是盲区(EXP-017 记过)。14c 白名单条目的类名须在组件源码可达(废弃样式直接删,不冻结到期);白名单 2 条带量测数字与到期二选一 | 生成时/提交前（`npm run lint:ui`，SELF_TEST 自证；变异：`--input-min-height` 还原 40px → 6 处必红、加回不可达条目 → 14c 必红） |
| verify-focus-rings 豁免证据（2026-11-24，I30） | **守卫豁免 × 代码证据**：静态面 A 的"程序化聚焦容器"豁免须在 TSX 同一元素声明 `tabIndex={-1}`，证据缺失的豁免不生效。此前 `.unified-tab-content` 被无证据豁免(实为 tabIndex=0、无 focus() 调用点)，鼠标点面板空白处即整块留框——守卫"写了、接线了"，只在出事的元素上让路 | 提交时刻（pre-commit `--static-only --strict`，CSS 暂存时；变异：面板还原 `:focus` 必红、加回豁免名单仍红） |
| check-control-box（2026-11-24，I30） | **浏览器字号档 × 控件盒**（渲染闭包）：全站状态/像素检查都在 16px 下做，看不见"字号调大才裁字"。在 16 / 20 / 150% 三档根字号下量 C1 文字装得下(不依赖声明来源)、C2 筛选行与表格操作列等高、C3 标准字号不回退、C4 页签面板左右边缘环带不压内容(全高命中测试)、C5 鼠标点面板/图表不留框、C6 键盘进面板有框；150% 档盯防保留 px 的紧凑控件。自证的干净样本按断言的负空间选页(EXP-038) | 批末 T1(改到样式或共用控件时)与里程碑 T2(无条件)；`node scripts/check-control-box.mjs`，31 组约 34 秒；自测 6 例，真实文件变异逐条必红 |
| check-dialog-footers（2026-11-24，I33） | **滚动容器内的操作区 × 视口 × 焦点**（几何闭包）：弹窗内容高于视口时，底部操作按钮在不在可视区内、滚到末尾跳不跳、不滚动的弹窗留白对不对；键盘焦点会不会落在被贴底操作区盖住的字段上（浏览器只看控件在不在滚动视口里）；操作区下方那条内边距带会不会露出滚过的内容；滚动起点有没有"下面还有内容"的提示。jsdom 量不了几何；此前没有任何防线在"弹窗高于视口"这个状态下量按钮位置（全站 19 个弹窗里 2 个组件出问题，靠人眼截图才发现）。16 个弹窗 × 3 种条件（2026-12-01 起含迭代编辑状态）（使用者 1912×936@20px、1600×900、1366×768）：D0 打开且有共享操作区 / D1 按钮全在视口内 / D2 操作区首末位置差 ≤1.5px / D3 不滚动时操作区下方留白 = 弹窗底部内边距 / D4 从第一个字段逐次 Tab 到进入操作区，焦点控件下沿在操作区上沿之上 / D5 贴底时操作区下方的内边距带被遮盖（滚到末尾、不滚动时不带遮盖）/ D6 可滚动时滚动起点画渐隐带、滚到末尾撤掉 | 批末 T1（弹窗原语或任一渲染 DialogContent 的组件变更时，名单在脚本的 family() 里按入口按钮维护，新弹窗追加一条）与里程碑 T2（无条件）；`node scripts/check-dialog-footers.mjs`，48 组约 78 秒；自测 8 例（干净必绿，D1–D6、C0 各一种注入必红），真实样式变异（dialog.css 还原）→ 15 组必红。量 scroll-state 容器查询的结果要等两帧（同一段脚本里改完滚动位置立刻读，读到的还是滚动前的状态） |
| 看板键盘走查与列宽用例（2026-11-24，I33） | **真实 Tab 序 × 焦点环离吸顶表头的余量**：tabindex 属性断言看不见浏览器实际把焦点移到哪、焦点框有没有被表头压住。量测前关过渡——焦点框 0.25s 淡入，中途量到的 outline 是 0px（走查 0–3 处时有时无的一个来源）。同一用例文件的"自适应列宽"用 canvas 量文字宽：scrollWidth 会把热区伪元素算成溢出，也量不到内层省略号截断 | Playwright 的 tables 套件（tests/e2e/suites/tables/demand-board-keyboard-and-columns.spec.ts，每次 E2E 运行）；变异：首尾余量改 0 / 量法改回 scrollWidth → 必红 |
| check-scenario-slice-reads（2026-11-28，I50） | **读路径 × 场景谓词**（数据闭包）：assignments_view 是"全部 active 场景切片 ∪ 旧表行"的并集视图，不按请求场景过滤就会把分支叠加进基线；person_utilization_view 是基线快照，只许原语读。此前只有写入与派生日期刷新有门禁，读取侧零防线。规则：除 effectiveAssignments.ts 外，每处视图字符串所在方法必须有 scenario_id 字面量；原始读取按 文件×方法 计数冻结只降不升；person_utilization_view 只许 calc/personUtilization.ts。注释不计（AST 字符串扫描） | 提交时刻（pre-commit 后端门禁聚合 G-S）+ 服务端任意改动（verify-affected `scenario-slice`）；自测 11 例；变异：去掉 activeAssignments 的场景谓词 → 必红；行为面由 scenario-sliced-reads 集成测试 12 例兜底（守卫证明"方法里有谓词"，不证明作用在同一查询） |
| 交付声明闸 check-delivery-claims（2026-11-29，I56 里程碑文字标签事故的元根因处置；2026-12-01 按三方评审加固） | **声明 × 证据绑定**（此前零防线）：台账行标"完成待验收"可以不带任何会失败的证据——"探针通过"只量了几何，汇报里成了"已验证"；同页同族隔天再犯；修正版三项检查全绿而文字全是灰的。共同点不是哪条规矩没执行，是结论不需要证据就能写下，写下的地方没有闸门。规则：①状态提到"验收"（或"完成"带待/等）就是一条待验收声明，必须带 `源{路径}`，首次另带 `红证{名称: 怎么红的}`；源里有 client/src 下任一文件（UI 行，翻译文件也算）另带 `实物{图 @戳}`、`评审{报告 @戳}`——两者必须入库，闸门按暂存区内容核对，实物须是能解码、非空白的 PNG；戳 = 源文件暂存内容的指纹，待验收期间源一改实物即过期（评审只管首次）；②没有 `源{}` 的声明行一律拦，唯一例外是基线名单里的存量（只减不增，当前为空）；③待验收的行不能整行删除、不能改成不含"通过/打回/取消/撤回"的状态。它防的是遗忘，不是蓄意——把"忘了看"从默认变成必须绕过去的动作，并让每条声明可倒查到那份代码 | 三站：提交钩子、推送前钩子（拦）、批次档与里程碑档（`npm run verify:claims` 手跑）；自测 22 例（临时仓库：事故回放、状态词变体、--no-verify 塞入、删行与换词、凭证不在暂存区、纯色图、截断图、只有翻译文件的界面行）；变异：去掉实物戳比对 / 去掉评审新鲜要求 / 无标记行一律放行 / 不查撤回 / 界面行判定退回只认 ts·tsx·css / 不查空白图 / 入库核对跳过 → 自测各必红；真实回放 bf346c0c → 拦；独立核验（另一模型）：落地与生效属实，六种绕法中三类已做成规则，其余如实列为拦不住（拍错页面的图、窄源、状态词认不全、跳过入口） |
| 实物取证 capture-ui-evidence（2026-12-01） | **证据产出 × 使用者条件**：交付声明闸要的实物图此前靠 tmp/ 下现写的脚本出，取法各异。工具按视口 × 根字号 × 主题 × 语言在真实开发栈上执行命名场景（`scripts/evidence-scenarios/`），出整页 1× 与裁切 2× 并打印量到的数；只读（非 GET 一律 503）；默认条件 = 使用者（2549×1300、20px、浅色、中文） | 交付前（人跑）：`npm run verify:evidence -- --route /iterations --scenario scripts/evidence-scenarios/iterations.mjs --out docs/evidence/<日期>-<编号> --tag <前缀>`；自测不依赖开发栈（本地静态页：字号确实改了、截图尺寸、写请求被拦、场景导出 run），登记 TOOLING_SELFTESTS |
| 钩子依赖基线 check-hook-deps（2026-12-01，三方评审 Codex 抓到的漏项） | **钩子回调引用 × 依赖数组**（闭包陈旧）：IterationTimeline 的 placements 读了 openIterationId 却没列进依赖，eslint 的 exhaustive-deps 当时即报 missing——但只是警告；警告不拦提交，键盘打开历史迭代时节点名沿用旧避让，一直带到评审。存量 22 条 missing 冻结在 `scripts/lib/hook-deps-baseline.json`（只降不升），暂存的 client ts/tsx 里出现基线之外的 missing → 拦 | 提交时刻（pre-commit，只查暂存文件）；`--all` 全库、`--write-baseline` 刷新；自测 7 例：解析三例 + 真实文件变异（去掉 openIterationId 必红、还原后绿）+ 全库无基线外漏依赖 |
| check-dialog-footers D7（2026-12-01，同上） | **弹窗自身滚动 × 内层滚动区**：迭代编辑弹窗让内层区域滚动，弹窗自己不滚，贴底操作区的渐隐与焦点避让（挂在 scroll-state 容器查询上）永远不触发——操作区直接盖住内容，而检查器 48 组照样全过（D2/D5/D6 都因"弹窗不滚动"空转）。新断言 D7：弹窗不滚、里面却有占大半高度的滚动区即红；家族表补"迭代-编辑（带自定义节点）"（入口在抽屉里，先点开迭代），16 个弹窗 × 3 种条件 = 48 组 | 批末 T1（弹窗变更时）与里程碑 T2；自测 10 例（D1–D7、C0 各一种注入必红）；变异：弹窗改回内层滚动 → 迭代新建与编辑 6 组必红 |
| pre-commit | 类型/迁移不可变/CSS 语法 | 提交时刻 |

**准入规则**:新增防线须声明自己新增的"机制切片"或"触发时机";同切片同时机不得计入纵深(common-mode 教训:四层静态防线冗余度为 1)。检查器自身健康=verify:states:selftest 注入坏规则必红,定期跑。

## 验证分级与会话效率纪律(2026-11-11,I01i→I01s 十四批耗时审计沉淀)

耗时审计结论:系列 11.9h 中**验证运行占 60-67%,编辑仅 ~15%**;~20-26%(145-185 min)属可回收浪费。以下纪律按此立规。

### 验证分级(2026-11-21 重分层:按频率封顶,states/U4 归批末,配额闸治验证垄断)
- **迭代 ≤60s**:`node scripts/verify-affected.mjs --changed`——lint:ui + **增量 typecheck**(tsconfig.client `incremental`,热跑 ~3s)+ 定向 jest + U1/U3 quick(1366/en-US)。**states/U4 是批末档**,迭代期 `--with-states`/`--with-u4` 显式开启。**批中触发任何全量矩阵前,先写下它服务的故障假设——写不出=不跑**(2026-11-20 实录:批中 4 轮全量普查,2 轮本可省)。
- **批末 T1 ≤3min**:states/U4/U2-strict 受影响档 + 一次评审 + `verify:colors`(碰过 index.css/App.css 才刷:`node scripts/verify-palette-colors.mjs --refresh-evidence && node scripts/verify-timeline-colors.mjs --refresh-evidence`,必须带 `--refresh-evidence`；`retained-unused` 文件被编辑后走 `node scripts/audit-color-debt.mjs --refresh-unused --reason …`,身份一致且仍不可达才准入)。**使用者字号档(I30,2026-11-24)**:使用者浏览器默认字号是 20px(标准 16px 的 125%),全站检查都在 16px 下做;涉及控件盒(高度/内边距/字号/行高)的改动,交付前把根字号设成 20px 再量一次"文字装得下、同排等高"——已接线:`node scripts/check-control-box.mjs`(31 组约 34 秒)在批次档改到样式或共用控件时自动跑、里程碑档无条件跑;迭代期手跑用 `ONLY=reports,/people` 按路径过滤。
- **推送 ≤2min**:smoke E2E 档 `npx playwright test --grep "@smoke|@critical" --config playwright.config.ts`(~33 条,1.6 min)。
- **合并前 / E2E 复测档 ~16min（2026-12-02，长任务复盘落地）**:`npm run verify:lanes`（只跑 doctor + collection + 条件断言基线 + 两条 E2E 线，不重跑 17 分钟的页面矩阵；可用 `-- --lane main` 或 `-- --lane scenarios` 单跑一条）。功能分支合入 `main` 之前（未跨里程碑阈值时）必跑 `npm run verify:lanes`——定向选择按 import 图映射，看不见只通过界面交互受影响的用例，靠合入前两条完整 E2E 线把漂移拦在分支内、不带进下一次里程碑集中爆雷。清零不稳定用例或复现低概率竞态用 `npm run verify:flake-hunt -- --lane <main|scenarios> --runs 3`（顺序连跑 N 次、不带重试，单次独立日志，避免 `--repeat-each` 同库并发假冲突）。
- **里程碑 T2 ≤90min（实测并行 19.2 min，原串行 34.9 min）**:`npm run verify:t2 -- --reason "<一句话说明本轮验证目的>"`（非 `--dry-run` 强制要求 `--reason`，每次运行追加记入 `.e2e-data/verify-t2-runs.log`；如果只是修完 E2E 想复测，改用 `verify:lanes`）= 静态与单测前置（doctor/lint/typecheck×4/jest/collection/claims/redline/verify:colors，约 1.8 min）→ **双轨并行（2026-12-02 实测 19.2 min、0 重试全绿后切为默认；加 `--serial` 可退回串行，串行时 E2E 仍排在矩阵前）**：轨道 A 为条件断言基线 + E2E 全量(main+scenarios，用 3111/3122，约 16.8 min)，轨道 B 为 states/visual/U2/U4/控件盒/弹窗底部（用开发栈 3110/3120，约 17.4 min）。**不依赖工作区是否有改动**——干净检出同样全量执行；清单与规则由 `verify-tier --self-test` 对账。`--from <family>` 仅作故障后分段续跑（自动串行，输出明确标 `partial`，不算一次完整里程碑运行）。
- **里程碑触发(2026-11-21,判断触发→规则触发;上次 T2 以 git tag 锚定)**:任一满足即跑 T2——①自上次 `t2-*` tag 起 ≥12 提交或 ≥40 文件/1500 行(`git diff --shortstat $(git describe --tags --match='t2-*' --abbrev=0)..HEAD` 机械可测);②主题系列第 3+ 批收口;③风险事件(数据库迁移/依赖升级/dist 构建/共享面大重构);④距上次 tag ≥14 天(防隐形腐烂,E2E 债 19 例即藏于此空档)。推送衔接:≤3 提交+smoke 绿直接推,跨阈值必须先 T2。T2 全绿后 `git tag t2-<日期>`,阈值全部对 tag 计算——"距上次全量多久/改了多少"从感觉变一条命令。
- **配额闸(治 16:1 重演)**:连续验证型批(提交前缀全为 test/verify/chore/docs)≤2,**第 3 批必须是产品批(feat/fix)**——开批定范围时先 `git log --oneline -8` 核前缀;验证债像产品债一样排期,不得垄断会话。守卫季度救场 >1 次即自动化或拆除。
- **visual 迭代期一律页级过滤**(`--page`/`--profile`);**任何全量 visual 之前必须先跑冒烟**:`node scripts/verify-visual-smoke.mjs`(3 组合 ~5 min,一次性暴露死档/状态机/信封三类陈旧假设——批 C 实录:四个陈旧假设串行暴露耗了 4 次全量 ≈ 90 min)。
- **全量 visual 用分片**:`npm run verify:visual:shards -- --shards 4`(4 进程,单组合实测 ~6s,全量预计 5-7 min;单进程 18-25 min)。分片报告带 `-shard-i-of-n` 后缀;`--record-existing-axe`/`--capture-fixtures` 会写共享文件,已禁止与 `--shard` 同用。分片只并行化独立页面组合,不减少 axe/碰撞/像素检查。

### Test Selection Card(2026-11-18,写码前的测试选择函数)
T0/T1/T2 只定时机与成本档,不定"该跑什么"。任何改动开工前先填 [`docs/quality/test-selection.md`](docs/quality/test-selection.md) 的卡片:**Changed → Fault hypotheses(H1..Hn) → 每个 H 的最低成本会红 oracle → Not run(写明观察不到哪个 H/被谁覆盖) → Stop condition(每个 H 有专属会红 oracle)**。硬规则:测试必须绑定故障假设,说不出会红原因就不跑;高层测试必须证明低层无法复现的故障(SQLite 语义→真实集成,浮层几何→浏览器,输入归一化→纯函数/组件);`verify:pr` 是批末/提交点动作,不是每个小修后的默认动作;共享面(CSS 全局规则/共享组件/API 契约/缓存键/审计与 verify 工具)单独成批。Explore/评审子代理派发必须带预算与问题清单(Explore 默认 ≤20 tools/5min;focused review ≤20 tools/6min,full review 仅新页面/共享原语/跨页行为或 P1 升级)——无预算的"全面查一遍"会自然扩展成审计。

### 探针纪律
- 带身份取值一律用 `scripts/lib/probe.mjs`(probe/probeSession,自证 `--selftest`):手写登录样板曾致身份缺失误开 Login 对话框、误诊一个来回。
- **探针函数体禁内联 `-e` 传参**(双引号 bash 吞反引号,批 C/D 实录 6-8 次失败):写 /tmp/*.mjs 文件后运行。
- 后台任务**等完成通知,禁 sleep 轮询**(审计实录累计 sleep 30-40 min 纯浪费)。

### git 与提交纪律
- **禁对含未提交改动的文件用 `git checkout --`**(审计实录两次自毁 harness 修复,重贴 20 min);诊断前先 `git diff > /tmp/backup.patch`。
- **提交前本地 dry-run**(targeted jest + typecheck):pre-commit 拦截后再返工一轮 ≈ 10 min,本地先跑 <1 min。
- **共享计数在并行会话改写期间不更新**:`tests/e2e/.collection-floor.json`、视觉基线、颜色证据这类由多个提交共同维护的计数器,若另一个会话正在改同一批文件,等它落库或改用暂存树/隔离配置验证,并在提交说明留痕。提交前门禁按**暂存树**判(`check-collection.mjs --staged`),不读工作区——别人的在途改动既不能替本次提交背锅,也不能替它放行。
- **处理跳过用例先证明入口还在**:搜产品源码里的按钮文案/选择器/路由;入口已不存在就直接删除并登记替代,不要修一个不存在的流程(2026-11-22 实录:旧"减少工作负载"入口已迁走,多跑了三轮浏览器才发现)。
- **结论要绑会失败的证据**(2026-11-29,元根因处置；2026-12-01 三方评审后加固):一条结论能在没有任何"会失败"的证据的情况下被写下,写下结论的地方就没有闸门——"探针通过"顶了"已验证"的名字,规矩写下来就成了"已反思"。汇报里不写"已验证",写三类并各带凭证:**已测**带红证(同一检查在坏版本上报过红、怎么红的)、**已看**带实物图、**已评**带独立评审报告;绑不上凭证的只写"做了什么"。过程结论同理:"流程已修好"必须指到一个在违规场景下报过红的机制。台账行标"完成待验收"由交付声明闸 `scripts/check-delivery-claims.mjs` 按暂存树核对(行内写 `源{}`、`红证{}`,UI 行另写 `实物{@戳}`、`评审{@戳}`;实物与评审都必须入库——实物放 `docs/evidence/<日期>-<编号>/`,用 `npm run verify:evidence` 出图;戳 = 源文件暂存内容的指纹,`--stamp <路径,路径>` 取;待验收期间源一改实物即过期)。状态只要提到"验收"(或"完成"带待/等)就算声明;没有 `源{}` 的声明行一律拦(仅基线名单里的存量除外);待验收的行不能删、不能换词,收尾写明通过/打回/取消/撤回。**会报但不拦的信号等于没报**:钩子回调漏依赖 eslint 一直能报但只是警告,现由 `scripts/check-hook-deps.mjs` 以基线方式拦新增。

### 普查与方案纪律
- **计数/扫描结论必须出自 checked-in 工具**(带 selftest):临时 node -e 计数脚本在系列里出过 6 次口径错误(break 漏记、shell 吞反引号 343 假死键等),每次引发一轮评审往返。
- **迁移/删除类方案先做导入级普查**(`grep "from.*X"` 全库):PhaseTimeline 全家族死代码在方案期被当作迁移对象,写了两个 modal 迁移后才由探针失败发现,整族改删(≈15 min 返工)。

### 评审纪律(数据辩护,勿削)
续会话评审 agent 的单位发现成本**递减**(B1:53 工具/33min/4 GUARD → 批A:7 工具/6.4min/2 GUARD),12 个 GUARD 每个的返工成本都 ≥ 对应评审时长。问题从不在评审,在执行侧验证冗余。

## 结构性 Bug 三步法(2026-09-29 待排序漂移事故沉淀)

修复任何"某类元素缺 X"的结构性 bug 时,强制三步,缺一即返工:
1. **归因到类**:按结构特征(如 `position:fixed` 于 transform 祖先)全库枚举成员清单,**清单即修复范围**——禁止用"修复时看到的 API"当问题边界(fe58b0b 只扫 useCellPopover 漏掉 lc-popover 的教训);
2. **共享原语**:修复必须收敛到一处原语(如 PopoverPortal),N 处消费——禁止逐例散修;
3. **结构不变量守卫**:覆盖证明只认全量扫描断言(如 DOM 遍历所有 fixed 元素断言无 transform 祖先),**单点行为断言不得充当覆盖证明**;守卫上线须过变异自证(故意还原一个 bug 必须红)。

## 缺陷分析分级(2026-11-13,Codex/Claude 双评审收敛)

**第 0 步(不分层,所有缺陷都做)**:查 `docs/backend-review/experiences.md` + `docs/ui-review/experiences.md` + 台账反例表,按 `mechanism_slice` 判同族。同族命中→先复审上次守卫链(写了?接线?该场景红过?红了处置?),再决定是否专项;不是先写一份新分析。

| 级 | 触发 | 必答 |
|---|---|---|
| A0 | P3 外观/无计算影响 | 事实、直接原因、修复+定向验证 |
| A1 | P2 功能受损但计算正确 | + 机制级同类扫描(≥2 轴)+ 一行守卫裁决(默认不加) |
| A2 | P0/P1、同族复发、触及共享契约、数据修复、难回退 | 八问全量 + 数据影响/回填 + 止血/回滚 + 可证伪根因 |

- 定级沿用 reviewer 证据门槛(P0 无反例数字/红证→P1;P1 无 file:line→P2);**升级免费,降级需证伪理由**。
- 同族=同一 `mechanism_slice` 或同一守卫可覆盖,"症状像"不算;复发=上次已修复且宣称防线后再次出现;触及契约=信封/状态码/日期边界/单位/scenario 隔离/缓存键/事务原子性/持久化兼容性变化。
- A2 顺序:**事实/影响→直接原因→同类清单(即修复范围)→根因→修复/止血→验证(T0/T1/T2)→守卫→收尾**;根因止于可干预系统条件("人忘了"不算),同类搜索用机制谓词,grep 只找线索。
- 守卫默认不加;加则五验:原缺陷归因红证、合法邻近绿、接线声明、SELF_TEST/豁免理由、owner/到期日。
- 输出复用:A0/A1 问题卡进 commit body;A2 完整分析进 PR/台账;经验只走 EXP-NEW。不新建模板/skill/PR 模板。
