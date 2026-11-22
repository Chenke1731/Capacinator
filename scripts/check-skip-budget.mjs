#!/usr/bin/env node
/**
 * 跳过预算守卫（2026-11-22，债-8 清债后的零基线）。
 *
 * 背景：仓库曾累积 3 个整段 describe.skip 与 16 条零散 it.skip，外加四条
 * 无理由的 test.skip()。这些用例不会失败、不会出现在通过数里，几个月后
 * 没人知道它们还存在。2026-11-22 全部按"确认替代再删除"清偿，基线归零。
 *
 * 规则（只认会静默吞掉覆盖的写法）：
 *   - describe.skip / it.skip / xit / xdescribe / test.describe.skip  → 红
 *   - test.skip() 无参数                                             → 红
 *   - test.skip(condition) 只有条件、没有理由                         → 红
 *   - test.skip(name, fn) 静态跳过整条用例                            → 红
 *   - test.skip(condition, reason) / test.skip(reason)               → 允许
 *     （数据缺失时的显式条件跳过；报告计为 skipped，不是 passed）
 *
 * 基线 = 0，没有豁免清单：新增长出来即红。若确实需要静态跳过，先用
 * 同主题的活跃用例替代；没有替代就把缺口写进 docs/quality/test-selection.md。
 *
 * 用法：
 *   node scripts/check-skip-budget.mjs              # 全库扫描
 *   node scripts/check-skip-budget.mjs <files...>   # 只扫指定文件（pre-commit 用）
 *   node scripts/check-skip-budget.mjs --selftest
 */
import { readdirSync, readFileSync, statSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const argv = process.argv.slice(2);
const fileArgs = argv.filter((a) => !a.startsWith('--'));

export function isTestFile(rel) {
  if (rel.includes('/archived/')) return false;
  return (
    /(^|\/)__tests__\/.*\.test\.tsx?$/.test(rel) ||
    /^tests\/.*\.test\.tsx?$/.test(rel) ||
    /^tests\/e2e\/.*\.spec\.ts$/.test(rel)
  );
}

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === 'node_modules' || entry === 'archived' || entry === '.git') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else out.push(full);
  }
  return out;
}

/** 对一段源码做 AST 扫描，返回会静默吞覆盖的跳过调用。 */
export function analyzeSkips(source, fileName = 'probe.ts') {
  const sf = ts.createSourceFile(fileName, source, ts.ScriptTarget.Latest, true, ts.ScriptKind.TSX);
  const findings = [];
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const visit = (node) => {
    if (ts.isCallExpression(node)) {
      const callee = node.expression.getText(sf);
      const args = node.arguments;
      const push = (kind) => findings.push({ file: fileName, line: lineOf(node), kind, snippet: node.getText(sf).slice(0, 90) });

      if (callee === 'describe.skip' || callee === 'it.skip' || callee === 'xit' || callee === 'xdescribe' || callee === 'test.describe.skip') {
        push('static-skip');
      } else if (callee === 'test.skip') {
        if (args.length === 0) push('skip-without-reason');
        else if (args.length >= 2 && ts.isFunctionLike(args[1])) push('static-skip');
        else if (args.length === 1 && !ts.isStringLiteralLike(args[0])) push('skip-without-reason');
      }
    }
    ts.forEachChild(node, visit);
  };
  visit(sf);
  return findings;
}

function selftest() {
  const cases = [
    [`describe.skip('x', () => {})`, 1],
    [`it.skip('x', () => {})`, 1],
    [`test.describe.skip('x', () => {})`, 1],
    [`xit('x', () => {})`, 1],
    [`test('x', () => { test.skip(); })`, 1],
    [`test.skip(false)`, 1],
    [`test.skip('name', () => {})`, 1],
    [`test.skip(false, 'no data')`, 0],
    [`test.skip('no data')`, 0],
    [`test('x', () => { expect(1).toBe(1); })`, 0],
  ];
  let failed = false;
  for (const [source, expected] of cases) {
    const got = analyzeSkips(source).length;
    if (got !== expected) {
      console.error(`SELFTEST FAIL: expected ${expected}, got ${got} — ${source}`);
      failed = true;
    }
  }
  if (failed) process.exit(1);
  console.log(`SELF-TEST PASS: ${cases.length} variants (static skips and reasonless skips flagged, reasoned conditional skips allowed)`);
}

if (argv.includes('--selftest')) {
  selftest();
  process.exit(0);
}

const files = fileArgs.length
  ? fileArgs
      .map((f) => path.relative(ROOT, path.resolve(ROOT, f)))
      .filter(isTestFile)
  : ['src', 'tests']
      .flatMap((dir) => walk(path.join(ROOT, dir)))
      .map((abs) => path.relative(ROOT, abs))
      .filter(isTestFile);

const findings = files.flatMap((rel) => analyzeSkips(readFileSync(path.join(ROOT, rel), 'utf8'), rel));

if (findings.length) {
  console.error(`✗ skip budget: ${findings.length} static/reasonless skip(s) — baseline is 0`);
  for (const f of findings) console.error(`  ${f.file}:${f.line} [${f.kind}] ${f.snippet}`);
  console.error('  Use a same-topic active test instead; if no replacement exists, delete the case and record the gap in docs/quality/test-selection.md.');
  process.exit(1);
}
console.log(`skip-budget PASS — 0 static/reasonless skips in ${files.length} test files (reasoned conditional skips allowed)`);
