/**
 * Shared types for report services
 */
import type { RoleGapRow } from '../calc/roleGaps.js';

// ============================================================================
// Filter Types
// ============================================================================

export interface DateRangeFilter {
  startDate?: string;
  endDate?: string;
}

export interface DemandReportFilters extends DateRangeFilter {
  scenarioId?: string;
  includeAllScenarios?: boolean;
}

export interface ProjectReportFilters {
  status?: string;
  priority?: string;
  projectType?: string;
  location?: string;
}

export interface DemandSummaryFilters extends DateRangeFilter {
  locationId?: string;
  projectTypeId?: string;
}

// ============================================================================
// Dashboard Types
// ============================================================================

export interface DashboardStats {
  summary: {
    projects: number;
    people: number;
    roles: number;
  };
  projectHealth: Record<string, number>;
  /** 各状态的角色个数；状态由 calc/roleGaps.ts 判定（看最缺的那个月） */
  capacityGaps: {
    GAP: number;
    TIGHT: number;
    OK: number;
  };
  /** I28：capacityGaps 统计的日期范围（默认规划窗口：本月 1 日 ~ 未来三个月末） */
  capacity_window: {
    startDate: string;
    endDate: string;
  };
  /** I28：没填起止时间的需求（全职当量合计）——不进缺口的工时，界面必须显示出来 */
  capacity_unscheduled_fte: number;
  utilization: Record<string, number>;
  /** I02g：排期逾期计数使用的参考日（已钳制到今天） */
  overdue_reference_date: string;
  availability: {
    AVAILABLE: number;
    ASSIGNED: number;
    /** I02d：可用率 0（视图 Unavailable） */
    UNAVAILABLE: number;
    /** I02d：0<可用率<100（与 AVAILABLE/ASSIGNED 正交） */
    LIMITED: number;
  };
  /** Items in 设计中 whose design deadline is due or overdue */
  design_watch: Array<{
    project_id: string;
    project_name: string;
    design_deadline: string;
    rough_design_pm: number | null;
    days_remaining: number;
    overdue: boolean;
    due_soon: boolean;
  }>;
  /** Count of lifecycle-tracked items per state (standing items excluded) */
  lifecycle_summary: Record<string, number>;
}

// ============================================================================
// Capacity Report Types
// ============================================================================

export interface RoleCapacityData {
  id: string;
  role: string;
  /** 以下都是所选日期内的工时（I28 起；此前是"小时 / 天"） */
  capacity: number;
  utilized: number;
  available: number;
  /** 按月分别取、不抵消的缺口 / 富余（与缺口分析页同一个数） */
  shortage_hours: number;
  surplus_hours: number;
  /** 最缺的月份（'YYYY-MM'），没有缺口为 null */
  peak_shortage_month: string | null;
  people_count: number;
  status: 'GAP' | 'TIGHT' | 'OK';
}

export interface PersonUtilizationRow {
  person_id: string;
  person_name: string;
  person_email?: string;
  worker_type?: string;
  primary_role_id?: string;
  primary_role_name?: string;
  location_name?: string;
  default_availability_percentage?: number;
  default_hours_per_day?: number;
  total_allocation_percentage: number;
  current_availability_percentage?: number;
  utilization_status?: string;
  project_count?: number;
  project_names?: string;
}

export interface TimelineEntry {
  period: string;
  capacity?: number;
  month?: string;
  total_hours?: number;
}

export interface CapacityReportData {
  capacityGaps: RoleGapRow[];
  byRole: RoleCapacityData[];
  personUtilization: PersonUtilizationRow[];
  utilizationData: TransformedUtilizationData[];
  projectDemands: ProjectDemandRow[];
  timeline: TimelineEntry[];
  /** I28：本次响应实际统计的日期范围（只给一个日期时整体回默认规划窗口） */
  window: {
    startDate: string;
    endDate: string;
  };
  summary: {
    totalGaps: number;
    totalTight: number;
    /** I28：各角色各月缺口 / 富余之和（不抵消），所选日期内的小时 */
    totalGapHours: number;
    unutilizedHours: number;
    /** 没填起止时间的需求（全职当量合计，实名 + 开放池）——不进工时，界面必须显示出来 */
    unscheduled_demand_fte: number;
    overAllocated: number;
    underAllocated: number;
  };
}

export interface TransformedUtilizationData extends PersonUtilizationRow {
  total_allocated_hours: number;
  available_hours: number;
  allocation_status: 'OVER_ALLOCATED' | 'FULLY_ALLOCATED' | 'PARTIALLY_ALLOCATED' | 'AVAILABLE' | 'UNAVAILABLE';
}

export interface ProjectDemandRow {
  project_id: string;
  role_id: string;
  demand_hours: number;
  start_date: string;
  end_date: string;
  project_name?: string;
  role_name?: string;
}

// ============================================================================
// Utilization Report Types
// ============================================================================

export interface UtilizationReportData {
  utilizationData: UtilizationPersonData[];
  overutilized: UtilizationPersonData[];
  underutilized: UtilizationPersonData[];
  summary: {
    peopleOverutilized: number;
    peopleUnderutilized: number;
    averageUtilization: number;
    peakUtilization: number;
  };
  healthSummary: {
    healthy: number;
    warning: number;
    critical: number;
  };
}

