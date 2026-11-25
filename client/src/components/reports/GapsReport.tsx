import React from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { UserPlus, ExternalLink, Users, Briefcase, ClipboardList, AlertTriangle } from 'lucide-react';
import { BarChart, Bar, LineChart, Line, XAxis, YAxis, CartesianGrid, Tooltip, Legend, ReferenceLine, ResponsiveContainer } from 'recharts';
import { ReportSummaryCard, ReportEmptyState } from './index';
import { getChartColor, CHART_AXIS_CONFIG, horizontalBarHeight, truncateCategory } from './chartConfig';

/** I28：所选日期内的工时；缺口 / 富余按 角色 × 月 分别取、不抵消（算法在服务端 calc/roleGaps.ts） */
interface RoleGap {
  role_id: string;
  roleName: string;
  /** 各月缺口之和，> 0 表示有缺口 */
  gap: number;
  /** 各月富余之和 */
  surplus: number;
  /** 最缺的月份（已格式化），没有缺口为 null */
  peakMonth: string | null;
  /** 没填起止时间的需求（FTE）——不进工时，清单里单独标出来 */
  unscheduledFte: number;
}

/** I28：还没分配给人的开放需求（项目级），单位 FTE */
interface GapByProject {
  project_id: string;
  project_name: string;
  unassigned_fte: number;
  unscheduled_fte: number;
}

/** I27：按月的真实数据——需求（分摊口径）、产能、缺口（= 需求 − 产能，> 0 为缺口）。 */
interface GapTrendData {
  period: string;
  demand: number;
  capacity: number;
  gap: number;
}

interface GapsReportData {
  summary?: {
    projectsWithGaps?: number;
    unutilizedHours?: number;
    /** 没填时间的开放需求明细（说明行用） */
    unscheduled?: { projects: number; demands: number; fte: number };
  };
  projectHealth?: Array<{ project_id: string; project_name: string }>;
  gapsByRole?: RoleGap[];
  gapsByProject?: GapByProject[];
  gapTrend?: GapTrendData[];
  totalGap: number;
  criticalRolesCount: number;
}

interface ReportFilters {
  startDate?: string;
  endDate?: string;
  projectTypeId?: string;
  locationId?: string;
  roleId?: string;
}

interface GapsReportProps {
  data: GapsReportData | null;
  filters: ReportFilters;
  CustomTooltip: React.FC<{ active?: boolean; payload?: Array<{ name: string; value: number; color: string }>; label?: string }>;
}

