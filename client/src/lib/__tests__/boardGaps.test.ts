import { boardGaps } from '../boardGaps';

/**
 * 需求台"这一步该有没有"的格内映射（2026-11-25 用户裁决）。
 * 规则在服务端（LifecycleService.computeWarningsForProject）；这里只回答"哪个提醒落在哪一格"。
 * 同一份 lifecycle_warnings 既数上方的任务视图，也画行内的橙色空位。
 */
describe('boardGaps (提醒码 → 哪一格画橙色空位)', () => {
  test('每种"缺"落在它该被补的那一格', () => {
    expect(boardGaps({ lifecycle_warnings: ['NO_ITERATION_NUMBER'] })).toEqual({ number: 'decompose' });
    expect(boardGaps({ lifecycle_warnings: ['NO_DEV_DEMAND'] })).toEqual({ primary: 'staffing' });
    expect(boardGaps({ lifecycle_warnings: ['NO_NAMED_DEV'] })).toEqual({ primary: 'staffing' });
    expect(boardGaps({ lifecycle_warnings: ['NO_LOC_ESTIMATE'] })).toEqual({ kloc: 'estimate' });
    // 设计估算补在 SE 格;代码量估算补在代码规模格——同为"待估算",落点不同
    expect(boardGaps({ lifecycle_warnings: ['NO_DESIGN_ESTIMATE'] })).toEqual({ se: 'estimate' });
    expect(boardGaps({ lifecycle_warnings: ['NO_ITERATION'] })).toEqual({ iter: 'iteration' });
  });

  test('回填类与问题类提醒不占格子: 它们不是"这一格空着"', () => {
    expect(boardGaps({
      lifecycle_warnings: [
        'DESIGN_NOT_BACKFILLED', 'DELIVERED_NOT_BACKFILLED', 'ITER_RHYTHM_MISMATCH', 'ITER_OVER_DEADLINE',
        'ITER_ENDED_UNDONE', 'DEV_NO_MDE', 'ASSIGN_AFTER_DELIVERY', 'SE_WONT_MAKE_IT'
      ]
    })).toEqual({});
  });

  test('一行缺几样就落几格;同一格只报一次', () => {
    // 已启动: 没编号、没实名投入、没挂迭代
    expect(boardGaps({ lifecycle_warnings: ['NO_NAMED_DEV', 'NO_ITERATION_NUMBER', 'NO_ITERATION'] })).toEqual({
      primary: 'staffing', number: 'decompose', iter: 'iteration'
    });
    // 已排序: 既没人数占位也没编号
    expect(boardGaps({ lifecycle_warnings: ['NO_DEV_DEMAND', 'NO_LOC_ESTIMATE', 'NO_ITERATION_NUMBER'] })).toEqual({
      primary: 'staffing', kloc: 'estimate', number: 'decompose'
    });
  });

  test('没有提醒、字段缺失、空行都不画空位,也不抛错', () => {
    expect(boardGaps({ lifecycle_warnings: [] })).toEqual({});
    expect(boardGaps({})).toEqual({});
    expect(boardGaps({ lifecycle_warnings: 'NO_ITERATION' })).toEqual({});
    expect(boardGaps(null)).toEqual({});
    expect(boardGaps(undefined)).toEqual({});
    // 未知提醒码(旧前端读到新服务端的码)不画,不猜落点
    expect(boardGaps({ lifecycle_warnings: ['SOMETHING_NEW'] })).toEqual({});
  });
});
