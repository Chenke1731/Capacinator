import React, { createContext, useContext, useState, useEffect, useCallback, useMemo, ReactNode } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '../lib/api-client';
import { queryKeys } from '../lib/queryKeys';
import { Scenario } from '../types';

interface ScenarioContextType {
  currentScenario: Scenario | null;
  scenarios: Scenario[];
  setCurrentScenario: (scenario: Scenario | null) => void;
  isLoading: boolean;
  error: any;
  /** 提交中锁定场景切换（工作台 v2 §12）；reason 供 UI 提示 */
  scenarioLock: string | null;
  lockScenarioSwitching: (reason: string) => void;
  unlockScenarioSwitching: () => void;
}

const ScenarioContext = createContext<ScenarioContextType | undefined>(undefined);

// Stable fallback so the memoized value below does not miss on every render
// while the query is still loading.
const NO_SCENARIOS: Scenario[] = [];

interface ScenarioProviderProps {
  children: ReactNode;
}

export function ScenarioProvider({ children }: ScenarioProviderProps) {
  const [currentScenario, setCurrentScenario] = useState<Scenario | null>(null);
  // 工作台 v2 §12：CommitInFlight 期间禁止切换场景——草稿绑定原场景，
  // 在途请求虽带显式场景头，切换仍会让泳道口径与草稿脱节。锁定期间静默
  // 忽略切换（选择器仍可见，原因由页面横幅说明）。
  const [scenarioLock, setScenarioLock] = useState<string | null>(null);
  const queryClient = useQueryClient();

  // Fetch all scenarios
  const { data: scenarios = NO_SCENARIOS, isLoading, error } = useQuery({
    queryKey: queryKeys.scenarios.list(),
    queryFn: async () => {
      const response = await api.scenarios.list();
      // Handle both nested and flat response structures for backward compatibility
      return response.data?.data || response.data || [];
    },
  });

  // Auto-select baseline scenario as default if no scenario is selected
  useEffect(() => {
    if (!currentScenario && scenarios.length > 0) {
      const baseline = scenarios.find(s => s.scenario_type === 'baseline');
      if (baseline) {
        setCurrentScenario(baseline);
      }
    }
  }, [scenarios, currentScenario]);

  // Store current scenario in localStorage for persistence
  useEffect(() => {
    if (currentScenario) {
      // Store the full scenario object for the API client to use
      localStorage.setItem('currentScenario', JSON.stringify(currentScenario));
      // Also store just the ID for backward compatibility
      localStorage.setItem('capacinator-current-scenario', currentScenario.id);
    }
    // I50: 场景是取数维度——切换后看板/项目详情/人员/报表都得按新场景重取。
    // 键里带场景的查询另有区分；没带的靠这次全量失效兜底（本地单场景，成本可接受）。
    // localStorage 先写，拦截器下一次请求才会带上新头。
    queryClient.invalidateQueries();
  }, [currentScenario, queryClient]);

  // Load current scenario from localStorage on mount
  useEffect(() => {
    const savedScenarioId = localStorage.getItem('capacinator-current-scenario');
    if (savedScenarioId && scenarios.length > 0) {
      const savedScenario = scenarios.find(s => s.id === savedScenarioId);
      if (savedScenario) {
        setCurrentScenario(savedScenario);
      }
    }
  }, [scenarios]);

  // I22 债-14: value identity must survive unrelated provider re-renders,
  // otherwise every consumer re-renders with the provider's parent.
  const selectScenario = useCallback((scenario: Scenario | null) => {
    if (scenarioLock) return;
    setCurrentScenario(scenario);
  }, [scenarioLock]);

  const lockScenarioSwitching = useCallback((reason: string) => setScenarioLock(reason), []);
  const unlockScenarioSwitching = useCallback(() => setScenarioLock(null), []);

  const value: ScenarioContextType = useMemo(() => ({
    currentScenario,
    scenarios,
    setCurrentScenario: selectScenario,
    isLoading,
    error,
    scenarioLock,
    lockScenarioSwitching,
    unlockScenarioSwitching,
  }), [
    currentScenario,
    scenarios,
    selectScenario,
    isLoading,
    error,
    scenarioLock,
    lockScenarioSwitching,
    unlockScenarioSwitching,
  ]);

  return (
    <ScenarioContext.Provider value={value}>
      {children}
    </ScenarioContext.Provider>
  );
}

export function useScenario() {
  const context = useContext(ScenarioContext);
  if (context === undefined) {
    throw new Error('useScenario must be used within a ScenarioProvider');
  }
  return context;
}