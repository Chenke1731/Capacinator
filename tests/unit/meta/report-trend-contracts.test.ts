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

  // 同族第三处：同一个文件里"需求趋势"（U10 已修）、"产能趋势"（I25 已修）、"缺口趋势"（I27，待裁决）
  // 都曾按固定比例从某个快照值编出时间点。这里对整个组件做棘轮：任何 `{ period: … }` 点都不得是
  // "某个值 × 常数"；唯一允许的存量是缺口页签那两条（I27 关闭后此上限随之下调）。
  test('no report trend point is a snapshot times a constant factor (ratchet)', () => {
    const fabricated = source.split('\n').filter((line) => /^\s*\{\s*period:[^*\n]*\*\s*\d*\.\d+\s*\)/.test(line));
    const pending = fabricated.filter((line) => /\bgap:/.test(line));
    const others = fabricated.filter((line) => !/\bgap:/.test(line));
    if (others.length) {
      throw new Error(`trend points derived from a snapshot by a constant factor:\n${others.map((l) => l.trim()).join('\n')}`);
    }
    // I27：缺口趋势(预测)的 ×0.8 / ×0.5 两条——只降不升
    if (pending.length > 2) {
      throw new Error(`more fabricated gap-trend points than the I27 baseline (expected at most 2, got ${pending.length})`);
    }
  });
});
