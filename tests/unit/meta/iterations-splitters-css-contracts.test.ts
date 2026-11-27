/**
 * 迭代页分隔条的静态契约（2026-11-27，设计 docs/plans/2026-11-27-iterations-splitters-design.md）。
 *
 * 浏览器行为由 PaneSplitter/Iterations 组件测试与真实浏览器用例覆盖；这里钉住三件
 * 容易在后续改动里静默回归的结构：
 *  1. 项目列宽度只走 CSS 变量 --itl-gutter（表头/行/今天线同一来源），不再写字面量 8.5rem；
 *  2. 段摘要的容器查询挂在每行日期区 .itl-lane-body（轨道宽度），不是板子或时间表整体；
 *  3. 两条分隔条的命中区 ≥ 1.5rem（24px@16），且存储键名固定。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const css = readFileSync(join(process.cwd(), 'client/src/pages/Iterations.css'), 'utf8');
const timeline = readFileSync(join(process.cwd(), 'client/src/components/iterations/IterationTimeline.tsx'), 'utf8');
const page = readFileSync(join(process.cwd(), 'client/src/pages/Iterations.tsx'), 'utf8');

function ruleBody(selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

describe('iterations splitters static contracts', () => {
  test('项目列宽度只来自 --itl-gutter，表头与行同一变量', () => {
    for (const selector of ['.iterations-page .itl-gutter-head{', '.iterations-page .itl-lane-name{']) {
      const body = ruleBody(selector);
      expect(body).toContain('var(--itl-gutter');
      expect(body).not.toContain('width: 8.5rem');
    }
  });

  test('段摘要的容器查询以段自身宽度为容器（规划期已有的机制，别被搬走）', () => {
    // 摘要阈值（窗口词/人月/项数）按"段有多宽"隐藏，容器是 .itl-bar 自己；
    // 左栏/项目列缩放改变段的像素宽度，阈值自动跟着变。
    expect(ruleBody('.iterations-page .itl-bar{')).toContain('container-type: inline-size');
  });

  test('今天线用同一个变量，代码里不再有 GUTTER_REM 常量', () => {
    expect(timeline).toContain('var(--itl-gutter)');
    expect(timeline).not.toContain('GUTTER_REM');
  });

  test('容器宽度变化通过 ResizeObserver 重算（不靠 range 变化）', () => {
    expect(timeline).toContain('new ResizeObserver(measure)');
    expect(timeline).toContain('ro.observe(el)');
  });

  test('两条分隔条的命中区 ≥ 1.5rem（24px@16）', () => {
    expect(ruleBody('.iterations-page .it-split{')).toContain('flex: 0 0 1.5rem');
    const gutter = ruleBody('.iterations-page .it-split--gutter{');
    expect(gutter).toContain('width: 1.5rem');
    expect(gutter).toContain('height: 1.5rem');
  });

  test('存储键名固定且两处都接线', () => {
    expect(page).toContain('iterations-pool-width-v1');
    expect(timeline).toContain('iterations-gutter-width-v1');
    expect(page).toContain('it-split-pool');
    expect(timeline).toContain('it-split-gutter');
  });
});
