#!/usr/bin/env node
/**
 * 钩子依赖基线（2026-12-01，三方评审 Codex 抓到的漏项之后）。
 *
 * 事实：IterationTimeline 的 placements 漏了 openIterationId，eslint 的 react-hooks/exhaustive-deps
 * 当时就把"missing dependency"报出来了——但只是警告。警告不拦提交，于是用键盘打开历史迭代时
 * 节点名沿用旧的避让结果，一直带到评审才被看见。会报但不拦的信号等于没报。
 *
 * 全库有 24 处 missing（多为"只在挂载时跑一次"的有意写法），不能一刀切改成报错。做法与
 * 条件断言基线一致：存量冻结在 scripts/lib/hook-deps-baseline.json，只降不升——
 *   - 暂存的 client 源文件里出现基线之外的 missing dependency → 拦提交，并指出是哪一个；
 *   - 基线里已不再出现的条目 → 提示可移除（--write-baseline 时顺手移除）。
 * "unnecessary dependency" 仍只是警告，不在此管。
 *
 * 机制切片：钩子回调引用 × 依赖数组（闭包陈旧）。触发时机：提交时刻（暂存的 client ts/tsx）。
 * 用法：
 *   node scripts/check-hook-deps.mjs                 # 查暂存文件（pre-commit 用）
 *   node scripts/check-hook-deps.mjs --all           # 查全部 client 源文件
 *   node scripts/check-hook-deps.mjs --write-baseline # 把当前存量写成基线（在 --all 之后用）
 *   node scripts/check-hook-deps.mjs --selftest      # 自测：真实文件变异必红
 * 退出码：0 = 通过；1 = 有基线之外的漏依赖。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const here = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(here, '..');
const BASELINE = path.join(here, 'lib', 'hook-deps-baseline.json');

/** 从 eslint 的一条消息里取 (hook, 缺的依赖名)；不是 missing-dependency 消息返回 null */
export function parseMissing(message) {
  const m = message.match(/React Hook (?:React\.)?(use\w+) has (?:a missing dependency|missing dependencies): (.+?)\.(?: Either|$)/);
  if (!m) return null;
  const names = [...m[2].matchAll(/'([^']+)'/g)].map((x) => x[1]).sort();
  return { hook: m[1], names };
}

/** 基线键：文件 | 钩子 | 缺的依赖（排序）。行号会随编辑漂移，不进行键。 */
export function keyOf(relFile, missing) {
  return `${relFile}|${missing.hook}|${missing.names.join(',')}`;
}

export function loadBaseline() {
  if (!fs.existsSync(BASELINE)) return new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(BASELINE, 'utf8'));
    return new Set(Array.isArray(parsed?.missing) ? parsed.missing.map(String) : []);
  } catch {
    return new Set();
  }
}

/** 跑 eslint（只取 exhaustive-deps 的 missing），返回 Map<文件, Set<键>> */
export function collect(files) {
  const out = new Map();
  if (!files.length) return out;
  // 直接调 eslint 的入口文件：不经 npx（它会打印一行 npm notice，且更慢）
  const raw = execFileSync(process.execPath, [path.join(root, 'node_modules', 'eslint', 'bin', 'eslint.js'), '--format', 'json', ...files], { cwd: root, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 });
  for (const entry of JSON.parse(raw)) {
    const rel = path.relative(root, entry.filePath).split(path.sep).join('/');
    for (const msg of entry.messages) {
      if (msg.ruleId !== 'react-hooks/exhaustive-deps') continue;
      const missing = parseMissing(msg.message);
      if (!missing) continue;
      if (!out.has(rel)) out.set(rel, new Set());
      out.get(rel).add(keyOf(rel, missing));
    }
  }
  return out;
}

const stagedClientFiles = () => execFileSync('git', ['diff', '--cached', '--name-only', '--diff-filter=ACMR', '--', 'client/src'], { cwd: root, encoding: 'utf8' })
  .split('\n').filter((f) => /\.tsx?$/.test(f) && fs.existsSync(path.join(root, f)));

function check(files) {
  const found = collect(files);
  const baseline = loadBaseline();
  const fresh = [], gone = [];
  for (const [file, keys] of found) for (const k of keys) if (!baseline.has(k)) fresh.push(k);
  for (const k of baseline) if (found.has(k.split('|')[0]) && ![...found.get(k.split('|')[0])].includes(k)) gone.push(k);
  return { found, fresh, gone };
}

