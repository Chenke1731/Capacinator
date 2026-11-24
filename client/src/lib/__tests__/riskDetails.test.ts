/**
 * 看板"风险"明细文案（2026-11-24，台账 I33）。
 *
 * 每条断言对应一个会出错的假设：
 * - 残缺条目（缺名字 / 数字不是有限数 / 根本不是数组）不得显示成 "undefined%"，丢弃的人数要报出来；
 * - 显示的"利用率"必须等于人员页那个数（分配 ÷ 可用率），可用率不是 100% 的人不能只给原始数；
 * - 悬停提示超过上限要折行，并且不能吞人（少报一个人就会让人以为只有这几个超载）；
 * - 有标志但没有明细 → 返回 null，让调用方回落到通用提示，而不是拼出一句空话；
 * - 逾期天数未知（日期异常）→ 明说算不出来并指路，不显示 NaN 或 0；
 * - 参照日不是今天 → 文案写出"截至哪天"，否则读者拿今天去数对不上。
 */
import i18n from '../../i18n';
import {
  conflictDroppedCount,
  conflictLine,
  conflictPeople,
  conflictTooltip,
  formatPct,
  loadText,
  overdueLine,
  personLabel,
  utilizationPct,
  utilizationText
} from '../riskDetails';

const originalLanguage = i18n.language;

const person = (overrides: Record<string, unknown> = {}) => ({
  person_id: 'p1',
  person_name: '王开发',
  role_names: '开发',
  allocation_pct: 30,
  person_total_pct: 265,
  availability_pct: 100,
  ...overrides
});

