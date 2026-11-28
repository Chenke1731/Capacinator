#!/usr/bin/env node
/**
 * 场景切片读守卫（I50，2026-11-28）。
 *
 * 机制切片：读路径 × 场景谓词。assignments_view 是"全部 active 场景的切片 ∪
 * 旧表行（标成基线）"的 UNION ALL 视图；读取时不加场景条件，启用第二个场景后
 * 就会把分支叠加进基线（C05 同族）。本守卫把"原始视图读取"冻结成棘轮，新读取
 * 必须走 calc/effectiveAssignments.ts 的原语，或在方法里写明场景谓词并登记。
 *
 * 规则：
 *   V1 除 effectiveAssignments.ts 外，src/server 里每处提到 assignments_view 的
 *      字符串字面量（db()/raw()/模板 SQL 都算），其所在方法必须出现含
 *      'scenario_id' 的字面量（即场景谓词）；否则红。
 *   V2 原始 assignments_view 读取按 文件×方法 计数冻结（只降不升；条目消失=红）。
 *   V3 person_utilization_view 只允许 services/calc/personUtilization.ts 读
 *      （它是基线+今天窗口快照，分支要按场景重算）。
 *
 * 限度：V1 证明方法里出现过场景谓词，不证明它作用在同一条查询上；行为面由
 * tests/integration/api/scenario-sliced-reads.test.ts（两场景夹具）兜底。
 * 注释里的表名不计（按 AST 字符串字面量扫描，不做文本匹配）。
 *
 * 用法：
 *   node scripts/check-scenario-slice-reads.mjs
 *   node scripts/check-scenario-slice-reads.mjs --selftest
 *   node scripts/check-scenario-slice-reads.mjs --update-baseline
 *   node scripts/check-scenario-slice-reads.mjs --list
 */
