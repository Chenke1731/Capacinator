/**
 * H1 结构守卫: 需求台表头↔数据列对齐(2026-11-22 批 1A;E1 预设表头错位事故)。
 *
 * 不变量(每个档位×预设):
 *   1. 可见表头 data-col 集合 == 期望集(REQ_COLUMNS − 档位隐藏 ∪ 预设隐藏);
 *   2. 每个已渲染行的可见网格项数 == 可见表头数(隐藏必须头/行成对);
 *   3. 可见表头不允许 0 宽(旧 E3: iter 紧凑档 0 宽轨表头竖排压优先级)。
 *
 * 期望集与页面同源: client/src/lib/reqBoardColumns.ts(经 tsx 加载,勿复制——
 * 内联在组件里的隐藏集守卫拿不到,复制则改列集时守卫会"合法地"变红)。
 *
 * 用法: npx tsx scripts/verify-req-board-alignment.mjs
 * 前置: vite dev 在跑(默认 UI_AUDIT_BASE=3120;worktree 用 3121 时必须显式指定,
 * 否则静默审计主检出=假绿);数据走 tests/visual/fixtures/runtime-data.json,
 * auth 走 UI_AUDIT_API。只读审计,零写入(写请求被 503 隔离并报错)。
 *
 * 矩阵: 4 预设 × {1366,1600} + default@2552(全列档) + default@1600 批量条 on。
 *
 * 变异自证(2026-11-22 批 1 已执行;改回定位隐藏时必须重跑):
 *   ① staffing@1600 加回 nth-child(4) 表头隐藏 → 必红(中档 nth(4)=kloc,
 *      类规则不藏 kloc;注意 default 档 nth(4)=component 本就该藏,该变异在
 *      default 档不红——变异必须跑非默认预设);
 *   ② 删任一行侧 .req-col--X 隐藏(保留表头侧) → 行可见数≠表头数必红。
 */
import { chromium } from 'playwright';
import { auditEnvironment, authenticate, setupReadOnlyPage } from './lib/ui-profiles.mjs';
import { REQ_COLUMNS, TIER_HIDDEN, COL_PRESET_HIDDEN, presetTierHidden, tierOf } from '../client/src/lib/reqBoardColumns.ts';

const ALL_KEYS = REQ_COLUMNS.map((c) => c.key);

/* 批 2C 语义: 默认档=档位隐藏集(CSS 作用域 :not(--preset));
   预设=预设集∪紧凑档集(中档不并——预设是列精选,评估@中档要显代码规模) */
const expectedVisible = (preset, vw) => {
  const tier = tierOf(vw);
  const hidden = new Set(
    preset === 'default' ? [...TIER_HIDDEN[tier]] : [...COL_PRESET_HIDDEN[preset], ...presetTierHidden(tier)]
  );
  return ALL_KEYS.filter((k) => !hidden.has(k));
};

const CASES = [
  ...['default', 'estimate', 'staffing', 'delivery'].flatMap((preset) =>
    [1366, 1600].map((vw) => ({ preset, vw }))
  ),
  { preset: 'default', vw: 2552 },
  { preset: 'default', vw: 1600, bulk: true },
  // I21a/F-09: en 表头比 zh 宽（"Priority"），单独跑两档文本 Range
  { preset: 'default', vw: 1366, lang: 'en-US' },
  { preset: 'default', vw: 1600, lang: 'en-US' }
];

const collect = () => {
  const thead = document.querySelector('.requirements-thead');
  if (!thead) return { error: 'thead not found' };
  const headers = [...thead.children].map((el) => {
    // 表头文本截断必须用文本 Range——表头 scrollWidth 会被绝对定位的
    // 列宽手柄撑大（EXP-016 假阳性），这里只量直接文本节点。
    const labelNode = [...el.childNodes].find(
      (n) => n.nodeType === Node.TEXT_NODE && String(n.textContent ?? '').trim() !== ''
    );
    let textW = null;
    let availW = null;
    if (labelNode) {
      const range = document.createRange();
      range.selectNodeContents(labelNode);
      textW = range.getBoundingClientRect().width;
      const cs = getComputedStyle(el);
      availW = el.clientWidth - parseFloat(cs.paddingLeft) - parseFloat(cs.paddingRight);
    }
    return {
      col: el.dataset.col ?? null,
      text: el.textContent.trim().slice(0, 12),
      visible: el.getClientRects().length > 0,
      w: Math.round(el.getBoundingClientRect().width),
      textW,
      availW
    };
  });
  const rows = [...document.querySelectorAll('.requirements-row')].slice(0, 3);
  const rowCounts = rows.map(
    (r) => [...r.children].filter((c) => c.getClientRects().length > 0).length
  );
  return {
    headers,
    rowCount: document.querySelectorAll('.requirements-row').length,
    rowCounts,
    bulk: document.querySelector('.requirements-table')?.classList.contains('requirements-table--bulk') ?? false
  };
};

