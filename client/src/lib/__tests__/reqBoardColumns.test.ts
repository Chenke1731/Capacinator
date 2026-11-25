import {
  REQ_COLUMNS, REQ_USER_TOGGLEABLE,
  COL_PRESET_HIDDEN, TIER_HIDDEN,
  sanitizeColHidden, resolveHiddenCols,
  type ReqColKey
} from '../reqBoardColumns';

/**
 * 列开关(2026-11-25 用户裁决): 默认档下每一列都能单独显示或隐藏,选择自动记住。
 * "现在隐藏哪些列"只在 resolveHiddenCols 一处算:预设 > 用户开关 > 档位。
 */
describe('reqBoardColumns — column toggles (2026-11-25)', () => {
  test('every toggleable column is a real column; the four a table cannot do without are not offered', () => {
    const keys = REQ_COLUMNS.map((c) => c.key);
    REQ_USER_TOGGLEABLE.forEach((k) => expect(keys).toContain(k));
    for (const kept of ['select', 'name', 'lifecycle', 'actions']) {
      expect(REQ_USER_TOGGLEABLE).not.toContain(kept as ReqColKey);
    }
    // 除这四列外都能开关
    expect(REQ_USER_TOGGLEABLE).toHaveLength(keys.length - 4);
  });

  test('sanitizeColHidden keeps only toggleable columns, drops duplicates, restores column order', () => {
    expect(sanitizeColHidden(['release', 'number', 'release', 'name', 'actions', 'bogus', 42, null])).toEqual(['number', 'release']);
    // 列序跟表格一致,不跟存进去的顺序
    expect(sanitizeColHidden(['primary', 'kloc', 'se'])).toEqual(['kloc', 'se', 'primary']);
  });

  test('sanitizeColHidden returns nothing for missing or broken data', () => {
    expect(sanitizeColHidden(undefined)).toEqual([]);
    expect(sanitizeColHidden(null)).toEqual([]);
    expect(sanitizeColHidden('release')).toEqual([]);
    expect(sanitizeColHidden({ release: true })).toEqual([]);
    expect(sanitizeColHidden([])).toEqual([]);
  });

  test('default with nothing hidden: no JS-driven hiding (the CSS tier path stays in charge)', () => {
    expect(resolveHiddenCols({ preset: 'default', tier: 'showAll', userHidden: [] })).toBeNull();
    expect(resolveHiddenCols({ preset: 'default', tier: 'compact', userHidden: [] })).toBeNull();
  });

  test('default with user-hidden columns: the user choice plus whatever the tier hides', () => {
    const wide = resolveHiddenCols({ preset: 'default', tier: 'showAll', userHidden: ['release', 'se'] });
    expect([...wide!].sort()).toEqual(['release', 'se']);

    // 中档本来藏 组件/版本/代码规模: 用户藏的并进去,不会被漏掉
    const medium = resolveHiddenCols({ preset: 'default', tier: 'medium', userHidden: ['release'] });
    expect([...medium!].sort()).toEqual(['component', 'kloc', 'release', 'version']);

    // 用户藏的正好是档位本来就藏的: 不重复
    const compact = resolveHiddenCols({ preset: 'default', tier: 'compact', userHidden: ['number', 'iter'] });
    expect(compact!.size).toBe(new Set([...TIER_HIDDEN.compact, 'iter']).size);
    expect(compact!.has('iter')).toBe(true);
  });

  test('under a preset the preset decides and the user choice is left alone (it applies again under Default)', () => {
    const estimate = resolveHiddenCols({ preset: 'estimate', tier: 'showAll', userHidden: ['kloc'] });
    expect([...estimate!].sort()).toEqual([...COL_PRESET_HIDDEN.estimate].sort());
    expect(estimate!.has('kloc')).toBe(false);

    // 预设在窄窗口仍并紧凑档
    const staffing = resolveHiddenCols({ preset: 'staffing', tier: 'compact', userHidden: [] });
    expect(staffing!.has('number')).toBe(true);
    expect(staffing!.has('primary')).toBe(true);
  });

  test('the four columns a table cannot do without are never hidden, in any combination', () => {
    for (const preset of ['default', 'estimate', 'staffing', 'delivery'] as const) {
      for (const tier of ['showAll', 'medium', 'compact'] as const) {
        const hidden = resolveHiddenCols({ preset, tier, userHidden: [] });
        for (const kept of ['select', 'name', 'lifecycle', 'actions']) {
          expect(hidden?.has(kept as ReqColKey) ?? false).toBe(false);
        }
      }
    }
  });
});
