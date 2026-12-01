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
 * 触发时机：声明时刻——台账行标成待验收的那次提交，以及其后任何改动到该行声明源文件的提交。
 *
 * 规则：
 * 1. 一行写成"等你验收"的状态（提到"验收"，或"完成"带"待/等"；空格、标点不算数），必须带：
 *      源{路径,路径}        这条结论覆盖哪些源文件或目录（仓库相对路径，逗号分隔）
 *      红证{名称: 说明}     首次标完成时至少一条：哪个检查在坏版本上报过红、怎么红的
 *    源里有 client/src 下任一文件（UI 行——翻译文件也改界面）的另带：
 *      实物{图片,图片 @戳}  按使用者字号看过实物后留下的图。必须入库（建议 docs/evidence/<日期>-<编号>/），
 *                          是能解码的 PNG、不是几乎空白的图；闸门核对的是暂存区里的那份内容
 *      评审{报告.md @戳}    独立评审报告文件（同样必须入库），戳 = 它评审的那份代码
 * 2. 行待验收期间，声明的源文件内容一变，源内容戳就对不上：实物必须重拍、重看、换戳。评审只在首次要求新鲜。
 * 3. 没写 源{} 的待验收行一律拦——唯一例外是 scripts/lib/delivery-claims-baseline.json 名单里的行
 *    （闸门上线前就存在的存量；名单只减不增，当前为空）。用 --no-verify 塞进来的无标记行，下一站就会拦。
 * 4. 待验收的行不能悄悄消失或换个词：整行删除、或把状态改成不含"通过/打回/取消/撤回"的说法，都拦。
 *    （这一条比的是暂存树与上一提交；用 --no-verify 提交过的删除，只能在历史里看出那一笔少了一行。）
 *
 * 源内容戳 = 源路径下全部暂存文件的 "blob id<TAB>路径" 排序后的 sha1 前 10 位。证据是对着哪一份
 * 代码做的，用内容绑定，不看文件时间（检出、换机器都不会让它假新鲜或假过期）。
 *
 * 它防的是遗忘，不是蓄意。拦不住的（如实）：
 *   - 图的内容只查到"能解码、不是纯色"为止：拍错页面的图、旧图改名、旧报告都过得去；红证是自述。
 *     它证明的是"凭证存在、入库了、且钉在那份代码上"，证明不了"有人认真看过"。
 *   - 源{} 写得窄——漏掉真正改动的文件——它发现不了。
 *   - 状态词是自然语言：写成它认不出的词（例如只写"已交付"），这一行就不会被当成声明。
 *   - 三个入口都能被操作机器的人跳过（--no-verify、改钩子、取消钩子目录）。跳过后：带凭证的行戳会对不上，
 *     不带凭证的行不在基线名单里——两者在任何一站、任何时候跑本检查都会被拦下；但蓄意造出来的假凭证它分不出。
 *   它把"忘了看"从默认变成必须绕过去的动作，并把每条声明与那份代码钉在一起，让汇报里的结论可以倒查。
 * 2026-12-01 三方评审（Codex、Claude）后的加固：UI 判定扩到 client/src 全部文件；凭证必须入库并按暂存区内容核对
 * （此前只看工作目录里有没有这个文件——换机器、新检出里就会自拦，而塞一张不在库里的图又能过）；PNG 须能解码且非空白。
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
import zlib from 'node:zlib';

