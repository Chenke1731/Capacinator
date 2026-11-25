import { calendarDaysBetween, workdaysBetween } from '../../../client/src/utils/workdays';

/**
 * I36（2026-11-25）：天数与工作日走同一个日历——区间含两端、只剔除周末。
 * 提示框此前用"结束日不计的日历天 × 5/7"：一天的阶段显示 0 个工作日，周一到周五显示 3 个。
 */
describe('utils/workdays（与报表同一本日历）', () => {
  test('周一到周五：5 个工作日 / 5 天（含两端）', () => {
    expect(workdaysBetween('2026-10-05', '2026-10-09')).toBe(5);
    expect(calendarDaysBetween('2026-10-05', '2026-10-09')).toBe(5);
  });

  test('同一天 = 1（旧实现给 0 个工作日）', () => {
    expect(workdaysBetween('2026-10-06', '2026-10-06')).toBe(1);
    expect(calendarDaysBetween('2026-10-06', '2026-10-06')).toBe(1);
  });

  test('只剔除周末：周六到周日 = 0 个工作日 / 2 天', () => {
    expect(workdaysBetween('2026-10-03', '2026-10-04')).toBe(0);
    expect(calendarDaysBetween('2026-10-03', '2026-10-04')).toBe(2);
  });

  test('跨周末整周：5 个工作日 / 7 天', () => {
    expect(workdaysBetween('2026-10-03', '2026-10-09')).toBe(5);
    expect(calendarDaysBetween('2026-10-03', '2026-10-09')).toBe(7);
  });

  test('无效区间与空值 = 0', () => {
    expect(workdaysBetween('2026-10-09', '2026-10-05')).toBe(0);
    expect(calendarDaysBetween('2026-10-09', '2026-10-05')).toBe(0);
    expect(workdaysBetween('', '2026-10-05')).toBe(0);
    expect(calendarDaysBetween('2026-10-05', '')).toBe(0);
  });
});
