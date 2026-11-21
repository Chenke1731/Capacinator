#!/usr/bin/env node
/**
 * D1 — cross-surface metric consistency checker.
 *
 * The bug class: the same user-visible number rendered by two pages with
 * different endpoints/windows/units ("8 over-allocated" here, "6" there).
 * This checker replays each surface's EXACT query (registry pins the code
 * source), extracts the values and compares surface-vs-surface — never
 * against hand-baked constants, so the census stays self-maintaining.
 *
 * must-equal            → values must match; any drift is a defect.
 * documented-difference → a note explaining the divergence (window/unit) is
 *                         mandatory. The divergence is still MEASURED and the
 *                         delta printed: a note explains a difference, it does
 *                         not replace measuring it.
 *
 * Verdicts, printed by name and never merged (see compareMetric):
 *   consistent | documented-difference | drift | incomparable | unannotated
 *
 * Scope: this compares the API responses two pages consume. What each page
 * renders is not read here, so a page that displays the wrong field of a
 * consistent response is outside this checker.
 *
 * Usage:
 *   node scripts/verify-metric-consistency.mjs            # census against the live dev stack
 *   node scripts/verify-metric-consistency.mjs --json tmp/d1.json
 *   node scripts/verify-metric-consistency.mjs --selftest
 */
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { auditEnvironment, authenticate } from './lib/ui-profiles.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const has = (name) => argv.includes(name);
const value = (name) => argv[argv.indexOf(name) + 1];
const valid = new Set(['--json', '--selftest', '--help']);
for (let i = 0; i < argv.length; i += 1) {
  if (!valid.has(argv[i])) throw new Error(`Unknown argument ${argv[i]}`);
  if (argv[i] === '--json') i += 1;
}
if (has('--help')) {
  console.log('verify-metric-consistency: [--json FILE] [--selftest]');
  process.exit(0);
}

// ── pure helpers (selftest surface) ────────────────────────────────────────
export function resolveTemplate(query) {
  const now = new Date();
  // toISOString is UTC — at UTC+8 late evening a local month-start would
  // shift back a day. Format from local components instead (mirrors
  // getDefaultReportDateRange's toISODateString semantics).
  const iso = (d) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
  const monthStart = new Date(now.getFullYear(), now.getMonth(), 1);
  const monthPlus3End = new Date(now.getFullYear(), now.getMonth() + 4, 0);
  return query
    .replaceAll('{today}', iso(now))
    .replaceAll('{monthStart}', iso(monthStart))
    .replaceAll('{monthPlus3End}', iso(monthPlus3End));
}

export function extractPath(payload, dotPath) {
  if (!dotPath) return payload;
  return dotPath.split('.').reduce((node, key) => {
    if (node == null) return undefined;
    if (key === 'length') return Array.isArray(node) ? node.length : undefined;
    return node[key];
  }, payload);
}

const strategies = new Set(['scalar', 'per-person-pct', 'count-over-100', 'per-person-count']);

/**
 * Measure one surface against the first. Every strategy measures — a
 * documented difference is still measured, never waved through — and reports
 * what was compared and how far apart the two surfaces are.
 */
function measureAgainstFirst(entry, first, right) {
  if (entry.strategy === 'scalar' || entry.strategy === 'count-over-100') {
    const raw = [first, right];
    const a = Number(first);
    const b = Number(right);
    // null/''/booleans coerce to numbers (0/1) — they are missing data, not zero.
    if (raw.some((v) => v === null || v === undefined || v === '' || typeof v === 'boolean') || !Number.isFinite(a) || !Number.isFinite(b)) return { compared: 0, nonFinite: 1 };
    return { compared: 1, maxDelta: Math.abs(a - b) };
  }
  if (entry.strategy === 'per-person-pct' || entry.strategy === 'per-person-count') {
    const field = entry.strategy === 'per-person-pct' ? 'pct' : 'count';
    const left = new Map(first.map((row) => [row.person_id, row[field]]));
    let compared = 0;
    let maxDelta = 0;
    const nonFinite = [];
    for (const row of right) {
      const other = left.get(row.person_id);
      if (other === undefined) continue;
      if (!Number.isFinite(other) || !Number.isFinite(row[field])) nonFinite.push(`${row.person_id} (left=${other} right=${row[field]})`);
      else {
        compared += 1;
        maxDelta = Math.max(maxDelta, Math.abs(other - row[field]));
      }
    }
    return { compared, maxDelta, nonFinite };
  }
  return { compared: 0, unknownStrategy: entry.strategy };
}
// A scalar path reports a missing value as `nonFinite: 1` (a count); the
// per-person paths as a list of offending rows.
const nonFiniteCount = (d) => (Array.isArray(d.nonFinite) ? d.nonFinite.length : d.nonFinite ?? 0);

