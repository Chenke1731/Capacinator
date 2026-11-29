#!/usr/bin/env node
/**
 * 交付声明闸（2026-11-29，I56 里程碑文字标签事故的元根因处置）。
 *
 * 事故链：台账行标"完成待验收"时只写了"探针通过"，没有任何一步看过实物；隔天同页同族再犯；
 * 修正版在三项检查全绿的情况下文字全是灰的，还报了"全过"。共同点不是哪一条规矩没执行，而是
 * 结论可以在没有任何"会失败"的证据的情况下被写下，写下的地方没有闸门。
 *
 * 机制切片：声明 × 证据绑定（源内容戳 × 证据类型 × 证据存在）——此前没有任何防线管"一条完成
 *   声明对不对得上它声称验证过的那份代码"。
 * 触发时机：声明时刻——台账行标成"完成待验收"的那次提交，以及其后任何改动到该行声明源文件的提交。
 *
 * 规则：
 * 1. 一行首次写成"待验收"（"完成待验收"及任何含"待验收"的状态写法，空格、标点不算数），必须带：
 *      源{路径,路径}        这条结论覆盖哪些源文件或目录（仓库相对路径，逗号分隔）
 *      红证{名称: 说明}     至少一条：哪个检查在坏版本上报过红、怎么红的
 *    源里有 client/ 下的 ts/tsx/css（UI 行）的另带：
 *      实物{图片,图片 @戳}  按使用者字号看过实物后留下的图（tmp/ 下即可，不进库）
 *      评审{报告.md @戳}    独立评审报告文件，戳 = 它评审的那份代码
 * 2. 行已是"完成待验收"后，声明的源文件内容一变，源内容戳就对不上：实物必须重拍、重看、换戳。
 *    评审只在首次标完成时要求新鲜。
 * 3. 没写 源{} 的存量"完成待验收"行不拦，只提示未绑定（存量 2026-12-31 前补齐或关闭）。
 *
 * 源内容戳 = 源路径下全部暂存文件的 "blob id<TAB>路径" 排序后的 sha1 前 10 位。证据是对着哪一份
 * 代码做的，用内容绑定，不看文件时间（检出、换机器都不会让它假新鲜或假过期）。
 *
 * 它拦不住什么（如实）：
 *   - 实物图存在且新鲜，不等于有人认真看过；红证是自述；它不检查图的内容（空白图、旧图改名都过得去）。
 *   - 源{} 写得窄——漏掉真正改动的文件——它发现不了。
 *   - 三个入口都能被操作机器的人跳过（--no-verify、改钩子）；跳过后留下的痕迹是台账行里的戳与源文件
 *     对不上，任何时候跑 npm run verify:claims 都能查出来。
 *   它把"忘了看"从默认变成必须绕过去的动作，并把每条声明与那份代码钉在一起，让汇报里的结论可以倒查。
 *
 * 用法：
 *   node scripts/check-delivery-claims.mjs                    # 检查（pre-commit 用，按暂存树）
 *   node scripts/check-delivery-claims.mjs --stamp 路径,路径   # 打印 源{}、源内容戳与两个凭证的写法
 *   node scripts/check-delivery-claims.mjs --selftest         # 自测（临时仓库）
 * 退出码：0 = 通过；1 = 拦下。
 */
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { createHash } from 'node:crypto';
import { execFileSync, spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const LEDGER = 'docs/plans/ledger.md';
const PENDING = '完成待验收';
const ID_RE = /^[A-Z][A-Z0-9-]*\d+[a-z]?$/;
const UI_FILE = /^client\/src\/.*\.(?:tsx|ts|css)$/;
// "源"前面不紧贴汉字：来源{…}、资源{…} 不是标记
const TOKENS = {
  source: /(?<![\u4e00-\u9fff])源\{([^}]*)\}/g,
  look: /实物\{([^}]*)\}/g,
  review: /评审\{([^}]*)\}/g,
  red: /红证\{([^}]*)\}/g,
};

const splitList = (text) => text.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
/** "图,图 @戳" → { items, stamp } */
const withStamp = (body) => {
  const m = body.match(/^(.*?)\s*@([0-9a-f]{10})\s*$/s);
  return m ? { items: m[1].trim(), stamp: m[2] } : { items: body.trim(), stamp: null };
};

/** 状态格里是不是"等你验收"的声明：看去掉空格和标点后是否含"待验收"——
 *  "完成待验收""完成 待验收""已完成，待验收"都算，换个写法躲不过去 */
export function isClaim(status) {
  return status.replace(/[\s/／，,、;；:：.。()（）[\]【】\-—–]/g, '').includes('待验收');
}

