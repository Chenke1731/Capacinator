#!/usr/bin/env node
/**
 * 条件断言守卫（盲审 2026-11-22，B3）——E2E 用例里"运行时才决定断不断言"的写法。
 *
 * 事故形态：/api/user-permissions/* 自建库基线（2025-07-17）起一直 500，
 * settings-permissions 用例的 15 条断言全部包在"控件存在才断言"里；页面显示
 * 的是降级文案，用例却全绿。同类写法：
 *   if (response.ok()) { expect(...) }        接口失败 → 整段断言消失
 *   if (!hasContent) { return; } expect(...)  失败 → 提前返回，后面的断言消失
 *   has ? expect(a) : expect(b)               两种状态都算过
 *   has && expect(a)
 *
 * 判定范围：tests/e2e 下的 *.spec.ts（archived/ 除外）。helpers 不扫——那里的
 * `if (!r.ok()) return []` 是取数的控制流，不是断言。
 *   guarded    —— expect(...) 调用位于 if 分支 / 三元 / `&&`·`??` 右侧之内
 *   early-exit —— if 分支里有 return / continue / break / test.skip()，且同一
 *                 函数体在该 if 之后还有 expect(...)
 *
 * 基线：tests/e2e/.conditional-assert-baseline.json，按文件冻结存量，只降不升。
 * 新增即红；减少时自动下调（--check 只提示不写，供 pre-commit 这类不该改工作区
 * 的场合用）。基线文件缺失或损坏同样红——预算不存在不等于没有预算。
 *
 * 用法：node scripts/check-conditional-assert.mjs [--list] [--check] [--update-baseline] [--selftest]
 * 退出码：0 = 通过，1 = 超出基线 / 基线不可读 / 自检失败。
 */
import { readdirSync, readFileSync, statSync, writeFileSync, existsSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import ts from 'typescript';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SPEC_ROOT = path.join(ROOT, 'tests', 'e2e');
const BASELINE_FILE = path.join(SPEC_ROOT, '.conditional-assert-baseline.json');
const BASELINE_NOTE = 'E2E 用例里的条件断言存量（guarded / early-exit），只降不升；新增即红';
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === 'archived' || entry === 'node_modules') continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (entry.endsWith('.spec.ts')) out.push(full);
  }
  return out;
}

const isExpectCall = (node, sf) =>
  ts.isCallExpression(node) && /(^|\.)expect(\.[a-z]+)?$/.test(node.expression.getText(sf));

/** 分支里是否有"从这里离开"的语句（嵌套函数里的 return 不算本分支的） */
function containsExit(branch) {
  let found = false;
  const visit = (node) => {
    if (found) return;
    if (ts.isReturnStatement(node) || ts.isContinueStatement(node) || ts.isBreakStatement(node)) {
      found = true;
      return;
    }
    if (ts.isExpressionStatement(node) && ts.isCallExpression(node.expression)) {
      if (/^test\.(skip|fixme)$/.test(node.expression.expression.getText())) {
        found = true;
        return;
      }
    }
    if (ts.isFunctionLike(node)) return;
    ts.forEachChild(node, visit);
  };
  visit(branch);
  return found;
}

/** 最近的、带块体的函数（测试回调 / 钩子 / 辅助函数） */
function enclosingFunction(node) {
  for (let n = node.parent; n; n = n.parent) {
    if (ts.isFunctionLike(n) && n.body && ts.isBlock(n.body)) return n;
  }
  return null;
}

/** node 是否在 fn 的块体内，且中途没有跨进别的函数 */
function inSameFunctionScope(node, fn) {
  for (let n = node.parent; n; n = n.parent) {
    if (n === fn.body) return true;
    if (ts.isFunctionLike(n)) return false;
  }
  return false;
}

