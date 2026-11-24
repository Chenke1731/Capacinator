/**
 * 共享按钮 / 下拉触发钮的显式重置契约（2026-11-23，I24 第三批）。
 *
 * 现象：index.css 的 button{} / button:hover{} 与 design-system.css 的 button{min-height} 是
 * 未分层的元素规则，天然压过 utilities 层。ui/button.tsx 与 ui/select.tsx 类名里管外观的
 * 工具类（bg-blue-600 / text-white / border-2 / border-input / px-3 …）自迁入起一条都没生效——
 * 对话框里"取消"与"创建项目"的 computed 完全相同，下拉触发钮渲染成灰底无边框的按钮。
 *
 * 契约（UI 生成契约的"自定义控件先查全局元素规则并显式重置"）：全局元素规则拥有的属性，
 * 共享原语必须在同组件的未分层样式里显式重置。这里钉三件事，会红的原因各不相同：
 *  1) 元素规则 button{} 的属性集合 ⊆ 原语基础规则重置的属性集合——有人给 button{} 加新属性
 *     而原语没跟上即红；
 *  2) 每个 variant 都有 .ui-btn.ui-btn--x 规则，且写了底色、文字色与描边色；
 *  3) 组件确实把类名挂上去了、样式确实被引入、且样式未分层、不用 !important——
 *     "样式写了但没挂上 / 被包进 @layer 又输给元素规则"是同一类缺陷。
 *
 * 守卫限度：守不住"取值好不好看"（人眼与 verify-states）。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const root = process.cwd();
const read = (rel: string) => readFileSync(join(root, rel), 'utf8');
const indexCss = read('client/src/index.css');
const buttonTsx = read('client/src/components/ui/button.tsx');
const buttonCss = read('client/src/components/ui/button.css');
const selectTsx = read('client/src/components/ui/select.tsx');
const selectCss = read('client/src/components/ui/select.css');

/** 把简写展开成长属性，便于比较"元素规则拥有的属性是否都被重置"。 */
function expand(props: Set<string>): Set<string> {
  const out = new Set<string>();
  for (const p of props) {
    if (p === 'border') ['border-width', 'border-style', 'border-color'].forEach((x) => out.add(x));
    else if (p === 'background') ['background-color', 'background-image'].forEach((x) => out.add(x));
    else if (p === 'font') ['font-size', 'font-weight', 'font-family', 'line-height'].forEach((x) => out.add(x));
    else if (p === 'padding') ['padding-top', 'padding-right', 'padding-bottom', 'padding-left'].forEach((x) => out.add(x));
    else out.add(p);
  }
  return out;
}

/** 去注释后，取"选择器列表里含该选择器"的第一条规则的属性名（已展开为长属性）；找不到返回空集。 */
function ruleLonghands(css: string, selector: string): Set<string> {
  const text = css.replace(/\/\*[\s\S]*?\*\//g, '');
  for (const m of text.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
    const selectors = m[1].trim().replace(/\s+/g, ' ').split(',').map((s) => s.trim());
    if (!selectors.includes(selector)) continue;
    const props = new Set<string>();
    for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*[^;]+;/g)) props.add(d[1]);
    return expand(props);
  }
  return new Set();
}

/** 元素规则里"原语可以沿用全局默认"的属性；其余必须由原语自己重置。 */
const OPT_OUT = new Set(['cursor', 'transition', 'position', 'min-width', 'min-height', 'box-shadow', 'line-height']);

function missingResets(primitiveSelector: string, primitiveCss: string): string[] {
  const owned = ruleLonghands(indexCss, 'button');
  const reset = ruleLonghands(primitiveCss, primitiveSelector);
  return [...owned].filter((prop) => !OPT_OUT.has(prop) && !reset.has(prop));
}

