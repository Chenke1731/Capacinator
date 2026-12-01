#!/usr/bin/env node
/**
 * 实物取证（2026-12-01，交付声明闸的配套工具）。
 *
 * 交付声明闸要求 UI 行带"实物{图 @源内容戳}"——按使用者字号看过实物后留下的图。此前出图的脚本
 * 一直在 tmp/ 下、每次现写（tmp/itl-verify*.mjs），取法各不相同。这个工具把不变的部分收拢：
 * 按使用者的条件（视口、根字号、主题、语言）在真实开发栈上打开页面、执行一个命名场景、
 * 留下整页截图（1×）与改动区域的 2× 裁切，并打印场景量到的数。场景里页面相关的部分
 * （点哪条、量哪些列）写在 scripts/evidence-scenarios/ 下。
 *
 * 只读：所有非 GET/HEAD/OPTIONS 的接口请求一律拦下并返回 503（登录本身除外——取身份走的是
 * scripts/lib/probe 同一条链）。场景里保存不了任何东西。
 *
 * 机制切片：证据产出 × 使用者条件（视口 × 根字号 × 主题）。触发时机：交付前（人跑）。
 * 用法：
 *   node scripts/capture-ui-evidence.mjs --route /iterations \
 *     --scenario scripts/evidence-scenarios/iterations.mjs --out tmp/evidence/iterations --tag <前缀> \
 *     [--width 2549 --height 1300 --root 20px --theme light --lang zh-CN]
 *   node scripts/capture-ui-evidence.mjs --selftest        # 自测（不依赖开发栈）
 * 退出码：0 = 完成；1 = 场景或自测失败、页面报错、出现被拦下的写请求以外的异常。
 */
import fs from 'node:fs';
import path from 'node:path';
import http from 'node:http';
import os from 'node:os';
import { fileURLToPath } from 'node:url';
import { chromium } from 'playwright';
import { auditEnvironment, authenticate } from './lib/ui-profiles.mjs';

const here = path.dirname(fileURLToPath(import.meta.url));
const FREEZE = '*,*::before,*::after{transition:none!important}';

export const parseArgs = (argv) => {
  const out = {};
  for (let i = 0; i < argv.length; i += 1) {
    const a = argv[i];
    if (a === '--selftest') out.selftest = true;
    else if (a.startsWith('--')) out[a.slice(2)] = argv[i + 1];
  }
  return out;
};

/** 拦下写请求的页面路由：GET/HEAD/OPTIONS 放行，其余 503 并记一笔 */
export const blockWrites = (writes) => async (route) => {
  if (['GET', 'HEAD', 'OPTIONS'].includes(route.request().method())) return route.continue();
  writes.push(`${route.request().method()} ${new URL(route.request().url()).pathname}`);
  return route.fulfill({ status: 503, contentType: 'application/json', body: JSON.stringify({ error: 'evidence-write-blocked', message: '取证时写入被隔离' }) });
};

/** 身份与偏好写进本地存储（与 scripts/lib/probe.mjs 同一条链） */
export const installIdentity = (page, auth, { theme, lang }) => page.addInitScript(({ auth, theme, language }) => {
  localStorage.setItem('capacinator_current_user', JSON.stringify(auth.user));
  localStorage.setItem('auth_token', auth.accessToken);
  if (auth.refreshToken) localStorage.setItem('refresh_token', auth.refreshToken);
  localStorage.setItem('capacinator-language', language);
  localStorage.setItem('theme', theme);
}, { auth, theme, language: lang });

/** 裁切框：盒子四周各留 pad，再截到视口内（被视口边吃掉的一侧不再补给另一侧） */
export const clipBox = (box, pad, width, height) => {
  const x = Math.max(0, box.x - pad), y = Math.max(0, box.y - pad);
  const right = Math.min(width, box.x + box.width + pad), bottom = Math.min(height, box.y + box.height + pad);
  return { x, y, width: right - x, height: bottom - y };
};

const isPng = (file) => {
  const buf = fs.readFileSync(file);
  return buf.length > 24 && buf.subarray(1, 4).toString() === 'PNG';
};
const pngSize = (file) => {
  const buf = fs.readFileSync(file);
  return { width: buf.readUInt32BE(16), height: buf.readUInt32BE(20) };
};

