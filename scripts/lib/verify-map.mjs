/**
 * Change-to-check map for `scripts/verify-tier.mjs` (I19c).
 *
 * Every page under client/src/pages must have an entry here (the map guard
 * `scripts/check-verify-map.mjs` enforces it). Entries may explicitly say
 * `no-profile` / `no-e2e` with a reason; silence is not allowed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');
const E2E = 'tests/e2e/suites';

export const pageEntries = {
  Dashboard: { profiles: ['dashboard', 'dashboard-1366'], e2e: [`${E2E}/features/dashboard/dashboard-charts.spec.ts`] },
  Projects: { profiles: ['projects'], e2e: [`${E2E}/core/navigation.spec.ts`] },
  ProjectsUnified: { profiles: ['projects'], e2e: [`${E2E}/core/navigation.spec.ts`] },
  ProjectDetail: { profiles: ['project-detail', 'project-detail-phases', 'project-detail-tagged'], e2e: [], reason: 'no dedicated project-detail spec' },
  ProjectNew: { profiles: [], e2e: [], reason: 'form covered by component tests; no dedicated e2e' },
  ProjectRoadmap: { profiles: ['roadmap'], e2e: [] },
  ProjectTypes: { profiles: ['project-types', 'project-types-1366', 'project-types-hierarchy'], e2e: [] },
  ProjectTypeDetails: { profiles: ['project-type-detail', 'phase-template'], e2e: [] },
  Iterations: { profiles: ['iterations', 'iterations-1366'], e2e: [`${E2E}/features/iterations/iterations-timeline.spec.ts`, `${E2E}/features/iterations/iterations-splitters.spec.ts`] },
  People: { profiles: ['people', 'people-1366'], e2e: [`${E2E}/crud/people.spec.ts`] },
  PeopleUnified: { profiles: ['people', 'people-1366'], e2e: [`${E2E}/crud/people.spec.ts`] },
  PersonDetails: { profiles: ['person-detail'], e2e: [`${E2E}/integration/person-details-theme.spec.ts`, `${E2E}/crud/people.spec.ts`] },
  PersonNew: { profiles: [], e2e: [`${E2E}/crud/people.spec.ts`], reason: 'create flow covered by CRUD people spec' },
  PersonWorkload: { profiles: ['person-workload'], e2e: [`${E2E}/integration/person-workload.spec.ts`] },
  Availability: { profiles: ['people-availability'], e2e: [`${E2E}/tables/people-availability.spec.ts`] },
  Assignments: { profiles: ['assignments', 'assignments-1366'], e2e: [`${E2E}/crud/assignments.spec.ts`, `${E2E}/tables/assignment-inline-editing.spec.ts`, `${E2E}/integration/assignment-workflows.spec.ts`] },
  Scenarios: { profiles: ['scenarios', 'scenarios-1366', 'scenarios-rich'], e2e: [`${E2E}/scenarios/basic-operations.spec.ts`, `${E2E}/scenarios/scenario-comparison.spec.ts`, `${E2E}/scenarios/data-integrity.spec.ts`] },
  ReportsUnified: { profiles: ['reports', 'reports-1366', 'reports-capacity', 'reports-gaps', 'reports-utilization', 'reports-demand-trend', 'reports-capacity-trend', 'reports-gaps-trend'], e2e: [`${E2E}/reports/capacity-report-accuracy.spec.ts`, `${E2E}/reports/demand-report-accuracy.spec.ts`, `${E2E}/reports/gaps-analysis-accuracy.spec.ts`, `${E2E}/reports/utilization-report-accuracy.spec.ts`] },
  ReportsTabContent: { profiles: ['reports', 'reports-1366', 'reports-capacity', 'reports-gaps', 'reports-utilization', 'reports-demand-trend', 'reports-capacity-trend', 'reports-gaps-trend'], e2e: [`${E2E}/reports/capacity-report-accuracy.spec.ts`, `${E2E}/reports/demand-report-accuracy.spec.ts`, `${E2E}/reports/gaps-analysis-accuracy.spec.ts`, `${E2E}/reports/utilization-report-accuracy.spec.ts`] },
  Settings: { profiles: ['settings', 'settings-1366', 'settings-appearance'], e2e: [`${E2E}/tables/settings-permissions.spec.ts`] },
  Components: { profiles: ['components'], e2e: [] },
  ImportUnified: { profiles: ['import', 'import-export'], e2e: [`${E2E}/features/import-export/complex-import-scenarios.spec.ts`, `${E2E}/features/import-export/export-scenario.spec.ts`] },
  Locations: { profiles: ['locations'], e2e: [] },
  AuditLog: { profiles: ['audit-log'], e2e: [] },
  Roles: { profiles: [], e2e: [`${E2E}/crud/roles.spec.ts`], reason: 'list page; detail is RoleDetails' },
  RoleDetails: { profiles: ['role-detail'], e2e: [`${E2E}/crud/role-details.spec.ts`] },
  IntakeInbox: { profiles: ['intake', 'intake-1366'], e2e: [], reason: 'component/API coverage; no active e2e spec' },
  AffairsBoard: { profiles: [], e2e: [], reason: 'component-only board rendered by Projects' },
  TicketsBoard: { profiles: [], e2e: [], reason: 'component-only board rendered by Projects' },
};

/** Every profile in scripts/lib/ui-profiles.mjs must have a page owner. */
export const profileOwners = {
  assignments: 'Assignments',
  'assignments-1366': 'Assignments',
  'audit-log': 'AuditLog',
  components: 'Components',
  dashboard: 'Dashboard',
  'dashboard-1366': 'Dashboard',
  import: 'ImportUnified',
  'import-export': 'ImportUnified',
  intake: 'IntakeInbox',
  'intake-1366': 'IntakeInbox',
  iterations: 'Iterations',
  'iterations-1366': 'Iterations',
  locations: 'Locations',
  people: 'PeopleUnified',
  'people-1366': 'PeopleUnified',
  'people-availability': 'Availability',
  'person-detail': 'PersonDetails',
  'person-workload': 'PersonWorkload',
  'phase-template': 'ProjectTypeDetails',
  'project-detail': 'ProjectDetail',
  'project-detail-phases': 'ProjectDetail',
  'project-detail-tagged': 'ProjectDetail',
  'project-type-detail': 'ProjectTypeDetails',
  'project-types': 'ProjectTypes',
  'project-types-1366': 'ProjectTypes',
  'project-types-hierarchy': 'ProjectTypes',
  projects: 'ProjectsUnified',
  reports: 'ReportsUnified',
  'reports-1366': 'ReportsUnified',
  'reports-capacity': 'ReportsUnified',
  'reports-gaps': 'ReportsUnified',
  'reports-utilization': 'ReportsUnified',
  'reports-demand-trend': 'ReportsUnified',
  'reports-capacity-trend': 'ReportsUnified',
  'reports-gaps-trend': 'ReportsUnified',
  roadmap: 'ProjectRoadmap',
  'role-detail': 'RoleDetails',
  scenarios: 'Scenarios',
  'scenarios-1366': 'Scenarios',
  'scenarios-rich': 'Scenarios',
  settings: 'Settings',
  'settings-1366': 'Settings',
  'settings-appearance': 'Settings',
};

const WORKLOAD_PROFILES = ['person-workload'];
// The workbench spec is the only browser coverage of lane drag/resize; states
// samples hover/focus/opened and cannot see a gesture regression.
const WORKLOAD_E2E = [`${E2E}/integration/person-workload.spec.ts`];
const INTAKE_PROFILES = ['intake', 'intake-1366'];

// Stylesheets under client/src/pages classify through the page they style.
// Import.css styles ImportUnified.tsx — the route was unified and the file kept
// its name — so the link is an explicit alias, not a prefix guess.
const PAGE_CSS_ALIASES = { Import: 'ImportUnified' };

// E2E lane ownership. Mirrors the runner configs' own predicates: the main
// config ignores any spec whose name contains "scenario" (testIgnore
// /.*scenario.*\.spec\.ts$/), and the scenario config is their sole runner
// (testMatch /.*scenario.*\.spec\.ts$/). Dispatch must group mapped specs by
// lane: a single-config call answers "No tests found" and turns a mapped-page
// change into a hard red at T1.
export const E2E_LANES = [
  { config: 'playwright.scenario.config.ts', match: (spec) => /scenario.*\.spec\.ts$/.test(spec) },
  { config: 'playwright.config.ts', match: () => true },
];