export interface UtilizationPersonData {
  person_id: string;
  person_name: string;
  person_email?: string;
  worker_type?: string;
  default_availability_percentage?: number;
  default_hours_per_day?: number;
  primary_role_id?: string;
  primary_role_name?: string;
  location_name?: string;
  total_allocation_percentage: number;
  project_count: number;
  project_names: string;
  total_allocated_hours: number;
  available_hours: number;
  allocation_status: string;
  allocation_warning?: string | null;
  display_allocation_percentage?: number;
}

// ============================================================================
// Demand Report Types
// ============================================================================

export interface DemandReportData {
  demandData: DemandDataRow[];
  byProject: ProjectDemandSummary[];
  by_role: RoleDemandSummary[];
  by_project_type: ProjectTypeDemandSummary[];
  timeline: DemandTimelineEntry[];
  summary: {
    total_hours: number;
    total_projects: number;
    roles_with_demand: number;
  };
}

export interface DemandDataRow {
  project_id: string;
  role_id: string;
  demand_hours: number;
  start_date: string;
  end_date: string;
  scenario_id?: string | null;
  project_name?: string;
  role_name?: string;
  project_type_id?: string;
  project_type_name?: string;
}

export interface ProjectDemandSummary {
  id: string;
  name: string;
  demand: number;
}

export interface RoleDemandSummary {
  role_name: string;
  total_hours: number;
}

export interface ProjectTypeDemandSummary {
  project_type_name: string;
  total_hours: number;
}

export interface DemandTimelineEntry {
  month: string;
  /** 当月需求工时：每条需求按与当月的重叠天数分摊（I27，2026-11-24） */
  total_hours: number;
}

/** 按月总缺口（I27）：需求 − 产能，两条都是真实计算；gap_hours > 0 表示需求超过产能。 */
export interface GapTimelineEntry {
  period: string;
  demand_hours: number;
  capacity_hours: number;
  gap_hours: number;
}

// ============================================================================
// Gaps Analysis Types
// ============================================================================

/** 没填起止时间的开放需求（不进任何窗口的工时，页面必须显示出来） */
export interface UnscheduledDemandSummary {
  projects: number;
  demands: number;
  fte: number;
}

export interface GapsAnalysisData {
  /** 各角色在所选日期范围内的产能 / 需求 / 缺口（calc/roleGaps.ts） */
  capacityGaps: RoleGapRow[];
  projectHealth: ProjectHealthRow[];
  criticalRoleGaps: RoleGapRow[];
  criticalProjectGaps: UnmetDemandProject[];
  timeline: GapTimelineEntry[];
  summary: {
    /** Σ 各角色各月缺口（不抵消），小时 */
    totalGapHours: number;
    projectsWithGaps: number;
    /** 状态为 GAP 的角色数 */
    rolesWithGaps: number;
    /** Σ 各角色各月富余（不抵消），小时 */
    unutilizedHours: number;
    /** 没填起止时间的需求（全职当量合计，实名 + 开放池）；与仪表盘、产能页同一个数 */
    unscheduled_demand_fte: number;
    /** 其中还没分配给人的开放需求的明细（给页面的说明行用） */
    unscheduled: UnscheduledDemandSummary;
    window: {
      startDate: string;
      endDate: string;
    };
  };
}

export interface ProjectHealthRow {
  project_id: string;
  project_name?: string;
  total_allocation_percentage?: number;
  allocation_health?: string;
  health_status?: string;
  priority?: number;
}

/** 项目级缺口（I28）：还没分配给人的开放池需求 */
export interface UnmetDemandProject {
  project_id: string;
  project_name: string;
  /** 窗口内已有实名分配 → UNDER_COVERED；只有开放需求 → UNASSIGNED */
  gap_type: 'UNASSIGNED' | 'UNDER_COVERED';
  /** 开放需求数 */
  open_demands: number;
  /** 窗口内有起止时间的开放需求折成的工时 */
  unassigned_hours: number;
  /** 没填起止时间的开放需求（人数合计） */
  unscheduled_fte: number;
  /** 窗口平均的未分配全职当量 = 已排期工时 / (8 × 窗口工作日) + 未排期人数 */
  unassigned_fte: number;
}

// ============================================================================
// Timeline Report Types
// ============================================================================

export interface TimelineReportData {
  projects: TimelineProject[];
  phases: TimelinePhase[];
}

export interface TimelineProject {
  id: string;
  name: string;
  aspiration_start: string;
  aspiration_finish: string;
  priority?: number;
  project_type?: string;
  owner_name?: string;
}

export interface TimelinePhase {
  id: string;
  project_id: string;
  phase_id: string;
  start_date: string;
  end_date: string;
  project_name?: string;
  phase_name?: string;
}

// ============================================================================
// Project Report Types
// ============================================================================

export interface ProjectReportData {
  projects: ProjectHealthRow[];
  summary: {
    byStatus: Record<string, number>;
    byPriority: Record<string, number>;
  };
}
