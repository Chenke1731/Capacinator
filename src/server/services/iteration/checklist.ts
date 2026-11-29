/**
 * 迭代关键日期 · 六节点检查清单（2026-11-28）。
 *
 * 六个固定节点用 node_type 标识；自定义节点 node_type 为空。
 * 完成只认 completed_at；不适用只认 not_applicable；未排期只认 unscheduled。
 * date 列保持非空：未排期时内部以迭代开始日占位，API 对外返回 null。
 */
export const CHECKLIST_NODE_TYPES = [
  'start',
  'deliverable_review',
  'code',
  'integration',
  'test_handoff',
  'close',
] as const;
export type ChecklistNodeType = (typeof CHECKLIST_NODE_TYPES)[number];

export const CHECKLIST_LABELS: Record<ChecklistNodeType, string> = {
  start: '开工',
  deliverable_review: '交付件评审',
  code: 'Code',
  integration: '联调',
  test_handoff: '转测',
  close: '结项',
};

export const CHECKLIST_POSITION: Record<ChecklistNodeType, number> = {
  start: 0,
  deliverable_review: 1,
  code: 2,
  integration: 3,
  test_handoff: 4,
  close: 5,
};

/** 中间四个可标“不适用”；开工/结项是结构节点。 */
export const CAN_BE_NOT_APPLICABLE = new Set<ChecklistNodeType>([
  'deliverable_review',
  'code',
  'integration',
  'test_handoff',
]);

export const DUE_SOON_DAYS = 5;

export type ChecklistStatus =
  | 'not_applicable'
  | 'done'
  | 'unscheduled'
  | 'overdue'
  | 'due_soon'
  | 'upcoming';

export interface ChecklistRow {
  id: string;
  iteration_id: string;
  node_type: ChecklistNodeType | null;
  label: string;
  date: string;
  position: number;
  owner_id?: string | null;
  owner_name?: string | null;
  not_applicable?: number | boolean;
  unscheduled?: number | boolean;
  completed_at?: string | Date | null;
  completed_by?: string | null;
  completed_by_name?: string | null;
}

export interface ChecklistInput {
  id?: string | null;
  node_type?: string | null;
  label?: string | null;
  date?: string | null;
  owner_id?: string | null;
  not_applicable?: boolean;
}

const dayMs = 86400000;
const dayNumber = (iso: string) => {
  const [y, m, d] = iso.split('-').map(Number);
  return Date.UTC(y, m - 1, d) / dayMs;
};
export const addDays = (iso: string, days: number) => {
  const [y, m, d] = iso.split('-').map(Number);
  const date = new Date(y, m - 1, d + days);
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
};
const flag = (value: unknown) => Boolean(value);

export function isChecklistNodeType(value: unknown): value is ChecklistNodeType {
  return typeof value === 'string' && (CHECKLIST_NODE_TYPES as readonly string[]).includes(value);
}

export function checklistStatus(row: ChecklistRow, todayISO: string): ChecklistStatus {
  if (flag(row.not_applicable)) return 'not_applicable';
  if (row.completed_at) return 'done';
  if (flag(row.unscheduled)) return 'unscheduled';
  if (row.date < todayISO) return 'overdue';
  if (row.date <= addDays(todayISO, DUE_SOON_DAYS)) return 'due_soon';
  return 'upcoming';
}

export function checklistRiskDays(row: ChecklistRow, todayISO: string): number | null {
  if (flag(row.not_applicable) || row.completed_at || flag(row.unscheduled) || !row.date) return null;
  return Math.round(dayNumber(row.date) - dayNumber(todayISO));
}

export function checklistSummary(rows: ChecklistRow[], todayISO: string) {
  const summary: Record<string, number> = { overdue: 0, due_soon: 0, completed: 0, not_applicable: 0, unscheduled: 0, upcoming: 0 };
  for (const row of rows) {
    const status = checklistStatus(row, todayISO);
    summary[status === 'done' ? 'completed' : status] += 1;
  }
  return summary;
}

export function normalizeChecklistInput(value: unknown): ChecklistInput[] {
  if (value == null) return [];
  if (!Array.isArray(value)) return [];
  return value.map((m: any) => ({
    id: m?.id == null ? null : String(m.id),
    node_type: m?.node_type == null ? null : String(m.node_type),
    label: m?.label == null ? '' : String(m.label).trim(),
    date: m?.date == null || m.date === '' ? null : String(m.date),
    owner_id: m?.owner_id === undefined ? undefined : (m.owner_id == null || m.owner_id === '' ? null : String(m.owner_id)),
    not_applicable: Boolean(m?.not_applicable),
  }));
}

export function checklistView(row: ChecklistRow, todayISO: string) {
  const status = checklistStatus(row, todayISO);
  return {
    id: row.id,
    node_type: row.node_type,
    label: row.label,
    date: flag(row.unscheduled) || flag(row.not_applicable) ? null : row.date,
    position: row.position,
    owner_id: row.owner_id ?? null,
    owner_name: row.owner_name ?? null,
    not_applicable: flag(row.not_applicable),
    completed_at: row.completed_at ?? null,
    completed_by: row.completed_by ?? null,
    completed_by_name: row.completed_by_name ?? null,
    status,
    risk: status,
    risk_days: checklistRiskDays(row, todayISO),
  };
}

/** 固定节点顺序 + 自定义按日期/position；未排期固定节点仍按 node_type 排。 */
export function sortChecklist(rows: ChecklistRow[]): ChecklistRow[] {
  return [...rows].sort((a, b) => {
    const ai = a.node_type ? CHECKLIST_POSITION[a.node_type] : 99;
    const bi = b.node_type ? CHECKLIST_POSITION[b.node_type] : 99;
    if (ai !== bi) return ai - bi;
    if (a.date !== b.date) return a.date < b.date ? -1 : 1;
    return a.position - b.position;
  });
}

const READINESS_NAMED_STATES = ['in_iteration', 'backlog', 'delivered'];

/** 需求准备度：三类有名字的状态各给一个数，其余状态逐个列出——"其他"是系统里的兜底分类，使用者不这么说话 */
export function readinessFor(states: Array<{ state: string | null; count: number }>) {
  const pick = (state: string) => states.find((s) => s.state === state)?.count ?? 0;
  const inIteration = pick('in_iteration');
  const backlog = pick('backlog');
  const delivered = pick('delivered');
  const total = states.reduce((n, s) => n + Number(s.count ?? 0), 0);
  const otherStates = states
    .filter((s) => s.state && !READINESS_NAMED_STATES.includes(s.state) && Number(s.count) > 0)
    .sort((a, b) => Number(b.count) - Number(a.count) || a.state!.localeCompare(b.state!))
    .map((s) => ({ state: s.state as string, count: Number(s.count) }));
  return {
    total,
    in_iteration: inIteration,
    backlog,
    delivered,
    other: Math.max(0, total - inIteration - backlog - delivered),
    other_states: otherStates,
  };
}
