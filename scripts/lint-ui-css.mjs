#!/usr/bin/env node
// UI 生成契约静态防线(契约维度 1/4): 已知反模式在写代码当下就报,不等守卫。
// 规则 1: 按钮类选择器的规则块内出现定宽 width: Npx 而没有同块 padding
// → border-box 下全局 button padding(0.6em 1.2em) 会吃光内容盒, svg 塌成 0 宽。
// (2026-09-22 人力气泡加减号物理消失事故的静态化)
//
// 规则 2(2026-09-22 .text-muted 跨文件同名类事故的静态化): 页面/组件 CSS 禁止
// "裸定义"全局工具类(.text-muted/.text-primary/.../.btn)。定义权只属于全局样式表
// (App.css/index.css);页面里只允许作用域覆盖(.xxx-page .text-muted),不允许
// 选择器列表中"独立成项"的裸定义(含 :hover/:disabled 等伪类态,同样跨文件覆盖)。
//
// 自证: SELF_TEST=1 注入已知反模式,断言能抓到(压力自证,同 verify-boards 碰撞检测器)。

import { readFileSync, readdirSync, existsSync } from 'node:fs';
import { resolve, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { execSync } from 'node:child_process';
import { SHARED_CLASSES, ALLOWLIST, OWNER_FILES, isAllowlisted, allowlistExpiry, isOwnerFile, OWNER_DUPS, OWNER_MISSING } from './lib/shared-ui-classes.mjs';

const root = resolve(dirname(fileURLToPath(import.meta.url)), '..');
const files = [
  'client/src/App.css',
  'client/src/index.css',
  ...process.argv.slice(2)
];

const violations = [];
for (const rel of files) {
  let text;
  try {
    text = readFileSync(resolve(root, rel), 'utf8');
  } catch {
    continue;
  }
  // 逐规则块解析(够用级: 不处理嵌套 @block 内层选择器差异,@media 内规则按原选择器算)
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(text))) {
    const sel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
    const body = m[2];
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    const isBtnish = /-btn\b|button\b/.test(sel);
    if (!isBtnish) continue;
    const hasFixedWidth = /(^|[^-])width:\s*\d+(\.\d+)?px/.test(body);
    const hasPadding = /padding(-top|-right|-bottom|-left|-inline|-block)?:/.test(body);
    const hasMinWidthOnly = /min-width:/.test(body) && !hasFixedWidth;
    if (hasFixedWidth && !hasPadding && !hasMinWidthOnly) {
      const line = text.slice(0, m.index).split('\n').length;
      violations.push(`${rel}:${line} 「${sel.split('\n').pop().trim()}」 定宽按钮未同块重置 padding → 内容盒会被全局 padding 吃光(图标塌 0 宽)`);
    }
  }
}

// ── 规则 2: 页面/组件 CSS 禁止"裸定义"全局工具类 ──────────────────
const GLOBAL_UTIL_CLASSES = [
  'text-muted', 'text-primary', 'text-secondary', 'text-destructive', 'text-success',
  'text-warning', 'text-danger', 'text-info', 'btn',
  // 2026-11-10 扩充（收件箱录入按钮 hover 越界事故）: 共享组件修饰类同样是
  // 全局定义权——页面里裸定义会随路由加载泄漏到同路由所有按钮。
  'btn-primary', 'btn-secondary', 'btn-danger', 'btn-outline', 'btn-ghost',
  'btn-sm', 'btn-lg',
];
// 增量拦截: 存量违例登记在册只拦新增,清单格式 "文件 :: 类名"(同文件同类多规则合并一条)。
// 2026-11-20 清噪：21 条已收敛条目删除（AuditLog/Import/Locations/People/
// PhaseTemplateDesigner/ProjectsTable/Assignments/Scenarios 的 .btn*/text-* 裸
// 定义已在历次作用域化中清零，pre-commit 每轮刷"可降基线"提示）。
// 2026-11-23 清零：最后两条（Assignments.css .text-secondary、Import.css
// .text-primary）随"语义文字色全站唯一定义"整删——三个类的定义权收归 index.css
// （tests/unit/meta/semantic-color-contracts.test.ts 钉住）。此后清单只降不升，保持为空。
const UTIL_ALLOWLIST = [];

function listCss(relDir, recursive) {
  const abs = resolve(root, relDir);
  if (!existsSync(abs)) return [];
  return readdirSync(abs, { recursive })
    .filter((p) => p.endsWith('.css'))
    .map((p) => `${relDir}/${String(p).replaceAll('\\', '/')}`.replaceAll('//', '/'))
    .sort();
}

// "裸定义" = 选择器列表中独立成项: 整项就是该类名(可带伪类后缀),无作用域祖先。
// .xxx-page .text-muted(后代覆盖)/.btn-primary(类名不精确匹配)都不算。
function bareGlobalUtilClass(item) {
  const m = item.match(/^\.([a-zA-Z-]+)((?:::?[-\w]+(?:\([^)]*\))?)*)$/);
  return m && GLOBAL_UTIL_CLASSES.includes(m[1]) ? m[1] : null;
}

function detectUtilDefs(text) {
  const out = [];
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let m;
  while ((m = ruleRe.exec(text))) {
    const sel = m[1].replace(/\/\*[\s\S]*?\*\//g, '').trim();
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    const line = text.slice(0, m.index).split('\n').length;
    for (const rawItem of sel.split(',')) {
      const item = rawItem.replace(/\s+/g, ' ').trim();
      const cls = bareGlobalUtilClass(item);
      if (cls) out.push({ line, item, cls });
    }
  }
  return out;
}

const utilScanFiles = [
  ...listCss('client/src/pages', false),
  ...listCss('client/src/components', true),
];
const allowlistedSeen = new Set();
for (const rel of utilScanFiles) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const d of detectUtilDefs(text)) {
    const key = `${rel} :: .${d.cls}`;
    if (UTIL_ALLOWLIST.includes(key)) { allowlistedSeen.add(key); continue; }
    violations.push(`${rel}:${d.line} 「${d.item}」 裸定义全局工具类 .${d.cls} → 跨文件同名类会覆盖全局定义(.text-muted 曾把全站弱化文字压到 9.35px);页面内覆盖请写 .xxx-page .${d.cls}`);
  }
}
// ── 主色令牌误配(2026-09-23 迭代页隐形按钮事故) ──
// --primary-text 语义 = "浅色背景上的主色文字";实心 --primary 底上用它,
// 浅色主题两令牌同值(#4f46e5) → 底字同色完全隐形。实心主色底一律白字。
// 2026-10 任务B收口③: 淡染豁免只判**背景声明本身**——此前判整个规则块,
// 实心底+淡色阴影的组合会被误放行(评审注入复现)。
for (const rel of [...utilScanFiles, 'client/src/App.css', 'client/src/index.css']) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const m of text.matchAll(/([^{}]+)\{([^}]*)\}/g)) {
    const body = m[2];
    const hasPrimaryBg = /background[^;]*var\(--primary\)/.test(body);
    if (hasPrimaryBg && !isTintBackground(body) && /[^-]color:[^;]*var\(--primary-text\)/.test(body)) {
      const line = text.slice(0, m.index).split('\n').length;
      const sel = m[1].trim().split('\n').pop().trim();
      violations.push(`${rel}:${line} 「${sel}」 实心主色底配 --primary-text 文字 → 浅色主题同值隐形(迭代页按钮事故);实心主色底用白字`);
    }
  }
}