function selfTest() {
  const script = fileURLToPath(import.meta.url);
  const run = (args) => { const r = spawnSync(process.execPath, [script, ...args], { cwd: root, encoding: 'utf8' }); return { status: r.status, text: r.stdout + r.stderr }; };
  let failed = 0;
  const expect = (name, ok, detail) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) { failed += 1; if (detail) console.log(String(detail).slice(0, 600)); } };

  // 解析：单数 / 复数 / 非 missing
  expect('解析单数 missing', JSON.stringify(parseMissing("React Hook useMemo has a missing dependency: 'openIterationId'. Either include it or remove the dependency array.")) === JSON.stringify({ hook: 'useMemo', names: ['openIterationId'] }));
  expect('解析复数 missing（and 连接）', JSON.stringify(parseMissing("React Hook useEffect has missing dependencies: 'a', 'b', and 'c'. Either include them or remove the dependency array.").names) === JSON.stringify(['a', 'b', 'c']));
  expect('unnecessary 不是 missing', parseMissing("React Hook useMemo has unnecessary dependencies: 'laneWidth' and 'range'. Either exclude them or remove the dependency array.") === null);
  expect('键里不含行号', keyOf('a.tsx', { hook: 'useEffect', names: ['x'] }) === 'a.tsx|useEffect|x');

  // 真实文件变异：把 IterationTimeline.tsx 复制到同目录（沿用项目 eslint 配置），去掉刚补的依赖 → 必红
  const src = path.join(root, 'client/src/components/iterations/IterationTimeline.tsx');
  const text = fs.readFileSync(src, 'utf8');
  const withDep = '[lanes, laneWidth, range, hoveredId, openIterationId, today, rootRem]';
  if (!text.includes(withDep)) { expect('源文件里能找到 placements 的依赖数组（含 openIterationId）', false, '找不到，测试前提变了，先更新本自测'); }
  else {
    const mutant = text.replace(withDep, '[lanes, laneWidth, range, hoveredId, today, rootRem]');
    const probeDir = fs.mkdtempSync(path.join(path.dirname(src), '.hook-deps-probe-'));
    try {
      const probe = path.join(probeDir, 'IterationTimeline.tsx');
      fs.writeFileSync(probe, mutant);
      const rel = path.relative(root, probe).split(path.sep).join('/');
      const m = collect([rel]);
      const keys = [...(m.get(rel) ?? [])];
      expect('变异（去掉 openIterationId）→ 报出 missing，且不在基线里', keys.some((k) => k.endsWith('|openIterationId')) && keys.some((k) => !loadBaseline().has(k)), keys.join(' ; '));
      fs.writeFileSync(probe, text);
      const clean = [...(collect([rel]).get(rel) ?? [])];
      expect('还原后 → 没有 missing', clean.length === 0, clean.join(' ; '));
    } finally {
      fs.rmSync(probeDir, { recursive: true, force: true });
    }
  }
  // 现状：全部 client 源文件里没有基线之外的 missing
  const all = run(['--all']);
  expect('全库：没有基线之外的漏依赖', all.status === 0, all.text);
  console.log(failed ? '✗ SELF_TEST FAIL：钩子依赖基线' : '✓ SELF_TEST PASS：钩子依赖基线');
  process.exit(failed ? 1 : 0);
}

const args = process.argv.slice(2);
if (args.includes('--selftest')) {
  selfTest();
} else if (args.includes('--write-baseline')) {
  const files = execFileSync('git', ['ls-files', '--', 'client/src'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f));
  const found = collect(files);
  const keys = [...new Set([...found.values()].flatMap((s) => [...s]))].sort();
  fs.writeFileSync(BASELINE, JSON.stringify({ _comment: 'react-hooks/exhaustive-deps 的 missing dependency 存量（只降不升）。新增即拦提交；修掉一处就 --write-baseline 刷新。', missing: keys }, null, 1) + '\n');
  console.log(`已写入 ${keys.length} 条基线 → ${path.relative(root, BASELINE)}`);
} else {
  const files = args.includes('--all')
    ? execFileSync('git', ['ls-files', '--', 'client/src'], { cwd: root, encoding: 'utf8' }).split('\n').filter((f) => /\.tsx?$/.test(f) && fs.existsSync(path.join(root, f)))
    : stagedClientFiles();
  if (!files.length) process.exit(0);
  const { fresh, gone } = check(files);
  for (const k of fresh) {
    const [file, hook, names] = k.split('|');
    console.error(`✗ ${file}：${hook} 的依赖数组漏了 ${names.split(',').join('、')}（回调里读到了它，依赖里没列——结果会陈旧）`);
  }
  if (fresh.length) {
    console.error('✗ 钩子依赖：新增的漏依赖不许提交。把它加进依赖数组；确实只想跑一次的，写 eslint-disable 并注明理由。');
    process.exit(1);
  }
  for (const k of gone) console.log(`基线条目已不再出现，可移除：${k}`);
  console.log(`✓ hook deps 通过：${files.length} 个文件，没有基线之外的漏依赖`);
}
