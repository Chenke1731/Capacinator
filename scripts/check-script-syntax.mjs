#!/usr/bin/env node
/**
 * 脚本语法检查（盲审 2026-11-22，C 项）——没有登记自检的工具脚本，至少要能被解析。
 *
 * 背景：scripts/ 下的 TypeScript 不在任何 tsconfig 的 include 里（根配置只有
 * src 与 shared），全靠 tsx 运行时转译；一个语法坏掉的脚本在"验证工具变更"
 * 里可以零检查通过。本脚本只回答"能不能解析"，不是语义检查：
 *   --sh    <files…>  sh -n（钩子与构建脚本）
 *   --parse <files…>  .ts/.tsx 走 esbuild 转译；.js/.mjs/.cjs 走 node --check
 *   --jest  <config…> 用该配置 --listTests，必须成功且至少列出一条
 *
 * 没给文件、或给了不认识的后缀，一律红——"没有可检查的东西"不等于通过。
 *
 * 用法：node scripts/check-script-syntax.mjs (--sh | --parse) <files…> | --jest <config…> | --selftest
 * 退出码：0 = 通过，1 = 有文件解析失败 / 入参不合法 / 自检失败。
 */
import { spawnSync } from 'node:child_process';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const argv = process.argv.slice(2);

function parseFile(file) {
  const ext = path.extname(file);
  if (['.ts', '.tsx', '.mts', '.cts'].includes(ext)) {
    try {
      require('esbuild').transformSync(readFileSync(file, 'utf8'), {
        loader: ext === '.tsx' ? 'tsx' : 'ts',
        sourcefile: file,
      });
      return null;
    } catch (error) {
      return error.message;
    }
  }
  if (['.js', '.mjs', '.cjs'].includes(ext)) {
    const result = spawnSync(process.execPath, ['--check', file], { encoding: 'utf8' });
    return result.status === 0 ? null : `${result.stderr || result.stdout}`.trim();
  }
  return `unsupported extension "${ext}" — add it to scripts/check-script-syntax.mjs or map the file explicitly`;
}

function shSyntax(file) {
  const result = spawnSync('sh', ['-n', file], { encoding: 'utf8' });
  return result.status === 0 ? null : `${result.stderr || ''}`.trim();
}

/**
 * Jest 配置冒烟：用这份配置列一遍测试，必须成功且至少列出一条。配置坏了、
 * 或者 roots 改到匹配不到任何测试，都会在这里红，而不是等到全量测试时才发现。
 */
function jestSmoke(config) {
  const result = spawnSync('npx', ['jest', '--config', config, '--listTests'], { encoding: 'utf8' });
  if (result.status !== 0) return `${result.stderr || result.stdout}`.trim();
  const listed = result.stdout.split('\n').map((line) => line.trim()).filter(Boolean);
  return listed.length ? null : `jest --config ${config} --listTests succeeded but listed no test`;
}

/** @returns {boolean} true = 全部通过 */
export function run(mode, files) {
  if (mode === '--jest') {
    if (!files.length) {
      console.error('FAIL --jest: no config given — nothing was checked');
      return false;
    }
    let bad = 0;
    for (const config of files) {
      const problem = jestSmoke(config);
      if (problem) {
        bad += 1;
        console.error(`✗ ${config}: ${problem.split('\n').slice(0, 8).join('\n  ')}`);
      }
    }
    console.log(bad ? `✗ ${bad}/${files.length} jest config(s) fail the smoke` : `✓ ${files.length} jest config(s) list tests`);
    return bad === 0;
  }
  if (!files.length) {
    console.error(`FAIL ${mode}: no files given — nothing was checked`);
    return false;
  }
  let bad = 0;
  for (const file of files) {
    const problem = mode === '--sh' ? shSyntax(file) : parseFile(file);
    if (problem) {
      bad += 1;
      console.error(`✗ ${file}: ${problem.split('\n').slice(0, 6).join('\n  ')}`);
    }
  }
  console.log(bad ? `✗ ${bad}/${files.length} file(s) fail to parse` : `✓ ${files.length} file(s) parse (${mode})`);
  return bad === 0;
}

function selftest() {
  const dir = mkdtempSync(path.join(tmpdir(), 'syntax-selftest-'));
  const make = (name, text) => {
    const file = path.join(dir, name);
    writeFileSync(file, text);
    return file;
  };
  const goodTs = make('good.ts', 'export const x: number = 1;\n');
  const badTs = make('bad.ts', 'export const x: number = {;\n');
  const goodMjs = make('good.mjs', 'import path from "node:path";\nconsole.log(path.sep);\n');
  const badMjs = make('bad.mjs', 'const = 1;\n');
  const goodSh = make('good.sh', 'if [ -n "$1" ]; then\n  echo "$1"\nfi\n');
  const badSh = make('bad.sh', 'if [ -n "$1" ]; then\n  echo "$1"\n');
  const odd = make('odd.txt', 'not code\n');
  const brokenJest = make('jest.broken.cjs', 'module.exports = { testEnvironment: "node", roots: ["<rootDir>/no-such-dir"] };\n');

  const cases = [
    ['valid TypeScript passes', () => run('--parse', [goodTs]), true],
    ['broken TypeScript fails', () => run('--parse', [badTs]), false],
    ['valid ESM passes', () => run('--parse', [goodMjs]), true],
    ['broken ESM fails', () => run('--parse', [badMjs]), false],
    ['valid shell passes', () => run('--sh', [goodSh]), true],
    ['unterminated shell if fails', () => run('--sh', [badSh]), false],
    ['unknown extension fails instead of passing', () => run('--parse', [odd]), false],
    ['no files fails instead of passing', () => run('--parse', []), false],
    // 真实配置：主 Jest 配置必须能列出测试；指向空目录的配置必须红
    ['real jest config lists tests', () => run('--jest', ['jest.config.cjs']), true],
    ['jest config matching no test fails', () => run('--jest', [brokenJest]), false],
    ['no jest config fails instead of passing', () => run('--jest', []), false],
  ];
  // 被测函数自己会打印；自检只留结论行
  const original = { log: console.log, error: console.error };
  console.log = () => {};
  console.error = () => {};
  const outcomes = cases.map(([name, execute, expected]) => [name, execute() === expected]);
  console.log = original.log;
  console.error = original.error;
  rmSync(dir, { recursive: true, force: true });

  let pass = 0;
  for (const [name, ok] of outcomes) {
    if (ok) pass += 1;
    console.log(`${ok ? 'PASS' : 'FAIL'} selftest ${name}`);
  }
  console.log(`${pass === outcomes.length ? 'PASS' : 'FAIL'} selftest check-script-syntax: ${pass}/${outcomes.length}`);
  return pass === outcomes.length;
}

const mode = argv[0];
if (mode === '--selftest') process.exit(selftest() ? 0 : 1);
if (mode !== '--sh' && mode !== '--parse' && mode !== '--jest') {
  console.error('usage: node scripts/check-script-syntax.mjs (--sh | --parse) <files…> | --jest <config…> | --selftest');
  process.exit(1);
}
process.exit(run(mode, argv.slice(1).filter(Boolean)) ? 0 : 1);
