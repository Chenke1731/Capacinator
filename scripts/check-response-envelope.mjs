#!/usr/bin/env node
/**
 * 接口信封冻结守卫（I22b 债-5）。
 *
 * 规范：列表/单实体返回 `{ data }`（可带 pagination），写操作 `{ success, ... }`，
 * 错误 `{ error, message }`。全库统一是 176+ 处 res.json 的大改，不做一次性迁移——
 * 所以这里做"只降不升"的棘轮：新端点必须合规，存量按文件冻结，改到时迁。
 *
 * 静态能证明的范围（只判 res.json / res.status(n).json / response.json 的实参）：
 *   合规   对象字面量且顶层含 data | success | error | message 之一
 *   未验证 数组字面量、自定义对象字面量、变量/调用/成员/条件/展开等形状不可
 *          静态证明的实参 —— 其中数组与自定义对象确定违规，其余存疑；
 *          全部计入冻结数，新增即红，修复后下调。
 *
 * 基线：scripts/lib/response-envelope-baseline.json（按文件计数，只降不升）。
 * 变异自证：在任一控制器加 `res.json([])` 或 `res.json({ items })` 必红。
 *
 * 用法：
 *   node scripts/check-response-envelope.mjs                 # 全量（pre-commit / T0）
 *   node scripts/check-response-envelope.mjs --selftest
 *   node scripts/check-response-envelope.mjs --update-baseline
 *   node scripts/check-response-envelope.mjs --list
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const CONTROLLERS = path.join(ROOT, 'src/server/api/controllers');
const BASELINE = path.join(ROOT, 'scripts/lib/response-envelope-baseline.json');
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const ENVELOPE_KEYS = new Set(['data', 'success', 'error', 'message']);
const NOTE = 'I22b 债-5：res.json 实参形状不可静态证明为信封的存量，按文件冻结。只降不升；新端点必须返回 { data } / { success } / { error, message }。修复后跑 node scripts/check-response-envelope.mjs --update-baseline 下调。';

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === '__tests__' || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.ts$/.test(entry)) out.push(full);
  }
  return out;
}

/** 返回对象字面量的已知顶层键；遇到计算键/展开/方法时标记 unknown。 */
function literalKeys(node) {
  const keys = new Set();
  let unknown = false;
  for (const prop of node.properties) {
    if (ts.isPropertyAssignment(prop)) {
      const name = prop.name;
      if (ts.isIdentifier(name) || ts.isStringLiteralLike(name)) keys.add(name.text);
      else unknown = true; // 计算键：形状不可知
    } else if (ts.isShorthandPropertyAssignment(prop)) {
      keys.add(prop.name.text);
    } else {
      unknown = true; // 展开 / 方法 / getter：形状不可知
    }
  }
  return { keys, unknown };
}

