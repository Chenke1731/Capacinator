import type { Knex } from 'knex';
import { workdaysBetween, HOURS_PER_WORKDAY } from '../calc/workCalendar.js';
import { demandHoursWithin } from '../calc/demandHours.js';
import type { ProjectDemandsData, DemandWithFte, PhaseWithDemands } from './types.js';

/**
 * 项目需求明细的计算（项目详情页）。
 *
 * 2026-11-25（I32）：无界面调用方的汇总 / 预测 / 缺口 / what-if 推演方法连同它们的
 * 私有辅助一并删除——三个接口已从路由退役，推演接口只返回 501 占位。删除后
 * project_demands_view.demand_hours（日历日 × 5/7）在本服务里不再被读取；报表侧只剩
 * 一个取回即覆盖的 select *（值不再外发）。该视图列已由迁移 081 删除。
 */
export class DemandCalculationService {
  constructor(private db: Knex) {}

  /**
   * Get demands for a specific project with phase grouping
   */
  async getProjectDemands(projectId: string): Promise<ProjectDemandsData | null> {
    // Get project details
    const project = await this.db('projects')
      .join('project_types', 'projects.project_type_id', 'project_types.id')
      .where('projects.id', projectId)
      .select('projects.*', 'project_types.name as project_type_name')
      .first();

    if (!project) {
      return null;
    }

    // Get demands from view
    const demands = await this.db('project_demands_view')
      .join('project_phases', 'project_demands_view.phase_id', 'project_phases.id')
      .join('roles', 'project_demands_view.role_id', 'roles.id')
      .where('project_demands_view.project_id', projectId)
      .select(
        'project_demands_view.*',
        'project_phases.name as phase_name',
        'project_phases.order_index as phase_order',
        'roles.name as role_name'
      )
      .orderBy('project_demands_view.start_date', 'project_phases.order_index', 'roles.name');

    // Calculate FTE for each demand
    const demandsWithFte: DemandWithFte[] = demands.map((demand: Record<string, unknown>) => {
      // I36：视图列 demand_hours 是"日历日 × 5/7（结束日不计）"；这里改走共享原语——
      // 真实工作日（含两端、只剔除周末）× 8，与报表 / 角色缺口同一口径
      const demandHours = demandHoursWithin({
        allocation_percentage: Number(demand.allocation_percentage) || 0,
        start_date: (demand.start_date as string) ?? null,
        end_date: (demand.end_date as string) ?? null,
      });
      return {
        ...demand,
        project_id: demand.project_id as string,
        role_id: demand.role_id as string,
        phase_id: demand.phase_id as string,
        demand_hours: Math.round(demandHours),
        start_date: demand.start_date as string,
        end_date: demand.end_date as string,
        phase_name: demand.phase_name as string,
        phase_order: demand.phase_order as number,
        role_name: demand.role_name as string,
        is_override: demand.is_override as boolean,
        demand_fte: this.calculateFte(
          demandHours,
          demand.start_date as string,
          demand.end_date as string
        ),
      };
    });

    // Group by phase
    const phaseMap = new Map<string, PhaseWithDemands>();
    demandsWithFte.forEach((demand) => {
      if (!phaseMap.has(demand.phase_id!)) {
        phaseMap.set(demand.phase_id!, {
          phase_id: demand.phase_id!,
          phase_name: demand.phase_name!,
          phase_order: demand.phase_order!,
          start_date: demand.start_date,
          end_date: demand.end_date,
          demands: [],
          total_hours: 0,
          total_fte: 0,
        });
      }

      const phase = phaseMap.get(demand.phase_id!)!;
      phase.demands.push(demand);
      phase.total_hours += demand.demand_hours;
      phase.total_fte += demand.demand_fte;
    });

    const phases = Array.from(phaseMap.values()).sort((a, b) => a.phase_order - b.phase_order);

    return {
      project,
      phases,
      demands: demandsWithFte,
      summary: {
        total_phases: phases.length,
        total_demands: demandsWithFte.length,
        total_hours: demandsWithFte.reduce((sum, d) => sum + d.demand_hours, 0),
        total_fte: demandsWithFte.reduce((sum, d) => sum + d.demand_fte, 0),
        override_count: demandsWithFte.filter((d) => d.is_override).length,
        roles_needed: new Set(demandsWithFte.map((d) => d.role_id)).size,
      },
    };
  }

  // ============================================================================
  // Shared Calculation Utilities
  // ============================================================================

  /**
   * Calculate FTE from hours and date range
   * I36：与 workCalendar 同口径——真实工作日（含两端、只剔除周末）× 8；
   * 旧实现是 日历天 × 5/7 的近似，和工时本身对不上（50% 的投入会算出 0.47~0.54）
   */
  calculateFte(hours: number, startDate: string, endDate: string): number {
    const totalAvailableHours = workdaysBetween(startDate, endDate) * HOURS_PER_WORKDAY;
    return totalAvailableHours > 0 ? hours / totalAvailableHours : 0;
  }
}
