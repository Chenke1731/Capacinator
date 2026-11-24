/**
 * 看板行"风险"明细的取数与文案（2026-11-24，台账 I33）。
 *
 * 服务端在看板行上给：
 * - conflict_people：谁超负荷、这个人当前被分了多少（person_total_pct）与可用率多少
 *   （availability_pct）、本需求占多少（allocation_pct）。只有 has_conflict 为真的行才有内容，
 *   且每人的占比都大于 0（见服务端 projectConflictFlags）。
 * - planned_finish / overdue_days / overdue_reference_date：逾期行的计划完成日、逾期天数与
 *   算天数用的参照日。
 *
 * 这里只做三件事：
 * 1) 把行上的字段整理成可信的列表——不是数组、缺名字、数字不是有限数的条目一律丢弃
 *    （老缓存行、中间版本的服务端都可能给出残缺数据；显示"undefined%"比不显示更糟），
 *    并把丢弃的人数报出来（人数悄悄变少会被读成"只有这几个超载"）；
 * 2) 给出人员页那个数：人员页显示的利用率 = 分配 ÷ 可用率，这里显示同一个数；
 *    可用率不是 100% 的人再带上分配与可用率两个原始数；
 * 3) 拼两种文案：行内图标的悬停提示（最多几行）与侧栏用的分段文案。
 * 文案在调用时取，语言切换即生效（不在模块顶层取）。
 */
import i18n from '../i18n';

export interface ConflictPerson {
  person_id: string;
  person_name: string;
  /** 本需求分配给该人员时的角色名，多个用逗号连接；没填角色时为空串 */
  role_names: string;
  /** 本需求当前占这个人的比例（%） */
  allocation_pct: number;
  /** 这个人当前的总分配比例（%） */
  person_total_pct: number;
  /** 这个人当前的可用率（%） */
  availability_pct: number;
}

type Row = Record<string, unknown> | null | undefined;

const isFiniteNumber = (value: unknown): value is number => typeof value === 'number' && Number.isFinite(value);

/** 行上的原始明细里能当"一个人"看的条目（有名字、三个数都是有限数） */
function usablePerson(item: unknown): ConflictPerson | null {
  if (!item || typeof item !== 'object') return null;
  const person = item as Record<string, unknown>;
  if (typeof person.person_name !== 'string' || !person.person_name.trim()) return null;
  if (!isFiniteNumber(person.allocation_pct) || !isFiniteNumber(person.person_total_pct) || !isFiniteNumber(person.availability_pct)) return null;
  return {
    person_id: String(person.person_id ?? person.person_name),
    person_name: person.person_name,
    role_names: typeof person.role_names === 'string' ? person.role_names : '',
    allocation_pct: person.allocation_pct,
    person_total_pct: person.person_total_pct,
    availability_pct: person.availability_pct
  };
}

const rawPeople = (row: Row): unknown[] => (Array.isArray(row?.conflict_people) ? row.conflict_people : []);

/** 行上的冲突明细；不可用的条目被丢弃，没有可用条目就是空数组 */
export function conflictPeople(row: Row): ConflictPerson[] {
  return rawPeople(row).map(usablePerson).filter((person): person is ConflictPerson => person !== null);
}

/** 被丢弃的条目数——界面要把它说出来，而不是让"共几人"悄悄变少 */
export function conflictDroppedCount(row: Row): number {
  const raw = rawPeople(row);
  return raw.length - raw.map(usablePerson).filter((person) => person !== null).length;
}

/** 百分比数字：整数不带小数点，其余保留一位 */
export function formatPct(value: number): string {
  return Number.isInteger(value) ? String(value) : String(Math.round(value * 10) / 10);
}

/** 利用率（%）= 分配 ÷ 可用率 × 100，与人员页显示的是同一个数 */
export function utilizationPct(person: ConflictPerson): number {
  return person.availability_pct > 0 ? (person.person_total_pct / person.availability_pct) * 100 : person.person_total_pct;
}