/** 对一段源码做 AST 扫描，返回未验证为信封的 res.json 调用。 */
export function analyzeResponses(source, fileName = 'probe.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const findings = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const isResponseJson = (text) => /(^|[^.\w])(res|response)(\.status\([^)]*\))?\.json$/.test(text);
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      if (isResponseJson(callee) && node.arguments.length > 0) {
        const arg = node.arguments[0];
        let kind = null;
        if (ts.isArrayLiteralExpression(arg)) kind = 'bare-array';
        else if (ts.isObjectLiteralExpression(arg)) {
          const { keys, unknown } = literalKeys(arg);
          const hasEnvelope = [...keys].some((k) => ENVELOPE_KEYS.has(k));
          if (!hasEnvelope) kind = unknown ? 'unknown-shape' : 'custom-shape';
        } else {
          kind = 'unknown-shape';
        }
        if (kind) {
          findings.push({ file: fileName, line: lineOf(node), kind, snippet: node.getText(sf).replace(/\s+/g, ' ').slice(0, 90) });
        }
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function selftest() {
  const cases = [
    ['res.json([1, 2])', 1],
    ['res.json(rows)', 1],
    ['res.json({ items: rows })', 1],
    ['res.json({ data: rows })', 0],
    ['res.json({ data: rows, pagination: { page: 1 } })', 0],
    ['res.json({ success: true, data: result })', 0],
    ['res.json({ error: "X", message: "y" })', 0],
    ['res.json({ success: false, error, message })', 0],
    ['res.status(201).json({ data: created })', 0],
    ['res.status(500).json({ error: "E", message: "m" })', 0],
    ['res.status(400).json({ issues })', 1],
    ['response.json({ data })', 0],
    ['res.json()', 0],
    ['res.json({ ...body, data })', 0],
    ['res.json({ ...envelope })', 1],
    ['res.json(cond ? { data } : { error, message })', 1],
    ['res.json(await service.list())', 1],
    ['res.json({ data: await service.list() })', 0],
  ];
  let failed = false;
  for (const [source, expected] of cases) {
    const got = analyzeResponses(source).length;
    if (got !== expected) {
      console.error(`SELFTEST FAIL: expected ${expected}, got ${got} — ${source}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`SELF-TEST PASS: ${cases.length} variants (envelope literals allowed; bare arrays, custom shapes and unknown shapes flagged)`);
}

function loadBaseline() {
  if (!existsSync(BASELINE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(BASELINE, 'utf8'));
    if (parsed && parsed.files && typeof parsed.files === 'object') return parsed;
  } catch {
    // fall through: 损坏的基线必须显式失败
  }
  return null;
}

if (has('--selftest')) {
  selftest();
  process.exit(0);
}

const files = walk(CONTROLLERS).map((abs) => ({
  rel: path.relative(ROOT, abs),
  findings: analyzeResponses(readFileSync(abs, 'utf8'), path.relative(ROOT, abs)),
}));
const counts = Object.fromEntries(files.filter((f) => f.findings.length).map((f) => [f.rel, f.findings.length]));
const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

if (has('--update-baseline')) {
  const sorted = Object.fromEntries(Object.entries(counts).sort(([a], [b]) => (a < b ? -1 : 1)));
  writeFileSync(BASELINE, JSON.stringify({ note: NOTE, updated: new Date().toISOString().slice(0, 10), total, files: sorted }, null, 2) + '\n');
  console.log(`baseline written: ${total} unverified response sites in ${Object.keys(sorted).length} controller files`);
  process.exit(0);
}

const baseline = loadBaseline();
if (!baseline) {
  console.error(`✗ response envelope: cannot read ${path.relative(ROOT, BASELINE)} — run with --update-baseline to create it`);
  process.exit(1);
}

let failed = false;
let lowered = false;
for (const { rel, findings } of files) {
  const allowed = baseline.files[rel] ?? 0;
  const actual = findings.length;
  if (actual > allowed) {
    failed = true;
    console.error(`✗ ${rel}: ${actual} unverified res.json sites, baseline ${allowed} (+${actual - allowed})`);
    for (const f of findings) console.error(`  ${rel}:${f.line} [${f.kind}] ${f.snippet}`);
  } else if (actual < allowed) {
    lowered = true;
    console.log(`LOWER ${rel}: ${allowed} -> ${actual}`);
  }
}
for (const rel of Object.keys(baseline.files)) {
  if (!files.some((f) => f.rel === rel)) {
    lowered = true;
    console.log(`LOWER ${rel}: removed from baseline (file no longer exists)`);
  }
}
if (lowered) console.log(`note: baseline can be lowered ${baseline.total} -> ${total}; run: node scripts/check-response-envelope.mjs --update-baseline`);
if (has('--list')) {
  for (const { rel, findings } of files) for (const f of findings) console.log(`${rel}:${f.line} [${f.kind}] ${f.snippet}`);
}
if (failed) {
  console.error('  New endpoints must use the envelope: { data } / { success, ... } / { error, message }. Migrate the site or, for an unknown-shape argument, wrap the payload explicitly.');
  process.exit(1);
}
console.log(`response-envelope PASS — ${total} frozen unverified sites, no new ones`);
