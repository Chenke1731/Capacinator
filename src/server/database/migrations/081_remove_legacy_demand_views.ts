import type { Knex } from 'knex';

/**
 * 081 — 删除遗留的 capacity_gaps_view 与 project_demands_view.demand_hours（I32 / I52）。
 *
 * 两个对象都是旧口径的重复实现，运行时已无读取方：
 * - capacity_gaps_view（最后定义于 077）：不看时间、不看请求场景的角色缺口；
 *   运行时统一走 src/server/services/calc/roleGaps.ts。
 * - project_demands_view.demand_hours（055）：日历日 × 5/7 的工时；
 *   运行时统一走 src/server/services/calc/demandHours.ts（真实工作日）。
 *
 * `project_demands_view` 本身还在被需求行读取（只取 DEMAND_COLUMNS 或取回后自行
 * 覆盖工时），所以只重建去掉 demand_hours 一列，不动其余列/UNION/过滤条件。
 * SQLite 视图无数据，up/down 都是 DROP + CREATE；down 原样恢复 055 / 077 的定义。
 */
export async function up(knex: Knex): Promise<void> {
  await knex.raw('DROP VIEW IF EXISTS capacity_gaps_view');
  await knex.raw('DROP VIEW IF EXISTS project_demands_view');
  await knex.raw(`
    CREATE VIEW project_demands_view AS
    SELECT
      epa.project_id,
      p.name as project_name,
      p.description as project_description,
      p.priority,
      p.include_in_demand,
      epa.phase_id,
      CASE
        WHEN epa.assignment_date_mode = 'fixed' THEN epa.start_date
        WHEN epa.assignment_date_mode = 'phase' AND ppt.start_date IS NOT NULL THEN ppt.start_date
        ELSE p.aspiration_start
      END as start_date,
      CASE
        WHEN epa.assignment_date_mode = 'fixed' THEN epa.end_date
        WHEN epa.assignment_date_mode = 'phase' AND ppt.end_date IS NOT NULL THEN ppt.end_date
        ELSE p.aspiration_finish
      END as end_date,
      epa.role_id,
      r.name as role_name,
      epa.allocation_percentage,
      1 as people_count,
      epa.allocation_percentage as total_demand_percentage,
      CASE
        WHEN CASE
          WHEN epa.assignment_date_mode = 'fixed' THEN epa.end_date
          WHEN epa.assignment_date_mode = 'phase' AND ppt.end_date IS NOT NULL THEN ppt.end_date
          ELSE p.aspiration_finish
        END < date('now') THEN 'PAST'
        WHEN CASE
          WHEN epa.assignment_date_mode = 'fixed' THEN epa.start_date
          WHEN epa.assignment_date_mode = 'phase' AND ppt.start_date IS NOT NULL THEN ppt.start_date
          ELSE p.aspiration_start
        END > date('now') THEN 'FUTURE'
        ELSE 'CURRENT'
      END as time_status,
      p.project_type_id,
      pt.name as project_type_name,
      epa.scenario_id,
      s.name as scenario_name,
      s.status as scenario_status,
      s.scenario_type,
      epa.source_type,
      epa.change_type
    FROM effective_project_assignments epa
    JOIN projects p ON epa.project_id = p.id
    JOIN project_types pt ON p.project_type_id = pt.id
    JOIN roles r ON epa.role_id = r.id
    LEFT JOIN scenarios s ON epa.scenario_id = s.id
    LEFT JOIN project_phases_timeline ppt ON epa.phase_id = ppt.phase_id AND epa.project_id = ppt.project_id
    WHERE p.include_in_demand = 1
      AND epa.allocation_percentage > 0
      AND (s.status = 'active' OR s.status IS NULL)

    UNION ALL

    -- Pool placeholder demand: headcount FTE, no person attached.
    -- allocation_percentage is FTE-normalized (100 = 1 person) so downstream
    -- sums stay consistent with named rows.
    SELECT
      pmd.project_id,
      p.name as project_name,
      p.description as project_description,
      p.priority,
      p.include_in_demand,
      null as phase_id,
      COALESCE(pmd.start_date, p.aspiration_start) as start_date,
      COALESCE(pmd.end_date, p.aspiration_finish) as end_date,
      pmd.role_id,
      r.name as role_name,
      ROUND(pmd.headcount * 100) as allocation_percentage,
      pmd.headcount as people_count,
      ROUND(pmd.headcount * 100) as total_demand_percentage,
      CASE
        WHEN COALESCE(pmd.end_date, p.aspiration_finish) < date('now') THEN 'PAST'
        WHEN COALESCE(pmd.start_date, p.aspiration_start) > date('now') THEN 'FUTURE'
        ELSE 'CURRENT'
      END as time_status,
      p.project_type_id,
      pt.name as project_type_name,
      null as scenario_id,
      null as scenario_name,
      null as scenario_status,
      null as scenario_type,
      'pool' as source_type,
      null as change_type
    FROM project_pool_demands pmd
    JOIN projects p ON pmd.project_id = p.id
    JOIN project_types pt ON p.project_type_id = pt.id
    JOIN roles r ON pmd.role_id = r.id
    WHERE pmd.status = 'open'
      AND p.include_in_demand = 1
  `);
}

