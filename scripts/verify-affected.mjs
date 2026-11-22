#!/usr/bin/env node
/**
 * Change-aware fast verification entry point.
 *
 * This is the iteration-time gate: it runs the cheap/static checks plus only
 * the affected states/visual/browser surfaces. The full matrix and verify:pr
 * remain batch-end actions.
 *
 * Usage:
 *   node scripts/verify-affected.mjs --changed
 *   node scripts/verify-affected.mjs --files client/src/pages/People.tsx
 *   node scripts/verify-affected.mjs --changed --visual
 *   node scripts/verify-affected.mjs --changed --all-states    # full states matrix (implies --with-states)
 *   node scripts/verify-affected.mjs --changed --with-states   # states for the mapped profiles only
 *   node scripts/verify-affected.mjs --changed --dry-run
 *   node scripts/verify-affected.mjs --selftest
 *
 * states / U4 are batch-end (T1) checks: at iteration they only run when
 * opted in with --with-states / --all-states / --with-u4.
 */
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';
import {
  classifyFiles,
  u4PagesFor,
  e2eConfigFor,
  groupE2eByLane,
  toolingSelftestsFor,
  toolingFrozenReason,
  isVerificationTooling,
  CHECK_STEPS,
} from './lib/verify-map.mjs';
import { profiles } from './lib/ui-profiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const { spawnSync } = require('node:child_process');
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const value = (name) => {
  const index = argv.indexOf(name);
  return index >= 0 ? argv[index + 1] : undefined;
};
const valid = new Set([
  '--changed', '--files', '--base', '--parallel', '--all-states', '--visual', '--e2e',
  '--skip-browser', '--with-states', '--with-u4', '--full-invariants', '--dry-run', '--selftest', '--help',
]);
for (let i = 0; i < argv.length; i += 1) {
  if (!valid.has(argv[i])) throw new Error(`Unknown argument ${argv[i]}`);
  if (['--files', '--base', '--parallel'].includes(argv[i])) {
    if (!argv[i + 1] || argv[i + 1].startsWith('--')) throw new Error(`Missing value for ${argv[i]}`);
    i += 1;
  }
}

function git(args) {
  const result = spawnSync('git', args, { cwd: ROOT, encoding: 'utf8' });
  // A git failure (bad --base ref, corrupted index, not a repo) must fail the
  // run: returning [] here used to be indistinguishable from "no changed
  // files" and printed "verify:affected passed" with zero checks.
  if (result.status !== 0) {
    throw new Error(`git ${args.join(' ')} failed (exit ${result.status}): ${(result.stderr || '').trim()}`);
  }
  return result.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
}

export function changedFiles() {
  const files = new Set();
  const base = value('--base');
  if (base) git(['diff', '--name-only', `${base}...HEAD`]).forEach((file) => files.add(file));
  git(['diff', '--name-only']).forEach((file) => files.add(file));
  git(['diff', '--cached', '--name-only']).forEach((file) => files.add(file));
  git(['ls-files', '--others', '--exclude-standard']).forEach((file) => files.add(file));
  return [...files].sort();
}

