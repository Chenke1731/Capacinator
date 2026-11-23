/**
 * 报表"趋势不得编造"的源码契约（I25，2026-11-23）。
 *
 * 现象：容量页签的"产能趋势"在组件里拿角色日产能合计乘 1.02 / 1.05 编出两个点，
 * 后端算好的真实月度产能时间线（calculateCapacityTimeline）没用上；"峰值月份"卡片写死 N/A。
 * 需求页签的同类在 U10 已修（buildDemandTrend）。
 *
 * 这里只钉"接线"——纯函数本身的行为在 client/src/pages/__tests__/CapacityTrend.test.tsx。
 * 放 tests/unit/meta：要读源文件，client 的类型检查不含 node 类型。
 * 变异自证：还原编造的数组或写死 N/A 的卡片 → 对应断言必红。
 */
import { describe, test } from '@jest/globals';
import { readFileSync } from 'fs';
import { join } from 'path';

const source = readFileSync(join(process.cwd(), 'client/src/pages/ReportsTabContent.tsx'), 'utf8');

describe('capacity tab wiring (I25)', () => {
  test('the capacity queryFn builds the trend from the backend timeline', () => {
    if (!/buildCapacityTrend\(\s*data\.timeline/.test(source)) {
      throw new Error('capacity queryFn must build the trend from data.timeline (the real monthly capacity)');
    }
  });

  test('no fabricated capacity trend points remain in the component', () => {
    if (/capacityOverTime\s*=\s*\[/.test(source)) {
      throw new Error('capacityOverTime is a literal array again — trend points must come from data.timeline, not from the component');
    }
    if (/Math\.round\(\s*totalCapacity\s*\*\s*1\./.test(source)) {
      throw new Error('capacity trend points are derived from totalCapacity by a made-up growth factor');
    }
  });

  test('the peak-month card is not hardcoded and the total-capacity card reads the window total', () => {
    if (/reports:summary\.peakMonth'\)}\s*metric=\{\s*t\('common:na'\)\s*\}/.test(source)) {
      throw new Error('the peak-month card is hardcoded to N/A again');
    }
    if (!/metric=\{\s*capacityReport\.peakMonth\s*\|\|/.test(source)) {
      throw new Error('the peak-month card must read capacityReport.peakMonth');
    }
    if (!/metric=\{\s*capacityReport\.windowCapacity\s*\?\?/.test(source)) {
      throw new Error('the total-capacity card must read the window total (hours over the filter window), not the per-day sum');
    }
  });

  // 同族三处都已修：同一个文件里"需求趋势"（U10）、"产能趋势"（I25）、"缺口趋势"（I27）都曾按
  // 固定比例从某个快照值编出时间点。这里对整个组件做全称断言：任何 `{ period: … }` 点都不得是
  // "某个值 × 常数"——I27 关闭后不再有任何允许的存量。
  test('no report trend point is a snapshot times a constant factor', () => {
    // 不锚定行首：编造的点可能写在数组字面量里独占一行，也可能内联在 concat([...]) 之类的地方
    const fabricated = source.match(/\{\s*period:[^{}]*?\*\s*\d*\.\d+\s*\)/g) ?? [];
    if (fabricated.length) {
      throw new Error(`trend points derived from a snapshot by a constant factor:\n${fabricated.map((l) => l.trim()).join('\n')}`);
    }
  });

  test('the gap trend is built from the backend monthly timeline and is no longer labelled a projection', () => {
    if (!/buildGapTrend\(\s*data\.timeline/.test(source)) {
      throw new Error('the gaps queryFn must build the trend from data.timeline (monthly demand − capacity)');
    }
    if (/gapTrend\s*=\s*\[/.test(source)) {
      throw new Error('gapTrend is a literal array again — it must come from data.timeline');
    }
    const report = readFileSync(join(process.cwd(), 'client/src/components/reports/GapsReport.tsx'), 'utf8');
    if (!/data=\{data\.gapTrend/.test(report)) {
      throw new Error('GapsReport must render data.gapTrend');
    }
    for (const [rel, word] of [
      ['client/src/i18n/locales/en-US/reports.json', /Gap Trend \(Projected\)/],
      ['client/src/i18n/locales/zh-CN/reports.json', /缺口趋势\(预测\)/],
    ] as Array<[string, RegExp]>) {
      if (word.test(readFileSync(join(process.cwd(), rel), 'utf8'))) {
        throw new Error(`${rel} still calls the gap trend a projection`);
      }
    }
  });
});