/**
 * Verdicts (the census prints each one by name; they are never merged):
 *   consistent            must-equal and within tolerance
 *   documented-difference measured divergence the registry note allows
 *                         (reported with its delta; magnitude is not gated)
 *   drift                 must-equal outside tolerance
 *   incomparable          cannot be compared at all: unknown strategy, non-finite
 *                         values, no overlapping rows, or fewer than two surfaces
 *   unannotated           documented-difference without the mandatory note
 */
export function compareMetric(entry, surfaceValues) {
  // surfaceValues: [{page, value}] where value is scalar, or the raw array
  // for join/count strategies (arrays resolved per surface by the caller).
  const issues = [];
  const report = { id: entry.id, consistency: entry.consistency, surfaces: surfaceValues.map((s) => ({ page: s.page, value: s.value })) };
  if (entry.consistency === 'documented-difference' && !entry.note) {
    issues.push(`${entry.id}: documented-difference requires a note explaining the divergence`);
    return { ok: false, verdict: 'unannotated', issues, report };
  }
  if (surfaceValues.length < 2) {
    issues.push(`${entry.id}: needs at least two surfaces to compare, got ${surfaceValues.length}`);
    return { ok: false, verdict: 'incomparable', issues, report };
  }
  const [left, ...others] = surfaceValues;
  report.delta = others.map((surface) => ({ against: surface.page, ...measureAgainstFirst(entry, left.value, surface.value) }));
  const comparable = strategies.has(entry.strategy) && report.delta.every((d) => d.compared > 0 && nonFiniteCount(d) === 0);
  if (!comparable) {
    if (!strategies.has(entry.strategy)) issues.push(`${entry.id}: unknown strategy ${entry.strategy}`);
    for (const d of report.delta) {
      if (nonFiniteCount(d) > 0) issues.push(`${entry.id}: non-finite value (${Array.isArray(d.nonFinite) ? d.nonFinite.slice(0, 3).join(', ') : `${left.page} or ${d.against}`})`);
      else if (d.compared === 0) issues.push(`${entry.id}: no overlapping person_id between ${left.page} and ${d.against}`);
    }
    return { ok: false, verdict: 'incomparable', issues, report };
  }
  // `tolerance` bounds must-equal entries only. A documented difference is
  // reported with its measured delta and never failed on magnitude here: the
  // registry's tolerance on such an entry predates this rule and its note
  // already says the divergence is legitimate.
  const tolerance = entry.tolerance ?? (entry.strategy === 'per-person-pct' ? 0.5 : 0);
  report.maxDelta = Math.max(...report.delta.map((d) => d.maxDelta));
  const verdict = entry.consistency === 'documented-difference' ? 'documented-difference'
    : report.maxDelta <= tolerance ? 'consistent' : 'drift';
  if (verdict === 'drift') {
    for (const surface of others) {
      if (entry.strategy === 'scalar') {
        issues.push(`${entry.id}: ${left.page}=${left.value} vs ${surface.page}=${surface.value}`);
      } else if (entry.strategy === 'count-over-100') {
        issues.push(`${entry.id}: ${left.page}=${left.value} vs ${surface.page}=${surface.value} over-allocated`);
      } else if (entry.strategy === 'per-person-pct') {
        issues.push(`${entry.id}: max per-person delta ${report.maxDelta.toFixed(2)}pp exceeds tolerance ${tolerance}`);
      } else {
        issues.push(`${entry.id}: max per-person count delta ${report.maxDelta} exceeds tolerance ${tolerance}`);
      }
    }
  }
  return { ok: verdict !== 'drift', verdict, issues, report };
}

function rowsFor(entry, surface, payload) {
  const array = extractPath(payload, surface.extract);
  if (!Array.isArray(array)) throw new Error(`${entry.id}/${surface.page}: extract path "${surface.extract}" is not an array`);
  if (entry.strategy === 'per-person-count') {
    if (surface.groupBy === 'person_id+project_id') {
      // Count DISTINCT projects per person — the utilization endpoint's
      // project_count deduplicates by project while raw assignment rows
      // do not (沈设计 7 rows / 4 projects, first census finding).
      const perPerson = new Map();
      for (const row of array) {
        const personId = row.person_id;
        if (!perPerson.has(personId)) perPerson.set(personId, new Set());
        perPerson.get(personId).add(row.project_id);
      }
      return [...perPerson.entries()].map(([person_id, projects]) => ({ person_id, count: projects.size }));
    }
    return array.map((row) => ({
      person_id: row[surface.idPath ?? 'person_id'],
      count: Number(row[surface.countPath]),
    }));
  }
  return array.map((row) => ({
    person_id: row[surface.idPath ?? 'person_id'],
    pct: Number(row[surface.pctPath]),
  }));
}

