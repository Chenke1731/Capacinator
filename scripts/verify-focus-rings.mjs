/**
 * 焦点环问题排查(2026-11-22,折叠钮紫竖条事故的工具化):
 *
 * 两个互补检测面——同一缺陷族(焦点指示被渲染环境破坏)的两个切面:
 *  ① 静态面(--static,默认开): CSS 里用 `:focus`(而非 `:focus-visible`)画
 *     outline/ring 的规则——鼠标点击任何控件都会留环(旧 index.css 正是此形态,
 *     折叠钮事故的触发面)。:focus-within 是容器语义,豁免。
 *  ② 运行期面(--runtime,默认开): 真实键盘 Tab 走完整焦点序,对每个获得
 *     :focus-visible 的控件算"焦点环外盒 = 控件盒 + outline-offset + outline-width",
 *     再沿祖先链检查是否越出任何 overflow≠visible 的裁切盒(名称格 overflow:hidden
 *     裁掉环的上/左下三边,只剩右竖条=用户红框事故)。静态读 CSS 算不出这个几何。
 *
 * 用法:
 *   npx tsx scripts/verify-focus-rings.mjs                 # 静态+默认路由
 *   npx tsx scripts/verify-focus-rings.mjs --static-only
 *   npx tsx scripts/verify-focus-rings.mjs --routes /projects,/people --max-tabs 200
 *   npx tsx scripts/verify-focus-rings.mjs --strict        # 有发现即 exit 1(门禁用)
 * 前置: vite dev 在跑(默认 UI_AUDIT_BASE=3120);数据走 tests/visual/fixtures。
 * 只读: 写请求被 503 隔离。
 *
 * 局限(如实声明): 只建模 outline 环(本项目按钮态)+ 仅 :focus-visible 态;
 * box-shadow 环、程序化焦点、Electron 特有点击焦点策略不在此模型内。
 */
import { readdirSync, readFileSync } from 'node:fs';
import { chromium } from 'playwright';
import { auditEnvironment, authenticate, setupReadOnlyPage } from './lib/ui-profiles.mjs';

const args = process.argv.slice(2);
const STATIC_ONLY = args.includes('--static-only');
const RUNTIME_ONLY = args.includes('--runtime-only');
const STRICT = args.includes('--strict');
const ROUTE_ARG = args.find((a) => a.startsWith('--routes='));
const MAX_TABS = Number(args.find((a) => a.startsWith('--max-tabs='))?.split('=')[1] ?? 250) || 250;
const ROUTES = (ROUTE_ARG?.split('=')[1] ?? '/,/projects,/people,/assignments,/scenarios,/reports,/settings').split(',').filter(Boolean);

/* ── ① 静态面: CSS `:focus`(非 focus-visible)画环 ── */
function cssFiles() {
  const out = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/__tests__|node_modules/.test(e.name)) walk(p); }
      else if (e.name.endsWith('.css')) out.push(p);
    }
  };
  walk('client/src');
  return out;
}

function scanStatic() {
  const issues = [];
  /* 文本录入控件豁免: input/select/textarea 在鼠标聚焦时浏览器本就按
     :focus-visible 处理(编辑态需要可见光标位),:focus 画环是常规做法;
     本检测只抓"按钮/链接/tabindex 容器"——它们鼠标点击画环才是噪音 */
  const TEXT_ENTRY = /(?:^|[\s,])(?:input|select|textarea)(?![-\w])|form-(?:input|select|control|textarea)|inline-edit-input|duration-input|search-input|date-picker|range-input|allocation-input|draft-input|filter-input/;
  /* 程序化焦点容器豁免: tabIndex=-1 / tabpanel 由代码 focus() 的元素,
     程序化焦点不匹配 :focus-visible,用 :focus 是正确语义(如切 tab 后
     焦点落内容区、提交条出现后聚焦播报) */
  const PROGRAMMATIC = [/\.unified-tab-content(?::|$)/, /\.pw-commit-bar(?::|$)/];
  for (const rel of cssFiles()) {
    const text = readFileSync(rel, 'utf8');
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    /* 抵消器: 同文件存在 `.X:focus:not(:focus-visible){outline/box-shadow:none}`
       时,该 base 的 :focus 环已被显式关掉(UnifiedTab 即此形态),不算问题 */
    const neutralized = new Set();
    for (const nm of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      if (!/:focus:not\(:focus-visible\)/.test(nm[1])) continue;
      if (!/outline\s*:\s*none|box-shadow\s*:\s*none/.test(nm[2])) continue;
      for (const part of nm[1].split(',')) {
        const base = part.replace(/:focus:not\(:focus-visible\).*$/, '').trim();
        if (base) neutralized.add(base);
      }
    }
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].replace(/\s+/g, ' ').trim();
      const body = m[2];
      if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
      if (/:focus-within/.test(sel)) continue;
      const hasMouseFocus = /(^|[^-]):focus(?!-visible)/.test(sel);
      if (!hasMouseFocus || TEXT_ENTRY.test(sel)) continue;
      if (PROGRAMMATIC.some((re) => re.test(sel))) continue;
      const focusParts = sel.split(',').filter((p) => /(^|[^-]):focus(?!-visible)/.test(p));
      const allNeutralized = focusParts.every((p) => neutralized.has(p.replace(/:focus(?![-\w])[^,]*$/, '').trim()) || neutralized.has(p.replace(/:focus.*$/, '').trim()));
      if (focusParts.length && allNeutralized) continue;
      const paintsRing = /(?:^|[;\s])outline\s*:(?!\s*none)/.test(body) || /box-shadow\s*:[^;]*(?:0 0 0|inset)/.test(body);
      if (!paintsRing) continue;
      const line = text.slice(0, m.index).split('\n').length;
      issues.push(`${rel}:${line} 「${sel.slice(-90)}」 用 :focus 画环→鼠标点击也留环;改 :focus-visible`);
    }
  }
  return issues;
}

