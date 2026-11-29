import {
  addDays,
  barGeometry,
  buildRange,
  dayNumber,
  daysBetween,
  estimateTextWidth,
  isOutOfRange,
  overlapDays,
  packSubRows,
  parallelEntries,
  pctOf,
  phaseOf,
  placeLabels,
  quarterOfDate,
  summarizeLoad,
  windowWord,
  type LoadRow,
} from '../timelineMath';

const it = (id: string, start: string, end: string) => ({ id, name: id, start_date: start, end_date: end });

describe('timelineMath：范围与位置', () => {
  test('三档范围：近 3 个月 = 前 30 到后 60，共 91 天', () => {
    const r = buildRange('p3m', '2026-11-26');
    expect(r.start).toBe('2026-10-27');
    expect(r.end).toBe('2027-01-25');
    expect(r.days).toBe(91);
  });

  test('本季度 + 下季度用日历季度（不是财年季）', () => {
    expect(quarterOfDate('2026-11-26')).toEqual({ start: '2026-10-01', end: '2026-12-31', nextEnd: '2027-03-31' });
    const r = buildRange('quarter', '2026-11-26');
    expect(r.start).toBe('2026-10-01');
    expect(r.end).toBe('2027-03-31');
    expect(r.days).toBe(daysBetween('2026-10-01', '2027-03-31'));
  });

  test('日期含首尾；加天跨月跨年', () => {
    expect(daysBetween('2026-11-01', '2026-11-30')).toBe(30);
    expect(daysBetween('2026-11-26', '2026-11-26')).toBe(1);
    expect(addDays('2026-12-31', 1)).toBe('2027-01-01');
    expect(addDays('2026-03-01', -1)).toBe('2026-02-28');
  });

  test('段的几何：超出范围的两侧截断并标明', () => {
    const range = buildRange('p3m', '2026-11-26');
    const g = barGeometry('2026-10-01', '2026-10-31', range);
    expect(g.cutLeft).toBe(true);
    expect(g.left).toBe(0);
    expect(g.width).toBeGreaterThan(0);
    const full = barGeometry('2026-11-01', '2026-11-30', range);
    expect(full.cutLeft).toBe(false);
    expect(full.cutRight).toBe(false);
    // 30 天的段正好占 30/91
    expect(full.width).toBeCloseTo((30 / 91) * 100, 6);
    expect(pctOf('2026-10-27', range)).toBe(0);
  });

  test('范围外判断', () => {
    const range = buildRange('p3m', '2026-11-26');
    expect(isOutOfRange(it('a', '2026-09-01', '2026-09-30'), range)).toBe(true);
    expect(isOutOfRange(it('b', '2026-10-20', '2026-11-05'), range)).toBe(false);
  });
});

describe('timelineMath：行与阶段', () => {
  test('并行迭代上下错开：重叠进子行，首尾相接可以同排', () => {
    const rows = packSubRows([
      it('a', '2026-11-01', '2026-11-15'),
      it('b', '2026-11-10', '2026-11-25'),
      it('c', '2026-11-16', '2026-11-30'),
    ]);
    expect(rows.length).toBe(2);
    expect(rows[0].map((x) => x.id)).toEqual(['a', 'c']);
    expect(rows[1].map((x) => x.id)).toEqual(['b']);
  });

  test('阶段：未开始 / 进行中 / 已结束（含边界日）', () => {
    expect(phaseOf('2026-12-01', '2026-12-31', '2026-11-26')).toBe('future');
    expect(phaseOf('2026-11-01', '2026-11-30', '2026-11-26')).toBe('current');
    expect(phaseOf('2026-11-01', '2026-11-26', '2026-11-26')).toBe('current');
    expect(phaseOf('2026-11-01', '2026-11-25', '2026-11-26')).toBe('past');
  });

  test('重叠天数按闭区间', () => {
    expect(overlapDays('2026-11-01', '2026-11-10', '2026-11-05', '2026-11-15')).toBe(6);
    expect(overlapDays('2026-11-01', '2026-11-10', '2026-11-11', '2026-11-20')).toBe(0);
  });
});

describe('timelineMath：负载摘要与窗口词', () => {
  const row = (over: Partial<LoadRow> = {}): LoadRow => ({
    role: 'SE', person: '钱设计', person_id: 'p1', items: 1, pm: 1, alloc_pct: 60,
    intensity_pct: 50, window: { start: '2026-11-01', end: '2026-11-30' }, ...over,
  });

  test('超载只数算得出的行；最紧的人取最大强度', () => {
    const s = summarizeLoad([
      row({ intensity_pct: 128 }),
      row({ person_id: 'p2', intensity_pct: 40 }),
      row({ person_id: 'p3', intensity_pct: null }),
    ]);
    expect(s.over).toBe(1);
    expect(s.tight?.person_id).toBe('p1');
    expect(summarizeLoad([row({ intensity_pct: null })]).tight).toBeNull();
  });

  test('窗口词：未开始的 SE 是"开工前"，其余"窗口内"', () => {
    expect(windowWord(row({ role: 'SE' }), '2026-12-07', '2026-11-26')).toBe('pre');
    expect(windowWord(row({ role: 'SE' }), '2026-11-26', '2026-11-26')).toBe('in');
    expect(windowWord(row({ role: 'MDE' }), '2026-12-07', '2026-11-26')).toBe('in');
  });
});