const LEDGER = 'docs/plans/ledger.md';
/** 允许不带 源{} 的存量待验收行（闸门上线前就有的）；只减不增 */
const BASELINE = 'scripts/lib/delivery-claims-baseline.json';
const ID_RE = /^[A-Z][A-Z0-9-]*\d+[a-z]?$/;
/** 界面行：源里有 client/src 下任一文件（翻译文件同样改界面，2026-12-01 起） */
const UI_FILE = /^client\/src\//;
/** 实物图的最小尺寸与"不是几乎空白"的门槛 */
const MIN_IMAGE = 64;
const MIN_COLORS = 4;
const MIN_NON_DOMINANT = 0.01;
const PNG_SIGNATURE = Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
/** 状态格里已经结案的写法：通过（验收通过/有条件通过）、打回、取消、撤回…… */
const RESOLVED = /通过|已验收|验收不通过|验收未通过|打回|驳回|拒收|取消|撤回|作废/;
/** 状态格里明确的"等你验收"说法，优先于一切 */
const CLAIM_WORDS = /待验收|等验收|请验收|待确认验收|等您验收|待你验收/;
// "源"前面不紧贴汉字：来源{…}、资源{…} 不是标记
const TOKENS = {
  source: /(?<![\u4e00-\u9fff])源\{([^}]*)\}/g,
  look: /实物\{([^}]*)\}/g,
  review: /评审\{([^}]*)\}/g,
  red: /红证\{([^}]*)\}/g,
};

const splitList = (text) => text.split(/[,，]/).map((s) => s.trim()).filter(Boolean);
const normalize = (text) => text.replace(/[\s/／，,、;；:：.。()（）[\]【】\-—–]/g, '');
/** "图,图 @戳" → { items, stamp } */
const withStamp = (body) => {
  const m = body.match(/^(.*?)\s*@([0-9a-f]{10})\s*$/s);
  return m ? { items: m[1].trim(), stamp: m[2] } : { items: body.trim(), stamp: null };
};

/** 状态格里是不是"等你验收"的声明。状态词是自然语言，穷举不了，按这个顺序判：
 *  ① 明说"待验收/等验收"→ 是；② 已结案（通过、打回、取消、撤回）→ 不是；③ 提到"验收"，或"完成"带"待/等"→ 是。 */