export function buildPlan(files, options = {}) {
  const plan = classifyFiles(files);
  const cssChanged = files.some((file) => file.endsWith('.css'));
  const sharedUi = files.some((file) =>
    file.startsWith('client/src/components/ui/') ||
    file.startsWith('client/src/styles/') ||
    file === 'client/src/index.css' ||
    file === 'client/src/App.css' ||
    file === 'client/src/App.tsx'
  );
  const clientChanged = files.some((file) => file.startsWith('client/src/'));
  const i18nChanged = files.some((file) => file.startsWith('client/src/i18n/'));
  // Re-tier (2026-11-21): states and the U4 matrix are batch-end (T1)
  // checks — verify-tier runs them regardless. At iteration they only run
  // when explicitly opted in (--with-states / --with-u4), keeping the
  // iteration lane under a minute. --all-states is that opt-in for the full
  // matrix: on its own it used to be accepted and silently ignored.
  const allProfiles = Object.keys(profiles);
  // A wide change (shared component / global CSS) maps to no single profile.
  // With --with-states / --visual that used to select zero profiles and print
  // nothing — the opt-in was accepted and silently ignored (2026-11-22).
  const statesProfiles = options.withStates || options.allStates
    ? (options.allStates || plan.wide ? [...allProfiles] : plan.profiles)
    : [];
  const u4Pages = options.u4 ? u4PagesFor(plan.profiles, plan.wide || sharedUi) : [];
  return {
    files,
    plan,
    cssChanged,
    sharedUi,
    clientChanged,
    i18nChanged,
    u1u3: clientChanged || plan.clientTests.length > 0,
    u2: cssChanged || sharedUi,
    u4Pages,
    statesProfiles: [...new Set(statesProfiles)],
    visualProfiles: options.visual ? (plan.wide ? [...allProfiles] : [...new Set(plan.profiles)]) : [],
    e2eSpecs: options.e2e ? plan.e2e : [],
  };
}

