import {
  ownerCandidates,
  personOptionLabel,
  supervisorCandidates,
  supervisorIds,
  type PersonOption,
} from '../peopleOptions';

/**
 * I26（2026-11-23）：「上级」「负责人」下拉曾按人员接口不返回的字段（roles / is_supervisor）筛人，
 * 结果永远是空的。共用推导只看真实字段：不筛掉人，只排序；不再出现"下拉里只有'无'"。
 */
const person = (id: string, name: string, extra: Partial<PersonOption> = {}): PersonOption => ({
  id,
  name,
  location_id: 'loc-hq',
  is_active: true,
  ...extra,
});

// 贴近开发库的真实形态：没有 roles、没有 is_supervisor，只有主角色名（中文）与地点
const staff: PersonOption[] = [
  person('p1', '陈主管', { primary_role_name: '交付管理' }),
  person('p2', '沈设计', { primary_role_name: 'SE' }),
  person('p3', '韩架构', { primary_role_name: 'SE', location_id: 'loc-sh' }),
  person('p4', '王开发', { primary_role_name: '开发', supervisor_id: 'p1' }),
  person('p5', '吴离职', { primary_role_name: '开发', is_active: false }),
];

describe('supervisorCandidates (I26)', () => {
  test('没有 roles / is_supervisor 也列得全：每个在职人员都是候选', () => {
    const ids = supervisorCandidates(staff).map((p) => p.id).sort();
    expect(ids).toEqual(['p1', 'p2', 'p3', 'p4']);
  });

  test('被别人填成上级的人排最前，其次同地点，同一档内保持接口顺序', () => {
    const order = supervisorCandidates(staff, { locationId: 'loc-hq' }).map((p) => `${p.id}:${p.name}`);
    // p1 被 p4 引用为上级 → 第 0 档；p2 同地点 → 第 1 档；p4 同地点但不是上级 → 第 2 档；p3 异地 → 第 3 档
    expect(order[0]).toBe('p1:陈主管');
    expect(order.slice(1).map((x) => x.split(':')[0])).toEqual(['p2', 'p4', 'p3']);
  });

  test('不按姓名重排：同档内就是接口返回的顺序（中文姓名按字符编码排没有意义）', () => {
    const order = supervisorCandidates([person('z', '吴开发'), person('y', '陈主管'), person('x', '韩架构')]).map((p) => p.id);
    expect(order).toEqual(['z', 'y', 'x']);
  });

  test('显式 is_supervisor 标记同样算上级', () => {
    const order = supervisorCandidates([person('a', 'Ann'), person('b', 'Bob', { is_supervisor: true })]);
    expect(order.map((p) => p.id)).toEqual(['b', 'a']);
  });

  test('正在编辑的人自己不在候选里；已离职的人不进候选', () => {
    const ids = supervisorCandidates(staff, { excludeId: 'p2' }).map((p) => p.id);
    expect(ids).not.toContain('p2');
    expect(ids).not.toContain('p5');
  });

  test('已选中的值即使已离职也保留——表单才显示得出当前值', () => {
    const ids = supervisorCandidates(staff, { keepId: 'p5' }).map((p) => p.id);
    expect(ids).toContain('p5');
  });

  test('接口还没返回 / 返回空 → 空列表，不报错', () => {
    expect(supervisorCandidates(undefined)).toEqual([]);
    expect(supervisorCandidates(null)).toEqual([]);
    expect(supervisorCandidates([])).toEqual([]);
  });

  test('supervisorIds 只收被引用的 id', () => {
    expect([...supervisorIds(staff)]).toEqual(['p1']);
    expect(supervisorIds([]).size).toBe(0);
  });
});

describe('ownerCandidates (I26)', () => {
  test('全部在职人员都是候选，同地点的排前面', () => {
    const order = ownerCandidates(staff, { locationId: 'loc-sh' }).map((p) => p.id);
    expect(order[0]).toBe('p3');
    expect(order.slice(1)).toEqual(['p1', 'p2', 'p4']);
  });

  test('不丢人：没有任何角色或标记的普通人也在', () => {
    const ids = ownerCandidates([person('x', 'Xiaoming', { primary_role_name: undefined })]).map((p) => p.id);
    expect(ids).toEqual(['x']);
  });

  test('excludeId / keepId 的语义与上级候选一致', () => {
    const ids = ownerCandidates(staff, { excludeId: 'p1', keepId: 'p5' }).map((p) => p.id);
    expect(ids).not.toContain('p1');
    expect(ids).toContain('p5');
  });
});

describe('personOptionLabel (I26)', () => {
  test('没有 title 时用主角色名，不再人人显示占位词', () => {
    expect(personOptionLabel(person('a', 'Ann', { primary_role_name: 'SE' }), 'no title')).toBe('Ann (SE)');
    expect(personOptionLabel(person('b', 'Bob', { title: 'Director', primary_role_name: 'SE' }), 'no title')).toBe('Bob (Director)');
  });

  test('什么都没有时用占位词（占位词本身不带括号，括号由这里加）', () => {
    expect(personOptionLabel(person('c', 'Cy'), '无职位')).toBe('Cy (无职位)');
  });
});