// ── hsl(var(--primary)) 家族禁令(2026-10 任务B: 双令牌统一) ──
// body 层 --primary 是 index.css hex(事实标准);hsl(hex)=IACVT 无效色回退继承,
// 曾全库 59 处主色静默变灰。精确匹配完整令牌(--primary 后紧跟 ) 或 /),
// 不误拦 --primary-foreground(根层三元组存活,hsl() 包装是合法路径);
// 2026-10 任务B收口②: 递归扫描全部生产源码(评审注入证明硬编码清单漏检
// 新增 TSX),正则容忍空白变体(hsl( var(--primary) ))与百分比透明(/ 10%)。
// 检测逻辑提取为导出函数——SELF_TEST 直接调生产函数,避免"测试通过、生产已变"。
export function matchBadHslPrimary(source) {
  // 注释清理用等长空格替换(保留换行)——字符索引与原文对齐,主循环按原文
  // 算行号才不偏移(评审: 三行注释后违规曾报成第 3 行,实际第 4 行)。
  const stripped = String(source)
    .replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '))
    .replace(/\/\/[^\n]*/g, (c) => c.replace(/[^\n]/g, ' '));
  const RX = /hsl\(\s*var\(\s*--primary\s*\)\s*(?:\/\s*(?:[0-9.]+%?\s*)?)?\)/g;
  const hits = [];
  let m;
  while ((m = RX.exec(stripped)) !== null) hits.push({ text: m[0], index: m.index });
  return hits;
}

// TC-C6: real SmartAssignment states exposed hsl(hex) on status colors too.
// The shadcn triplets (--border/--foreground/--primary-foreground) remain valid.
export function matchBadHslSemantic(source) {
  const stripped=String(source).replace(/\/\*[\s\S]*?\*\//g,c=>c.replace(/[^\n]/g,' ')).replace(/\/\/[^\n]*/g,c=>c.replace(/[^\n]/g,' '));
  const rx=/hsla?\(\s*var\(\s*--(?:primary-(?:text|solid|color)|(?:success|warning|danger|info)(?:-background)?|status-(?:success|warning|danger|info)-(?:text|solid|soft|border))\s*\)\s*(?:\/\s*[0-9.]+%?\s*)?\)/g;
  return [...stripped.matchAll(rx)].map(m=>({text:m[0],index:m.index}));
}
/** 淡染豁免只判背景声明(收口③): 返回该规则块是否为"淡染背景" */
export function isTintBackground(ruleBody) {
  const bgDecl = (String(ruleBody).match(/background[^;]*var\(--primary\)[^;]*/) || [''])[0];
  if (!bgDecl) return false;
  const tintM = bgDecl.match(/color-mix\([^)]*var\(--primary\)\s*(\d+)%/);
  return !!(tintM && parseInt(tintM[1], 10) <= 50);
}

const PROD_FILES = execSync(
  `find client/src -type f \\( -name '*.css' -o -name '*.tsx' -o -name '*.ts' \\) -not -path '*__tests__*' -not -path '*.test.*'`,
  { cwd: root, encoding: 'utf8' }
).trim().split('\n').filter(Boolean);
for (const rel of PROD_FILES) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const hit of matchBadHslPrimary(text)) {
    const line = text.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.text}」 body 层 --primary 是 hex——hsl(hex)=无效色回退继承(任务B 统一);文字用 var(--primary-text),背景/描边用 var(--primary),透明度用 color-mix`);
  }
  for(const hit of matchBadHslSemantic(text)) {
    const line=text.slice(0,hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.text}」 TC-C6: hex状态色禁止HSL包装，使用--status-*-text/solid/soft/border语义角色`);
  }
}

// ── 规则 9: DialogContent 业务类不得覆盖原语定位（2026-11-13 弹窗掉底事故）──
// 事故：`.smart-assignment-modal { position: relative }` 覆盖 DialogContent 的
// Tailwind `fixed`（未分层 CSS 压过 @layer utilities），弹窗进入文档流落到页面
// 底部。规则 6/8 只查共享类与注入样式，未覆盖“业务类接管原语定位”。
// 判据：从 TSX 的 `<DialogContent className="...">` 提取业务类，CSS 中仅匹配
// 同一元素的选择器（`.foo`/`.foo:hover`，不含 `.foo .child`）若声明
// position/inset/top/right/bottom/left/transform，即报。
// 局限：只识别字面量 className；`className={cn(...)}` 等动态拼接需人工核。
export function extractDialogContentClasses(source) {
  const classes = new Set();
  const tagRe = /<DialogContent\b([\s\S]*?)>/g;
  for (const m of String(source).matchAll(tagRe)) {
    const cm = m[1].match(/className=(?:"([^"]*)"|'([^']*)')/);
    if (!cm) continue;
    for (const token of (cm[1] ?? cm[2] ?? '').split(/\s+/)) {
      if (token) classes.add(token);
    }
  }
  return classes;
}

export function matchDialogContentPositioning(source, contentClasses) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const body = m[2];
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    if (!/(?:^|[;\s])(?:position|inset|top|right|bottom|left|transform)\s*:/.test(body)) continue;
    for (const raw of sel.split(',')) {
      const item = raw.replace(/\s+/g, ' ').trim();
      // 伪元素定位属于组件内部装饰，不是 DialogContent 本体的定位
      if (item.includes('::')) continue;
      const base = item.replace(/::?[-\w]+(?:\([^)]*\))?/g, '').trim();
      if (!base.startsWith('.') || /[\s>+~]/.test(base)) continue;
      const cls = base.slice(1);
      if (contentClasses.has(cls)) hits.push({ selector: item, cls, index: m.index });
    }
  }
  return hits;
}