/** 扫描一份源码，返回按行号排序的发现 */
export function scanSource(fileName, text) {
  const sf = ts.createSourceFile(fileName, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const lines = text.split('\n');
  const lineOf = (node) => sf.getLineAndCharacterOfPosition(node.getStart(sf)).line + 1;
  const expectCalls = [];
  const ifs = [];
  const collect = (node) => {
    if (isExpectCall(node, sf)) expectCalls.push(node);
    if (ts.isIfStatement(node)) ifs.push(node);
    ts.forEachChild(node, collect);
  };
  collect(sf);

  const findings = [];
  for (const call of expectCalls) {
    let guarded = false;
    let child = call;
    for (let n = call.parent; n && !guarded; child = n, n = n.parent) {
      if (ts.isIfStatement(n) && (child === n.thenStatement || child === n.elseStatement)) guarded = true;
      else if (ts.isConditionalExpression(n) && (child === n.whenTrue || child === n.whenFalse)) guarded = true;
      else if (
        ts.isBinaryExpression(n) &&
        (n.operatorToken.kind === ts.SyntaxKind.AmpersandAmpersandToken ||
          n.operatorToken.kind === ts.SyntaxKind.QuestionQuestionToken) &&
        child === n.right
      ) {
        guarded = true;
      }
    }
    if (guarded) findings.push({ line: lineOf(call), kind: 'guarded' });
  }

  for (const ifStmt of ifs) {
    for (const branch of [ifStmt.thenStatement, ifStmt.elseStatement]) {
      if (!branch || ts.isIfStatement(branch)) continue; // else-if：作为它自己的语句判定
      if (!containsExit(branch)) continue;
      const fn = enclosingFunction(ifStmt);
      if (!fn) continue;
      const laterExpect = expectCalls.some(
        (call) => call.getStart(sf) > ifStmt.getEnd() && inSameFunctionScope(call, fn)
      );
      if (laterExpect) findings.push({ line: lineOf(ifStmt), kind: 'early-exit' });
    }
  }

  findings.sort((a, b) => a.line - b.line || (a.kind < b.kind ? -1 : 1));
  for (const finding of findings) finding.text = (lines[finding.line - 1] || '').trim().slice(0, 110);
  return findings;
}

function readBaseline() {
  if (!existsSync(BASELINE_FILE)) return null;
  try {
    const parsed = JSON.parse(readFileSync(BASELINE_FILE, 'utf8'));
    if (!parsed || typeof parsed !== 'object' || !parsed.files || typeof parsed.files !== 'object') return null;
    if (!Object.values(parsed.files).every((count) => Number.isInteger(count) && count >= 0)) return null;
    return parsed;
  } catch {
    return null;
  }
}

function selftest() {
  const cases = [
    ['clean: unconditional assertions around a click guard', 0, `
      test('x', async ({ page }) => {
        expect(await page.title()).toBeTruthy();
        const tab = page.locator('button');
        if (await tab.isVisible()) { await tab.click(); }
        await expect(page.locator('h1')).toBeVisible();
      });`],
    ['guarded: expect inside an if branch', 1, `
      test('x', async ({ apiContext }) => {
        const response = await apiContext.get('/api/x');
        if (response.ok()) {
          const data = await response.json();
          expect(data).toBeTruthy();
        }
      });`],
    ['guarded: original settings-permissions shape (nested ifs)', 1, `
      test('x', async ({ page }) => {
        const liveRegion = page.locator('[aria-live]');
        if (await liveRegion.count() > 0) {
          const toggle = page.locator('input[type="checkbox"]').first();
          if (await toggle.isVisible()) {
            await toggle.click();
            const announcement = await liveRegion.textContent();
            if (announcement) {
              expect(announcement).toMatch(/updated/i);
            }
          }
        }
      });`],
    ['early-exit: bail out before the assertions', 1, `
      test('x', async ({ page }) => {
        const hasContent = await page.locator('.summary-card').count() > 0;
        if (!hasContent) {
          return;
        }
        await expect(page.locator('.metric')).toBeVisible();
      });`],
    ['early-exit: loop continue', 1, `
      test('x', async ({ page }) => {
        for (const row of await page.locator('tr').all()) {
          if ((await row.count()) === 0) continue;
          expect(await row.textContent()).toBeTruthy();
        }
      });`],
    ['guarded: ternary with assertions on both sides', 2, `
      test('x', async ({ page }) => {
        const hasTable = await page.locator('table').count() > 0;
        await hasTable
          ? expect(page.locator('table')).toBeVisible()
          : expect(page.locator('.empty-state')).toBeVisible();
      });`],
    ['guarded: short-circuit &&', 1, `
      test('x', async ({ page }) => {
        const has = await page.locator('table').count() > 0;
        await has && expect(page.locator('table')).toBeVisible();
      });`],
    ['guarded: expect inside a callback within a branch', 1, `
      test('x', async ({ page }) => {
        const rows = await page.locator('tr').all();
        if (rows.length > 0) {
          rows.forEach((row) => expect(row).toBeTruthy());
        }
      });`],
    ['clean: early exit with no assertion afterwards', 0, `
      test('x', async ({ page }) => {
        const tab = page.locator('button');
        if (!(await tab.isVisible())) {
          return;
        }
        await tab.click();
      });`],
    ['clean: assertion before the early exit does not count', 0, `
      test('x', async ({ page }) => {
        await expect(page.locator('h1')).toBeVisible();
        const tab = page.locator('button');
        if (!(await tab.isVisible())) {
          return;
        }
        await tab.click();
      });`],
    ['early-exit: else-if chain counts each guard', 2, `
      test('x', async ({ page }) => {
        const a = await page.locator('table').count();
        if (a > 0) {
          return;
        } else if (a === 0) {
          return;
        }
        expect(a).toBe(-1);
      });`],
    ['clean: test.expect alias still recognised', 1, `
      test('x', async ({ page }) => {
        if (await page.locator('table').isVisible()) {
          await test.expect(page.locator('td').first()).toBeVisible();
        }
      });`],
  ];
  let pass = 0;
  for (const [name, expected, source] of cases) {
    const found = scanSource('snippet.spec.ts', source).length;
    const ok = found === expected;
    if (ok) pass += 1;
    else console.error(`FAIL selftest ${name}: expected ${expected}, got ${found}`);
  }
  console.log(`${pass === cases.length ? 'PASS' : 'FAIL'} selftest ${pass}/${cases.length} snippets`);
  return pass === cases.length;
}

if (has('--selftest')) process.exit(selftest() ? 0 : 1);

const files = walk(SPEC_ROOT);
const results = files.map((file) => ({
  file: path.relative(ROOT, file).split(path.sep).join('/'),
  findings: scanSource(file, readFileSync(file, 'utf8')),
}));
const count = (result) => result.findings.length;

if (has('--update-baseline')) {
  const next = { note: BASELINE_NOTE, updated: new Date().toISOString(), files: {} };
  for (const result of results) if (count(result)) next.files[result.file] = count(result);
  next.total = Object.values(next.files).reduce((sum, value) => sum + value, 0);
  writeFileSync(BASELINE_FILE, JSON.stringify(next, null, 2) + '\n');
  console.log(`baseline written: ${next.total} conditional assertions in ${Object.keys(next.files).length} spec files`);
  process.exit(0);
}

const baseline = readBaseline();
if (!baseline) {
  console.error(`FAIL cannot read ${path.relative(ROOT, BASELINE_FILE)} — run with --update-baseline to create it`);
  process.exit(1);
}

let failed = false;
let lowered = false;
const nextFiles = { ...baseline.files };
const baselineTotal = Object.values(baseline.files).reduce((sum, value) => sum + value, 0);
let currentTotal = 0;
for (const result of results) {
  const allowed = baseline.files[result.file] ?? 0;
  const actual = count(result);
  currentTotal += actual;
  if (actual > allowed) {
    failed = true;
    console.error(`FAIL ${result.file}: ${actual} conditional assertions, baseline ${allowed} (+${actual - allowed})`);
    for (const finding of result.findings) console.error(`  ${finding.line}: [${finding.kind}] ${finding.text}`);
  } else if (actual < allowed) {
    lowered = true;
    nextFiles[result.file] = actual;
    console.log(`LOWER ${result.file}: ${allowed} -> ${actual}`);
  }
  if (has('--list') && actual) {
    for (const finding of result.findings) console.log(`${result.file}:${finding.line}: [${finding.kind}] ${finding.text}`);
  }
}
for (const file of Object.keys(baseline.files)) {
  if (!results.some((result) => result.file === file)) {
    lowered = true;
    delete nextFiles[file];
    console.log(`LOWER ${file}: removed from baseline (file no longer exists)`);
  }
}

if (lowered) {
  if (has('--check')) {
    console.log(`note: baseline can be lowered ${baselineTotal} -> ${currentTotal}; run: node scripts/check-conditional-assert.mjs --update-baseline`);
  } else {
    const next = { note: BASELINE_NOTE, updated: new Date().toISOString(), files: {} };
    for (const [file, value] of Object.entries(nextFiles).sort(([a], [b]) => (a < b ? -1 : 1))) {
      if (value) next.files[file] = value;
    }
    next.total = Object.values(next.files).reduce((sum, value) => sum + value, 0);
    writeFileSync(BASELINE_FILE, JSON.stringify(next, null, 2) + '\n');
    console.log(`baseline lowered ${baselineTotal} -> ${next.total}`);
  }
}
if (failed) process.exit(1);
console.log(`OK conditional assertions ${currentTotal} (baseline ${baselineTotal}) across ${files.length} spec files`);