/** 在一个已有的页面上装截图助手：整页 1×、裁切 2×，文件名带着生成条件 */
export function shotHelpers(page, { out, tag, width, height, theme, lang }) {
  const suffix = `${width}x${height}-${theme}-${lang}`;
  const files = [];
  const full = async (name) => {
    const file = path.join(out, `${tag}-${name}-${suffix}.png`);
    await page.screenshot({ path: file, scale: 'css' });
    files.push(file);
    return file;
  };
  const crop2x = async (name, box, pad = 12) => {
    const clip = clipBox(box, pad, width, height);
    if (clip.width < 4 || clip.height < 4) throw new Error(`裁切区域过小：${name} ${JSON.stringify(box)}`);
    const file = path.join(out, `${tag}-${name}-2x-${suffix}.png`);
    await page.screenshot({ path: file, clip });
    files.push(file);
    return file;
  };
  return { files, full, crop2x, suffix };
}

async function runScenario(args) {
  const width = Number(args.width ?? 2549), height = Number(args.height ?? 1300);
  const rootFont = args.root ?? '20px', theme = args.theme ?? 'light', lang = args.lang ?? 'zh-CN';
  const out = path.resolve(process.cwd(), args.out ?? 'tmp/evidence');
  const tag = args.tag ?? `e${new Date().toISOString().slice(0, 10)}`;
  if (!args.route || !args.scenario) { console.error('需要 --route 与 --scenario'); process.exit(1); }
  fs.mkdirSync(out, { recursive: true });
  const scenario = await import(path.resolve(process.cwd(), args.scenario));
  if (typeof scenario.run !== 'function') { console.error(`场景 ${args.scenario} 要导出 run(ctx)`); process.exit(1); }
  const auth = await authenticate();
  const browser = await chromium.launch({ executablePath: auditEnvironment.chrome });
  try {
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2, locale: lang });
    const page = await context.newPage();
    const writes = [], errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    await installIdentity(page, auth, { theme, lang });
    await page.route('**/api/**', blockWrites(writes));
    await page.goto(`${auditEnvironment.base}${args.route}`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: FREEZE });
    await page.evaluate((r) => { document.documentElement.style.fontSize = r; }, rootFont);
    await page.waitForTimeout(1200);
    const shots = shotHelpers(page, { out, tag, width, height, theme, lang });
    const measurements = await scenario.run({ page, ...shots, width, height });
    await context.close();
    console.log(JSON.stringify({ measurements, files: shots.files.map((f) => path.relative(process.cwd(), f)), writes, errors }, null, 1));
    if (errors.length || writes.length) process.exit(1);
  } finally {
    await browser.close();
  }
}

