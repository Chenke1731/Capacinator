/**
 * 迭代页左栏父行（family head）的告警条契约（2026-11-27，同一天两次用户截图）。
 *
 * ① 间距：告警父行左侧 3px 的内阴影色条压在标题第一个字上。根因不是"少 2px"，
 * 而是间距靠偶然：示意图（trial.js 的 .mk-group-row）里父行有一个 mk-grip 占位，
 * 把标题推到色条右侧；实现时去掉了 grip，却保留了 padding-left:0，间距随 grip
 * 一起消失。这里把间距钉成显式值：padding-left ≥ 内阴影宽 + 2px（0.125rem）。
 * 改回 padding: ... 0 会在这里红，不必等用户截图。
 *
 * ② 形状：同一条色条在父行的上下两端被削成斜尖，接不上子行的直条，用户问"边缘
 * 是截断吗"。内阴影画在行自己的圆角里，父行圆角 0.25rem 比条宽 0.1875rem 大，两端
 * 各有约一个圆角的高度是斜的；子行没有圆角所以是直的。示意图里就是这一对规则，
 * 实现照搬，第一版像素基线又把它录成了参照。条所在一侧的两个角必须是直角。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const css = readFileSync(join(process.cwd(), 'client/src/pages/Iterations.css'), 'utf8');

function ruleBody(selector: string): string {
  const at = css.indexOf(selector);
  if (at < 0) throw new Error(`selector not found: ${selector}`);
  const open = css.indexOf('{', at);
  const close = css.indexOf('}', open);
  return css.slice(open + 1, close);
}

function paddingLeftRem(body: string): number | null {
  const explicit = body.match(/(?:^|;)\s*padding-left\s*:\s*([\d.]+)rem/);
  if (explicit) return Number(explicit[1]);
  const shorthand = body.match(/(?:^|;)\s*padding\s*:\s*([^;]+);/);
  if (!shorthand) return null;
  const parts = shorthand[1].trim().split(/\s+/).map((v) => Number.parseFloat(v));
  if (parts.some((n) => !Number.isFinite(n))) return null;
  if (parts.length === 1) return parts[0];
  if (parts.length === 2) return parts[1];
  if (parts.length === 3) return parts[1];
  return parts[3];
}

describe('iterations pool group clearance', () => {
  const group = ruleBody('.itp-group{');
  const alert = ruleBody('.itp-group--alert{');
  const padLeft = paddingLeftRem(group);
  const inset = alert.match(/inset\s+([\d.]+)rem/);

  test('父行标题与左侧告警条之间有显式内边距（≥ 条宽 + 2px）', () => {
    expect(inset).not.toBeNull();
    expect(padLeft).not.toBeNull();
    expect(padLeft!).toBeGreaterThanOrEqual(Number(inset![1]) + 0.125);
  });

  test('告警条所在一侧的两个角是直角（内阴影随圆角变形，条的两端会被削成斜尖）', () => {
    expect(inset).not.toBeNull();
    const side = Number(inset![1]) > 0 ? 'left' : 'right';
    for (const edge of ['top', 'bottom']) {
      expect(alert).toMatch(new RegExp(`(?:^|;)\\s*border-${edge}-${side}-radius\\s*:\\s*0(?:px)?\\s*;`));
    }
  });
});
