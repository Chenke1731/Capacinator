import { taskViewPredicate, countByTaskView, TASK_VIEW_IDS } from '../taskViews';

/**
 * U15 任务视图谓词（IP-06d，2026-10-17）。
 *
 * 七视图全部锚定服务端事实（board-feed 行字段）：生命周期态/告警码/
 * 分配与估算挂载/冲突标志。本模块是 chips 计数与树过滤的单一真相——
 * 两处消费禁止各写一份谓词。
 */
const baseRow = {
  id: 'x',
  lifecycle_state: null,
  lifecycle_warnings: [] as string[],
  design_estimates: null as any,
  se_assignment: null as any,
  mde_assignment: null as any,
  primary_dev: null as any,
  has_conflict: false,
  is_overdue: false
};

describe('taskViewPredicate (U15)', () => {
  test('待裁决: pending_rat 态(域词表"待RAT"),其余态/null 不命中', () => {
    expect(taskViewPredicate('pendingDecision', { ...baseRow, lifecycle_state: 'pending_rat' })).toBe(true);
    expect(taskViewPredicate('pendingDecision', { ...baseRow, lifecycle_state: 'backlog' })).toBe(false);
    expect(taskViewPredicate('pendingDecision', baseRow)).toBe(false);
  });

  test('待估算: NO_LOC_ESTIMATE / NO_DESIGN_ESTIMATE 告警命中,其他告警不命中', () => {
    expect(taskViewPredicate('pendingEstimate', { ...baseRow, lifecycle_warnings: ['NO_LOC_ESTIMATE'] })).toBe(true);
    expect(taskViewPredicate('pendingEstimate', { ...baseRow, lifecycle_warnings: ['NO_DESIGN_ESTIMATE'] })).toBe(true);
    expect(taskViewPredicate('pendingEstimate', { ...baseRow, lifecycle_warnings: ['SE_WONT_MAKE_IT'] })).toBe(false);
  });

  test('待安排: SE/MDE 有估算无分配、已排序缺人数占位、已启动无实名投入——与服务端提醒同口径(2026-11-25)', () => {
    // SE 有估算无分配
    expect(taskViewPredicate('pendingStaffing', {
      ...baseRow, design_estimates: { se: 0.5, mde: null }
    })).toBe(true);
    // MDE 有估算无分配
    expect(taskViewPredicate('pendingStaffing', {
      ...baseRow, lifecycle_state: 'designing', design_estimates: { se: null, mde: 1 }, mde_assignment: null
    })).toBe(true);
    // 已排序: 连人数占位都没有(NO_DEV_DEMAND)
    expect(taskViewPredicate('pendingStaffing', {
      ...baseRow, lifecycle_state: 'scheduled', lifecycle_warnings: ['NO_DEV_DEMAND']
    })).toBe(true);
    // 已启动: 没有实名投入(NO_NAMED_DEV)——只有人数占位不算
    expect(taskViewPredicate('pendingStaffing', {
      ...baseRow, lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_NAMED_DEV']
    })).toBe(true);
    // 反例: 已排序、没有实名投入、但没有缺人数占位的提醒——已排序只是开发节奏已定,
    // 人可以晚一步落实(2026-11-25 用户裁决: 已排序不要求实名投入)
    expect(taskViewPredicate('pendingStaffing', { ...baseRow, lifecycle_state: 'scheduled' })).toBe(false);
    // 反例: SE 已分配、开发侧有实名投入、无相关提醒
    expect(taskViewPredicate('pendingStaffing', {
      ...baseRow, lifecycle_state: 'in_iteration',
      design_estimates: { se: 0.5, mde: 1 },
      se_assignment: { person_name: '陈' }, mde_assignment: { person_name: '李' },
      primary_dev: { person_name: '王' },
      lifecycle_warnings: ['NO_ITERATION_NUMBER', 'NO_ITERATION']
    })).toBe(false);
    // 反例: 无估算且非开发侧的空行不命中(无工作事实=无安排义务)
    expect(taskViewPredicate('pendingStaffing', baseRow)).toBe(false);
    // 反例: backlog 无主投入不命中——排队期无安排义务
    expect(taskViewPredicate('pendingStaffing', { ...baseRow, lifecycle_state: 'backlog' })).toBe(false);
  });

  test('有冲突: 只认服务端 has_conflict 标志,前端不推断', () => {
    expect(taskViewPredicate('hasConflict', { ...baseRow, has_conflict: true })).toBe(true);
    expect(taskViewPredicate('hasConflict', { ...baseRow, has_conflict: false })).toBe(false);
    expect(taskViewPredicate('hasConflict', baseRow)).toBe(false);
  });

  test('排期逾期: 只认服务端 is_overdue 标志,前端不判日期', () => {
    expect(taskViewPredicate('overdue', { ...baseRow, is_overdue: true })).toBe(true);
    expect(taskViewPredicate('overdue', { ...baseRow, is_overdue: false })).toBe(false);
    expect(taskViewPredicate('overdue', baseRow)).toBe(false);
  });

  test('待挂迭代: backlog 态(域词表"待排序";批 3H 改名避免近形混淆)', () => {
    expect(taskViewPredicate('pendingSchedule', { ...baseRow, lifecycle_state: 'backlog' })).toBe(true);
    expect(taskViewPredicate('pendingSchedule', { ...baseRow, lifecycle_state: 'scheduled' })).toBe(false);
  });

  test('待挂迭代: 已启动却没有迭代也算——格子里的橙色空位写的是同一个词(2026-11-25 用户裁决)', () => {
    const started = { ...baseRow, lifecycle_state: 'in_iteration' };
    expect(taskViewPredicate('pendingSchedule', { ...started, lifecycle_warnings: ['NO_ITERATION'] })).toBe(true);
    // 已启动且挂着迭代的不算
    expect(taskViewPredicate('pendingSchedule', { ...started, lifecycle_warnings: [] })).toBe(false);
    // 计数与格子同口径: 两条待排序 + 一条已启动没挂迭代 = 3
    const counts = countByTaskView([
      { ...baseRow, id: '1', lifecycle_state: 'backlog' },
      { ...baseRow, id: '2', lifecycle_state: 'backlog' },
      { ...baseRow, id: '3', lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_ITERATION'] },
      { ...baseRow, id: '4', lifecycle_state: 'in_iteration' }
    ]);
    expect(counts.pendingSchedule).toBe(3);
  });

  test('交付待回填: DESIGN_NOT_BACKFILLED / DELIVERED_NOT_BACKFILLED 命中', () => {
    expect(taskViewPredicate('pendingBackfill', { ...baseRow, lifecycle_warnings: ['DESIGN_NOT_BACKFILLED'] })).toBe(true);
    expect(taskViewPredicate('pendingBackfill', { ...baseRow, lifecycle_warnings: ['DELIVERED_NOT_BACKFILLED'] })).toBe(true);
    expect(taskViewPredicate('pendingBackfill', { ...baseRow, lifecycle_warnings: ['NO_ITERATION_NUMBER'] })).toBe(false);
  });
});

describe('countByTaskView (U15)', () => {
  test('七视图计数=行级独立命中数(非树口径)', () => {
    const rows = [
      { ...baseRow, id: '1', lifecycle_state: 'pending_rat' },
      { ...baseRow, id: '2', lifecycle_state: 'pending_rat' },
      { ...baseRow, id: '3', lifecycle_state: 'backlog' },
      { ...baseRow, id: '4', has_conflict: true },
      { ...baseRow, id: '5', is_overdue: true }
    ];
    const counts = countByTaskView(rows);
    expect(counts.pendingDecision).toBe(2);
    expect(counts.pendingSchedule).toBe(1);
    expect(counts.hasConflict).toBe(1);
    expect(counts.overdue).toBe(1);
    expect(counts.pendingEstimate).toBe(0);
  });

  test('字段缺失不抛错(防御: 老缓存行无 has_conflict)', () => {
    expect(() => countByTaskView([{}, undefined, null])).not.toThrow();
    expect(countByTaskView([{}]).pendingDecision).toBe(0);
  });

  test('TASK_VIEW_IDS 七项齐全且有序', () => {
    expect(TASK_VIEW_IDS).toEqual([
      'pendingDecision', 'pendingEstimate', 'pendingStaffing', 'hasConflict', 'overdue', 'pendingSchedule', 'pendingBackfill'
    ]);
  });
});
