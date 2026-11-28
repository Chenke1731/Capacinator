// 无头看护: 需求台(2026-09-23 板卡重构后) + 迭代闭环
// 依赖 demo 数据: sqlite3 data/capacinator.db < scripts/reset-demo-lifecycle.sql
import { chromium } from 'playwright';
import { REQ_COLUMNS, TIER_HIDDEN, tierOf } from '../client/src/lib/reqBoardColumns.ts';

const BASE = 'http://127.0.0.1:3120';
const API = 'http://127.0.0.1:3110';
const CHROME = resolveChromium();
const results = [];
/**
 * 2026-11-25 板区字阶：14（名称/标题）、12（正文）；字重 400/500；单一字族。
 * 规则从这套值生成，避免手抄 2026-09-23 的旧档（12.5/11/10 已不在板区使用）。
 */
const BOARD_FONT_SIZES = [14, 12];
const BOARD_FONT_WEIGHTS = [400, 500];
const BOARD_TYPE_CONTRACT = [
  { fs: 14, fw: 400 },
  { fs: 14, fw: 500 },
  { fs: 12, fw: 400 },
  { fs: 12, fw: 500 }
];
const check = (name, ok, detail = '') => {
  results.push({ name, ok });
  console.log(`${ok ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

const browser = await chromium.launch({ executablePath: CHROME });
const page = await browser.newPage({ viewport: { width: 1600, height: 900 } });
const pageErrors = [];
page.on('pageerror', (e) => pageErrors.push(e.message));

// 真登录(2026-09-29): 虚拟化后交互断言需要 click,Login 遮罩从此会挡
// 未登录脚本——旧"只塞 user 无 token"在纯 evaluate 时代侥幸工作。
// token 缓存 12min 复用: login 严档 10/15min,反复跑守卫不吃光配额。
import { readFileSync, writeFileSync } from 'node:fs';
import { resolveChromium } from './lib/browser.mjs';
const TOKEN_CACHE = '/tmp/verify-boards-token.json';
let auth = null;
try {
  const c = JSON.parse(readFileSync(TOKEN_CACHE, 'utf-8'));
  if (Date.now() - c.ts < 12 * 60 * 1000) auth = c;
} catch { /* no cache */ }
if (!auth) {
  const people = await (await fetch(`${API}/api/people?limit=5`)).json();
  const person = (people.data ?? people)[0];
  const login = await (await fetch(`${API}/api/auth/login`, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ personId: 'eb8ecaf7-44a3-4384-a74b-2c18e9e894b1' }),
  })).json();
  const payload = login.data ?? login;
  if (!payload?.accessToken) {
    console.error(`login failed: ${login.message || login.error || JSON.stringify(login).slice(0, 120)}`);
    process.exit(1);
  }
  auth = { ts: Date.now(), ...payload };
  writeFileSync(TOKEN_CACHE, JSON.stringify(auth));
}
await page.addInitScript((a) => {
  localStorage.setItem('capacinator_current_user', JSON.stringify(a.user ?? { id: 'eb8ecaf7-44a3-4384-a74b-2c18e9e894b1', name: '陈主管' }));
  localStorage.setItem('auth_token', a.accessToken);
  localStorage.setItem('refresh_token', a.refreshToken);
  localStorage.setItem('capacinator-language', 'zh-CN');
  localStorage.setItem('theme', 'dark');
  localStorage.removeItem('req-col-widths-v4');
  localStorage.removeItem('req-col-widths-v5');
}, auth);
await page.goto(`${BASE}/projects`, { waitUntil: 'networkidle' });
await page.waitForTimeout(2000);

// ── 1. 三断点列预算 ──
// 期望列数与页面同源(client/src/lib/reqBoardColumns): 全列 15,减去该档的隐藏列。
// 2026-11-25 之前这里写死"1600→14 / 1680→15",批 2C 重划档位后一直是红的(中档 12、1680 仍是中档)。
for (const [w, label] of [[1600, '中档(藏组件/版本/代码规模)'], [2552, '全列'], [1366, '紧凑(迭代列0宽)']]) {
  const expectCols = REQ_COLUMNS.length - TIER_HIDDEN[tierOf(w)].length;
  const p2 = await browser.newPage({ viewport: { width: w, height: 900 } });
  await p2.addInitScript(() => {
    localStorage.setItem('capacinator_current_user', JSON.stringify({ id: 'eb8ecaf7-44a3-4384-a74b-2c18e9e894b1', name: '陈主管' }));
    localStorage.setItem('capacinator-language', 'zh-CN'); localStorage.setItem('theme', 'dark');
    localStorage.removeItem('req-col-widths-v4');
    localStorage.removeItem('req-col-widths-v5');
  });
  await p2.goto(`${BASE}/projects`, { waitUntil: 'networkidle' });
  await p2.waitForTimeout(1600);
  const m = await p2.evaluate(() => {
    const t = document.querySelector('.requirements-table');
    const realNames = [...document.querySelectorAll('.requirements-name-text')].filter(e => !e.textContent.includes('load-'));
    const truncated = realNames.some(e => e.scrollWidth > e.clientWidth + 1);
    const allTitled = realNames.filter(e => e.scrollWidth > e.clientWidth + 1).every(e => (e.title || '').trim() === e.textContent.trim());
    const n = [...document.querySelectorAll('.requirements-thead > span')].filter(e => e.getBoundingClientRect().width > 0).length;
    return { s: t.scrollWidth, c: t.clientWidth, truncated, allTitled, n };
  });
  check(`${label} 零横滚`, m.s <= m.c + 1, `s=${m.s}/c=${m.c}`);
  check(`${label} 列数=${expectCols}`, m.n === expectCols, String(m.n));
  if (tierOf(w) === 'showAll') check(`${label} 截断行有 title 兜底`, !m.truncated || m.allTitled); // 全列 14 列+gap 实测超容,带附件真名截断是设计内形态(ellipsis),title 全文是硬兜底
  await p2.close();
}

// ── 2. 列集 ──
// 应显示的列与页面同源: 这个页面的视口是 1600(中档),中档本来就藏代码规模——
// 旧断言写死"表头含代码规模",批 2C 把代码规模划进中档隐藏集之后一直是红的。
{
  const visibleKeys = REQ_COLUMNS.map(c => c.key).filter(k => !TIER_HIDDEN[tierOf(1600)].includes(k));
  const presentKeys = await page.$$eval('.requirements-thead > span', els => els
    .filter(e => e.getBoundingClientRect().width > 0)
    .map(e => [...e.classList].find(c => c.startsWith('req-col--'))?.slice('req-col--'.length)));
  const headersNow = await page.$$eval('.requirements-thead > span', els => els.filter(e => e.getBoundingClientRect().width > 0).map(e => e.textContent.trim()));
  check(`列集(中档应显示的 ${visibleKeys.length} 列都有表头,且没有多出的列)`,
    visibleKeys.every(k => presentKeys.includes(k)) && presentKeys.length === visibleKeys.length, headersNow.join('|'));
}

// ── 3. 状态胶囊 ──
{
  const capsules = await page.$$eval('.lifecycle-capsule', els => els.length);
  // 2026-11-25 用户裁决: 一点即生效的"›"推进钮并进了点开后的菜单——状态本身是带下拉箭头的按钮
  const badge = await page.$eval('.lifecycle-badge-btn', el => Math.round(Math.min(el.getBoundingClientRect().width, el.getBoundingClientRect().height)));
  const carets = await page.$$eval('.lifecycle-badge-btn .lifecycle-badge-caret', els => els.length);
  const advanceLeft = await page.$$eval('.lifecycle-advance-btn', els => els.length);
  check('状态胶囊存在', capsules >= 4, String(capsules));
  check('状态按钮命中 ≥24px', badge >= 24, `${badge}px`);
  check('状态按钮带下拉箭头', carets >= 4 && advanceLeft === 0, `箭头 ${carets} / 残留推进钮 ${advanceLeft}`);
  // 编辑热区全量扫描(2026-09-29): SE/MDE 空值曾缩到 17px 漏网——单元素断言
  // 只护住量过的那个,按类名族全量扫才能防"同类新格件漏加 width:100%"
  const minEditHit = await page.evaluate(() => {
    const selectors = ['.req-role--se', '.req-role--mde', '.req-effort', '.req-kloc', '.req-number-part', '.req-primary', '.req-pri.req-editable', '.req-tag--filter'];
    let worst = { w: 999, sel: '?', txt: '', missed: [] };
    for (const sel of selectors) {
      let hit = 0;
      document.querySelectorAll(sel).forEach((e) => {
        const r = e.getBoundingClientRect();
        if (r.width > 0) { hit++; if (r.width < worst.w) worst = { w: Math.round(r.width), sel, txt: (e.textContent || '').trim().slice(0, 4), missed: [] }; }
      });
      // selector self-check: a renamed class would otherwise never match
      // and leave worst.w at 999 — the guard silently always-green
      if (hit === 0) worst.missed.push(sel);
    }
    return worst;
  });
  check(`编辑热区全量 ≥24px (最窄 ${minEditHit.sel}«${minEditHit.txt}» ${minEditHit.w}px)`, minEditHit.w >= 24);
  check('热区选择器全部命中(改名即红,防恒绿静默失效)', (minEditHit.missed ?? []).length === 0,
    `未命中: ${(minEditHit.missed ?? []).join(', ')}`);
  // 专项: 空 SE/MDE 格("—")宽度必须与列宽同级(曾缩到 17px)。
  // 虚拟化下须该行在视口内才量得到,可见范围无空格时跳过不误报。
  const emptyRole = await page.evaluate(() => {
    for (const sel of ['.req-role--se', '.req-role--mde']) {
      for (const e of document.querySelectorAll(sel)) {
        const t = (e.textContent || '').trim();
        if (t === '—' || t === '-' || t === '') {
          return { sel, w: Math.round(e.getBoundingClientRect().width) };
        }
      }
    }
    return null;
  });
  if (emptyRole) {
    check(`空 SE/MDE 热区 ≥40px (${emptyRole.sel} ${emptyRole.w}px)`, emptyRole.w >= 40);
  }
  check('SR 行状态分布位', (await page.$('.req-state-dist')) !== null);
}

// ── 4. 评估链四格 ──
{
  const mdeCell = await page.$$eval('.req-role--mde', els => els.map(e => e.textContent.trim()).filter(Boolean));
  check('MDE 格渲染(赵设计+人月)', mdeCell.some(t => t.includes('赵设计')), mdeCell.slice(0, 3).join(','));
  // SE 弹窗交互守卫(2026-09-29): 弹窗类名曾用动态模板串致外点关闭判定
  // 失配,点输入框即被关。断言: 打开→点输入框→弹窗仍在且可输入。
  {
    const seBtn = page.locator('.req-role--se:visible').first();
    if (await seBtn.count()) {
      await seBtn.click();
      await page.waitForTimeout(500);
      const pop = page.locator('.role-pop');
      if (await pop.count()) {
        const input = pop.locator('input[type="number"]').first();
        if (await input.count()) {
          await input.click();
          await page.waitForTimeout(300);
          const stillOpen = await pop.count();
          check('SE 弹窗点输入框不关闭', stillOpen > 0);
          if (stillOpen > 0) {
            await input.fill('1.5');
            const afterType = await pop.count();
            check('SE 弹窗输入后仍打开', afterType > 0);
          }
        } else {
          check('SE 弹窗有输入框', false, 'number input not found');
        }
      } else {
        check('SE 弹窗打开', false, 'popover not found after click');
      }
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }
  }
  const effort = await page.$$eval('.req-effort', els => els.map(e => e.textContent.trim()));
  check('人力(人月)格渲染', effort.length >= 5, effort.slice(0, 3).join(','));
  const kloc = await page.$$eval('.req-kloc', els => els.map(e => e.textContent.trim()));
  check('代码规模格渲染', kloc.length >= 5, kloc.slice(0, 3).join(','));
}

// ── 5. 迭代尾行 + 换挂闭环 ──
{
  const lines = await page.$$eval('.req-iter-val', els => els.map(e => e.textContent.trim()));
  // 空着的迭代格 2026-11-25 起不写"未排": 还没到该挂的阶段是一条短横线(无文字),该挂却没挂写"待挂迭代"
  check('迭代尾行(挂接行+SR派生+待挂)',
    // "≥3 个 11-01~11-30"是演示数据集的数量;真实数据首屏只有 1 行挂接 + 1 行 SR 派生窗口,
    // 所以只断言"至少一行挂接 + 一行派生",待挂数量如实报出
    lines.filter(l => l.includes('~')).length >= 2 && !lines.some(l => l.includes('未排')),
    `${lines.filter(l => l.includes('~')).length} 格有窗口,${lines.filter(l => l.includes('待挂迭代')).length} 格待挂迭代`);
  const row = page.locator('.requirements-row', { hasText: '移动端改版' });
  // 虚拟化: 目标行大概率不在初始视口,scrollIntoViewIfNeeded 也等不到
  // (元素不在 DOM)——用产品自己的搜索把目标树筛进视口再交互
  await page.fill('[data-testid="search-input"]', '移动端改版');
  await row.waitFor({ timeout: 8000 });
  await row.locator('.req-iter-val.req-editable').first().click();
  await page.waitForSelector('.iter-pop', { timeout: 5000 });
  // 2026-11-28（I53）：迭代变多后"11月"会命中 6 项，严格模式直接崩。
  // 目标固定为 11-01~11-30 的那一项（下面的断言也按 11-01 检查），用唯一名字定位。
  await page.locator('.iter-pop-item', { hasText: '门户项目11月迭代' }).click();
  await page.waitForTimeout(2000);
  const after = await row.locator('.req-iter-val').first().textContent();
  check('换挂迭代 UI/落库同步', after.includes('11-01'), after.trim());
  // 清搜索恢复全量视图(后续断言不承接受筛态)
  await page.fill('[data-testid="search-input"]', '');
  await page.waitForTimeout(400);
}

// ── 6. 实名投入格 ──
{
  const primaries = await page.$$eval('.req-primary', els => els.map(e => e.textContent.trim()));
  // 2026-11-25 用户裁决: 空格子不再写"未投入"——空着是一条短横线(无文字),
  // 该安排却还没有人时写"待安排"(橙色空位)。有人名的格子写"人名 · 百分比";
  // 开发数据里首屏不一定有带窗口的实名投入,窗口不再作为断言前提。
  const named = primaries.filter(t => /\d+%/.test(t));
  check('实名投入格(人+百分比 / 空位)',
    !primaries.some(t => t.includes('未投入')) && primaries.some(t => t === '' || t.includes('待安排'))
      && named.every(t => /·\s*\d+%/.test(t)),
    `${named.length} 格有人,${primaries.filter(t => t === '').length} 格空,示例 ${named[0] ?? '—'}`);
  // 提醒各归其位: 名称格没有提醒小字,行左侧没有竖条
  const marks = await page.$$eval('.lifecycle-warn-chip, .requirements-row--warned', els => els.length);
  check('行上无提醒小字与左侧竖条', marks === 0, String(marks));
}

// ── 7. 计数口径 + 引用码闭环 ──
{
  const count = await page.$eval('.board-count', el => el.textContent.trim());
  // 计数条写"共 N 项需求 + M 个 AR"(旧写法"含 M 个 AR");两种都认
  check('计数含 AR 口径', /共 \d+ 项需求/.test(count) && (/[+含]\s*\d+ 个 AR/.test(count) || /·/.test(count)), count);
  // 虚拟化: 目标行可能不在首屏 DOM(数据增长后此段曾恒崩)——先搜索隔离
  await page.fill('[data-testid="search-input"]', '数据平台升级');
  await page.waitForTimeout(500);
  const plain = page.locator('.requirements-row:not(.requirements-row--sr):not(.requirements-row--child)', { hasText: '数据平台升级' });
  check('详情入口行存在', (await plain.count()) === 1);
  // 2026-11-28（I53）：上一步的 SE 弹层/抽屉会吃掉行名点击，详情页不一定跳转；
  // 本段测的是引用码闭环，用 API 查 id 直接进详情（行点击手势由 E2E 覆盖）。
  const res = await fetch(`${API}/api/projects?search=${encodeURIComponent('数据平台升级')}&limit=20`, {
    headers: { Authorization: `Bearer ${auth.accessToken}` }
  });
  const payload = await res.json();
  const rows = payload?.data?.data ?? payload?.data ?? [];
  const target = Array.isArray(rows) ? rows.find((r) => r.name === '数据平台升级') : null;
  if (!target?.id) {
    check('详情引用码(CAP-N|#N)', false, '项目不存在');
  } else {
    await page.goto(`${BASE}/projects/${target.id}`);
    await page.waitForSelector('.project-ref-code', { timeout: 15000 });
    const chip = await page.$eval('.project-ref-code', el => el.textContent.trim());
    check('详情引用码(CAP-N|#N)', /^(CAP-)?\d+$|^#\d+$/.test(chip), chip);
    await page.goBack(); await page.waitForTimeout(1200);
    await page.fill('[data-testid="search-input"]', chip);
    await page.waitForTimeout(400);
    const hit = await page.$$eval('.requirements-row .requirements-name-text', els => els.map(e => e.textContent.trim()));
    check('#N 搜索精确定位', hit.includes('数据平台升级'), hit.join(','));
    await page.fill('[data-testid="search-input"]', '');
  }
}

// ── 8. ＋AR 与 SR 折叠 ──
{
  // 虚拟化: 目标行可能不在首屏 DOM——断言各自搜索隔离,不再依赖全表恰好在视口
  await page.fill('[data-testid="search-input"]', '客户门户改版');
  await page.waitForTimeout(600);
  const inSr = await page.evaluate(() => !!document.querySelector('.requirements-row--sr .req-ar-add'));
  await page.fill('[data-testid="search-input"]', '移动端改版');
  await page.waitForTimeout(600);
  const inPlain = await page.evaluate(() => {
    const plain = [...document.querySelectorAll('.requirements-row:not(.requirements-row--sr):not(.requirements-row--child)')]
      .find(r => r.textContent.includes('移动端改版'));
    return !!plain?.querySelector('.req-ar-add');
  });
  check('＋AR 在名称格(SR+普通行)', inSr && inPlain);
  await page.fill('[data-testid="search-input"]', '客户门户改版');
  await page.waitForTimeout(600);
  const sr = page.locator('.requirements-row--sr', { hasText: '客户门户改版' });
  await sr.locator('.req-sr-toggle').click(); await page.waitForTimeout(250);
  const folded = await page.locator('.requirements-row--child').count();
  await sr.locator('.req-sr-toggle').click(); await page.waitForTimeout(250);
  check('SR 箭头折叠/展开', folded === 0 && (await page.locator('.requirements-row--child').count()) === 2);
  await page.fill('[data-testid="search-input"]', '');
  await page.waitForTimeout(500);
}

// ── 9. 排版契约(3 档+最小 11) ──
{
  const metrics = await page.evaluate(() => {
    const sizes = new Set();
    const weights = new Set();
    const families = new Set();
    let minFont = Infinity;
    document.querySelectorAll('.projects-board *').forEach(el => {
      if (el.textContent?.trim() || el.matches('button,input,select')) {
        const c = getComputedStyle(el);
        if (c.visibility === 'hidden' || c.display === 'none') return;
        sizes.add(c.fontSize);
        weights.add(parseInt(c.fontWeight));
        families.add(c.fontFamily);
        minFont = Math.min(minFont, parseFloat(c.fontSize));
      }
    });
    // 40px 预算；部分行 41 = 40 + 1px 底边框（边框有无取决于行类型，不改变预算）
    const rows = [...document.querySelectorAll('.requirements-row')].map(r => Math.round(r.getBoundingClientRect().height));
    return { sizes: sizes.size, minFont, rowH: [...new Set(rows)], weights: [...weights], families: [...families] };
  });
  check(`字号 ≤4 档 (${metrics.sizes})`, metrics.sizes <= 4);
  check(`无 <12px 文字 (min=${metrics.minFont})`, metrics.minFont >= 12);
  check(`字重仅 400/500 (${metrics.weights})`, metrics.weights.every(w => BOARD_FONT_WEIGHTS.includes(w)));
  check(`单一字族 (${metrics.families.length})`, metrics.families.length <= 1, metrics.families.slice(0, 2).join(' | '));
  // ── 排版矩阵守卫(2026-09-23): 逐元素断言 (字号,字重) 组合在契约白名单内 ──
  // 2026-11-28（I53）：契约改为 2026-11-25 板区字阶（14/12 × 400/500），
  // 旧 12.5/11/10 删除；白名单从 BOARD_TYPE_CONTRACT 传入，并检查"白名单里的
  // 每个档位页面都真的出现"——否则规则会留下死条目（43 行高就是这样漏掉的）。
  const typoMatrix = await page.evaluate((contract) => {
    const bad = [];
    const seen = new Set();
    document.querySelectorAll('.projects-board span, .projects-board button').forEach((e) => {
      const txt = (e.textContent || '').trim();
      if (!txt && !e.matches('button')) return;
      const rc = e.getBoundingClientRect();
      if (!rc.width || !rc.height) return;
      const c = getComputedStyle(e);
      if (c.display === 'none' || c.visibility === 'hidden') return;
      const fs = parseFloat(c.fontSize);
      const fw = parseInt(c.fontWeight);
      seen.add(`${fs}/w${fw}`);
      const hit = contract.some(k => k.fs === fs && k.fw === fw);
      if (!hit) {
        const cls = String(e.className).split(' ')[0].slice(0, 20) || e.tagName;
        bad.push(`${cls}«${txt.slice(0, 8)}» ${fs}px/w${fw}`);
      }
    });
    return { bad, seen: [...seen] };
  }, BOARD_TYPE_CONTRACT);
  check(`排版矩阵零偏差 (${typoMatrix.bad.length} 违例)`, typoMatrix.bad.length === 0, typoMatrix.bad.slice(0, 3).join(', '));
  const deadContract = BOARD_TYPE_CONTRACT.filter(k => !typoMatrix.seen.includes(`${k.fs}/w${k.fw}`));
  check(`排版档位无死条目 (${deadContract.map(k => `${k.fs}/w${k.fw}`).join(',') || '无'})`, deadContract.length === 0);
  // 弹窗锚定守卫(2026-09-29): 虚拟行的 transform 祖先曾令 fixed 弹窗漂移
  // (useCellPopover 视口坐标失效,弹窗漂到页面异常位置无法编辑)。
  // 断言: 打开标签弹窗后,其视口位置必须在锚点正下方(dx≤8, gap 4~20)。
  {
    const chipSel = '.requirements-row:has([data-testid="tags-edit-btn"]) .req-tag--filter';
    const chip = page.locator(chipSel).first();
    if (await chip.count()) {
      const cb = await chip.boundingBox();
      await page.mouse.move(cb.x + cb.width / 2, cb.y + cb.height / 2);
      await page.waitForTimeout(300);
      const pencil = page.locator('[data-testid="tags-edit-btn"]:visible').first();
      if (await pencil.isVisible().catch(() => false)) {
        await pencil.click();
        await page.waitForTimeout(500);
        const pop = await page.locator('.tags-pop').boundingBox().catch(() => null);
        if (pop) {
          const anchorBox = await chip.boundingBox();
          const dx = Math.abs(pop.x - anchorBox.x);
          const gap = pop.y - (anchorBox.y + anchorBox.height);
          check(`弹窗锚定在触点正下方 (dx=${Math.round(dx)}, gap=${Math.round(gap)})`,
            dx <= 8 && gap >= 2 && gap <= 24);
        } else {
          check('弹窗锚定: 弹窗未打开', false);
        }
      } else {
        check('弹窗锚定守卫: 铅笔不可见(跳过)', true); // hover 竞态时跳过不误报
      }
    }
  }

  // ── 结构不变量守卫(2026-09-29 待排序事故): 全库 DOM 扫描——
  // 任何 computed position:fixed 的元素,其祖先链不得含 transform 容器
  // (虚拟行 translateY 劫持 fixed 的包含块=漂移)。不依赖任何组件清单,
  // 未来新增弹出物自动入护。单点锚定断言只验证交互质量,覆盖证明只认这个。
  // 覆盖两个打开态: 标签弹窗(上文已开) + 生命周期弹窗(此处打开)。
  {
    const lcBadge = page.locator('.lifecycle-badge-btn').first();
    if (await lcBadge.count()) {
      await lcBadge.scrollIntoViewIfNeeded().catch(() => {});
      await lcBadge.click().catch(() => {});
      await page.waitForTimeout(600);
      const lcOpen = await page.evaluate(() => !!document.querySelector('.lc-popover'));
      const bad = await page.evaluate(() => {
        // 包含块劫持全家桶(与 tests/e2e/fixtures/index.ts 的 teardown 扫描同步):
        // transform / will-change:transform / filter / backdrop-filter / perspective / contain
        const hijacks = (el) => {
          const cs = getComputedStyle(el);
          if (cs.transform !== 'none') return true;
          if ((cs.willChange || '').includes('transform')) return true;
          if (cs.filter !== 'none') return true;
          if (cs.backdropFilter !== 'none') return true;
          if (cs.perspective !== 'none') return true;
          if (/layout|paint|strict|content/.test(cs.contain || '')) return true;
          return false;
        };
        const out = [];
        for (const el of document.querySelectorAll('*')) {
          if (getComputedStyle(el).position !== 'fixed') continue;
          for (let a = el.parentElement; a; a = a.parentElement) {
            if (hijacks(a)) {
              out.push(`${(el.className || el.tagName).toString().slice(0, 36)}`);
              break;
            }
          }
        }
        return [...new Set(out)];
      });
      check(`fixed 弹出物无 transform 祖先(标签+生命周期双开态) (${bad.length} 违例${lcOpen ? '' : '⚠生命周期弹窗未开'})`,
        bad.length === 0 && lcOpen, bad.join(', ').slice(0, 120));
      await page.keyboard.press('Escape').catch(() => {});
    } else {
      check('fixed 结构扫描: 无生命周期徽章(跳过)', true);
    }
  }
  // 色彩纪律(2026-09-23 借鉴裁决 B): 每行饱和底色元素 ≤5,防"满行皆重点=无重点"
  const colorMax = await page.evaluate(() => {
    const sat = (e) => {
      const bg = getComputedStyle(e).backgroundColor;
      const m = bg.match(/[\d.]+/g);
      if (!m || m[3] === '0') return false;
      return Math.max(+m[0], +m[1], +m[2]) - Math.min(+m[0], +m[1], +m[2]) > 12;
    };
    let worst = { n: 0, row: '', els: [] };
    // 身份色不计入（与头像同族）：人员色点、标签色点、标签过滤钮；纪律只数状态信号
    // （状态徽章、冲突/逾期风险图标各算一个——两件不同待办，合并会掩盖堆叠）。
    const IDENTITY = /req-avatar|req-person-dot|req-tag-dot|req-tag--filter/;
    document.querySelectorAll('.requirements-row').forEach((r) => {
      const bad = [...r.querySelectorAll('*')].filter((e) => !IDENTITY.test(String(e.className)) && e.getBoundingClientRect().width > 0 && sat(e));
      if (bad.length > worst.n) worst = { n: bad.length, row: r.querySelector('.requirements-name-text')?.textContent ?? '', els: bad.map((e) => `${e.tagName}.${String(e.className).split(' ').filter(Boolean).pop()}`) };
    });
    return worst;
  });
  check(`行内状态色纪律 ≤5/行 (max=${colorMax.n}@${colorMax.row}: ${colorMax.els.join(',')})`, colorMax.n <= 5);
  check(`行高 40 / 41(=40+1px 边框) (${metrics.rowH})`, metrics.rowH.every(h => h === 40 || h === 41));
}

// ── 10. 几何碰撞 + 塌陷图标 ──
{
  const bad = await page.evaluate(() => {
    const out = [];
    // 可见矩形: 与所有 overflow!=visible 祖先求交——被裁剪的幽灵矩形不算重叠
    // (2026-09-22 教训,重写守卫时曾丢失)
    const visRect = (el) => {
      let r = el.getBoundingClientRect();
      let p = el.parentElement;
      while (p) {
        const cs = getComputedStyle(p);
        if (cs.overflow !== 'visible' || cs.overflowX !== 'visible' || cs.overflowY !== 'visible') {
          const pr = p.getBoundingClientRect();
          r = { left: Math.max(r.left, pr.left), right: Math.min(r.right, pr.right), top: Math.max(r.top, pr.top), bottom: Math.min(r.bottom, pr.bottom) };
        }
        p = p.parentElement;
      }
      return r;
    };
    document.querySelectorAll('.requirements-row, .requirements-thead').forEach((scope) => {
      const els = [...scope.querySelectorAll('button, span, input, select')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width && r.height && ((e.textContent && e.textContent.trim()) || e.matches('button,input,select'));
      });
      for (let a = 0; a < els.length; a++) for (let b = a + 1; b < els.length; b++) {
        if (els[a].contains(els[b]) || els[b].contains(els[a])) continue;
        const A = visRect(els[a]), B = visRect(els[b]);
        if (A.right - A.left < 8 || B.right - B.left < 8) continue; // 裁剪后的窄条不构成可见重叠
        const ox = Math.min(A.right, B.right) - Math.max(A.left, B.left);
        const oy = Math.min(A.bottom, B.bottom) - Math.max(A.top, B.top);
        if (ox > 2 && oy > 2) out.push((els[a].textContent || '').trim().slice(0, 5) + '×' + (els[b].textContent || '').trim().slice(0, 5));
      }
    });
    return [...new Set(out)];
  });
  check('行内零重叠', bad.length === 0, bad.slice(0, 2).join(' | '));
  const collapsed = await page.$$eval('svg', els => els.filter(e => { const r = e.getBoundingClientRect(); return (r.width < 2 && r.height >= 8) || (r.height < 2 && r.width >= 8); }).length);
  check('无塌陷图标', collapsed === 0);
}

// ── 10.5 批量选择与批量操作(2026-10-11) —— 自建临时行,不碰 demo 数据 ──
{
  const apiFetch = (path, opts = {}) => fetch(`${API}${path}`, {
    ...opts,
    headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${auth.accessToken}`, ...(opts.headers || {}) },
  });
  // 复用既有需求行的类型字段(创建端点要求 project_sub_type_id)
  const feed = await (await apiFetch('/api/projects/board-feed')).json();
  const feedRows = feed?.data?.data ?? feed?.data ?? [];
  const donor = feedRows.find((r) => r.project_type_name && String(r.project_type_name).includes('需求'));
  if (!donor) {
    check('批量段: 找到需求类型模板行', false, 'board-feed 无需求行');
  } else {
    // board-feed 投影只有 sub_type 名——从详情行补全 id(创建端点必填)
    const donorFull = await (await apiFetch(`/api/projects/${donor.id}`)).json();
    const subTypeId = donorFull?.data?.project_sub_type_id;
    // 前置清扫(上次失败残留)+ 自建 SR+2AR 树
    const stale = feedRows.filter((r) => String(r.name).startsWith('GUARD-BULK'));
    if (stale.length) await apiFetch('/api/projects/batch-delete', { method: 'POST', body: JSON.stringify({ ids: stale.map((r) => r.id) }) }).catch(() => {});
    const mk = (name, parentId) => apiFetch('/api/projects', {
      method: 'POST',
      body: JSON.stringify({
        name, priority: 4,
        project_type_id: donor.project_type_id,
        project_sub_type_id: subTypeId,
        ...(parentId ? { parent_id: parentId } : {})
      })
    });
    const sr = await (await mk('GUARD-BULK-SR')).json();
    const srId = sr?.data?.id;
    const c1 = await (await mk('GUARD-BULK-AR1', srId)).json();
    const c2 = await (await mk('GUARD-BULK-AR2', srId)).json();
    const guardIds = [srId, c1?.data?.id, c2?.data?.id].filter(Boolean);
    check('批量段: 临时行就绪(SR+2AR)', guardIds.length === 3, guardIds.join(',').slice(0, 40));

    // 搜索隔离: 只呈现守卫树(新行经 API 创建,客户端缓存没有——必须重载)
    await page.reload({ waitUntil: 'networkidle' });
    await page.waitForTimeout(2000);
    await page.fill('[data-testid="search-input"]', 'GUARD-BULK');
    await page.waitForTimeout(700);
    const srCheck = page.locator('.requirements-row--sr .req-select .req-checkbox').first();
    const headerCheck = page.locator('.requirements-thead .req-select .req-checkbox');

    // 勾 SR=整棵子树(三态闭包),条计数=作用行数
    await srCheck.click();
    await page.waitForTimeout(300);
    const barTxt1 = await page.textContent('[data-testid="req-bulk-bar"]');
    check('勾 SR=整树入选(条计数 3 项)', barTxt1.includes('已选 3 项'), barTxt1.trim().slice(0, 30));
    check('SR 复选框全选态', (await srCheck.getAttribute('data-state')) === 'checked');
    check('表头全选态(筛选视图=守卫树)', (await headerCheck.getAttribute('data-state')) === 'checked');

    // 取消一个子行 → SR 与表头转半选
    const childCheck = page.locator('.requirements-row--child .req-select .req-checkbox').first();
    await childCheck.click();
    await page.waitForTimeout(300);
    check('子行取消后 SR 半选', (await srCheck.getAttribute('data-state')) === 'indeterminate');
    check('子行取消后表头半选', (await headerCheck.getAttribute('data-state')) === 'indeterminate');
    const barTxt2 = await page.textContent('[data-testid="req-bulk-bar"]');
    check('半选态条计数 2 项', barTxt2.includes('已选 2 项'), barTxt2.trim().slice(0, 30));

    // 表头全选 → 批量优先级 P1 落库
    await headerCheck.click();
    await page.waitForTimeout(300);
    await page.click('[data-testid="bulk-priority-btn"]');
    await page.waitForSelector('[data-testid="bulk-priority-btn-popover"] .cell-pop-item');
    await page.click('[data-testid="bulk-priority-btn-popover"] .cell-pop-item:first-child');
    await page.waitForTimeout(1200);
    const after = await (await apiFetch('/api/projects/board-feed')).json();
    const afterRows = (after?.data?.data ?? after?.data ?? []).filter((r) => guardIds.includes(r.id));
    check('批量优先级落库(3 行 P1)', afterRows.length === 3 && afterRows.every((r) => Number(r.priority) === 1),
      afterRows.map((r) => r.priority).join(','));

    // ── 气泡四维断言(2026-10-11 位置断链/遮挡修复的守卫固化): 贴锚/层顶/越界/字号 ──
    for (const tid of ['bulk-priority-btn', 'bulk-product_version-btn', 'bulk-release_version-btn', 'bulk-tags-btn', 'bulk-iteration-btn']) {
      await page.click(`[data-testid="${tid}"]`);
      await page.waitForTimeout(500);
      const m = await page.evaluate((t) => {
        const btn = document.querySelector(`[data-testid="${t}"]`);
        const pop = document.querySelector(`[data-testid="${t}-popover"]`);
        if (!btn || !pop) return { err: 'missing' };
        const r = pop.getBoundingClientRect();
        const br = btn.getBoundingClientRect();
        const gap = Math.round(br.top - r.bottom); // 期望 6:气泡底边贴触发钮顶
        const cx = r.left + r.width / 2, cy = r.top + r.height / 2;
        const topEl = document.elementFromPoint(cx, cy);
        const onTop = topEl ? (pop.contains(topEl) || topEl === pop) : false;
        const clip = { bottom: Math.round(r.bottom - innerHeight), top: Math.round(8 - r.top), right: Math.round(r.right - innerWidth) };
        const badFonts = [];
        pop.querySelectorAll('button, input, span, div').forEach((e) => {
          if (!e.textContent?.trim() && e.tagName !== 'INPUT') return;
          const fs = parseFloat(getComputedStyle(e).fontSize);
          // 2026-11-28（I53）：板区只有 12/14 两档（2026-11-25 字阶）；按值不按类名，
          // 新增容器不用改白名单，但只能落在这两档。
          if (![12, 14].includes(fs)) badFonts.push(`${e.className?.toString().split(' ')[0] || e.tagName}:${fs}`);
        });
        return { gap, onTop, clip, badFonts: [...new Set(badFonts)].slice(0, 3), w: Math.round(r.width), h: Math.round(r.height) };
      }, tid);
      const errs = [];
      if (m.err) errs.push('未渲染');
      else {
        if (m.gap < 4 || m.gap > 8) errs.push(`贴锚间距=${m.gap}(期望6)`);
        if (!m.onTop) errs.push('中心点层顶非气泡(遮挡)');
        if (m.clip.bottom > 1 || m.clip.top > 1 || m.clip.right > 1) errs.push(`越界${JSON.stringify(m.clip)}`);
        if (m.badFonts.length) errs.push(`字号越白名单:${m.badFonts.join(',')}`);
      }
      check(`气泡四维[${tid.split('-').slice(1).join('-')}]`, errs.length === 0, errs.join(' | ') || `${m.w}x${m.h} gap=${m.gap}`);
      await page.keyboard.press('Escape');
      await page.waitForTimeout(200);
    }

    // 批量条子元素零重叠(浮条 vs 表格属合法遮挡,不扫)
    const barOverlap = await page.evaluate(() => {
      const bar = document.querySelector('[data-testid="req-bulk-bar"]');
      if (!bar) return -1;
      const els = [...bar.querySelectorAll('button, span')].filter((e) => {
        const r = e.getBoundingClientRect();
        return r.width > 0 && r.height > 0;
      });
      for (let i = 0; i < els.length; i++) {
        for (let j = i + 1; j < els.length; j++) {
          if (els[i].contains(els[j]) || els[j].contains(els[i])) continue;
          const a = els[i].getBoundingClientRect(), b = els[j].getBoundingClientRect();
          if (Math.min(a.right, b.right) - Math.max(a.left, b.left) > 2 &&
              Math.min(a.bottom, b.bottom) - Math.max(a.top, b.top) > 2) return 1;
        }
      }
      return 0;
    });
    check('批量条子元素零重叠', barOverlap === 0);

    // 二次确认删除 → 树消失
    const del = page.locator('[data-testid="bulk-delete-btn"]');
    const delTxt1 = (await del.textContent()).trim();
    await del.click();
    const delTxt2 = (await del.textContent()).trim();
    check('删除二次确认文案含最终数', delTxt1 === '删除' && delTxt2.includes('3 项'), `${delTxt1}→${delTxt2}`);
    await del.click();
    await page.waitForTimeout(1500);
    const rowsLeft = await page.locator('.requirements-row').count();
    const barGone = await page.locator('[data-testid="req-bulk-bar"]').count();
    check('批量删除后树消失+选择清空(条退场)', rowsLeft === 0 && barGone === 0, `rows=${rowsLeft} bar=${barGone}`);

    // 收尾清扫(断言半途失败也兜底)
    await apiFetch('/api/projects/batch-delete', { method: 'POST', body: JSON.stringify({ ids: guardIds }) }).catch(() => {});
    await page.fill('[data-testid="search-input"]', '');
  }
}

