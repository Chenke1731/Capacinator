import { buildTimelineMonthCells, monthLabelFits } from '../roadmapMonthCells';

describe('roadmap month header geometry', () => {
  test('a month that starts mid-viewport uses its visible width, not a 60px minimum', () => {
    const cells = buildTimelineMonthCells(new Date(2026, 3, 17), new Date(2026, 5, 30), 1);
    expect(cells).toHaveLength(3);
    expect(cells[0].left).toBe(0);
    expect(cells[0].width).toBeCloseTo(14, 5); // Apr 17–30
    expect(cells[1].left).toBeCloseTo(cells[0].left + cells[0].width, 5);
    expect(cells[1].width).toBeCloseTo(31, 5); // May
    expect(cells[2].left).toBeCloseTo(cells[1].left + cells[1].width, 5);
  });

  test('month cells never overlap; the first partial month hides its label instead of covering the next', () => {
    const cells = buildTimelineMonthCells(new Date(2026, 3, 17), new Date(2026, 5, 30), 1);
    for (let i = 1; i < cells.length; i += 1) {
      expect(cells[i].left).toBeCloseTo(cells[i - 1].left + cells[i - 1].width, 5);
    }
    const firstLabel = cells[0].date.toLocaleDateString('zh-CN', { month: 'short' });
    expect(monthLabelFits(cells[0].width, firstLabel)).toBe(false);
    expect(monthLabelFits(cells[1].width, cells[1].date.toLocaleDateString('zh-CN', { month: 'short' }))).toBe(true);
  });

  test('a full month keeps its label', () => {
    const cells = buildTimelineMonthCells(new Date(2026, 4, 1), new Date(2026, 5, 30), 2);
    expect(cells[0].left).toBe(0);
    expect(cells[0].width).toBeCloseTo(62, 5);
    expect(monthLabelFits(cells[0].width, '5月')).toBe(true);
  });
});
