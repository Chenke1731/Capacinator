#!/usr/bin/env node
/**
 * 样式变量引用守卫（I24 同族排查，2026-11-23）。
 *
 * 现象：样式里引用的变量没定义、或在页面上解析不出颜色，那句声明被浏览器整句丢弃——
 * 界面少了颜色 / 描边 / 光晕 / 焦点环，却没有任何报错。全站通用的键盘焦点环
 * （design-system.css 的 *:focus-visible）自 2025-08-27（theme-config 开始往 <html> 写内联变量）起就这样失效；审计页的"更新"徽标、
 * 地点页的主按钮、生命周期气泡的当前行淡底同理。
 *
 * 三条规则，各有独立的会红原因（--selftest 逐条注入）：
 *   R1 未定义：client/src 里引用的 var(--x) 必须在 client/src 里有定义（样式表的 `--x:`，
 *      代码里的 '--x': / setProperty('--x') / 模板串前缀 `--req-${…}`）；Radix / Tailwind
 *      运行时注入的名字除外（--radix-* / --tw-* / --spacing）。
 *   R2 三元组裸用：globals.css 的 :root/.dark 与 lib/theme-config.ts 把一批名字定义成
 *      "H S% L%" 三段数值（要套 hsl() 才是颜色）。若某名字在 <body> 上没有解析成颜色的
 *      定义（index.css 的 [data-theme] 块负责把它重新定义成十六进制），却在颜色属性里被
 *      直接 var() 引用，声明无效。经 @theme inline 生成的 --color-* 别名只挂在 <html> 上，
 *      同样在其列。
 *   R3 根上别名：只挂在 :root 的规则里写 `--a: var(--b)`，别名在 <html> 上求值；b 若在
 *      <html> 上是三元组（theme-config 写进内联样式的名字，或只有 globals.css 定义的名字），
 *      --a 继承下去的就不是颜色。index.css 的 `:root, [data-theme=…]` 块同时命中 <body>，
 *      在 <body> 上重新求值，不受影响。
 *
 * 基线：scripts/lib/css-vars-baseline.json（只降不升；只收"引用了但未定义"的死代码例外，
 *   如无人使用的组件变体）。R2 / R3 不设基线——没有合法的存量形态。
 * 变异自证：--selftest 对三条规则各注入一处必红、干净样本必绿。
 *
 * 用法：
 *   node scripts/check-css-vars.mjs
 *   node scripts/check-css-vars.mjs --selftest
 *   node scripts/check-css-vars.mjs --update-baseline
 */
import { readdirSync, readFileSync, statSync, writeFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'client/src');
const BASELINE = path.join(ROOT, 'scripts/lib/css-vars-baseline.json');
const argv = process.argv.slice(2);
const has = (flag) => argv.includes(flag);
const NOTE = 'I24 同族排查：引用了但从未定义的样式变量，按"变量名@文件"冻结。只降不升；新引用必须有定义（--x: 或 setProperty），否则该声明被浏览器整句丢弃。修复后跑 node scripts/check-css-vars.mjs --update-baseline 下调。';

const RUNTIME_PROVIDED = /^--radix-|^--tw-|^--spacing$/;
const COLOR_PROP = /^(?:color|background(?:-color)?|border(?:-top|-right|-bottom|-left)?(?:-color)?|outline(?:-color)?|text-decoration-color|caret-color|accent-color|fill|stroke)$/;
const COLOR_FUNCTIONS = new Set(['hsl', 'hsla', 'rgb', 'rgba', 'color-mix', 'oklch', 'oklab', 'lab', 'lch', 'light-dark', 'hwb']);
const TRIPLET = /^-?\d+(?:\.\d+)?\s+-?\d+(?:\.\d+)?%\s+-?\d+(?:\.\d+)?%$/;
const ROOT_ONLY = /^(?::root|html|:host)(?:\s*,\s*(?::root|:host|html))*$/;
const matchesBody = (sel) => /data-theme|(^|[\s,>+~])body(?![\w-])/.test(sel);
const matchesHtml = (sel) => /data-theme|:root|(^|[\s,>+~])html(?![\w-])|:host/.test(sel);
const kebab = (s) => '--' + s.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase());