describe('riskDetails', () => {
  afterEach(() => {
    void i18n.changeLanguage(originalLanguage);
  });

  describe('conflictPeople / conflictDroppedCount', () => {
    const row = {
      conflict_people: [
        person({ person_id: 'b', person_name: '李后端' }),
        null,
        person({ person_id: 'a' }),
        'x',
        person({ person_id: 'c', person_name: '' }),
        person({ person_id: 'd', allocation_pct: '30' })
      ]
    };

    it('keeps well-formed entries in server order and drops malformed ones', () => {
      const list = conflictPeople(row);
      expect(list.map((p) => p.person_id)).toEqual(['b', 'a']);
      expect(list[1]).toEqual({ person_id: 'a', person_name: '王开发', role_names: '开发', allocation_pct: 30, person_total_pct: 265, availability_pct: 100 });
    });

    it('counts the dropped entries so the UI can say so (a silently smaller headcount reads as "only these people")', () => {
      expect(conflictDroppedCount(row)).toBe(4);
      expect(conflictDroppedCount({ conflict_people: [person(), person()] })).toBe(0);
    });

    it('returns an empty list when the row carries nothing usable (old cache rows, missing fields, non-array)', () => {
      expect(conflictPeople({ has_conflict: true })).toEqual([]);
      expect(conflictPeople({ conflict_people: undefined })).toEqual([]);
      expect(conflictPeople({ conflict_people: { person_name: '王开发' } })).toEqual([]);
      expect(conflictPeople(null)).toEqual([]);
    });
  });

  describe('formatPct / utilizationPct / personLabel', () => {
    it('prints whole numbers without decimals and rounds the rest to one decimal', () => {
      expect(formatPct(265)).toBe('265');
      expect(formatPct(12.5)).toBe('12.5');
      expect(formatPct(282.5)).toBe('282.5');
      expect(formatPct(33.33333)).toBe('33.3');
    });

    it('utilization is load ÷ availability × 100 — the number the People page shows', () => {
      expect(utilizationPct(person())).toBe(265);
      expect(utilizationPct(person({ person_total_pct: 235, availability_pct: 87 }))).toBeCloseTo(270.11, 2);
      // 可用率缺失或为 0 时不除（服务端不会把可用率 0 的人判成超负荷）
      expect(utilizationPct(person({ person_total_pct: 80, availability_pct: 0 }))).toBe(80);
    });

    it('adds the role after a middle dot, joins several roles, and shows the bare name without a role', async () => {
      await i18n.changeLanguage('zh-CN');
      expect(personLabel(person())).toBe('王开发 · 开发');
      expect(personLabel(person({ role_names: 'SE, 开发' }))).toBe('王开发 · SE、开发');
      expect(personLabel(person({ role_names: '' }))).toBe('王开发');
      await i18n.changeLanguage('en-US');
      expect(personLabel(person({ role_names: 'SE, Dev' }))).toBe('王开发 · SE, Dev');
    });
  });

  describe('loadText / conflictLine / conflictTooltip', () => {
    it('zh-CN: shows the utilization; a person at 100% availability needs no extra numbers', async () => {
      await i18n.changeLanguage('zh-CN');
      expect(loadText(person())).toBe('利用率 265%');
      expect(conflictLine(person())).toBe('王开发 · 开发：利用率 265%，本需求占 30%');
    });

    it('zh-CN: a person whose availability is not 100% also gets load and availability spelled out', async () => {
      await i18n.changeLanguage('zh-CN');
      expect(loadText(person({ person_total_pct: 235, availability_pct: 87 }))).toBe('利用率 270.1%（分配 235% / 可用率 87%）');
    });

    it('a person with zero availability has no utilization to show: a dash, not the raw load passed off as a percentage', async () => {
      await i18n.changeLanguage('zh-CN');
      expect(loadText(person({ person_total_pct: 40, availability_pct: 0 }))).toBe('利用率 —');
      expect(utilizationText(person({ person_total_pct: 40, availability_pct: 0 }))).toBe('—');
      expect(utilizationText(person())).toBe('265%');
    });

    it('en-US: the same lines in English', async () => {
      await i18n.changeLanguage('en-US');
      expect(conflictLine(person({ role_names: '' }))).toBe('王开发: load 265%, this requirement 30%');
      expect(conflictLine(person({ person_total_pct: 226, availability_pct: 80, allocation_pct: 20 }))).toBe('王开发 · 开发: load 282.5% (allocated 226% / available 80%), this requirement 20%');
    });

    it('lists up to four people and folds the rest into a count line (nobody silently dropped)', async () => {
      await i18n.changeLanguage('zh-CN');
      const people = [1, 2, 3, 4, 5, 6, 7].map((n) => person({ person_id: `p${n}`, person_name: `人${n}` }));
      const text = conflictTooltip({ conflict_people: people }) ?? '';
      const lines = text.split('\n');
      expect(lines).toHaveLength(5);
      expect(lines[0]).toBe('人1 · 开发：利用率 265%，本需求占 30%');
      expect(lines[3]).toContain('人4');
      expect(lines[4]).toBe('另有 3 人，见行详情');
      // 恰好四个人：不出现"另有 0 人"
      expect(conflictTooltip({ conflict_people: people.slice(0, 4) })?.split('\n')).toHaveLength(4);
      expect(conflictTooltip({ conflict_people: people.slice(0, 4) })).not.toContain('另有');
    });

    it('returns null when the row is flagged but carries no usable detail (caller falls back to the generic hint)', () => {
      expect(conflictTooltip({ has_conflict: true })).toBeNull();
      expect(conflictTooltip({ has_conflict: true, conflict_people: [person({ person_total_pct: null })] })).toBeNull();
    });
  });

  describe('overdueLine', () => {
    it('gives the planned finish date and the number of calendar days', async () => {
      await i18n.changeLanguage('zh-CN');
      expect(overdueLine({ is_overdue: true, planned_finish: '2026-11-19', overdue_days: 5 })).toBe('计划完成 2026-11-19，已逾期 5 天（日历日）');
      await i18n.changeLanguage('en-US');
      expect(overdueLine({ is_overdue: true, planned_finish: '2026-11-19', overdue_days: 5 })).toBe('Planned finish 2026-11-19, 5 calendar days overdue');
    });

    it('names the reference date when it is not today (deep link from the dashboard with a past date)', async () => {
      await i18n.changeLanguage('zh-CN');
      const row = { is_overdue: true, planned_finish: '2026-06-01', overdue_days: 14, overdue_reference_date: '2026-06-15' };
      expect(overdueLine(row)).toBe('截至 2026-06-15：计划完成 2026-06-01，已逾期 14 天（日历日）');
      await i18n.changeLanguage('en-US');
      expect(overdueLine(row)).toBe('As of 2026-06-15: planned finish 2026-06-01, 14 calendar days overdue');
    });

    it('does not mention the reference date when it is today', async () => {
      await i18n.changeLanguage('zh-CN');
      const now = new Date();
      const today = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
      expect(overdueLine({ is_overdue: true, planned_finish: '2026-11-19', overdue_days: 5, overdue_reference_date: today })).toBe('计划完成 2026-11-19，已逾期 5 天（日历日）');
    });

    it('says the days cannot be calculated yet and where to look when the server could not compute them (no NaN, no 0)', async () => {
      await i18n.changeLanguage('zh-CN');
      const expected = '计划完成 2026-11-19，逾期天数暂无法计算（请检查该需求的阶段日期）';
      expect(overdueLine({ is_overdue: true, planned_finish: '2026-11-19', overdue_days: null })).toBe(expected);
      expect(overdueLine({ is_overdue: true, planned_finish: '2026-11-19' })).toBe(expected);
    });

    it('returns null when there is no planned finish date on the row', () => {
      expect(overdueLine({ is_overdue: true })).toBeNull();
      expect(overdueLine(undefined)).toBeNull();
    });
  });
});
