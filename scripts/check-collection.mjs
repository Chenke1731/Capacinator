// Collection guard (design §5.1): per-config EXACT counts + archived-zero.
// Drift in EITHER direction is red — a minimum-only floor would have blessed
// the archived zombies (anchored at zombie-inclusive 76); exact anchoring is
// what exposes them. "0 tests green" and "zombie resurrection" both die here.
import { execSync } from 'node:child_process';
import { readFileSync } from 'node:fs';
import { pageEntries, e2eConfigFor } from './lib/verify-map.mjs';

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
