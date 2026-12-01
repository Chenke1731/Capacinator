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
 * T2 = milestone (unconditional full run: doctor/lint/typecheck (root, production,
 *      client and spec budgets)/Jest/collection/redline/colors/states/visual/
 *      U2/U4/E2E — never derived from the working tree)
 *
 * Exit codes: 0 = pass/printed plan, 1 = a command failed, 2 = cannot cover the
 * change at this tier (e.g. wide UI change at T0) or no tools.
 */
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { classifyFiles, selfTest, u4PagesFor, groupE2eByLane, toolingSelftestsFor, toolingFrozenReason, isVerificationTooling, CHECK_STEPS, U4_PAGE_IDS } from './lib/verify-map.mjs';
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
  // strict:false differs from the root config (2026-10-16: a narrowing that
  // passed the root check broke `npm run build`). pre-commit ran it; T2 did not.
  ['typecheck', 'Typecheck (production config)', 'npx', ['tsc', '-p', 'tsconfig.production.json', '--noEmit']],
  ['typecheck', 'Typecheck (client budget)', 'node', ['scripts/client-typecheck-budget.mjs']],
  ['typecheck', 'Typecheck (spec budget)', 'node', ['scripts/spec-typecheck-budget.mjs']],
  ['jest', 'Jest (all projects)', 'npx', ['jest', '--config', 'jest.config.cjs']],
  ['collection', 'E2E collection ledger', 'node', ['scripts/check-collection.mjs']],
  // 交付声明闸（2026-11-29）：里程碑档核对每条待验收声明与其源内容戳
  ['claims', 'Delivery claims', 'node', ['scripts/check-delivery-claims.mjs']],
  ['redline', 'Redline annotations', 'node', ['scripts/check-redline-annotations.mjs']],
  ['colors', 'Color inventory (verify:colors)', 'npm', ['run', 'verify:colors']],
  ['states', 'States matrix (all profiles)', 'node', ['scripts/verify-states-many.mjs', '--profiles', Object.keys(profiles).join(','), '--parallel', '3']],
  ['visual', 'Visual matrix (4 shards)', 'npm', ['run', 'verify:visual:shards', '--', '--shards', '4']],
  // U2/U4 ran at T1 only when a change touched their surface, so a milestone
  // could pass without them (blind review 2026-11-22, G). Measured 2026-11-22:
  // U2 strict 82s, U4 all pages 36s — both green on the current tree.
  ['u2', 'U2 CSS isolation (strict)', 'node', ['scripts/verify-css-isolation.mjs', '--all', '--strict']],
  ['u4', 'U4 state matrix (all pages)', 'node', ['scripts/verify-state-completeness.mjs', '--pages', U4_PAGE_IDS.join(','), '--states', 'loading,empty,error,forbidden', '--strict']],
  // I30 (2026-11-24): the control box is measured at a 16px AND a 20px root font
  // size. Every default-size check (states, visual, U1) is blind to text that only
  // clips when the browser's default font size is larger. ~33s for 29 jobs.
  ['control-box', 'Control box at 16px / 20px (text fits, rows equal, focus band, mouse/keyboard frame)', 'node', ['scripts/check-control-box.mjs']],
  // I33 (2026-11-24): whether a dialog's footer buttons are reachable depends on viewport x
  // font size x content height. No default-size check opens the dialogs that get tall.
  // ~65s for 14 dialogs x 3 conditions.
  ['dialog-footers', 'Dialog footers reachable (16 dialogs x 3 viewport/font conditions)', 'node', ['scripts/check-dialog-footers.mjs']],
  ['e2e', 'Conditional assertions (E2E specs)', 'node', ['scripts/check-conditional-assert.mjs']],
  ['e2e', 'Playwright main', 'npx', ['playwright', 'test', '--config', 'playwright.config.ts']],
  ['e2e', 'Playwright scenarios', 'npx', ['playwright', 'test', '--config', 'playwright.scenario.config.ts']],
];
// Families the milestone rule names (states 全量 + visual + jest + verify:colors
// + U2 + U4 + E2E, plus the lint/typecheck preamble). The manifest may add
// more, never fewer.
const T2_RULE_FAMILIES = ['lint', 'typecheck', 'jest', 'colors', 'states', 'visual', 'u2', 'u4', 'e2e'];

