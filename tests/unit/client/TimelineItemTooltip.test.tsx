import React from 'react';
import { render, screen } from '@testing-library/react';
import { TimelineItemTooltip } from '../../../client/src/components/interactive-timeline/TimelineItemTooltip';

/**
 * I36（2026-11-25）：提示框的天数与工作日走同一个日历——区间含两端、只剔除周末。
 * 此前是"结束日不计的日历天 × 5/7"：周一到周五显示 3 个工作日，一天的阶段显示 0 个。
 */
describe('TimelineItemTooltip（工作日口径）', () => {
  const phase = (start: string, end: string) => ({ phase_name: 'I36 阶段', start_date: start, end_date: end });

  test('周一到周五 = 5 天 / 5 个工作日（旧实现 4 天 / 3 个）', () => {
    render(<TimelineItemTooltip phase={phase('2026-10-05', '2026-10-09')} mode="roadmap" />);
    expect(screen.getByText(/5 days/)).toBeInTheDocument();
    expect(screen.getByText(/5 work days/)).toBeInTheDocument();
  });

  test('一天的阶段 = 1 天 / 1 个工作日（旧实现 0 个工作日）', () => {
    render(<TimelineItemTooltip phase={phase('2026-10-06', '2026-10-06')} mode="roadmap" />);
    expect(screen.getByText(/1 days/)).toBeInTheDocument();
    expect(screen.getByText(/1 work days/)).toBeInTheDocument();
  });
});