/** 利用率的显示文本："265%"；可用率为 0 时算不出来，显示"—"（不拿分配比例冒充利用率） */
export function utilizationText(person: ConflictPerson): string {
  return person.availability_pct > 0 ? `${formatPct(utilizationPct(person))}%` : '—';
}

/** 角色的附注：" · 开发"；没填角色返回 null。与名字分开给：侧栏里名字和角色各算一块，
 *  放不下时角色整体换到下一行（括号写法在浏览器字号 20px 下每行都断在括号中间） */
export function personRoleLabel(person: ConflictPerson): string | null {
  const roles = person.role_names.split(',').map((role) => role.trim()).filter(Boolean);
  if (roles.length === 0) return null;
  return i18n.t('projects:board.riskConflictPersonRole', { roles: roles.join(i18n.t('projects:board.riskConflictRoleSep')) });
}

/** "王开发 · 开发"；没填角色就只有名字 */
export function personLabel(person: ConflictPerson): string {
  const role = personRoleLabel(person);
  return role ? `${person.person_name}${role}` : person.person_name;
}

/** 负荷那段："利用率 265%"；可用率不是 100% 时带上两个原始数："利用率 270%（分配 235% / 可用率 87%）" */
export function loadText(person: ConflictPerson): string {
  if (person.availability_pct <= 0) return i18n.t('projects:board.riskConflictUtilUnknown');
  const util = formatPct(utilizationPct(person));
  if (person.availability_pct === 100) return i18n.t('projects:board.riskConflictUtil', { util });
  return i18n.t('projects:board.riskConflictUtilPair', {
    util,
    total: formatPct(person.person_total_pct),
    available: formatPct(person.availability_pct)
  });
}

/** 一个人的单行文案："王开发 · 开发：利用率 265%，本需求占 30%" */
export function conflictLine(person: ConflictPerson): string {
  return i18n.t('projects:board.riskConflictLine', {
    name: personLabel(person),
    load: loadText(person),
    pct: formatPct(person.allocation_pct)
  });
}

/**
 * 行内冲突图标的悬停提示：一人一行，超过 maxLines 人时其余折成一行"另有 N 人"。
 * 行上没有可用明细时返回 null——调用方回落到通用提示。
 */
export function conflictTooltip(row: Row, maxLines = 4): string | null {
  const people = conflictPeople(row);
  if (people.length === 0) return null;
  const lines = people.slice(0, maxLines).map(conflictLine);
  // 被丢弃的残缺条目不在这里报（"见行详情"会把人引去看一份同样没有它的表），由侧栏说明
  if (people.length > maxLines) {
    lines.push(i18n.t('projects:board.riskConflictMore', { count: people.length - maxLines }));
  }
  return lines.join('\n');
}

const ISO_DATE = /^\d{4}-\d{2}-\d{2}$/;
/** 本机时区的今天（与服务端算参照日的口径一致：桌面应用里就是同一台机器） */
const localToday = () => {
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
};

/**
 * 逾期文案："计划完成 2026-06-01，已逾期 14 天（日历日）"。
 * 参照日不是今天时（从首页告警带着历史参考日进来）写成"截至 2026-06-15：…"，
 * 否则读者会拿今天去数、对不上。行上没有计划完成日时返回 null。
 */
export function overdueLine(row: Row): string | null {
  const plannedFinish = typeof row?.planned_finish === 'string' ? row.planned_finish : '';
  if (!plannedFinish) return null;
  const referenceDate = typeof row?.overdue_reference_date === 'string' && ISO_DATE.test(row.overdue_reference_date)
    ? row.overdue_reference_date
    : '';
  const asOf = referenceDate && referenceDate !== localToday() ? referenceDate : '';
  const days = row?.overdue_days;
  if (!isFiniteNumber(days)) {
    return i18n.t('projects:board.riskOverdueDateUnknownDays', { date: plannedFinish });
  }
  const values = { date: plannedFinish, days };
  return asOf ? i18n.t('projects:board.riskOverdueLineAsOf', { ...values, asOf }) : i18n.t('projects:board.riskOverdueLine', values);
}