describe('timelineMath：并行判定', () => {
  test('同一个人（按编号）窗口重叠才算并行；相邻但不重叠不算', () => {
    const base = { name: 'A', start_date: '2026-11-01', end_date: '2026-11-30' };
    const other = { name: 'B', start_date: '2026-11-10', end_date: '2026-12-10' };
    const load = (id: string, personId: string, start: string, end: string) => ({
      role: 'SE', person: personId, person_id: personId, items: 1, pm: 1, intensity_pct: 50, window: { start, end },
    });
    const entries = parallelEntries([
      { ...base, id: 'a', stats: { load: [load('a', 'p1', '2026-11-01', '2026-11-30')] } },
      { ...other, id: 'b', stats: { load: [load('b', 'p1', '2026-11-10', '2026-12-10')] } },
      { id: 'c', name: 'C', start_date: '2026-12-01', end_date: '2026-12-31', stats: { load: [load('c', 'p1', '2026-12-01', '2026-12-31')] } },
    ]);
    expect(entries.get('a')?.map((e) => e.otherId)).toEqual(['b']);
    // b 的窗口 11-10 ~ 12-10 与 a、c 都有重叠
    expect(entries.get('b')?.map((e) => e.otherId)).toEqual(['a', 'c']);
    expect(entries.get('c')?.map((e) => e.otherId)).toEqual(['b']);
  });
});

describe('timelineMath：名称避让', () => {
  const label = (key: string, owner: string, x: number, width: number, hovered = false) => ({ key, owner, x, width, hovered });

  test('撞上时鼠标所在那一段优先，另一段的名称隐藏', () => {
    const placements = placeLabels([label('a', 'it-a', 100, 60), label('b', 'it-b', 118, 30, true)], 10);
    expect(placements.get('a')).toEqual({ row: 0, hidden: true });
    expect(placements.get('b')).toEqual({ row: 0, hidden: false });
  });

  test('同一段自己的两个名称撞了才换第二行', () => {
    const placements = placeLabels([label('a', 'it-a', 100, 60), label('b', 'it-a', 118, 30)], 10);
    expect(placements.get('a')).toEqual({ row: 0, hidden: false });
    expect(placements.get('b')).toEqual({ row: 1, hidden: false });
  });

  test('离得开就不动', () => {
    const placements = placeLabels([label('a', 'it-a', 100, 60), label('b', 'it-b', 300, 30)], 10);
    expect(placements.get('b')).toEqual({ row: 0, hidden: false });
  });

  test('不同泳道上下错开：横向重叠不算撞，两边的名字都留', () => {
    // 不同项目的迭代各占一条泳道，同一个 x 上的两个名字在屏幕上相隔一行，谁也不挡谁
    const placements = placeLabels([label('a', 'it-a', 100, 60), { ...label('b', 'it-b', 100, 30), lane: 1 }], 10);
    expect(placements.get('a')).toEqual({ row: 0, hidden: false });
    expect(placements.get('b')).toEqual({ row: 0, hidden: false });
  });

  test('撞上时有风险的节点先留名字，没风险的让位', () => {
    const placements = placeLabels([
      { ...label('done', 'it-a', 100, 60), priority: 2 },
      { ...label('over', 'it-a', 118, 30), priority: 0 },
      { ...label('soon', 'it-a', 118, 30), priority: 1 },
    ], 10);
    expect(placements.get('over')).toEqual({ row: 0, hidden: false });
    // 同一条上的第二个风险节点换到第二行，已完成的不抢位置
    expect(placements.get('soon')).toEqual({ row: 1, hidden: false });
    expect(placements.get('done')).toEqual({ row: 0, hidden: true });
  });

  test('宽度估算：中文一字一 em，数字字母窄一些', () => {
    expect(estimateTextWidth('提测', 15)).toBe(30);
    expect(estimateTextWidth('11-20', 15)).toBeGreaterThan(30);
  });
});

describe('timelineMath：日序号', () => {
  test('本地日历日序号按日对齐', () => {
    expect(dayNumber('2026-01-01') + 365).toBe(dayNumber('2027-01-01'));
  });
});