// E2E helper → consumer registry (2026-11-22 review #2): a fixed
// representative set cannot cover every helper — scenario-test-utils' real
// consumers were all missed while unrelated specs ran. Entries pin the ACTUAL
// consumers per helper (direct-import census, 2026-11-22). A helper path
// itself must never reach Playwright: it answers "No tests found" after
// booting the whole E2E world (~40s wasted, then exit 1).
const SCENARIO_UTILS_CONSUMERS = [
  `${E2E}/scenarios/basic-operations.spec.ts`,
  `${E2E}/scenarios/api-scenario-filtering.spec.ts`,
  `${E2E}/scenarios/scenario-data-refresh.spec.ts`,
  `${E2E}/scenarios/scenario-refresh-comprehensive.spec.ts`,
  `${E2E}/scenarios/data-integrity.spec.ts`,
  `${E2E}/scenarios/edge-cases.spec.ts`,
  `${E2E}/scenarios/scenario-edge-cases.spec.ts`,
  `${E2E}/scenarios/scenario-comparison-modal.spec.ts`,
  // 2026-12-01: seedBaselineRow moved the "find the seed Baseline row" locator into
  // the helper (the tree caps at displayLimit(10), so parallel tests push it out)
  `${E2E}/scenarios/scenario-comparison.spec.ts`,
  `${E2E}/scenarios/scenario-ui-comprehensive.spec.ts`,
  `${E2E}/redline/journeys.spec.ts`,
];
const BULK_FIXTURE_CONSUMERS = [
  `${E2E}/api/assignment-contracts.spec.ts`,
  `${E2E}/api/estimation-backfill.spec.ts`,
  `${E2E}/crud/assignments.spec.ts`,
  // Fixture-injected consumer (2026-11-22 review #3): this spec destructures
  // testDataHelpers from the fixtures without importing the module directly,
  // so a direct-import census missed it. The live census below now pins the
  // union (direct imports ∪ testDataHelpers name usage).
  `${E2E}/crud/people.spec.ts`,
  `${E2E}/features/dashboard/dashboard-charts.spec.ts`,
  `${E2E}/features/import-export/complex-import-scenarios.spec.ts`,
  `${E2E}/features/import-export/export-scenario.spec.ts`,
  `${E2E}/integration/person-workload.spec.ts`,
  `${E2E}/integration/transaction-safety.spec.ts`,
  `${E2E}/performance/load-tests.spec.ts`,
  `${E2E}/reports/capacity-report-accuracy.spec.ts`,
  `${E2E}/reports/capacity-report-data-structure.spec.ts`,
  `${E2E}/reports/demand-report-accuracy.spec.ts`,
  `${E2E}/reports/gaps-analysis-accuracy.spec.ts`,
  `${E2E}/reports/utilization-assignment-workflow.spec.ts`,
  `${E2E}/reports/utilization-report-accuracy.spec.ts`,
  `${E2E}/scenarios/api-scenario-filtering.spec.ts`,
  `${E2E}/scenarios/basic-operations.spec.ts`,
  `${E2E}/scenarios/data-integrity.spec.ts`,
  `${E2E}/scenarios/edge-cases.spec.ts`,
  `${E2E}/security/api-validation.spec.ts`,
  `${E2E}/security/authentication.spec.ts`,
  `${E2E}/security/vulnerability-tests.spec.ts`,
  `${E2E}/tables/assignment-inline-editing.spec.ts`,
];
// Composition-root deps are reached through tests/e2e/fixtures — every spec
// imports them transitively, so "all consumers" is the whole suite. Run a
// cross-family smoke set and say so loudly; the touched suites still need
// manual selection.
const COMPOSITION_ROOT_SMOKE = [
  `${E2E}/scenarios/basic-operations.spec.ts`,
  `${E2E}/crud/people.spec.ts`,
  `${E2E}/crud/assignments.spec.ts`,
  `${E2E}/tables/assignment-inline-editing.spec.ts`,
  `${E2E}/reports/utilization-report-accuracy.spec.ts`,
  `${E2E}/features/dashboard/dashboard-charts.spec.ts`,
  `${E2E}/integration/person-workload.spec.ts`,
  `${E2E}/redline/core.spec.ts`,
];
const COMPOSITION_ROOT_NOTE =
  '⚠ composition-root e2e dependency (imported by EVERY spec via fixtures) — smoke set only; run the touched suites manually';

export const E2E_HELPER_REGISTRY = {
  'tests/e2e/utils/test-data-helpers.ts': { specs: BULK_FIXTURE_CONSUMERS },
  'tests/e2e/helpers/scenario-test-utils.ts': { specs: SCENARIO_UTILS_CONSUMERS },
  'tests/e2e/fixtures/index.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
  'tests/e2e/utils/test-helpers.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
  'tests/e2e/helpers/test-data-generator.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
  'tests/e2e/helpers/e2e-test-data-builder.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
  'tests/e2e/helpers/unified-test-data-factory.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
  'tests/e2e/helpers/test-context-manager.ts': { specs: COMPOSITION_ROOT_SMOKE, note: COMPOSITION_ROOT_NOTE },
};

