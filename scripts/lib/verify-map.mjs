/**
 * Change-to-check map for `scripts/verify-tier.mjs` (I19c).
 *
 * Every page under client/src/pages must have an entry here (the map guard
 * `scripts/check-verify-map.mjs` enforces it). Entries may explicitly say
 * `no-profile` / `no-e2e` with a reason; silence is not allowed.
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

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
  Iterations: { profiles: ['iterations', 'iterations-1366'], e2e: [] },
  People: { profiles: ['people', 'people-1366'], e2e: [`${E2E}/crud/people.spec.ts`] },
  PeopleUnified: { profiles: ['people', 'people-1366'], e2e: [`${E2E}/crud/people.spec.ts`] },
  PersonDetails: { profiles: ['person-detail'], e2e: [`${E2E}/integration/person-details-theme.spec.ts`, `${E2E}/crud/people.spec.ts`] },
  PersonNew: { profiles: [], e2e: [`${E2E}/crud/people.spec.ts`], reason: 'create flow covered by CRUD people spec' },
  PersonWorkload: { profiles: ['person-workload'], e2e: [`${E2E}/integration/person-workload.spec.ts`] },
  Availability: { profiles: ['people-availability'], e2e: [`${E2E}/tables/people-availability.spec.ts`] },
  Assignments: { profiles: ['assignments', 'assignments-1366'], e2e: [`${E2E}/crud/assignments.spec.ts`, `${E2E}/tables/assignment-inline-editing.spec.ts`, `${E2E}/integration/assignment-workflows.spec.ts`] },
  Scenarios: { profiles: ['scenarios', 'scenarios-1366', 'scenarios-rich'], e2e: [`${E2E}/scenarios/basic-operations.spec.ts`, `${E2E}/scenarios/scenario-comparison.spec.ts`, `${E2E}/scenarios/data-integrity.spec.ts`] },
  ReportsUnified: { profiles: ['reports', 'reports-1366', 'reports-capacity', 'reports-gaps', 'reports-utilization'], e2e: [`${E2E}/reports/capacity-report-accuracy.spec.ts`, `${E2E}/reports/demand-report-accuracy.spec.ts`, `${E2E}/reports/gaps-analysis-accuracy.spec.ts`, `${E2E}/reports/utilization-report-accuracy.spec.ts`] },
  ReportsTabContent: { profiles: ['reports', 'reports-1366', 'reports-capacity', 'reports-gaps', 'reports-utilization'], e2e: [`${E2E}/reports/capacity-report-accuracy.spec.ts`, `${E2E}/reports/demand-report-accuracy.spec.ts`, `${E2E}/reports/gaps-analysis-accuracy.spec.ts`, `${E2E}/reports/utilization-report-accuracy.spec.ts`] },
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
// unregistered → fail when it is the only change, warn when mixed. ESLint is
// NOT evidence here — eslint.config.mjs ignores **/*.mjs globally.
export function isVerificationTooling(file) {
  return file.startsWith('scripts/') && /\.(mjs|cjs|ts)$/.test(file);
}
const selftest = (script, args = ['--selftest']) => ({ script, args });
export const TOOLING_SELFTESTS = {
  'scripts/verify-affected.mjs': [selftest('scripts/verify-affected.mjs')],
  'scripts/verify-states.mjs': [selftest('scripts/verify-states.mjs')],
  'scripts/verify-states-many.mjs': [selftest('scripts/verify-states-many.mjs')],
  'scripts/verify-invariants.mjs': [selftest('scripts/verify-invariants.mjs')],
  'scripts/verify-css-isolation.mjs': [selftest('scripts/verify-css-isolation.mjs')],
  'scripts/verify-state-completeness.mjs': [selftest('scripts/verify-state-completeness.mjs')],
  'scripts/verify-visual.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-visual-shards.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-visual-smoke.mjs': [selftest('scripts/verify-visual.mjs')],
  'scripts/verify-metric-consistency.mjs': [selftest('scripts/verify-metric-consistency.mjs')],
  'scripts/check-conditional-assert.mjs': [selftest('scripts/check-conditional-assert.mjs')],
  'scripts/verify-tier.mjs': [selftest('scripts/verify-tier.mjs', ['--self-test'])],
  'scripts/lib/verify-map.mjs': [selftest('scripts/verify-tier.mjs', ['--self-test'])],
  'scripts/lib/ui-state-audit.mjs': [
    selftest('scripts/verify-states.mjs'),
    selftest('scripts/verify-states-many.mjs'),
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
};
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
  wide: false,
  full: false,
  reasons: [],
});