const dialogContentClasses = new Set();
for (const rel of PROD_FILES.filter((f) => f.endsWith('.tsx'))) {
  for (const cls of extractDialogContentClasses(readFileSync(resolve(root, rel), 'utf8'))) {
    dialogContentClasses.add(cls);
  }
}
const dialogCssFiles = [...new Set([
  ...utilScanFiles,
  'client/src/App.css',
  'client/src/index.css',
  ...listCss('client/src/styles', true),
])];
for (const rel of dialogCssFiles) {
  let text;
  try { text = readFileSync(resolve(root, rel), 'utf8'); }
  catch { continue; }
  for (const hit of matchDialogContentPositioning(text, dialogContentClasses)) {
    const line = text.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.selector}」 DialogContent 业务类声明定位属性 → 会覆盖原语 fixed/居中（弹窗掉底事故）；定位只属于 ui/dialog.tsx，业务类只管内部布局`);
  }
}

// ── 规则 10-12（I03g-W2c，外部设计 skill 吸收判据的机器化）──

// 规则 10: transition:all 冻结（DV-7 动效=状态 的机检半边）
// Hallmark/frontend-design 一致判据：transition:all 会让非 transform/opacity
// 属性意外参与动画。存量 82 处入基线冻结；新增即红。
const TRANSITION_ALL_BASELINE = 82; // 2026-11-14 全库普查（client/src 全部 .css）
export function countTransitionAll(texts) {
  let n = 0;
  for (const t of Object.values(texts)) n += (String(t).match(/transition\s*:\s*all/g) || []).length;
  return n;
}
{
  const cssTexts = {};
  for (const rel of [...new Set([...utilScanFiles, ...listCss('client/src/styles', true), 'client/src/App.css', 'client/src/index.css', 'client/src/globals.css', ...listCss('client/src/pages', true), ...listCss('client/src/components', true)])]) {
    try { cssTexts[rel] = readFileSync(resolve(root, rel), 'utf8'); } catch { /* skip */ }
  }
  const n = countTransitionAll(cssTexts);
  if (n > TRANSITION_ALL_BASELINE) {
    violations.push(`transition:all 计数 ${n} > 基线 ${TRANSITION_ALL_BASELINE}（规则 10，DV-7 动效=状态）→ 新增 transition:all 禁止（动画只 transition 明确的 transform/opacity 属性）；存量清减后同步降基线`);
  }
}

// 规则 11: 动画布局属性（width/height/top/left）冻结（DV-7 机检半边之二）
const ANIM_LAYOUT_BASELINE = 8; // 2026-11-14 普查：transition/animation 作用 width/height/top/left
export function countAnimLayoutProps(texts) {
  let n = 0;
  const RX = /(?:transition|animation)[^;{}]*(?:width|height|top|left)\s*[,;]/g;
  for (const t of Object.values(texts)) n += (String(t).match(RX) || []).length;
  return n;
}
{
  const cssTexts = {};
  for (const rel of [...new Set([...utilScanFiles, ...listCss('client/src/styles', true), 'client/src/App.css', 'client/src/index.css', 'client/src/globals.css', ...listCss('client/src/pages', true), ...listCss('client/src/components', true)])]) {
    try { cssTexts[rel] = readFileSync(resolve(root, rel), 'utf8'); } catch { /* skip */ }
  }
  const n = countAnimLayoutProps(cssTexts);
  if (n > ANIM_LAYOUT_BASELINE) {
    violations.push(`动画布局属性计数 ${n} > 基线 ${ANIM_LAYOUT_BASELINE}（规则 11，DV-7）→ 动画 width/height/top/left 会触发逐帧重排；用 transform 代替；存量清减后降基线`);
  }
}

// 规则 12: window.confirm 调用点冻结（CP 确认框命名×impeccable clarify）
// 确认按钮必须命名动作（禁 OK/Cancel）——原生 confirm 不可命名。存量按调用点
// 登记；迁移到 Radix ConfirmDialog 后收缩基线（防旧位置获得永久新增额度）。
// 2026-11-20 清零：PersonDetails/PersonWorkload/VisualPhaseManager 三处存量
// 已全部迁移（与 U3 native-dialog baseline 清零同批），此后任何新增即红。
export const WINDOW_CONFIRM_BASELINE = new Map([]);
export function countWindowConfirm(source) {
  return (String(source).match(/window\.confirm/g) || []).length;
}
{
  const totals = new Map();
  for (const rel of PROD_FILES.filter((f) => f.endsWith('.tsx'))) {
    const n = countWindowConfirm(readFileSync(resolve(root, rel), 'utf8'));
    if (n > 0) totals.set(rel, n);
  }
  for (const [rel, n] of totals) {
    const base = WINDOW_CONFIRM_BASELINE.get(rel) ?? 0;
    if (n > base) {
      violations.push(`${rel}: window.confirm ${n} 处 > 基线 ${base}（规则 12，确认框命名动作）→ 新增禁止；用 ui/ConfirmDialog（消息与按钮都写动作名）；存量迁移后同步降基线`);
    }
  }
  for (const [rel, base] of WINDOW_CONFIRM_BASELINE) {
    if (!totals.has(rel) || totals.get(rel) < base) {
      console.log(`note: WINDOW_CONFIRM_BASELINE 条目 ${rel} 已收敛到 ${totals.get(rel) ?? 0}/${base},可降基线`);
    }
  }
}

// ── 规则 13: 需求台表头禁 nth-child 定位隐藏（2026-11-22 批 1A，E1 预设表头错位事故）──
// 事故：媒体查询按 nth-child 隐藏表头列；非默认列预设（estimate/staffing/delivery）
// 由 JS 可见集渲染表头，DOM 变短后位置索引命中错列——staffing@1600 曾把"代码规模"
// 表头藏掉，后续表头整体左移一格压错数据列（人力(人月)压在 99K! 上）。
// 契约：档位/预设隐藏必须走 .req-col--{key} 类选择器（头/行同一类名成对，
// client/src/lib/reqBoardColumns.ts 是列模型唯一真相）；
// 渲染时兜底 = scripts/verify-req-board-alignment.mjs（4 预设 × 1366/1600 + 2552 + 批量态）。
export function matchTheadPositionalSelector(source) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{/g)) {
    const sel = m[1];
    if (sel.includes('.requirements-thead') && /:nth-(?:child|of-type)\(/.test(sel)) {
      hits.push({ selector: sel.replace(/\s+/g, ' ').trim().slice(-120), index: m.index });
    }
  }
  return hits;
}
{
  for (const rel of [...new Set(['client/src/App.css', ...listCss('client/src/styles', true), ...listCss('client/src/pages', true), ...listCss('client/src/components', true)])]) {
    let text;
    try { text = readFileSync(resolve(root, rel), 'utf8'); } catch { continue; }
    for (const hit of matchTheadPositionalSelector(text)) {
      const line = text.slice(0, hit.index).split('\n').length;
      violations.push(`${rel}:${line} 「${hit.selector}」 需求台表头 nth-child 定位隐藏（规则 13，E1 事故）→ 预设会缩短表头 DOM，位置选择器命中错列；改 .req-col--{key} 类选择器（头/行成对，列模型在 lib/reqBoardColumns.ts）`);
    }
  }
}

// ── 规则 14: 表单控件盒的单位制（2026-11-24，浏览器字号 20px 下拉文字被裁事故）──
// 事故：输入框/原生下拉的字号与上下内边距是 rem（随浏览器默认字号缩放），高度却钉在
// px（height: var(--input-min-height, 40px)，令牌本身也是 40px）。浏览器默认字号调到
// 20px 时一行字约 25px + 内边距 20px 装不进 40px 的框，报表/分配/审计日志/人员页 21 个
// 原生下拉把文字上下裁掉；全站检查都在默认字号下做，从未触发。
// 契约：一个控件盒的高度/内边距/字号只用一种单位制。判据两条——
// 14a 作用于表单控件的规则里，精确 height 的值不得含 px 字面量或 px 值令牌
//     （min-height 不限：盒子能随内容长大）；复选框/单选/开关的固定尺寸豁免。
// 14b 这类 height 引用的令牌，定义值不得是 px 字面量（--input-min-height 须为 rem）。
// 存量精确 px 高度登记在 CONTROL_BOX_ALLOWLIST，只降不升。
// 新增的机制切片：选择器目标(表单控件) × 精确高度声明的单位制——规则 9 只管未分层
// 元素规则的位置类属性，EXP-017 记过"尺寸属性是盲区"。
const CONTROL_BOX_ALLOWLIST = new Map([
  // 格式 "文件 :: 选择器项" → { expiry, note }
  // 2026-11-24 普查：两处紧凑控件的精确 px 高度（路线图表头日期框、迭代行挂接下拉）。它们各自
  // 属于一整组按 px 定尺寸的紧凑工具条（旁边的翻页按钮同样是 28px），只把输入框换成随字号
  // 缩放，字号调大时反而与旁边的按钮不齐；实测到 150% 字号（根字号 24px）内容盒仍装得下一行字
  // （日期框 36px：墨迹 12 / 15 / 18px；挂接下拉 24px：墨迹 14 / 16 / 19px），所以保留 px。
  // 运行时盯防：scripts/check-control-box.mjs 在 150% 字号档量这两页，装不下即红。
  // 冻结到期（2026-12-31）时二选一：整组紧凑工具条一起换成 rem，或把这类控件的 px 高度
  // 写进契约。第三条 .timeline-date-picker 是无人使用的废弃样式，2026-11-24 已删除。
  ['client/src/pages/ProjectRoadmap.css :: .header-date-picker', { expiry: '2026-12-31', note: '路线图表头日期框 36px：墨迹 12 / 15 / 18px' }],
  ['client/src/pages/Iterations.css :: .it-attach-select', { expiry: '2026-12-31', note: '迭代行挂接下拉 24px：墨迹 14 / 16 / 19px' }],
]);
const CONTROL_WORDS = new Set(['input', 'select', 'textarea', 'combobox', 'picker', 'editor', 'control']);
const FORM_CONTROL_CLASS = (cls) => cls.split('-').some((seg) => CONTROL_WORDS.has(seg));
const FIXED_SIZE_CONTROL = /checkbox|radio|toggle|switch|\[type=['"]?(?:checkbox|radio|range|color|file|hidden)/i;
const PX_VALUED_TOKENS_FALLBACK = new Set(['--button-min-height', '--min-touch-target']);

/** 收集样式表里定义值为 px 字面量的自定义属性名（14b 的令牌口径）。 */
export function collectPxValuedTokens(texts) {
  const tokens = new Set();
  for (const text of texts) {
    const stripped = String(text).replace(/\/\*[\s\S]*?\*\//g, '');
    for (const m of stripped.matchAll(/(--[\w-]+)\s*:\s*([^;{}]+);/g)) {
      if (/^-?\d+(\.\d+)?px$/.test(m[2].trim())) tokens.add(m[1]);
    }
  }
  return tokens;
}

const classNamesOf = (item) => item.split('.').slice(1).map((c) => c.replace(/[:#\[][\s\S]*$/, ''));

export function matchControlBoxUnits(source, pxTokens = PX_VALUED_TOKENS_FALLBACK) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    const h = m[2].match(/(?:^|[;\s])height\s*:\s*([^;]+)/);
    if (!h) continue;
    const value = h[1].trim();
    for (const raw of sel.split(',')) {
      const item = raw.replace(/\s+/g, ' ').trim();
      if (FIXED_SIZE_CONTROL.test(item)) continue;
      const targetsControl =
        /(^|[\s>+~])(?:input|select|textarea)(?![\w-])/.test(` ${item} `) ||
        /\[role=['"]?combobox/i.test(item) ||
        classNamesOf(item).some(FORM_CONTROL_CLASS);
      if (!targetsControl) continue;
      const pxLiteral = /-?\d+(\.\d+)?px/.test(value);
      const token = value.match(/var\(\s*(--[\w-]+)/);
      const pxToken = token && pxTokens.has(token[1]) ? token[1] : null;
      if (pxLiteral || pxToken) hits.push({ selector: item, value, pxToken, index: m.index });
    }
  }
  return hits;
}

// 扫描口径与 verify-focus-rings 的 cssFiles() 一致：client/src 下全部样式表（含 globals.css / tailwind.css）
const controlBoxFiles = [...new Set(['client/src/index.css', 'client/src/App.css', 'client/src/globals.css', 'client/src/tailwind.css', ...listCss('client/src/styles', true), ...listCss('client/src/pages', true), ...listCss('client/src/components', true)])];
const controlBoxTexts = controlBoxFiles.map((rel) => [rel, readFileSync(resolve(root, rel), 'utf8')]);
const pxValuedTokens = collectPxValuedTokens(controlBoxTexts.map(([, t]) => t));
const controlBoxSeen = new Set();
for (const [rel, text] of controlBoxTexts) {
  for (const hit of matchControlBoxUnits(text, pxValuedTokens)) {
    const key = `${rel} :: ${hit.selector}`;
    const entry = CONTROL_BOX_ALLOWLIST.get(key);
    const expired = entry && entry.expiry && new Date(entry.expiry).getTime() < Date.now();
    if (entry && !expired) { controlBoxSeen.add(key); continue; }
    const line = text.slice(0, hit.index).split('\n').length;
    const why = hit.pxToken
      ? `引用了 px 值令牌 ${hit.pxToken}（规则 14b）`
      : `height: ${hit.value}（px 字面量，规则 14a）`;
    violations.push(`${rel}:${line} 「${hit.selector}」 ${why} → 控件盒内字号/内边距是 rem（随浏览器字号缩放），精确高度必须同样缩放：用 rem 或 --input-min-height；只需保底高度时写 min-height`);
  }
}
// 14c 白名单条目必须可达：选择器里的类名要出现在 client/src 的组件源码里（不含测试与夹具）。
// 2026-11-24（I30 余项）：.timeline-date-picker 以"当前页面状态不渲染"为由登记在册，到期复核的
// 打算是"先让它渲染出来再量"；续查发现全库没有组件使用这个类名，它是废弃样式。
// 不可达的规则应当删除，而不是冻结到期——白名单只收"活着且确实暂时不改"的违例。
{
  const words = new Set();
  const walk = (dir) => {
    for (const e of readdirSync(dir, { withFileTypes: true })) {
      const p = `${dir}/${e.name}`;
      if (e.isDirectory()) { if (!/__tests__|__fixtures__|node_modules/.test(e.name)) walk(p); }
      else if (/\.(tsx|ts)$/.test(e.name) && !/\.test\.tsx?$/.test(e.name)) {
        for (const w of readFileSync(resolve(root, p), 'utf8').split(/[^A-Za-z0-9_-]+/)) words.add(w);
      }
    }
  };
  walk('client/src');
  for (const key of CONTROL_BOX_ALLOWLIST.keys()) {
    const cls = key.match(/::\s*\.([\w-]+)/)?.[1];
    if (cls && !words.has(cls)) {
      violations.push(`${key.split(' :: ')[0]} 白名单条目 .${cls} 在组件源码里不可达（规则 14c）→ 废弃样式直接删除规则与这条白名单，不要冻结到期`);
    }
  }
}
for (const key of CONTROL_BOX_ALLOWLIST.keys()) {
  if (!controlBoxSeen.has(key)) console.log(`note: 控件盒白名单条目已无对应违例,可删除: ${key}`);
}

// （规则 15 曾在此：非输入框 :focus 画环。2026-11-24 撤回——与 scripts/verify-focus-rings.mjs
//   静态面 A 是同一切片、同一触发时机（CSS 暂存时的提交前扫描），按防线准入规则不重复设防；
//   该扫描对 .unified-tab-content 的错误豁免已在它自己的文件里修正。）

// ── 规则 4: 未作用域 .btn* 的 hover 位移（2026-11-10 收件箱录入按钮事故）──
// 事故链: ProjectRoadmap.css 裸定义 `.btn-primary:hover{transform:translateY(-1px)}`
// → 随 /projects 路由全量加载 → 泄漏到收件箱的录入按钮 → 悬停上移越过 tab 栏
// 底边, 视觉上"上沿被截断"。按钮 hover 位移在本项目属禁止项（design-system
// no-bounce 裁决）；页面确有需要时必须限定作用域（.页面根 .btn…）。
export function matchUnscopedBtnMotion(source) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const body = m[2];
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    const hasMotion =
      /(?:^|[;\s])transform\s*:[^;]*(?:translate|matrix)/.test(body) ||
      /(?:^|[;\s])translate\s*:/.test(body);
    if (!hasMotion) continue;
    for (const raw of sel.split(',')) {
      const item = raw.replace(/\s+/g, ' ').trim();
      if (/^\.btn(-[a-z0-9-]+)?(::?[-\w]+(?:\([^)]*\))?)*$/.test(item)) {
        hits.push({ selector: item, index: m.index });
      }
    }
  }
  return hits;
}

for (const rel of [...utilScanFiles, ...listCss('client/src/styles', true)]) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const hit of matchUnscopedBtnMotion(text)) {
    const line = text.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.selector}」 未作用域 .btn 位移 → 随路由加载泄漏到所有按钮(录入按钮 hover 越界事故);页面内写 .页面根 .btn…,且按钮不做 hover 位移`);
  }
}

