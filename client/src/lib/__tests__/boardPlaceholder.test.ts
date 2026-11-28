import { describe, expect, test } from '@jest/globals';
import { keepBoardData } from '../boardPlaceholder';

const key = (lifecycle: string, scenario: string | undefined, referenceDate: string) =>
  ['projects', 'board-feed', lifecycle, scenario, referenceDate] as const;

describe('keepBoardData (I51 board-feed placeholder)', () => {
  test('同一场景与参考日：沿用上一份看板（生命周期筛选可以不同）', () => {
    const rows = [{ id: 'a' }];
    expect(keepBoardData(rows, key('', 'base', ''), 'base', '')).toBe(rows);
    expect(keepBoardData(rows, key('in_iteration', 'base', ''), 'base', '')).toBe(rows);
  });

  test('换场景不沿用：旧场景的行不能冒充新场景的结果', () => {
    expect(keepBoardData([{ id: 'a' }], key('', 'branch', ''), 'base', '')).toBeUndefined();
  });

  test('换参考日不沿用：逾期判据变了，旧行不能冒充', () => {
    expect(keepBoardData([{ id: 'a' }], key('', 'base', '2026-11-13'), 'base', '')).toBeUndefined();
  });

  test('没有上一份数据或键：不产生占位', () => {
    expect(keepBoardData(undefined, key('', 'base', ''), 'base', '')).toBeUndefined();
    expect(keepBoardData([{ id: 'a' }], undefined, 'base', '')).toBeUndefined();
  });
});