function walk(dir, out = []) {
  for (const entry of readdirSync(dir).sort()) {
    if (entry === 'node_modules' || entry === '__tests__' || entry === '__fixtures__' || entry.startsWith('.')) continue;
    const full = path.join(dir, entry);
    if (statSync(full).isDirectory()) walk(full, out);
    else if (/\.(css|ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}

const keepLines = (m) => m.replace(/[^\n]/g, ' ');
const lineOf = (text, index) => text.slice(0, index).split('\n').length;

/** `var(` 之外最近一层未闭合括号对应的函数名（hsl( / color-mix( …）；没有则返回 null。 */
function enclosingFunction(text, varIndex) {
  let depth = 0;
  for (let i = varIndex - 1; i >= 0; i -= 1) {
    const c = text[i];
    if (c === ')') depth += 1;
    else if (c === '(') {
      if (depth === 0) {
        const m = /([a-zA-Z-]+)$/.exec(text.slice(Math.max(0, i - 12), i));
        return m ? m[1].toLowerCase() : '';
      }
      depth -= 1;
    } else if (c === ';' || c === '{' || c === '}') return null;
  }
  return null;
}

const loadFiles = () => walk(SRC).map((full) => ({ rel: path.relative(ROOT, full), kind: full.endsWith('.css') ? 'css' : 'code', text: readFileSync(full, 'utf8') }));

/**
 * 纯分析：files = [{ rel, kind: 'css'|'code', text }]。
 * 返回 { violations: [{rule, file, line, name, selector, prop, detail}] }。
 */
export function analyze(files) {
  const defs = new Map(); // name -> [{ value, selector, file }]
  const dynamicPrefixes = [];
  const addDef = (name, value, selector, file) => {
    if (!defs.has(name)) defs.set(name, []);
    defs.get(name).push({ value: value.trim(), selector, file });
  };

  // ── 定义 ────────────────────────────────────────────────────────────────
  for (const f of files) {
    if (f.kind === 'css') {
      const css = f.text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
      for (const rule of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        const selector = rule[1].trim().replace(/\s+/g, ' ');
        if (selector.startsWith('@')) {
          // @theme inline { --color-*: var(--x) } 由 Tailwind 发到 :root，按根作用域记
          if (/^@theme\b/.test(selector)) for (const d of rule[2].matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;]+);/g)) addDef(d[1], d[2], ':root', f.rel);
          continue;
        }
        for (const d of rule[2].matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*([^;{}]+)[;}]/g)) addDef(d[1], d[2], selector, f.rel);
      }
    } else {
      const src = f.text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
      for (const m of src.matchAll(/['"`](--[a-zA-Z0-9-]+)['"`]\s*[:,]/g)) addDef(m[1], '(inline)', '(inline)', f.rel);
      for (const m of src.matchAll(/setProperty\(\s*['"`](--[a-zA-Z0-9-]+)['"`]/g)) addDef(m[1], '(setProperty)', '(inline)', f.rel);
      // 以变量名为键的读写：vars['--req-gap'] = …（需求台列宽那组运行时变量）
      for (const m of src.matchAll(/\[\s*['"`](--[a-zA-Z0-9-]+)['"`]\s*\]/g)) addDef(m[1], '(computed key)', '(inline)', f.rel);
      for (const m of src.matchAll(/`(--[a-zA-Z0-9-]*-)\$\{/g)) dynamicPrefixes.push(m[1]);
    }
  }
  // theme-config.ts：camelCase 键 → --kebab-case，applyTheme 写到 <html> 内联（值是三元组）
  const inlineTriplet = new Set();
  const themeConfig = files.find((f) => f.rel.endsWith('lib/theme-config.ts'));
  if (themeConfig) {
    for (const m of themeConfig.text.matchAll(/^\s*([a-zA-Z][a-zA-Z0-9]*)\s*:\s*"([^"]*)"\s*,?\s*(?:\/\/.*)?$/gm)) {
      const name = kebab(m[1]);
      addDef(name, m[2], ':root(theme-config inline)', themeConfig.rel);
      if (TRIPLET.test(m[2])) inlineTriplet.add(name);
    }
  }

  // ── 两套求值模型 ────────────────────────────────────────────────────────
  const list = (name) => defs.get(name) ?? [];
  // <body> 上解析成颜色：[data-theme]/body 规则里的字面颜色，或指向它们的别名（不动点）
  const bodyColor = new Set();
  for (const [name, ds] of defs) if (ds.some((d) => matchesBody(d.selector) && !TRIPLET.test(d.value) && !/^var\(/.test(d.value))) bodyColor.add(name);
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, ds] of defs) {
      if (bodyColor.has(name)) continue;
      if (ds.some((d) => matchesBody(d.selector) && (() => { const m = /^var\(\s*(--[a-zA-Z0-9-]+)\s*\)$/.exec(d.value); return m && bodyColor.has(m[1]); })())) { bodyColor.add(name); grew = true; }
    }
  }
  // <html> 上是三元组：theme-config 内联的名字，或只有 globals.css 那类根规则给出的三元组
  //（index.css 的 `:root, [data-theme]` 未分层十六进制会压过后者，但压不过内联样式）
  const htmlTriplet = new Set(inlineTriplet);
  for (const [name, ds] of defs) {
    if (htmlTriplet.has(name)) continue;
    const tripletOnHtml = ds.some((d) => TRIPLET.test(d.value) && (matchesHtml(d.selector) || /^\.dark$|^\.light$/.test(d.selector)));
    const hexOnHtml = ds.some((d) => !TRIPLET.test(d.value) && !/^var\(/.test(d.value) && /data-theme/.test(d.selector));
    if (tripletOnHtml && !hexOnHtml) htmlTriplet.add(name);
  }
  // 只挂在根上、指向 <html> 三元组名字的别名，本身在 <body> 上也解析不出颜色
  for (let grew = true; grew;) {
    grew = false;
    for (const [name, ds] of defs) {
      if (htmlTriplet.has(name) || bodyColor.has(name)) continue;
      const alias = ds.every((d) => /^var\(/.test(d.value)) && ds.some((d) => { const m = /^var\(\s*(--[a-zA-Z0-9-]+)\s*\)$/.exec(d.value); return m && htmlTriplet.has(m[1]); });
      if (alias) { htmlTriplet.add(name); grew = true; }
    }
  }

  // ── 引用 ────────────────────────────────────────────────────────────────
  const violations = [];
  const provided = (name) => name.endsWith('-') /* 模板串拼出来的名字 var(--color-${x})：动态，静态判不了 */ || defs.has(name) || RUNTIME_PROVIDED.test(name) || dynamicPrefixes.some((p) => name.startsWith(p));
  const judge = (name, raw, prop, where) => {
    if (!provided(name)) violations.push({ rule: 'R1', name, ...where, detail: '引用了从未定义的变量——该声明被浏览器整句丢弃' });
    else if (raw && COLOR_PROP.test(prop) && htmlTriplet.has(name) && !bodyColor.has(name)) violations.push({ rule: 'R2', name, ...where, detail: '颜色属性里直接引用在 <body> 上不是颜色的变量（需套 hsl()，或改用 index.css 的十六进制令牌）' });
  };
  for (const f of files) {
    if (f.kind === 'css') {
      const css = f.text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
      for (const rule of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
        const selector = rule[1].trim().replace(/\s+/g, ' ');
        if (selector.startsWith('@')) continue;
        const bodyAt = rule.index + rule[0].indexOf('{') + 1;
        for (const decl of rule[2].matchAll(/([a-zA-Z-]+)\s*:\s*([^;{}]+);/g)) {
          const valueAt = bodyAt + decl.index + decl[0].indexOf(decl[2]);
          for (const v of decl[2].matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
            const at = valueAt + v.index;
            const fn = enclosingFunction(css, at);
            judge(v[1], !fn || !COLOR_FUNCTIONS.has(fn), decl[1], { file: f.rel, line: lineOf(f.text, at), selector, prop: decl[1] });
          }
        }
        if (ROOT_ONLY.test(selector)) {
          for (const d of rule[2].matchAll(/(--[a-zA-Z0-9-]+)\s*:\s*var\(\s*(--[a-zA-Z0-9-]+)\s*\)/g)) {
            if (htmlTriplet.has(d[2])) violations.push({ rule: 'R3', name: d[1], file: f.rel, line: lineOf(f.text, rule.index), selector, prop: '', detail: `只挂在 :root 的别名指向 ${d[2]}——在 <html> 上求值得到的是 HSL 三段数值，不是颜色` });
          }
        }
      }
    } else {
      const src = f.text.replace(/\/\*[\s\S]*?\*\//g, keepLines);
      for (const v of src.matchAll(/var\(\s*(--[a-zA-Z0-9-]+)/g)) {
        const lineStart = src.lastIndexOf('\n', v.index) + 1;
        const lineText = src.slice(lineStart, src.indexOf('\n', v.index) < 0 ? undefined : src.indexOf('\n', v.index));
        const before = lineText.slice(0, v.index - lineStart);
        const prop = (/([a-zA-Z]+)\s*:\s*['"`][^'"`]*$/.exec(before) || [])[1] || '';
        const fn = enclosingFunction(lineText, v.index - lineStart);
        judge(v[1], !fn || !COLOR_FUNCTIONS.has(fn), prop.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase()), { file: f.rel, line: lineOf(f.text, v.index), selector: '(inline style)', prop });
      }
    }
  }
  return { violations };
}

function report(violations) {
  const r1 = [...new Set(violations.filter((v) => v.rule === 'R1').map((v) => `${v.name}@${v.file}`))].sort();
  const rest = violations.filter((v) => v.rule !== 'R1');
  let baseline = { note: NOTE, total: 0, entries: [] };
  try { baseline = JSON.parse(readFileSync(BASELINE, 'utf8')); } catch { /* 首次运行 */ }
  const allowed = new Set(baseline.entries || []);
  const newR1 = r1.filter((k) => !allowed.has(k));
  const stale = [...allowed].filter((k) => !r1.includes(k));
  for (const v of rest) console.error(`✗ ${v.file}:${v.line}  [${v.rule}] ${v.prop ? `${v.prop}: ` : ''}var(${v.name})  ${v.detail}  (${v.selector})`);
  for (const v of violations.filter((x) => x.rule === 'R1' && newR1.includes(`${x.name}@${x.file}`)).slice(0, 40)) console.error(`✗ ${v.file}:${v.line}  [R1] ${v.prop ? `${v.prop}: ` : ''}var(${v.name})  ${v.detail}  (${v.selector})`);
  if (stale.length) console.log(`note: 基线可下调 ${allowed.size} -> ${r1.length} 条；修复后跑 node scripts/check-css-vars.mjs --update-baseline`);
  if (rest.length || newR1.length) {
    console.error(`✗ css vars: R2/R3 ${rest.length} 处（没有合法存量形态）；R1 新增 ${newR1.length} 处未定义引用`);
    process.exit(1);
  }
  console.log(`css vars PASS — ${r1.length} 处未定义引用在基线内，无新增；R2/R3 零违例`);
}

function selftest() {
  const css = (rel, text) => ({ rel, kind: 'css', text });
  const code = (rel, text) => ({ rel, kind: 'code', text });
  const base = [
    css('client/src/globals.css', '@layer base {\n:root { --primary: 242 84% 61%; --border: 214 32% 91%; }\n.dark { --primary: 238 84% 67%; --border: 215 25% 27%; }\n}\n@theme inline { --color-primary: var(--primary); --color-border: var(--border-color); }'),
    css('client/src/index.css', ':root,\n[data-theme="light"] { --primary: #4f46e5; --primary-text: #4f46e5; --danger: #b91c1c; --border-color: #e5e7eb; --status-danger-border: var(--danger); }\n[data-theme="dark"] { --primary: #6366f1; --primary-text: #a5b4fc; --danger: #ef4444; --border-color: #374151; --status-danger-border: var(--danger); }'),
    code('client/src/lib/theme-config.ts', 'export const themeConfig = {\n  light: {\n    primary: "242 84% 61%",\n    info: "199 89% 48%",\n  },\n};'),
  ];
  const run = (extra) => analyze([...base, ...extra]).violations;
  let failed = false;
  const expect = (label, got, rule, name) => {
    if (!got.some((v) => v.rule === rule && v.name === name)) { console.error(`✗ selftest ${label}: 期望报出 [${rule}] ${name}，实际 ${JSON.stringify(got)}`); failed = true; }
  };
  const expectNone = (label, got) => {
    if (got.length) { console.error(`✗ selftest ${label}: 期望零违例，实际 ${JSON.stringify(got)}`); failed = true; }
  };

  // 干净样本
  expectNone('干净：套了 hsl() 的三元组引用', run([css('a.css', '.x { color: hsl(var(--border)); fill: hsl(var(--primary) / 0.75); border: 1px solid hsl(var(--border)); }')]));
  expectNone('干净：index.css 在 <body> 上重新定义成十六进制的名字可直接用', run([css('a.css', '.x { background: var(--primary); border-color: var(--danger); }')]));
  expectNone('干净：指向十六进制名字的别名可直接用', run([css('a.css', '.x:hover { border-color: var(--status-danger-border); }')]));
  expectNone('干净：有定义的普通变量', run([css('a.css', '.x { --foo: 1px; width: var(--foo); } .y { width: var(--foo, 2px); }')]));
  expectNone('干净：Radix 运行时注入', run([css('a.css', '.x { height: var(--radix-select-trigger-height); } .y { color: var(--tw-ring-color); }')]));
  expectNone('干净：模板串动态前缀', run([code('a.tsx', 'style={{ [`--req-w-${col}`]: px }}'), css('a.css', '.x { width: var(--req-w-name); }')]));
  expectNone('干净：同时命中 <body> 的块里写别名', run([css('a.css', ':root, [data-theme="light"] { --alias: var(--primary); }')]));
  expectNone('干净：根上别名指向 index.css 直接定义在 <html> 上的名字', run([css('a.css', ':root { --focus-ring-color: var(--primary-text); }')]));

  // R1
  expect('R1 样式表', run([css('a.css', '.x { color: var(--nope-color); }')]), 'R1', '--nope-color');
  expect('R1 内联样式', run([code('a.tsx', "style={{ border: '1px solid var(--nope-border)' }}")]), 'R1', '--nope-border');

  // R2
  expect('R2 三元组裸用', run([css('a.css', '.x { border: 1px solid var(--border); }')]), 'R2', '--border');
  expect('R2 theme-config 独有的名字', run([css('a.css', '.x { color: var(--info); }')]), 'R2', '--info');
  expect('R2 @theme inline 生成的 --color-* 别名', run([css('a.css', '.x { border-color: var(--color-primary); }')]), 'R2', '--color-primary');
  expect('R2 内联样式', run([code('a.tsx', "style={{ color: 'var(--border)' }}")]), 'R2', '--border');

  // R3
  expect('R3 根上别名指向 <html> 上的三元组名字', run([css('a.css', ':root { --focus-ring-color: var(--primary); }')]), 'R3', '--focus-ring-color');
  expect('R3 根上别名传递', run([css('a.css', ':root { --ring-alias: var(--color-primary); }')]), 'R3', '--ring-alias');

  if (failed) process.exit(1);
  console.log('✓ check-css-vars selftest passed（R1 ×2 / R2 ×4 / R3 ×2 注入必红；干净样本 8 组必绿）');
}

if (has('--selftest')) { selftest(); process.exit(process.exitCode || 0); }

if (has('--update-baseline')) {
  const r1 = [...new Set(analyze(loadFiles()).violations.filter((v) => v.rule === 'R1').map((v) => `${v.name}@${v.file}`))].sort();
  writeFileSync(BASELINE, JSON.stringify({ note: NOTE, updated: new Date().toISOString().slice(0, 10), total: r1.length, entries: r1 }, null, 2) + '\n');
  console.log(`✓ baseline written: ${r1.length} entries`);
  for (const k of r1) console.log('  ' + k);
  process.exit(0);
}

report(analyze(loadFiles()).violations);