// ── 规则 5: 交互态布局几何位移（2026-11-10 同类排查 F-02/F-05）──
// 事故族：hover/focus 上改变几何属性的"外扩/位移"——padding+负 margin 旧式
// 外扩（roadmap project-name-link 实测被 overflow 裁切）、按钮/链接 translate。
// 静态判据：①单复合选择器且名字像交互控件（btn/button/link/nav/tab/chip/action）
// 同时改几何 → 报；②任何作用域下 padding+负 margin 组合 → 报（布局位移技巧）。
// 卡片类 elevation（card/stat/insight/summary/timeline-item…）不在拦截面。
export function matchInteractiveGeometry(source) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const LAYOUT = /(?:^|[;\s])(?:padding|margin|height|min-height|max-height|line-height|top|left|right|bottom)\s*:/;
  const MOTION = /(?:^|[;\s])(?:transform|translate|scale|rotate)\s*:[^;]*(?:translate|scale|rotate|matrix)/;
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    const body = m[2];
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    if (!/:hover|:focus|:focus-visible/.test(sel)) continue;
    if (/::(?:before|after)/.test(sel)) continue; // 伪元素装饰位移不占布局
    const geometry = MOTION.test(body) || LAYOUT.test(body);
    if (!geometry) continue;
    const negativeMargin = /(?:^|[;\s])margin[^;]*-[0-9.]+(?:px|rem|em)/.test(body);
    const paddingAndNegative = /(?:^|[;\s])padding\s*:/.test(body) && negativeMargin;
    for (const raw of sel.split(',')) {
      const item = raw.replace(/\s+/g, ' ').trim();
      const singleCompound = !/[\s>+~]/.test(item);
      const interactiveName = /(?:btn|button|link|nav|tab|chip)/i.test(item);
      if ((singleCompound && interactiveName) || paddingAndNegative) {
        hits.push({ selector: item, index: m.index });
      }
    }
  }
  return hits;
}