function selftest() {
  const page = buildPlan(['client/src/pages/People.tsx']);
  const reports = buildPlan(['client/src/pages/ReportsTabContent.tsx']);
  const shared = buildPlan(['client/src/components/ui/button.tsx']);
  const i18n = buildPlan(['client/src/i18n/locales/en-US/reports.json']);
  const css = buildPlan(['client/src/pages/People.css']);
  const server = buildPlan(['src/server/api/controllers/PeopleController.ts']);
  const pageOptIn = buildPlan(['client/src/pages/People.tsx'], { withStates: true, u4: true });
  const checks = [
    ['iteration omits states by default', page.statesProfiles.length === 0],
    ['iteration omits U4 by default', page.u4Pages.length === 0],
    ['page maps states when opted in', pageOptIn.statesProfiles.includes('people')],
    ['page needs U1/U3', page.u1u3],
    ['page maps U4 when opted in', pageOptIn.u4Pages.includes('people')],
    ['i18n change detected', i18n.i18nChanged],
    ['page does not need U2', !page.u2],
    ['css needs U2', css.u2],
    ['server maps server tests', server.plan.serverTests.length > 0],
    // Must-select rows: a change that used to select too little, pinned to the
    // oracle that can see the failure.
    ['server code selects real-schema integration tests', server.plan.integrationTests.length > 0],
    ['--all-states alone runs every profile', buildPlan(['client/src/pages/People.tsx'], { allStates: true }).statesProfiles.length === Object.keys(profiles).length],
    ['workload component selects the workbench e2e', buildPlan(['client/src/components/workload/WorkloadGantt.tsx']).plan.e2e.some((spec) => spec.includes('person-workload'))],
    ['page stylesheet classifies through its page', buildPlan(['client/src/pages/Import.css']).plan.profiles.includes('import')],
    // Lane ownership: the Scenarios page maps only scenario-lane specs, and the
    // grouping must keep them out of the main config (which ignores them).
    ['Scenarios page maps onto the scenario lane', buildPlan(['client/src/pages/Scenarios.tsx']).plan.e2e.every((spec) => e2eConfigFor(spec) === 'playwright.scenario.config.ts')],
    ['e2e specs split into runner lanes', groupE2eByLane(['tests/e2e/suites/scenarios/basic-operations.spec.ts', 'tests/e2e/suites/crud/people.spec.ts']).length === 2],
  ];
  // Shared-environment guard: a change spanning both lanes must plan two
  // Playwright runs, and they must land in the serial group (one E2E world:
  // same ports, DB and auth file). Mutation check: pushing lane steps back
  // into browserSteps removes the serial header and fails both assertions.
  const multiLane = 'client/src/pages/PersonWorkload.tsx,client/src/pages/Scenarios.tsx';
  const dry = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--files', multiLane, '--e2e', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
  const dryOutput = `${dry.stdout ?? ''}${dry.stderr ?? ''}`;
  const serialHeader = '── Shared-environment E2E (serial) ──';
  const serialAt = dryOutput.indexOf(serialHeader);
  const serialSection = serialAt >= 0 ? dryOutput.slice(serialAt) : '';
  const parallelSection = serialAt >= 0 ? dryOutput.slice(0, serialAt) : dryOutput;
  checks.push(
    ['multi-lane E2E runs in the serial group', dry.status === 0 && serialSection.includes('playwright.config.ts') && serialSection.includes('playwright.scenario.config.ts')],
    ['multi-lane E2E stays out of the parallel browser group', !parallelSection.includes('E2E mapped specs')],
  );
  // Tooling-coverage guard (2026-11-22 review #2): a verify-tool change must
  // select its registered selftests (shared TOOLING_SELFTESTS registry),
  // unregistered tooling must fail instead of silently passing, and a shared
  // e2e fixture must select consumers — never itself. Mutations: drop a
  // registry entry → its check fails; drop the effectiveChecks guard → the
  // ui-profiles check fails; revert the tests/e2e classifier split → the
  // fixture check fails.
  const dryPlan = (argv) => {
    const result = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--files', argv, '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
    return { status: result.status, output: `${result.stdout ?? ''}${result.stderr ?? ''}` };
  };
  const audit = dryPlan('scripts/lib/ui-state-audit.mjs');
  const visual = dryPlan('scripts/verify-visual.mjs');
  const colorDebt = dryPlan('scripts/lib/color-debt.mjs');
  // Frozen stock (ui-profiles.mjs has no selftest): the plan must still
  // contain a REAL check — the parse step. A script with neither a selftest
  // nor a frozen entry fails even though nothing else is selected for it.
  const frozenTooling = dryPlan('scripts/lib/ui-profiles.mjs');
  const brandNewTooling = dryPlan('scripts/check-brand-new-guard.mjs');
  // …and it must also fail when real work is mixed in (the old guard only
  // failed when the tooling file was the ONLY change, and warned otherwise).
  const launderedTooling = dryPlan('client/src/pages/People.tsx,scripts/check-brand-new-guard.mjs');
  const fixture = dryPlan('tests/e2e/utils/test-data-helpers.ts');
  const scenarioUtils = dryPlan('tests/e2e/helpers/scenario-test-utils.ts');
  checks.push(
    ['ui-state-audit change selects both states-pipeline selftests', audit.status === 0 && audit.output.includes('selftest verify-states.mjs') && audit.output.includes('selftest verify-states-many.mjs')],
    ['verify-visual change selects its selftest', visual.status === 0 && visual.output.includes('selftest verify-visual.mjs')],
    ['color-debt change selects audit-color-debt selftest', colorDebt.status === 0 && colorDebt.output.includes('selftest audit-color-debt.mjs')],
    ['frozen tooling change gets the parse check instead of nothing', frozenTooling.status === 0 && frozenTooling.output.includes('check-script-syntax.mjs --parse scripts/lib/ui-profiles.mjs')],
    ['unregistered tooling change fails instead of silently passing', brandNewTooling.status === 1 && brandNewTooling.output.includes('not frozen stock')],
    ['unregistered tooling fails even when mixed with real work', launderedTooling.status === 1 && launderedTooling.output.includes('not frozen stock')],
    ['shared e2e fixture change warns about e2e specs not run', fixture.status === 0 && fixture.output.includes('e2e spec(s) mapped but NOT run')],
    ['scenario-utils change announces its scenario consumers', scenarioUtils.status === 0 && scenarioUtils.output.includes('8 e2e spec(s) mapped but NOT run')],
    // Per-file coverage (2026-11-22): paths that used to select nothing or throw.
    ['migration change runs the whole integration project and the immutability guard', (() => {
      const plan = dryPlan('src/server/database/migrations/0099_example.ts');
      return plan.status === 0
        && plan.output.includes('jest --config jest.config.cjs --selectProjects server-integration')
        && plan.output.includes('check-migrations-immutable.mjs')
        && plan.output.includes('typecheck')
        && !plan.output.includes('--findRelatedTests src/server/database/migrations');
    })()],
    ['playwright config change runs the collection ledger', dryPlan('playwright.config.ts').output.includes('check-collection.mjs')],
    ['tsconfig.client.json change runs the client typecheck', dryPlan('tsconfig.client.json').output.includes('typecheck:client')],
    ['git hook change runs the shell syntax check', dryPlan('.githooks/pre-commit').output.includes('--sh .githooks/pre-commit')],
    ['root document change selects no check and does not throw', (() => {
      const plan = dryPlan('README.md');
      return plan.status === 0 && !/\[dry-run\]/.test(plan.output);
    })()],
    ['wide change with --with-states / --visual covers every profile', (() => {
      const wide = buildPlan(['client/src/components/ui/button.tsx'], { withStates: true, visual: true });
      return wide.statesProfiles.length === Object.keys(profiles).length && wide.visualProfiles.length === Object.keys(profiles).length;
    })()],
  );
  const fixtureE2e = spawnSync(process.execPath, [fileURLToPath(import.meta.url), '--files', 'tests/e2e/utils/test-data-helpers.ts', '--e2e', '--dry-run'], { cwd: ROOT, encoding: 'utf8' });
  const fixtureE2eOut = `${fixtureE2e.stdout ?? ''}${fixtureE2e.stderr ?? ''}`;
  checks.push(
    ['shared e2e fixture selects consumer specs, not itself', fixtureE2e.status === 0 && !fixtureE2eOut.includes('test-data-helpers.ts --config') && fixtureE2eOut.includes('utilization-report-accuracy.spec.ts')],
  );
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}`);
  return checks.every(([, ok]) => ok);
}

if (has('--selftest')) process.exit(selftest() ? 0 : 1);
if (has('--help')) {
  console.log('verify-affected: --changed | --files a,b [--base ref] [--parallel N] [--visual] [--e2e] [--skip-browser] [--with-states | --all-states] [--with-u4] [--full-invariants] [--dry-run] [--selftest]');
  console.log('  states and U4 are batch-end (T1) checks; pass --with-states (mapped profiles) or --all-states (every profile) to run them here');
  process.exit(0);
}

const explicitFiles = value('--files');
const files = explicitFiles
  ? explicitFiles.split(',').map((file) => file.trim()).filter(Boolean)
  : changedFiles();
if (!files.length) {
  console.log('· no changed files; nothing to verify');
  process.exit(0);
}
// A non-numeric --parallel used to become NaN: Math.min(6, NaN) → NaN →
// Array.from({length: NaN}) started ZERO workers → [].every() → "passed" with
// no check executed (blind review 2026-11-22). Reject anything but a positive
// integer.
const parseParallel = (raw) => {
  const n = Number(raw);
  if (!Number.isInteger(n) || n < 1) throw new Error(`--parallel must be a positive integer, got: ${raw}`);
  return Math.min(6, n);
};
const parallel = parseParallel(value('--parallel') ?? 3);
const dryRun = has('--dry-run');
const plan = buildPlan(files, { visual: has('--visual'), e2e: has('--e2e'), allStates: has('--all-states'), withStates: has('--with-states'), u4: has('--with-u4') });

function run(label, command, args) {
  return new Promise((resolve) => {
    if (dryRun) {
      console.log(`[dry-run] ${path.basename(command)} ${args.join(' ')}`);
      resolve({ label, ok: true, seconds: 0, output: '' });
      return;
    }
    const started = Date.now();
    const child = spawn(command, args, {
      cwd: ROOT,
      env: { ...process.env, PATH: `${path.dirname(process.execPath)}${path.delimiter}${process.env.PATH ?? ''}` },
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    let output = '';
    child.stdout.on('data', (chunk) => { output += chunk; });
    child.stderr.on('data', (chunk) => { output += chunk; });
    child.on('error', (error) => resolve({ label, ok: false, seconds: (Date.now() - started) / 1000, output: `${output}\n${error.message}` }));
    child.on('exit', (code) => resolve({ label, ok: code === 0, seconds: (Date.now() - started) / 1000, output }));
  });
}

async function runGroup(title, steps, options = {}) {
  if (!steps.length) return true;
  console.log(`\n── ${title} ──`);
  const limit = options.parallel ?? parallel;
  const queue = [...steps];
  const results = [];
  const worker = async () => {
    while (queue.length) {
      const step = queue.shift();
      const result = await run(step.label, step.command, step.args);
      results.push(result);
      console.log(`${result.ok ? 'PASS' : 'FAIL'} ${result.label} (${result.seconds.toFixed(1)}s)`);
      if (!result.ok) {
        const lines = result.output.split('\n').filter(Boolean);
        console.log(lines.slice(-40).map((line) => `  ${line}`).join('\n'));
      }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, steps.length) }, () => worker()));
  // Completion-set invariant: every planned step must have produced a result.
  // A worker that died (or a zero-worker pool) used to leave results shorter
  // than steps while every() over the survivors still said "passed".
  if (results.length !== steps.length) {
    console.error(`✗ ${title}: ${results.length}/${steps.length} steps completed — the plan was not fully executed`);
    return false;
  }
  return results.every((result) => result.ok);
}

const staticSteps = [];
const addSelftest = (label, script, args = ['--selftest']) => {
  if (!staticSteps.some((step) => step.label === label)) {
    staticSteps.push({ label, command: process.execPath, args: [script, ...args] });
  }
};
// Verification tooling: ONE shared registry (TOOLING_SELFTESTS in
// scripts/lib/verify-map.mjs) drives both entry points — verify-tier consumes
// the same map, so wiring lives in exactly one place. Unregistered scripts
// code fails the guard below instead of silently passing.
for (const file of files) {
  for (const wiring of toolingSelftestsFor(file)) {
    addSelftest(
      `selftest ${path.basename(wiring.script)}${wiring.args.length ? ` ${wiring.args.join(' ')}` : ''}`,
      wiring.script,
      wiring.args
    );
  }
}
if (files.some((file) => file.endsWith('.css'))) {
  staticSteps.push({ label: 'lint:ui', command: 'npm', args: ['run', 'lint:ui'] });
}
if (plan.clientChanged || plan.plan.clientTests.length) {
  staticSteps.push({ label: 'typecheck:client', command: 'npm', args: ['run', 'typecheck:client'] });
}
if (plan.plan.serverTests.length || plan.plan.integrationTests.length || plan.plan.full) {
  staticSteps.push({ label: 'typecheck:root', command: 'npm', args: ['run', 'typecheck'] });
}
const lintFiles = plan.plan.eslintFiles.filter((file) => /\.(ts|tsx|mjs|cjs)$/.test(file));
if (lintFiles.length) {
  staticSteps.push({ label: 'eslint changed', command: 'npx', args: ['eslint', ...lintFiles] });
}

const testSteps = [];
// Named checks (CHECK_STEPS in verify-map): the classifier selects by name,
// this is the only place that turns a name into a command, so a check cannot
// be selected by the map and dropped by the runner.
const checkStep = (name, extraFiles = []) => {
  const step = CHECK_STEPS[name];
  if (!step) throw new Error(`unknown check "${name}" — add it to CHECK_STEPS in scripts/lib/verify-map.mjs`);
  return {
    label: step.label,
    command: step.command === 'node' ? process.execPath : step.command,
    args: [...step.args, ...extraFiles],
  };
};
const addStep = (bucket, step) => {
  if (!bucket.some((existing) => existing.label === step.label)) bucket.push(step);
};
for (const name of plan.plan.checks) {
  addStep(CHECK_STEPS[name].group === 'test' ? testSteps : staticSteps, checkStep(name));
}
// Tooling and hooks without a selftest still have to parse (no tsconfig
// includes scripts/, eslint ignores *.mjs — this used to be zero checks).
if (plan.plan.parseFiles.length) addStep(staticSteps, checkStep('tooling-syntax', plan.plan.parseFiles));
if (plan.plan.shFiles.length) addStep(staticSteps, checkStep('sh-syntax', plan.plan.shFiles));

if (plan.plan.full) {
  testSteps.push({ label: 'Jest full', command: 'npx', args: ['jest', '--config', 'jest.config.cjs', '--runInBand'] });
} else {
  const relation = (project, list, label) => {
    const present = list.filter((file) => /\.(ts|tsx|js|jsx|mjs|cjs)$/.test(file) && (file.startsWith('client/') || file.startsWith('src/') || file.startsWith('shared/') || file.startsWith('tests/')));
    if (!present.length) return;
    // --passWithNoTests: "this file has no test in THIS project" is a fact,
    // not a failure — without it Jest exits 1 and the whole lane went red for
    // any file a project does not cover (migrations were red every time).
    testSteps.push({ label, command: 'npx', args: ['jest', '--config', 'jest.config.cjs', '--selectProjects', project, '--findRelatedTests', ...present, '--runInBand', '--passWithNoTests'] });
  };
  relation('client', plan.plan.clientTests, 'Jest related client');
  relation('server-unit', plan.plan.serverTests, 'Jest related server-unit');
  relation('server-integration', plan.plan.integrationTests, 'Jest related server-integration');
}
if (plan.i18nChanged) {
  const i18nTest = 'client/src/i18n/__tests__/i18n.test.ts';
  if (fs.existsSync(path.join(ROOT, i18nTest))) {
    testSteps.push({ label: 'Jest i18n locale parity', command: 'npx', args: ['jest', '--config', 'jest.config.cjs', '--selectProjects', 'client', '--runTestsByPath', i18nTest, '--runInBand'] });
  }
}

const browserSteps = [];
// Shared-environment E2E: the main and scenario configs both own the same E2E
// world (backend 3111 / frontend 3122, one DB, one auth file). Two Playwright
// invocations must never overlap: the second reuses the first's webServer, both
// run globalSetup against the same DB, and the owner's teardown can reap the
// servers while the other run is still executing. Independent browser checks
// (U1/U3, states, visual) stay in the parallel group; lane steps run serially
// after it.
const serialBrowserSteps = [];
if (!has('--skip-browser') && plan.u1u3) {
  const invariantArgs = ['scripts/verify-invariants.mjs', '--id', 'U1,U3', '--files', files.join(','), '--allow-empty'];
  // Iteration default: 1366/en-US (longest labels, strictest width). T1 still
  // runs the full 1366/1600 × zh/en matrix; opt in here with --full-invariants.
  if (!has('--full-invariants')) invariantArgs.push('--viewports', '1366x768', '--lang', 'en-US');
  browserSteps.push({ label: 'U1/U3 changed routes', command: process.execPath, args: invariantArgs });
}
if (!has('--skip-browser') && plan.u2) {
  browserSteps.push({ label: 'U2 CSS isolation strict', command: process.execPath, args: ['scripts/verify-css-isolation.mjs', '--all', '--strict'] });
}
if (!has('--skip-browser') && plan.statesProfiles.length) {
  browserSteps.push({
    label: `states (${plan.statesProfiles.length} profiles)`,
    command: process.execPath,
    args: ['scripts/verify-states-many.mjs', '--profiles', plan.statesProfiles.join(','), '--parallel', String(Math.min(3, plan.statesProfiles.length))],
  });
}
if (!has('--skip-browser') && plan.u4Pages.length) {
  browserSteps.push({
    label: `U4 state matrix (${plan.u4Pages.join(',')})`,
    command: process.execPath,
    args: ['scripts/verify-state-completeness.mjs', '--pages', plan.u4Pages.join(','), '--states', 'loading,empty,error,forbidden', '--strict'],
  });
}
if (!has('--skip-browser') && plan.visualProfiles.length) {
  for (const profile of plan.visualProfiles) {
    browserSteps.push({ label: `visual ${profile}`, command: process.execPath, args: ['scripts/verify-visual.mjs', '--profile', profile] });
  }
}
if (!has('--skip-browser') && plan.e2eSpecs.length) {
  // Dispatch follows lane ownership: a single main-config call would answer
  // "No tests found" for any spec under suites/scenarios/. These go to the
  // serial group (shared E2E world), never the parallel browser pool.
  for (const lane of groupE2eByLane(plan.e2eSpecs)) {
    serialBrowserSteps.push({ label: `E2E mapped specs → ${path.basename(lane.config)}`, command: 'npx', args: ['playwright', 'test', ...lane.specs, '--config', lane.config, '--retries=1'] });
  }
}

console.log(`changed files (${files.length}); client=${plan.plan.clientTests.length} server=${plan.plan.serverTests.length} profiles=${plan.statesProfiles.length} u4=${plan.u4Pages.length}${plan.plan.wide ? ' wide' : ''}`);
for (const reason of plan.plan.reasons) {
  if (reason.startsWith('⚠')) console.log(reason);
}
if (!has('--e2e') && plan.plan.e2e.length) {
  console.log(`· ${plan.plan.e2e.length} e2e spec(s) mapped but NOT run — pass --e2e to include them`);
}

// Verification-tooling guard (review 2026-11-22 #2): EVERY scripts code file
// counts as tooling — the old name-prefix regex let e.g. lib/color-debt.mjs
// pass with zero real checks (eslint ignores **/*.mjs, so "eslint PASS" was an
// ignored-file warning). Registered → selftests ran above. Frozen stock → the
// parse step above is its real check. Anything else fails, even when other
// checks were selected: "mixed with real work" must not launder a blind spot.
const toolingFiles = files.filter((file) => isVerificationTooling(file));
const unregistered = toolingFiles.filter(
  (file) => toolingSelftestsFor(file).length === 0 && !toolingFrozenReason(file)
);
if (unregistered.length) {
  console.error(`✗ verification tooling changed without a selftest and is not frozen stock: ${unregistered.join(', ')}`);
  console.error('  register a selftest in TOOLING_SELFTESTS (scripts/lib/verify-map.mjs), or add the file to scripts/lib/tooling-frozen.json with a reason.');
  process.exit(1);
}
const frozenFiles = toolingFiles.filter((file) => toolingSelftestsFor(file).length === 0);
if (frozenFiles.length) {
  console.log(`· frozen tooling without a selftest (parse check only): ${frozenFiles.join(', ')}`);
}
const effectiveChecks =
  staticSteps.filter((step) => step.label !== 'eslint changed').length +
  testSteps.length + browserSteps.length + serialBrowserSteps.length;
if (toolingFiles.length && effectiveChecks === 0) {
  console.error(`✗ verification tooling changed but no check was selected: ${toolingFiles.join(', ')}`);
  console.error('  register a selftest in TOOLING_SELFTESTS (scripts/lib/verify-map.mjs) or verify the change manually.');
  process.exit(1);
}

if (!(await runGroup('Static / type / lint', staticSteps))) process.exit(1);
if (!(await runGroup('Targeted tests', testSteps))) process.exit(1);
if (!(await runGroup('Affected browser checks', browserSteps))) process.exit(1);
if (!(await runGroup('Shared-environment E2E (serial)', serialBrowserSteps, { parallel: 1 }))) process.exit(1);
// "Passed" must mean something ran. A documents-only or artifacts-only change
// legitimately selects no check — say that, instead of printing a pass for a
// plan that executed zero steps.
if (!staticSteps.length && !testSteps.length && !browserSteps.length && !serialBrowserSteps.length) {
  const why = plan.plan.reasons.filter((reason) => !reasonsArePaths(reason));
  console.log(`\n· no check applies to these files — nothing was verified (${why.join('; ') || 'no reason recorded'})`);
} else {
  console.log('\n✓ verify:affected passed');
}
function reasonsArePaths(reason) {
  return reason.includes('/') || /\.(md|json|txt|lock|toml|ya?ml)$/.test(reason);
}
