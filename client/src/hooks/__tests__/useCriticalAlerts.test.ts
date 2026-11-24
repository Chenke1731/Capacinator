import { renderHook } from '@testing-library/react';
import { useQuery } from '@tanstack/react-query';
import { useCriticalAlerts } from '../useCriticalAlerts';
import { useScenario } from '../../contexts/ScenarioContext';

// Mock dependencies
jest.mock('@tanstack/react-query');
jest.mock('../../contexts/ScenarioContext', () => ({
  useScenario: jest.fn()
}));
jest.mock('../../lib/api-client', () => ({
  api: {
    reporting: {
      getDashboard: jest.fn(),
      getCapacity: jest.fn()
    }
  }
}));

describe('useCriticalAlerts', () => {
  const mockUseQuery = useQuery as jest.MockedFunction<typeof useQuery>;
  const mockUseScenario = useScenario as jest.Mock;

  beforeEach(() => {
    (mockUseScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'scenario-1', name: 'Test Scenario' }
    });
  });

  afterEach(() => {
    jest.clearAllMocks();
  });

  it('should return empty alerts when data is not loaded', () => {    mockUseQuery
      .mockReturnValueOnce({
        data: null,
        isLoading: true,
        error: null
      } as any)
      .mockReturnValueOnce({
        data: null,
        isLoading: true,
        error: null
      } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toEqual([]);
    expect(result.current.isLoading).toBe(true);
    expect(result.current.hasAlerts).toBe(false);
  });

  it('should generate critical capacity gap alerts', () => {
    const mockDashboard = {
      capacityGaps: { GAP: 5 },
      utilization: {},
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({
        data: mockDashboard,
        isLoading: false,
        error: null
      } as any)
      .mockReturnValueOnce({
        data: { summary: {} },
        isLoading: false,
        error: null
      } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'capacity-gaps',
      type: 'capacity_gap',
      severity: 'critical',
      title: 'Critical Capacity Gaps',
      count: 5
    });
    expect(result.current.criticalCount).toBe(1);
  });

  it('should set high severity for 2-4 capacity gaps', () => {
    const mockDashboard = {
      capacityGaps: { GAP: 3 },
      utilization: {},
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts[0].severity).toBe('high');
    expect(result.current.highCount).toBe(1);
  });

  it('should set medium severity for 1 capacity gap', () => {
    const mockDashboard = {
      capacityGaps: { GAP: 1 },
      utilization: {},
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts[0].severity).toBe('medium');
  });

  it('should generate over-allocation alerts', () => {
    const mockDashboard = {
      capacityGaps: {},
      utilization: { OVER_ALLOCATED: 4 },
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'over-allocation',
      type: 'over_allocation',
      severity: 'critical',
      count: 4,
      // I02b/U25：真参数深链（People 页按 status 派生筛选）
      navigationPath: '/people?status=over-allocated'
    });
  });

  it('should generate overdue project alerts', () => {
    const mockDashboard = {
      capacityGaps: {},
      utilization: {},
      projectHealth: { OVERDUE: 2 },
      overdue_reference_date: '2026-11-13'
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'project-overdue',
      type: 'project_risk',
      severity: 'high',
      count: 2,
      navigationPath: '/projects?tv=overdue&reference_date=2026-11-13'
    });
  });

  it('should set critical severity for 3+ overdue projects', () => {
    const mockDashboard = {
      capacityGaps: {},
      utilization: {},
      projectHealth: { OVERDUE: 5 }
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts[0].severity).toBe('critical');
  });

  it('should generate high utilization warnings', () => {
    const mockDashboard = {
      capacityGaps: {},
      utilization: { FULLY_ALLOCATED: 9, AVAILABLE: 1 },
      projectHealth: {},
      summary: { people: 10 }
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'high-utilization',
      type: 'deadline_warning',
      severity: 'medium',
      navigationPath: '/people?status=fully-allocated'
    });
  });

  it('should not generate high utilization warning below 80%', () => {
    const mockDashboard = {
      capacityGaps: {},
      utilization: { FULLY_ALLOCATED: 7, AVAILABLE: 3 },
      projectHealth: {},
      summary: { people: 10 }
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(0);
  });

  it('I02b/D2: 分母用利用率行（在用人口），不因停用人员稀释而漏报', () => {
    // 在用 10 人（9 满载 + 1 可用），另 2 人已停用 → 全量 12
    // 旧实现 9/12=75% 不报；在用口径 9/10=90% 应报
    const mockDashboard = {
      capacityGaps: {},
      utilization: { FULLY_ALLOCATED: 9, AVAILABLE: 1 },
      projectHealth: {},
      summary: { people: 12 }
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0].id).toBe('high-utilization');
  });

  it('I02b 复评#2: 重试覆盖摘要与容量两个数据源（摘要失败时按钮不再空转）', () => {
    const refetchDashboard = jest.fn();
    const refetchCapacity = jest.fn();
    mockUseQuery
      .mockReturnValueOnce({
        data: null,
        isLoading: false,
        error: new Error('dashboard down'),
        refetch: refetchDashboard
      } as any)
      .mockReturnValueOnce({
        data: null,
        isLoading: false,
        error: null,
        refetch: refetchCapacity
      } as any);

    const { result } = renderHook(() => useCriticalAlerts());
    result.current.refetch();

    expect(refetchDashboard).toHaveBeenCalledTimes(1);
    expect(refetchCapacity).toHaveBeenCalledTimes(1);
  });

  it('should generate tight capacity warnings', () => {
    const mockDashboard = {
      capacityGaps: { TIGHT: 5 },
      utilization: {},
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'tight-capacity',
      type: 'deadline_warning',
      severity: 'medium',
      count: 5
    });
  });

  it('should not generate tight capacity warning below threshold', () => {
    const mockDashboard = {
      capacityGaps: { TIGHT: 2 },
      utilization: {},
      projectHealth: {}
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(0);
  });

  it('folds the shortage hours into the capacity gap alert (I28)', () => {
    const mockDashboard = { capacityGaps: { GAP: 2 }, utilization: {}, projectHealth: {} };
    // totalGaps 是缺口角色个数，totalGapHours 才是小时（各角色各月缺口之和）
    const mockCapacityReport = { summary: { totalGaps: 2, totalGapHours: 1645.44 } };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: mockCapacityReport, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(1);
    expect(result.current.alerts[0]).toMatchObject({
      id: 'capacity-gaps',
      type: 'capacity_gap',
      severity: 'high',
      count: 2
    });
    expect(result.current.alerts[0].description).toContain('1645');
    // 只此一条：不再另起一条说同一件事的"即将出现人力缺口"告警
    expect(result.current.alerts.some((alert) => alert.id === 'upcoming-gaps')).toBe(false);
  });

  it('does not treat the number of gap roles as hours (I28)', () => {
    // 旧实现另有一条"即将出现人力缺口"告警，拿 totalGaps（角色个数）与 40 小时比较——
    // 120 个角色曾被当成 120 小时。没有缺口角色时，不应因为它而出现任何告警
    const mockDashboard = { capacityGaps: {}, utilization: {}, projectHealth: {} };
    const mockCapacityReport = { summary: { totalGaps: 120, totalGapHours: 0 } };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: mockCapacityReport, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts).toHaveLength(0);

    // 没有小时数（旧版接口）时，产能缺口告警用不带小时的文案
    mockUseQuery
      .mockReturnValueOnce({ data: { ...mockDashboard, capacityGaps: { GAP: 3 } }, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: { totalGaps: 3 } }, isLoading: false, error: null } as any);
    const plain = renderHook(() => useCriticalAlerts());
    expect(plain.result.current.alerts).toHaveLength(1);
    expect(plain.result.current.alerts[0].description).not.toMatch(/hours short/);
  });

  it('should handle multiple alert types simultaneously', () => {
    const mockDashboard = {
      capacityGaps: { GAP: 3, TIGHT: 4 },
      utilization: { OVER_ALLOCATED: 2 },
      projectHealth: { OVERDUE: 1 },
      summary: { people: 10 }
    };

    mockUseQuery
      .mockReturnValueOnce({ data: mockDashboard, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: { summary: {} }, isLoading: false, error: null } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.alerts.length).toBeGreaterThan(1);
    expect(result.current.hasAlerts).toBe(true);
  });

  it('should return error when dashboard query fails', () => {
    const mockError = new Error('Failed to fetch dashboard');

    mockUseQuery
      .mockReturnValueOnce({
        data: null,
        isLoading: false,
        error: mockError
      } as any)
      .mockReturnValueOnce({
        data: null,
        isLoading: false,
        error: null
      } as any);

    const { result } = renderHook(() => useCriticalAlerts());

    expect(result.current.error).toBe(mockError);
  });

  it('should not run queries when no scenario is selected', () => {
    (mockUseScenario as jest.Mock).mockReturnValue({
      currentScenario: null
    });

    mockUseQuery
      .mockReturnValueOnce({ data: null, isLoading: false, error: null } as any)
      .mockReturnValueOnce({ data: null, isLoading: false, error: null } as any);

    renderHook(() => useCriticalAlerts());

    // Queries should be disabled (enabled: false)
    const firstCall = mockUseQuery.mock.calls[0][0];
    const secondCall = mockUseQuery.mock.calls[1][0];

    expect(firstCall.enabled).toBe(false);
    expect(secondCall.enabled).toBe(false);
  });
});
