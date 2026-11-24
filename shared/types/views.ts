/**
 * View types shared between frontend and backend
 * These represent computed/aggregated data views
 */

/**
 * Project demand calculation view
 */
export interface ProjectDemand {
  project_id: string;
  phase_id?: string;
  role_id: string;
  start_date: string;
  end_date: string;
  demand_hours: number;
  is_override: boolean;

  // Calculated fields
  demand_fte?: number;

  // Relations (populated when joined)
  project_name?: string;
  phase_name?: string;
  role_name?: string;
}

/**
 * Allocation status classifications
 */
export type AllocationStatus =
  | 'OVER_ALLOCATED'
  | 'FULLY_ALLOCATED'
  | 'PARTIALLY_ALLOCATED'
  | 'UNDER_ALLOCATED';

/**
 * Person utilization view - shows current allocation status
 */
export interface PersonUtilization {
  person_id: string;
  person_name: string;
  supervisor_id?: string;
  supervisor_name?: string;
  total_allocation: number;
  project_count: number;
  projects?: string;
  default_availability_percentage: number;
  default_hours_per_day: number;
  current_availability_percentage: number;
  allocation_status: AllocationStatus;
}

/**
 * Capacity gap status classifications
 */
export type CapacityGapStatus = 'GAP' | 'TIGHT' | 'OK';

/**
 * 角色在一段日期内的产能 / 需求 / 缺口（I28，2026-11-24 起按日期范围统计）。
 * 与 src/server/services/calc/roleGaps.ts 的 RoleGapRow 同形：工时都是窗口内的；
 * 缺口与富余按 角色 × 月 分别取、不抵消；状态看最缺的那个月。
 */
export interface CapacityGap {
  role_id: string;
  role_name: string;
  people_count: number;
  window_start: string;
  window_end: string;
  total_demand_hours: number;
  total_capacity_hours: number;
  shortage_hours: number;
  surplus_hours: number;
  /** 窗口平均全职当量 = 工时 / (8 × 窗口工作日) */
  total_demand_fte: number;
  total_capacity_fte: number;
  peak_shortage_month: string | null;
  peak_shortage_hours: number;
  peak_shortage_fte: number;
  peak_shortage_pct: number;
  /** 没填起止时间的需求（全职当量合计）——不进工时，界面必须显示出来 */
  unscheduled_demand_fte: number;
  people_with_reduced_availability: number;
  status: CapacityGapStatus;
}

/**
 * Project health status classifications
 */
export type ProjectHealthStatus =
  | 'PLANNING'
  | 'NOT_STARTED'
  | 'OVERDUE'
  | 'NO_RESOURCES'
  | 'NO_TIMELINE'
  | 'ACTIVE';

/**
 * Project health view - shows project readiness status
 */
export interface ProjectHealth {
  project_id: string;
  project_name: string;
  project_type_id: string;
  project_type: string;
  location_id: string;
  location: string;
  priority: number;
  aspiration_start?: string;
  aspiration_finish?: string;
  owner_id?: string;
  owner_name?: string;
  phase_count: number;
  people_assigned: number;
  planner_count: number;
  primary_planner_name?: string;
  health_status: ProjectHealthStatus;
}