/** 台账行 → { id, status, pending, source[], look[], review[], red[] }；编号取行首格 " /" 之前的 token */
export function parseLedger(text) {
  const rows = new Map();
  for (const raw of (text ?? '').split(/\r?\n/)) {
    if (!raw.startsWith('|')) continue;
    const cells = raw.split(/(?<!\\)\|/).slice(1).map((c) => c.trim());
    const id = (cells[0] ?? '').split(/\s+\/\s+/)[0].trim();
    if (!ID_RE.test(id)) continue;
    const grab = (re) => [...raw.matchAll(re)].map((m) => m[1].trim());
    rows.set(id, {
      id,
      status: cells[1] ?? '',
      pending: isClaim(cells[1] ?? ''),
      source: grab(TOKENS.source).flatMap(splitList),
      look: grab(TOKENS.look).map(withStamp),
      review: grab(TOKENS.review).map(withStamp),
      red: grab(TOKENS.red).filter(Boolean),
    });
  }
  return rows;
}

const git = (repo, args) => execFileSync('git', ['-C', repo, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
const show = (repo, spec) => {
  try { return git(repo, ['show', spec]); } catch { return null; }
};

/** 暂存区里这些路径下的全部文件及其 blob id */
export function indexEntries(repo, paths) {
  if (!paths.length) return [];
  return git(repo, ['ls-files', '-s', '--', ...paths])
    .split('\n').filter(Boolean)
    .map((line) => {
      const [meta, file] = line.split('\t');
      return { sha: meta.split(' ')[1], path: file };
    });
}

export function sourceStamp(repo, paths) {
  const entries = indexEntries(repo, paths);
  if (!entries.length) return { stamp: null, files: [] };
  const digest = entries.map((e) => `${e.sha}\t${e.path}`).sort().join('\n');
  return { stamp: createHash('sha1').update(digest).digest('hex').slice(0, 10), files: entries.map((e) => e.path) };
}

/** 一条"完成待验收"的行：返回 { bound, errors }；transition = 本次提交首次标成完成 */
export function checkRow(repo, row, { transition }) {
  if (!row.source.length) {
    // 首次标完成必须声明源——不声明就成了"存量行"，等于给自己开豁免
    return transition
      ? { bound: true, errors: ['缺 源{路径,路径}：写清这条结论覆盖哪些源文件或目录'] }
      : { bound: false, errors: [] };
  }
  const { stamp, files } = sourceStamp(repo, row.source);
  if (!stamp) return { bound: true, errors: [`源{} 在暂存区里没有文件：${row.source.join('、')}`] };
  const ui = files.some((f) => UI_FILE.test(f));
  const errors = [];
  if (transition && !row.red.length) errors.push('缺 红证{…}：至少写一条"哪个检查在坏版本上报过红、怎么红的"');
  if (ui && !row.look.length) errors.push('UI 行缺 实物{图,图 @源内容戳}');
  for (const look of row.look) {
    const images = splitList(look.items);
    if (!images.length) errors.push('实物{} 里没有文件');
    for (const image of images) if (!fs.existsSync(path.join(repo, image))) errors.push(`实物图不存在：${image}`);
    if (look.stamp !== stamp) errors.push(`实物 的源内容戳是 ${look.stamp ?? '（没写）'}，当前是 ${stamp}——源文件在看过实物之后又改了：重新截图、重新看、用 --stamp 换戳`);
  }
  const reviews = row.review.map((r) => ({ ...r, items: r.items.trim() }));
  if (ui && transition && !reviews.length) errors.push('UI 行缺 评审{报告路径 @源内容戳}');
  for (const review of reviews) {
    if (!fs.existsSync(path.join(repo, review.items))) errors.push(`评审报告不存在：${review.items}`);
    if (ui && transition && review.stamp !== stamp) errors.push(`评审 的源内容戳是 ${review.stamp ?? '（没写）'}，当前是 ${stamp}——评审之后代码又改了：对当前这份代码重新评审`);
  }
  return { bound: true, errors };
}

export function runCheck(repo) {
  const stagedText = show(repo, `:${LEDGER}`);
  if (stagedText === null) return { ok: true, skipped: true };
  const staged = parseLedger(stagedText);
  const head = parseLedger(show(repo, `HEAD:${LEDGER}`) ?? '');
  const errors = [], unbound = [];
  let transitions = 0, bound = 0;
  for (const row of staged.values()) {
    if (!row.pending) continue;
    const before = head.get(row.id);
    const transition = !before || !before.pending;
    const result = checkRow(repo, row, { transition });
    if (!result.bound) { unbound.push(row.id); continue; }
    bound += 1;
    if (transition) transitions += 1;
    for (const error of result.errors) errors.push(`${row.id}：${error}`);
  }
  return { ok: errors.length === 0, errors, transitions, bound, unbound };
}

function printStamp(repo, paths) {
  const { stamp, files } = sourceStamp(repo, paths);
  if (!stamp) { console.error(`✗ 这些路径在暂存区里没有文件：${paths.join('、')}（新文件先 git add）`); process.exit(1); }
  const ui = files.some((f) => UI_FILE.test(f));
  console.log(`源{${paths.join(',')}}`);
  console.log(`源内容戳 ${stamp}（${files.length} 个文件，${ui ? 'UI 行：需要 红证 + 实物 + 评审' : '非 UI 行：需要 红证'}；按暂存区内容计算，取戳前先 git add 源文件）`);
  if (ui) {
    console.log(`实物{图1.png,图2.png @${stamp}}`);
    console.log(`评审{docs/ui-review/reviews/<日期>-<编号>.md @${stamp}}`);
  }
  console.log(stamp);
}

function selfTest() {
  const script = fileURLToPath(import.meta.url);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'delivery-claims-'));
  const g = (...args) => execFileSync('git', ['-C', dir, ...args], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'] });
  const write = (rel, content) => {
    const file = path.join(dir, rel);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, content);
  };
  // 结论走 stderr、通过走 stdout：断言看合并后的全文
  const run = () => { const r = spawnSync(process.execPath, [script, '--repo', dir], { encoding: 'utf8' }); return { status: r.status, text: r.stdout + r.stderr }; };
  const stampOf = (paths) => (spawnSync(process.execPath, [script, '--repo', dir, '--stamp', paths], { encoding: 'utf8' }).stdout.match(/\b([0-9a-f]{10})\b/) ?? [])[1];
  const header = '| 任务 | 状态 | 提交 | 改动 | 验证 | 备注 |\n|---|---|---|---|---|---|\n';
  const row = (id, status, verify) => `| ${id} / 标题 | ${status} / ZCode | abc1234 / 干净 | 改了什么 | ${verify} | 备注 |`;
  const stage = (...lines) => { write('docs/plans/ledger.md', lines.join('\n') + '\n'); g('add', '-A'); };
  let failed = false;
  const expect = (name, ok, detail) => {
    console.log(`${ok ? '✓' : '✗'} ${name}`);
    if (!ok) { failed = true; if (detail) console.log(String(detail).slice(0, 600)); }
  };
  try {
    g('init', '-q');
    g('config', 'user.email', 'selftest@example.com');
    g('config', 'user.name', 'selftest');
    write('client/src/pages/X.tsx', 'export const a = 1;\n');
    write('client/src/pages/X.css', '.x{ color: red; }\n');
    write('src/server/services/x.ts', 'export const b = 2;\n');
    // 初始提交里带一行"存量"完成行（闸门上线前就标完成的，没有 源{}）和一行进行中
    stage(header + row('I90', '进行中', '跑过一些检查') + '\n' + header + row('I92', PENDING, '旧式说明：数据来源{接口}'));
    g('commit', '-q', '-m', 'init');
    const UI = 'client/src/pages/X.tsx,client/src/pages/X.css';
    const SRV = 'src/server/services/x.ts';
    const LEGACY = '\n' + header + row('I92', PENDING, '旧式说明：数据来源{接口}');

    // 今天的事故回放：只写"探针通过"就把行标成完成
    stage(header + row('I90', PENDING, '真实 1600/2549/1366 探针通过') + LEGACY);
    let r = run();
    expect('标完成不带凭证 → 拦，点名缺 源、红证、实物、评审', r.status === 1 && /缺 源/.test(r.text) && /红证/.test(r.text) && /实物/.test(r.text) && /评审/.test(r.text), r.text);

    // 状态词换个写法（中间加空格）也是一次声明
    stage(header + row('I90', '完成 待验收', '探针通过') + LEGACY);
    r = run();
    expect('状态写成"完成 待验收"（加空格）→ 同样拦', r.status === 1 && /I90：缺 源/.test(r.text), r.text);

    const s1 = stampOf(UI);
    write('tmp/evidence/a.png', 'png');
    write('docs/ui-review/reviews/x.md', '# 评审\n');
    const tokens = (look, review = `@${s1}`) => `源{${UI}} 红证{列对齐: 英文 16px 下按钮错位 62px 报红} 实物{tmp/evidence/a.png @${look}} 评审{docs/ui-review/reviews/x.md ${review}}`;
    stage(header + row('I90', PENDING, tokens(s1)) + LEGACY);
    r = run();
    expect('凭证齐全、戳对 → 过；存量行只提示未绑定，"来源{"不被当成标记', r.status === 0 && /未绑定.*I92/.test(r.text), r.text);
    g('commit', '-q', '-m', 'deliver');

    // 源文件改了
    write('client/src/pages/X.css', '.x{ color: blue; }\n');
    g('add', '-A');
    const s2 = stampOf(UI);
    expect('源文件改了，戳跟着变', Boolean(s2) && s2 !== s1);

    // 另一行首次标完成，评审的戳还是旧代码 → 拦
    stage(header + row('I90', PENDING, tokens(s1)) + '\n' + header + row('I91', PENDING, `源{${UI}} 红证{x: y} 实物{tmp/evidence/a.png @${s2}} 评审{docs/ui-review/reviews/x.md @${s1}}`) + LEGACY);
    r = run();
    expect('首次标完成、评审的戳是旧代码 → 拦', r.status === 1 && /I91：评审 的源内容戳/.test(r.text), r.text);

    // 同一份改动让已标完成的 I90 实物过期（评审不再要求新鲜）
    expect('标完成后源文件再改 → 实物的戳对不上，拦；不追究评审', /I90：实物 的源内容戳/.test(r.text) && !/I90：评审 的源内容戳/.test(r.text), r.text);
    stage(header + row('I90', PENDING, tokens(s2, `@${s1}`)) + '\n' + header + row('I91', '进行中', '') + LEGACY);
    r = run();
    expect('重拍换戳后 → 过', r.status === 0, r.text);
    g('commit', '-q', '-m', 'fix');

    fs.rmSync(path.join(dir, 'tmp/evidence/a.png'));
    r = run();
    expect('实物图文件不在 → 拦', r.status === 1 && /实物图不存在/.test(r.text), r.text);
    write('tmp/evidence/a.png', 'png');

    stage(header + row('I90', PENDING, tokens(s2, `@${s1}`)) + '\n' + header + row('I91', PENDING, `源{${SRV}} 红证{接口: 缺字段时断言报红}`) + LEGACY);
    r = run();
    expect('后端行带 源 与 红证 → 过（不要求实物与评审）', r.status === 0, r.text);

    write('src/server/services/x.ts', 'export const b = 3;\n');
    g('add', '-A');
    r = run();
    expect('后端行的源文件改了：没有实物要重拍 → 仍过', r.status === 0, r.text);

    stage(header + row('I90', '验收通过 2026-11-30 / 用户', '') + '\n' + header + row('I91', '验收通过 2026-11-30 / 用户', '') + LEGACY);
    write('client/src/pages/X.css', '.x{ color: green; }\n');
    g('add', '-A');
    r = run();
    expect('已验收的行，源文件再改也不拦', r.status === 0, r.text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  console.log(failed ? '✗ SELF_TEST FAIL：交付声明闸' : '✓ SELF_TEST PASS：交付声明闸 11 例');
  process.exit(failed ? 1 : 0);
}

const args = process.argv.slice(2);
if (args.includes('--selftest')) {
  selfTest();
} else if (args.includes('--stamp')) {
  printStamp(args.includes('--repo') ? path.resolve(args[args.indexOf('--repo') + 1]) : process.cwd(), splitList(args[args.indexOf('--stamp') + 1] ?? ''));
} else {
  const repo = args.includes('--repo') ? path.resolve(args[args.indexOf('--repo') + 1]) : process.cwd();
  const result = runCheck(repo);
  if (result.skipped) process.exit(0);
  if (!result.ok) {
    for (const error of result.errors) console.error(`✗ ${error}`);
    console.error('✗ 交付声明闸：完成声明必须绑会失败的证据。写法：');
    console.error('    源{路径,路径}  红证{名称: 怎么红的}  实物{图,图 @源内容戳}  评审{报告.md @源内容戳}');
    console.error('    戳用 node scripts/check-delivery-claims.mjs --stamp <路径,路径> 取；代码一改戳就变，凭证要重做。');
    process.exit(1);
  }
  const note = result.unbound.length ? `；未绑定的存量完成行 ${result.unbound.length} 条（${result.unbound.slice(0, 6).join('、')}${result.unbound.length > 6 ? '…' : ''}，2026-12-31 前补齐或关闭）` : '';
  console.log(`✓ delivery claims 通过：已绑定 ${result.bound} 行${result.transitions ? `，本次新标完成 ${result.transitions} 行` : ''}${note}`);
}
