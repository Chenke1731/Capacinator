import type { Knex } from 'knex';
import { BASELINE_SCENARIO_ID } from '../calc/effectiveAssignments.js';
import { segmentedWorkHours } from '../calc/capacitySegments.js';
import { fetchApprovedAvailabilityOverrides } from '../calc/availabilityOverrides.js';
import { fetchDemandRowsInWindow, roleCapacityGaps, resolveGapWindow } from '../calc/roleGaps.js';
import { HOURS_PER_WORKDAY, defaultPlanningWindow, demandHoursInWindow, workdaysBetween } from '../calc/workCalendar.js';
import { utilizationTier } from '../calc/utilizationTier.js';
import { personUtilizationRows } from '../calc/personUtilization.js';
import { overdueProjects, resolveOverdueReferenceDate } from '../projects/overdueProjects.js';
import { toISODateLocal } from '../../utils/isoDate.js';
import type {
  DateRangeFilter,
  DemandReportFilters,
  ProjectReportFilters,
  DashboardStats,
  CapacityReportData,
  UtilizationReportData,
  DemandReportData,
  GapsAnalysisData,
  TimelineReportData,
  ProjectReportData,
  PersonUtilizationRow,
  TimelineEntry,
  RoleCapacityData,
  TransformedUtilizationData,
  UnmetDemandProject,
  ProjectHealthRow,
  DemandDataRow,
  DemandTimelineEntry,
  GapTimelineEntry,
  UnscheduledDemandSummary,
} from './types.js';

const round2 = (value: number) => Math.round(value * 100) / 100;

/** 按状态计数——状态只由 calc/roleGaps.ts 判定，这里不再各自按 FTE 阈值重算一遍 */
function countByStatus(rows: Array<{ status: string }>): { GAP: number; TIGHT: number; OK: number } {
  const counts = { GAP: 0, TIGHT: 0, OK: 0 };
  for (const row of rows) {
    if (row.status === 'GAP' || row.status === 'TIGHT' || row.status === 'OK') counts[row.status] += 1;
  }
  return counts;
}

/**
 * Service for fetching and aggregating report data.
 * Consolidates business logic from ReportingController and ExportController.
 */
export class ReportDataService {
  constructor(private db: Knex) {}

  /**
   * Get dashboard summary statistics
   */
  async getDashboardStats(filters: DateRangeFilter & { scenarioId?: string } = {}): Promise<DashboardStats> {
    // I01v/D15：场景切片——缺省回退 baseline（EXP-B09：聚合视图全场景叠加
    // 会让建分支后的缺口/利用率数字翻倍）
    const scenarioId = filters.scenarioId || BASELINE_SCENARIO_ID;
    // 日期窗口参数化(2026-10-13 全库审计): 缺省=今天,保持旧行为;给窗口时
    // "活跃"= 与窗口重叠(start<=窗口末 && end>=窗口始),参考日期取窗口末
    const currentDate = filters.endDate || toISODateLocal(new Date());
    const windowStart = filters.startDate || currentDate;

    // Get summary stats - count projects that have phases overlapping the window
    const projectCount = await this.db('projects')
      .join('project_phases_timeline', 'projects.id', 'project_phases_timeline.project_id')
      .where('project_phases_timeline.start_date', '<=', currentDate)
      .where('project_phases_timeline.end_date', '>=', windowStart)
      .where('projects.include_in_demand', true)
      .countDistinct('projects.id as count')
      .first();

    const peopleCount = await this.db('people').count('* as count').first();
    const rolesCount = await this.db('roles').count('* as count').first();

    // Get current projects and their phase status
    const currentProjects = await this.db('projects')
      .join('project_phases_timeline', 'projects.id', 'project_phases_timeline.project_id')
      .join('project_phases', 'project_phases_timeline.phase_id', 'project_phases.id')
      .select(
        'projects.id',
        'projects.name',
        'project_phases_timeline.start_date as phase_start',
        'project_phases_timeline.end_date as phase_end',
        'project_phases.name as phase_name'
      )
      .where('project_phases_timeline.start_date', '<=', currentDate)
      .where('project_phases_timeline.end_date', '>=', windowStart)
      .where('projects.include_in_demand', true)
      .orderBy(['projects.id', 'project_phases_timeline.start_date']);

    // Calculate project health status（I02g：逾期改为独立原语的项目级 MAX，
    // 参考日钳制到今天；旧实现取窗口内第一条阶段，default 窗口下恒 0）
    const overdueReferenceDate = resolveOverdueReferenceDate(currentDate);
    const overdueRows = await overdueProjects(this.db, overdueReferenceDate);
    const overdueIds = new Set(overdueRows.map((row) => row.project_id));
    const projectHealth = this.calculateProjectHealth(currentProjects, currentDate, overdueIds);

    // 产能缺口（I28）：按默认规划窗口（本月 1 日 ~ 未来三个月末）统计，与报表缺口页的
    // 缺省筛选是同一个窗口——跨页数字对得上。不跟随仪表盘的单日筛选：那个筛选回答的是
    // "当天有哪些项目在跑"，单日（尤其周末）没有产能可比。
    const capacityWindow = resolveGapWindow({});
    const capacityGapsData = await roleCapacityGaps(this.db, scenarioId, capacityWindow);
    const capacityGaps = countByStatus(capacityGapsData);

    // Get utilization overview（场景切片；非 baseline 时分子按场景重算）
    const personUtilizationData = await personUtilizationRows(this.db, scenarioId);
    const utilization = this.calculateUtilizationStats(personUtilizationData);
    const availability = this.calculateAvailability(personUtilizationData);

    // Design watch: items in 设计中 whose design deadline has arrived or is
    // close (drives the dashboard deadline warnings)
    const designWatch = await this.db('projects as p')
      .select(
        'p.id as project_id',
        'p.name as project_name',
        this.db.raw(`(
          SELECT ppt.end_date FROM project_phases_timeline ppt
          JOIN project_phases pp ON ppt.phase_id = pp.id
          WHERE ppt.project_id = p.id AND pp.name = '设计'
          ORDER BY ppt.end_date ASC LIMIT 1
        ) as design_deadline`),
        this.db.raw(`(
          SELECT de.estimated_design_pm FROM project_design_estimations de
          WHERE de.project_id = p.id
          ORDER BY de.created_at DESC, de.id DESC LIMIT 1
        ) as rough_design_pm`)
      )
      .where('p.lifecycle_state', 'designing');

    const design_watch = designWatch
      .filter((row: any) => row.design_deadline)
      .map((row: any) => {
        const daysOffset = Math.round(
          (new Date(row.design_deadline).getTime() - new Date(currentDate).getTime()) / 86400000
        );
        return {
          ...row,
          days_remaining: daysOffset,
          overdue: daysOffset < 0,
          due_soon: daysOffset >= 0 && daysOffset <= 7
        };
      })
      .filter((row: any) => row.overdue || row.due_soon);

    // Lifecycle summary: count per state (standing items excluded)
    const lifecycleRows = await this.db('projects')
      .whereNotNull('lifecycle_state')
      .count('lifecycle_state as count')
      .groupBy('lifecycle_state')
      .select('lifecycle_state');
    const lifecycle_summary: Record<string, number> = {};
    for (const row of lifecycleRows) {
      lifecycle_summary[row.lifecycle_state] = Number(row.count);
    }

    return {
      summary: {
        projects: Number(projectCount?.count) || 0,
        people: Number(peopleCount?.count) || 0,
        roles: Number(rolesCount?.count) || 0,
      },
      projectHealth,
      capacityGaps,
      capacity_window: capacityWindow,
      // 没填起止时间的需求（全职当量合计）——不进缺口的工时，但不能从仪表盘上消失
      capacity_unscheduled_fte: round2(capacityGapsData.reduce((sum, gap) => sum + gap.unscheduled_demand_fte, 0)),
      utilization,
      availability,
      overdue_reference_date: overdueReferenceDate,
      design_watch,
      lifecycle_summary,
    };
  }