// Verification tooling → selftest registry (2026-11-22 review #2): ONE map
// shared by verify-affected and verify-tier. The guard treats every scripts
// code file as verification tooling: registered → run its selftest(s);
// frozen stock (scripts/lib/tooling-frozen.json) → parse check only; anything
// else → fail, even when other checks were selected. ESLint is NOT evidence
// here — eslint.config.mjs ignores **/*.mjs globally, and no tsconfig includes
// scripts/ (root covers src + shared only), so a broken script used to pass
// with zero real checks.
const CODE_FILE = /\.(ts|tsx|js|mjs|cjs)$/;
export function isVerificationTooling(file) {
  const p = file.replace(/\\/g, '/');
  if (p.startsWith('scripts/')) return CODE_FILE.test(p);
  if (p === 'lib/board-probes.mjs') return true;
  // Root-level code without an explicit ROOT_FILE_RULES entry.
  return !p.includes('/') && CODE_FILE.test(p) && !ROOT_FILE_RULES[p];
}
let frozenTooling = null;
function loadFrozenTooling() {
  if (frozenTooling) return frozenTooling;
  const file = path.join(ROOT, 'scripts/lib/tooling-frozen.json');
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    if (parsed && typeof parsed.expires === 'string' && parsed.files && typeof parsed.files === 'object') {
      frozenTooling = parsed;
      return frozenTooling;
    }
  } catch {
    // fall through: a missing or corrupt list must not become "nothing is frozen"
  }
  throw new Error(`cannot read ${file} — the frozen-tooling list is part of the guard`);
}
/** Reason string when `file` is frozen stock (no selftest), else null. */
export function toolingFrozenReason(file) {
  return loadFrozenTooling().files[file.replace(/\\/g, '/')] ?? null;
}
export function toolingFrozenExpires() {
  return loadFrozenTooling().expires;
}
const selftest = (script, args = ['--selftest']) => ({ script, args });
export const TOOLING_SELFTESTS = {
  'scripts/verify-affected.mjs': [selftest('scripts/verify-affected.mjs')],
  'scripts/verify-states.mjs': [selftest('scripts/verify-states.mjs')],
  'scripts/verify-states-many.mjs': [selftest('scripts/verify-states-many.mjs')],
  'scripts/verify-invariants.mjs': [selftest('scripts/verify-invariants.mjs')],
  'scripts/verify-css-isolation.mjs': [selftest('scripts/verify-css-isolation.mjs')],
  'scripts/verify-cache-keys.mjs': [selftest('scripts/verify-cache-keys.mjs')],
  'scripts/check-response-envelope.mjs': [selftest('scripts/check-response-envelope.mjs')],
  'scripts/check-scenario-slice-reads.mjs': [selftest('scripts/check-scenario-slice-reads.mjs')],
  'scripts/check-any-baseline.mjs': [selftest('scripts/check-any-baseline.mjs')],
  'scripts/check-css-vars.mjs': [selftest('scripts/check-css-vars.mjs')],
  // 2026-11-24：两个经验库检查器补了自测（规则 7：未闭合的代码围栏），从冻结清单转正
  'scripts/check-ui-review-experiences.mjs': [selftest('scripts/check-ui-review-experiences.mjs')],
  'scripts/check-backend-review-experiences.mjs': [selftest('scripts/check-backend-review-experiences.mjs')],
  'scripts/verify-state-completeness.mjs': [selftest('scripts/verify-state-completeness.mjs')],
  'scripts/verify-visual.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-visual-shards.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-visual-smoke.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-metric-consistency.mjs': [selftest('scripts/verify-metric-consistency.mjs')],
  'scripts/check-conditional-assert.mjs': [selftest('scripts/check-conditional-assert.mjs')],
  'scripts/check-collection.mjs': [selftest('scripts/check-collection.mjs')],
  // 2026-11-29（I56 里程碑标签事故的元根因处置）：交付声明闸——台账行标"完成待验收"必须绑
  // 会失败的证据（源/红证/实物/评审 × 源内容戳）。自测 19 例（临时仓库：事故回放、状态词变体、--no-verify 塞入、删行与换词）。
  'scripts/check-delivery-claims.mjs': [selftest('scripts/check-delivery-claims.mjs')],
  // 2026-12-01：实物取证工具（交付声明闸要的“实物”凭证由它出图）与其场景模块。自测不依赖开发栈：
  // 本地静态页量截图尺寸与 2× 裁切、写请求确实被拦、场景模块都导出 run。
  'scripts/capture-ui-evidence.mjs': [selftest('scripts/capture-ui-evidence.mjs')],
  'scripts/evidence-scenarios/iterations.mjs': [selftest('scripts/capture-ui-evidence.mjs')],
  'scripts/evidence-scenarios/utilization-modals.mjs': [selftest('scripts/capture-ui-evidence.mjs')],
  // 2026-12-01：钩子依赖基线——exhaustive-deps 的 missing dependency 存量冻结、只降不升；真实文件变异必红。
  'scripts/check-hook-deps.mjs': [selftest('scripts/check-hook-deps.mjs')],
  'scripts/check-skip-budget.mjs': [selftest('scripts/check-skip-budget.mjs')],
  // 2026-11-24（I30）：浏览器字号 16px / 20px 两档的控件盒实测（需要开发栈）。自证 = 干净 0 条 +
  // C1–C6 各自注入必红；接线在 verify-tier（T1 改到样式时、T2 无条件）
  'scripts/check-control-box.mjs': [selftest('scripts/check-control-box.mjs')],
  // 2026-11-24（I33）：弹窗底部按钮在三种视口 × 字号条件下不滚动即可见、滚到底不跳（需要开发栈）。
  // 接线在 verify-tier（T1 改到弹窗原语或弹窗组件时、T2 无条件）
  'scripts/check-dialog-footers.mjs': [selftest('scripts/check-dialog-footers.mjs')],
  'scripts/verify-tier.mjs': [selftest('scripts/verify-tier.mjs', ['--self-test'])],
  // 2026-12-02：连跑 N 次不带重试的排障入口（替代易冲突的 --repeat-each），自测参数解析/止损/统计。
  'scripts/verify-flake-hunt.mjs': [selftest('scripts/verify-flake-hunt.mjs')],
  'scripts/lib/verify-map.mjs': [selftest('scripts/verify-tier.mjs', ['--self-test'])],
  'scripts/lib/ui-state-audit.mjs': [
    selftest('scripts/verify-states.mjs'),
    selftest('scripts/verify-states-many.mjs'),
    // The two above only exercise the projects pipeline (verify-states.mjs's
    // own). runProfileStates — the other 39 profiles — has its own mutation
    // selftest, reachable only with an explicit non-projects profile.
    selftest('scripts/verify-states.mjs', ['--profile', 'person-workload', '--selftest']),
  ],
  'scripts/lib/visual-budget.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/lib/color-debt.mjs': [selftest('scripts/audit-color-debt.mjs')],
  'scripts/audit-color-debt.mjs': [selftest('scripts/audit-color-debt.mjs')],
  'scripts/tests/color-debt.test.mjs': [selftest('scripts/audit-color-debt.mjs')],
  'scripts/tests/visual-budget.test.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/tests/svg-chart-guard.integration.mjs': [
    selftest('scripts/tests/svg-chart-guard.integration.mjs', []),
  ],
  'scripts/lib/probe.mjs': [selftest('scripts/lib/probe.mjs')],
  'scripts/check-script-syntax.mjs': [selftest('scripts/check-script-syntax.mjs')],
};
/**
 * Named checks → commands (blind review 2026-11-22, C). classifyChangedFile
 * selects by NAME; both entry points (verify-affected, verify-tier) turn the
 * same name into the same command, so a check mapped here cannot be selected
 * by one runner and dropped by the other. `node` is replaced with
 * process.execPath by the callers that pin the binary.
 */
export const CHECK_STEPS = {
  'typecheck:root': { group: 'static', label: 'typecheck:root', command: 'npm', args: ['run', 'typecheck'] },
  'typecheck:client': { group: 'static', label: 'typecheck:client (budget)', command: 'node', args: ['scripts/client-typecheck-budget.mjs'] },
  'typecheck:spec': { group: 'static', label: 'typecheck:spec', command: 'node', args: ['scripts/spec-typecheck-budget.mjs'] },
  'typecheck:production': { group: 'static', label: 'typecheck:production', command: 'npx', args: ['tsc', '-p', 'tsconfig.production.json', '--noEmit'] },
  lint: { group: 'static', label: 'lint', command: 'npm', args: ['run', 'lint'] },
  arch: { group: 'static', label: 'verify:arch', command: 'node', args: ['scripts/check-architecture.mjs'] },
  'migrations-immutable': { group: 'static', label: 'migration immutability', command: 'node', args: ['scripts/check-migrations-immutable.mjs'] },
  'conditional-assert': { group: 'static', label: 'conditional assertions (E2E specs)', command: 'node', args: ['scripts/check-conditional-assert.mjs'] },
  'cache-key-literals': { group: 'static', label: 'cache-key literal freeze (only-down baseline)', command: 'node', args: ['scripts/verify-cache-keys.mjs'] },
  'response-envelope': { group: 'static', label: 'response envelope freeze (only-down baseline)', command: 'node', args: ['scripts/check-response-envelope.mjs'] },
  'scenario-slice': { group: 'static', label: 'scenario-sliced reads (only-down raw assignments_view)', command: 'node', args: ['scripts/check-scenario-slice-reads.mjs'] },
  'any-baseline': { group: 'static', label: 'any baseline for the four largest files (only-down)', command: 'node', args: ['scripts/check-any-baseline.mjs'] },
  'page-css-scope': { group: 'static', label: 'page CSS scope ledger (unscoped selectors frozen per page file)', command: 'node', args: ['scripts/check-page-css-scope.mjs'] },
  'css-vars': { group: 'static', label: 'style variable references (undefined / raw HSL triplet / root alias)', command: 'node', args: ['scripts/check-css-vars.mjs'] },
  'tooling-registry': { group: 'static', label: 'verification-tooling selftest registry', command: 'node', args: ['scripts/verify-tier.mjs', '--self-test'] },
  'skip-budget': { group: 'static', label: 'skip budget (no static/reasonless skips)', command: 'node', args: ['scripts/check-skip-budget.mjs'] },
  'tooling-syntax': { group: 'static', label: 'tooling syntax', command: 'node', args: ['scripts/check-script-syntax.mjs', '--parse'], takesFiles: true },
  'sh-syntax': { group: 'static', label: 'shell syntax', command: 'node', args: ['scripts/check-script-syntax.mjs', '--sh'], takesFiles: true },
  collection: { group: 'test', label: 'E2E collection ledger', command: 'node', args: ['scripts/check-collection.mjs'] },
  'jest:smoke': { group: 'test', label: 'Jest config smoke (jest.config.cjs)', command: 'node', args: ['scripts/check-script-syntax.mjs', '--jest', 'jest.config.cjs'] },
  'jest:smoke:client': { group: 'test', label: 'Jest config smoke (jest.config.client.cjs)', command: 'node', args: ['scripts/check-script-syntax.mjs', '--jest', 'jest.config.client.cjs'] },
  // E2E world lock: every semantic (busy / stale takeover / pid reuse / own-token
  // release) is proven against real external processes.
  'e2e-world-lock-selftest': { group: 'static', label: 'E2E world lock selftest', command: 'npx', args: ['tsx', 'tests/e2e/helpers/e2e-world-lock.ts', '--selftest'] },
  // A migration is loaded with readdirSync at test time: no test file imports
  // it, so `--findRelatedTests` selects nothing for a new one (2026-11-22).
  // The integration project is BUILT from the migrations — all of it, ~7s.
  'jest:integration-all': { group: 'test', label: 'Jest server-integration (all; migration changed)', command: 'npx', args: ['jest', '--config', 'jest.config.cjs', '--selectProjects', 'server-integration'] },
  // The static source contract tests read source files with fs — nothing imports
  // them, so `--findRelatedTests` never selects them when the source they describe
  // changes. They are selected by name whenever their inputs change (2026-11-23,
  // I24 follow-ups; I26 added the people-candidates contract).
  'jest:source-contracts': { group: 'test', label: 'Jest static source contracts (meta)', command: 'npx', args: ['jest', '--testPathPatterns', 'tests/unit/meta/(req-board-css-contracts|semantic-color-contracts|ui-primitives-css-contracts|report-trend-contracts|people-options-contracts|report-gap-hours-contracts|iterations-pool-css-contracts|iterations-splitters-css-contracts)'] },
  'build:client': { group: 'test', label: 'client production build', command: 'npm', args: ['run', 'build:client'] },
};
/**
 * Root-level files (blind review 2026-11-22, C). Until now every one of these
 * threw "Unmapped path", so a change to playwright.config.ts, jest.config.cjs,
 * eslint.config.mjs or any tsconfig could not be verified at T0/T1 at all.
 * checks → CHECK_STEPS names; parse → syntax check as well; reason → no check
 * applies and this says why. A root CODE file without an entry still throws.
 */