const browser = await chromium.launch({ executablePath: auditEnvironment.chrome });
const auth = await authenticate();
const results = [];
try {
  for (const c of CASES) {
    const expected = expectedVisible(c.preset, c.vw);
    const url = `${auditEnvironment.base}/projects${c.preset !== 'default' ? `?preset=${c.preset}` : ''}`;
    const context = await browser.newContext({ viewport: { width: c.vw, height: 900 } });
    try {
      const s = await setupReadOnlyPage(context, auth, 'light', { language: c.lang ?? 'zh-CN' });
      await s.page.goto(url, { waitUntil: 'networkidle' });
      await s.page.waitForSelector('.requirements-thead', { timeout: 15000 });
      await s.page.waitForTimeout(600);

      const check = (snapshot, tag) => {
        const fails = [];
        if (snapshot.error) return [`[${tag}] ${snapshot.error}`];
        const visible = snapshot.headers.filter((h) => h.visible);
        const noCol = visible.filter((h) => !h.col).map((h) => h.text || '(空)');
        if (noCol.length) fails.push(`[${tag}] ${noCol.length} 个可见表头缺 data-col: ${noCol.join('/')}`);
        const got = visible.filter((h) => h.col).map((h) => h.col).sort();
        const want = [...expected].sort();
        if (JSON.stringify(got) !== JSON.stringify(want)) {
          fails.push(`[${tag}] 表头集合 ≠ 期望 got=[${got.join(',')}] want=[${want.join(',')}]`);
        }
        const zeroW = visible.filter((h) => h.w < 2).map((h) => h.col ?? h.text);
        if (zeroW.length) fails.push(`[${tag}] 0 宽可见表头: ${zeroW.join(',')}`);
        // I21a/F-09: 文本 Range 超出内容盒 = 表头被截断/压到相邻列
        const clipped = visible
          .filter((h) => h.textW != null && h.availW != null && h.textW > h.availW + 1)
          .map((h) => `${h.col ?? h.text} (${Math.round(h.textW)}>${Math.round(h.availW)})`);
        if (clipped.length) fails.push(`[${tag}] 表头文本超出列宽: ${clipped.join(', ')}`);
        if (snapshot.rowCount === 0) {
          fails.push(`[${tag}] 无渲染行(行级计数检查跳过,但 fixture 板应有数据)`);
        } else {
          const bad = snapshot.rowCounts.filter((n) => n !== visible.length);
          if (bad.length) fails.push(`[${tag}] 行可见格数 ${snapshot.rowCounts.join(',')} ≠ 表头可见数 ${visible.length}`);
        }
        return fails;
      };

      let fails = check(await s.page.evaluate(collect), 'rest');
      if (c.bulk) {
        await s.page.locator('.requirements-row [data-testid="req-checkbox"]').first().click();
        await s.page.waitForSelector('.requirements-table--bulk', { timeout: 5000 });
        await s.page.waitForTimeout(200);
        const snap = await s.page.evaluate(collect);
        if (!snap.bulk) fails.push('[bulk] 批量条未激活');
        fails.push(...check(snap, 'bulk'));
      }
      if (s.errors.length) fails.push(`page errors: ${s.errors.slice(0, 3).join(' | ')}`);
      results.push({ case: `${c.preset}@${c.vw}${c.lang ? `+${c.lang}` : ''}${c.bulk ? '+bulk' : ''}`, ok: fails.length === 0, fails });
    } catch (e) {
      results.push({ case: `${c.preset}@${c.vw}${c.lang ? `+${c.lang}` : ''}${c.bulk ? '+bulk' : ''}`, ok: false, fails: [String(e.message).slice(0, 200)] });
    } finally {
      await context.close();
    }
  }
} finally {
  await browser.close();
}

for (const r of results) {
  console.log(`${r.ok ? 'PASS' : 'FAIL'}  ${r.case}`);
  for (const f of r.fails) console.log(`      ${f}`);
}
const failed = results.filter((r) => !r.ok).length;
console.log(failed ? `\n${failed}/${results.length} 组合失守` : `\n${results.length}/${results.length} 组合对齐`);
process.exit(failed ? 1 : 0);
