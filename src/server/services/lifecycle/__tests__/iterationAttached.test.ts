import { isIterationAttached } from '../LifecycleService.js';

/**
 * 迭代挂接判据：NO_ITERATION 告警与 GET /api/projects 的 iteration_attached
 * 共用这一处（2026-11-26，迭代页重排第一批）。真值表即契约：
 * 挂接 id / 旧文本迭代标 / 已 join 到行上的窗口，任一存在即算已挂。
 */
describe('isIterationAttached', () => {
  test('三种来源任一存在即为已挂', () => {
    expect(isIterationAttached({ iteration_id: 'it-1' })).toBe(true);
    expect(isIterationAttached({ iteration_label: '2026 RP4' })).toBe(true);
    expect(isIterationAttached({ iter_start_date: '2026-11-01', iter_end_date: '2026-11-30' })).toBe(true);
  });

  test('空白文本、只有一头窗口、空行都不算已挂', () => {
    expect(isIterationAttached({ iteration_label: '   ' })).toBe(false);
    expect(isIterationAttached({ iter_start_date: '2026-11-01' })).toBe(false);
    expect(isIterationAttached({ iter_end_date: '2026-11-30' })).toBe(false);
    expect(isIterationAttached({})).toBe(false);
    expect(isIterationAttached(null)).toBe(false);
  });
});
