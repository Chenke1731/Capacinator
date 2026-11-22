#!/usr/bin/env node
/**
 * Change-aware verification orchestrator (I19c).
 *
 *   node scripts/verify-tier.mjs --tier t0 [--base origin/main] [--files a,b] [--dry-run]
 *   node scripts/verify-tier.mjs --tier t1
 *   node scripts/verify-tier.mjs --tier t2 [--dry-run]
 *   node scripts/verify-tier.mjs --self-test
 *
 * T0 = fast iteration (typecheck + eslint changed + related Jest + at most 2 states profiles)
 * T1 = batch end (T0 + full states for affected profiles + cache keys + mapped E2E
 *      + related server-integration for server code)
 * T2 = milestone (unconditional full run: doctor/lint/typecheck/Jest/collection/
 *      redline/colors/states/visual/E2E — never derived from the working tree)
 *
 * Exit codes: 0 = pass/printed plan, 1 = a command failed, 2 = cannot cover the
 * change at this tier (e.g. wide UI change at T0) or no tools.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyFiles, selfTest, u4PagesFor, groupE2eByLane } from './lib/verify-map.mjs';
import { profiles } from './lib/ui-profiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const has = (name) => args.includes(name);
const value = (name) => {
  const i = args.indexOf(name);
  return i >= 0 ? args[i + 1] : undefined;
};
const dryRun = has('--dry-run');
const tier = (value('--tier') ?? 't0').toLowerCase();
const base = value('--base');

function gitLines(gitArgs) {
  const r = spawnSync('git', gitArgs, { cwd: ROOT, encoding: 'utf8' });
  if (r.status !== 0) return [];
  return r.stdout.split('\n').map((s) => s.trim()).filter(Boolean);
}

function collectChangedFiles() {
  const explicit = value('--files');
  if (explicit) return explicit.split(',').map((s) => s.trim()).filter(Boolean);
  const set = new Set();
  if (base) gitLines(['diff', '--name-only', `${base}...HEAD`]).forEach((f) => set.add(f));
  gitLines(['diff', '--name-only']).forEach((f) => set.add(f));
  gitLines(['diff', '--cached', '--name-only']).forEach((f) => set.add(f));
  gitLines(['ls-files', '--others', '--exclude-standard']).forEach((f) => set.add(f));
  return [...set].sort();
}

const existing = (files) => files.filter((f) => fs.existsSync(path.join(ROOT, f)));

// T2 is the milestone gate: every step is a full run and none of them reads the
// changed-file set. Until 2026-11-21 the clean-tree short-circuit sat in front
// of this branch, so "commit → clean tree → verify:t2" printed "nothing to
// verify" and exited 0 without running a single step.
const T2_STEPS = [
  ['doctor', 'Environment doctor', 'node', ['scripts/verify-doctor.mjs']],
  ['lint', 'Lint', 'npm', ['run', 'lint']],
  ['typecheck', 'Typecheck (root)', 'npm', ['run', 'typecheck']],
  ['typecheck', 'Typecheck (client budget)', 'node', ['scripts/client-typecheck-budget.mjs']],
  ['typecheck', 'Typecheck (spec budget)', 'node', ['scripts/spec-typecheck-budget.mjs']],
  ['jest', 'Jest (all projects)', 'npx', ['jest', '--config', 'jest.config.cjs']],
  ['collection', 'E2E collection ledger', 'node', ['scripts/check-collection.mjs']],
  ['redline', 'Redline annotations', 'node', ['scripts/check-redline-annotations.mjs']],
  ['colors', 'Color inventory (verify:colors)', 'npm', ['run', 'verify:colors']],
  ['states', 'States matrix (all profiles)', 'node', ['scripts/verify-states-many.mjs', '--profiles', Object.keys(profiles).join(','), '--parallel', '3']],
  ['visual', 'Visual matrix (4 shards)', 'npm', ['run', 'verify:visual:shards', '--', '--shards', '4']],
  ['e2e', 'Playwright main', 'npx', ['playwright', 'test', '--config', 'playwright.config.ts']],
  ['e2e', 'Playwright scenarios', 'npx', ['playwright', 'test', '--config', 'playwright.scenario.config.ts']],
];
// Families the milestone rule names (states 全量 + visual + jest + verify:colors
// + E2E, plus the lint/typecheck preamble). The manifest may add more, never fewer.
const T2_RULE_FAMILIES = ['lint', 'typecheck', 'jest', 'colors', 'states', 'visual', 'e2e'];

// Only the change-derived tiers may short-circuit on a clean tree.
const nothingToVerify = (tier, changedCount) => changedCount === 0 && tier !== 't2';

function runT2() {
  if (base || value('--files')) console.log('note: T2 ignores --base/--files — a milestone run is unconditional');
  for (const [, label, cmd, cmdArgs] of T2_STEPS) {
    if (!run(label, cmd, cmdArgs)) return 1;
  }
  console.log(`\n✓ verify:t2 passed${dryRun ? ' (dry-run)' : ''}`);
  return 0;
}

function tierSelfTest() {
  const families = T2_STEPS.map(([family]) => family);
  const checks = [
    ['T2 runs on a clean tree', !nothingToVerify('t2', 0)],
    ['T0/T1 skip a clean tree', nothingToVerify('t0', 0) && nothingToVerify('t1', 0)],
    ['T0/T1 run when files changed', !nothingToVerify('t0', 1) && !nothingToVerify('t1', 2)],
    ['T2 manifest covers every family the rule names', T2_RULE_FAMILIES.every((family) => families.includes(family))],
  ];
  for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}`);
  return checks.every(([, ok]) => ok);
}

function run(label, cmd, cmdArgs) {
  console.log(`\n── ${label} ──`);
  if (dryRun) {
    console.log(`[dry-run] ${cmd} ${cmdArgs.join(' ')}`);
    return true;
  }
  const started = Date.now();
  const r = spawnSync(cmd, cmdArgs, { cwd: ROOT, stdio: 'inherit' });
  const secs = ((Date.now() - started) / 1000).toFixed(1);
  if (r.status !== 0) {
    console.error(`✗ ${label} failed (exit ${r.status}, ${secs}s)`);
    return false;
  }
  console.log(`✓ ${label} (${secs}s)`);
  return true;
}

function main() {
  if (has('--self-test')) {
    try {
      selfTest();
    } catch (error) {
      console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
      return 1;
    }
    return tierSelfTest() ? 0 : 1;
  }
  if (!['t0', 't1', 't2'].includes(tier)) {
    console.error(`✗ unknown tier: ${tier} (expected t0|t1|t2)`);
    return 2;
  }

  if (tier === 't2') return runT2();

  const changed = collectChangedFiles();
  if (nothingToVerify(tier, changed.length)) {
    console.log('· no changed files; nothing to verify');
    return 0;
  }

  let plan;
  try {
    plan = classifyFiles(changed);
  } catch (error) {
    console.error(`✗ ${error instanceof Error ? error.message : String(error)}`);
    return 2;
  }

  console.log(`changed files (${changed.length}):`);
  for (const file of changed) console.log(`  ${file}`);
  console.log(`mapped: client=${plan.clientTests.length} server=${plan.serverTests.length} integration=${plan.integrationTests.length} profiles=${plan.profiles.length} e2e=${plan.e2e.length}${plan.wide ? ' wide' : ''}${plan.full ? ' full' : ''}`);

  if (tier === 't0' && (plan.wide || plan.full)) {
    console.error('✗ T0 cannot cover a wide UI change or dependency-manifest change. Run `verify:t1`.');
    return 2;
  }

  // T0/T1 common: environment preflight.
  if (!run('verify:doctor', 'node', ['scripts/verify-doctor.mjs'])) return 1;

  // Typechecks.
  if (plan.serverTests.length || plan.integrationTests.length) {
    if (!run('Typecheck (root)', 'npm', ['run', 'typecheck'])) return 1;
  }
  if (plan.clientTests.length) {
    if (!run('Typecheck (client budget)', 'node', ['scripts/client-typecheck-budget.mjs'])) return 1;
  }
  if (plan.e2e.length) {
    if (!run('Typecheck (spec budget)', 'node', ['scripts/spec-typecheck-budget.mjs'])) return 1;
  }

  // Changed-file ESLint (pre-commit does not run lint).
  const lintFiles = existing(plan.eslintFiles).filter((f) => /\.(ts|tsx|mjs|cjs)$/.test(f));
  if (lintFiles.length) {
    if (!run('ESLint (changed files)', 'npx', ['eslint', ...lintFiles])) return 1;
  }

  // Verification tooling (2026-11-22 review): mirror verify-affected's wiring
  // so a tooling change selects its selftests at batch end too. Tooling with
  // no wired selftest fails loudly instead of skipping silently.
  const infraChanged = changed.filter((f) =>
    /^scripts\/(verify-[\w-]+\.(mjs|ts)|lib\/(ui-[\w-]+\.(mjs|ts)|verify-[\w-]+\.(mjs|ts)|invariants\/.*))$/.test(f)
  );
  const toolingSteps = [];
  const pushTooling = (label, script, args = ['--selftest']) => {
    if (!toolingSteps.some((step) => step.label === label)) toolingSteps.push({ label, script, args });
  };
  for (const file of infraChanged) {
    if (file === 'scripts/verify-affected.mjs') pushTooling('selftest verify-affected', 'scripts/verify-affected.mjs');
    else if (file === 'scripts/verify-states-many.mjs') pushTooling('selftest verify-states-many', 'scripts/verify-states-many.mjs');
    else if (file === 'scripts/verify-invariants.mjs') pushTooling('selftest verify-invariants', 'scripts/verify-invariants.mjs');
    else if (file === 'scripts/verify-css-isolation.mjs') pushTooling('selftest verify-css-isolation', 'scripts/verify-css-isolation.mjs');
    else if (file === 'scripts/verify-state-completeness.mjs') pushTooling('selftest verify-state-completeness', 'scripts/verify-state-completeness.mjs');
    else if (file === 'scripts/lib/ui-state-audit.mjs') {
      pushTooling('selftest verify-states (projects pipeline)', 'scripts/verify-states.mjs');
      pushTooling('selftest verify-states-many (profile pipeline)', 'scripts/verify-states-many.mjs');
    } else if (file === 'scripts/verify-visual.mjs') pushTooling('selftest verify-visual', 'scripts/verify-visual.mjs');
    else if (file === 'scripts/lib/verify-map.mjs' || file === 'scripts/verify-tier.mjs') {
      pushTooling('selftest verify-tier/map', 'scripts/verify-tier.mjs', ['--self-test']);
    } else if (file.startsWith('scripts/lib/invariants/')) {
      pushTooling('selftest verify-invariants', 'scripts/verify-invariants.mjs');
      pushTooling('selftest verify-css-isolation', 'scripts/verify-css-isolation.mjs');
    }
  }
  const TOOLING_WIRED = (file) =>
    file === 'scripts/verify-affected.mjs' ||
    file === 'scripts/verify-states-many.mjs' ||
    file === 'scripts/verify-invariants.mjs' ||
    file === 'scripts/verify-css-isolation.mjs' ||
    file === 'scripts/verify-state-completeness.mjs' ||
    file === 'scripts/lib/ui-state-audit.mjs' ||
    file === 'scripts/verify-visual.mjs' ||
    file === 'scripts/lib/verify-map.mjs' ||
    file === 'scripts/verify-tier.mjs' ||
    file.startsWith('scripts/lib/invariants/');
  const unwiredTooling = infraChanged.filter((file) => !TOOLING_WIRED(file));
  if (infraChanged.length && !toolingSteps.length) {
    console.error(`✗ verification tooling changed but no check was selected: ${infraChanged.join(', ')}`);
    console.error('  wire a selftest in scripts/verify-tier.mjs (tooling block) or run the checks manually.');
    return 1;
  }
  if (unwiredTooling.length) {
    console.log(`⚠ changed verify tooling has no selftest wiring (run its checks manually): ${unwiredTooling.join(', ')}`);
  }
  for (const step of toolingSteps) {
    if (!run(step.label, 'node', [step.script, ...step.args])) return 1;
  }

  // Related Jest tests, split by project.
  const jest = (project, files, label) => {
    const present = existing(files);
    if (!present.length) return true;
    return run(label, 'npx', ['jest', '--config', 'jest.config.cjs', '--selectProjects', project, '--findRelatedTests', ...present]);
  };
  if (plan.full) {
    if (!run('Jest (all projects; dependency manifest changed)', 'npx', ['jest', '--config', 'jest.config.cjs'])) return 1;
  } else {
    if (!jest('client', plan.clientTests, 'Jest related (client)')) return 1;
    if (!jest('server-unit', plan.serverTests, 'Jest related (server-unit)')) return 1;
    if (!jest('server-integration', plan.integrationTests, 'Jest related (server-integration)')) return 1;
  }

  // CSS/static guards.
  if (changed.some((f) => f.endsWith('.css'))) {
    if (!run('UI CSS guards', 'npm', ['run', 'lint:ui'])) return 1;
  }
  if (plan.clientTests.length) {
    if (!run('Cache-key pairing', 'node', ['scripts/verify-cache-keys.mjs'])) return 1;
  }
  if (changed.some((f) => f.startsWith('migrations/'))) {
    if (!run('Migration immutability', 'node', ['scripts/check-migrations-immutable.mjs'])) return 1;
  }

  // States profiles.
  const profileNames = plan.wide ? Object.keys(profiles) : plan.profiles;
  if (tier === 't0') {
    if (profileNames.length > 2) {
      console.error(`✗ T0 covers at most 2 states profiles; this change maps ${profileNames.length}. Run \`verify:t1\`.`);
      return 2;
    }
    for (const profile of profileNames) {
      if (!run(`verify-states --quick (${profile})`, 'node', ['scripts/verify-states.mjs', '--profile', profile, '--quick'])) return 1;
    }
  } else if (profileNames.length) {
    if (!run('verify-states (parallel)', 'node', ['scripts/verify-states-many.mjs', '--profiles', profileNames.join(','), '--parallel', '3'])) return 1;
  }

  // T1 UI invariants: changed routes only; full matrix stays at T2/nightly.
  // The file scope is passed through — `--changed` would re-read the working
  // tree and silently drop a `--base`/`--files` scope (or resolve nothing on a
  // clean tree and throw).
  if (tier === 't1' && plan.clientTests.length) {
    const clientFiles = existing(plan.clientTests);
    if (clientFiles.length) {
      if (!run('UI invariants (U1 text fit + U3 actions, changed routes)', 'node', ['scripts/verify-invariants.mjs', '--id', 'U1,U3', '--files', clientFiles.join(','), '--allow-empty'])) return 1;
    } else {
      console.log('· U1/U3 skipped: no changed client file remains on disk');
    }
  }
  const u4Pages = tier === 't1' ? u4PagesFor(plan.profiles, plan.wide) : [];
  if (u4Pages.length) {
    if (!run(`U4 state matrix (${u4Pages.join(',')})`, 'node', ['scripts/verify-state-completeness.mjs', '--pages', u4Pages.join(','), '--states', 'loading,empty,error,forbidden', '--strict'])) return 1;
  }
  const cssSurfaceChanged = changed.some((file) =>
    file.endsWith('.css') ||
    file.startsWith('client/src/components/ui/') ||
    file === 'client/src/index.css' ||
    file === 'client/src/App.css'
  );
  if (tier === 't1' && cssSurfaceChanged) {
    if (!run('CSS isolation census (strict)', 'node', ['scripts/verify-css-isolation.mjs', '--all', '--strict'])) return 1;
  }

  // T1 E2E (mapped specs only). Dispatch follows lane ownership: the main
  // config ignores suites/scenarios/** and the scenario config is their sole
  // runner, so a single-config call would answer "No tests found".
  if (tier === 't1' && plan.e2e.length) {
    const specs = existing(plan.e2e);
    for (const lane of groupE2eByLane(specs)) {
      if (!run(`Playwright (mapped specs → ${path.basename(lane.config)})`, 'npx', ['playwright', 'test', ...lane.specs, '--config', lane.config, '--retries=1'])) return 1;
    }
  }

  console.log(`\n✓ verify:${tier} passed${dryRun ? ' (dry-run)' : ''}`);
  return 0;
}

process.exit(main());