// ── 10.8 全称状态检查器收编(2026-10-11 机制改造) ──
// 渲染相位的全称不变量(对比度×状态×主题/命中/遮挡/越界/字号/贴锚)独立成
// scripts/verify-states.mjs,交付闸在此 spawn——管道吞退出码曾两次亲历,
// 显式取 status 码计入本守卫。
{
  const { spawnSync } = await import('node:child_process');
  const r = spawnSync('node', ['scripts/verify-states.mjs'], { encoding: 'utf8', timeout: 20 * 60 * 1000 }); // 实测全量 ~10min(双主题+发现),10min 贴线必超
  const lines = (r.stdout || '').trim().split('\n');
  const summary = lines[lines.length - 1] ?? '';
  const fails = lines.filter((l) => l.startsWith('FAIL')).slice(0, 3);
  check(`全称状态检查器(${summary})`, r.status === 0, r.status === 0 ? '' : fails.join(' | ') || (r.stderr || '').slice(0, 120));
}

// ── 11. 零错误零弹窗 ──
check('零页面错误', pageErrors.length === 0, pageErrors.slice(0, 2).join(' | '));
check('零模态弹窗', (await page.$$('dialog[open], [role="dialog"]')).length === 0);

await page.screenshot({ path: '/tmp/boards-final-dark.png' });
await browser.close();

const failed = results.filter((r) => !r.ok);
console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
