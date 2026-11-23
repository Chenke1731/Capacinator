import { buildCapacityTrend } from '../ReportsTabContent';

/**
 * I25（2026-11-23）：产能趋势不得编造。
 * 旧实现在前端拿"角色日产能合计"乘 1.02 / 1.05 编出"下月 / 三个月后"两个点，
 * 而后端早就按月算好了真实产能（calculateCapacityTimeline，小时/月）——前端没用上。
 * 这里钉纯函数：真实点原样保留、峰值取真实最大月、窗口合计 = 各月之和；无数据不补点。
 * 接线与"不再编造"的源码断言在 tests/unit/meta/report-trend-contracts.test.ts
 * （client 的类型检查不含 node 类型，读源文件的断言放那边）。同 U10（DemandTrend.test.tsx）。
 */
jest.mock('../../contexts/ScenarioContext', () => ({
  useScenario: () => ({ currentScenario: null, scenarios: [] })
}));

const fmt = (m: string) => m;

describe('buildCapacityTrend (I25)', () => {
  test('逐月真实点原样保留，峰值取产能最高的月份，窗口合计 = 各月之和', () => {
    const r = buildCapacityTrend(
      [
        { period: '2026-10', capacity: 2112 },
        { period: '2026-11', capacity: 2016 },
        { period: '2026-12', capacity: 2208 },
        { period: '2027-01', capacity: 2016 }
      ],
      fmt
    );
    expect(r.trendOverTime).toEqual([
      { period: '2026-10', capacity: 2112 },
      { period: '2026-11', capacity: 2016 },
      { period: '2026-12', capacity: 2208 },
      { period: '2027-01', capacity: 2016 }
    ]);
    expect(r.peakMonth).toBe('2026-12');
    expect(r.windowCapacity).toBe(8352);
  });

  test('月份键经格式化函数输出（跟着当前语言走）', () => {
    const r = buildCapacityTrend([{ period: '2026-12', capacity: 100 }], (m) => `<<${m}>>`);
    expect(r.trendOverTime[0].period).toBe('<<2026-12>>');
    expect(r.peakMonth).toBe('<<2026-12>>');
  });

  test('无时间数据 → 空趋势、无峰值、合计 0（不补点）', () => {
    const empty = { trendOverTime: [], peakMonth: null, windowCapacity: 0 };
    expect(buildCapacityTrend([], fmt)).toEqual(empty);
    expect(buildCapacityTrend(undefined, fmt)).toEqual(empty);
    expect(buildCapacityTrend(null, fmt)).toEqual(empty);
  });

  test('缺键或产能不是数字的点被丢掉，不让它变成 NaN 拉坏图表', () => {
    const r = buildCapacityTrend(
      [
        { period: '2026-10', capacity: 100 },
        { period: '2026-11', capacity: Number.NaN },
        { capacity: 50 },
        { period: '2026-12' }
      ],
      fmt
    );
    expect(r.trendOverTime).toEqual([{ period: '2026-10', capacity: 100 }]);
    expect(r.windowCapacity).toBe(100);
    expect(r.peakMonth).toBe('2026-10');
  });

  test('兼容 month 键（需求时间线的字段名）', () => {
    expect(buildCapacityTrend([{ month: '2026-03', capacity: 480 }], fmt).peakMonth).toBe('2026-03');
  });
});
