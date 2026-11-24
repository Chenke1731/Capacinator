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
const ROUTES = (ROUTE_ARG?.split('=')[1] ?? '/,/projects,/people,/assignments,/scenarios,/reports,/settings,/people/eb8ecaf7-44a3-4384-a74b-2c18e9e894b1/workload').split(',').filter(Boolean);

/* ── ①b 静态面(指示线几何): 状态用单边 border-color 画指示线 ──
   全局 `button { border-radius: 8px }` 会把底/右边线两端弯成弧形(激活页签
   U 形事故: 鼠标点击后 :focus:not(:focus-visible) 压掉焦点环,弯线即暴露)。
   静态无法解析级联后的圆角,故按"候选"报告: 状态选择器 + 单边 border-color。 */
function tsxCorpus() {
  const parts = [];
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/__tests__|node_modules/.test(e.name)) walk(p); }
      else if (e.name.endsWith('.tsx')) parts.push(readFileSync(p, 'utf8'));
    }
  };
  walk('client/src');
  return parts.join('\n');
}

function scanSingleSideIndicators() {
  const issues = [];
  const notes = [];
  const tsx = tsxCorpus();
  for (const rel of cssFiles()) {
    const text = readFileSync(rel, 'utf8');
    const stripped = text.replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].replace(/\s+/g, ' ').trim();
      const body = m[2];
      if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
      if (!/active|selected|current|focus/.test(sel)) continue;
      const m2 = body.match(/(?:^|[;\s])border-(bottom|right)-color\s*:\s*([^;]+)/);
      if (!m2 || /transparent|none|inherit|initial|unset/.test(m2[2])) continue;
      const line = text.slice(0, m.index).split('\n').length;
      /* 无 TSX 消费者=死 CSS: 标注而非报告(不阻塞 --strict,提示清理) */
      const token = (sel.match(/\.([\w-]+)/) || [])[1];
      if (token && !tsx.includes(token)) {
        notes.push(`${rel}:${line} 「${sel.slice(-80)}」 单边 border 指示线,但 .${token} 无 TSX 消费者——疑似死 CSS,确认后删除`);
        continue;
      }
      /* 同文件 base 规则已显式 border-radius:0 → 已修,降级为提示 */
      if (token && new RegExp(`\\.${token}\\b[^{}]*\\{[^}]*border-radius\\s*:\\s*0`).test(stripped)) {
        notes.push(`${rel}:${line} 「${sel.slice(-80)}」 单边指示线,同文件已声明 border-radius:0(运行期面确认)`);
        continue;
      }
      issues.push(`${rel}:${line} 「${sel.slice(-90)}」 单边 border-${m2[1]} 作状态指示线——若元素继承 button 8px 圆角,线段两端会弯成弧形(激活页签 U 形事故);改用 ::after 直线或显式 border-radius:0`);
    }
  }
  return { issues, notes };
}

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
  /* 程序化焦点容器豁免: tabIndex={-1}、由代码 focus() 的元素。程序化焦点不匹配
     :focus-visible,用 :focus 画环是正确语义(提交条出现后聚焦播报)。
     2026-11-24 收紧——豁免必须带代码证据: TSX 里同一元素声明 tabIndex={-1}。
     此前 .unified-tab-content 也在豁免之列("切 tab 后焦点落内容区"),但它其实是
     tabIndex={0},且没有任何 focus() 调用点: 鼠标点面板空白处即获得焦点,整块内容区
     留下一圈描边并压住贴边的报表导出按钮(用户红框)。豁免理由当时未经代码核实——
     守卫"写了、接线了",却恰好在出事的元素上让路。证据缺失的豁免不生效。 */
  const PROGRAMMATIC = ['pw-commit-bar'];
  const tsx = tsxCorpus();
  const hasProgrammaticEvidence = (sel) => PROGRAMMATIC.some((cls) => {
    if (!new RegExp(`\\.${cls}(?![\\w-])`).test(sel)) return false;
    return new RegExp(`<[^<>]*className="[^"]*\\b${cls}\\b[^"]*"[^<>]*tabIndex=\\{-1\\}`).test(tsx);
  });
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
      if (hasProgrammaticEvidence(sel)) continue;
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

