import React, { useState } from 'react';
import { render, screen, waitFor, act, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';

// The global test setup mocks these contexts (tests/setup.client.js). This
// suite exercises the real providers, so unmock them before importing.
jest.unmock('../ScenarioContext');
jest.unmock('../UserContext');
jest.unmock('../WorkingScenarioContext');

jest.mock('../../lib/api-client', () => ({
  api: {
    scenarios: { list: jest.fn() },
    auth: { me: jest.fn(), login: jest.fn(), logout: jest.fn() },
  },
  saveAuthTokens: jest.fn(),
  clearAuthTokens: jest.fn(),
  isAuthenticated: jest.fn(() => false),
}));

import { api } from '../../lib/api-client';
import { Scenario, AuthUser } from '../../types';
import { ScenarioProvider, useScenario } from '../ScenarioContext';
import { UserProvider, useUser } from '../UserContext';
import { WorkingScenarioProvider, useWorkingScenario } from '../WorkingScenarioContext';

// I22 债-14：provider 因无关父级状态重渲染时必须复用 value 对象，
// 否则 18+ 消费文件会跟着整树重渲染。每例先等初始化稳定，再清零计数，
// 点一次与 context 无关的父级状态按钮，断言消费组件渲染次数为 0。
// 旧实现（每次 render 新建 value 字面量）下该断言必红。

const scenarioFixture: Scenario = {
  id: 'baseline-1',
  name: 'Baseline Scenario',
  scenario_type: 'baseline',
  description: 'baseline',
  created_at: '2025-01-01',
  updated_at: '2025-01-01',
  parent_scenario_id: null as unknown as string | undefined,
  created_by: 'test',
  status: 'active' as never,
};

const altScenarioFixture: Scenario = {
  ...scenarioFixture,
  id: 'alt-1',
  name: 'Alternative Scenario',
  scenario_type: 'branch',
  parent_scenario_id: 'baseline-1',
};

const userFixture: AuthUser = {
  id: 'user-1',
  name: 'John Doe',
  email: 'john@example.com',
  is_system_admin: false,
  user_role_id: 'role-1',
};

// The provider must sit inside the component that owns the counter state:
// if the provider element itself were passed in as a stable `children`
// element, React would bail out of the whole subtree and the probe would
// never re-render even without value memoization (false green).
function ScenarioHarness({ children }: { children: React.ReactNode }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button data-testid="rerender-parent" onClick={() => setTick((t) => t + 1)}>
        rerender parent
      </button>
      <ScenarioProvider>{children}</ScenarioProvider>
    </div>
  );
}

function UserHarness({ children }: { children: React.ReactNode }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button data-testid="rerender-parent" onClick={() => setTick((t) => t + 1)}>
        rerender parent
      </button>
      <UserProvider>{children}</UserProvider>
    </div>
  );
}

function WorkingScenarioHarness({ children }: { children: React.ReactNode }) {
  const [, setTick] = useState(0);
  return (
    <div>
      <button data-testid="rerender-parent" onClick={() => setTick((t) => t + 1)}>
        rerender parent
      </button>
      <WorkingScenarioProvider>{children}</WorkingScenarioProvider>
    </div>
  );
}

async function rerenderParentWithoutContextChange() {
  await act(async () => {
    fireEvent.click(screen.getByTestId('rerender-parent'));
  });
}

describe('context value stability (unrelated parent re-render)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.scenarios.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.auth.me as jest.Mock).mockResolvedValue({ data: { user: userFixture } });
  });

  it('ScenarioProvider reuses its value object', async () => {
    const renders = { count: 0 };

    function Probe() {
      renders.count += 1;
      const { isLoading } = useScenario();
      return <div data-testid="scenario-probe">{isLoading ? 'loading' : 'ready'}</div>;
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ScenarioHarness>
          <Probe />
        </ScenarioHarness>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('scenario-probe')).toHaveTextContent('ready');
    });

    renders.count = 0;
    await rerenderParentWithoutContextChange();

    expect(renders.count).toBe(0);
  });

  it('UserProvider reuses its value object', async () => {
    const renders = { count: 0 };

    function Probe() {
      renders.count += 1;
      const { isLoading } = useUser();
      return <div data-testid="user-probe">{isLoading ? 'loading' : 'ready'}</div>;
    }

    render(
      <UserHarness>
        <Probe />
      </UserHarness>
    );

    await waitFor(() => {
      expect(screen.getByTestId('user-probe')).toHaveTextContent('ready');
    });

    renders.count = 0;
    await rerenderParentWithoutContextChange();

    expect(renders.count).toBe(0);
  });

  it('WorkingScenarioProvider reuses its value object', async () => {
    const renders = { count: 0 };

    function Probe() {
      renders.count += 1;
      useWorkingScenario();
      return <div data-testid="working-probe" />;
    }

    render(
      <WorkingScenarioHarness>
        <Probe />
      </WorkingScenarioHarness>
    );

    renders.count = 0;
    await rerenderParentWithoutContextChange();

    expect(renders.count).toBe(0);
  });
});

describe('context value updates still propagate', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    (api.scenarios.list as jest.Mock).mockResolvedValue({
      data: { data: [scenarioFixture, altScenarioFixture] },
    });
  });

  it('ScenarioProvider consumers see a new current scenario', async () => {
    function Probe() {
      const { currentScenario, scenarios, setCurrentScenario } = useScenario();
      return (
        <div>
          <div data-testid="scenario-name">{currentScenario?.name ?? 'none'}</div>
          <button
            data-testid="switch-scenario"
            onClick={() => setCurrentScenario(scenarios[1] ?? null)}
          >
            switch
          </button>
        </div>
      );
    }

    const queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, refetchOnWindowFocus: false } },
    });

    render(
      <QueryClientProvider client={queryClient}>
        <ScenarioProvider>
          <Probe />
        </ScenarioProvider>
      </QueryClientProvider>
    );

    await waitFor(() => {
      expect(screen.getByTestId('scenario-name')).toHaveTextContent('Baseline Scenario');
    });

    await act(async () => {
      fireEvent.click(screen.getByTestId('switch-scenario'));
    });

    await waitFor(() => {
      expect(screen.getByTestId('scenario-name')).toHaveTextContent('Alternative Scenario');
    });
  });

  it('WorkingScenarioProvider consumers see a new working scenario', async () => {
    function Probe() {
      const { workingScenario, setWorkingScenario } = useWorkingScenario();
      return (
        <div>
          <div data-testid="working-id">{workingScenario?.id ?? 'none'}</div>
          <button
            data-testid="set-working"
            onClick={() => setWorkingScenario(altScenarioFixture)}
          >
            set
          </button>
        </div>
      );
    }

    render(
      <WorkingScenarioProvider>
        <Probe />
      </WorkingScenarioProvider>
    );

    expect(screen.getByTestId('working-id')).toHaveTextContent('none');

    await act(async () => {
      fireEvent.click(screen.getByTestId('set-working'));
    });

    expect(screen.getByTestId('working-id')).toHaveTextContent('alt-1');
  });
});
