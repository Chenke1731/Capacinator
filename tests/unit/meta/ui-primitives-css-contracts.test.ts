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