export function isClaim(status) {
  const s = normalize(status ?? '');
  if (CLAIM_WORDS.test(s)) return true;
  if (RESOLVED.test(s)) return false;
  return s.includes('验收') || (s.includes('完成') && /[待等]/.test(s));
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
/** 暂存区（或某个提交）里这个路径的二进制内容；没有就 null */
const showBlob = (repo, spec) => {
  try { return execFileSync('git', ['-C', repo, 'show', spec], { encoding: 'buffer', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 256 * 1024 * 1024 }); } catch { return null; }
};
/** 这个路径在暂存区（或某个提交）里存不存在 */
const inIndex = (repo, spec) => {
  try { execFileSync('git', ['-C', repo, 'cat-file', '-e', spec], { stdio: 'ignore' }); return true; } catch { return false; }
};

/** 解一张 PNG（8 位、非隔行；别的变体按"解不开"算），顺手量它是不是几乎空白：
 *  颜色种数（量化到每通道 4 位）、不是底色的像素占比。采样上限约 4 万个点。 */
export function inspectPng(buf) {
  if (buf.length < 33 || !buf.subarray(0, 8).equals(PNG_SIGNATURE)) return { decodable: false, reason: '不是 PNG 文件头' };
  let at = 8, width = 0, height = 0, depth = 0, colorType = 0, interlace = 0;
  const idat = [];
  while (at + 12 <= buf.length) {
    const len = buf.readUInt32BE(at);
    const type = buf.toString('latin1', at + 4, at + 8);
    const data = buf.subarray(at + 8, at + 8 + len);
    if (type === 'IHDR') { width = data.readUInt32BE(0); height = data.readUInt32BE(4); depth = data[8]; colorType = data[9]; interlace = data[12]; }
    else if (type === 'IDAT') idat.push(data);
    else if (type === 'IEND') break;
    at += 12 + len;
  }
  const channels = { 0: 1, 2: 3, 4: 2, 6: 4 }[colorType];
  if (!channels || depth !== 8 || interlace !== 0 || !width || !height) return { decodable: false, reason: `不支持的 PNG 变体（位深 ${depth}、颜色类型 ${colorType}、隔行 ${interlace}）`, width, height };
  let raw;
  try { raw = zlib.inflateSync(Buffer.concat(idat)); } catch { return { decodable: false, reason: '像素数据解不开（文件被截断或损坏）', width, height }; }
  const stride = width * channels;
  if (raw.length < (stride + 1) * height) return { decodable: false, reason: '像素数据不完整', width, height };
  // 逐行去滤波。只需还原，不求快：一张 5000×2600 的图约半秒
  let prev = Buffer.alloc(stride);
  const counts = new Map();
  const step = Math.max(1, Math.floor(Math.sqrt((width * height) / 40000)));
  let samples = 0;
  for (let y = 0; y < height; y += 1) {
    const ft = raw[y * (stride + 1)];
    const cur = Buffer.from(raw.subarray(y * (stride + 1) + 1, (y + 1) * (stride + 1)));
    if (ft !== 0) {
      for (let i = 0; i < stride; i += 1) {
        const a = i >= channels ? cur[i - channels] : 0;
        const b = prev[i];
        if (ft === 1) cur[i] = (cur[i] + a) & 255;
        else if (ft === 2) cur[i] = (cur[i] + b) & 255;
        else if (ft === 3) cur[i] = (cur[i] + ((a + b) >> 1)) & 255;
        else if (ft === 4) { const c = i >= channels ? prev[i - channels] : 0; const p = a + b - c; const pa = Math.abs(p - a), pb = Math.abs(p - b), pc = Math.abs(p - c); cur[i] = (cur[i] + (pa <= pb && pa <= pc ? a : pb <= pc ? b : c)) & 255; }
        else return { decodable: false, reason: `未知滤波类型 ${ft}`, width, height };
      }
    }
    if (y % step === 0) {
      for (let x = 0; x < width; x += step) {
        const o = x * channels;
        const r = cur[o], g = channels >= 3 ? cur[o + 1] : r, bl = channels >= 3 ? cur[o + 2] : r;
        const key = (channels === 4 && cur[o + 3] < 128 ? 4096 : 0) | ((r >> 4) << 8) | ((g >> 4) << 4) | (bl >> 4);
        counts.set(key, (counts.get(key) ?? 0) + 1);
        samples += 1;
      }
    }
    prev = cur;
  }
  const dominant = Math.max(...counts.values());
  const nonDominantFraction = samples ? 1 - dominant / samples : 0;
  return { decodable: true, width, height, distinctColors: counts.size, nonDominantFraction, blank: counts.size < MIN_COLORS || nonDominantFraction < MIN_NON_DOMINANT };
}

/** 自测用：写一张 8 位真彩、非隔行的 PNG。paint(x, y) → [r, g, b] */
export function encodePng(width, height, paint) {
  const raw = Buffer.alloc((width * 3 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b] = paint(x, y);
      const o = y * (width * 3 + 1) + 1 + x * 3;
      raw[o] = r; raw[o + 1] = g; raw[o + 2] = b;
    }
  }
  const chunk = (type, data) => {
    const len = Buffer.alloc(4);
    len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type, 'latin1'), data]);
    const crc = Buffer.alloc(4);
    crc.writeUInt32BE(zlib.crc32(td) >>> 0);
    return Buffer.concat([len, td, crc]);
  };
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 2;
  return Buffer.concat([PNG_SIGNATURE, chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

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

/** 基线名单：没有文件或文件坏了都按空名单算（宁可多拦） */
export function loadBaseline(repo) {
  const file = path.join(repo, BASELINE);
  if (!fs.existsSync(file)) return new Set();
  try {
    const parsed = JSON.parse(fs.readFileSync(file, 'utf8'));
    return new Set(Array.isArray(parsed?.unbound) ? parsed.unbound.map(String) : []);
  } catch {
    return new Set();
  }
}

/** 一条待验收的行：返回 { legacy, errors }；transition = 本次提交首次标成完成；legacy = 在基线名单里 */
export function checkRow(repo, row, { transition, legacy }) {
  if (!row.source.length) {
    // 不在基线名单里的行必须声明源——不管它是刚标的，还是用 --no-verify 塞进来的
    return legacy
      ? { legacy: true, errors: [] }
      : { legacy: false, errors: ['缺 源{路径,路径}：写清这条结论覆盖哪些源文件或目录'] };
  }
  const { stamp, files } = sourceStamp(repo, row.source);
  if (!stamp) return { legacy: false, errors: [`源{} 在暂存区里没有文件：${row.source.join('、')}`] };
  const ui = files.some((f) => UI_FILE.test(f));
  const errors = [];
  if (transition && !row.red.length) errors.push('缺 红证{…}：至少写一条"哪个检查在坏版本上报过红、怎么红的"');
  if (ui && !row.look.length) errors.push('UI 行缺 实物{图,图 @源内容戳}');
  for (const look of row.look) {
    const images = splitList(look.items);
    if (!images.length) errors.push('实物{} 里没有文件');
    // 核对暂存区里的那份内容，不看工作目录：图必须入库，换机器、新检出里才复核得了
    for (const image of images) {
      const blob = showBlob(repo, `:${image}`);
      if (!blob) { errors.push(`实物图没有入库（暂存区里没有这个文件）：${image}——放进仓库（如 docs/evidence/…）并 git add`); continue; }
      const png = inspectPng(blob);
      if (!png.decodable) errors.push(`实物图不是能解码的 PNG：${image}（${png.reason}）`);
      else if (png.width < MIN_IMAGE || png.height < MIN_IMAGE) errors.push(`实物图太小，当不了证据：${image}（${png.width}×${png.height}）`);
      else if (png.blank) errors.push(`实物图几乎是空白：${image}（${png.distinctColors} 种颜色，${(png.nonDominantFraction * 100).toFixed(1)}% 的像素不是底色）`);
    }
    if (look.stamp !== stamp) errors.push(`实物 的源内容戳是 ${look.stamp ?? '（没写）'}，当前是 ${stamp}——源文件在看过实物之后又改了：重新截图、重新看、用 --stamp 换戳`);
  }
  const reviews = row.review.map((r) => ({ ...r, items: r.items.trim() }));
  if (ui && transition && !reviews.length) errors.push('UI 行缺 评审{报告路径 @源内容戳}');
  for (const review of reviews) {
    if (!inIndex(repo, `:${review.items}`)) errors.push(`评审报告没有入库（暂存区里没有这个文件）：${review.items}`);
    if (ui && transition && review.stamp !== stamp) errors.push(`评审 的源内容戳是 ${review.stamp ?? '（没写）'}，当前是 ${stamp}——评审之后代码又改了：对当前这份代码重新评审`);
  }
  return { legacy: false, errors };
}

export function runCheck(repo) {
  const stagedText = show(repo, `:${LEDGER}`);
  if (stagedText === null) return { ok: true, skipped: true };
  const staged = parseLedger(stagedText);
  const head = parseLedger(show(repo, `HEAD:${LEDGER}`) ?? '');
  const baseline = loadBaseline(repo);
  const errors = [], unbound = [], settled = [];
  let transitions = 0, bound = 0;
  for (const row of staged.values()) {
    if (!row.pending) continue;
    const before = head.get(row.id);
    const transition = !before || !before.pending;
    const result = checkRow(repo, row, { transition, legacy: baseline.has(row.id) });
    if (result.legacy) { unbound.push(row.id); continue; }
    bound += 1;
    if (transition) transitions += 1;
    for (const error of result.errors) errors.push(`${row.id}：${error}`);
  }
  // 上一提交里待验收的行，不能悄悄消失或换个词：收尾要写明结案（验收通过 / 打回 / 取消 / 撤回）
  for (const [id, before] of head) {
    if (!before.pending) continue;
    const after = staged.get(id);
    if (!after) { errors.push(`${id}：待验收的行被整行删除——要收尾请把状态写成"验收通过…"或"打回/取消/撤回…"`); continue; }
    if (!after.pending && !RESOLVED.test(normalize(after.status))) errors.push(`${id}：待验收的状态被改成了"${after.status}"——撤回完成声明要写明"撤回/打回/取消"`);
  }
  for (const id of baseline) {
    const row = staged.get(id);
    if (!row || !row.pending || row.source.length) settled.push(id);
  }
  return { ok: errors.length === 0, errors, transitions, bound, unbound, settled };
}

function printStamp(repo, paths) {
  const { stamp, files } = sourceStamp(repo, paths);
  if (!stamp) { console.error(`✗ 这些路径在暂存区里没有文件：${paths.join('、')}（新文件先 git add）`); process.exit(1); }
  const ui = files.some((f) => UI_FILE.test(f));
  console.log(`源{${paths.join(',')}}`);
  console.log(`源内容戳 ${stamp}（${files.length} 个文件，${ui ? 'UI 行：需要 红证 + 实物 + 评审' : '非 UI 行：需要 红证'}；按暂存区内容计算，取戳前先 git add 源文件）`);
  if (ui) {
    console.log(`实物{docs/evidence/<日期>-<编号>/图1.png,图2.png @${stamp}}   ← 图要入库并 git add`);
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
  const row = (id, status, verify = '') => `| ${id} / 标题 | ${status} / ZCode | abc1234 / 干净 | 改了什么 | ${verify} | 备注 |`;
  const stage = (...lines) => { write('docs/plans/ledger.md', lines.filter(Boolean).join('\n') + '\n'); g('add', '-A'); };
  // 临时仓库里没有钩子：g('commit') 就是"用 --no-verify 提交"的等价物
  const bypassCommit = () => g('commit', '-q', '-m', 'bypass');
  const baseline = (ids) => write('scripts/lib/delivery-claims-baseline.json', JSON.stringify({ unbound: ids }) + '\n');
  let passed = 0, failed = 0;
  const expect = (name, ok, detail) => {
    if (ok) passed += 1; else { failed += 1; console.log(`✗ ${name}`); if (detail) console.log(String(detail).slice(0, 700)); }
  };
  try {
    g('init', '-q');
    g('config', 'user.email', 'selftest@example.com');
    g('config', 'user.name', 'selftest');
    write('client/src/pages/X.tsx', 'export const a = 1;\n');
    write('client/src/pages/X.css', '.x{ color: red; }\n');
    write('src/server/services/x.ts', 'export const b = 2;\n');
    baseline(['I92']);
    // 初始提交：一行进行中、一行闸门上线前就待验收的存量行（没有 源{}，在基线名单里）
    stage(header + row('I90', '进行中', '跑过一些检查'), header + row('I92', '完成待验收', '旧式说明：数据来源{接口}'));
    g('commit', '-q', '-m', 'init');
    const UI = 'client/src/pages/X.tsx,client/src/pages/X.css';
    const SRV = 'src/server/services/x.ts';
    const LEGACY = header + row('I92', '完成待验收', '旧式说明：数据来源{接口}');

    // 今天的事故回放：只写"探针通过"就把行标成完成
    stage(header + row('I90', '完成待验收', '真实 1600/2549/1366 探针通过'), LEGACY);
    let r = run();
    expect('标完成不带凭证 → 拦，点名缺 源、红证、实物、评审', r.status === 1 && /I90：缺 源/.test(r.text) && /红证/.test(r.text) && /实物/.test(r.text) && /评审/.test(r.text), r.text);

    // 状态词变体
    for (const [wording, name] of [['完成 待验收', '加空格'], ['已完成（等验收）', '换同义词"已完成（等验收）"'], ['Done, 完成等验收', '换语序']]) {
      stage(header + row('I90', wording, '探针通过'), LEGACY);
      r = run();
      expect(`状态写成"${wording}"（${name}）→ 同样拦`, r.status === 1 && /I90：缺 源/.test(r.text), r.text);
    }

    // 用 --no-verify 塞进来的无标记行：下一站必须拦，不能混成"存量行"
    stage(header + row('I90', '进行中', ''), header + row('I93', '完成待验收', '探针通过'), LEGACY);
    bypassCommit();
    write('README.md', 'an unrelated change\n');
    g('add', '-A');
    r = run();
    expect('无标记的完成行被 --no-verify 塞进来后，下一站 → 拦，不当成存量行', r.status === 1 && /I93：缺 源/.test(r.text) && !/未绑定.*I93/.test(r.text), r.text);
    // 结案后才放行：状态写明"撤回"
    stage(header + row('I90', '进行中', ''), header + row('I93', '撤回完成声明（凭证不全）', ''), LEGACY);
    r = run();
    expect('无标记行写明"撤回完成声明" → 过', r.status === 0 && /未绑定.*I92/.test(r.text), r.text);
    g('commit', '-q', '-m', 'resolve');

    const s1 = stampOf(UI);
    // 一张"有内容"的真 PNG（渐变），放在仓库里——凭证必须入库
    const richPng = encodePng(96, 96, (x, y) => [(x * 2) % 256, (y * 2) % 256, (x + y) % 256]);
    write('docs/evidence/a.png', richPng);
    write('docs/ui-review/reviews/x.md', '# 评审\n');
    const tokens = (look, review = `@${s1}`) => `源{${UI}} 红证{列对齐: 英文 16px 下按钮错位 62px 报红} 实物{docs/evidence/a.png @${look}} 评审{docs/ui-review/reviews/x.md ${review}}`;
    stage(header + row('I90', '完成待验收', tokens(s1)), LEGACY);
    r = run();
    expect('凭证齐全、戳对 → 过；基线名单里的存量行只提示，"来源{"不被当成标记', r.status === 0 && /未绑定.*I92/.test(r.text), r.text);
    g('commit', '-q', '-m', 'deliver');

    // 源文件改了
    write('client/src/pages/X.css', '.x{ color: blue; }\n');
    g('add', '-A');
    const s2 = stampOf(UI);
    expect('源文件改了，戳跟着变', Boolean(s2) && s2 !== s1);

    // 另一行首次标完成，评审的戳还是旧代码 → 拦；同一份改动让 I90 的实物过期（评审不再要求新鲜）
    stage(header + row('I90', '完成待验收', tokens(s1)), header + row('I91', '完成待验收', `源{${UI}} 红证{x: y} 实物{docs/evidence/a.png @${s2}} 评审{docs/ui-review/reviews/x.md @${s1}}`), LEGACY);
    r = run();
    expect('首次标完成、评审的戳是旧代码 → 拦', r.status === 1 && /I91：评审 的源内容戳/.test(r.text), r.text);
    expect('标完成后源文件再改 → 实物的戳对不上，拦；不追究评审', /I90：实物 的源内容戳/.test(r.text) && !/I90：评审 的源内容戳/.test(r.text), r.text);
    stage(header + row('I90', '完成待验收', tokens(s2, `@${s1}`)), LEGACY);
    r = run();
    expect('重拍换戳后 → 过', r.status === 0, r.text);
    g('commit', '-q', '-m', 'fix');

    // 凭证核对的是暂存区里的那份：图还在磁盘上、但从暂存区拿掉了 → 拦
    g('rm', '-q', '--cached', 'docs/evidence/a.png');
    r = run();
    expect('实物图从暂存区拿掉（磁盘上还在）→ 拦：没有入库', r.status === 1 && /实物图没有入库/.test(r.text), r.text);
    g('add', 'docs/evidence/a.png');

    // 几乎空白的图
    write('docs/evidence/a.png', encodePng(96, 96, () => [250, 250, 250]));
    g('add', '-A');
    r = run();
    expect('实物图是纯色 → 拦：几乎是空白', r.status === 1 && /几乎是空白/.test(r.text), r.text);
    // 被截断的图
    write('docs/evidence/a.png', richPng.subarray(0, 40));
    g('add', '-A');
    r = run();
    expect('实物图被截断 → 拦：不是能解码的 PNG', r.status === 1 && /不是能解码的 PNG/.test(r.text), r.text);
    write('docs/evidence/a.png', richPng);
    g('add', '-A');

    // 界面行判定：源里只有 client/src 下的翻译文件，同样是界面行
    write('client/src/i18n/locales/zh-CN/x.json', '{}\n');
    stage(header + row('I90', '完成待验收', tokens(s2, `@${s1}`)), header + row('I94', '完成待验收', '源{client/src/i18n/locales/zh-CN/x.json} 红证{文案: 改回旧文案用例报红}'), LEGACY);
    r = run();
    expect('源里只有 client/src 下的 json → 也算界面行，缺实物与评审 → 拦', r.status === 1 && /I94：UI 行缺 实物/.test(r.text) && /I94：UI 行缺 评审/.test(r.text), r.text);
    stage(header + row('I90', '完成待验收', tokens(s2, `@${s1}`)), header + row('I94', '撤回完成声明（试验行）', ''), LEGACY);

    stage(header + row('I90', '完成待验收', tokens(s2, `@${s1}`)), header + row('I91', '完成待验收', `源{${SRV}} 红证{接口: 缺字段时断言报红}`), LEGACY);
    r = run();
    expect('后端行带 源 与 红证 → 过（不要求实物与评审）', r.status === 0, r.text);
    g('commit', '-q', '-m', 'backend');
    write('src/server/services/x.ts', 'export const b = 3;\n');
    g('add', '-A');
    r = run();
    expect('后端行的源文件改了：没有实物要重拍 → 仍过', r.status === 0, r.text);
    g('commit', '-q', '-m', 'backend change');

    // 待验收的行被悄悄删掉或换个词（暂存树相对上一提交；用 --no-verify 提交过的删除只能在历史里看出来）
    stage(header + row('I90', '完成待验收', tokens(s2, `@${s1}`)), LEGACY);
    r = run();
    expect('待验收的行被整行删除 → 拦', r.status === 1 && /I91：待验收的行被整行删除/.test(r.text), r.text);
    stage(header + row('I90', '进行中', ''), LEGACY);
    r = run();
    expect('待验收的状态被改成"进行中" → 拦（撤回要写明）', r.status === 1 && /I90：待验收的状态被改成了/.test(r.text), r.text);
    stage(header + row('I90', '撤回完成声明（发现问题）', ''), header + row('I91', '完成待验收', `源{${SRV}} 红证{接口: 缺字段时断言报红}`), LEGACY);
    r = run();
    expect('写明"撤回完成声明" → 过', r.status === 0, r.text);
    g('commit', '-q', '-m', 'withdraw');

    // 基线名单只减不增：把存量行从名单里拿掉，它就必须绑定
    baseline([]);
    stage(header + row('I91', '完成待验收', `源{${SRV}} 红证{接口: 缺字段时断言报红}`), LEGACY);
    r = run();
    expect('存量行从基线名单移除后不带 源{} → 拦', r.status === 1 && /I92：缺 源/.test(r.text), r.text);
    baseline(['I92']);
    stage(header + row('I91', '验收通过 2026-11-30 / 用户', ''), LEGACY);
    r = run();
    expect('已验收的行，源文件再改也不拦', r.status === 0, r.text);
  } finally {
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (failed) { console.error(`✗ SELF_TEST FAIL：交付声明闸（${failed} 例红，${passed} 例绿）`); process.exit(1); }
  console.log(`✓ SELF_TEST PASS：交付声明闸 ${passed} 例`);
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
  const notes = [];
  if (result.unbound.length) notes.push(`基线名单里未绑定的存量行 ${result.unbound.length} 条（${result.unbound.join('、')}）`);
  if (result.settled.length) notes.push(`其中已结案或已绑定、可从名单移除：${result.settled.join('、')}`);
  console.log(`✓ delivery claims 通过：已绑定 ${result.bound} 行${result.transitions ? `，本次新标完成 ${result.transitions} 行` : ''}${notes.length ? `；${notes.join('；')}` : ''}`);
}