const ROOT_FILE_RULES = {
  'tsconfig.json': { checks: ['typecheck:root', 'typecheck:client', 'typecheck:production'] },
  'tsconfig.production.json': { checks: ['typecheck:production'] },
  'tsconfig.client.json': { checks: ['typecheck:client'] },
  'tsconfig.spec.json': { checks: ['typecheck:spec'] },
  'tsconfig.test.json': { reason: 'not consumed by any runner (jest inlines its ts-jest options) — no check applies' },
  'eslint.config.mjs': { checks: ['lint'] },
  'playwright.config.ts': { checks: ['collection', 'e2e-world-lock-selftest'], parse: true },
  'playwright.scenario.config.ts': { checks: ['collection', 'e2e-world-lock-selftest'], parse: true },
  'playwright.e2e.config.ts': { parse: true, reason: 'standalone Playwright config outside the two lanes — syntax check only' },
  'playwright.installer.config.ts': { parse: true, reason: 'installer suite config (needs a packaged build) — syntax check only' },
  'jest.config.cjs': { checks: ['jest:smoke'] },
  'jest.config.client.cjs': { checks: ['jest:smoke:client'] },
  'vite.config.ts': { checks: ['build:client'] },
  'client-vite.config.ts': { checks: ['build:client'] },
  'tailwind.config.js': { checks: ['build:client', 'jest:source-contracts'] },
  'postcss.config.js': { checks: ['build:client'] },
  'index.html': { checks: ['build:client'] },
  '.dependency-cruiser.cjs': { checks: ['arch'], parse: true },
  '.dependency-cruiser-known-violations.json': { checks: ['arch'] },
  'bundle-budget.json': { reason: 'read by check-bundle-size after a build — run: npm run build && npm run bundle:check' },
  'renovate.json': { reason: 'dependency-update bot config — no local check' },
  'knip.jsonc': { reason: 'knip config (report-only) — no local check' },
  '.markdownlint-cli2.jsonc': { reason: 'markdownlint config — no local check' },
  '.stylelintrc.json': { reason: 'stylelint config — no local check' },
  '.dockerignore': { reason: 'container build input — no local check' },
};
const ROOT_DOCUMENTS = new Set(['LICENSE', 'Jenkinsfile']);
export function toolingSelftestsFor(file) {
  if (file.startsWith('scripts/lib/invariants/')) {
    return [selftest('scripts/verify-invariants.mjs'), selftest('scripts/verify-css-isolation.mjs')];
  }
  return TOOLING_SELFTESTS[file] ?? [];
}
export function e2eConfigFor(spec) {
  const lane = E2E_LANES.find((candidate) => candidate.match(spec));
  if (!lane) throw new Error(`No E2E lane for ${spec}`);
  return lane.config;
}
export function groupE2eByLane(specs) {
  const groups = new Map();
  for (const spec of specs) {
    const config = e2eConfigFor(spec);
    if (!groups.has(config)) groups.set(config, []);
    groups.get(config).push(spec);
  }
  return [...groups.entries()].map(([config, laneSpecs]) => ({ config, specs: laneSpecs }));
}

export const U4_PAGE_IDS = ['people', 'assignments', 'projects', 'reports', 'dashboard'];
const U4_PROFILE_ALIASES = {
  'people-1366': 'people',
  'assignments-1366': 'assignments',
  'dashboard-1366': 'dashboard',
  'reports-1366': 'reports',
  'reports-capacity': 'reports',
  'reports-gaps': 'reports',
  'reports-utilization': 'reports',
};

/** Map UI profiles (including viewport/report-tab variants) onto the U4 page matrix. */
export function u4PagesFor(profiles, wide = false) {
  if (wide) return [...U4_PAGE_IDS];
  return [...new Set(profiles.map((profile) => U4_PROFILE_ALIASES[profile] ?? profile).filter((profile) => U4_PAGE_IDS.includes(profile)))];
}

const base = () => ({
  clientTests: [],
  serverTests: [],
  integrationTests: [],
  profiles: [],
  e2e: [],
  eslintFiles: [],
  // Named checks (CHECK_STEPS) and files for the syntax checker; see ROOT_FILE_RULES.
  checks: [],
  shFiles: [],
  parseFiles: [],
  unregisteredTooling: false,
  wide: false,
  full: false,
  reasons: [],
});

const uniq = (items) => [...new Set(items)];

