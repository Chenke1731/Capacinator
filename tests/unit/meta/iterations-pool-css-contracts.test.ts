/**
 * 迭代页左栏父行（family head）的装饰条与标题间距契约（2026-11-27）。
 *
 * 用户圈出：告警父行左侧 3px 的内阴影色条压在标题第一个字上。根因不是"少 2px"，
 * 而是间距靠偶然：示意图（trial.js 的 .mk-group-row）里父行有一个 mk-grip 占位，
 * 把标题推到色条右侧；实现时去掉了 grip，却保留了 padding-left:0，间距随 grip
 * 一起消失。这里把间距钉成显式值：padding-left ≥ 内阴影宽 + 2px（0.125rem）。
 * 改回 padding: ... 0 会在这里红，不必等用户截图。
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
});
