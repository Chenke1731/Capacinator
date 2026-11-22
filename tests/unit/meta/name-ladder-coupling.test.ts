/**
 * 参数耦合守卫（EXP-NEW，2026-11-15 Batch1 盲评候选 → Batch1 B1-1 回归沉淀；
 * 2026-11-22 批 2C 泛化）：名称列的 @container 挤压梯必须覆盖任何默认档
 * name 轨宽——默认态不允许出现"没有梯子在管"的保护空档。
 *
 * 背景：46933c1（预算含 gap 修正使默认 name 轨宽 186）与 9bb212d（触发线
 * 降 176）参数脱耦，+AR 分解钮在默认档被裁 0px（ff44e6c 修复）。两参数
 * 分属两个文件、无编译期关联——本守卫把耦合变成断言。
 *
 * 批 2C 泛化：name def 从 186 提到 236(内容地板)，单条深梯(≤190)不再覆盖
 * 默认档；但挤压梯是两级——≤240 浅梯管 chip/SR 注记收缩(默认 236 恒命中)，
 * ≤190 深梯管 name-text 70 底与 +AR 存活(用户收窄时接管)。不变量从
 * "单梯触发线 ≥ 轨宽"泛化为"族内最大触发线 ≥ 最大默认轨宽"；
 * 基础层 `.requirements-name-text { min-width: 70px }` 是无条件地板,
 * 一并断言(实测:默认 236/238 下 +AR 恒 24px,chip 由浅梯收 24)。
 *
 * 变异自证：删浅梯(240 档)或把触发线降到 <max(def) → 必红;
 * 摘掉 name-text 基础 min-width → 必红。
 */
import { describe, test, expect } from '@jest/globals';
import { readFileSync } from 'node:fs';
import path from 'node:path';

/* 批 2C: REQ_COLUMNS 迁至 lib/reqBoardColumns.ts(列模型唯一真相)——锚点随之 */
const columnsSrc = readFileSync(path.resolve('client/src/lib/reqBoardColumns.ts'), 'utf8');
const appCss = readFileSync(path.resolve('client/src/App.css'), 'utf8');

/** 名称格挤压族选择器:任一出现在 @container 块里,该块就是挤压梯的一级 */
const LADDER_FAMILY = [
  '.requirements-name-text',
  '.req-tags-inline',
  '.lifecycle-warn-chip',
  '.req-sr-note'
];

function parseNameDefs(): number[] {
  const m = columnsSrc.match(/key:\s*'name',\s*def:\s*\[(\d+),\s*(\d+),\s*(\d+)\]/);
  expect(m).toBeTruthy();
  return [Number(m![1]), Number(m![2]), Number(m![3])];
}

function parseLadderThresholds(): number[] {
  const thresholds: number[] = [];
  for (const block of appCss.split('@container').slice(1)) {
    if (LADDER_FAMILY.some((sel) => block.includes(sel))) {
      const wm = block.match(/\(max-width:\s*(\d+)px\)/);
      if (wm) thresholds.push(Number(wm[1]));
    }
  }
  return thresholds;
}

describe('name squeeze-ladder × default track width coupling (EXP-NEW)', () => {
  test('族内最大触发线 ≥ 任何默认档 name 轨宽（默认档不允许无梯保护空档）', () => {
    const nameDefs = parseNameDefs();
    const thresholds = parseLadderThresholds();
    expect(thresholds.length).toBeGreaterThan(0);
    const widest = Math.max(...nameDefs);
    expect(Math.max(...thresholds)).toBeGreaterThanOrEqual(widest);
  });

  test('基础层保底: name-text 无条件 min-width(梯外长名不撑爆轨道,+AR 不被裁死)', () => {
    const base = appCss.match(/\.requirements-name-text\s*\{[^}]*\}/)?.[0] ?? '';
    expect(base).toMatch(/min-width:\s*70px/);
    expect(base).toMatch(/text-overflow:\s*ellipsis/);
  });

  test('守卫锚点自检：两个源文件仍含被解析的标记（防重构后静默失效）', () => {
    expect(columnsSrc).toMatch(/key:\s*'name',\s*def:\s*\[\d+,\s*\d+,\s*\d+\]/);
    expect(appCss).toMatch(/@container[^{]*\{[\s\S]*?\.requirements-name-text/);
    expect(appCss).toMatch(/@container[^{]*\{[\s\S]*?\.lifecycle-warn-chip/);
  });
});