  /**
   * Get capacity report with gaps and utilization data
   */
  async getCapacityReport(filters: DateRangeFilter & { scenarioId?: string }): Promise<CapacityReportData> {
    // I01v/D15：场景切片（缺省 baseline）；需求侧走 applyScenarioFilter
    const scenarioId = filters.scenarioId || BASELINE_SCENARIO_ID;
    // I28：日期范围只解析一次——角色表、需求明细、产能时间线必须覆盖同一段时间。
    // 只给起点或只给终点时整体回默认规划窗口（此前各部分各自回缺省，同一次响应里对不上）
    const { startDate, endDate } = resolveGapWindow({ startDate: filters.startDate, endDate: filters.endDate });

    // 角色产能 / 需求 / 缺口（I28）：所选日期内的工时。原语按 角色 × 月 统计，这里取
    // 窗口合计给图表与表格；缺口状态沿用原语的判定（看最缺的那个月）
    const capacityGaps = await roleCapacityGaps(this.db, scenarioId, { startDate, endDate });

    // Get person utilization（场景切片；非 baseline 时分子按场景重算）
    const personUtilizationRaw = await personUtilizationRows(this.db, scenarioId) as unknown as PersonUtilizationRow[];

    // Transform utilization data
    const utilizationData = this.transformUtilizationData(personUtilizationRaw);

    // Get project demands in date range
    let demandsQuery = this.db('project_demands_view')
      .join('projects', 'project_demands_view.project_id', 'projects.id')
      .join('roles', 'project_demands_view.role_id', 'roles.id')
      .select(
        'project_demands_view.*',
        'projects.name as project_name',
        'roles.name as role_name'
      );

    const scenarioType = await this.getScenarioType(scenarioId);
    demandsQuery = this.applyScenarioFilter(demandsQuery, scenarioId, undefined, scenarioType);

    if (startDate) {
      demandsQuery = demandsQuery.where('project_demands_view.end_date', '>=', startDate);
    }
    if (endDate) {
      demandsQuery = demandsQuery.where('project_demands_view.start_date', '<=', endDate);
    }

    const projectDemands = await demandsQuery.orderBy('project_demands_view.start_date');

    // Transform for frontend chart
    const byRole: RoleCapacityData[] = capacityGaps.map((gap) => ({
      id: gap.role_id,
      role: gap.role_name,
      capacity: gap.total_capacity_hours,
      utilized: gap.total_demand_hours,
      available: round2(gap.total_capacity_hours - gap.total_demand_hours),
      shortage_hours: gap.shortage_hours,
      surplus_hours: gap.surplus_hours,
      peak_shortage_month: gap.peak_shortage_month,
      people_count: gap.people_count,
      status: gap.status,
    }));

    // Calculate timeline
    const timeline = await this.calculateCapacityTimeline(startDate, endDate);

    return {
      capacityGaps,
      byRole,
      personUtilization: personUtilizationRaw,
      utilizationData,
      projectDemands,
      timeline,
      window: { startDate, endDate },
      summary: {
        totalGaps: capacityGaps.filter((gap) => gap.status === 'GAP').length,
        totalTight: capacityGaps.filter((gap) => gap.status === 'TIGHT').length,
        // 各角色各月缺口 / 富余之和（不抵消），单位是窗口内的小时——仪表盘的"即将出现
        // 产能缺口"告警按它判断，此前拿 totalGaps（角色个数）去和 40 小时比较
        totalGapHours: round2(capacityGaps.reduce((sum, gap) => sum + gap.shortage_hours, 0)),
        unutilizedHours: round2(capacityGaps.reduce((sum, gap) => sum + gap.surplus_hours, 0)),
        // 没填起止时间的需求（全职当量合计，实名 + 开放池）——不进工时，页面必须显示出来
        unscheduled_demand_fte: round2(capacityGaps.reduce((sum, gap) => sum + gap.unscheduled_demand_fte, 0)),
        overAllocated: utilizationData.filter((p) => p.allocation_status === 'OVER_ALLOCATED').length,
        underAllocated: utilizationData.filter((p) => p.allocation_status === 'PARTIALLY_ALLOCATED').length,
      },
    };
  }