describe('shared button / select trigger explicitly reset the global button rule', () => {
  test('index.css still owns a plain `button` element rule (the thing being reset)', () => {
    const owned = ruleLonghands(indexCss, 'button');
    for (const p of ['border-radius', 'padding-top', 'font-size', 'font-weight', 'color', 'background-color', 'border-color']) {
      if (!owned.has(p)) throw new Error(`index.css button{} no longer sets ${p} — update this contract's expectation`);
    }
  });

  test('.ui-btn resets every property the element rule owns', () => {
    const missing = missingResets('.ui-btn.ui-btn', buttonCss);
    if (missing.length) throw new Error(`button{} owns ${missing.join(', ')} but .ui-btn.ui-btn does not reset ${missing.join(', ')}`);
  });

  test('.ui-select-trigger resets every property the element rule owns', () => {
    const missing = missingResets('.ui-select-trigger.ui-select-trigger', selectCss);
    if (missing.length) throw new Error(`button{} owns ${missing.join(', ')} but .ui-select-trigger does not reset ${missing.join(', ')}`);
    expect(ruleLonghands(selectCss, '.ui-select-trigger.ui-select-trigger').has('height')).toBe(true);
  });

  test('every Button variant is defined in unlayered CSS with background, text and border colours', () => {
    if (/@layer\b/.test(buttonCss)) throw new Error('button.css must stay unlayered: a layered rule loses to the unlayered element rules');
    if (/!important/.test(buttonCss.replace(/\/\*[\s\S]*?\*\//g, ''))) throw new Error('button.css must not need !important (selector specificity (0,2,0) already beats button:hover)');
    for (const v of ['default', 'destructive', 'outline', 'secondary', 'ghost', 'link']) {
      const props = ruleLonghands(buttonCss, `.ui-btn.ui-btn--${v}`);
      const problems = ['background-color', 'color', 'border-color'].filter((p) => !props.has(p));
      if (problems.length) throw new Error(`.ui-btn.ui-btn--${v} is missing ${problems.join(', ')}`);
      if (!buttonTsx.includes(`ui-btn--${v}`)) throw new Error(`button.tsx never applies the class ui-btn--${v}`);
    }
  });

  test('the primitives actually carry their classes and import their stylesheet', () => {
    const stripComments = (s: string) => s.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '');
    const tsx = stripComments(buttonTsx);
    expect(tsx).toMatch(/import\s+["']\.\/button\.css["']/);
    expect(tsx).toMatch(/["'`]ui-btn\s/);
    // 颜色只留在 button.css 一处：类名里不再写调色板色（注释里的历史说明不算）
    if (/["'`][^"'`\n]*\b(bg|text|border)-(blue|red|slate)-\d{2,3}/.test(tsx)) throw new Error('button.tsx still names palette colours in its class strings; colours belong to button.css');
    expect(selectTsx).toMatch(/import\s+["']\.\/select\.css["']/);
    expect(selectTsx).toMatch(/["'`]ui-select-trigger\s/);
    if (/@layer\b/.test(selectCss)) throw new Error('select.css must stay unlayered');
  });
});

/**
 * 弹窗高度契约（2026-11-24，台账 I33）。
 *
 * 现象：「新增需求」弹窗内容超过视口时整个弹窗一起滚动，底部「取消 / 创建」要下滚
 * 150–170px 才看得到（浏览器字号 20px 的使用者与 1366×768 标准字号下都如此）。
 *
 * 契约：共享原语 DialogContent / DialogFooter 承担三件事——弹窗不高于视口、底部操作区
 * 贴底、贴底的底色跟随弹窗背景。这里钉住写法本身，因为三种"看起来等价"的写法实测都有问题
 * （每条会红的原因见各断言）。几何结果（按钮在不在可视区、滚到末尾跳不跳）由
 * scripts/check-dialog-footers.mjs 在真实浏览器里量。
 */
describe('dialog height contract: the footer stays reachable (I33)', () => {
  const dialogCss = read('client/src/components/ui/dialog.css');
  const dialogTsx = read('client/src/components/ui/dialog.tsx');
  const stripped = dialogCss.replace(/\/\*[\s\S]*?\*\//g, '');

  /** 第一个 @layer base 块内的文本（括号配平）。 */
  function layerBaseText(css: string): string {
    const start = css.indexOf('@layer base');
    if (start < 0) throw new Error('dialog.css has no @layer base block');
    const open = css.indexOf('{', start);
    let depth = 1;
    for (let i = open + 1; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') { depth--; if (depth === 0) return css.slice(open + 1, i); }
    }
    throw new Error('unbalanced @layer base block in dialog.css');
  }

  /** 第一条"选择器列表含该选择器"的规则：属性 → 原始值。 */
  function declarations(css: string, selector: string): Record<string, string> {
    for (const m of css.matchAll(/([^{}]*)\{([^{}]*)\}/g)) {
      const selectors = m[1].trim().replace(/\s+/g, ' ').split(',').map((s) => s.trim());
      if (!selectors.includes(selector)) continue;
      const out: Record<string, string> = {};
      for (const d of m[2].matchAll(/([a-z-]+)\s*:\s*([^;]+);/g)) out[d[1]] = d[2].trim();
      return out;
    }
    return {};
  }

  const unlayered = stripped.replace(/@layer base\s*\{[\s\S]*?\n\}/, '');

  test('DialogContent and DialogFooter carry the contract classes', () => {
    expect(dialogTsx).toMatch(/["'`]dialog-content\s/);
    expect(dialogTsx).toMatch(/["'`]dialog-footer\s/);
  });

  test('the dialog never grows past the viewport and scrolls instead (base layer, so max-h-[..] still wins)', () => {
    const content = declarations(layerBaseText(stripped), '.dialog-content');
    if (!/max-height:\s*calc\(100dvh - /.test(dialogCss)) throw new Error('.dialog-content must cap its height at the viewport (100dvh - margin)');
    if (content['overflow-y'] !== 'auto') throw new Error('.dialog-content must scroll (overflow-y: auto) — without it a tall dialog overflows the viewport and its footer is unreachable');
  });

  test('the footer is sticky at bottom: 0 — any other offset lifts buttons in dialogs that do not scroll', () => {
    const footer = declarations(layerBaseText(stripped), '.dialog-footer');
    if (footer.position !== 'sticky') throw new Error('.dialog-footer must be position: sticky');
    if (footer.bottom !== '0') throw new Error(`.dialog-footer must use bottom: 0 (got "${footer.bottom}") — a positive offset raises the footer by the same distance in every dialog that does not scroll`);
    for (const prop of ['margin-top', 'margin-bottom', 'padding-top', 'padding-bottom']) {
      if (prop in footer) throw new Error(`.dialog-footer must not set ${prop}: it overrides each dialog's own spacing utilities and moves buttons in dialogs that do not scroll`);
    }
  });

  test('the footer is opaque and follows the dialog background', () => {
    const footer = declarations(layerBaseText(stripped), '.dialog-footer');
    if (!/var\(--dialog-bg/.test(footer['background-color'] ?? '')) throw new Error('.dialog-footer background must come from --dialog-bg: a hard-coded colour shows through dialogs that pass their own backgroundColor');
    expect(dialogTsx).toMatch(/'--dialog-bg':\s*backgroundColor\s*\?\?\s*'hsl\(var\(--background\)\)'/);
    expect(dialogTsx).toMatch(/backgroundColor:\s*'var\(--dialog-bg\)'/);
  });

  test('the band above the stuck footer is painted outside the footer box (no layout effect)', () => {
    const start = stripped.indexOf('@container scroll-state(scrollable: bottom)');
    if (start < 0) throw new Error('dialog.css lost the @container scroll-state(scrollable: bottom) block');
    const open = stripped.indexOf('{', start);
    let depth = 1;
    let end = -1;
    for (let i = open + 1; i < stripped.length; i++) {
      if (stripped[i] === '{') depth++;
      else if (stripped[i] === '}') { depth--; if (depth === 0) { end = i; break; } }
    }
    if (end < 0) throw new Error('unbalanced @container block in dialog.css');
    const band = declarations(stripped.slice(open + 1, end), '.dialog-footer::before');
    if (band.position !== 'absolute' || band.bottom !== '100%') throw new Error('.dialog-footer::before must be an absolutely positioned band above the footer');
    // 色带只能在"还能往下滚"时画：无条件画会压住不滚动的弹窗里紧挨操作区的内容
    const outside = stripped.slice(0, start) + stripped.slice(end + 1);
    if (Object.keys(declarations(outside, '.dialog-footer::before')).length) throw new Error('.dialog-footer::before must only exist inside the scroll-state container query — an unconditional band covers content above the footer in dialogs that do not scroll');
    if (!/\.dialog-content\s*\{[^}]*container-type:\s*scroll-state/.test(stripped)) throw new Error('.dialog-content must declare container-type: scroll-state (the scroll-state query is evaluated against it)');
  });

  /** @container scroll-state(scrollable: bottom) 块内的文本（括号配平） */
  function containerText(css: string): string {
    const start = css.indexOf('@container scroll-state(scrollable: bottom)');
    if (start < 0) throw new Error('dialog.css has no scroll-state container block');
    const open = css.indexOf('{', start);
    let depth = 1;
    for (let i = open + 1; i < css.length; i++) {
      if (css[i] === '{') depth++;
      else if (css[i] === '}') { depth--; if (depth === 0) return css.slice(open + 1, i); }
    }
    throw new Error('unbalanced @container block in dialog.css');
  }

  test('keyboard focus is kept clear of the stuck footer: the scrollport leaves room, and the component scrolls a covered field up itself', () => {
    const content = declarations(layerBaseText(stripped), '.dialog-content');
    const room = parseFloat(String(content['scroll-padding-block-end']));
    if (!(room >= 4)) throw new Error('.dialog-content must leave room for the stuck footer (scroll-padding-block-end >= 4rem) — without it "scroll into view" ends under the buttons');
    // 浏览器在控件"已经在视口里"时不为焦点滚动（使用者条件下「新增需求」的描述框）：组件里要有兜底
    if (!/onFocus=\{\(event\) => \{\s*keepFocusAboveFooter\(event\)/.test(dialogTsx)) throw new Error('DialogContent must call keepFocusAboveFooter in its onFocus handler — a field that is inside the scrollport but under the sticky footer gets focus without the dialog scrolling');
    if (!/if \(covered > -8\) dialog\.scrollTop \+= covered \+ 8/.test(dialogTsx)) throw new Error('keepFocusAboveFooter must scroll the dialog so the focused control ends above the footer');
  });

  test('while stuck, the strip below the footer is covered and a fading band marks the content sliding under it — both only inside the scroll-state container query', () => {
    const inside = containerText(stripped);
    const cover = declarations(inside, '.dialog-footer');
    if (!/^0 2rem 0 /.test(cover['box-shadow'] ?? '')) throw new Error("the stuck footer must carry a solid shadow shifted 2rem down: it covers the dialog's own bottom padding, where scrolled content would otherwise show (a pseudo-element cannot do this job — it would count towards the scrollable area and move the footer at the end of the scroll)");
    if (/\.dialog-footer\s*\{[^}]*box-shadow/.test(stripped.replace(inside, ''))) throw new Error("the footer's cover shadow must only exist inside the scroll-state container query — a dialog that does not scroll must not carry it");
    const band = declarations(inside, '.dialog-footer::before');
    if (!/linear-gradient\(/.test(band.background ?? '')) throw new Error('the band above the stuck footer must fade from transparent to the dialog colour — it is the only sign that the dialog can still scroll down when a whole row hides under the footer');
    if (band['border-bottom'] == null) throw new Error('the band must end in a hairline so the footer has a visible top edge while stuck');
    // 带子罩在紧贴操作区的控件上半截：伪元素默认参与命中测试，不关掉就点不到（场景页的状态检查抓到过）
    if (band['pointer-events'] !== 'none') throw new Error('.dialog-footer::before must be pointer-events: none — a control half under the band could not be clicked there (states: scenarios-rich opened-4)');
  });

  test('the wrapper rule that moves trailing padding into the footer stays unlayered', () => {
    const selector = '.dialog-content > .py-4:has(> form > .dialog-footer:last-child)';
    const outside = Object.keys(declarations(unlayered, selector)).length > 0;
    if (!outside) {
      if (Object.keys(declarations(layerBaseText(stripped), selector)).length) throw new Error('the .py-4 wrapper rule must be unlayered: inside @layer base it loses to the .py-4 utility and the dialog grows by the padding');
      throw new Error(`dialog.css lost the rule for "${selector}"`);
    }
    expect(declarations(layerBaseText(stripped), '.dialog-content > .py-4 > form > .dialog-footer:last-child')['padding-bottom']).toBe('1rem');
  });
});