export async function down(knex: Knex): Promise<void> {
  await knex.raw('DROP VIEW IF EXISTS project_demands_view');
  await knex.raw('DROP VIEW IF EXISTS capacity_gaps_view');
  await knex.raw(`
    CREATE VIEW project_demands_view AS
    SELECT
      epa.project_id,
      p.name as project_name,
      p.description as project_description,
      p.priority,
      p.include_in_demand,
      epa.phase_id,
      CASE
        WHEN epa.assignment_date_mode = 'fixed' THEN epa.start_date
        WHEN epa.assignment_date_mode = 'phase' AND ppt.start_date IS NOT NULL THEN ppt.start_date
        ELSE p.aspiration_start
      END as start_date,
      CASE
        WHEN epa.assignment_date_mode = 'fixed' THEN epa.end_date
        WHEN epa.assignment_date_mode = 'phase' AND ppt.end_date IS NOT NULL THEN ppt.end_date
        ELSE p.aspiration_finish
      END as end_date,
      epa.role_id,
      r.name as role_name,
      epa.allocation_percentage,
      1 as people_count,
      epa.allocation_percentage as total_demand_percentage,
      ROUND(
        (epa.allocation_percentage / 100.0) *
        (
          julianday(
            CASE
              WHEN epa.assignment_date_mode = 'fixed' THEN epa.end_date
              WHEN epa.assignment_date_mode = 'phase' AND ppt.end_date IS NOT NULL THEN ppt.end_date
              ELSE p.aspiration_finish
            END
          ) - julianday(
            CASE
              WHEN epa.assignment_date_mode = 'fixed' THEN epa.start_date
              WHEN epa.assignment_date_mode = 'phase' AND ppt.start_date IS NOT NULL THEN ppt.start_date
              ELSE p.aspiration_start
            END
          )
        ) *
        (5.0/7.0) *
        8.0 *
        1
      ) as demand_hours,
      CASE
        WHEN CASE
          WHEN epa.assignment_date_mode = 'fixed' THEN epa.end_date
          WHEN epa.assignment_date_mode = 'phase' AND ppt.end_date IS NOT NULL THEN ppt.end_date
          ELSE p.aspiration_finish
        END < date('now') THEN 'PAST'
        WHEN CASE
          WHEN epa.assignment_date_mode = 'fixed' THEN epa.start_date
          WHEN epa.assignment_date_mode = 'phase' AND ppt.start_date IS NOT NULL THEN ppt.start_date
          ELSE p.aspiration_start
        END > date('now') THEN 'FUTURE'
        ELSE 'CURRENT'
      END as time_status,
      p.project_type_id,
      pt.name as project_type_name,
      epa.scenario_id,
      s.name as scenario_name,
      s.status as scenario_status,
      s.scenario_type,
      epa.source_type,
      epa.change_type
    FROM effective_project_assignments epa
    JOIN projects p ON epa.project_id = p.id
    JOIN project_types pt ON p.project_type_id = pt.id
    JOIN roles r ON epa.role_id = r.id
    LEFT JOIN scenarios s ON epa.scenario_id = s.id
    LEFT JOIN project_phases_timeline ppt ON epa.phase_id = ppt.phase_id AND epa.project_id = ppt.project_id
    WHERE p.include_in_demand = 1
      AND epa.allocation_percentage > 0
      AND (s.status = 'active' OR s.status IS NULL)

    UNION ALL

    -- Pool placeholder demand: headcount FTE, no person attached.
    -- allocation_percentage is FTE-normalized (100 = 1 person) so downstream
    -- sums stay consistent with named rows.
    SELECT
      pmd.project_id,
      p.name as project_name,
      p.description as project_description,
      p.priority,
      p.include_in_demand,
      null as phase_id,
      COALESCE(pmd.start_date, p.aspiration_start) as start_date,
      COALESCE(pmd.end_date, p.aspiration_finish) as end_date,
      pmd.role_id,
      r.name as role_name,
      ROUND(pmd.headcount * 100) as allocation_percentage,
      pmd.headcount as people_count,
      ROUND(pmd.headcount * 100) as total_demand_percentage,
      ROUND(
        pmd.headcount *
        (
          julianday(COALESCE(pmd.end_date, p.aspiration_finish)) -
          julianday(COALESCE(pmd.start_date, p.aspiration_start))
        ) *
        (5.0/7.0) *
        8.0
      ) as demand_hours,
      CASE
        WHEN COALESCE(pmd.end_date, p.aspiration_finish) < date('now') THEN 'PAST'
        WHEN COALESCE(pmd.start_date, p.aspiration_start) > date('now') THEN 'FUTURE'
        ELSE 'CURRENT'
      END as time_status,
      p.project_type_id,
      pt.name as project_type_name,
      null as scenario_id,
      null as scenario_name,
      null as scenario_status,
      null as scenario_type,
      'pool' as source_type,
      null as change_type
    FROM project_pool_demands pmd
    JOIN projects p ON pmd.project_id = p.id
    JOIN project_types pt ON p.project_type_id = pt.id
    JOIN roles r ON pmd.role_id = r.id
    WHERE pmd.status = 'open'
      AND p.include_in_demand = 1
  `);
  // 077 的 approved-only 版本：081 之前运行中的定义。
  await knex.raw(`
    CREATE VIEW capacity_gaps_view AS
    WITH role_capacity AS (
      SELECT
        r.id as role_id,
        r.name as role_name,
        COUNT(DISTINCT p.id) as people_count,
        COALESCE(SUM(
          CASE
            WHEN av.availability_percentage IS NOT NULL THEN
              CASE
                WHEN p.worker_type = 'FTE' THEN (av.availability_percentage / 100.0)
                WHEN p.worker_type IN ('Contractor', 'Consultant') THEN (av.availability_percentage / 100.0) * 0.8
                ELSE (av.availability_percentage / 100.0)
              END
            ELSE
              CASE
                WHEN p.worker_type = 'FTE' THEN (p.default_availability_percentage / 100.0)
                WHEN p.worker_type IN ('Contractor', 'Consultant') THEN (p.default_availability_percentage / 100.0) * 0.8
                ELSE (p.default_availability_percentage / 100.0)
              END
          END
        ), 0) as total_capacity_fte,
        COALESCE(SUM(
          p.default_hours_per_day *
          CASE
            WHEN av.availability_percentage IS NOT NULL THEN (av.availability_percentage / 100.0)
            ELSE (p.default_availability_percentage / 100.0)
          END
        ), 0) as total_capacity_hours,
        COUNT(DISTINCT CASE WHEN av.availability_percentage < 100 THEN p.id END) as people_with_reduced_availability
      FROM roles r
      LEFT JOIN person_roles pr ON r.id = pr.role_id
      LEFT JOIN people p ON pr.person_id = p.id AND p.is_active = 1
      LEFT JOIN person_availability_overrides av ON p.id = av.person_id
        AND av.is_approved = 1
        AND av.start_date <= date('now')
        AND av.end_date >= date('now')
      GROUP BY r.id, r.name
    ),
    role_demand AS (
      SELECT
        r.id as role_id,
        COALESCE(a.fte, 0) + COALESCE(pd.fte, 0) as total_demand_fte,
        (COALESCE(a.fte, 0) + COALESCE(pd.fte, 0)) * 8.0 as total_demand_hours
      FROM roles r
      LEFT JOIN (
        SELECT epa.role_id as role_id, SUM(epa.allocation_percentage / 100.0) as fte
        FROM effective_project_assignments epa
        LEFT JOIN scenarios s ON epa.scenario_id = s.id
        WHERE (s.status = 'active' OR epa.scenario_id IS NULL)
        GROUP BY epa.role_id
      ) a ON a.role_id = r.id
      LEFT JOIN (
        SELECT pmd.role_id as role_id, SUM(pmd.headcount) as fte
        FROM project_pool_demands pmd
        WHERE pmd.status = 'open'
        GROUP BY pmd.role_id
      ) pd ON pd.role_id = r.id
    )
    SELECT
      rc.role_id,
      rc.role_name,
      rc.people_count,
      rc.total_capacity_fte,
      rc.total_capacity_hours,
      COALESCE(rd.total_demand_fte, 0) as total_demand_fte,
      COALESCE(rd.total_demand_hours, 0) as total_demand_hours,
      rc.total_capacity_fte - COALESCE(rd.total_demand_fte, 0) as capacity_gap_fte,
      rc.total_capacity_hours - COALESCE(rd.total_demand_hours, 0) as capacity_gap_hours,
      rc.people_with_reduced_availability,
      CASE
        WHEN rc.people_count = 0 AND COALESCE(rd.total_demand_fte, 0) > 0 THEN 'GAP'
        WHEN rc.total_capacity_fte - COALESCE(rd.total_demand_fte, 0) < -0.5 THEN 'GAP'
        WHEN rc.total_capacity_fte - COALESCE(rd.total_demand_fte, 0) < 0 THEN 'TIGHT'
        ELSE 'OK'
      END as status
    FROM role_capacity rc
    LEFT JOIN role_demand rd ON rc.role_id = rd.role_id
    ORDER BY rc.role_name
  `);
}
