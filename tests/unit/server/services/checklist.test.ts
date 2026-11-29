import { describe, test, expect } from '@jest/globals';
import {
  addDays,
  checklistStatus,
  checklistSummary,
  checklistView,
  normalizeChecklistInput,
  readinessFor,
  sortChecklist,
} from '../../../../src/server/services/iteration/checklist';

const row = (over: Partial<any> = {}) => ({
  id: 'm1', iteration_id: 'it', node_type: null, label: '提测', date: '2026-11-28',
  position: 0, owner_id: null, owner_name: null, not_applicable: 0, unscheduled: 0,
  completed_at: null, completed_by: null, completed_by_name: null, ...over,
});

describe('迭代六节点检查清单规则', () => {
  const today = '2026-11-28';

  test('状态：不适用 > 已完成 > 未排期 > 逾期 > 5 天内 > 未到', () => {
    expect(checklistStatus(row({ not_applicable: 1, completed_at: new Date() }), today)).toBe('not_applicable');
    expect(checklistStatus(row({ completed_at: new Date() }), today)).toBe('done');
    expect(checklistStatus(row({ unscheduled: 1 }), today)).toBe('unscheduled');
    expect(checklistStatus(row({ date: '2026-11-27' }), today)).toBe('overdue');
    expect(checklistStatus(row({ date: today }), today)).toBe('due_soon');
    expect(checklistStatus(row({ date: '2026-12-03' }), today)).toBe('due_soon');
    expect(checklistStatus(row({ date: '2026-12-04' }), today)).toBe('upcoming');
    expect(addDays(today, 5)).toBe('2026-12-03');
  });

  test('汇总与视图：不适用/未排期不计风险，完成显示确认人', () => {
    const rows = [
      row({ id: 'a', not_applicable: 1 }),
      row({ id: 'b', completed_at: '2026-11-20T10:00:00.000Z', completed_by_name: '陈主管' }),
      row({ id: 'c', unscheduled: 1 }),
      row({ id: 'd', date: '2026-11-27' }),
      row({ id: 'e', date: '2026-12-01' }),
      row({ id: 'f', date: '2026-12-10' }),
    ];
    expect(checklistSummary(rows, today)).toEqual({
      overdue: 1, due_soon: 1, completed: 1, not_applicable: 1, unscheduled: 1, upcoming: 1,
    });
    expect(checklistView(rows[1], today)).toMatchObject({ status: 'done', completed_by_name: '陈主管' });
    expect(checklistView(rows[2], today)).toMatchObject({ status: 'unscheduled', date: null });
  });

  test('排序：固定节点按 node_type 顺序，自定义按日期', () => {
    const sorted = sortChecklist([
      row({ id: 'c', node_type: null, date: '2026-11-10' }),
      row({ id: 'b', node_type: 'test_handoff', date: '2026-11-25', position: 4 }),
      row({ id: 'a', node_type: 'start', date: '2026-11-01', position: 0 }),
    ] as any);
    expect(sorted.map((r) => r.id)).toEqual(['a', 'b', 'c']);
  });

  test('归一与准备度', () => {
    expect(normalizeChecklistInput([{ label: ' 提测 ', date: '2026-11-20', owner_id: 'p1', not_applicable: true }])).toEqual([
      { id: null, node_type: null, label: '提测', date: '2026-11-20', owner_id: 'p1', not_applicable: true },
    ]);
    expect(readinessFor([
      { state: 'in_iteration', count: 4 }, { state: 'backlog', count: 1 }, { state: 'delivered', count: 1 },
    ])).toEqual({ total: 6, in_iteration: 4, backlog: 1, delivered: 1, other: 0, other_states: [] });
    // 三类之外的状态逐个列出（数量多的在前），不并成"其他"
    expect(readinessFor([
      { state: 'designing', count: 1 }, { state: 'in_iteration', count: 1 }, { state: 'backlog', count: 1 }, { state: 'pending_rat', count: 2 },
    ])).toEqual({ total: 5, in_iteration: 1, backlog: 1, delivered: 0, other: 3, other_states: [{ state: 'pending_rat', count: 2 }, { state: 'designing', count: 1 }] });
  });
});
