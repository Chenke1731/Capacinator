import React from 'react';
import { render, screen } from '@testing-library/react';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import { GapsReport } from '../../components/reports/GapsReport';
import { buildGapTrend } from '../ReportsTabContent';

/**
 * I27（2026-11-24）：缺口趋势不得编造。
 * 旧实现拿"当前总缺口"乘 0.8 / 0.5 编出"下月 / 三个月后"两个点，标题写着"(预测)"。
 * 现在用后端按月的真实时间线：需求（按当月重叠天数分摊）− 产能。
 */
jest.mock('../../contexts/ScenarioContext', () => ({
  useScenario: () => ({ currentScenario: null, scenarios: [] })
}));

const fmt = (m: string) => m;
const realTimeline = [
  { period: '2026-10', demand_hours: 1316, capacity_hours: 2112, gap_hours: -796 },
  { period: '2026-11', demand_hours: 2498, capacity_hours: 2016, gap_hours: 482 },
  { period: '2026-12', demand_hours: 1971, capacity_hours: 2208, gap_hours: -237 },
  { period: '2027-01', demand_hours: 103, capacity_hours: 2016, gap_hours: -1913 }
];

describe('buildGapTrend (I27)', () => {
  test('真实点原样保留：需求、产能、缺口三个量一个不改', () => {
    expect(buildGapTrend(realTimeline, fmt)).toEqual([
      { period: '2026-10', demand: 1316, capacity: 2112, gap: -796 },
      { period: '2026-11', demand: 2498, capacity: 2016, gap: 482 },
      { period: '2026-12', demand: 1971, capacity: 2208, gap: -237 },
      { period: '2027-01', demand: 103, capacity: 2016, gap: -1913 }
    ]);
  });

  test('缺口的正负号保留：> 0 是缺口、< 0 是富余，不取绝对值也不截到 0', () => {
    const trend = buildGapTrend(realTimeline, fmt);
    expect(trend.filter((p) => p.gap > 0).map((p) => p.period)).toEqual(['2026-11']);
    expect(trend[0].gap).toBeLessThan(0);
  });

  test('月份键经格式化函数输出（跟着当前语言走）', () => {
    expect(buildGapTrend([realTimeline[0]], (m) => `<<${m}>>`)[0].period).toBe('<<2026-10>>');
  });

  test('后端没给 gap_hours 时按 需求 − 产能 补出来', () => {
    const trend = buildGapTrend([{ period: '2026-10', demand_hours: 100, capacity_hours: 160 }], fmt);
    expect(trend).toEqual([{ period: '2026-10', demand: 100, capacity: 160, gap: -60 }]);
  });

  test('无时间数据 → 空趋势（不补点）；缺键或非数字的点被丢掉', () => {
    expect(buildGapTrend([], fmt)).toEqual([]);
    expect(buildGapTrend(undefined, fmt)).toEqual([]);
    expect(buildGapTrend(null, fmt)).toEqual([]);
    expect(buildGapTrend([{ demand_hours: 100, capacity_hours: 160 }, { period: '2026-11', demand_hours: Number.NaN, capacity_hours: 1 }], fmt)).toEqual([]);
  });
});

describe('GapsReport 月度缺口趋势 (I27)', () => {
  const base = { totalGap: 0, criticalRolesCount: 0, summary: {} };
  const CustomTooltip = () => <div />;

  test('标题不再带"预测"，并写明缺口的算法与正负含义', () => {
    render(
      <MemoryRouter>
        <GapsReport data={{ ...base, gapTrend: buildGapTrend(realTimeline, fmt) }} filters={{}} CustomTooltip={CustomTooltip} />
      </MemoryRouter>
    );
    expect(screen.getByRole('heading', { name: 'Monthly Gap Trend' })).toBeInTheDocument();
    expect(screen.queryByText(/projected/i)).not.toBeInTheDocument();
    expect(screen.getByText(/Gap = demand − capacity per month/i)).toBeInTheDocument();
    // 三条线与图例由 recharts 在有尺寸的容器里才渲染（jsdom 没有布局尺寸）——
    // "图上有三条线、点数等于时间线长度"在 tests/e2e/suites/reports/gaps-analysis-accuracy.spec.ts 里断言。
  });

  test('没有时间数据时明确写"无法生成"，不画空图', () => {
    render(
      <MemoryRouter>
        <GapsReport data={{ ...base, gapTrend: [] }} filters={{}} CustomTooltip={CustomTooltip} />
      </MemoryRouter>
    );
    expect(screen.getByText(/No timeline data/i)).toBeInTheDocument();
  });
});
