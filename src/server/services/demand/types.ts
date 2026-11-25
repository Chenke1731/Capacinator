/**
 * Types for the project demand detail service.
 *
 * 2026-11-25（I32）：汇总 / 预测 / 缺口 / what-if 的响应类型随对应方法一并删除；
 * 只剩项目详情用到的四组。
 */

export interface ProjectDemandsData {
  project: ProjectDetail;
  phases: PhaseWithDemands[];
  demands: DemandWithFte[];
  summary: {
    total_phases: number;
    total_demands: number;
    total_hours: number;
    total_fte: number;
    override_count: number;
    roles_needed: number;
  };
}

export interface ProjectDetail {
  id: string;
  name: string;
  project_type_name?: string;
  [key: string]: unknown;
}

export interface PhaseWithDemands {
  phase_id: string;
  phase_name: string;
  phase_order: number;
  start_date: string;
  end_date: string;
  demands: DemandWithFte[];
  total_hours: number;
  total_fte: number;
}

export interface DemandWithFte {
  id?: string;
  project_id: string;
  role_id: string;
  phase_id?: string;
  demand_hours: number;
  demand_fte: number;
  start_date: string;
  end_date: string;
  is_override?: boolean;
  phase_name?: string;
  phase_order?: number;
  role_name?: string;
}