// Only the change-derived tiers may short-circuit on a clean tree.
const nothingToVerify = (tier, changedCount) => changedCount === 0 && tier !== 't2';

/** Files that decide whether a dialog's footer can scroll out of reach (I33). */
const DIALOG_PRIMITIVES = new Set([
  'client/src/components/ui/dialog.tsx',
  'client/src/components/ui/dialog.css',
  'client/src/components/forms/ModalFormLayout.tsx',
]);
/** 渲染 DialogContent 的组件从源码里读（不手维护清单——新弹窗不会漏）。 */
function dialogSurfaceChanged(changed) {
  if (changed.some((file) => DIALOG_PRIMITIVES.has(file))) return true;
  const walk = (dir) => {
    for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/__tests__|node_modules/.test(e.name) && walk(p)) return true; }
      else if (p.endsWith('.tsx') && fs.readFileSync(path.join(ROOT, p), 'utf8').includes('<DialogContent') && changed.includes(p)) return true;
    }
    return false;
  };
  return walk('client/src');
}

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
    ['T2 re-checks the conditional-assertion baseline before running E2E', T2_STEPS.some(([, , , cmdArgs]) => cmdArgs.includes('scripts/check-conditional-assert.mjs'))],
    ['T2 compiles the production config', T2_STEPS.some(([, , cmd, cmdArgs]) => cmd === 'npx' && cmdArgs.includes('tsconfig.production.json'))],
    // A typo in the manifest used to surface only when that step ran — at
    // minute 25 of a milestone. Every node script must exist before T2 starts.
    ['every T2 node script exists', T2_STEPS.filter(([, , cmd]) => cmd === 'node').every(([, , , cmdArgs]) => fs.existsSync(path.join(ROOT, cmdArgs[0])))],
    // I30: the 125% font tier must be in the milestone manifest — left out, "font
    // size larger than default" has no runtime check anywhere but a manual run.
    ['T2 measures the control box at 16px and 20px', T2_STEPS.some(([, , , cmdArgs]) => cmdArgs.includes('scripts/check-control-box.mjs'))],
    ['T2 checks that dialog footers stay reachable', T2_STEPS.some(([, , , cmdArgs]) => cmdArgs.includes('scripts/check-dialog-footers.mjs'))],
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
  for (const reason of plan.reasons) {
    if (reason.startsWith('⚠')) console.log(reason);
  }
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

  // Verification tooling: ONE shared registry (TOOLING_SELFTESTS in
  // scripts/lib/verify-map.mjs) drives both entry points — verify-affected
  // consumes the same map. Registered → selftests. Frozen stock
  // (scripts/lib/tooling-frozen.json) → the parse step is its real check.
  // Anything else fails even when other checks were selected; eslint is not
  // evidence (it ignores **/*.mjs) and no tsconfig includes scripts/.
  const toolingFiles = changed.filter((file) => isVerificationTooling(file));
  const toolingSteps = [];
  const seenToolingLabels = new Set();
  for (const file of toolingFiles) {
    for (const wiring of toolingSelftestsFor(file)) {
      const label = `selftest ${path.basename(wiring.script)}${wiring.args.length ? ` ${wiring.args.join(' ')}` : ''}`;
      if (!seenToolingLabels.has(label)) {
        seenToolingLabels.add(label);
        toolingSteps.push({ label, script: wiring.script, args: wiring.args });
      }
    }
  }
  const unregisteredTooling = toolingFiles.filter(
    (file) => toolingSelftestsFor(file).length === 0 && !toolingFrozenReason(file)
  );
  if (unregisteredTooling.length) {
    console.error(`✗ verification tooling changed without a selftest and is not frozen stock: ${unregisteredTooling.join(', ')}`);
    console.error('  register a selftest in TOOLING_SELFTESTS (scripts/lib/verify-map.mjs), or add the file to scripts/lib/tooling-frozen.json with a reason.');
    return 1;
  }
  const frozenToolingFiles = toolingFiles.filter((file) => toolingSelftestsFor(file).length === 0);
  if (frozenToolingFiles.length) {
    console.log(`· frozen tooling without a selftest (parse check only): ${frozenToolingFiles.join(', ')}`);
  }
  for (const step of toolingSteps) {
    if (!run(step.label, 'node', [step.script, ...step.args])) return 1;
  }
  // Syntax for tooling and hooks that have no selftest, and every named
  // check the classifier selected (CHECK_STEPS — the same table verify-affected
  // consumes, so a mapped check cannot be dropped by one of the two runners).
  if (plan.parseFiles.length) {
    if (!run('Tooling syntax', 'node', ['scripts/check-script-syntax.mjs', '--parse', ...plan.parseFiles])) return 1;
  }
  if (plan.shFiles.length) {
    if (!run('Shell syntax', 'node', ['scripts/check-script-syntax.mjs', '--sh', ...plan.shFiles])) return 1;
  }
  for (const name of plan.checks) {
    const step = CHECK_STEPS[name];
    if (!step) {
      console.error(`✗ unknown check "${name}" — add it to CHECK_STEPS in scripts/lib/verify-map.mjs`);
      return 1;
    }
    if (!run(step.label, step.command, step.args)) return 1;
  }

  // Related Jest tests, split by project.
  const jest = (project, files, label) => {
    const present = existing(files);
    if (!present.length) return true;
    // --passWithNoTests: "no test in THIS project relates to the file" is a
    // fact, not a failure — Jest otherwise exits 1 and the tier went red.
    return run(label, 'npx', ['jest', '--config', 'jest.config.cjs', '--selectProjects', project, '--findRelatedTests', ...present, '--passWithNoTests']);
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
    // I30: same trigger as the census below — any stylesheet or shared UI file. The
    // default-font-size states matrix cannot see clipping that only appears when the
    // browser's default font size is larger. Not run at T0 on purpose (~33s).
    if (!run('Control box at 16px / 20px (I30)', 'node', ['scripts/check-control-box.mjs'])) return 1;
    if (!run('CSS isolation census (strict)', 'node', ['scripts/verify-css-isolation.mjs', '--all', '--strict'])) return 1;
  }
  // I33: the dialog footer contract. Runs when the shared dialog primitive, the shared form
  // layout, or any component that renders a DialogContent changed (the list of dialog files
  // is read from the source, not maintained by hand). ~65s; not at T0.
  if (tier === 't1' && dialogSurfaceChanged(changed)) {
    if (!run('Dialog footers reachable (I33)', 'node', ['scripts/check-dialog-footers.mjs'])) return 1;
  }

  // T1 E2E (mapped specs only). Dispatch follows lane ownership: the main
  // config ignores suites/scenarios/** and the scenario config is their sole
  // runner, so a single-config call would answer "No tests found".
  if (tier === 't1' && plan.e2e.length) {
    // (The conditional-assertion guard for these specs already ran above as a
    // named check — a spec whose assertions became conditional must not be
    // laundered by a green Playwright run.)
    const specs = existing(plan.e2e);
    for (const lane of groupE2eByLane(specs)) {
      if (!run(`Playwright (mapped specs → ${path.basename(lane.config)})`, 'npx', ['playwright', 'test', ...lane.specs, '--config', lane.config, '--retries=1'])) return 1;
    }
  }

  console.log(`\n✓ verify:${tier} passed${dryRun ? ' (dry-run)' : ''}`);
  return 0;
}

process.exit(main());