// ── selftest: mutation-prove the comparison core ───────────────────────────
function selftest() {
  const checks = [];
  const check = (name, ok) => { checks.push(ok); console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}`); };
  const scalarEntry = { id: 't.scalar', consistency: 'must-equal', strategy: 'scalar' };
  check('scalar equal passes', compareMetric(scalarEntry, [
    { page: 'a', value: 12 },
    { page: 'b', value: 12 },
  ]).ok);
  check('equal surfaces are named consistent', compareMetric(scalarEntry, [
    { page: 'a', value: 12 },
    { page: 'b', value: 12 },
  ]).verdict === 'consistent');
  const scalarDrift = compareMetric(scalarEntry, [
    { page: 'a', value: 12 },
    { page: 'b', value: 11 },
  ]);
  check('scalar drift fails and is named drift', !scalarDrift.ok && scalarDrift.verdict === 'drift' && scalarDrift.report.maxDelta === 1);
  const diffEntry = { id: 't.diff', consistency: 'documented-difference', note: 'window differs', strategy: 'scalar' };
  const measured = compareMetric(diffEntry, [
    { page: 'a', value: 100 },
    { page: 'b', value: 80 },
  ]);
  check('documented difference passes with note', measured.ok && measured.verdict === 'documented-difference');
  // A note explains a difference, it does not replace measuring it: the delta
  // is reported and the verdict is never spelled "consistent".
  check('documented difference is measured, not waved through', measured.report.maxDelta === 20);
  check('documented difference without note fails', !compareMetric({ ...diffEntry, note: undefined }, [
    { page: 'a', value: 100 },
    { page: 'b', value: 80 },
  ]).ok);
  const diffPctEntry = { id: 't.diffpct', consistency: 'documented-difference', note: 'window differs', strategy: 'per-person-pct' };
  const diffPct = compareMetric(diffPctEntry, [
    { page: 'a', value: [{ person_id: 'p1', pct: 80 }] },
    { page: 'b', value: [{ person_id: 'p1', pct: 95 }, { person_id: 'p2', pct: 100 }] },
  ]);
  check('documented per-person difference reports its delta', diffPct.ok && diffPct.report.maxDelta === 15 && diffPct.report.delta[0].compared === 1);
  check('documented difference with no overlap is incomparable', compareMetric(diffPctEntry, [
    { page: 'a', value: [{ person_id: 'p1', pct: 80 }] },
    { page: 'b', value: [{ person_id: 'p9', pct: 80 }] },
  ]).verdict === 'incomparable');
  check('null value is incomparable, not zero', compareMetric(scalarEntry, [
    { page: 'a', value: null },
    { page: 'b', value: 0 },
  ]).verdict === 'incomparable');
  check('single surface is incomparable', compareMetric(scalarEntry, [{ page: 'a', value: 1 }]).verdict === 'incomparable');
  check('unknown strategy is incomparable', compareMetric({ id: 't.unk', consistency: 'must-equal', strategy: 'nope' }, [
    { page: 'a', value: 1 },
    { page: 'b', value: 1 },
  ]).verdict === 'incomparable');
  const countEntry = { id: 't.count', consistency: 'must-equal', strategy: 'per-person-count' };
  check('non-finite count is incomparable', !compareMetric(countEntry, [
    { page: 'a', value: [{ person_id: 'p1', count: 2 }] },
    { page: 'b', value: [{ person_id: 'p1', count: NaN }] },
  ]).ok);
  const pctEntry = { id: 't.pct', consistency: 'must-equal', strategy: 'per-person-pct', tolerance: 0.5 };
  check('per-person within tolerance passes', compareMetric(pctEntry, [
    { page: 'a', value: [{ person_id: 'p1', pct: 80 }, { person_id: 'p2', pct: 120 }] },
    { page: 'b', value: [{ person_id: 'p1', pct: 80.2 }, { person_id: 'p2', pct: 120 }] },
  ]).ok);
  check('per-person drift fails', !compareMetric(pctEntry, [
    { page: 'a', value: [{ person_id: 'p1', pct: 80 }] },
    { page: 'b', value: [{ person_id: 'p1', pct: 95 }] },
  ]).ok);
  check('no overlap fails', !compareMetric(pctEntry, [
    { page: 'a', value: [{ person_id: 'p1', pct: 80 }] },
    { page: 'b', value: [{ person_id: 'p9', pct: 80 }] },
  ]).ok);
  check('template resolves dates', /^\d{4}-\d{2}-\d{2}$/.test(resolveTemplate('{today}')) && resolveTemplate('{monthStart}').endsWith('-01'));
  check('extract walks arrays', extractPath({ data: { data: [1, 2, 3] } }, 'data.data.length') === 3);
  return checks.every(Boolean);
}

if (has('--selftest')) process.exit(selftest() ? 0 : 1);

// ── census ─────────────────────────────────────────────────────────────────
const registry = JSON.parse(fs.readFileSync(path.join(ROOT, 'scripts/lib/invariants/d1-registry.json'), 'utf8'));
const auth = await authenticate();
const headers = { Authorization: `Bearer ${auth.accessToken}` };

const findings = [];
for (const entry of registry.metrics) {
  const surfaceValues = [];
  for (const surface of entry.surfaces) {
    const url = `${auditEnvironment.api}${resolveTemplate(surface.endpoint)}`;
    const response = await fetch(url, { headers });
    if (!response.ok) throw new Error(`${entry.id}/${surface.page}: ${surface.endpoint} → ${response.status}`);
    const payload = await response.json();
    let value;
    if (entry.strategy === 'scalar') value = extractPath(payload, surface.extract);
    else if (entry.strategy === 'per-person-pct') value = rowsFor(entry, surface, payload);
    else if (entry.strategy === 'per-person-count') value = rowsFor(entry, surface, payload);
    else if (entry.strategy === 'count-over-100') {
      value = rowsFor(entry, surface, payload).filter((row) => row.pct > 100).length;
    }
    if (value === undefined) throw new Error(`${entry.id}/${surface.page}: extract path "${surface.extract}" resolved undefined`);
    surfaceValues.push({ page: surface.page, value });
  }
  const verdict = compareMetric(entry, surfaceValues);
  findings.push(verdict);
  const perPerson = ['per-person-pct', 'per-person-count'].includes(entry.strategy);
  // Every verdict is printed by its own name — "consistent" is reserved for
  // must-equal comparisons that came out equal.
  const unit = entry.strategy === 'per-person-pct' ? 'pp' : '';
  const delta = verdict.report.delta && Number.isFinite(verdict.report.maxDelta)
    ? ` — ${verdict.verdict}${verdict.verdict === 'consistent' ? '' : ` (max Δ ${formatDelta(verdict.report.maxDelta)}${unit}${perPerson ? `, ${Math.min(...verdict.report.delta.map((d) => d.compared))} people compared` : ''})`}`
    : ` — ${verdict.verdict}`;
  console.log(`${verdict.ok ? 'PASS' : 'FAIL'} ${entry.id} [${entry.consistency}]${delta}`);
  for (const s of verdict.report.surfaces) console.log(`    ${s.page}: ${typeof s.value === 'number' ? s.value : Array.isArray(s.value) ? `${s.value.length} rows` : s.value}`);
  for (const issue of verdict.issues) console.log(`    ! ${issue}`);
}

function formatDelta(value) {
  return Number.isInteger(value) ? String(value) : value.toFixed(2);
}

const tally = { consistent: 0, 'documented-difference': 0, incomparable: 0, drift: 0, unannotated: 0 };
for (const finding of findings) tally[finding.verdict] += 1;
const failed = findings.filter((f) => !f.ok);
if (has('--json')) {
  const file = path.resolve(ROOT, value('--json'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, `${JSON.stringify({ generatedAt: new Date().toISOString(), tally, findings }, null, 2)}\n`);
  console.log(`report: ${path.relative(ROOT, file)}`);
}
// "5/5 consistent" used to count documented differences that were never
// compared; the summary now reports every verdict class by name.
console.log(`\n${failed.length ? 'FAIL' : 'PASS'} D1 metric consistency: ${tally.consistent}/${findings.length} consistent, ${tally['documented-difference']} measured difference allowed by note, ${tally.incomparable} incomparable, ${tally.drift + tally.unannotated} failing`);
process.exit(failed.length ? 1 : 0);