export const GapsReport: React.FC<GapsReportProps> = ({
  data,
  filters,
  CustomTooltip
}) => {
  const { t } = useTranslation();

  if (!data) return <div className="loading">{t('reports:loaders.gaps')}</div>;

  // I28：工时缺口与未分配需求的项目都为 0 才算"没有缺口"
  const hasNoGaps = data.totalGap === 0 && (data.summary?.projectsWithGaps || 0) === 0;
  const unscheduled = data.summary?.unscheduled;
  const projectsWithGaps = data.gapsByProject || [];

  return (
    <div className="report-content">
      <div className="report-summary">
        <ReportSummaryCard
          title={t('reports:gaps.summary.totalGapHours')}
          metric={data.totalGap || 0}
          unit={t('reports:units.hours')}
          metricType="danger"
          actionLink={data.totalGap > 0 ? {
            to: `/people?action=hire&from=gaps-report&gap=${data.totalGap}&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`,
            icon: UserPlus,
            text: t('reports:actions.addPeople')
          } : undefined}
        />
        <ReportSummaryCard
          title={t('reports:gaps.summary.projectsWithGaps')}
          metric={data.summary?.projectsWithGaps || 0}
          actionLink={{
            to: `/projects?from=demand-report&action=view-high-demand&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`,
            icon: ExternalLink,
            text: t('reports:actions.viewProjects')
          }}
        />
        <ReportSummaryCard
          title={t('reports:gaps.summary.rolesWithGaps')}
          metric={data.criticalRolesCount || 0}
          actionLink={data.criticalRolesCount > 0 ? {
            to: `/roles?from=gaps-report&action=address-gaps&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`,
            icon: Users,
            text: t('reports:actions.viewRoles')
          } : undefined}
        />
        <ReportSummaryCard
          title={t('reports:gaps.summary.unutilizedHours')}
          metric={Math.round(data.summary?.unutilizedHours || 0)}
          unit={t('reports:units.hours')}
        />
      </div>

      {/* I28：说清卡片怎么读——按角色、按月分别算，不让别的角色或别的月份的富余抵消缺口；
          下方的趋势线则是所有角色合计，两者回答的不是同一个问题 */}
      <p className="chart-subtitle report-inline-note">{t('reports:gaps.basisNote')}</p>
      {/* 没填时间的开放需求不进工时——必须说出来，不能让它在页面上消失 */}
      {unscheduled && unscheduled.demands > 0 && (
        <p className="chart-subtitle report-inline-note" role="note">
          {t('reports:gaps.unscheduledNote', {
            projects: unscheduled.projects,
            demands: unscheduled.demands,
            fte: unscheduled.fte
          })}
        </p>
      )}

      {hasNoGaps && (
        <ReportEmptyState
          icon={AlertTriangle}
          title={t('reports:gaps.empty.title')}
          description={t('reports:gaps.empty.description')}
        />
      )}

      <div className="charts-grid charts-grid--trend-row">
        <div className="chart-container">
          <h3>{t('reports:gaps.charts.byProject')}</h3>
          {/* I28：这张图原来画的是"所有项目的投入比例合计"——不看日期，项目名挤成一团，
              和上方的"存在缺口项目数"没有关系。现在画还没分配给人的开放需求（FTE），
              和卡片数是同一批项目；横向条形图让项目名不用旋转也能读 */}
          {projectsWithGaps.length === 0 ? (
            <div className="requirements-empty" role="note">{t('reports:gaps.charts.noProjectGaps')}</div>
          ) : (
          <ResponsiveContainer width="100%" height={horizontalBarHeight(projectsWithGaps.length)}>
            <BarChart data={projectsWithGaps} layout="vertical" margin={{ top: 4, right: 24, bottom: 0, left: 8 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" horizontal={false} />
              <XAxis type="number" />
              <YAxis type="category" dataKey="project_name" width={180} tick={{ fontSize: 12 }} tickFormatter={(value) => truncateCategory(value)} />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="unassigned_fte" name={t('reports:gaps.series.unassigned')} fill={getChartColor('gaps', 0)} />
            </BarChart>
          </ResponsiveContainer>
          )}
          <p className="chart-subtitle">{t('reports:gaps.charts.byProjectHint')}</p>
        </div>

        <div className="chart-container">
          <h3>{t('reports:gaps.charts.byRole')}</h3>
          <ResponsiveContainer width="100%" height={300}>
            <BarChart data={data.gapsByRole || []}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
              <XAxis
                dataKey="roleName"
                {...CHART_AXIS_CONFIG.angled}
              />
              <YAxis />
              <Tooltip content={<CustomTooltip />} />
              <Bar dataKey="gap" name={t('reports:series.gap')} fill={getChartColor('gaps', 1)} />
            </BarChart>
          </ResponsiveContainer>
          {/* I28：各角色在所选日期内各月缺口之和，不让别的月份的富余抵消 */}
          <p className="chart-subtitle">{t('reports:gaps.charts.byRoleHint')}</p>
        </div>

        <div className="chart-container chart-trend">
          <h3>{t('reports:gaps.charts.trend')}</h3>
          {/* I27：三条真实月度线（需求 / 产能 / 缺口），零线之上 = 需求超过产能。
              此前是拿当前总缺口乘 0.8 / 0.5 编的两个点；没有时间数据时明确不可生成。 */}
          {(!data.gapTrend || data.gapTrend.length === 0) ? (
            <div className="requirements-empty" role="note">{t('reports:gaps.charts.noTrend')}</div>
          ) : (
          <ResponsiveContainer width="100%" height={320}>
            <LineChart data={data.gapTrend} margin={{ top: 8, right: 16, bottom: 0, left: 0 }}>
              <CartesianGrid strokeDasharray="3 3" stroke="var(--border-color)" />
              <XAxis dataKey="period" {...CHART_AXIS_CONFIG.standard} />
              <YAxis {...CHART_AXIS_CONFIG.standard} />
              <Tooltip content={<CustomTooltip />} />
              <Legend />
              <ReferenceLine y={0} stroke="var(--text-tertiary)" strokeDasharray="4 4" />
              <Line type="monotone" dataKey="demand" name={t('reports:gaps.series.demand')} stroke={getChartColor('gaps', 3)} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
              <Line type="monotone" dataKey="capacity" name={t('reports:gaps.series.capacity')} stroke={getChartColor('gaps', 2)} strokeWidth={2} dot={{ r: 3 }} isAnimationActive={false} />
              <Line type="monotone" dataKey="gap" name={t('reports:gaps.series.gap')} stroke={getChartColor('gaps', 0)} strokeWidth={2} strokeOpacity={0.5} dot={{ r: 3 }} isAnimationActive={false} />
            </LineChart>
          </ResponsiveContainer>
          )}
          {/* 图注可见：看图的人要能自己判断"缺口线在零线以下"是什么意思 */}
          {data.gapTrend && data.gapTrend.length > 0 && (
            <p className="chart-subtitle">{t('reports:gaps.charts.trendHint')}</p>
          )}
        </div>
      </div>

      {/* Full-width actionable sections */}
      <div className="actionable-sections">
        <div className="actionable-table-container">
          <h3>{t('reports:gaps.actionable.projects')}</h3>
          {/* I28：这里原先列的是"全部时间的投入比例不足 40% / 超过 80% 的项目"——不看日期，
              和上方"存在缺口项目数"卡片、项目缺口图是两批项目。现在与它们同源：
              有还没分配给人的开放需求的项目 */}
          <div className="actionable-table">
            <div className="table-section">
              <h4>{t('reports:gaps.actionable.openDemandProjects')}</h4>
              {projectsWithGaps.length === 0 ? (
                <div className="requirements-empty" role="note">{t('reports:gaps.charts.noProjectGaps')}</div>
              ) : (
              <div className="actionable-items-grid">
                {projectsWithGaps.map((project) => (
                  <div key={project.project_id} className="actionable-item danger">
                    <div className="item-info">
                      <strong>{project.project_name}</strong>
                      <span className="item-detail">
                        {project.unscheduled_fte >= project.unassigned_fte
                          ? t('reports:gaps.projectGapUndated', { fte: project.unscheduled_fte })
                          : project.unscheduled_fte > 0
                            ? t('reports:gaps.projectGapMixed', { fte: project.unassigned_fte, unscheduled: project.unscheduled_fte })
                            : t('reports:gaps.projectGapScheduled', { fte: project.unassigned_fte })}
                      </span>
                    </div>
                    <div className="item-actions">
                      <Link to={`/projects/${project.project_id}?from=gaps-report&action=address-gap&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`} className="btn btn-sm btn-outline">
                        <Briefcase size={14} /> {t('reports:actions.viewProject')}
                      </Link>
                      <Link to={`/assignments?project=${encodeURIComponent(project.project_name)}&action=add-resources&from=gaps-report&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`} className="btn btn-sm btn-danger">
                        <ClipboardList size={14} /> {t('reports:actions.addResources')}
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
              )}
            </div>
          </div>
        </div>

        <div className="actionable-table-container">
          <h3>{t('reports:gaps.actionable.roles')}</h3>
          <div className="actionable-table">
            <div className="table-section">
              <h4>{t('reports:gaps.actionable.criticalRoles')}</h4>
              <div className="actionable-items-grid">
                {(data.gapsByRole || [])
                  .filter((role: RoleGap) => role.gap > 0)
                  .map((role: RoleGap) => (
                  <div key={role.roleName} className="actionable-item danger">
                    <div className="item-info">
                      <strong>{role.roleName}</strong>
                      <span className="item-detail">
                        {t('reports:gaps.hoursShortWithPeak', { value: role.gap, month: role.peakMonth })}
                        {role.unscheduledFte > 0 ? ` · ${t('reports:gaps.unscheduledRoleNote', { value: role.unscheduledFte })}` : ''}
                      </span>
                    </div>
                    <div className="item-actions">
                      <Link to={`/people?role=${encodeURIComponent(role.roleName)}&from=gaps-report&gap=${role.gap}&action=address-shortage&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`} className="btn btn-sm btn-outline">
                        <Users size={14} /> {t('reports:actions.viewPeople')}
                      </Link>
                      <Link to={`/people?role=${encodeURIComponent(role.roleName)}&action=hire&from=gaps-report&gap=${role.gap}&startDate=${filters.startDate || ''}&endDate=${filters.endDate || ''}`} className="btn btn-sm btn-danger">
                        <UserPlus size={14} /> {t('reports:actions.hireMore')}
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>

            <div className="table-section">
              <h4>{t('reports:gaps.actionable.adequateRoles')}</h4>
              <div className="actionable-items-grid">
                {(data.gapsByRole || [])
                  .filter((role: RoleGap) => role.gap <= 0)
                  .slice(0, 3)
                  .map((role: RoleGap) => (
                  <div key={role.roleName} className="actionable-item success">
                    <div className="item-info">
                      <strong>{role.roleName}</strong>
                      <span className="item-detail">
                        {t('reports:gaps.hoursExcess', { value: role.surplus })}
                        {role.unscheduledFte > 0 ? ` · ${t('reports:gaps.unscheduledRoleNote', { value: role.unscheduledFte })}` : ''}
                      </span>
                    </div>
                    <div className="item-actions">
                      <Link to={`/people?role=${encodeURIComponent(role.roleName)}&from=gaps-report`} className="btn btn-sm btn-outline">
                        <Users size={14} /> {t('reports:actions.viewPeople')}
                      </Link>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
};