import { existsSync, readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SERVER = path.join(ROOT, 'src/server');
const BASELINE = path.join(ROOT, 'scripts/lib/scenario-slice-reads-baseline.json');
const PRIMITIVE = 'src/server/services/calc/effectiveAssignments.ts';
const UTILIZATION_SNAPSHOT = 'src/server/services/calc/personUtilization.ts';
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const NOTE = 'I50：原始 assignments_view 读取按 文件×方法 计数冻结，只降不升。新读路径优先走 effectiveAssignments(db, scenarioId)；确实要直读时在方法里写场景谓词并登记理由。';

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === '__tests__' || entry === 'migrations' || entry === 'seeds' || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.ts$/.test(entry) && !/\.(test|spec)\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** 最近的具名方法/属性/函数节点；跳过局部变量，一直找到方法边界。 */
function methodNodeOf(node) {
  let current = node;
  while (current) {
    if (
      ts.isMethodDeclaration(current)
      || ts.isFunctionDeclaration(current)
      || ts.isPropertyDeclaration(current)
      || ts.isPropertyAssignment(current)
    ) {
      return current;
    }
    current = current.parent;
  }
  return null;
}

function nameOf(node) {
  if (!node) return '<module>';
  if (node.name && (ts.isIdentifier(node.name) || ts.isStringLiteralLike(node.name))) return node.name.text;
  return '<module>';
}

function methodHasScenarioLiteral(node) {
  if (!node) return false;
  let found = false;
  const visit = (child) => {
    if (found) return;
    if (ts.isStringLiteralLike(child) && child.text.includes('scenario_id')) {
      found = true;
      return;
    }
    ts.forEachChild(child, visit);
  };
  visit(node);
  return found;
}

/** 判断一个字符串字面量是不是"读取视图"本身，而不是限定列引用。 */
function isViewRead(text) {
  const trimmed = text.trim();
  if (/^assignments_view\.[A-Za-z_*]/.test(trimmed)) return false;
  if (/^assignments_view(\s|$)/i.test(trimmed)) return true;
  return /\b(?:from|join|into|update)\s+assignments_view\b/i.test(trimmed);
}

/** AST 扫描：返回原始视图读取（含方法名/行/是否有场景谓词）与违规。 */
export function analyzeScenarioReads(source, fileName = 'probe.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const reads = [];
  const violations = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;

  const visit = (node) => {
    if (ts.isStringLiteralLike(node)) {
      const text = node.text;
      const mentionsAssignments = isViewRead(text);
      const mentionsUtilization = text.includes('person_utilization_view');
      if (mentionsAssignments) {
        const method = methodNodeOf(node);
        const methodName = nameOf(method);
        const skip = fileName === PRIMITIVE;
        // 顶层代码没有方法边界，退化为整文件作用域（selftest / 极少数脚本式代码）
        const hasScenario = methodHasScenarioLiteral(method ?? sf);
        if (!skip) {
          reads.push({ file: fileName, line: lineOf(node), method: methodName, table: 'assignments_view', hasScenario });
          if (!hasScenario) {
            violations.push({
              file: fileName,
              line: lineOf(node),
              method: methodName,
              kind: 'missing-scenario',
              snippet: text.replace(/\s+/g, ' ').slice(0, 90)
            });
          }
        }
      }
      if (mentionsUtilization && fileName !== UTILIZATION_SNAPSHOT) {
        violations.push({
          file: fileName,
          line: lineOf(node),
          method: nameOf(methodNodeOf(node)),
          kind: 'utilization-view-outside-primitive',
          snippet: text.replace(/\s+/g, ' ').slice(0, 90)
        });
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return { reads, violations };
}

function selftest() {
  const cases = [
    ['db(\'assignments_view as av\').where(\'av.scenario_id\', s)', 'probe.ts', 0, 1],
    ['db(\'assignments_view as av\')', 'probe.ts', 1, 1],
    ['// assignments_view is a union\ndb(\'roles\')', 'probe.ts', 0, 0],
    ['db(\'assignments_view as av\').where(\'scenario_id\', s)', 'probe.ts', 0, 1],
    ['db.raw("select * from assignments_view")', 'probe.ts', 1, 1],
    ['db.raw("select * from assignments_view where scenario_id = ?", [s])', 'probe.ts', 0, 1],
    ['db(\'person_utilization_view\')', 'probe.ts', 1, 0],
    ['db(\'person_utilization_view\')', UTILIZATION_SNAPSHOT, 0, 0],
    ['db(\'assignments_view as av\')', PRIMITIVE, 0, 0],
    [
      'function a() { return db(\'assignments_view as av\'); }\nfunction b() { return db(\'assignments_view as av\').where(\'scenario_id\', s); }',
      'probe.ts',
      1,
      2
    ],
    [
      'const getAll = async () => { let q = db(\'assignments_view\'); if (x) q = q.where(\'assignments_view.scenario_id\', s); return q; };',
      'probe.ts',
      0,
      1
    ]
  ];
  let failed = false;
  for (const [source, fileName, expectedViolations, expectedReads] of cases) {
    const { violations, reads } = analyzeScenarioReads(source, fileName);
    if (violations.length !== expectedViolations || reads.length !== expectedReads) {
      console.error(
        `SELFTEST FAIL: expected ${expectedViolations} violations / ${expectedReads} reads, got ${violations.length} / ${reads.length} — ${source}`
      );
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`SELF-TEST PASS: ${cases.length} variants (scenario predicates / raw SQL / comments / utilization snapshot / primitive exemption)`);
}

function loadBaseline() {
  if (!existsSync(BASELINE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(BASELINE, 'utf8'));
    if (parsed && Array.isArray(parsed.entries)) return parsed;
  } catch {
    // 损坏的基线必须显式失败
  }
  return null;
}

const countKey = (file, method) => `${file}::${method}`;

if (has('--selftest') || has('--self-test')) {
  selftest();
  process.exit(0);
}

const files = walk(SERVER).map((abs) => {
  const rel = path.relative(ROOT, abs).split(path.sep).join('/');
  const { reads, violations } = analyzeScenarioReads(readFileSync(abs, 'utf8'), rel);
  return { rel, reads, violations };
});

const counts = new Map();
for (const { rel, reads } of files) {
  for (const read of reads) {
    const key = countKey(rel, read.method);
    counts.set(key, (counts.get(key) ?? 0) + 1);
  }
}

if (has('--update-baseline')) {
  const previous = loadBaseline();
  const reasons = new Map((previous?.entries ?? []).map((e) => [countKey(e.file, e.method), e.reason]));
  const entries = [...counts.entries()]
    .sort(([a], [b]) => (a < b ? -1 : 1))
    .map(([key, count]) => {
      const [file, method] = key.split('::');
      return { file, method, count, reason: reasons.get(key) ?? '' };
    });
  const total = entries.reduce((sum, e) => sum + e.count, 0);
  writeFileSync(
    BASELINE,
    JSON.stringify({ note: NOTE, updated: new Date().toISOString().slice(0, 10), total, entries }, null, 2) + '\n'
  );
  console.log(`baseline written: ${total} raw assignments_view reads in ${entries.length} file×method entries`);
  process.exit(0);
}

const violations = files.flatMap((f) => f.violations);
let failed = violations.length > 0;
for (const v of violations) {
  console.error(`✗ ${v.file}:${v.line} [${v.kind}] ${v.method} — ${v.snippet}`);
}
if (violations.length > 0) {
  console.error('  assignments_view 是全部 active 场景的并集：读取必须带场景谓词，或改用 effectiveAssignments(db, scenarioId)。');
}

const baseline = loadBaseline();
if (!baseline) {
  console.error(`✗ scenario-slice reads: cannot read ${path.relative(ROOT, BASELINE)} — run with --update-baseline to create it`);
  process.exit(1);
}

const allowed = new Map(baseline.entries.map((e) => [countKey(e.file, e.method), e.count]));
let lowered = false;
for (const [key, actual] of counts) {
  const limit = allowed.get(key);
  if (limit === undefined) {
    failed = true;
    const [file, method] = key.split('::');
    console.error(`✗ new raw assignments_view read: ${file} :: ${method} (${actual}) — use effectiveAssignments() or register it with a scenario predicate`);
  } else if (actual > limit) {
    failed = true;
    const [file, method] = key.split('::');
    console.error(`✗ ${file} :: ${method}: ${actual} raw view reads, baseline ${limit} (+${actual - limit})`);
  } else if (actual < limit) {
    lowered = true;
    console.log(`LOWER ${key}: ${limit} -> ${actual}`);
  }
}
for (const key of allowed.keys()) {
  if (!counts.has(key)) {
    failed = true;
    console.log(`LOWER ${key}: entry no longer matches any read — remove it from the baseline`);
  }
}
const total = [...counts.values()].reduce((sum, n) => sum + n, 0);
if (lowered) console.log(`note: baseline can be lowered ${baseline.total} -> ${total}; run: node scripts/check-scenario-slice-reads.mjs --update-baseline`);
if (has('--list')) {
  for (const { rel, reads } of files) {
    for (const read of reads) console.log(`${rel}:${read.line} :: ${read.method} (scenario=${read.hasScenario})`);
  }
}
if (failed) process.exit(1);
console.log(`scenario-slice reads PASS — ${total} raw view reads, all with scenario predicates or frozen with a reason`);
