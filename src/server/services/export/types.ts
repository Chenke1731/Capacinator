/**
 * Types for export formatting service
 */

export type ReportType = 'capacity' | 'utilization' | 'demand' | 'gaps';

export type CsvCellValue = string | number | boolean | null | undefined;

/**
 * Capacity report data for export
 */
export interface ExportCapacityData {
  totalCapacity: number;
  utilizedCapacity: number;
  availableCapacity: number;
  byRole: ExportRoleCapacity[];
}

export interface ExportRoleCapacity {
  role: string;
  capacity: number;
  utilized: number;
  gap_fte?: number;
}

/**
 * Utilization report data for export
 */
export interface ExportUtilizationData {
  peopleUtilization: ExportPersonUtilization[];
  averageUtilization: number;
}

export interface ExportPersonUtilization {
  id: string;
  name: string;
  role: string;
  utilization: number;
}

/**
 * Demand report data for export
 */
export interface ExportDemandData {
  totalDemand: number;
  byProjectType: ExportProjectTypeDemand[];
}

export interface ExportProjectTypeDemand {
  type: string;
  demand: number;
}

/**
 * Gaps report data for export
 */
export interface ExportGapsData {
  /** Σ 各角色各月缺口（不抵消），所选日期范围内的小时（I28 起；此前是 FTE × 40 的"每周"小时） */
  totalGap: number;
  unutilizedHours?: number;
  /** 实际统计的日期范围（没传筛选时是默认规划窗口） */
  window?: { startDate: string; endDate: string };
  gapsByRole: ExportRoleGap[];
}

export interface ExportRoleGap {
  roleId: string;
  roleName: string;
  /** 所选日期内的小时 */
  demand: number;
  capacity: number;
  /** 各月缺口之和（不抵消），不小于 0 */
  gap: number;
  peakShortageMonth?: string | null;
  status?: 'GAP' | 'TIGHT' | 'OK';
}