  /**
   * Get utilization report with date-aware filtering
   * IP-02b/C05: 只读选定场景的自含切片——旧 UNION(空旧表 + 全部 active 场景)
   * 会把未改动分支的复制行叠加到同一人负荷上
   */
  async getUtilizationReport(filters: DateRangeFilter & { scenarioId?: string }): Promise<UtilizationReportData> {
    const { startDate, endDate } = filters;
    const scenarioId = filters.scenarioId || BASELINE_SCENARIO_ID;

    // Use current date as endDate if not provided
    const effectiveEndDate = endDate || (startDate
      ? toISODateLocal(new Date(new Date(startDate).getTime() + 90 * 24 * 60 * 60 * 1000))
      : toISODateLocal(new Date()));

    const effectiveStartDate = startDate || toISODateLocal(new Date());

    // Get utilization data with proper date filtering
    const utilizationQuery = `
      WITH date_filtered_assignments AS (
        SELECT
          spa.person_id,
          spa.project_id,
          p.name as project_name,
          spa.allocation_percentage,
          COALESCE(spa.start_date, p.aspiration_start) as computed_start_date,
          COALESCE(spa.end_date, p.aspiration_finish) as computed_end_date
        FROM scenario_project_assignments spa
        JOIN projects p ON spa.project_id = p.id
        WHERE
          spa.scenario_id = ?
          AND spa.status = 'active'
          AND COALESCE(spa.start_date, p.aspiration_start) <= ?
          AND COALESCE(spa.end_date, p.aspiration_finish) >= ?
      )
      SELECT
        p.id as person_id,
        p.name as person_name,
        p.email as person_email,
        p.worker_type,
        p.default_availability_percentage,
        p.default_hours_per_day,
        r.id as primary_role_id,
        r.name as primary_role_name,
        l.name as location_name,
        COALESCE(SUM(a.allocation_percentage), 0) as total_allocation_percentage,
        COUNT(DISTINCT a.project_id) as project_count,
        GROUP_CONCAT(DISTINCT a.project_name) as project_names
      FROM people p
      LEFT JOIN person_roles pr ON p.id = pr.person_id AND pr.is_primary = 1
      LEFT JOIN roles r ON pr.role_id = r.id
      LEFT JOIN locations l ON p.location_id = l.id
      LEFT JOIN date_filtered_assignments a ON p.id = a.person_id
      WHERE p.is_active = 1
      GROUP BY p.id
      ORDER BY total_allocation_percentage DESC
    `;

    const utilizationRaw = await this.db.raw(utilizationQuery, [
      scenarioId, effectiveEndDate, effectiveStartDate,
    ]);

    const utilizationData = this.transformUtilizationReportData(utilizationRaw);

    // Categorize by utilization status. 2026-11-22 修复（复审 #4）：过滤器仍查
    // 已退役的 UNDER_ALLOCATED，导致 PARTIALLY_ALLOCATED 的人从不计入
    // underutilized[]/summary.peopleUnderutilized。口径：不足 = 部分 + 空闲；
    // UNAVAILABLE 与之正交（不可用不是"利用不足"），不计入。
    const overutilized = utilizationData.filter((p) => p.allocation_status === 'OVER_ALLOCATED');
    const underutilized = utilizationData.filter((p) =>
      p.allocation_status === 'PARTIALLY_ALLOCATED' || p.allocation_status === 'AVAILABLE'
    );

    // Calculate statistics
    const avgUtilization = utilizationData.reduce((sum, p) =>
      sum + (p.total_allocation_percentage || 0), 0) / utilizationData.length;
    const peakUtilization = Math.max(...utilizationData.map((p) => p.total_allocation_percentage || 0));

    // Calculate health summary
    const healthSummary = { healthy: 0, warning: 0, critical: 0 };
    utilizationData.forEach((person) => {
      const alloc = person.total_allocation_percentage;
      if (alloc >= 50 && alloc <= 100) {
        healthSummary.healthy++;
      } else if (alloc > 100 && alloc <= 150) {
        healthSummary.warning++;
      } else {
        healthSummary.critical++;
      }
    });

    return {
      utilizationData,
      overutilized,
      underutilized,
      summary: {
        peopleOverutilized: overutilized.length,
        peopleUnderutilized: underutilized.length,
        averageUtilization: Math.round(avgUtilization * 100) / 100,
        peakUtilization,
      },
      healthSummary,
    };
  }

  /**
   * Get demand report with aggregations
   */
  async getDemandReport(filters: DemandReportFilters): Promise<DemandReportData> {
    const { startDate, endDate, includeAllScenarios } = filters;
    // I01v/D15：缺省回退 baseline 而非全量叠加（EXP-B09）
    const scenarioId = filters.scenarioId || BASELINE_SCENARIO_ID;

    // Build base query with scenario filtering
    let demandQuery = this.db('project_demands_view').select('*');
    const scenarioType = await this.getScenarioType(scenarioId);
    demandQuery = this.applyScenarioFilter(demandQuery, scenarioId, includeAllScenarios, scenarioType);
    demandQuery = this.applyDateFilter(demandQuery, startDate, endDate);

    const demandData = await demandQuery as DemandDataRow[];

    // Aggregate by project
    const byProject = await this.aggregateDemandByProject({ ...filters, scenarioId });

    // Aggregate by role
    const by_role = await this.aggregateDemandByRole({ ...filters, scenarioId });

    // Aggregate by project type
    const by_project_type = await this.aggregateDemandByProjectType({ ...filters, scenarioId });

    // Generate timeline
    const timeline = await this.generateDemandTimeline({ ...filters, scenarioId });

    // Calculate summary
    const totalHours = byProject.reduce((sum, project) => sum + project.demand, 0);
    const projectsWithDemand = await this.countDistinctProjects({ ...filters, scenarioId });
    const rolesWithDemand = await this.countDistinctRoles({ ...filters, scenarioId });

    return {
      demandData,
      byProject,
      by_role,
      by_project_type,
      timeline,
      summary: {
        total_hours: totalHours,
        total_projects: projectsWithDemand,
        roles_with_demand: rolesWithDemand,
      },
    };
  }