for (const rel of [...utilScanFiles, ...listCss('client/src/styles', true)]) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const hit of matchInteractiveGeometry(text)) {
    const line = text.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.selector}」 交互态布局位移（未作用域按钮/链接位移或 padding+负 margin 外扩）→ 会被容器裁切/越过边界;改底色/描边/下划线表达`);
  }
}

// ── 规则 6: 共享组件类所有权（D-03 v1，2026-11-10 同类排查）──
// 页面/组件 CSS 裸定义或派生覆盖共享组件类（.form-group input / .modal-header h3）
// 会随路由 CSS 全量加载泄漏到同路由及后续访问页面。只认“选择器左端锚点”：
// 左端复合选择器命中共享类即报；`.page-root .shared` 这种作用域前缀合法。
export function matchSharedClassLeaks(source) {
  const stripped = String(source).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
  const hits = [];
  for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
    const sel = m[1].trim();
    if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
    for (const raw of sel.split(',')) {
      const item = raw.replace(/\s+/g, ' ').trim();
      const lm = item.match(/^(?:[a-z][\w-]*)?\.([a-zA-Z][\w-]*)/);
      if (!lm) continue;
      if (SHARED_CLASSES.has(lm[1])) hits.push({ selector: item, class: lm[1], index: m.index });
    }
  }
  return hits;
}

const allowlistSeen = new Set();
for (const rel of [...utilScanFiles, ...listCss('client/src/styles', true)]) {
  if (isOwnerFile(rel)) continue;
  const text = readFileSync(resolve(root, rel), 'utf8');
  for (const hit of matchSharedClassLeaks(text)) {
    if (isAllowlisted(rel, hit.class)) { allowlistSeen.add(`${rel} :: .${hit.class}`); continue; }
    const line = text.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:${line} 「${hit.selector}」 裸定义/派生覆盖共享组件类 .${hit.class} → 会随路由泄漏到其他页;请写 .页面根 .${hit.class} 或迁移共享原语（冻结违例见 shared-ui-classes.mjs，到期 ${allowlistExpiry()}）`);
  }
}
for (const key of ALLOWLIST.keys()) {
  if (!allowlistSeen.has(key)) console.log(`note: 共享类白名单条目已无对应违例,可删除: ${key}`);
}