const uniq = (items) => [...new Set(items)];

/** Classify one changed path. Throws for a genuinely unknown top-level path. */
export function classifyChangedFile(file) {
  const p = file.replace(/\\/g, '/');
  const out = base();
  out.reasons.push(p);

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

  if (p.startsWith('src/server/database/') || p.startsWith('migrations/')) {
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
    return out;
  }

  if (p.startsWith('tests/unit/client/')) {
    out.clientTests.push(p);
    return out;
  }
  if (p.startsWith('tests/unit/server/') || p.startsWith('tests/unit/meta/')) {
    out.serverTests.push(p);
    return out;
  }
  if (p.startsWith('tests/integration/')) {
    out.integrationTests.push(p);
    return out;
  }
  if (p.startsWith('tests/e2e/')) {
    if (p.includes('/archived/')) {
      out.reasons.push('archived e2e asset');
      return out;
    }
    if (p.endsWith('.spec.ts')) {
      out.e2e.push(p);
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

  if (
    p.startsWith('scripts/') ||
    p.startsWith('docs/') ||
    p.startsWith('.zcode/') ||
    p.startsWith('tests/visual/') ||
    p.startsWith('tmp/') ||
    p.startsWith('test-results/') ||
    p.startsWith('dist/') ||
    p.startsWith('dist-client/') ||
    p.startsWith('dist-electron/') ||
    p.startsWith('.e2e-data/') ||
    p.startsWith('.githooks/') ||
    p.startsWith('.github/') ||
    p.startsWith('security/') ||
    p.startsWith('ssl/') ||
    p.startsWith('.env') ||
    p === 'gitleaks.toml' ||
    p === '.gitleaksignore' ||
    p === '.nvmrc' ||
    p === 'tsconfig.client.json' ||
    p === '.gitignore' ||
    p === 'CLAUDE.md' ||
    p === 'AGENTS.md'
  ) {
    if (p.startsWith('scripts/') && /\.(mjs|cjs|ts)$/.test(p)) {
      // Verification tooling: selection is driven by TOOLING_SELFTESTS in
      // verify-affected/verify-tier. Deliberately NOT pushed to eslintFiles —
      // eslint.config.mjs ignores **/*.mjs, so an "eslint PASS" here was an
      // ignored-file warning, i.e. zero real checking.
      const wired = toolingSelftestsFor(p).length > 0;
      out.reasons.push(wired ? 'verify tooling → registered selftest(s)' : '⚠ verify tooling WITHOUT registered selftest');
    }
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
    for (const key of ['clientTests', 'serverTests', 'integrationTests', 'profiles', 'e2e', 'eslintFiles']) {
      merged[key].push(...one[key]);
    }
    merged.wide ||= one.wide;
    merged.full ||= one.full;
    mergedReasons.push(...one.reasons);
  }
  for (const key of ['clientTests', 'serverTests', 'integrationTests', 'profiles', 'e2e', 'eslintFiles']) {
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
  const schema = classifyChangedFile('src/server/database/migrations/0099_example.ts');
  if (!schema.integrationTests.length) throw new Error('self-test failed: schema changes must select server-integration at every tier');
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
  const readsSpec = (spec, needle) => fs.readFileSync(path.join(ROOT, spec), 'utf8').includes(needle);
  // Bulk-fixture census: testDataHelpers NAME usage covers direct importers
  // AND fixture-injected consumers in one union.
  const assertCensusEquals = (label, censusNeedle, registryFile) => {
    const census = allSpecs.filter((spec) => readsSpec(spec, censusNeedle)).sort();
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
  assertCensusEquals('test-data-helpers', 'testDataHelpers', 'tests/e2e/utils/test-data-helpers.ts');
  assertCensusEquals('scenario-test-utils', "helpers/scenario-test-utils'", 'tests/e2e/helpers/scenario-test-utils.ts');
  const scenarioUtils = classifyChangedFile('tests/e2e/helpers/scenario-test-utils.ts');
  if (!scenarioUtils.e2e.some((spec) => spec.includes('scenarios/basic-operations.spec.ts'))
      || !scenarioUtils.e2e.every((spec) => spec.startsWith('tests/e2e/suites/scenarios/'))) {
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