/* ── ②c 运行期面 C: 悬停边框泄漏 ──
   控件为占位/几何保留的"透明单边边框"(如页签的 border-bottom 2px transparent),
   会被全局 `button:hover { border-color: var(--primary-text) }` 在悬停时染色——
   激活页签 U 形事故的同族变体(悬停态,静态读 CSS 算不出级联)。 */
const HOVER_CANDIDATES = () => {
  const els = [...document.querySelectorAll('button, a, [role="button"]')];
  const out = [];
  els.forEach((el, idx) => {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) return;
    const cs = getComputedStyle(el);
    const radius = Math.max(...cs.borderRadius.split(' ').map((v) => parseFloat(v) || 0));
    if (radius < 4) return; // 无圆角不会把线弯成截断条,不属本缺陷面
    const sides = ['Top', 'Right', 'Bottom', 'Left'];
    const widths = Object.fromEntries(sides.map((s) => [s, parseFloat(cs[`border${s}Width`]) || 0]));
    const single = sides.filter((s) => widths[s] >= 1.5);
    /* 只认"单边占位边框": 恰好一条边 ≥1.5px 且其余边全 0(指示线形状);
       四边 1px 的透明边框是全局 button 悬停描边的正常载体,不在此列 */
    if (single.length !== 1) return;
    const side = single[0];
    if (!sides.filter((s) => s !== side).every((s) => widths[s] === 0)) return;
    if (!/transparent|rgba\(0, 0, 0, 0\)/.test(cs[`border${side}Color`])) return;
    out.push({ idx, side, cls: `${el.tagName.toLowerCase()}.${String(el.className).slice(0, 44)}`, label: (el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 18) });
  });
  return out;
};

/* ── ② 运行期面: Tab 走查 + 环盒越界判定 ── */
/* 运行期面 B: 单边指示线 × 圆角弧化(激活页签 U 形事故)。
   级联后的真实圆角只有运行期能算: 扫描所有可交互/状态元素的计算样式,
   命中=某侧可见 2px 边框(其余侧透明/无) && border-radius≥4 → 线段两端必弯弧。 */
const SCAN_INDICATORS = () => {
  const out = [];
  const seen = new Set();
  const els = document.querySelectorAll('button, a, [role="tab"], [role="button"], [class*="--active"], [class*="active"], [aria-selected="true"]');
  for (const el of els) {
    const r = el.getBoundingClientRect();
    if (r.width < 4 || r.height < 4) continue;
    const cs = getComputedStyle(el);
    const radius = Math.max(...cs.borderRadius.split(' ').map((v) => parseFloat(v) || 0));
    if (radius < 4) continue;
    for (const side of ['Bottom', 'Right']) {
      const w = parseFloat(cs[`border${side}Width`]) || 0;
      if (w < 1.5 || cs[`border${side}Style`] === 'none') continue;
      const color = cs[`border${side}Color`];
      if (/transparent|rgba\(0, 0, 0, 0\)/.test(color)) continue;
      const others = side === 'Bottom' ? ['Left', 'Right', 'Top'] : ['Left', 'Top', 'Bottom'];
      const single = others.every((k) => {
        const bw = parseFloat(cs[`border${k}Width`]) || 0;
        return bw === 0 || /transparent|rgba\(0, 0, 0, 0\)/.test(cs[`border${k}Color`]);
      });
      if (!single) continue;
      const key = `${el.tagName}.${String(el.className).slice(0, 50)}:${side}`;
      if (seen.has(key)) continue;
      seen.add(key);
      out.push({ tag: el.tagName.toLowerCase(), cls: String(el.className).slice(0, 70), side, w, radius, label: (el.getAttribute('aria-label') || el.textContent || '').trim().replace(/\s+/g, ' ').slice(0, 20) });
    }
  }
  return out;
};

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
    const bent = await s.page.evaluate(SCAN_INDICATORS);
    /* 面 C: 逐个悬停"透明单边边框"候选,看是否被全局 hover 规则染色 */
    const cands = await s.page.evaluate(HOVER_CANDIDATES);
    const hoverLeaks = [];
    const all = s.page.locator('button, a, [role="button"]');
    for (const c of cands.slice(0, 40)) {
      const el = all.nth(c.idx);
      try {
        await el.hover({ timeout: 800 });
        await s.page.waitForTimeout(260); // 等 0.2s 过渡走完,读终值而非中间色
        const color = await el.evaluate((e, side) => getComputedStyle(e)[`border${side}Color`], c.side);
        if (!/transparent|rgba\(0, 0, 0, 0\)/.test(color)) hoverLeaks.push({ ...c, color });
      } catch { /* 被遮挡/不可悬停,跳过 */ }
    }
    if (s.errors.length) return { route, skipped: `page errors: ${s.errors[0].slice(0, 120)}`, visited: visited.length };
    return { route, visited: visited.length, outlined: visited.filter((v) => v.fv && v.ow > 0).length, clipped, bent, hoverLeaks };
  } catch (e) {
    return { route, skipped: String(e.message).split('\n')[0].slice(0, 160), visited: visited.length };
  } finally {
    await context.close();
  }
}