/** 自测：不依赖开发栈。① 用本地静态页量截图尺寸与 2× 裁切；② 写请求确实被拦；③ 仓库里的场景模块都导出 run */
export async function selfTest() {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'capture-ui-evidence-'));
  let failed = 0;
  const expect = (name, ok, detail) => { console.log(`${ok ? '✓' : '✗'} ${name}`); if (!ok) { failed += 1; if (detail) console.log(String(detail).slice(0, 400)); } };
  const server = http.createServer((req, res) => {
    if (req.url === '/api/probe' && req.method === 'GET') { res.writeHead(200, { 'content-type': 'application/json' }); res.end('{"ok":true}'); return; }
    if (req.url === '/api/probe') { res.writeHead(200); res.end('written'); return; }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end('<!doctype html><meta charset="utf-8"><style>html{font-size:16px}body{margin:0;background:#fff}#box{box-sizing:border-box;position:absolute;left:40px;top:60px;width:20rem;height:6rem;background:#fee;border:1px solid #c00;font-size:1rem;padding:.5rem}</style><div id="box">取证自测 20px</div>');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = `http://127.0.0.1:${server.address().port}`;
  const browser = await chromium.launch({ executablePath: auditEnvironment.chrome });
  try {
    const width = 800, height = 600;
    const context = await browser.newContext({ viewport: { width, height }, deviceScaleFactor: 2 });
    const page = await context.newPage();
    const writes = [];
    await page.route('**/api/**', blockWrites(writes));
    await page.goto(`${base}/`, { waitUntil: 'networkidle' });
    await page.addStyleTag({ content: FREEZE });
    await page.evaluate(() => { document.documentElement.style.fontSize = '20px'; });
    await page.waitForTimeout(100);
    const shots = shotHelpers(page, { out: dir, tag: 'selftest', width, height, theme: 'light', lang: 'zh-CN' });
    const fullFile = await shots.full('overview');
    const box = await page.evaluate(() => { const r = document.getElementById('box').getBoundingClientRect(); return { x: r.left, y: r.top, width: r.width, height: r.height }; });
    expect('根字号设成 20px 后 20rem 的盒子是 400px 宽（字号确实改了）', Math.round(box.width) === 400 && Math.round(box.height) === 120, JSON.stringify(box));
    const cropFile = await shots.crop2x('box', box, 10);
    const fullSize = pngSize(fullFile), cropSize = pngSize(cropFile);
    expect('整页截图是视口尺寸（1×）', fullSize.width === width && fullSize.height === height, JSON.stringify(fullSize));
    expect('裁切图是 2× 像素（盒子 + 两侧留白）', cropSize.width === (400 + 20) * 2 && cropSize.height === (120 + 20) * 2, JSON.stringify(cropSize));
    expect('两个文件都是 PNG', isPng(fullFile) && isPng(cropFile));
    expect('文件名带着生成条件（前缀·名称·视口·主题·语言，前缀只出现一次）', /selftest-overview-800x600-light-zh-CN\.png$/.test(fullFile), fullFile);
    // 写请求被拦、读请求放行
    const probe = await page.evaluate(async () => {
      const get = await fetch('/api/probe').then((r) => r.status).catch(() => -1);
      const post = await fetch('/api/probe', { method: 'POST', body: 'x' }).then((r) => r.status).catch(() => -1);
      return { get, post };
    });
    expect('GET 放行', probe.get === 200, JSON.stringify(probe));
    expect('POST 被拦成 503，并记下这一笔', probe.post === 503 && writes.length === 1 && writes[0] === 'POST /api/probe', JSON.stringify({ probe, writes }));
    await context.close();
    // 场景模块契约
    const dir_ = path.join(here, 'evidence-scenarios');
    const scenarios = fs.existsSync(dir_) ? fs.readdirSync(dir_).filter((f) => f.endsWith('.mjs')) : [];
    expect('仓库里至少有一个场景模块', scenarios.length > 0, scenarios.join(','));
    for (const file of scenarios) {
      const mod = await import(path.join(dir_, file));
      expect(`场景 ${file} 导出 run(ctx)`, typeof mod.run === 'function');
    }
    // 参数解析
    const parsed = parseArgs(['--route', '/iterations', '--width', '1366', '--selftest']);
    expect('参数解析：键值对与开关', parsed.route === '/iterations' && parsed.width === '1366' && parsed.selftest === true, JSON.stringify(parsed));
    const clip = clipBox({ x: 2, y: 3, width: 10, height: 10 }, 8, 100, 50);
    expect('裁切框：左侧与上侧被视口边吃掉，右下不超视口', clip.x === 0 && clip.y === 0 && clip.width === 20 && clip.height === 21, JSON.stringify(clip));
    const clip2 = clipBox({ x: 90, y: 45, width: 10, height: 10 }, 8, 100, 50);
    expect('裁切框：右下角贴视口时不越界', clip2.x === 82 && clip2.width === 18 && clip2.y === 37 && clip2.height === 13, JSON.stringify(clip2));
  } finally {
    await browser.close();
    server.close();
    fs.rmSync(dir, { recursive: true, force: true });
  }
  if (failed) { console.error(`✗ SELF_TEST FAIL：实物取证（${failed} 例红）`); process.exit(1); }
  console.log('✓ SELF_TEST PASS：实物取证');
}

const args = parseArgs(process.argv.slice(2));
if (args.selftest) {
  await selfTest();
} else {
  await runScenario(args);
}
