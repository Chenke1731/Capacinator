/**
 * BoardFilterSelect 的源码契约（不开浏览器）。
 *
 * 需求页筛选栏的六个框从原生下拉换成按钮触发的菜单（2026-11-24）。实测踩到并修掉的几件事，
 * 从源码上看都只是"一行多余/多余的声明"，最容易被当成冗余删掉：
 *  1. 按钮会吃到全局 button 规则（字重 500、悬停与按下阴影、文字居中），箭头图只在 select
 *     元素规则里——不复位，六个框就和同排其余原生框不一样重、没有箭头；
 *  2. 板级规则 .projects-board button { min-height: 0; min-width: 0 } 压掉 .board-select 的
 *     两个下限——不重新声明，框只有 24.5px 高（原生框 40px）；
 *  3. 列表必须参与撑开原语的定位容器（position: relative）——沿用 .lc-popover 的固定定位时
 *     容器量出来是 0×0，原语永远认为列表放得下，贴边时不避让；
 *  4. 列表的高度上限要用"框下方的可用高度"，不是整个视口——列表在页面中部打开，条目一多
 *     （约 22 项起）按视口封顶会伸出窗口下沿；
 *  5. 原语默认居中对齐——不写 align="start"，列表会偏到框的中线附近；
 *  6. 焦点环：原语把焦点交给行、关闭时送回框上，浏览器按键盘焦点画环；环只跟键盘操作走。
 * 真实渲染下的几何与焦点由 tests/e2e/suites/tables/demand-board-filter-selects.spec.ts 量。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const css = readFileSync(join(process.cwd(), 'client/src/components/boards/BoardFilterSelect.css'), 'utf8');
const tsx = readFileSync(join(process.cwd(), 'client/src/components/boards/BoardFilterSelect.tsx'), 'utf8');
const appCss = readFileSync(join(process.cwd(), 'client/src/App.css'), 'utf8');

function ruleBody(source: string, selector: string): string {
  const at = source.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  const open = source.indexOf('{', at);
  const close = source.indexOf('}', open);
  return source.slice(open + 1, close);
}

/** 规则体里某个属性的值（去掉注释后找第一条） */
function valueOf(body: string, property: string): string | undefined {
  const declarations = body.replace(/\/\*[\s\S]*?\*\//g, '');
  return declarations.match(new RegExp(`(?:^|[;\\n])\\s*${property}\\s*:\\s*([^;]+)`))?.[1]?.trim();
}

/** 一条规则在样式表里的起始位置（同特异度的规则靠它分先后） */
const positionOf = (selector: string) => {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  return at;
};

describe('BoardFilterSelect source contracts', () => {
  test('trigger undoes the global button rules the native box never had', () => {
    const trigger = ruleBody(css, '.board-filter-trigger {');
    expect(valueOf(trigger, 'font-weight')).toBe('400');
    expect(valueOf(trigger, 'text-align')).toBe('start');
    expect(valueOf(trigger, 'background-image')).toBe('var(--select-chevron)');
    expect(valueOf(trigger, 'background-repeat')).toBe('no-repeat');
    expect(valueOf(trigger, 'overflow')).toBe('hidden');
  });

  test('box keeps the two lower bounds of .board-select that the board-level button reset zeroes', () => {
    const own = ruleBody(css, 'button.board-select.board-filter-trigger {');
    const shared = ruleBody(appCss, '.board-select {');
    // 数值必须跟着 .board-select 走：那边调了档位，这边不改就会和其余原生框不等高
    expect(valueOf(own, 'min-height')).toBe(valueOf(shared, 'min-height'));
    expect(valueOf(own, 'min-width')).toBe(valueOf(shared, 'min-width'));
    expect(valueOf(own, 'min-height')).toBe('40px');
  });

  test('the focus ring is not wiped by the hover / press reset: it is restated after it, with the value .board-select uses', () => {
    const reset = '.board-filter-trigger:hover,';
    const ring = '.board-filter-trigger:focus-visible {';
    expect(valueOf(ruleBody(css, reset), 'box-shadow')).toBe('none');
    expect(positionOf(ring)).toBeGreaterThan(positionOf(reset));
    expect(valueOf(ruleBody(css, ring), 'box-shadow')).toBe(valueOf(ruleBody(appCss, '.board-select:focus-visible,'), 'box-shadow'));
    // and the open ring comes last of the three
    expect(positionOf(".board-filter-trigger[data-state='open'] {")).toBeGreaterThan(positionOf(ring));
    expect(valueOf(ruleBody(css, ".board-filter-trigger[data-state='open'] {"), 'box-shadow')).toBe(valueOf(ruleBody(css, ring), 'box-shadow'));
  });

  test('focus that came from the pointer draws no ring, but only while the list is closed', () => {
    const pointer = ".board-filter-trigger[data-modality='pointer']:focus-visible:not([data-state='open']) {";
    expect(valueOf(ruleBody(css, pointer), 'box-shadow')).toBe('none');
    expect(tsx).toMatch(/data-modality=\{modality\}/);
  });

  test('box is as wide as its longest entry: every candidate is laid out in the same grid cell, only the current one visible', () => {
    const candidate = ruleBody(css, '.board-filter-trigger-label {');
    const current = ruleBody(css, '.board-filter-trigger-current {');
    expect(valueOf(candidate, 'visibility')).toBe('hidden');
    expect(valueOf(current, 'visibility')).toBe('visible');
    expect(valueOf(candidate, 'grid-area')).toBe(valueOf(current, 'grid-area'));
    expect(tsx).toMatch(/className="board-filter-trigger-label" aria-hidden="true">\{label\}/);
  });

  test('the name of the box carries the chosen value (the candidates in the box are hidden from the name)', () => {
    expect(tsx).toMatch(/aria-label=\{current && current\.value !== '' \? `\$\{label\}: \$\{current\.label\}` : label\}/);
  });

  test('list takes part in sizing the positioning wrapper (a fixed-positioned list measures 0x0 and the primitive never avoids the window edge)', () => {
    const pop = ruleBody(css, '.lc-popover.board-filter-pop {');
    expect(valueOf(pop, 'position')).toBe('relative');
    // .lc-popover 的固定定位是被上面这条有意覆盖的：复合选择器让这次覆盖不依赖样式表的加载顺序
    expect(valueOf(ruleBody(appCss, '.lc-popover {'), 'position')).toBe('fixed');
  });

  test('list opens under the box, flush with its left edge, 6px below it, 8px clear of the window edge, and never taller than the room below the box', () => {
    expect(tsx).toMatch(/sideOffset=\{6\}/);
    expect(tsx).toMatch(/align="start"/);
    expect(tsx).toMatch(/collisionPadding=\{8\}/);
    const pop = ruleBody(css, '.lc-popover.board-filter-pop {');
    expect(valueOf(pop, 'min-width')).toBe('var(--radix-dropdown-menu-trigger-width)');
    expect(valueOf(pop, 'max-height')).toBe('var(--radix-dropdown-menu-content-available-height)');
  });

  test('rows carry no hover shadow, and only the highlighted row is highlighted', () => {
    expect(valueOf(ruleBody(css, '.board-filter-item:hover,'), 'box-shadow')).toBe('none');
    expect(valueOf(ruleBody(css, '.board-filter-item:hover:not([data-highlighted]) {'), 'background')).toBe('none');
  });

  test('row ring is drawn only while the keyboard is driving — the primitive hands focus to rows on hover too', () => {
    expect(valueOf(ruleBody(css, '.board-filter-item:focus-visible {'), 'outline')).toBe('none');
    const ring = ruleBody(css, ".board-filter-pop[data-modality='keyboard'] .board-filter-item[data-highlighted] {");
    expect(valueOf(ring, 'outline')).toMatch(/^2px solid var\(--primary\)/);
    // pointer events anywhere in the list or on the box switch to pointer mode; keys switch back
    expect(tsx).toMatch(/onPointerDown=\{\(\) => setKeyboard\(false\)\}/);
    expect(tsx.match(/onPointerDown=\{\(\) => setKeyboard\(false\)\}/g)).toHaveLength(2);
    expect(tsx).toMatch(/onKeyDown=\{\(\) => setKeyboard\(true\)\}/);
  });

  test('Tab while the list is open closes it and moves the focus to the neighbouring control (the primitive swallows Tab)', () => {
    expect(tsx).toMatch(/if \(event\.key === 'Tab'\) \{[\s\S]*?event\.preventDefault\(\);[\s\S]*?tabbedOut\.current = \{ backwards: event\.shiftKey \};[\s\S]*?setOpen\(false\);/);
    expect(tsx).toMatch(/onCloseAutoFocus=\{\(event\) => \{[\s\S]*?focusNeighbour\(triggerRef\.current, tab\.backwards\);/);
  });

  test('the list reuses the in-cell popover classes instead of redefining that look', () => {
    expect(tsx).toMatch(/className="lc-popover board-filter-pop"/);
    expect(tsx).toMatch(/cell-pop-item board-filter-item/);
    expect(tsx).toMatch(/cell-pop-item--active/);
    expect(tsx).toMatch(/cell-pop-check/);
    // 层级 950 由 .lc-popover 给出（内容 < 批量条 900 < 侧栏 930 < 气泡 950 < 提示 980 < 弹窗 1000）
    expect(valueOf(ruleBody(appCss, '.lc-popover {'), 'z-index')).toBe('950');
  });
});
