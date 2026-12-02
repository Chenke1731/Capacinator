#!/usr/bin/env node
/**
 * Flake hunter: run a Playwright lane (or specific spec files) N times in a row
 * with `--retries=0`, logging each iteration separately.
 *
 *   npm run verify:flake-hunt -- --lane scenarios --runs 3
 *   npm run verify:flake-hunt -- --lane main --runs 3 --keep-going
 *   npm run verify:flake-hunt -- --spec tests/e2e/suites/reports/demand-report-accuracy.spec.ts --runs 5
 *   node scripts/verify-flake-hunt.mjs --selftest
 *
 * Why a separate runner instead of Playwright `--repeat-each`:
 * `--repeat-each` runs repeated instances of the same spec concurrently in the
 * same E2E database, producing false collisions for tests that match records by
 * name (2026-12-01 audit). Running the lane sequentially N times rebuilds the
 * E2E DB each iteration and exposes genuine low-probability races cleanly.
 *
 * Exit codes: 0 = all runs passed (or dry-run / selftest passed),
 *             1 = at least one run failed,
 *             2 = invalid CLI arguments.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const LANE_CONFIG = {
  main: 'playwright.config.ts',
  scenarios: 'playwright.scenario.config.ts',
};

export function parseFlakeArgs(argv) {
  let lane = null;
  let runs = 3;
  let keepGoing = false;
  let dryRun = false;
  let selftest = false;
  const specs = [];

  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--selftest' || a === '--self-test') {
      selftest = true;
    } else if (a === '--keep-going') {
      keepGoing = true;
    } else if (a === '--dry-run') {
      dryRun = true;
    } else if (a === '--lane' || a.startsWith('--lane=')) {
      const val = a.includes('=') ? a.slice('--lane='.length) : argv[++i];
      lane = val ? val.toLowerCase() : '';
    } else if (a === '--runs' || a.startsWith('--runs=')) {
      const raw = a.includes('=') ? a.slice('--runs='.length) : argv[++i];
      const n = Number(raw);
      if (!Number.isInteger(n) || n < 1 || n > 20) {
        return { ok: false, error: `invalid --runs "${raw}" (expected integer 1..20)` };
      }
      runs = n;
    } else if (a === '--spec' || a.startsWith('--spec=')) {
      const val = a.includes('=') ? a.slice('--spec='.length) : argv[++i];
      if (!val || val.startsWith('--')) {
        return { ok: false, error: '--spec requires a file path' };
      }
      specs.push(...val.split(',').map((s) => s.trim()).filter(Boolean));
    } else {
      return { ok: false, error: `unknown argument: ${a}` };
    }
  }

  if (selftest) return { ok: true, selftest: true };

  if (lane && !LANE_CONFIG[lane]) {
    return { ok: false, error: `unknown --lane "${lane}" (expected main|scenarios)` };
  }

  if (!lane && specs.length === 0) {
    return { ok: false, error: 'specify --lane main|scenarios or --spec <path>' };
  }

  // Infer lane from specs when --lane is omitted
  const resolvedLane = lane ?? (specs.every((s) => s.includes('/scenarios/')) ? 'scenarios' : 'main');
  const config = LANE_CONFIG[resolvedLane];
  return { ok: true, selftest: false, lane: resolvedLane, config, specs, runs, keepGoing, dryRun };
}

export function buildPlaywrightArgs(parsed) {
  return ['playwright', 'test', ...parsed.specs, '--config', parsed.config, '--retries=0'];
}

export function executeHunt(parsed, { runOnce, logDir }) {
  fs.mkdirSync(logDir, { recursive: true });
  const results = [];
  for (let i = 1; i <= parsed.runs; i += 1) {
    const logFile = path.join(logDir, `run-${i}.log`);
    const started = Date.now();
    const res = runOnce(i, logFile);
    const secs = Number(((Date.now() - started) / 1000).toFixed(1));
    const passed = res.status === 0;
    results.push({ run: i, passed, status: res.status ?? 1, secs, logFile });
    if (!passed && !parsed.keepGoing) break;
  }
  const passedCount = results.filter((r) => r.passed).length;
  const failedCount = results.length - passedCount;
  return {
    ok: failedCount === 0,
    completed: results.length,
    planned: parsed.runs,
    passedCount,
    failedCount,
    results,
  };
}

function runSelftest() {
  const tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'flake-hunt-selftest-'));
  try {
    const p1 = parseFlakeArgs(['--lane', 'scenarios', '--runs', '4']);
    const p2 = parseFlakeArgs(['--spec', 'tests/e2e/suites/scenarios/edge-cases.spec.ts']);
    const p3 = parseFlakeArgs(['--spec', 'tests/e2e/suites/reports/demand-report-accuracy.spec.ts', '--runs=2']);
    const bad1 = parseFlakeArgs([]);
    const bad2 = parseFlakeArgs(['--lane', 'unknown']);
    const bad3 = parseFlakeArgs(['--lane', 'main', '--runs', '0']);

    const stopDir = path.join(tmpDir, 'stop');
    const stopRes = executeHunt(
      { runs: 4, keepGoing: false },
      {
        logDir: stopDir,
        runOnce: (i, logFile) => {
          fs.writeFileSync(logFile, `run ${i}\n`, 'utf8');
          return { status: i === 2 ? 1 : 0 };
        },
      },
    );

    const keepDir = path.join(tmpDir, 'keep');
    const keepRes = executeHunt(
      { runs: 4, keepGoing: true },
      {
        logDir: keepDir,
        runOnce: (i, logFile) => {
          fs.writeFileSync(logFile, `run ${i}\n`, 'utf8');
          return { status: i % 2 === 0 ? 1 : 0 };
        },
      },
    );

    const passDir = path.join(tmpDir, 'pass');
    const passRes = executeHunt(
      { runs: 3, keepGoing: false },
      {
        logDir: passDir,
        runOnce: (i, logFile) => {
          fs.writeFileSync(logFile, `run ${i}\n`, 'utf8');
          return { status: 0 };
        },
      },
    );

    const pwArgs = buildPlaywrightArgs(p3);
    const checks = [
      ['parses --lane scenarios --runs 4', p1.ok && p1.config === 'playwright.scenario.config.ts' && p1.runs === 4],
      ['infers scenarios config from scenarios spec path', p2.ok && p2.config === 'playwright.scenario.config.ts' && p2.runs === 3],
      ['always passes --retries=0 to Playwright', pwArgs.includes('--retries=0') && pwArgs.includes('playwright.config.ts') && pwArgs.includes('tests/e2e/suites/reports/demand-report-accuracy.spec.ts')],
      ['rejects missing target, bad lane, and invalid runs', !bad1.ok && !bad2.ok && !bad3.ok],
      ['stops immediately on failure without --keep-going', !stopRes.ok && stopRes.completed === 2 && stopRes.failedCount === 1 && fs.existsSync(path.join(stopDir, 'run-2.log'))],
      ['runs all iterations with --keep-going and tallies fail rate', !keepRes.ok && keepRes.completed === 4 && keepRes.passedCount === 2 && keepRes.failedCount === 2],
      ['returns ok=true when every iteration passes', passRes.ok && passRes.completed === 3 && passRes.passedCount === 3],
    ];

    for (const [name, ok] of checks) console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}`);
    return checks.every(([, ok]) => ok);
  } finally {
    fs.rmSync(tmpDir, { recursive: true, force: true });
  }
}

function main() {
  const parsed = parseFlakeArgs(process.argv.slice(2));
  if (!parsed.ok) {
    console.error(`✗ ${parsed.error}`);
    return 2;
  }
  if (parsed.selftest) {
    return runSelftest() ? 0 : 1;
  }

  for (const spec of parsed.specs) {
    if (!fs.existsSync(path.join(ROOT, spec))) {
      console.error(`✗ spec not found: ${spec}`);
      return 2;
    }
  }

  const pwArgs = buildPlaywrightArgs(parsed);
  const stamp = new Date().toISOString().replace(/[:.]/g, '-');
  const logDir = path.join(ROOT, '.e2e-data', `flake-hunt-${parsed.lane}-${stamp}`);
  console.log(`── flake-hunt (${parsed.lane}, ${parsed.runs} runs, retries=0${parsed.keepGoing ? ', keep-going' : ''}) ──`);
  console.log(`command: npx ${pwArgs.join(' ')}`);
  if (parsed.dryRun) {
    console.log(`[dry-run] would run ${parsed.runs} iterations; logs in ${path.relative(ROOT, logDir)}/`);
    return 0;
  }

  const summary = executeHunt(parsed, {
    logDir,
    runOnce: (i, logFile) => {
      console.log(`\n── run ${i}/${parsed.runs} ──`);
      const r = spawnSync('npx', pwArgs, { cwd: ROOT, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
      const combined = `${r.stdout ?? ''}${r.stderr ?? ''}`;
      fs.writeFileSync(logFile, combined, 'utf8');
      const tail = combined.trim().split('\n').slice(-6).join('\n');
      if (tail) console.log(tail);
      const status = r.status ?? 1;
      console.log(`${status === 0 ? '✓' : '✗'} run ${i}/${parsed.runs} (exit ${status}) — log: ${path.relative(ROOT, logFile)}`);
      return { status };
    },
  });

  console.log(`\n── flake-hunt summary: ${summary.passedCount}/${summary.completed} passed (planned ${summary.planned}) ──`);
  for (const r of summary.results) {
    console.log(`  run ${r.run}: ${r.passed ? 'PASS' : 'FAIL'} (${r.secs}s) ${path.relative(ROOT, r.logFile)}`);
  }
  return summary.ok ? 0 : 1;
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  process.exit(main());
}