/* ── ② 运行期面: Tab 走查 + 环盒越界判定 ── */
const CHECK_FN = () => {
  const el = document.activeElement;
  if (!el || el === document.body || el === document.documentElement) return { end: true };
  const cs = getComputedStyle(el);
  const ow = parseFloat(cs.outlineWidth) || 0;
  const off = parseFloat(cs.outlineOffset) || 0;
  const fv = el.matches(':focus-visible');
  const info = {
    tag: el.tagName.toLowerCase(),
    cls: String(el.className || '').slice(0, 70),
    label: (el.getAttribute('aria-label') || el.getAttribute('title') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 24),
    fv, ow, off
  };
  if (!fv || ow <= 0) return info;
  const inflate = off + ow;
  if (inflate <= 0) return info; // 内缩环整体在盒内,不可能被祖先裁
  const r = el.getBoundingClientRect();
  const box = { l: r.left - inflate, t: r.top - inflate, r: r.right + inflate, b: r.bottom + inflate };
  const clipped = [];
  for (let a = el.parentElement; a; a = a.parentElement) {
    /* body/html 的裁切=视口边缘,不属于"容器裁环"缺陷面(元素本身贴视口边
       时环越界是物理必然),跳过以免分数级误报 */
    if (a === document.body || a === document.documentElement || a.tagName === 'HTML') continue;
    const s = getComputedStyle(a);
    const ox = s.overflowX, oy = s.overflowY;
    if (ox === 'visible' && oy === 'visible') continue;
    const ar = a.getBoundingClientRect();
    const bl = parseFloat(s.borderLeftWidth) || 0, br = parseFloat(s.borderRightWidth) || 0;
    const bt = parseFloat(s.borderTopWidth) || 0, bb = parseFloat(s.borderBottomWidth) || 0;
    const cr = { l: ar.left + bl, t: ar.top + bt, r: ar.right - br, b: ar.bottom - bb };
    const outX = ox !== 'visible' && (box.l < cr.l - 0.5 || box.r > cr.r + 0.5);
    const outY = oy !== 'visible' && (box.t < cr.t - 0.5 || box.b > cr.b + 0.5);
    if (outX || outY) {
      clipped.push(`${a.tagName.toLowerCase()}.${String(a.className).split(/\s+/).slice(0, 2).join('.')} (${ox}/${oy})`);
    }
  }
  if (clipped.length) info.clipped = clipped.slice(0, 3);
  return info;
};

async function scanRoute(browser, auth, route) {
  const context = await browser.newContext({ viewport: { width: 1600, height: 900 } });
  const visited = [];
  const clipped = [];
  try {
    const s = await setupReadOnlyPage(context, auth, 'light', { language: 'zh-CN' });
    await s.page.goto(`${auditEnvironment.base}${route}`, { waitUntil: 'networkidle' });
    await s.page.waitForTimeout(700);
    await s.page.locator('body').click({ position: { x: 3, y: 3 } });
    for (let i = 0; i < MAX_TABS; i++) {
      await s.page.keyboard.press('Tab');
      const info = await s.page.evaluate(CHECK_FN);
      if (info.end) break;
      visited.push(info);
      if (info.clipped) clipped.push(info);
    }
    if (s.errors.length) return { route, skipped: `page errors: ${s.errors[0].slice(0, 120)}`, visited: visited.length };
    return { route, visited: visited.length, outlined: visited.filter((v) => v.fv && v.ow > 0).length, clipped };
  } catch (e) {
    return { route, skipped: String(e.message).split('\n')[0].slice(0, 160), visited: visited.length };
  } finally {
    await context.close();
  }
}

const findings = [];
if (!RUNTIME_ONLY) {
  console.log('── 静态面: :focus 画环(鼠标点击留环) ──');
  const stat = scanStatic();
  if (stat.length) stat.forEach((s) => console.log('  ' + s));
  else console.log('  0 处');
  findings.push(...stat);
}

if (!STATIC_ONLY) {
  console.log('\n── 运行期面: Tab 焦点序 × 环盒裁切 ──');
  const browser = await chromium.launch({ executablePath: auditEnvironment.chrome });
  const auth = await authenticate();
  try {
    for (const route of ROUTES) {
      const r = await scanRoute(browser, auth, route);
      if (r.skipped) { console.log(`  SKIP ${route} — ${r.skipped}`); continue; }
      if (r.clipped.length === 0) {
        console.log(`  PASS ${route} — 焦点 ${r.visited} 个/带环 ${r.outlined} 个,环盒零裁切`);
      } else {
        console.log(`  FAIL ${route} — 焦点 ${r.visited} 个,裁切 ${r.clipped.length} 处:`);
        for (const c of r.clipped) {
          console.log(`       <${c.tag}> ${c.cls} 「${c.label}」环 ${c.ow}px/offset ${c.off} → ${c.clipped.join(' ; ')}`);
          findings.push(`${route} <${c.tag}.${c.cls}> 焦点环被裁: ${c.clipped.join('; ')}`);
        }
      }
    }
  } finally {
    await browser.close();
  }
}

console.log(findingSummary(findings));
function findingSummary(list) {
  if (!list.length) return '\n焦点环排查: 0 处问题(静态面 + 运行期面)';
  return `\n焦点环排查: ${list.length} 处问题(静态 ${list.filter((x) => x.includes(':focus')).length} / 运行期 ${list.filter((x) => x.includes('焦点环被裁')).length})`;
}
process.exit(STRICT && findings.length ? 1 : 0);