/** Classify one changed path. Throws for a genuinely unknown top-level path. */
/** Files whose `any` count is frozen by scripts/check-any-baseline.mjs (I22b 债-4). */
const ANY_TRACKED = new Set([
  'client/src/pages/Projects.tsx',
  'client/src/components/boards/BoardCells.tsx',
  'client/src/pages/PersonDetails.tsx',
  'src/server/api/controllers/ProjectsController.ts',
]);
export function classifyChangedFile(file) {
  const p = file.replace(/\\/g, '/');
  const out = base();
  out.reasons.push(p);

  // File-level invariant: touching a tracked file re-runs the any count while
  // its normal classification continues below; the ledger itself selects only
  // the guard.
  if (ANY_TRACKED.has(p)) out.checks.push('any-baseline');
  // Style variable references: any client source file can add a `var(--x)` whose
  // declaration the browser then drops (undefined name / raw HSL triplet / alias
  // computed on <html>). The guard is static and reads the whole client tree.
  if (/^client\/src\/.*\.(css|ts|tsx)$/.test(p) && !/\.test\.tsx?$/.test(p) && !/__tests__|__fixtures__/.test(p)) out.checks.push('css-vars');
  // The static source contract tests describe stylesheets, theme configuration, report
  // transformations, the people-candidate helper and the report gap-hour wiring; select
  // them by name when those inputs change (see the step above).
  if (/^client\/src\/.*\.css$/.test(p)
    || /^client\/src\/components\/ui\/(button|select)\.tsx$/.test(p)
    || p === 'client/src/lib/theme-config.ts'
    || p === 'client/src/pages/ReportsTabContent.tsx'
    || p === 'client/src/components/reports/GapsReport.tsx'
    || p === 'client/src/hooks/useCriticalAlerts.ts'
    || p === 'client/src/lib/peopleOptions.ts'
    || p === 'src/server/services/calc/roleGaps.ts'
    || p === 'src/server/services/calc/demandHours.ts'
    || p === 'src/server/services/reports/ReportDataService.ts'
    || p === 'src/server/api/controllers/ExportController.ts'
    || /^client\/src\/(components\/modals\/(Project|Person)Modal|pages\/(Person|Project)New)\.tsx$/.test(p)) out.checks.push('jest:source-contracts');
  // Its own guard owns the allowed-to-rise direction: this ledger may only go
  // down, so a change re-runs the variable reference scan (I24 follow-up).
  if (p === 'scripts/lib/css-vars-baseline.json') {
    out.checks.push('css-vars');
    out.reasons.push('css vars baseline — may only go down');
    return out;
  }
  if (p === 'scripts/lib/any-baseline.json') {
    out.checks.push('any-baseline');
    out.reasons.push('any baseline ledger — may only go down');
    return out;
  }

  if (p === 'package.json' || p === 'package-lock.json' || p === 'pnpm-lock.yaml') {
    out.full = true;
    out.reasons.push('dependency manifest');
    return out;
  }

  // A page's colocated test only needs itself (and its importers) to run.
  if (p.startsWith('client/src/pages/__tests__/')) {
    out.clientTests.push(p);
    return out;
  }

  if (p.startsWith('client/src/pages/')) {
    const isCss = p.endsWith('.css');
    const basename = p.split('/').pop().replace(/\.(tsx?|css)$/, '');
    const pageName = isCss ? (PAGE_CSS_ALIASES[basename] ?? basename) : basename;
    const entry = pageEntries[pageName];
    if (!entry) throw new Error(`Unmapped page: ${p} (add it to scripts/lib/verify-map.mjs pageEntries${isCss ? ', or to PAGE_CSS_ALIASES when the stylesheet is named after another route' : ''})`);
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    out.profiles.push(...(entry.profiles ?? []));
    out.e2e.push(...(entry.e2e ?? []));
    // 迭代页左栏父行的"色条 × 标题"间距契约（2026-11-27）：改这份样式时必须跑
    // 对应的源码契约，防止 padding-left 又回到 0、色条压回标题。
    if (p === 'client/src/pages/Iterations.css') out.checks.push('jest:source-contracts');
    if (entry.reason) out.reasons.push(entry.reason);
    return out;
  }

  if (p.startsWith('client/src/components/workload/')) {
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    out.profiles.push(...WORKLOAD_PROFILES);
    out.e2e.push(...WORKLOAD_E2E);
    return out;
  }
  if (p.startsWith('client/src/components/intake/')) {
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    out.profiles.push(...INTAKE_PROFILES);
    return out;
  }
  if (
    p.startsWith('client/src/components/ui/') ||
    p.startsWith('client/src/styles/') ||
    p.startsWith('client/src/i18n/') ||
    p === 'client/src/index.css' ||
    p === 'client/src/App.css' ||
    p === 'client/src/App.tsx'
  ) {
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    out.wide = true;
    out.reasons.push('global UI surface → full state matrix');
    return out;
  }
  if (p.startsWith('client/src/components/')) {
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    out.wide = true;
    out.reasons.push('component without a profile hint → escalate to T1 full states');
    return out;
  }
  if (p.startsWith('client/src/')) {
    out.clientTests.push(p);
    out.eslintFiles.push(p);
    return out;
  }

  if (p.startsWith('shared/')) {
    out.clientTests.push(p);
    out.serverTests.push(p);
    out.eslintFiles.push(p);
    return out;
  }

  if (p.startsWith('src/server/database/migrations/')) {
    out.eslintFiles.push(p);
    // Deliberately in NEITHER test bucket: both are handed to
    // `jest --findRelatedTests`, and nothing imports a migration (the suite
    // loads the directory with readdirSync). server-unit answered "No tests
    // found" → exit 1 → every migration-only change was red at T0, while the
    // self-test still said "selects integration" and zero tests ran.
    out.checks.push('typecheck:root', 'jest:integration-all', 'migrations-immutable');
    return out;
  }
  if (p.startsWith('src/server/database/')) {
    out.serverTests.push(p);
    out.integrationTests.push(p);
    out.eslintFiles.push(p);
    return out;
  }
  // Server code also selects the real-schema integration tests that import it:
  // SQLite semantics are exactly what a mocked unit test cannot reproduce.
  // Measured 2026-11-21: 16 related files / 151 tests run in ~3.5s, so the
  // cost fits the iteration lane.
  if (p.startsWith('src/server/') || p === 'src/server/index.ts') {
    out.serverTests.push(p);
    out.integrationTests.push(p);
    out.eslintFiles.push(p);
    // Skip budget covers colocated server tests too; production files don't
    // need the extra scan (the guard is a whole-tree invariant at PR time).
    if (p.includes('/__tests__/')) out.checks.push('skip-budget');
    // New/changed controllers must keep the response envelope (I22b 债-5).
    if (p.startsWith('src/server/api/controllers/')) out.checks.push('response-envelope');
    // Any server source can add a read of the multi-scenario view (I50/G-S).
    out.checks.push('scenario-slice');
    return out;
  }

  if (p.startsWith('tests/unit/client/')) {
    out.clientTests.push(p);
    out.checks.push('skip-budget');
    return out;
  }
  if (p.startsWith('tests/unit/server/') || p.startsWith('tests/unit/meta/')) {
    out.serverTests.push(p);
    out.checks.push('skip-budget');
    return out;
  }
  if (p.startsWith('tests/integration/')) {
    out.integrationTests.push(p);
    out.checks.push('skip-budget');
    return out;
  }
  if (p.startsWith('tests/e2e/')) {
    if (p.includes('/archived/')) {
      out.reasons.push('archived e2e asset');
      return out;
    }
    // The two ledgers are gates: raising either one is how tests get lost or
    // conditional assertions get laundered, so both re-run their own guard.
    if (p === 'tests/e2e/.collection-floor.json') {
      out.checks.push('collection');
      out.reasons.push('collection ledger — collected counts must equal the floor');
      return out;
    }
    if (p === 'tests/e2e/.conditional-assert-baseline.json') {
      out.checks.push('conditional-assert');
      out.reasons.push('conditional-assertion baseline — may only go down');
      return out;
    }
    // The E2E world lock is infrastructure for every spec, not a fixture: its
    // own selftest is the check (a consumer spec would only prove the happy path).
    if (p === 'tests/e2e/helpers/e2e-world-lock.ts') {
      out.checks.push('e2e-world-lock-selftest');
      out.eslintFiles.push(p);
      return out;
    }
    if (p.endsWith('.spec.ts')) {
      out.e2e.push(p);
      out.checks.push('conditional-assert', 'skip-budget');
      return out;
    }
    if (/\.(ts|tsx|js|mjs)$/.test(p)) {
      // Shared fixture/helper (utils/, helpers/, fixtures/, config): the file
      // itself is NOT a spec — handing it to Playwright boots the whole E2E
      // world and then fails with "No tests found". Select its REGISTERED
      // consumers; unregistered helpers select nothing and say so (the
      // 2026-11-22 review: a fixed representative set missed real consumers).
      const entry = E2E_HELPER_REGISTRY[p];
      if (entry) {
        out.e2e.push(...entry.specs);
        out.reasons.push(entry.note ?? `e2e helper → ${entry.specs.length} registered consumer spec(s)`);
      } else {
        out.reasons.push('⚠ e2e helper with no registered consumers — select specs manually');
      }
      out.eslintFiles.push(p);
      return out;
    }
    out.reasons.push('e2e non-code asset');
    return out;
  }

  // ── Root-level files ─────────────────────────────────────────────────────
  if (!p.includes('/')) {
    const rule = ROOT_FILE_RULES[p];
    if (rule) {
      out.checks.push(...(rule.checks ?? []));
      if (rule.parse) out.parseFiles.push(p);
      if (rule.reason) out.reasons.push(rule.reason);
      return out;
    }
    if (p.endsWith('.sh')) {
      out.shFiles.push(p);
      out.reasons.push('shell script — syntax check only');
      return out;
    }
    if (p.endsWith('.md') || ROOT_DOCUMENTS.has(p)) {
      out.reasons.push('document — no build input');
      return out;
    }
    // Root meta files that are neither code nor documents. The same set is
    // named again further down, but that branch was unreachable for root files:
    // the throw below ran first, so changing .env.e2e (audit whitelist) broke
    // T0/T1 planning with "Unmapped root file" (found 2026-11-27).
    if (
      p.startsWith('.env') ||
      p === 'gitleaks.toml' ||
      p === '.gitleaksignore' ||
      p === '.nvmrc' ||
      p === '.gitignore'
    ) {
      out.reasons.push('meta/tooling file — no check applies');
      return out;
    }
    if (!CODE_FILE.test(p)) {
      throw new Error(`Unmapped root file: ${p} (add it to ROOT_FILE_RULES or ROOT_DOCUMENTS in scripts/lib/verify-map.mjs)`);
    }
    // Root code without a rule falls through to the tooling branch.
  }

  // ── Verification tooling (scripts/, lib/board-probes.mjs, root code) ─────
  if (isVerificationTooling(p)) {
    out.parseFiles.push(p);
    if (toolingSelftestsFor(p).length > 0) {
      out.reasons.push('verify tooling → registered selftest(s)');
    } else {
      const frozen = toolingFrozenReason(p);
      if (!frozen) {
        out.unregisteredTooling = true;
        out.reasons.push('⚠ verify tooling WITHOUT a registered selftest and NOT in scripts/lib/tooling-frozen.json');
      } else {
        out.reasons.push(`verify tooling without a selftest — frozen stock (${frozen}); parse check only`);
      }
    }
    return out;
  }

  // Its own guard owns the allowed-to-rise direction: this ledger may only go
  // down, so a change re-runs the literal-key slice (I22 债-3).
  if (p === 'scripts/lib/cache-key-literals-baseline.json') {
    out.checks.push('cache-key-literals');
    out.reasons.push('cache-key literal baseline — may only go down');
    return out;
  }
  // Same only-down contract for the response-envelope ledger (I22b 债-5).
  if (p === 'scripts/lib/response-envelope-baseline.json') {
    out.checks.push('response-envelope');
    out.reasons.push('response-envelope baseline — may only go down');
    return out;
  }
  // Same only-down contract for the scenario-slice read ledger (I50).
  if (p === 'scripts/lib/scenario-slice-reads-baseline.json') {
    out.checks.push('scenario-slice');
    out.reasons.push('scenario-slice read baseline — may only go down');
    return out;
  }
  // Page-scope ledger: frozen unscoped selectors per page CSS file. The guard
  // owns the may-only-shrink direction, so a change re-runs it. (2026-11-23:
  // this ledger was unmapped — removing a stale entry could not be verified.)
  if (p === 'scripts/lib/page-css-scope-baseline.json') {
    out.checks.push('page-css-scope');
    out.reasons.push('page CSS scope baseline — re-run the scope guard');
    return out;
  }
  // The frozen list decides which tools may skip a selftest; changing it must
  // re-run the registry self-test (reasons, expiry, registered selftests).
  if (p === 'scripts/lib/tooling-frozen.json') {
    out.checks.push('tooling-registry');
    out.reasons.push('frozen tooling registry — re-run the registry self-test');
    return out;
  }

  // ── Git hooks ────────────────────────────────────────────────────────────
  if (p.startsWith('.githooks/')) {
    // The hook gates every commit; nothing gates the hook. Syntax is the
    // least a change must keep.
    (path.extname(p) === '.sh' || !path.extname(p) ? out.shFiles : out.parseFiles).push(p);
    out.reasons.push('git hook — syntax check only');
    return out;
  }
  if (p.startsWith('test-data/')) {
    if (CODE_FILE.test(p)) out.parseFiles.push(p);
    out.reasons.push('import fixture — generators get a syntax check, data files none');
    return out;
  }

  const META_PREFIXES = [
    ['docs/', 'documentation'],
    ['specs/', 'spec-kit documents'],
    ['.claude/', 'agent command docs'],
    ['.zcode/', 'user/tooling metadata'],
    ['.specify/', 'spec-kit tooling'],
    ['assets/', 'packaging assets'],
    ['build/', 'electron packaging assets'],
    ['systemd/', 'deployment unit'],
    ['nginx/', 'deployment config'],
    ['.github/', 'CI config (no CI runs here)'],
    ['security/', 'security baseline'],
    ['ssl/', 'TLS material'],
    ['tmp/', 'scratch'],
    ['test-results/', 'test artifacts'],
    ['dist/', 'build output'],
    ['dist-client/', 'build output'],
    ['dist-electron/', 'build output'],
    ['.e2e-data/', 'E2E database'],
  ];
  const meta = META_PREFIXES.find(([prefix]) => p.startsWith(prefix));
  if (meta) {
    out.reasons.push(`${meta[1]} — no check applies`);
    return out;
  }
  if (p.startsWith('tests/visual/')) {
    out.reasons.push('visual evidence artifact — regenerate with verify:visual / verify:states; a changed baseline needs a human look');
    return out;
  }
  if (
    p.startsWith('.env') ||
    p === 'gitleaks.toml' ||
    p === '.gitleaksignore' ||
    p === '.nvmrc' ||
    p === '.gitignore' ||
    p === 'CLAUDE.md' ||
    p === 'AGENTS.md'
  ) {
    out.reasons.push('meta/tooling file');
    return out;
  }

  throw new Error(`Unmapped path: ${p} (add it to scripts/lib/verify-map.mjs)`);
}

