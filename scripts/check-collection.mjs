// Collection guard (design §5.1): per-config EXACT counts + archived-zero.
// Drift in EITHER direction is red — a minimum-only floor would have blessed
// the archived zombies (anchored at zombie-inclusive 76); exact anchoring is
// what exposes them. "0 tests green" and "zombie resurrection" both die here.
//
// --staged (2026-11-22): materialize the INDEX into a temp dir and count there.
// Pre-commit used to count the working tree, so another session's uncommitted
// spec rewrite could block (or bless) a commit that did not contain it. A
// commit must be judged on its own content; the temp tree has the staged specs
// and the staged floor together.
import { execSync, execFileSync } from 'node:child_process';
import {
  copyFileSync,
  existsSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const staged = process.argv.includes('--staged');
let stagedDir = null;

function cleanupStaged() {
  if (!stagedDir) return;
  const dir = stagedDir;
  stagedDir = null;
  try {
    rmSync(path.join(dir, 'node_modules'), { force: true });
  } catch {
    // link already gone
  }
  rmSync(dir, { recursive: true, force: true });
}
process.on('exit', cleanupStaged);
process.on('SIGINT', () => { cleanupStaged(); process.exit(130); });
process.on('SIGTERM', () => { cleanupStaged(); process.exit(143); });

/** Materialize the git index (staged content) into a temp dir. */
export function materializeIndex(repoRoot = process.cwd()) {
  const dir = mkdtempSync(path.join(os.tmpdir(), 'cap-collection-'));
  execFileSync('git', ['-C', repoRoot, 'checkout-index', '-a', `--prefix=${dir}${path.sep}`], {
    stdio: 'pipe',
  });
  const nodeModules = path.join(repoRoot, 'node_modules');
  if (existsSync(nodeModules)) {
    symlinkSync(nodeModules, path.join(dir, 'node_modules'), process.platform === 'win32' ? 'junction' : 'dir');
  }
  // dotenv files are gitignored test templates; --list only reads config, but
  // keep them so a config that loads one does not behave differently.
  for (const name of ['.env.e2e', '.env.test', '.env.development', '.env.local']) {
    const from = path.join(repoRoot, name);
    if (existsSync(from)) copyFileSync(from, path.join(dir, name));
  }
  return dir;
}

function selftest() {
  const repo = mkdtempSync(path.join(os.tmpdir(), 'cap-collection-selftest-'));
  try {
    execFileSync('git', ['init', '-q'], { cwd: repo });
    execFileSync('git', ['config', 'user.email', 'selftest@example.com'], { cwd: repo });
    execFileSync('git', ['config', 'user.name', 'selftest'], { cwd: repo });
    execFileSync('git', ['config', 'commit.gpgsign', 'false'], { cwd: repo });
    // Stage one value, then change the working copy: the materialized tree
    // must show the STAGED value, not the working value.
    writeFileSync(path.join(repo, 'probe.txt'), 'staged');
    execFileSync('git', ['add', 'probe.txt'], { cwd: repo });
    writeFileSync(path.join(repo, 'probe.txt'), 'working');
    const tmp = materializeIndex(repo);
    try {
      const content = readFileSync(path.join(tmp, 'probe.txt'), 'utf8');
      if (content !== 'staged') {
        throw new Error(`SELF-TEST FAIL: expected staged content, got ${JSON.stringify(content)}`);
      }
    } finally {
      rmSync(path.join(tmp, 'node_modules'), { force: true });
      rmSync(tmp, { recursive: true, force: true });
    }
    console.log('SELF-TEST PASS: staged tree materializes index content while the working tree differs');
  } finally {
    rmSync(repo, { recursive: true, force: true });
  }
}

if (process.argv.includes('--selftest')) {
  selftest();
  process.exit(0);
}

if (staged) {
  stagedDir = materializeIndex();
  process.chdir(stagedDir);
}

// Resolve the page map AFTER the chdir: in --staged mode its ROOT must be the
// temp tree, otherwise lane ownership would be judged against the worktree.
const { pageEntries, e2eConfigFor } = await import('./lib/verify-map.mjs');

const FLOOR_FILE = 'tests/e2e/.collection-floor.json';
const CONFIGS = {
  main: 'playwright.config.ts',
  scenario: 'playwright.scenario.config.ts',
};

let expected;
try {
  expected = JSON.parse(readFileSync(FLOOR_FILE, 'utf8'));
} catch {
  console.error(`FAIL cannot read ${FLOOR_FILE}`);
  process.exit(1);
}

let failed = false;
const collected = {};
for (const [name, config] of Object.entries(CONFIGS)) {
  // --reporter=list replaces the config's html/json/junit reporters. In list
  // mode Playwright still calls onBegin/onEnd, and HtmlReporter.onEnd deletes
  // its output folder first — so a bare `--list` replaced the last real HTML
  // report with an empty one.
  const out = execSync(
    `npx playwright test --config=${config} --list --reporter=list 2>&1 || true`,
    { encoding: 'utf8' }
  );
  const m = out.match(/Total: (\d+) tests? in (\d+) files?/);
  const actual = m ? parseInt(m[1], 10) : 0;
  collected[name] = new Set(
    [...out.matchAll(/›\s+(suites\/[^:\s]+\.spec\.ts)/g)].map((hit) => `tests/e2e/${hit[1]}`)
  );

  if (!(name in expected)) {
    console.error(`FAIL config "${name}" missing from ${FLOOR_FILE}`);
    failed = true;
    continue;
  }
  if (actual !== expected[name]) {
    console.error(`FAIL ${name}: collected ${actual}, expected exactly ${expected[name]} — drift in either direction is a ledger break (zombies in or tests lost)`);
    failed = true;
  } else {
    console.log(`OK ${name}: ${actual} tests (exact)`);
  }

  // archived-zero: no config may collect anything under archived/
  const archivedHits = out.split('\n').filter(l => l.includes('› archived/'));
  if (archivedHits.length > 0) {
    console.error(`FAIL ${name}: collected ${archivedHits.length} test(s) from archived/ (zombies):`);
    archivedHits.slice(0, 5).forEach(l => console.error('  ' + l.trim()));
    failed = true;
  }
}

// Lane ownership: every spec the page map references must be collected by the
// runner config dispatch will use, and by that one only. A mapped spec that no
// config collects is invisible coverage; one collected by the wrong lane means
// T1 would call the wrong config and answer "No tests found".
const LANE_NAMES = { 'playwright.config.ts': 'main', 'playwright.scenario.config.ts': 'scenario' };
const mappedSpecs = [...new Set(Object.values(pageEntries).flatMap((entry) => entry.e2e ?? []))];
for (const spec of mappedSpecs) {
  const expectedLane = LANE_NAMES[e2eConfigFor(spec)];
  const lanesCollecting = Object.entries(collected)
    .filter(([, files]) => files.has(spec))
    .map(([name]) => name);
  if (!lanesCollecting.includes(expectedLane)) {
    console.error(`FAIL mapped spec not collected by its lane (${expectedLane}): ${spec}`);
    failed = true;
  }
  const extra = lanesCollecting.filter((name) => name !== expectedLane);
  if (extra.length) {
    console.error(`FAIL mapped spec is also collected by ${extra.join(',')}: ${spec}`);
    failed = true;
  }
}
if (!failed) console.log(`OK lanes: ${mappedSpecs.length} mapped spec(s) collected by their runner config`);

if (failed) process.exit(1);
console.log('✅ collection ledger intact');