  /**
   * Get gaps analysis（I28：卡片、角色图、项目卡与图都按所选日期范围统计）
   */
  async getGapsAnalysis(scenarioId?: string, dates: DateRangeFilter = {}): Promise<GapsAnalysisData> {
    // I01v/D15：场景切片（缺省 baseline）
    const sid = scenarioId || BASELINE_SCENARIO_ID;
    const window = resolveGapWindow({ startDate: dates.startDate, endDate: dates.endDate });

    // 各角色：窗口合计、按 角色 × 月 不抵消的缺口 / 富余、最缺的月份与状态（calc/roleGaps.ts）
    const capacityGaps = await roleCapacityGaps(this.db, sid, window);

    // 项目健康（按全部时间的投入比例分档，不看日期）——只供"需要关注的项目"清单使用
    const projectHealth = await this.db('project_health_view')
      .select('*')
      .orderBy('total_allocation_percentage', 'asc') as ProjectHealthRow[];

    // 危险角色：状态为缺口，且最缺月份的缺口超过该月产能的一半
    const criticalRoleGaps = capacityGaps.filter((gap) => gap.status === 'GAP' && gap.peak_shortage_pct > 50);

    // 还没分配给人的开放池需求（窗口内已排期的折成工时；没填时间的按人数披露）
    const { criticalProjectGaps, unscheduled } = await this.projectGapsInWindow(sid, window);

    // I27（2026-11-24）：按月总缺口 = 当月需求（分摊口径，generateDemandTimeline）− 当月产能
    // （calculateCapacityTimeline），两条都是真实计算；gap_hours > 0 表示需求超过产能。
    // I28：时间线与上面的角色数字用同一个解析后的窗口（只给一个日期时整体回默认规划窗口）。
    const demandTimeline = await this.generateDemandTimeline({ ...window, scenarioId: sid });
    const capacityTimeline = await this.calculateCapacityTimeline(window.startDate, window.endDate);

    const periods = [...new Set([...demandTimeline.map((entry) => entry.month), ...capacityTimeline.map((entry) => entry.period)])].sort();
    const demandByPeriod = new Map(demandTimeline.map((entry) => [entry.month, entry.total_hours]));
    const capacityByPeriod = new Map(capacityTimeline.map((entry) => [entry.period, entry.capacity ?? 0]));
    const timeline: GapTimelineEntry[] = periods.map((period) => {
      const demand_hours = demandByPeriod.get(period) ?? 0;
      const capacity_hours = capacityByPeriod.get(period) ?? 0;
      return { period, demand_hours, capacity_hours, gap_hours: demand_hours - capacity_hours };
    });

    return {
      capacityGaps,
      projectHealth,
      criticalRoleGaps,
      criticalProjectGaps,
      timeline,
      summary: {
        // 各角色各月缺口 / 富余之和（不抵消），窗口内的小时
        totalGapHours: round2(capacityGaps.reduce((sum, gap) => sum + gap.shortage_hours, 0)),
        unutilizedHours: round2(capacityGaps.reduce((sum, gap) => sum + gap.surplus_hours, 0)),
        projectsWithGaps: criticalProjectGaps.length,
        rolesWithGaps: capacityGaps.filter((gap) => gap.status === 'GAP').length,
        // 没填起止时间的需求（全职当量合计，实名 + 开放池）——与仪表盘、产能页同一个数
        unscheduled_demand_fte: round2(capacityGaps.reduce((sum, gap) => sum + gap.unscheduled_demand_fte, 0)),
        unscheduled,
        window,
      },
    };
  }

  /**
   * Get timeline report for projects and phases
   */
  async getTimelineReport(filters: DateRangeFilter): Promise<TimelineReportData> {
    const { startDate, endDate } = filters;

    // Get projects timeline
    let projectsQuery = this.db('projects')
      .leftJoin('project_types', 'projects.project_type_id', 'project_types.id')
      .leftJoin('people as owner', 'projects.owner_id', 'owner.id')
      .select(
        'projects.id',
        'projects.name',
        'projects.aspiration_start',
        'projects.aspiration_finish',
        'projects.priority',
        'project_types.name as project_type',
        'owner.name as owner_name'
      )
      .whereNotNull('projects.aspiration_start')
      .whereNotNull('projects.aspiration_finish');

    if (startDate && endDate) {
      projectsQuery = projectsQuery
        .where('projects.aspiration_start', '<=', endDate)
        .where('projects.aspiration_finish', '>=', startDate);
    }

    const projects = await projectsQuery.orderBy('projects.aspiration_start');

    // Get phases timeline
    let phasesQuery = this.db('project_phases_timeline')
      .join('projects', 'project_phases_timeline.project_id', 'projects.id')
      .join('project_phases', 'project_phases_timeline.phase_id', 'project_phases.id')
      .select(
        'project_phases_timeline.*',
        'projects.name as project_name',
        'project_phases.name as phase_name'
      );

    if (startDate && endDate) {
      phasesQuery = phasesQuery
        .where('project_phases_timeline.start_date', '<=', endDate)
        .where('project_phases_timeline.end_date', '>=', startDate);
    }

    const phases = await phasesQuery.orderBy('project_phases_timeline.start_date');

    return { projects, phases };
  }

  /**
   * Get project report with health status
   */
  async getProjectReport(filters: ProjectReportFilters): Promise<ProjectReportData> {
    const { status, priority, projectType, location } = filters;

    let query = this.db('project_health_view').select('*');

    if (status) {
      query = query.where('health_status', status);
    }
    if (priority) {
      query = query.where('priority', priority);
    }
    if (projectType) {
      query = query.where('project_type_id', projectType);
    }
    if (location) {
      query = query.where('location_id', location);
    }

    const projects = await query.orderBy('priority', 'desc') as ProjectHealthRow[];

    // Get summary by status
    const statusSummary = await this.db('project_health_view')
      .select('health_status')
      .count('* as count')
      .groupBy('health_status');

    // Get summary by priority
    const prioritySummary = await this.db('project_health_view')
      .select('priority')
      .count('* as count')
      .groupBy('priority')
      .orderBy('priority', 'desc');

    return {
      projects,
      summary: {
        byStatus: statusSummary.reduce((acc: Record<string, number>, item: Record<string, unknown>) => {
          acc[item.health_status as string] = item.count as number;
          return acc;
        }, {}),
        byPriority: prioritySummary.reduce((acc: Record<string, number>, item: Record<string, unknown>) => {
          acc[item.priority as string] = item.count as number;
          return acc;
        }, {}),
      },
    };
  }