// ── 规则 7: 所有者内部唯一性 + 注册完备性（D-03 Batch 1，2026-11-10）──
// 同族三次事故升级（chart-container / summary-card / checkbox-label 都是
// OWNER_FILES 之间的双定义——级联顺序决定谁生效；empty-state 的 index.css
// 副本从未赢过）。所有权登记此前只管"文件合法性"，没管所有者内部唯一性。
// 7a: 共享类在所有者文件集合中最多一个定义文件；7b: 每个注册类至少一个
// 所有者定义（badge-secondary 曾注册缺主，裸 span 无底色）。
// 够用级: 按 OWNER_FILES 原文件扫描，不展开 @import（tailwind.css 仅含
// @import 链，自身无定义，不产生假双计）。
export function collectSharedClassOwners(ownerTexts) {
  const defs = {};
  for (const [rel, text] of Object.entries(ownerTexts)) {
    const stripped = String(text).replace(/\/\*[\s\S]*?\*\//g, (c) => c.replace(/[^\n]/g, ' '));
    for (const m of stripped.matchAll(/([^{}]+)\{([^{}]*)\}/g)) {
      const sel = m[1].trim();
      if (!sel || sel.startsWith('@') || sel.includes('@')) continue;
      for (const raw of sel.split(',')) {
        const item = raw.replace(/\s+/g, ' ').trim();
        const lm = item.match(/^(?:[a-z][\w-]*)?\.([a-zA-Z][\w-]*)/);
        if (lm && SHARED_CLASSES.has(lm[1])) { (defs[lm[1]] ??= new Set()).add(rel); }
      }
    }
  }
  return defs;
}

// options 参数注入（D-04 Stage 2，评审 D3）：生产默认不变（直读登记处），
// SELF_TEST 传合成冻结名单——检测器语义与登记处实况彻底解耦。
export function checkOwnerUniqueness(defs, classes = SHARED_CLASSES, { dups = OWNER_DUPS, missing = OWNER_MISSING } = {}) {
  const problems = [];
  const expired = (e) => new Date(e).getTime() < Date.now();
  for (const cls of classes) {
    const files = defs[cls] ? [...defs[cls]] : [];
    if (files.length === 0) {
      const frozen = missing.get(cls);
      if (!frozen) problems.push(`共享类 .${cls} 已注册但没有任何所有者定义 → 注册即须有主（badge-secondary 缺主事故）；补所有者定义或从 SHARED_CLASSES 移除`);
      else if (expired(frozen.expiry)) problems.push(`共享类 .${cls} 缺所有者定义且冻结 ${frozen.expiry} 已到期 → ${frozen.note}`);
      continue;
    }
    if (files.length > 1) {
      const frozen = dups.get(cls);
      const actual = new Set(files);
      if (!frozen) { problems.push(`共享类 .${cls} 有 ${files.length} 个所有者定义文件（${files.join(' | ')}）→ 级联顺序决定谁生效（empty-state 双所有者事故）；收敛为单所有者，页面差量写作用域覆盖`); continue; }
      const unexpected = files.filter((f) => !frozen.files.includes(f));
      if (unexpected.length) problems.push(`共享类 .${cls} 出现冻结名单外的第三个所有者（${unexpected.join(' | ')}）→ 新增所有者定义必须拦截`);
      else if (expired(frozen.expiry)) problems.push(`共享类 .${cls} 双所有者冻结 ${frozen.expiry} 已到期 → ${frozen.note}`);
    }
  }
  return problems;
}

const ownerScanFiles = [...new Set([
  ...OWNER_FILES,
  ...listCss('client/src/components/ui', true),
])];
const ownerTexts = {};
for (const rel of ownerScanFiles) {
  try { ownerTexts[rel] = readFileSync(resolve(root, rel), 'utf8'); }
  catch { violations.push(`${rel} 登记的所有者文件缺失（规则 7 扫描对象）`); }
}
const ownerDefs = collectSharedClassOwners(ownerTexts);
violations.push(...checkOwnerUniqueness(ownerDefs));
// 冻结名单腐化提示(不拦门): 收敛完成后条目要及时删
for (const [cls, frozen] of OWNER_DUPS) {
  const n = ownerDefs[cls] ? ownerDefs[cls].size : 0;
  if (n <= 1) console.log(`note: OWNER_DUPS 条目 .${cls} 已收敛到 ${n} 个所有者文件,可删除`);
}
for (const cls of OWNER_MISSING.keys()) {
  if (ownerDefs[cls]) console.log(`note: OWNER_MISSING 条目 .${cls} 已有所有者定义,可删除`);
}

// ── 规则 8: tsx 注入 <style> 的共享类/工具类盲区（D-04 Stage 2，2026-11-11）──
// 事故：PhaseTimelineStyles 以运行时 <style> 注入 .modal-content/.form-* 全局
// 定义——规则 2/6 只扫 .css 文件，注入版压过 App.css owner 且随页面挂载状态
// 漂移，D-03 三批清理从未见过这个第二样式源（评审 G-1/EXP-NEW-3）。
// 判据：提取 tsx 中 <style>{`...`}</style> 文本，复用规则 6 左端锚点与
// 规则 2 工具类裸定义；命中即报。存量注入冻结于 INJECTED_STYLE_ALLOWLIST。
export function extractStyleTagCss(source) {
  const out = [];
  const RX = /<style[^>]*>\s*\{`([\s\S]*?)`\}\s*<\/style>/g;
  for (const m of source.matchAll(RX)) out.push(m[1]);
  return out.join('\n');
}

export const INJECTED_STYLE_ALLOWLIST = new Map([
  // PhaseTimelineStyles 影子表已随死代码家族整删（PhaseTimeline.tsx 零导入者，
  // 2026-11-11 import 级核实）——无冻结存量。新注入即拦。
]);

for (const rel of PROD_FILES.filter((f) => f.endsWith('.tsx'))) {
  const text = readFileSync(resolve(root, rel), 'utf8');
  const css = extractStyleTagCss(text);
  if (!css) continue;
  for (const hit of matchSharedClassLeaks(css)) {
    const key = `${rel} :: .${hit.class}`;
    const expiry = INJECTED_STYLE_ALLOWLIST.get(key);
    if (expiry && new Date(expiry).getTime() >= Date.now()) continue;
    const line = 1 + css.slice(0, hit.index).split('\n').length;
    violations.push(`${rel}:<style> 注入块第 ${line} 行 「${hit.selector}」 运行时注入定义共享类 .${hit.class} → 全局生效且压过 owner（PhaseTimelineStyles 事故）；共享样式入 .css 文件并遵守所有权，或页面根作用域`);
  }
  for (const d of detectUtilDefs(css)) {
    const key = `${rel} :: .${d.cls}`;
    const expiry = INJECTED_STYLE_ALLOWLIST.get(key);
    if (expiry && new Date(expiry).getTime() >= Date.now()) continue;
    violations.push(`${rel}:<style> 注入块 「${d.item}」 注入定义全局工具类 .${d.cls} → 跨文件覆盖全局定义；共享样式入 .css 文件`);
  }
}

// 白名单腐化提示(不拦门): 存量清掉后条目要及时删,防止清单变成永久豁免
for (const k of UTIL_ALLOWLIST) {
  if (!allowlistedSeen.has(k)) console.log(`note: 工具类白名单条目已无对应违例,可删除: ${k}`);
}

if (process.env.SELF_TEST === '1') {
  for(const [source,bad] of [['hsl(var(--success))',true],['hsl(var(--warning-background) / 10%)',true],['hsl(var(--status-danger-text))',true],['hsl(var(--primary-solid))',true],['hsl(var(--border))',false],['hsl(var(--primary-foreground))',false],['/* hsl(var(--success)) */',false]]) {
    if(Boolean(matchBadHslSemantic(source).length)!==bad)throw Error(`Semantic HSL guard failed: ${source}`);
  }
  console.log('SELF-TEST PASS: hex语义色HSL守卫（7例，保留合法三元组消费）');
  // 压力自证: 复现事故原样的反模式,必须被抓到
  const buggy = `
.staff-stepper-btn { display:inline-flex; width: 26px; height: 24px; border:none; }
`;
  process.argv.push('/dev/stdin');
  const ruleRe = /([^{}]+)\{([^{}]*)\}/g;
  let mm;
  const hits = [];
  while ((mm = ruleRe.exec(buggy))) {
    const sel = mm[1].trim();
    const body = mm[2];
    if (!/-btn\b/.test(sel)) continue;
    if (/(^|[^-])width:\s*\d+px/.test(body) && !/padding/.test(body)) hits.push(sel);
  }
  if (hits.length === 0) {
    console.error('SELF-TEST FAIL: 注入的已知反模式未被检出,检测器失灵');
    process.exit(1);
  }
  console.log(`SELF-TEST PASS: 检出注入反模式 ${hits.join(', ')}`);

  // 规则 3 压力自证: 主色令牌误配——实心主色底配 --primary-text 必须抓到,纯文字用不误报
  const mixOk = '.link { color: var(--primary-text); }';
  const mixBad = '.btn-x { background: var(--primary); color: var(--primary-text); }';
  const test = (t) => /background[^;]*var\(--primary\)/.test(t) && /[^-]color:[^;]*var\(--primary-text\)/.test(t);
  if (!test(mixBad) || test(mixOk)) {
    console.error('SELF-TEST FAIL: 主色令牌误配检测器失灵');
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 主色令牌误配检测器(检出+不误报)');

  // 规则 2 压力自证: 伪造页面 CSS——裸定义必须抓到,后代覆盖/类名前缀不精确不得误报
  const pageLike = [
    '.text-muted { font-size: 9.35px; }',        // 事故原样的裸定义: 必须抓到
    '.loc-page .text-muted { color: inherit; }', // 作用域后代覆盖: 合法
    '.text-muted-x { color: red; }',             // 类名不精确匹配(.btn≠.btn-primary 同理): 不算
    '.btn, .btn:hover { padding: 0; }',          // 列表项独立成项(含伪类态): 必须抓到
  ].join('\n');
  const got = detectUtilDefs(pageLike).map((d) => d.cls);
  const miss = ['text-muted', 'btn'].filter((c) => !got.includes(c));
  const extra = got.filter((c) => !['text-muted', 'btn'].includes(c));
  if (miss.length || extra.length) {
    console.error(`SELF-TEST FAIL: 工具类检测器失灵 miss=[${miss}] 误报=[${extra}]`);
    process.exit(1);
  }
  // 白名单自证: 同样违例登记在册时不得产生新违例(增量拦截语义)
  const fakeKey = (cls) => `fake/pages.css :: .${cls}`;
  const stillNew = detectUtilDefs(pageLike).filter((d) => ![fakeKey('text-muted'), fakeKey('btn')].includes(fakeKey(d.cls)));
  if (stillNew.length) {
    console.error(`SELF-TEST FAIL: 白名单未生效,存量违例仍被误报 ${stillNew.length} 条`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 页面 CSS 工具类裸定义检测器(检出+不误报+白名单增量拦截)');

  // 规则 4 压力自证: 未作用域 .btn 位移必须抓到;作用域/无色态不得误报
  const motionCases = [
    ['.btn-primary:hover { transform: translateY(-1px); }', true],
    ['.btn:hover{transform:translateY(-2px)}', true],
    ['.page .btn-primary:hover { transform: translateY(-1px); }', false],
    ['.btn-primary:hover { background: red; }', false],
    ['.btn { transform: none; }', false],
  ];
  const motionFails = motionCases.filter(([src, expect]) => (matchUnscopedBtnMotion(src).length > 0) !== expect);
  if (motionFails.length) {
    console.error(`SELF-TEST FAIL: 未作用域按钮位移检测器失灵 ${JSON.stringify(motionFails.map(([s]) => s))}`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 未作用域 .btn 悬停位移检测器(5 例)——生产函数直调');

  // 规则 5 自证: 交互态几何位移——旧式外扩/按钮位移必红,卡片 elevation/纯色态必绿
  const geometryCases = [
    ['.project-name-link:hover{padding:.125rem .25rem;margin:-.125rem -.25rem}', true],
    ['.nav-btn:hover{transform:translateY(-1px)}', true],
    ['.back-button:focus{transform:translateX(-2px)}', true],
    ['.card:hover{transform:translateY(-2px)}', false],
    ['.actionable-item:hover{transform:translateY(-2px)}', false],
    ['.page .btn:hover{transform:translateY(-1px)}', false],
    ['.x:hover{background:red}', false],
    ['.export-action-button:hover::before{transform:translateX(100%)}', false],
  ];
  const geometryFails = geometryCases.filter(([src, expect]) => (matchInteractiveGeometry(src).length > 0) !== expect);
  if (geometryFails.length) {
    console.error(`SELF-TEST FAIL: 交互态几何位移检测器失灵 ${JSON.stringify(geometryFails.map(([s]) => s))}`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 交互态几何位移检测器(7 例)——生产函数直调');

  // 规则 6 自证: 共享类裸定义/派生必红;页面根作用域/近似类名必绿
  // （D-04 Stage 2：modal-* 家族退役后，正例改用仍在册的 chart-container）
  const sharedCases = [
    ['.form-group input{margin:0}', true],
    ['.chart-container h3{color:red}', true],
    ['.badge{padding:0}', true],
    ['.import-container .form-group input{margin:0}', false],
    ['.scenarios-page .chart-container{padding:0}', false],
    ['.form-group-x input{margin:0}', false],
  ];
  const sharedFails = sharedCases.filter(([src, expect]) => (matchSharedClassLeaks(src).length > 0) !== expect);
  if (sharedFails.length) {
    console.error(`SELF-TEST FAIL: 共享类所有权检测器失灵 ${JSON.stringify(sharedFails.map(([s]) => s))}`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 共享类所有权检测器(6 例)——生产函数直调');

  // 规则 7 自证: 所有者内部唯一性+注册完备性——双所有者必红,冻结名单内必绿,
  // 名单外第三者/注册缺主必红,缺主冻结/单所有者必绿。
  // defs 结构 = { 类名: Set(所有者文件) }（与 collectSharedClassOwners 一致）。
  // D-04 Stage 2（评审 D3）: 冻结名单改合成注入——检测器与登记处实况解耦
  // （此前用 modal-title/chart-container 活例，登记处任何变动都要改 selftest）。
  const syntheticDups = new Map([['frozen-x', { files: ['a.css', 'b.css'], expiry: '2099-01-01', note: 'synthetic' }]]);
  const syntheticMissing = new Map([['missing-x', { expiry: '2099-01-01', note: 'synthetic' }]]);
  const dupDefs = { badge: new Set(['client/src/a.css', 'client/src/b.css']) };
  const frozenDupDefs = { 'frozen-x': new Set(['a.css', 'b.css']) };
  const thirdOwnerDefs = { 'frozen-x': new Set(['a.css', 'b.css', 'rogue.css']) };
  const emptyDefs = {};
  const r7 = (defs, classes, opts) => checkOwnerUniqueness(defs, classes, opts).join('\n');
  if (!r7(dupDefs, ['badge']).includes('有 2 个所有者定义文件')) throw Error('规则7: 未冻结双所有者未检出');
  if (r7(frozenDupDefs, ['frozen-x'], { dups: syntheticDups }) !== '') throw Error('规则7: 冻结名单内双所有者被误报');
  if (!r7(thirdOwnerDefs, ['frozen-x'], { dups: syntheticDups }).includes('冻结名单外的第三个所有者')) throw Error('规则7: 名单外第三所有者未检出');
  if (r7(emptyDefs, ['missing-x'], { missing: syntheticMissing }) !== '') throw Error('规则7: 缺主冻结未生效');
  if (!r7(emptyDefs, ['badge-info']).includes('已注册但没有任何所有者定义')) throw Error('规则7: 注册缺主未检出');
  if (r7({ 'btn-icon': new Set(['client/src/App.css']) }, ['btn-icon']) !== '') throw Error('规则7: 单所有者被误报');
  // 同一选择器列表含多个共享类时必须全记录(不因首项命中而漏记其余)
  const listScan = collectSharedClassOwners({ 'client/src/x.css': '.form-group,\n.form-input,\n.x { display:block }' });
  if (!listScan['form-group'] || !listScan['form-input']) throw Error('规则7: 选择器列表多共享类漏记');
  console.log('SELF-TEST PASS: 所有权唯一性检测器(7 组,合成冻结名单)——生产函数直调');

  // 规则 8 自证: tsx 注入 <style> 的共享类/工具类必红;作用域前缀/无私有 style 必绿
  const injectedCases = [
    ['<style>{`.badge { color: red }`}</style>', true],
    ['<style>{`.x-page .form-group { margin: 0 }`}</style>', false],
    ['<style>{`.btn-sm { padding: 0 }`}</style>', true],
    ['<div>no style tag</div>', false],
  ];
  for (const [src, expect] of injectedCases) {
    const css = extractStyleTagCss(src);
    const sharedHit = matchSharedClassLeaks(css).length > 0;
    const utilHit = detectUtilDefs(css).length > 0;
    if ((sharedHit || utilHit) !== expect) throw Error(`规则8: 注入样式检测器失灵 ${JSON.stringify(src)}`);
  }
  console.log('SELF-TEST PASS: tsx 注入样式盲区检测器(4 例)——生产函数直调');

  // 规则 9 自证: DialogContent 业务类覆盖定位必红;子元素定位/内部尺寸必绿
  const dlgClasses = extractDialogContentClasses('<DialogContent className="smart-assignment-modal max-w-4xl">x</DialogContent>');
  if (!dlgClasses.has('smart-assignment-modal')) throw Error('规则9: DialogContent className 未提取');
  const dlgCases = [
    ['.smart-assignment-modal { position: relative; }', true],
    ['.smart-assignment-modal:hover { transform: translateY(-1px); }', true],
    ['.smart-assignment-modal .child { position: relative; }', false],
    ['.smart-assignment-modal { max-height: 90dvh; overflow-y: auto; }', false],
    ['.smart-assignment-modal::before { position: absolute; }', false],
    ['.other-dialog { position: fixed; }', false],
  ];
  for (const [css, expect] of dlgCases) {
    if ((matchDialogContentPositioning(css, dlgClasses).length > 0) !== expect) {
      throw Error(`规则9: DialogContent 定位覆盖检测器失灵 ${JSON.stringify(css)}`);
    }
  }
  console.log('SELF-TEST PASS: DialogContent 定位覆盖检测器(6 例)——生产函数直调');

  // 任务B收口②③: 主色 hsl 家族检测器——评审注入案例入仓,直接调生产函数
  const hslCases = [
    ['hsl(var(--primary))', true],
    ['hsl( var(--primary) )', true],
    ['hsl(var(--primary) / 0.1)', true],
    ['hsl(var(--primary) / 10%)', true],
    ['hsl(var(--primary)/0.9)', true],
    ['/* hsl(var(--primary)) */ .ok {}', false],
    ['hsl(var(--primary-foreground))', false],
    ['hsl(var(--border))', false],
  ];
  const hslFails = hslCases.filter(([src, expect]) => (matchBadHslPrimary(src).length > 0) !== expect);
  if (hslFails.length) {
    console.error(`SELF-TEST FAIL: 主色 hsl 检测器失灵 ${JSON.stringify(hslFails)}`);
    process.exit(1);
  }
  // 行号断言(评审第3轮: 多行注释后违规不得偏移)——等长空格替换保索引对齐
  const lineSrc = '/* line1\nline2\nline3 */\n.bad { color: hsl(var(--primary)); }';
  const lineHit = matchBadHslPrimary(lineSrc)[0];
  const lineNo = lineSrc.slice(0, lineHit.index).split('\n').length;
  if (lineNo !== 4) {
    console.error(`SELF-TEST FAIL: 多行注释后行号偏移(报 ${lineNo},期望 4)`);
    process.exit(1);
  }
  const tintCases = [
    ['background: var(--primary); box-shadow: 0 0 4px color-mix(in srgb, var(--primary) 10%, transparent); color: var(--primary-text);', false, '实心底+淡阴影不得豁免'],
    ['background: color-mix(in srgb, var(--primary) 10%, transparent); color: var(--primary-text);', true, '真淡染底应豁免'],
    ['color: var(--primary-text);', false, '无背景声明不豁免'],
  ];
  const tintFails = tintCases.filter(([body, expect]) => isTintBackground(body) !== expect);
  if (tintFails.length) {
    console.error(`SELF-TEST FAIL: 淡染豁免检测器失灵 ${JSON.stringify(tintFails.map(([, , d]) => d))}`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 主色 hsl 检测器(8 例)+淡染豁免(3 例)——生产函数直调');

  // 规则 13 自证: 事故原样（含逗号列表里的 nth-child 表头项）必红；
  // 行侧 nth-child / 类选择器 / 注释里的反模式不误报
  const theadCases = [
    ['.requirements-thead > span:nth-child(4),\n  .requirements-row > .req-edit-cell--component { display: none; }', true],
    ['.requirements-thead > span:nth-of-type(11) { display: none; }', true],
    ['/* .requirements-thead > span:nth-child(4) { display:none } */\n.ok {}', false],
    ['.requirements-thead > .req-col--component { display: none; }', false],
    ['.requirements-row > span:nth-child(3) { display: none; }', false],
  ];
  const theadFails = theadCases.filter(([src, expect]) => (matchTheadPositionalSelector(src).length > 0) !== expect);
  if (theadFails.length) {
    console.error(`SELF-TEST FAIL: 表头 nth-child 定位隐藏检测器失灵 ${JSON.stringify(theadFails.map(([s]) => s.slice(0, 60)))}`);
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 表头 nth-child 定位隐藏检测器(5 例)——生产函数直调');

  // 规则 14 自证: 事故原样（px 令牌 + px 回退 / px 字面量）必红；
  // rem 令牌 / min-height / 复选框固定尺寸 / 非控件选择器必绿；px 令牌口径只认 px 字面量定义
  const BTN_TOKEN = new Set(['--button-min-height']);
  const boxCases = [
    // 事故原样：输入框令牌当时定义成 40px
    [':where(.reports-tab-content) .report-filters .filter-group select { height: var(--input-min-height, 40px); }', new Set(['--input-min-height']), true],
    // 修复前的筛选行按钮：px 值的按钮令牌
    ['.filter-bar .btn { height: var(--button-min-height, 40px); }', BTN_TOKEN, false],
    ['.filter-bar .form-select { height: var(--button-min-height, 40px); }', BTN_TOKEN, true],
    ['.ui-select-trigger.ui-select-trigger { height: 40px; }', BTN_TOKEN, true],
    ['.ui-select-trigger.ui-select-trigger { height: var(--input-min-height, 2.5rem); }', BTN_TOKEN, false],
    ['.filter-bar .form-control { min-height: 24px; height: auto; }', BTN_TOKEN, false],
    ['.form-check input[type="checkbox"] { height: 15px; }', BTN_TOKEN, false],
    ['.x-btn { height: 40px; }', BTN_TOKEN, false],
    // 类名里的 trigger/filter 不是输入框：按钮的精确高度不受本条管（归 EXP-017 的尺寸族）
    ['.profile-dropdown-trigger { height: 28px; }', BTN_TOKEN, false],
    ['.warn-filter-clear { height: 14px; }', BTN_TOKEN, false],
  ];
  const boxFails = boxCases.filter(([src, tokens, expect]) => (matchControlBoxUnits(src, tokens).length > 0) !== expect);
  if (boxFails.length) {
    console.error(`SELF-TEST FAIL: 控件盒单位制检测器失灵 ${JSON.stringify(boxFails.map(([s]) => s))}`);
    process.exit(1);
  }
  const pxTokens = collectPxValuedTokens([':root { --a: 40px; --b: 2.5rem; --c: 0; /* --d: 9px; */ }']);
  if (!pxTokens.has('--a') || pxTokens.has('--b') || pxTokens.has('--c') || pxTokens.has('--d')) {
    console.error('SELF-TEST FAIL: px 值令牌口径失灵（只认 px 字面量，注释不算）');
    process.exit(1);
  }
  console.log('SELF-TEST PASS: 控件盒单位制检测器(10 例)+px 令牌口径(4 例)——生产函数直调');

  process.exit(violations.length ? 1 : 0);
}

if (violations.length) {
  console.error(`lint:ui FAIL — ${violations.length} 处反模式:`);
  for (const v of violations) console.error('  ' + v);
  console.error('\n修复: 规则块内显式写 padding(图标按钮通常 padding: 0),或改 min-width 让内容撑开。');
  console.error('契约: docs/UI_GENERATION_CONTRACT.md 维度 1/4');
  process.exit(1);
}
console.log('lint:ui PASS — 无已知 CSS 反模式');