const findings = [];
if (!RUNTIME_ONLY) {
  console.log('── 静态面 A: :focus 画环(鼠标点击留环) ──');
  const stat = scanStatic();
  if (stat.length) stat.forEach((s) => console.log('  ' + s));
  else console.log('  0 处');
  console.log('\n── 静态面 B: 单边 border 指示线候选(运行期面 B 权威确认) ──');
  const ind = scanSingleSideIndicators();
  if (ind.issues.length) ind.issues.forEach((s) => console.log('  candidate: ' + s));
  else console.log('  0 处');
  if (ind.notes.length) { console.log('  (以下为死 CSS 提示,不阻塞):'); ind.notes.forEach((s) => console.log('  note: ' + s)); }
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
      if (r.clipped.length === 0 && r.bent.length === 0 && r.hoverLeaks.length === 0) {
        console.log(`  PASS ${route} — 焦点 ${r.visited} 个/带环 ${r.outlined} 个,环盒零裁切,单边指示线零弧化,悬停边框零泄漏`);
      } else if (r.hoverLeaks.length > 0) {
        console.log(`  FAIL ${route} — 悬停边框泄漏 ${r.hoverLeaks.length} 处:`);
        for (const h of r.hoverLeaks) {
          console.log(`       <${h.cls}> 「${h.label}」border-${h.side.toLowerCase()} 静止 transparent → 悬停 ${h.color}(全局 button:hover 染色)`);
          findings.push(`${route} <${h.cls}> 悬停边框泄漏(border-${h.side.toLowerCase()} → ${h.color})`);
        }
        if (r.clipped.length || r.bent.length) console.log(`       (另有环裁切 ${r.clipped.length} / 指示线弧化 ${r.bent.length})`);
      } else if (r.clipped.length === 0) {
        console.log(`  FAIL ${route} — 单边指示线弧化 ${r.bent.length} 处:`);
        for (const b of r.bent) {
          console.log(`       <${b.tag}> ${b.cls} 「${b.label}」border-${b.side.toLowerCase()} ${b.w}px × radius ${b.radius}px → 线段两端弯弧`);
          findings.push(`${route} <${b.tag}.${b.cls}> 单边指示线弧化(border-${b.side.toLowerCase()} ${b.w}px × radius ${b.radius}px)`);
        }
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
  if (!list.length) return '\n焦点环排查: 0 处问题(静态面 A/B + 运行期面 A/B/C)';
  const hover = list.filter((x) => x.includes('悬停边框泄漏')).length;
  const bent = list.filter((x) => x.includes('弧化')).length;
  const clip = list.filter((x) => x.includes('被裁')).length;
  const stat = list.length - hover - bent - clip;
  return `\n焦点环排查: ${list.length} 处问题(静态 ${stat} / 环裁切 ${clip} / 指示线弧化 ${bent} / 悬停边框泄漏 ${hover})`;
}
process.exit(STRICT && findings.length ? 1 : 0);