export function classifyFiles(files) {
  const merged = base();
  const mergedReasons = [];
  for (const file of files) {
    const one = classifyChangedFile(file);
    for (const key of ['clientTests', 'serverTests', 'integrationTests', 'profiles', 'e2e', 'eslintFiles', 'checks', 'shFiles', 'parseFiles']) {
      merged[key].push(...one[key]);
    }
    merged.wide ||= one.wide;
    merged.full ||= one.full;
    merged.unregisteredTooling ||= one.unregisteredTooling;
    mergedReasons.push(...one.reasons);
  }
  for (const key of ['clientTests', 'serverTests', 'integrationTests', 'profiles', 'e2e', 'eslintFiles', 'checks', 'shFiles', 'parseFiles']) {
    merged[key] = uniq(merged[key]);
  }
  merged.reasons = uniq(mergedReasons);
  return merged;
}

/** Self-test used by verify-tier --self-test and the map guard. */
export function selfTest() {
  const batch = classifyChangedFile('client/src/lib/batchShift.ts');
  if (!batch.clientTests.includes('client/src/lib/batchShift.ts') || batch.profiles.length) {
    throw new Error('self-test failed: client/lib should map to client tests without profiles');
  }
  const page = classifyChangedFile('client/src/pages/PersonWorkload.tsx');
  if (!page.profiles.includes('person-workload')) throw new Error('self-test failed: PersonWorkload profile');
  if (!page.e2e.some((s) => s.includes('person-workload'))) throw new Error('self-test failed: PersonWorkload e2e');
  const shared = classifyChangedFile('shared/types/index.ts');
  if (!shared.clientTests.length || !shared.serverTests.length) throw new Error('self-test failed: shared must map to both sides');
  const workloadComponent = classifyChangedFile('client/src/components/workload/WorkloadGantt.tsx');
  if (!workloadComponent.profiles.includes('person-workload')) throw new Error('self-test failed: workload component');
  if (!workloadComponent.e2e.some((s) => s.includes('person-workload'))) throw new Error('self-test failed: workload component must select the workbench e2e (gestures are invisible to states)');
  // Must-select rows (2026-11-21 review): changes that used to select too little,
  // each pinned to the oracle that can see the failure.
  const controller = classifyChangedFile('src/server/api/controllers/AssignmentsController.ts');
  if (!controller.integrationTests.length) throw new Error('self-test failed: server code must select related server-integration (real-schema semantics)');
  // A migration must select the WHOLE integration project: nothing imports a
  // migration, so --findRelatedTests selected zero tests for a new one while
  // this assertion still said "selects integration".
  const schema = classifyChangedFile('src/server/database/migrations/0099_example.ts');
  if (!schema.checks.includes('jest:integration-all') || schema.integrationTests.length || schema.serverTests.length) {
    throw new Error('self-test failed: a migration must select the whole server-integration project, not --findRelatedTests buckets');
  }
  const pageCss = classifyChangedFile('client/src/pages/Import.css');
  if (!pageCss.profiles.includes('import')) throw new Error('self-test failed: Import.css must classify through its page (PAGE_CSS_ALIASES)');
  const pageTest = classifyChangedFile('client/src/pages/__tests__/Dashboard.test.tsx');
  if (!pageTest.clientTests.length || pageTest.profiles.length || pageTest.e2e.length) throw new Error('self-test failed: page tests map to client tests only');
  let aliasMissing = false;
  try { classifyChangedFile('client/src/pages/NotAPage.css'); } catch { aliasMissing = true; }
  if (!aliasMissing) throw new Error('self-test failed: a stylesheet with no page and no alias must throw');
  const globalCss = classifyChangedFile('client/src/index.css');
  if (!globalCss.wide) throw new Error('self-test failed: global CSS must escalate');
  if (u4PagesFor(['reports-1366', 'reports-capacity']).join(',') !== 'reports') {
    throw new Error('self-test failed: report profile variants must collapse to one U4 page');
  }
  if (u4PagesFor(['person-workload']).length !== 0) throw new Error('self-test failed: non-U4 pages must not map');
  if (u4PagesFor([], true).length !== U4_PAGE_IDS.length) throw new Error('self-test failed: wide changes must map all U4 pages');
  const userConfig = classifyChangedFile('.zcode/config.json');
  if (userConfig.clientTests.length || userConfig.profiles.length || userConfig.wide) {
    throw new Error('self-test failed: .zcode is user/tooling metadata and must not map to UI gates');
  }
  let threw = false;
  try { classifyChangedFile('unknown-root/thing.ts'); } catch { threw = true; }
  if (!threw) throw new Error('self-test failed: unknown path must throw');
  // Root-level files (blind review 2026-11-22): every one of these used to
  // throw "Unmapped path", so T0/T1 could not verify the change at all.
  const expectChecks = (file, ...names) => {
    const plan = classifyChangedFile(file);
    if (!names.every((name) => plan.checks.includes(name))) {
      throw new Error(`self-test failed: ${file} must select ${names.join(', ')} (got: ${plan.checks.join(', ') || 'nothing'})`);
    }
    return plan;
  };
  expectChecks('playwright.config.ts', 'collection', 'e2e-world-lock-selftest');
  expectChecks('playwright.scenario.config.ts', 'collection', 'e2e-world-lock-selftest');
  expectChecks('tests/e2e/helpers/e2e-world-lock.ts', 'e2e-world-lock-selftest');
  expectChecks('tsconfig.client.json', 'typecheck:client');
  expectChecks('tsconfig.spec.json', 'typecheck:spec');
  expectChecks('tsconfig.production.json', 'typecheck:production');
  expectChecks('tsconfig.json', 'typecheck:root', 'typecheck:client', 'typecheck:production');
  expectChecks('eslint.config.mjs', 'lint');
  expectChecks('jest.config.cjs', 'jest:smoke');
  expectChecks('client-vite.config.ts', 'build:client');
  expectChecks('tests/e2e/.collection-floor.json', 'collection');
  expectChecks('tests/e2e/.conditional-assert-baseline.json', 'conditional-assert');
  expectChecks('scripts/lib/cache-key-literals-baseline.json', 'cache-key-literals');
  expectChecks('scripts/lib/response-envelope-baseline.json', 'response-envelope');
  expectChecks('scripts/lib/scenario-slice-reads-baseline.json', 'scenario-slice');
  expectChecks('scripts/lib/any-baseline.json', 'any-baseline');
  expectChecks('scripts/lib/page-css-scope-baseline.json', 'page-css-scope');
  expectChecks('scripts/lib/css-vars-baseline.json', 'css-vars');
  expectChecks('client/src/pages/AuditLog.css', 'css-vars');
  expectChecks('client/src/pages/Iterations.css', 'jest:source-contracts');
  expectChecks('client/src/components/ui/checkbox.css', 'css-vars');
  expectChecks('client/src/styles/design-system.css', 'css-vars');
  expectChecks('client/src/components/ui/button.css', 'css-vars', 'jest:source-contracts');
  expectChecks('client/src/components/ui/button.tsx', 'jest:source-contracts');
  expectChecks('client/src/index.css', 'jest:source-contracts');
  expectChecks('client/src/components/ui/select.tsx', 'jest:source-contracts');
  expectChecks('client/src/pages/ReportsTabContent.tsx', 'jest:source-contracts');
  expectChecks('client/src/components/reports/GapsReport.tsx', 'jest:source-contracts');
  expectChecks('client/src/hooks/useCriticalAlerts.ts', 'jest:source-contracts');
  expectChecks('src/server/services/calc/roleGaps.ts', 'jest:source-contracts');
  expectChecks('src/server/services/calc/demandHours.ts', 'jest:source-contracts');
  expectChecks('src/server/services/reports/ReportDataService.ts', 'jest:source-contracts');
  expectChecks('src/server/api/controllers/ExportController.ts', 'jest:source-contracts');
  expectChecks('client/src/lib/peopleOptions.ts', 'jest:source-contracts');
  expectChecks('client/src/components/modals/PersonModal.tsx', 'jest:source-contracts');
  expectChecks('client/src/pages/ProjectNew.tsx', 'jest:source-contracts');
  expectChecks('client/src/pages/PersonDetails.tsx', 'any-baseline');
  expectChecks('src/server/api/controllers/PeopleController.ts', 'response-envelope');
  expectChecks('scripts/lib/tooling-frozen.json', 'tooling-registry');
  expectChecks('tests/e2e/suites/crud/roles.spec.ts', 'conditional-assert', 'skip-budget');
  expectChecks('tests/unit/meta/name-ladder-coupling.test.ts', 'skip-budget');
  expectChecks('tests/integration/api/user-permissions.test.ts', 'skip-budget');
  if (classifyChangedFile('README.md').checks.length || classifyChangedFile('LICENSE').checks.length) {
    throw new Error('self-test failed: documents select no check');
  }
  // Root meta files (2026-11-27): .env.e2e used to throw before the meta branch,
  // so a committed env-template change made verify-tier unable to plan at all.
  for (const metaFile of ['.env.e2e', '.env.test', '.env.example', '.nvmrc', '.gitignore', 'gitleaks.toml']) {
    const plan = classifyChangedFile(metaFile);
    if (plan.checks.length || plan.profiles.length || plan.e2e.length) {
      throw new Error(`self-test failed: ${metaFile} is a root meta file and must select no check`);
    }
  }
  if (!classifyChangedFile('.githooks/pre-commit').shFiles.includes('.githooks/pre-commit')) {
    throw new Error('self-test failed: a git hook must get a syntax check');
  }
  threw = false;
  try { classifyChangedFile('vitest.config.ts'); } catch { threw = true; }
  if (threw || !classifyChangedFile('vitest.config.ts').unregisteredTooling) {
    throw new Error('self-test failed: root code without a ROOT_FILE_RULES entry must be flagged as unregistered tooling');
  }
  threw = false;
  try { classifyChangedFile('renovate-alt.json'); } catch { threw = true; }
  if (!threw) throw new Error('self-test failed: an unknown root non-code file must throw');
  // Tooling: every code extension counts (.js used to be invisible), frozen
  // stock is explicit and gets the parse check, and a script with neither a
  // selftest nor a frozen entry is flagged no matter what else was selected.
  if (!isVerificationTooling('scripts/create-icons.js') || !isVerificationTooling('lib/board-probes.mjs')) {
    throw new Error('self-test failed: .js scripts and lib/board-probes.mjs count as verification tooling');
  }
  const frozenFile = classifyChangedFile('scripts/lib/ui-profiles.mjs');
  if (frozenFile.unregisteredTooling || !frozenFile.parseFiles.length) {
    throw new Error('self-test failed: frozen tooling must get the parse check and must not be flagged');
  }
  if (!classifyChangedFile('scripts/check-brand-new-guard.mjs').unregisteredTooling) {
    throw new Error('self-test failed: tooling with neither a selftest nor a frozen entry must be flagged');
  }
  if (toolingSelftestsFor('scripts/verify-cache-keys.mjs').length === 0) {
    throw new Error('self-test failed: verify-cache-keys must keep a registered selftest for the literal-key slice');
  }
  const frozen = loadFrozenTooling();
  for (const [file, reason] of Object.entries(frozen.files)) {
    if (typeof reason !== 'string' || !reason.trim()) throw new Error(`self-test failed: frozen tooling ${file} needs a reason`);
    if (!fs.existsSync(path.join(ROOT, file))) throw new Error(`self-test failed: frozen tooling ${file} no longer exists — remove the entry`);
    if (!isVerificationTooling(file)) throw new Error(`self-test failed: frozen tooling ${file} is not tooling any more — remove the entry`);
    if (toolingSelftestsFor(file).length) throw new Error(`self-test failed: frozen tooling ${file} has a selftest now — remove the entry`);
  }
  if (Date.now() > Date.parse(`${frozen.expires}T23:59:59Z`)) {
    throw new Error(`self-test failed: the frozen-tooling list expired on ${frozen.expires} (${Object.keys(frozen.files).length} scripts still without a selftest) — register selftests or move the date deliberately`);
  }
  for (const pageName of Object.keys(pageEntries)) {
    const entry = pageEntries[pageName];
    if ((!entry.profiles || entry.profiles.length === 0) && !entry.reason) {
      throw new Error(`self-test failed: ${pageName} has neither profiles nor reason`);
    }
  }
  // E2E lanes: every mapped spec must resolve to exactly one runner config,
  // and the grouping must be lossless.
  const scenarioSpec = `${E2E}/scenarios/basic-operations.spec.ts`;
  const scenarioNamedSpec = `${E2E}/features/import-export/export-scenario.spec.ts`;
  const mainSpec = `${E2E}/crud/people.spec.ts`;
  if (e2eConfigFor(scenarioSpec) !== 'playwright.scenario.config.ts') throw new Error('self-test failed: suites/scenarios specs belong to the scenario config');
  if (e2eConfigFor(scenarioNamedSpec) !== 'playwright.scenario.config.ts') throw new Error('self-test failed: any *scenario*.spec.ts belongs to the scenario config (import-export specs are named that way)');
  if (e2eConfigFor(mainSpec) !== 'playwright.config.ts') throw new Error('self-test failed: non-scenario specs belong to the main config');
  const lanes = groupE2eByLane([scenarioSpec, scenarioNamedSpec, mainSpec]);
  if (lanes.length !== 2 || lanes.reduce((total, lane) => total + lane.specs.length, 0) !== 3) {
    throw new Error('self-test failed: lane grouping must cover every spec exactly once');
  }
  // Shared e2e fixtures select their REGISTERED consumers, never themselves;
  // specs still select themselves (a helper path handed to Playwright boots
  // the E2E world and then fails "No tests found"). The registry must pin the
  // ACTUAL consumers per family — the fixed-set version missed all of
  // scenario-test-utils' real consumers (2026-11-22 review #2), and the
  // frozen-count version missed capacity-report-data-structure, which uses
  // testDataHelpers purely through fixture injection (review #3). The census
  // is now LIVE: scan the suite and demand set equality with the registry, so
  // a new consumer can never be silently dropped from the list.
  const fixtureHelper = classifyChangedFile('tests/e2e/utils/test-data-helpers.ts');
  if (fixtureHelper.e2e.some((spec) => spec.includes('test-data-helpers'))) {
    throw new Error('self-test failed: a shared fixture path must not reach the e2e bucket');
  }
  const walkSuites = (dir = E2E) => {
    const out = [];
    for (const entry of fs.readdirSync(path.join(ROOT, dir), { withFileTypes: true })) {
      if (entry.isDirectory()) out.push(...walkSuites(`${dir}/${entry.name}`));
      else if (entry.name.endsWith('.spec.ts')) out.push(`${dir}/${entry.name}`);
    }
    return out;
  };
  const allSpecs = walkSuites();
  // Consumer census by syntax tree, not text: a comment mentioning
  // `testDataHelpers` or a double-quoted import path used to decide membership.
  const ts = require('typescript');
  const specUses = (spec, { module, identifier }) => {
    const source = ts.createSourceFile(spec, fs.readFileSync(path.join(ROOT, spec), 'utf8'), ts.ScriptTarget.Latest, true);
    const target = module.replace(/\.ts$/, '').replace(/\.js$/, '');
    let uses = false;
    const isModuleText = (node) =>
      ts.isStringLiteral(node) && node.text.replace(/\.js$/, '').endsWith(target);
    const visit = (node) => {
      if (uses) return;
      if (module) {
        if ((ts.isImportDeclaration(node) || ts.isExportDeclaration(node)) && isModuleText(node.moduleSpecifier)) uses = true;
        if (
          ts.isCallExpression(node) &&
          node.expression.kind === ts.SyntaxKind.ImportKeyword &&
          node.arguments.length === 1 &&
          isModuleText(node.arguments[0])
        ) {
          uses = true;
        }
      }
      if (identifier && ts.isIdentifier(node) && node.text === identifier) uses = true;
      ts.forEachChild(node, visit);
    };
    visit(source);
    return uses;
  };
  // Bulk-fixture census: testDataHelpers NAME usage covers direct importers
  // AND fixture-injected consumers in one union.
  const assertCensusEquals = (label, uses, registryFile) => {
    const census = allSpecs.filter((spec) => uses(spec)).sort();
    const registered = [...E2E_HELPER_REGISTRY[registryFile].specs].sort();
    if (JSON.stringify(census) !== JSON.stringify(registered)) {
      const missing = census.filter((spec) => !registered.includes(spec));
      const extra = registered.filter((spec) => !census.includes(spec));
      throw new Error(
        `self-test failed: ${label} consumer census drift — missing from registry: ${missing.join(', ') || 'none'}; ` +
        `registered but not consumers: ${extra.join(', ') || 'none'}`
      );
    }
  };
  assertCensusEquals(
    'test-data-helpers',
    (spec) => specUses(spec, { module: 'utils/test-data-helpers', identifier: 'testDataHelpers' }),
    'tests/e2e/utils/test-data-helpers.ts'
  );
  assertCensusEquals(
    'scenario-test-utils',
    (spec) => specUses(spec, { module: 'helpers/scenario-test-utils' }),
    'tests/e2e/helpers/scenario-test-utils.ts'
  );
  const scenarioUtils = classifyChangedFile('tests/e2e/helpers/scenario-test-utils.ts');
  // Consumers live in the scenarios suite and in the L3 redline journeys (the
  // baseline-row guard there uses the same seedBaselineRow helper, 2026-12-01).
  if (!scenarioUtils.e2e.some((spec) => spec.includes('scenarios/basic-operations.spec.ts'))
      || !scenarioUtils.e2e.every((spec) => spec.startsWith('tests/e2e/suites/scenarios/')
        || spec === 'tests/e2e/suites/redline/journeys.spec.ts')) {
    throw new Error('self-test failed: scenario-test-utils must select exactly its scenario-suite consumers');
  }
  const compositionRoot = classifyChangedFile('tests/e2e/fixtures/index.ts');
  if (!compositionRoot.e2e.some((spec) => spec.includes('redline/core.spec.ts'))
      || !compositionRoot.reasons.some((reason) => reason.includes('EVERY spec'))) {
    throw new Error('self-test failed: composition-root helpers need the smoke set plus the explicit warning');
  }
  const unregisteredHelper = classifyChangedFile('tests/e2e/helpers/mock-git-server.ts');
  if (unregisteredHelper.e2e.length || !unregisteredHelper.reasons.some((reason) => reason.includes('no registered consumers'))) {
    throw new Error('self-test failed: unregistered helpers must select nothing and warn');
  }
  const registeredSpecs = new Set([...Object.values(E2E_HELPER_REGISTRY).flatMap((entry) => entry.specs)]);
  for (const spec of registeredSpecs) {
    try { e2eConfigFor(spec); } catch { throw new Error(`self-test failed: registered consumer ${spec} resolves to no lane`); }
  }
  // Tooling selftest registry: color-debt must be wired (the review's repro —
  // it used to pass with zero real checks), and the guard predicate covers
  // every scripts code file, not just verify-*/ui-* names.
  const colorDebt = toolingSelftestsFor('scripts/lib/color-debt.mjs');
  if (colorDebt.length !== 1 || !colorDebt[0].script.includes('audit-color-debt')) {
    throw new Error('self-test failed: lib/color-debt.mjs must be wired to audit-color-debt --selftest');
  }
  if (!isVerificationTooling('scripts/lib/color-debt.mjs') || !isVerificationTooling('scripts/check-collection.mjs')) {
    throw new Error('self-test failed: every scripts code file counts as verification tooling');
  }
  if (toolingSelftestsFor('scripts/lib/ui-profiles.mjs').length !== 0) {
    throw new Error('self-test failed: ui-profiles has no selftest and must stay unwired (explicit)');
  }
  const plainSpec = classifyChangedFile('tests/e2e/suites/crud/people.spec.ts');
  if (!plainSpec.e2e.includes('tests/e2e/suites/crud/people.spec.ts')) {
    throw new Error('self-test failed: a spec file must select itself');
  }
  const archivedAsset = classifyChangedFile('tests/e2e/archived/old.spec.ts');
  if (archivedAsset.e2e.length) {
    throw new Error('self-test failed: archived e2e assets must not select specs');
  }
  for (const [pageName, entry] of Object.entries(pageEntries)) {
    for (const spec of entry.e2e ?? []) {
      try { e2eConfigFor(spec); } catch { throw new Error(`self-test failed: ${pageName} maps ${spec} to no E2E lane`); }
    }
  }
  console.log(`✓ verify-map self-test passed (${Object.keys(pageEntries).length} pages, ${Object.keys(profileOwners).length} profiles)`);
}
