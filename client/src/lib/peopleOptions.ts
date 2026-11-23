/**
 * 人员候选列表的共用推导（I26，2026-11-23）。
 *
 * 背景：「上级」「负责人」下拉曾按"角色名含 manager / owner / lead"或 `is_supervisor` 筛人
 * （ProjectModal、PersonModal、PersonNew、ProjectNew 四处，2025-07 写入）。人员列表接口
 * `/api/people` 不返回 `roles`，也没有 `is_supervisor`，角色名还是中文——筛出来永远是空的：
 * 「添加人员」的上级下拉只有"无"，/projects/new 的负责人只有"无负责人"。
 *
 * 原则：只看接口真实返回的字段；把"筛选"改成"排序"——不丢掉任何人，只把更合适的排在前面。
 *   - 谁是上级：显式标记 `is_supervisor === true`，或列表里有人 `supervisor_id` 指向他。
 *   - 在职：`is_active` 为假的人不进候选；但已选中的值保留，表单才显示得出当前值。
 *   - 自己不能当自己的上级：调用方传 `excludeId`。
 * 断言：client/src/lib/__tests__/peopleOptions.test.ts（纯函数）+
 * tests/unit/meta/people-options-contracts.test.ts（全库不再出现旧筛法）。
 */

export interface PersonOption {
  id: string;
  name: string;
  title?: string | null;
  location_id?: string | null;
  supervisor_id?: string | null;
  primary_role_name?: string | null;
  is_supervisor?: boolean | null;
  is_active?: boolean | number | string | null;
}

export interface CandidateOptions {
  /** 排除这个人（选自己的上级时传正在编辑的人的 id） */
  excludeId?: string | null;
  /** 已选中的值：即使在别处被排除（如已离职）也保留，表单才显示得出当前值 */
  keepId?: string | null;
  /** 同地点的人排前面 */
  locationId?: string | null;
}

function isActive(person: PersonOption): boolean {
  const value = person.is_active;
  if (value === undefined || value === null || value === '') return true;
  return value === true || value === 1 || value === '1' || value === 'true';
}

/** 被别人填成上级的人：列表里有人 `supervisor_id` 指向他。 */
export function supervisorIds(people: PersonOption[] | undefined | null): Set<string> {
  const ids = new Set<string>();
  for (const person of people || []) {
    if (person.supervisor_id) ids.add(String(person.supervisor_id));
  }
  return ids;
}

// 同一档内保持接口返回的顺序（sort 是稳定排序）。不按姓名排：中文姓名在浏览器默认区域下
// 是按字符编码排的，对使用者没有意义。
function base(people: PersonOption[] | undefined | null, options: CandidateOptions): PersonOption[] {
  const keepId = options.keepId ?? null;
  return (people || []).filter(
    (person) => person && person.id && person.id !== options.excludeId && (isActive(person) || person.id === keepId)
  );
}

/** 上级候选人：全部在职人员（去掉 excludeId），被引用为上级的排最前，其次同地点，其余保持接口顺序。 */
export function supervisorCandidates(
  people: PersonOption[] | undefined | null,
  options: CandidateOptions = {}
): PersonOption[] {
  const referenced = supervisorIds(people);
  const rank = (person: PersonOption) =>
    (person.is_supervisor === true || referenced.has(person.id) ? 0 : 2) +
    (options.locationId && person.location_id === options.locationId ? 0 : 1);
  return base(people, options).sort((a, b) => rank(a) - rank(b));
}

/** 负责人候选人：全部在职人员（去掉 excludeId），同地点的排前面，其余保持接口顺序。 */
export function ownerCandidates(
  people: PersonOption[] | undefined | null,
  options: CandidateOptions = {}
): PersonOption[] {
  const rank = (person: PersonOption) => (options.locationId && person.location_id === options.locationId ? 0 : 1);
  return base(people, options).sort((a, b) => rank(a) - rank(b));
}

/** 下拉选项文案：姓名（职位）。人员列表没有 `title`，回落到主角色名；都没有时用调用方给的占位词。 */
export function personOptionLabel(person: PersonOption, noTitleText: string): string {
  const role = person.title || person.primary_role_name || noTitleText;
  return role ? `${person.name} (${role})` : person.name;
}
