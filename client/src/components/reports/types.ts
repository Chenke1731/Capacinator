export interface PersonUtilizationData {
  id: string;
  name: string;
  role: string;
  role_id?: string | null;
  utilization: number;
  availableHours: number;
  projectCount: number;
  projects: string;
}
