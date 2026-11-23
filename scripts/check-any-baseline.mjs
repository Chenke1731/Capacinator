#!/usr/bin/env node
/**
 * any 基线守卫（I22b 债-4）。
 *
 * 全库 any 数量大（前端约 430 / 后端约 520），一次性清零不现实。本守卫只盯
 * 最大的四个文件（前端三 + 后端一），冻结各自的 any 出现次数，只降不升：
 * 改到这些文件时可以顺手降，新增 any 即红，为组件/控制器拆分提供安全网。
 *
 * 计数口径：TypeScript AST 里的 AnyKeyword 节点（类型位置的 any、as any、
 * <any>、泛型实参 any 都算；字符串/注释里的 any 不算）。
 *
 * 基线：scripts/lib/any-baseline.json（按文件计数）。
 * 变异自证：在任一受控文件加一处 `: any` 必红。
 *
 * 用法：
 *   node scripts/check-any-baseline.mjs
 *   node scripts/check-any-baseline.mjs --selftest
 *   node scripts/check-any-baseline.mjs --update-baseline
 */
import { readFileSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const BASELINE = path.join(ROOT, 'scripts/lib/any-baseline.json');
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const NOTE = 'I22b 债-4：四个最大文件的 any 出现次数（AST AnyKeyword）。只降不升；改到时顺手降，新增 any 即红。';
/** 受控文件 = I22 评审点名的 any 数量 top3 前端 + top1 后端 */
export const TRACKED_FILES = [
  'client/src/pages/Projects.tsx',
  'client/src/components/boards/BoardCells.tsx',
  'client/src/pages/PersonDetails.tsx',
  'src/server/api/controllers/ProjectsController.ts',
];

/** 统计一段源码里的 any 出现次数（AST 口径，字符串与注释不计）。 */
export function countAny(source, fileName = 'probe.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, /\.tsx$/.test(fileName) ? ts.ScriptKind.TSX : ts.ScriptKind.TS);
  let count = 0;
  const visit = (node) => {
    if (node.kind === ts.SyntaxKind.AnyKeyword) count += 1;
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return count;
}

function selftest() {
  const cases = [
    ['let x: any;', 1],
    ['const x = foo as any;', 1],
    ['const x = <any>foo;', 1],
    ['const x = foo<any>();', 1],
    ['let x: unknown;', 0],
    ['const s = "any"; // any', 0],
    ['function f(a: any, b: any): any { return a; }', 3],
    ['const x = y as any as unknown;', 1],
  ];
  let failed = false;
  for (const [source, expected] of cases) {
    const got = countAny(source);
    if (got !== expected) {
      console.error(`SELFTEST FAIL: expected ${expected}, got ${got} — ${source}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`SELF-TEST PASS: ${cases.length} variants (AnyKeyword counted; unknown, strings and comments not)`);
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

const counts = Object.fromEntries(TRACKED_FILES.map((rel) => [
  rel,
  countAny(readFileSync(path.join(ROOT, rel), 'utf8'), rel),
]));
const total = Object.values(counts).reduce((sum, n) => sum + n, 0);

if (has('--update-baseline')) {
  writeFileSync(BASELINE, JSON.stringify({ note: NOTE, updated: new Date().toISOString().slice(0, 10), total, files: counts }, null, 2) + '\n');
  console.log(`baseline written: ${total} any occurrences across ${TRACKED_FILES.length} files`);
  process.exit(0);
}

const baseline = loadBaseline();
if (!baseline) {
  console.error(`✗ any baseline: cannot read ${path.relative(ROOT, BASELINE)} — run with --update-baseline to create it`);
  process.exit(1);
}

let failed = false;
let lowered = false;
for (const rel of TRACKED_FILES) {
  const allowed = baseline.files[rel] ?? 0;
  const actual = counts[rel];
  if (actual > allowed) {
    failed = true;
    console.error(`✗ ${rel}: ${actual} any occurrences, baseline ${allowed} (+${actual - allowed})`);
  } else if (actual < allowed) {
    lowered = true;
    console.log(`LOWER ${rel}: ${allowed} -> ${actual}`);
  }
}
if (lowered) console.log(`note: baseline can be lowered ${baseline.total} -> ${total}; run: node scripts/check-any-baseline.mjs --update-baseline`);
if (failed) {
  console.error('  Replace the new any with a concrete type, or extend an existing type; the baseline only goes down.');
  process.exit(1);
}
console.log(`any-baseline PASS — ${total} any occurrences across ${TRACKED_FILES.length} tracked files, no new ones`);
