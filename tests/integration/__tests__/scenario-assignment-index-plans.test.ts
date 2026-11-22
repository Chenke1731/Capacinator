/**
 * I22 债-9：scenario_project_assignments 的查询计划守卫（2026-11-22）。
 *
 * 领单复核结论：原评审说 person_id/project_id 查询全表扫，实测不成立。
 * 开发库 47 行真实数据上的 EXPLAIN QUERY PLAN：
 *   - ProjectsController 的 project_id IN + is_primary + status → project_id 索引
 *   - DemandCalculationService 的 scenario_id + status + 日期窗 → scenario_id 索引
 *   - PeopleController 的 person_id 计数 → person_id 覆盖索引
 * 因此不新增复合索引迁移（台账裁决：证明不了全表扫就不写迁移）。本守卫把
 * “这三类查询不得 SCAN 切片表”与所需索引钉住：删索引或改查询形状即红。
 */
import { db } from '../setup';

type PlanRow = { detail: string };

async function plan(sql: string, bindings: unknown[]): Promise<string[]> {
  const rows = (await db.raw(`EXPLAIN QUERY PLAN ${sql}`, bindings)) as PlanRow[];
  return rows.map((row) => row.detail);
}

const SLICE = 'scenario_project_assignments';

/** Plans may name the table directly or by its query alias (spa/pa). */
const sliceName = (alias: string) => `(?:${SLICE}|${alias})`;

function expectSliceSearched(details: string[], alias: string) {
  // A `SCAN <slice> USING INDEX` is still a full walk of the slice table
  // (mutation-proven: dropping project_id_index yields exactly that shape).
  if (details.some((detail) => new RegExp(`\\bSCAN (?:TABLE )?${sliceName(alias)}\\b`).test(detail))) {
    throw new Error(`the slice table was scanned:\n${details.join('\n')}`);
  }
  if (!details.some((detail) => new RegExp(`^SEARCH (?:TABLE )?${sliceName(alias)} USING (?:COVERING )?INDEX`).test(detail))) {
    throw new Error(`the slice table was not searched through an index:\n${details.join('\n')}`);
  }
}

describe('scenario_project_assignments query plans (I22 债-9)', () => {
  test('the indexes the plans rely on exist', async () => {
    const indexes = await db('sqlite_master')
      .where({ type: 'index', tbl_name: SLICE })
      .select('name', 'sql') as Array<{ name: string; sql: string | null }>;
    const names = indexes.map((index) => index.name);
    expect(names).toEqual(expect.arrayContaining([
      `${SLICE}_person_id_index`,
      `${SLICE}_project_id_index`,
      `${SLICE}_scenario_id_index`,
      'spa_primary_unique',
    ]));
    const primary = indexes.find((index) => index.name === 'spa_primary_unique');
    expect(primary?.sql).toMatch(/WHERE\s+is_primary\s*=\s*1/i);
  });

  test('project rows with is_primary + status use the project index', async () => {
    const details = await plan(
      `SELECT spa.id FROM scenario_project_assignments AS spa
       JOIN people AS pe ON spa.person_id = pe.id
       JOIN roles AS r ON spa.role_id = r.id
       WHERE spa.project_id IN (?, ?) AND spa.is_primary = 1 AND spa.status = 'active'`,
      ['project-a', 'project-b'],
    );
    expectSliceSearched(details, 'spa');
    expect(details.some((detail) => detail.includes(`${SLICE}_project_id_index`))).toBe(true);
  });

  test('demand summary by scenario + date window uses the scenario index', async () => {
    const details = await plan(
      `SELECT pa.id FROM scenario_project_assignments AS pa
       JOIN projects AS p ON pa.project_id = p.id
       JOIN roles AS r ON pa.role_id = r.id
       WHERE pa.scenario_id = ? AND p.include_in_demand = 1 AND pa.status = 'active'
         AND pa.end_date >= ? AND pa.start_date <= ?`,
      ['baseline-0000-0000-0000-000000000000', '2026-01-01', '2026-12-31'],
    );
    expect(details.some((detail) => detail.includes(`${SLICE}_scenario_id_index`))).toBe(true);
    expectSliceSearched(details, 'pa');
  });

  test('person reference count uses the covering person index', async () => {
    const details = await plan(
      `SELECT count(*) FROM scenario_project_assignments AS spa WHERE spa.person_id = ?`,
      ['person-x'],
    );
    expect(details.some((detail) => detail.includes(`${SLICE}_person_id_index`))).toBe(true);
    expectSliceSearched(details, 'spa');
  });
});