  // ============================================================================
  // Private Helper Methods
  // ============================================================================

  private calculateProjectHealth(
    currentProjects: Record<string, unknown>[],
    currentDate: string,
    overdueIds: Set<string> = new Set()
  ): Record<string, number> {
    const projectHealthMap = new Map<string, string>();

    currentProjects.forEach((project) => {
      const projectId = String(project.id);
      if (projectHealthMap.has(projectId)) return;
      // 逾期项目由独立原语计数（可能不在窗口内），窗口分档里剔除，避免双计
      if (overdueIds.has(projectId)) return;
      let healthStatus = 'ACTIVE';
      if (project.phase_start && (project.phase_start as string) > currentDate) {
        healthStatus = 'PLANNING';
      }
      projectHealthMap.set(projectId, healthStatus);
    });

    const health = Array.from(projectHealthMap.values()).reduce((acc, status) => {
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {} as Record<string, number>);
    if (overdueIds.size > 0) health.OVERDUE = overdueIds.size;
    return health;
  }

  private calculateUtilizationStats(
    personUtilizationData: Record<string, unknown>[]
  ): Record<string, number> {
    const utilizationStats: Record<string, number> = personUtilizationData.reduce<Record<string, number>>((acc, person) => {
      const status = person.utilization_status as string;
      acc[status] = (acc[status] || 0) + 1;
      return acc;
    }, {});

    return Object.keys(utilizationStats).length > 0 ? utilizationStats : { NO_DATA: 0 };
  }

  private calculateAvailability(
    personUtilizationData: Record<string, unknown>[]
  ): {
    AVAILABLE: number;
    ASSIGNED: number;
    UNAVAILABLE: number;
    LIMITED: number;
  } {
    const availablePeople = personUtilizationData.filter((p) => p.utilization_status === 'Available').length;
    const assignedPeople = personUtilizationData.filter((p) => p.utilization_status !== 'Available').length;

    // I02d：快捷统计此前只返回 AVAILABLE/ASSIGNED，UI 的"休假中/产能受限"
    // 恒为 undefined→0（假 0）。Unavailable 是视图真身状态（可用率 0）；
    // LIMITED 无法用视图状态表达（0<可用率<100 的人可能仍 Available），
    // 故按 current_availability_percentage 派生。两档与 AVAILABLE/ASSIGNED
    // 口径正交（同一人可既 Available 又 Limited），保留既有数字不变。
    const unavailablePeople = personUtilizationData.filter(
      (p) => p.utilization_status === 'Unavailable'
    ).length;
    const limitedPeople = personUtilizationData.filter((p) => {
      if (p.utilization_status === 'Unavailable') return false;
      const availability = Number(p.current_availability_percentage ?? 100);
      return Number.isFinite(availability) && availability > 0 && availability < 100;
    }).length;

    return {
      AVAILABLE: availablePeople,
      ASSIGNED: assignedPeople,
      UNAVAILABLE: unavailablePeople,
      LIMITED: limitedPeople,
    };
  }

  /** 视图 utilization_status → 客户端枚举的单一映射（2026-10-17 U01 收敛：
   *  判档真相在视图（相对可用率口径，迁移 069），消费方不得私设阈值） */
  private mapUtilizationStatus(viewStatus: string):
    'OVER_ALLOCATED' | 'FULLY_ALLOCATED' | 'PARTIALLY_ALLOCATED' | 'AVAILABLE' | 'UNAVAILABLE' {
    switch (viewStatus) {
      case 'Over-allocated': return 'OVER_ALLOCATED';
      case 'Fully-allocated': return 'FULLY_ALLOCATED';
      case 'Partially-allocated': return 'PARTIALLY_ALLOCATED';
      case 'Unavailable': return 'UNAVAILABLE';
      default: return 'AVAILABLE';
    }
  }

  private transformUtilizationData(raw: PersonUtilizationRow[]): TransformedUtilizationData[] {
    return raw.map((person) => {
      // nullish 而非 ||：显式 0 工时是真 0（EXP-B05 族，BR-F07）
      const totalAllocHours = person.total_allocation_percentage * (person.default_hours_per_day ?? 8) / 100.0;

      return {
        ...person,
        default_availability_percentage: person.current_availability_percentage,
        total_allocated_hours: totalAllocHours,
        available_hours: person.default_hours_per_day ?? 8,
        allocation_status: this.mapUtilizationStatus(person.utilization_status ?? 'Available'),
        project_names: '',
      };
    });
  }

  private transformUtilizationReportData(raw: Record<string, unknown>[]): UtilizationReportData['utilizationData'] {
    return raw.map((person) => {
      const totalAllocHours = (person.total_allocation_percentage as number) *
        ((person.default_hours_per_day as number | null) ?? 8) / 100.0;

      let allocationWarning: string | null = null;
      let displayAllocationPercentage = person.total_allocation_percentage as number;

      if ((person.total_allocation_percentage as number) > 300) {
        allocationWarning = 'extreme_overallocation';
        displayAllocationPercentage = 300;
      } else if ((person.total_allocation_percentage as number) > 200) {
        allocationWarning = 'severe_overallocation';
      } else if ((person.total_allocation_percentage as number) > 150) {
        allocationWarning = 'high_overallocation';
      }

      // U01 收敛(2026-10-17):私设阈值(>100/>=90/>=50)废除,判档跟视图单一真相
      // (相对可用率口径,迁移 069);UNDER_ALLOCATED 档随私设阈值一并退役。
      // 2026-11-22 修复：该查询不返回 utilization_status（视图状态按"今天"
      // 窗口计算，也不适用于任意报表窗口），此前每行都塌缩成 AVAILABLE。
      // 判档复用共享原语 utilizationTier——与 person_utilization_view 同构
      // （含"可用率 0 → Unavailable"前置分支与 100 严格大于语义），禁止
      // 在消费方手抄阈值（2026-11-22 复审 #4：手抄版漏掉 Unavailable）。
      const availability = Number(person.default_availability_percentage ?? 100);
      const windowTotal = Number(person.total_allocation_percentage ?? 0);
      const allocation_status = this.mapUtilizationStatus(utilizationTier(windowTotal, availability));

      return {
        person_id: person.person_id as string,
        person_name: person.person_name as string,
        person_email: person.person_email as string | undefined,
        worker_type: person.worker_type as string | undefined,
        default_availability_percentage: person.default_availability_percentage as number | undefined,
        default_hours_per_day: person.default_hours_per_day as number | undefined,
        primary_role_id: person.primary_role_id as string | undefined,
        primary_role_name: person.primary_role_name as string | undefined,
        location_name: person.location_name as string | undefined,
        total_allocation_percentage: person.total_allocation_percentage as number,
        project_count: person.project_count as number,
        project_names: (person.project_names as string) || '',
        total_allocated_hours: totalAllocHours,
        available_hours: (person.default_hours_per_day as number | null) ?? 8,
        allocation_status,
        allocation_warning: allocationWarning,
        display_allocation_percentage: displayAllocationPercentage,
      };
    });
  }

  /**
   * 容量时间线（2026-10-16 缺口①重写）。旧实现四宗罪：每月写死 22 天
   * （查 1 个工作日也回 176h）、可用率 `|| 100` 回退（显式 0% 被吞）、
   * 不查已批准覆盖（休假不扣减）、默认窗口写死 2023-01-01~2024-12-31。
   * 现复用 IP-03a 分段原语：月桶容量 = Σ 段容量% × 段真实工作日 × 日小时，
   * 覆盖重叠取最小（保守），0% 保真，窗口感知部分月。
   */
  async calculateCapacityTimeline(startDate?: string, endDate?: string): Promise<TimelineEntry[]> {
    // 默认窗口与客户端 utils/date.ts 对齐（IP-02e/U10）：本月 1 日 ~ 未来三个月末
    // （defaultPlanningWindow：角色缺口、仪表盘与这里共用同一个默认窗口，I28）
    const defaults = defaultPlanningWindow();
    const startISO = startDate ?? defaults.startDate;
    const endISO = endDate ?? defaults.endDate;

    const people = await this.db('people')
      .select('id', 'name', 'default_hours_per_day', 'default_availability_percentage')
      .where('is_active', true);

    const overridesByPerson = await fetchApprovedAvailabilityOverrides(
      this.db,
      people.map((p: Record<string, unknown>) => String(p.id)),
      startISO,
      endISO
    );

    const startD = new Date(`${startISO}T00:00:00`);
    const endD = new Date(`${endISO}T00:00:00`);
    const entries: TimelineEntry[] = [];

    const cursor = new Date(startD);
    cursor.setDate(1);
    while (cursor <= endD) {
      const monthStart = cursor.getTime() >= startD.getTime() ? new Date(cursor) : new Date(startD);
      const monthEnd0 = new Date(cursor.getFullYear(), cursor.getMonth() + 1, 0);
      const monthEnd = monthEnd0.getTime() <= endD.getTime() ? monthEnd0 : new Date(endD);

      let monthlyCapacity = 0;
      for (const person of people as Record<string, unknown>[]) {
        // nullish 而非 ||：显式 0 是真 0（缺口①的核心）；缺省走 schema 默认
        const dailyHours = (person.default_hours_per_day as number | null) ?? 8;
        const defaultPct = (person.default_availability_percentage as number | null) ?? 100;
        monthlyCapacity += segmentedWorkHours(
          { start: toISODateLocal(monthStart), end: toISODateLocal(monthEnd) },
          defaultPct,
          overridesByPerson.get(String(person.id)) ?? [],
          dailyHours
        );
      }

      entries.push({
        period: `${cursor.getFullYear()}-${String(cursor.getMonth() + 1).padStart(2, '0')}`,
        capacity: Math.round(monthlyCapacity)
      });
      cursor.setMonth(cursor.getMonth() + 1);
    }

    return entries;
  }

  /**
   * 项目级缺口（I28）= 还没分配给人的开放池需求。
   * - 窗口内有起止时间的：按与窗口相交的工作日折成工时；
   * - 没填时间的：没有工时，按人数（FTE）计入并单独返回给页面披露——不静默丢掉；
   * - 窗口内已有实名分配工时的项目记 UNDER_COVERED，否则记 UNASSIGNED。
   *
   * 旧规则（"实名占比低于 80% 才算缺口"，且用"全部时间的实名合计"比"未过去的需求数"）
   * 去掉：只要还有没分配的需求就是缺口。
   */
  private async projectGapsInWindow(
    scenarioId: string,
    window: { startDate: string; endDate: string }
  ): Promise<{ criticalProjectGaps: UnmetDemandProject[]; unscheduled: UnscheduledDemandSummary }> {
    const poolRows = await this.db('project_pool_demands as pmd')
      .join('projects as p', 'pmd.project_id', 'p.id')
      .where('pmd.status', 'open')
      .where('p.include_in_demand', 1)
      .select(
        'pmd.project_id',
        'p.name as project_name',
        'pmd.headcount',
        'pmd.start_date',
        'pmd.end_date',
        'p.aspiration_start',
        'p.aspiration_finish'
      );

    // 窗口内各项目的实名分配工时（用来区分 UNDER_COVERED / UNASSIGNED）
    const demandRows = await fetchDemandRowsInWindow(this.db, scenarioId, window);
    const namedHoursByProject = new Map<string, number>();
    for (const row of demandRows) {
      if (row.source_type === 'pool' || !row.start_date || !row.end_date) continue;
      const hours = demandHoursInWindow(
        row.allocation_percentage,
        row.start_date,
        row.end_date,
        window.startDate,
        window.endDate
      );
      namedHoursByProject.set(row.project_id, (namedHoursByProject.get(row.project_id) ?? 0) + hours);
    }

    const byProject = new Map<string, { name: string; openDemands: number; unassignedHours: number; unscheduledFte: number }>();
    const unscheduled: UnscheduledDemandSummary = { projects: 0, demands: 0, fte: 0 };
    const unscheduledProjects = new Set<string>();
    for (const row of poolRows as Array<Record<string, unknown>>) {
      const projectId = String(row.project_id);
      let acc = byProject.get(projectId);
      if (!acc) {
        acc = { name: String(row.project_name ?? ''), openDemands: 0, unassignedHours: 0, unscheduledFte: 0 };
        byProject.set(projectId, acc);
      }
      const headcount = Number(row.headcount) || 0;
      acc.openDemands += 1;

      const start = (row.start_date as string | null) ?? (row.aspiration_start as string | null);
      const end = (row.end_date as string | null) ?? (row.aspiration_finish as string | null);
      if (start && end) {
        acc.unassignedHours += demandHoursInWindow(headcount * 100, start, end, window.startDate, window.endDate);
      } else {
        acc.unscheduledFte += headcount;
        unscheduled.demands += 1;
        unscheduled.fte += headcount;
        unscheduledProjects.add(projectId);
      }
    }
    unscheduled.projects = unscheduledProjects.size;
    unscheduled.fte = round2(unscheduled.fte);

    const windowWorkdays = workdaysBetween(window.startDate, window.endDate);
    const windowFteHours = windowWorkdays * HOURS_PER_WORKDAY;
    const criticalProjectGaps: UnmetDemandProject[] = [...byProject.entries()]
      .filter(([, acc]) => acc.unassignedHours > 1e-6 || acc.unscheduledFte > 0)
      .map(([projectId, acc]) => ({
        project_id: projectId,
        project_name: acc.name,
        gap_type: (namedHoursByProject.get(projectId) ?? 0) > 0 ? 'UNDER_COVERED' as const : 'UNASSIGNED' as const,
        open_demands: acc.openDemands,
        unassigned_hours: round2(acc.unassignedHours),
        unscheduled_fte: round2(acc.unscheduledFte),
        // 窗口平均的未分配全职当量：已排期部分 = 工时 / (8 × 窗口工作日)，未排期部分就是人数
        unassigned_fte: round2(acc.unscheduledFte + (windowFteHours > 0 ? acc.unassignedHours / windowFteHours : 0)),
      }))
      .sort((a, b) => b.unassigned_fte - a.unassigned_fte || a.project_name.localeCompare(b.project_name));

    return { criticalProjectGaps, unscheduled };
  }

  /**
   * NOTE: this must stay synchronous and callers must NOT await its result —
   * a knex QueryBuilder is thenable, so awaiting a builder returned from an
   * async function executes the query and yields a row array (which then
   * crashes the next .where). The scenario type is therefore pre-fetched
   * separately via getScenarioType.
   */
  private applyScenarioFilter(
    query: Knex.QueryBuilder,
    scenarioId?: string,
    includeAllScenarios?: boolean,
    scenarioType?: string
  ): Knex.QueryBuilder {
    if (!scenarioId || includeAllScenarios) {
      return query;
    }

    // I01v 交付评审 N10：baseline 特例不能只依赖 scenarios 行存在——迁移不建
    // baseline 行（seeds/恢复库才有），此时 getScenarioType 返回 undefined，
    // 旧表轨道（scenario_id IS NULL）的行会被漏计。按 id 常量短路。
    if (scenarioType === 'baseline' || scenarioId === BASELINE_SCENARIO_ID) {
      return query.where(function (this: Knex.QueryBuilder) {
        this.whereNull('scenario_id').orWhere('scenario_id', scenarioId);
      });
    } else {
      return query.where('scenario_id', scenarioId);
    }
  }

  private async getScenarioType(scenarioId?: string): Promise<string | undefined> {
    if (!scenarioId) return undefined;
    const scenario = await this.db('scenarios').where('id', scenarioId).first();
    return scenario?.scenario_type;
  }

  private applyDateFilter(
    query: Knex.QueryBuilder,
    startDate?: string,
    endDate?: string
  ): Knex.QueryBuilder {
    if (startDate && endDate) {
      return query.where(function (this: Knex.QueryBuilder) {
        this.where('start_date', '<=', endDate).andWhere('end_date', '>=', startDate);
      });
    } else if (startDate) {
      return query.where('end_date', '>=', startDate);
    } else if (endDate) {
      return query.where('start_date', '<=', endDate);
    }
    return query;
  }

  private async aggregateDemandByProject(filters: DemandReportFilters) {
    const { startDate, endDate, scenarioId, includeAllScenarios } = filters;

    let query = this.db('project_demands_view')
      .select('project_id', 'project_name')
      .sum('demand_hours as total_hours')
      .groupBy('project_id', 'project_name')
      .orderBy('total_hours', 'desc');

    const scenarioType = await this.getScenarioType(scenarioId);
    query = this.applyScenarioFilter(query, scenarioId, includeAllScenarios, scenarioType);
    query = this.applyDateFilter(query, startDate, endDate);

    const results = await query;
    return results.map((project: Record<string, unknown>) => ({
      id: project.project_id as string,
      name: project.project_name as string,
      demand: (project.total_hours as number) || 0,
    }));
  }

  private async aggregateDemandByRole(filters: DemandReportFilters) {
    const { startDate, endDate, scenarioId, includeAllScenarios } = filters;

    let query = this.db('project_demands_view')
      .select('role_id', 'role_name')
      .sum('demand_hours as total_hours')
      .groupBy('role_id', 'role_name')
      .orderBy('total_hours', 'desc');

    const scenarioType = await this.getScenarioType(scenarioId);
    query = this.applyScenarioFilter(query, scenarioId, includeAllScenarios, scenarioType);
    query = this.applyDateFilter(query, startDate, endDate);

    const results = await query;
    return results.map((role: Record<string, unknown>) => ({
      role_name: role.role_name as string,
      total_hours: (role.total_hours as number) || 0,
    }));
  }

  private async aggregateDemandByProjectType(filters: DemandReportFilters) {
    const { startDate, endDate, scenarioId, includeAllScenarios } = filters;

    let query = this.db('project_demands_view')
      .select('project_type_id', 'project_type_name')
      .sum('demand_hours as total_hours')
      .groupBy('project_type_id', 'project_type_name')
      .orderBy('total_hours', 'desc');

    const scenarioType = await this.getScenarioType(scenarioId);
    query = this.applyScenarioFilter(query, scenarioId, includeAllScenarios, scenarioType);
    query = this.applyDateFilter(query, startDate, endDate);

    const results = await query;
    return results.map((type: Record<string, unknown>) => ({
      project_type_name: type.project_type_name as string,
      total_hours: (type.total_hours as number) || 0,
    }));
  }

  /**
   * 需求月度时间线：每条需求按"与当月的重叠天数"分摊后的工时。
   *
   * I27（2026-11-24）改口径。旧实现把与当月有重叠的需求的整段 demand_hours 全额计入当月——
   * 一条跨三个月的 300 小时需求在三个月里各记 300 小时。开发库实测（2026-10 ~ 2027-01）：
   * 旧口径 3131 / 5566 / 4842 / 103，分摊后 1316 / 2498 / 1971 / 103（同月产能约 2000~2200），
   * 前三个月被放大 2.2~2.5 倍，趋势图看上去像"需求远超产能"，实际只有 11 月略超。
   *
   * 分摊与视图里 demand_hours 同式：allocation% × 天数 × 5/7 × 8，天数取
   * [max(start, 月初, 窗口起点), min(end, 下月初, 窗口终点次日))。各月之和等于这些需求落在
   * 窗口内的总工时（视图的 julianday 差同样不含 +1，这里保持一致）。没有起止日期的需求行
   * 进不了任何月份（视图里它们的 demand_hours 也是空）。没给窗口时取数据自己的跨度。
   * 断言：tests/integration/api/report-monthly-timeline.test.ts。
   */
  private async generateDemandTimeline(filters: DemandReportFilters): Promise<DemandTimelineEntry[]> {
    const { scenarioId, includeAllScenarios } = filters;
    const scenarioType = await this.getScenarioType(scenarioId);

    let startISO = filters.startDate;
    let endISO = filters.endDate;
    if (!startISO || !endISO) {
      let boundsQuery = this.db('project_demands_view')
        .min('start_date as earliest')
        .max('end_date as latest')
        .whereNotNull('start_date')
        .whereNotNull('end_date');
      boundsQuery = this.applyScenarioFilter(boundsQuery, scenarioId, includeAllScenarios, scenarioType);
      const bounds = await boundsQuery.first();
      if (!bounds?.earliest || !bounds?.latest) return [];
      startISO = String(bounds.earliest);
      endISO = String(bounds.latest);
    }

    const start = new Date(startISO + 'T00:00:00');
    const end = new Date(endISO + 'T00:00:00');
    if (Number.isNaN(start.getTime()) || Number.isNaN(end.getTime()) || start > end) return [];

    const monthsDiff = (end.getFullYear() - start.getFullYear()) * 12 + (end.getMonth() - start.getMonth()) + 1;
    // 窗口终点按"含当天"理解：终点次日的零点是分摊的上界
    const windowEndExclusive = toISODateLocal(new Date(end.getFullYear(), end.getMonth(), end.getDate() + 1));
    const timeline: DemandTimelineEntry[] = [];

    for (let i = 0; i < monthsDiff; i += 1) {
      const currentYear = start.getFullYear() + Math.floor((start.getMonth() + i) / 12);
      const currentMonth = (start.getMonth() + i) % 12;
      // 本地零点构造（R05 教训：toISOString 会把本地零点倒退一天——月桶边界错位）
      const monthStart = toISODateLocal(new Date(currentYear, currentMonth, 1));
      const nextMonthStart = toISODateLocal(new Date(currentYear, currentMonth + 1, 1));
      const lowerCap = startISO && startISO > monthStart ? startISO : monthStart;
      const upperCap = windowEndExclusive < nextMonthStart ? windowEndExclusive : nextMonthStart;

      let monthQuery = this.db('project_demands_view').select(
        this.db.raw(
          'COALESCE(SUM(allocation_percentage / 100.0 * MAX(0, julianday(CASE WHEN end_date < ? THEN end_date ELSE ? END) - julianday(CASE WHEN start_date > ? THEN start_date ELSE ? END)) * (5.0 / 7.0) * 8.0), 0) as total_hours',
          [upperCap, upperCap, lowerCap, lowerCap]
        )
      )
        .whereNotNull('start_date')
        .whereNotNull('end_date')
        .where('start_date', '<', upperCap)
        .andWhere('end_date', '>=', lowerCap);
      monthQuery = this.applyScenarioFilter(monthQuery, scenarioId, includeAllScenarios, scenarioType);

      // .select(raw) 链在根 tsconfig 与生产 tsconfig 下 first() 推导出的行类型不同（后者落在
      // 查询构造器上）——显式标注行类型，两套配置都通过；运行时不变。
      const monthData = (await monthQuery.first()) as unknown as { total_hours?: number | string | null } | undefined;
      timeline.push({
        month: `${currentYear}-${String(currentMonth + 1).padStart(2, '0')}`,
        total_hours: Math.round(Number(monthData?.total_hours) || 0),
      });
    }

    return timeline;
  }

  private async countDistinctProjects(filters: DemandReportFilters): Promise<number> {
    const { scenarioId, includeAllScenarios } = filters;

    let query = this.db('project_demands_view').countDistinct('project_id as count');
    const scenarioType = await this.getScenarioType(scenarioId);
    query = this.applyScenarioFilter(query, scenarioId, includeAllScenarios, scenarioType);

    const result = await query.first();
    return (result?.count as number) || 0;
  }

  private async countDistinctRoles(filters: DemandReportFilters): Promise<number> {
    const { scenarioId, includeAllScenarios } = filters;

    let query = this.db('project_demands_view').countDistinct('role_id as count');
    const scenarioType = await this.getScenarioType(scenarioId);
    query = this.applyScenarioFilter(query, scenarioId, includeAllScenarios, scenarioType);

    const result = await query.first();
    return (result?.count as number) || 0;
  }
}
