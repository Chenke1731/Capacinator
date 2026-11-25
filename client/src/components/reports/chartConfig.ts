// Unified chart configuration for all reports
import '../chart-colors.css';

export const CHART_COLORS = {
  capacity: ['var(--series-indigo)', 'var(--series-green)', 'var(--series-amber)', 'var(--series-red)'],
  utilization: ['var(--series-indigo)', 'var(--series-green)', 'var(--series-red)', 'var(--series-purple)'],
  demand: ['var(--series-indigo)', 'var(--series-green)', 'var(--series-purple)', 'var(--series-amber)'],
  gaps: ['var(--series-red)', 'var(--series-amber)', 'var(--series-green)', 'var(--series-indigo)']
};

export const CHART_AXIS_CONFIG = {
  standard: {
    tick: { fontSize: 12 },
    style: { fill: 'var(--text-secondary)' }
  },
  angled: {
    angle: -45,
    textAnchor: 'end' as const,
    height: 120,
    interval: 'preserveStartEnd' as const,
    tick: { fontSize: 11 }
  }
};

export const getChartColor = (reportType: keyof typeof CHART_COLORS, index: number) => {
  const colors = CHART_COLORS[reportType];
  return colors[index % colors.length];
};

/** 横向条形图的高度：每行 44px，上限 480px——项目多时封顶，行高仍有约 28px，12px 字可读。
    当前数据规模 16~17 个项目；超过约 28 行时行高会降到 16px 以下，届时应改表格或卡片内滚动。 */
export const horizontalBarHeight = (rows: number): number =>
  Math.min(480, Math.max(220, rows * 44));

/** 横向条形图的分类名按可用字宽截断（CJK/全角算 1，其余算 0.55，预算 12 个字宽）；全名由提示框显示。
    按码点切片，不会把 emoji 的代理对切成半个。 */
export const truncateCategory = (value: unknown, max = 12): string => {
  const text = String(value ?? '');
  const wide = /[\u2e80-\u9fff\uf900-\ufaff\uff00-\uffef\u3000-\u303f]/;
  let used = 0;
  let kept = '';
  for (const char of text) {
    used += wide.test(char) ? 1 : 0.55;
    if (used > max) return `${kept}…`;
    kept += char;
  }
  return kept;
};
