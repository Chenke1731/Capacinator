/**
 * I21a 静态 CSS 契约（不开浏览器）：
 *  - F-05 列宽手柄命中区 ≥24×24（视觉线仍由 ::after 的 3px 负责）
 *  - F-09 scheduled 徽标必须绑定一个在双主题里都定义过的软底令牌
 *    （--primary-light 从未定义，computed background 是透明的）
 *
 * 浏览器侧的真实渲染/对比度由 verify-states projects 与
 * verify-req-board-alignment 的文本 Range 切片覆盖；这里只钉 CSS 源值，
 * 避免"改回 10px / 改回未定义令牌"静默回归。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const appCss = readFileSync(join(process.cwd(), 'client/src/App.css'), 'utf8');
const indexCss = readFileSync(join(process.cwd(), 'client/src/index.css'), 'utf8');

function ruleBody(css: string, selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

function px(body: string, prop: string): number | null {
  const match = body.match(new RegExp(`(?:^|;|\\n)\\s*${prop}\\s*:\\s*(-?\\d+(?:\\.\\d+)?)px`));
  return match ? Number(match[1]) : null;
}

describe('I21a static CSS contracts', () => {
  test('F-05 column grip hit area is at least 24x24', () => {
    const body = ruleBody(appCss, '.req-col-grip {');
    expect(px(body, 'width')).toBeGreaterThanOrEqual(24);
    expect(px(body, 'height')).toBeGreaterThanOrEqual(24);
  });

  test('F-09 scheduled badge binds a token defined in both themes', () => {
    const body = ruleBody(appCss, '.lifecycle-state-badge--scheduled {');
    expect(body).not.toContain('--primary-light');
    const token = body.match(/background:\s*var\((--[a-z0-9-]+)\)/i)?.[1];
    expect(token).toBeTruthy();
    const definitions = indexCss.match(new RegExp(`${token}\\s*:`, 'g')) ?? [];
    expect(definitions.length).toBeGreaterThanOrEqual(2);
  });

  test('F-07 the toolbar search is one 40px box like the filters next to it; the personal-view row keeps its 32px boxes', () => {
    const personal = ruleBody(appCss, '.personal-views .board-select,');
    expect(personal).toContain('min-height: 32px');
    // 2026-11-25: the 40px floor lives on the bordered box (.board-search). The input inside fills
    // that box and adds no padding of its own: the global input rule's 0.5rem padding grows with
    // the browser font size and made the search box taller than every other control in the row
    // (42 / 44.5 / 53px at a 16 / 20 / 24px root) - measured by scripts/check-control-box.mjs.
    const box = ruleBody(appCss, '.board-search {');
    const input = ruleBody(appCss, '.board-search-input {');
    // the floor itself, not only "equal to the filters": two nulls or two 44s must not pass
    expect(px(box, 'min-height')).toBe(40);
    expect(px(box, 'min-height')).toBe(px(ruleBody(appCss, '.board-select {'), 'min-height'));
    // only the left and right padding stays - a top and bottom one would grow with the font size
    expect(input).toMatch(/(?:^|[;\n])\s*padding\s*:\s*0\s+0\.75rem\s*;/);
    expect(input).toMatch(/(?:^|[;\n])\s*min-height\s*:\s*0\s*;/);
    expect(input).toMatch(/align-self:\s*stretch/);
  });

  test('F-08 dense person marker is a 6px dot', () => {
    const dot = ruleBody(appCss, '.req-person-dot {');
    expect(px(dot, 'width')).toBe(6);
    expect(px(dot, 'height')).toBe(6);
  });

  test('I21c numeric cells right-align with tabular numerals', () => {
    const block = appCss.match(/\/\* I21c 打磨[\s\S]*?\.projects-board \.req-pri \{[\s\S]*?\}/)?.[0] ?? '';
    expect(block).toContain('justify-content: flex-end');
    expect(block).toContain('font-variant-numeric: tabular-nums');
  });
});
