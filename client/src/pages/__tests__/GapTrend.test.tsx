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

/**
 * I28（2026-11-24）：卡片、项目图 / 清单、角色清单都读后端算好的"所选日期范围内"的数，
 * 没填时间的需求必须显示出来。这里的数据照着开发库 2026-10 ~ 2027-01 的实测值写。
 */
describe('GapsReport 按日期范围统计 (I28)', () => {
  const CustomTooltip = () => <div />;
  const renderReport = (data: Record<string, unknown>) => render(
    <MemoryRouter>
      <GapsReport data={data as never} filters={{}} CustomTooltip={CustomTooltip} />
    </MemoryRouter>
  );

  test('卡片读后端汇总并取整；没填时间的开放需求有一行说明', () => {
    renderReport({
      totalGap: 1680,
      criticalRolesCount: 2,
      summary: { projectsWithGaps: 2, unutilizedHours: 4030.24, unscheduled: { projects: 2, demands: 3, fte: 1.5 } },
      gapsByRole: [],
      gapsByProject: []
    });
    // 卡片的大数字在 .metric 里（带单位的与单位同在一个元素里）
    const metricStartingWith = (value: string) => screen.getByText((_, element) =>
      element !== null && element.classList.contains('metric') && (element.textContent ?? '').trim().startsWith(value)
    );
    expect(metricStartingWith('1680')).toBeInTheDocument();
    expect(metricStartingWith('4030')).toBeInTheDocument();
    expect(screen.getAllByText(/^2$/)).toHaveLength(2);
    expect(screen.getByText(/2 project\(s\) have 3 open demand\(s\) without dates \(1\.5 FTE in total\)/)).toBeInTheDocument();
    // 说清卡片怎么读：按角色、按月分别算，不让富余抵消
    expect(screen.getByText(/Shortages are counted per role and per month/)).toBeInTheDocument();
  });

  test('没有未填时间的需求时不显示那一行', () => {
    renderReport({ totalGap: 0, criticalRolesCount: 0, summary: { projectsWithGaps: 0 }, gapsByRole: [], gapsByProject: [] });
    expect(screen.queryByText(/open demand\(s\) without dates/)).not.toBeInTheDocument();
  });

  test('项目图与项目清单来自后端的未分配需求；没有时明确写出来', () => {
    const withProjects = renderReport({
      totalGap: 1680,
      criticalRolesCount: 2,
      summary: { projectsWithGaps: 2 },
      gapsByRole: [],
      gapsByProject: [
        { project_id: 'p1', project_name: '数据平台升级', unassigned_fte: 1, unscheduled_fte: 1 },
        { project_id: 'p2', project_name: '门户登录改造', unassigned_fte: 0.5, unscheduled_fte: 0.5 }
      ]
    });
    expect(screen.getByText('数据平台升级')).toBeInTheDocument();
    expect(screen.getByText('1 FTE of unassigned demand without dates')).toBeInTheDocument();
    expect(screen.getByText('0.5 FTE of unassigned demand without dates')).toBeInTheDocument();
    expect(screen.queryByText(/No unassigned open demand/)).not.toBeInTheDocument();
    withProjects.unmount();

    renderReport({ totalGap: 0, criticalRolesCount: 0, summary: { projectsWithGaps: 0 }, gapsByRole: [], gapsByProject: [] });
    // 图里一处、清单里一处
    expect(screen.getAllByText(/No unassigned open demand in the selected date range/)).toHaveLength(2);
  });

  test('角色清单写明缺口小时与最缺月份，没填时间的需求单独标出，链接带着缺口小时', () => {
    renderReport({
      totalGap: 1680,
      criticalRolesCount: 2,
      summary: { projectsWithGaps: 0 },
      gapsByProject: [],
      gapsByRole: [
        { roleId: 'r1', roleName: 'MDE', demand: 1539, capacity: 696, gap: 1187, surplus: 344, peakMonth: 'Nov 2026', unscheduledFte: 0, isShortage: true },
        { roleId: 'r2', roleName: 'SE', demand: 1549, capacity: 1392, gap: 493, surplus: 336, peakMonth: 'Nov 2026', unscheduledFte: 0.5, isShortage: true },
        { roleId: 'r3', roleName: '开发', demand: 2914, capacity: 5568, gap: 0, surplus: 2654, peakMonth: null, unscheduledFte: 1, isShortage: false }
      ]
    });
    expect(screen.getByText(/1187 hours short \(worst in Nov 2026\)/)).toBeInTheDocument();
    expect(screen.getByText(/493 hours short \(worst in Nov 2026\)/)).toBeInTheDocument();
    expect(screen.getByText(/plus 0\.5 FTE of demand without dates/)).toBeInTheDocument();
    // 没有缺口的角色显示"各月富余之和"，并同样标出未填时间的需求
    expect(screen.getByText(/2654 hours excess capacity/)).toBeInTheDocument();
    expect(screen.getByText(/plus 1 FTE of demand without dates/)).toBeInTheDocument();
    const hireLinks = screen.getAllByRole('link', { name: /Hire More/ });
    expect(hireLinks[0].getAttribute('href')).toContain('gap=1187');
    expect(hireLinks[1].getAttribute('href')).toContain('gap=493');
  });
});
