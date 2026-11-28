import React from 'react';
import { render, screen, waitFor as rtlWaitFor, within, fireEvent } from '@testing-library/react';
import userEvent from '@testing-library/user-event';

// I45：工具栏两个下拉改成自绘（Radix Select）——展开后按 data-value 点选
async function pickSelectOption(testId: string, dataValue: string) {
  const user = userEvent.setup();
  const trigger = screen.getByTestId(testId);
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
  const option = await rtlWaitFor(() => {
    const el = document.querySelector<HTMLElement>(`[role="option"][data-value="${dataValue}"]`);
    if (!el) throw new Error(`option ${dataValue} not found (popover ${document.querySelector('.lc-popover') ? 'present' : 'gone'}, listbox ${document.querySelector('[role="listbox"]') ? 'present' : 'gone'})`);
    return el;
  });
  await user.click(option);
  await rtlWaitFor(() => {
    if (document.querySelector('[role="listbox"]')) throw new Error(`list stayed open after picking ${dataValue}`);
  });
}

async function selectOptionValues(testId: string): Promise<string[]> {
  const trigger = screen.getByTestId(testId);
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
  await rtlWaitFor(() => {
    if (!document.querySelector('[role="option"]')) throw new Error('list not open');
  });
  const values = Array.from(document.querySelectorAll('[role="option"]')).map(
    (el) => el.getAttribute('data-value') ?? ''
  );
  fireEvent.keyDown(document.activeElement ?? document.body, { key: 'Escape' });
  return values;
}
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { Projects } from '../Projects';

// jsdom has no layout — the real virtualizer measures the scroll element,
// gets zeros, and renders no rows. Mock it to render every row (tests then
// assert the same full-board behavior as before virtualization).
jest.mock('@tanstack/react-virtual', () => ({
  useVirtualizer: ({ count }: { count: number }) => ({
    getVirtualItems: () => Array.from({ length: count }, (_, i) => ({ index: i, start: i * 43, size: 43, key: i })),
    getTotalSize: () => count * 43,
    scrollToIndex: () => undefined,
  }),
}));

/** ① 提速: waitFor 轮询间隔 50ms→0(条件已满足时省一个轮询周期,49 测试省 ~2.5s) */
const waitFor = <T = void,>(cb: () => T | Promise<T>) => rtlWaitFor(cb, { interval: 10 }) as Promise<T>; /* 10ms 仍比默认 50 省 40ms;0 会错过 react-query 宏任务窗口 */

/** 工具栏筛选框是应用自绘的菜单(2026-11-24):方向键打开 → 点选项;原生下拉的 change 事件不再适用 */
async function pickFilter(testId: string, value: string) {
  fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
  const option = await waitFor(() => {
    const node = document.querySelector<HTMLElement>(`[role="menuitemradio"][data-value="${value}"]`);
    if (!node) throw new Error(`filter option "${value}" of ${testId} is not rendered`);
    return node;
  });
  fireEvent.click(option);
}

// ── 2026-09-23 夜间重构对齐(看板 B3a-B3e 列模型, BOARD_REDESIGN) ──
// 13 列: 名称(标签内联+＋AR hover 钮)/编号/组件/状态单胶囊/代码规模(KlocCell)/
// 人力人月(EffortCell)/SE/MDE(RoleCell)/版本规划/交付计划(ReleaseCell: RP+迭代
// 尾行 req-release-iter)/优先级/实名投入(PrimaryDevCell)/操作。
// 退役格 → 新格用例映射(OwnerCell/StaffingCell 已从看板退役):
//   - "staffing column header carries the named+pool legend" → 并入 "renders the new column set"
//     (KLOC/Effort (PM)/SE/MDE/Staffing 列头断言)
//   - "staffing popover lists named people with percentages" → 并入
//     "role popover lists people (name + primary role) and detaches"(当前人 · % 档)
//   - "owner popover lists/clears" / "assigns from the unassigned row" → 改写为
//     RoleCell(.req-role--se/--mde) 的 detach / assign 等价断言
//   - "staffing popover states its edit model"(池步进) → 改写为 PrimaryDevCell
//     弹层的开发池步进器(池机制收进实名投入弹层, B3e)
// 列宽 req-col-widths-v5: 直宽 min/max, 无 cap/elastic 机制; 默认宽以 REQ_COLUMNS
// 为准(name 210, component 84; tags 已并入名称格无独立列)。

// Mock the API client
jest.mock('../../lib/api-client', () => ({
  api: {
    projects: {
      list: jest.fn(),
      boardFeed: jest.fn(),
      delete: jest.fn(),
      update: jest.fn(),
      batchDelete: jest.fn(),
      batchUpdate: jest.fn(),
    },
    tags: {
      list: jest.fn(),
      create: jest.fn(),
    },
    people: {
      list: jest.fn(),
      getUtilization: jest.fn(),
    },
    lifecycle: {
      transition: jest.fn(),
    },
    roles: {
      list: jest.fn(),
    },
    assignments: {
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
    iterations: {
      list: jest.fn(),
      create: jest.fn(),
    },
    poolDemands: {
      listByProject: jest.fn(),
      create: jest.fn(),
      update: jest.fn(),
      delete: jest.fn(),
    },
  },
}));

jest.mock('../../components/ui/LoadingSpinner', () => ({
  LoadingSpinner: () => <div data-testid="loading-spinner">Loading...</div>,
}));

jest.mock('../../components/ui/ErrorMessage', () => ({
  ErrorMessage: ({ message }: any) => (
    <div data-testid="error-message">{message}</div>
  ),
}));

jest.mock('../../components/modals/ProjectModal', () => ({
  __esModule: true,
  default: ({ isOpen, onClose, editingProject, presetParentId, presetParentName }: any) =>
    isOpen ? (
      <div data-testid="project-modal">
        <h2>{editingProject ? 'Edit Project' : 'New Project'}</h2>
        {presetParentId && <div data-testid="decompose-hint">AR of {presetParentName}</div>}
        <button onClick={onClose}>Close</button>
      </div>
    ) : null,
}));

jest.mock('../../components/tags/TagManagerDialog', () => ({
  TagManagerDialog: ({ isOpen }: any) => (isOpen ? <div data-testid="tag-manager" /> : null),
}));

const mockNavigate = jest.fn();
/** U20: URL 视图状态——受控 mock 初始查询串,setSearchParams 记录调用 */
let mockSearchString = '';
const mockSetSearchParams = jest.fn();
jest.mock('react-router-dom', () => ({
  ...jest.requireActual('react-router-dom'),
  useNavigate: () => mockNavigate,
  useSearchParams: () => [new URLSearchParams(mockSearchString), mockSetSearchParams],
}));

import { api } from '../../lib/api-client';
import { useScenario } from '../../contexts/ScenarioContext';

jest.mock('../../contexts/ScenarioContext', () => ({
  useScenario: jest.fn(),
}));

// 需求台 fixtures — category matching is by seed type name (data-level)
// 2026-09-23 看板模型: 补 iteration(id/name/start_date/end_date) · design_estimates
// {se,mde} · se/mde_assignment{person_name,allocation_pct} · primary_dev{person_name,
// start_date,end_date} · estimation_summary{kloc,pm}; 人力(实+池)/负责人字段随
// OwnerCell/StaffingCell 退役(dev.pool 仍供实名投入弹层的池步进读取)
const iterNov = { id: 'iter-11', name: 'Iter 2026-11', quarter: '2026Q4', start_date: '2026-11-01', end_date: '2026-11-30' };
const iterDec = { id: 'iter-12', name: 'Iter 2026-12', quarter: '2026Q4', start_date: '2026-12-01', end_date: '2026-12-31' };

const mockProjects = [
  {
    id: 'proj-1',
    seq_number: 1,
    name: 'Project Alpha',
    project_type_id: 'type-1',
    project_type_name: '需求交付',
    project_sub_type_name: '标准需求',
    product_version: 'B',
    release_version: '26.RP4',
    priority: 2,
    component: 'HCCL_驱动组',
    lifecycle_state: 'pending_rat',
    lifecycle_warnings: ['NO_DEV_DEMAND'],
    tags: [{ id: 1, name: 'Reserved', color: '#f59e0b' }, { id: 2, name: 'Urgent', color: null }],
  },
  {
    id: 'proj-2',
    seq_number: 2,
    name: 'Project Beta',
    project_type_id: 'type-1',
    project_type_name: '需求交付',
    project_sub_type_name: '定制需求',
    product_version: 'A',
    release_version: '26.RP3',
    priority: 1,
    lifecycle_state: 'in_iteration',
    lifecycle_warnings: [],
    iteration: iterNov,
    // U13 预览用例:有 SE 粗估但未派人
    design_estimates: { se: 2, mde: 1 },
    tags: [],
  },
  // SR→AR: proj-1 的两个 AR 子行
  {
    id: 'proj-1a',
    seq_number: 3,
    name: 'Portal Login Rework',
    project_type_id: 'type-1',
    project_type_name: '需求交付',
    project_sub_type_name: '标准需求',
    parent_id: 'proj-1',
    product_version: 'B',
    release_version: '26.RP4',
    priority: 3,
    component: null,
    estimation_summary: { kloc: 4, pm: 8 },
    design_estimates: { se: 1.5, mde: 0.8 },
    se_assignment: { id: 'as-se-1', person_name: '王后端', allocation_pct: 50 },
    mde_assignment: { id: 'as-mde-1', person_name: '赵设计', allocation_pct: 30 },
    lifecycle_state: 'pending_rat',
    lifecycle_warnings: [],
    iteration: iterNov,
    external_number: 'AR-2026-101',
    tags: [],
  },
  {
    id: 'proj-1b',
    seq_number: 4,
    name: 'Portal Home Rework',
    project_type_id: 'type-1',
    project_type_name: '需求交付',
    project_sub_type_name: '标准需求',
    parent_id: 'proj-1',
    product_version: 'B',
    release_version: '26.RP4',
    priority: 2,
    component: null,
    estimation_summary: null,
    primary_dev: { id: 'as-pd-1', person_name: '李四', allocation_pct: 100, start_date: '2026-11-01', end_date: '2026-11-30' },
    lifecycle_state: 'in_iteration',
    lifecycle_warnings: [],
    staffing_summary: { dev: { pool: 1 } },
    iteration: iterDec,
    external_number: null,
    tags: [],
  },
  // Not a demand item — must NOT appear on the 需求台
  {
    id: 'proj-3',
    seq_number: 5,
    name: 'Project Gamma',
    project_type_id: null,
    project_type_name: null,
    lifecycle_state: null,
    tags: [],
  },
  {
    id: 'proj-4',
    seq_number: 6,
    name: 'Ticket Pool',
    project_type_id: 'type-9',
    project_type_name: '问题单支持',
    lifecycle_state: null,
    tags: [],
  },
];

describe('Requirements Board (需求台)', () => {
  let queryClient: QueryClient;

  const renderComponent = () => {
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false } },
    });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    mockNavigate.mockClear();
    window.localStorage.clear();
    window.sessionStorage.clear(); // U20 上下文恢复——防跨测试选择集泄漏
    mockSearchString = ''; // I51: URL 筛选夹具按用例设置，默认清空防串场
    (api.projects.list as jest.Mock).mockResolvedValue({
      data: { data: mockProjects },
    });
    // the board now fetches from board-feed (one slim whole-board request)
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: mockProjects, total: mockProjects.length } },
    });
    (api.tags.list as jest.Mock).mockResolvedValue({
      data: { data: [{ id: 1, name: 'Reserved' }] },
    });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({
      data: [
        { id: 'r-se', name: 'SE' },
        { id: 'r-mde', name: 'MDE' },
        { id: 'r-dev', name: '开发' }
      ]
    });
    (api.people.list as jest.Mock).mockResolvedValue({
      data: { data: [
        { id: 'p-1', name: '陈主管', primary_role_name: 'SE' },
        { id: 'p-2', name: '李四', primary_role_name: '开发' }
      ] }
    });
    // U13 预览数据源(今日快照口径,弹层内如实标注)
    (api.people.getUtilization as jest.Mock).mockResolvedValue({
      data: { data: [
        { person_id: 'p-1', person_name: '陈主管', total_allocation_percentage: 30, current_availability_percentage: 100, utilization_status: 'Partially-allocated' },
        { person_id: 'p-2', person_name: '李四', total_allocation_percentage: 0, current_availability_percentage: 100, utilization_status: 'Available' }
      ] }
    });
    (api.tags.create as jest.Mock).mockResolvedValue({
      data: { data: { id: 9, name: 'Urgent', color: null } }
    });
    (api.lifecycle.transition as jest.Mock).mockResolvedValue({
      data: { project: { lifecycle_state: 'designing' }, event: {} }
    });
    (api.assignments.create as jest.Mock).mockResolvedValue({ data: {} });
    (api.assignments.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.assignments.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.iterations.list as jest.Mock).mockResolvedValue({
      data: { data: [iterNov, iterDec] }
    });
    (api.iterations.create as jest.Mock).mockResolvedValue({ data: { id: 'iter-12' } });
    (api.poolDemands.listByProject as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.poolDemands.create as jest.Mock).mockResolvedValue({ data: {} });
    (api.poolDemands.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.poolDemands.delete as jest.Mock).mockResolvedValue({ data: {} });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
  });

  describe('Rendering', () => {
    test('renders the new column set', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('requirements-table')).toBeInTheDocument();
      });

      const header = screen.getByTestId('requirements-table').querySelector('.requirements-thead');
      const headers = Array.from(header?.children ?? []).map((el) => el.textContent);
      // 前置选择列(2026-10-11 批量操作): 表头是全选三态框,无文本;
      // 其后 B3a 14 列: 名称|编号|组件|状态|代码规模|人力人月|SE|MDE|
      // 版本规划|交付计划|迭代|优先级|实名投入|操作(标签已并入名称格)
      expect(headers).toEqual([
        '', 'Name', 'Req. No.', 'Component', 'Lifecycle', 'KLOC', 'Effort (PM)',
        'SE', 'MDE', 'Version', 'Release', 'Iteration', 'Priority', 'Lead dev', 'Actions'
      ]);
    });

    test('flat item rows only — no version group headers (2026-09-22 裁决)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // 版本/交付计划两列已携带分组信息,分组头不再呈现
      expect(document.querySelectorAll('.requirements-group-header').length).toBe(0);
      expect(document.querySelectorAll('.requirements-release-header').length).toBe(0);
      // 行内只有 SR/AR 粒度事项本体: Beta + Alpha(SR) + 2 AR 子行
      expect(document.querySelectorAll('.requirements-row').length).toBe(4);
      // 平铺排序: 优先级为第一序轴(Beta P1 先于 Alpha P2),版本次之
      const names = Array.from(
        document.querySelectorAll('.requirements-row .requirements-name-text')
      ).map((el) => el.textContent);
      expect(names[0]).toBe('Project Beta');
      expect(names[1]).toBe('Project Alpha');
    });

    test('product version filter narrows rows client-side', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await pickFilter('product-filter', 'A');
      expect(screen.getByText('Project Beta')).toBeInTheDocument();
      expect(screen.queryByText('Project Alpha')).not.toBeInTheDocument();
      expect(screen.queryByText('Portal Login Rework')).not.toBeInTheDocument();

      // "未排"哨兵: 筛出无版本事项(fixture 里没有 → 空态)
      await pickFilter('product-filter', '__none__');
      expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
      expect(screen.getByText(/No matching items/)).toBeInTheDocument();
    });

    test('the "none" entry of the version and release filters says "Not set", not the input example (2026-11-25)', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());
      // 版本、交付计划两格的输入占位改成了示例("e.g. B");筛选里的"没有"一项曾复用这两个词条
      const noneEntry = () => document.querySelector<HTMLElement>('[role="menuitemradio"][data-value="__none__"]');
      for (const testId of ['product-filter', 'release-filter']) {
        fireEvent.keyDown(screen.getByTestId(testId), { key: 'ArrowDown' });
        await waitFor(() => expect(noneEntry()).not.toBeNull());
        expect(noneEntry()!.textContent).toBe('Not set');
        fireEvent.keyDown(document, { key: 'Escape' });
        await waitFor(() => expect(noneEntry()).toBeNull());
      }
    });

    test('release version filter narrows rows client-side', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await pickFilter('release-filter', '26.RP3');
      expect(screen.getByText('Project Beta')).toBeInTheDocument();
      expect(screen.queryByText('Project Alpha')).not.toBeInTheDocument();
    });

    test('shows only demand-category items (tickets/standing excluded)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      expect(screen.getByText('Project Beta')).toBeInTheDocument();
      expect(screen.queryByText('Project Gamma')).not.toBeInTheDocument();
      expect(screen.queryByText('Ticket Pool')).not.toBeInTheDocument();
    });

    // 2026-11-25 用户裁决: 提醒各归其位。名称格不再放提醒小字,行左侧不再画竖条
    // (旧实现只画在顶层行和 SR 行,一行缺几样时只写第一条)。缺什么标在缺的那一格,
    // 细则见下方 "Empty cells and gaps"。
    test('no reminder chip and no left bar on any row; nothing is written in the name cell', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      expect(document.querySelectorAll('.lifecycle-warn-chip')).toHaveLength(0);
      expect(document.querySelectorAll('.requirements-row--warned')).toHaveLength(0);
      expect(screen.queryByText('no pool')).not.toBeInTheDocument();
      for (const row of document.querySelectorAll('.requirements-name')) {
        expect(row.querySelector('.req-gap')).toBeNull();
      }
    });

    // 旧 "staffing summary renders both sides (named + pool)" 的等价断言:
    // 人力(实+池)列退役,SE/MDE 两格(RoleCell)承接"人+粗估人月"信息(B3d)
    test('SE/MDE role cells render person + rough estimate pm', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
      });

      const childRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      const se = childRow.querySelector('.req-role--se')!;
      expect(se.textContent).toContain('王后端');
      expect(se.textContent).toContain('1.5');
      const mde = childRow.querySelector('.req-role--mde')!;
      expect(mde.textContent).toContain('赵设计');
      expect(mde.textContent).toContain('0.8');

      // I21a/F-01 + 2026-11-25: 未派人但有估算 → 值后面一条短横线(人名的位置),
      // 不再与"无估算"同符号,也不再写"未派"
      const betaRow = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      expect(betaRow.querySelector('.req-role--se')!.textContent).toContain('2');
      expect(betaRow.querySelector('.req-role--se .req-empty-dash--after')).toBeInTheDocument();
      expect(betaRow.querySelector('.req-role--se')!.textContent).not.toContain('Unassigned');
      expect(betaRow.querySelector('.req-role--mde')!.textContent).toContain('1');
      expect(betaRow.querySelector('.req-role--mde .req-empty-dash--after')).toBeInTheDocument();

      // 无估算: 短横线,不写字(Portal Home Rework 没有 design_estimates)
      const noEstimateRow = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      for (const role of ['.req-role--se', '.req-role--mde']) {
        expect(noEstimateRow.querySelector(`${role} .req-empty-dash`)).toBeInTheDocument();
        expect(noEstimateRow.querySelector(role)!.textContent).not.toContain('—');
      }
    });

    // U13/U14(2026-10-17,IP-06d 第一批):分配先预览再确认;0 工作量保护
    describe('RoleCell assign preview (U13/U14)', () => {
      const openSePopover = async (projectName: string) => {
        renderComponent();
        await waitFor(() => { expect(screen.getByText(projectName)).toBeInTheDocument(); });
        const row = screen.getByText(projectName).closest('.requirements-row') as HTMLElement;
        fireEvent.click(row.querySelector('.req-role--se')!);
        // 只等弹层本体:U14 零工作量分支没有候选列表/search
        await waitFor(() => { expect(document.querySelector('.role-pop')).not.toBeNull(); });
        return row;
      };
      const waitCandidates = async () => {
        await waitFor(() => { expect(document.querySelector('.role-pop')!.textContent).toContain('陈主管'); });
      };

      test('U13: 点候选进草稿而非提交;预览当前负荷/本次增加/调整后;确认才写入', async () => {
        await openSePopover('Project Beta');
        await waitCandidates();
        fireEvent.click(screen.getByText('陈主管'));
        // 草稿出现且未提交
        await waitFor(() => { expect(screen.getByText(/assignment draft/i)).toBeInTheDocument(); });
        expect(api.assignments.create).not.toHaveBeenCalled();
        // 预览三要素(mock:陈主管当前 30%)
        expect(screen.getByText(/current load/i)).toBeInTheDocument();
        expect(screen.getByText(/this add/i)).toBeInTheDocument();
        expect(screen.getByText(/after/i)).toBeInTheDocument();
        // 确认写入,载荷含人/角色/比例/起止
        fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }));
        await waitFor(() => { expect(api.assignments.create).toHaveBeenCalledTimes(1); });
        expect(api.assignments.create).toHaveBeenCalledWith(expect.objectContaining({
          project_id: 'proj-2',
          person_id: 'p-1',
          role_id: 'r-se',
          allocation_percentage: expect.any(Number),
          start_date: expect.any(String),
          end_date: expect.any(String)
        }));
      });

      test('U13: 调整后超出可用率显示冲突提示(不阻止确认,操作者知情)', async () => {
        await openSePopover('Project Beta');
        await waitCandidates();
        fireEvent.click(screen.getByText('陈主管'));
        await waitFor(() => { expect(screen.getByText(/assignment draft/i)).toBeInTheDocument(); });
        // se=2pm / iterNov≈0.97月 → 建议≈200%(封顶),30+200=230 > 可用率100
        expect(screen.getByText(/exceeds availability/i)).toBeInTheDocument();
      });

      test('U13: 提交失败保留草稿(弹层不关,可改后重试)', async () => {
        // 带状态码的 409：冲突不是瞬时故障，不会自动重试。不带 response 的错误
        // 等同于断网/超时，会被自动重试两次（2026-11-22）。
        (api.assignments.create as jest.Mock).mockRejectedValueOnce(
          Object.assign(new Error('409 conflict'), { response: { status: 409 } })
        );
        await openSePopover('Project Beta');
        await waitCandidates();
        fireEvent.click(screen.getByText('陈主管'));
        await waitFor(() => { expect(screen.getByText(/assignment draft/i)).toBeInTheDocument(); });
        fireEvent.click(screen.getByRole('button', { name: /^confirm$/i }));
        await waitFor(() => { expect(api.assignments.create).toHaveBeenCalledTimes(1); });
        // 错误行要等失败传回来才出现（不能同步断言）
        expect(await screen.findByText(/draft kept/i)).toBeInTheDocument(); // 错误行可见
        // 失败后弹层不关、草稿仍在(草稿态不渲染候选 search——断言弹层本体)
        expect(document.querySelector('.role-pop')).not.toBeNull();
        expect(screen.getByText(/assignment draft/i)).toBeInTheDocument();
      });

      test('U14: SE 粗估为 0(未补估算)时候选禁用并提示先补估算,不再产出 0% 建议', async () => {
        await openSePopover('Portal Home Rework');
        // 零工作量分支:提示先补估算,不渲染候选列表
        await waitFor(() => { expect(screen.getByText(/before assigning/i)).toBeInTheDocument(); });
        expect(document.querySelector('.role-pop')!.textContent).not.toContain('陈主管');
        expect(api.assignments.create).not.toHaveBeenCalled();
      });
    });

    // 旧 "priority badge and owner render" 的等价断言: 负责人格退役,
    // 实名投入(PrimaryDevCell)承接"人"信息(B3e)
    test('priority badge and primary dev render', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      expect(screen.getAllByText('P2').length).toBeGreaterThanOrEqual(1);
      expect(screen.getAllByText('P1').length).toBeGreaterThanOrEqual(1);

      const childRow = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      const primary = childRow.querySelector('.req-primary')!;
      expect(primary.textContent).toContain('李四');
      // 投入窗口随人内联(月-日 ~ 月-日)
      expect(primary.textContent).toContain('11-01~11-30');
    });
  });

  describe('Lifecycle in place', () => {
    test('advances lifecycle from the row through the status menu (two clicks, not one)', async () => {
      (api.lifecycle.transition as jest.Mock).mockResolvedValue({
        data: { project: { lifecycle_state: 'designing' }, event: {} }
      });
      renderComponent();

      await waitFor(() => {
        expect(screen.getAllByText('Pending RAT').length).toBeGreaterThan(0);
      });

      // 2026-11-25 用户裁决: 状态旁一点即生效的"›"并进了菜单——状态本身是带下拉箭头的按钮
      expect(document.querySelectorAll('.lifecycle-advance-btn')).toHaveLength(0);
      const badges = document.querySelectorAll('.lifecycle-badge-btn');
      expect(badges.length).toBeGreaterThan(0);
      badges.forEach((b) => expect(b.querySelector('.lifecycle-badge-caret')).toBeInTheDocument());

      const childRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(childRow).getByTestId('lifecycle-badge-btn'));
      const menu = await screen.findByTestId('lc-state-list');
      fireEvent.click(within(menu).getByText('Designing'));

      await waitFor(() => {
        expect(api.lifecycle.transition).toHaveBeenCalledWith('proj-1a', { to: 'designing' });
      });
    });

    test('badge popover offers the full flow-free state selector', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getAllByText('Pending RAT').length).toBeGreaterThan(0);
      });

      // the badge is the button (the select option is not a button)
      const badge = screen
        .getAllByRole('button', { name: /Pending RAT/ })
        .find((b) => b.closest('.lifecycle-cell'));
      fireEvent.click(badge!);

      const selector = within(screen.getByTestId('lc-state-list'));
      ['NOK', 'Designing', 'Backlog', 'Scheduled', 'Started', 'Delivered', 'Cancelled'].forEach(
        (label) => expect(selector.getByText(label)).toBeInTheDocument()
      );
      expect(selector.getByText('current')).toBeInTheDocument();
    });
  });

  describe('Version inline edit', () => {
    test('click product part → edit → saved via projects.update', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(alphaRow).getByText('B'));

      const input = await screen.findByDisplayValue('B');
      await user.clear(input);
      await user.type(input, 'C{Enter}');

      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1', { product_version: 'C' });
      });
    });
  });

  describe('Inline editing (priority / roles / tags)', () => {
    // 旧 "staffing popover states its edit model" 的等价断言: 池机制收进
    // 实名投入弹层(B3e)——开发池 ±0.5 步进器 + 实名一档
    test('primary dev popover carries the dev pool stepper (pool mechanism moved here)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Home Rework')).toBeInTheDocument();
      });

      const childRow = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      fireEvent.click(childRow.querySelector('.req-primary')!);

      const pop = document.querySelector('.primary-pop') as HTMLElement;
      // 当前实名一档: 人 · 占用% · 窗口
      expect(within(pop).getByText('李四 · 100% · 11-01~11-30')).toBeInTheDocument();
      // 池步进器常驻,自带 ±0.5 语义(不靠猜)
      expect(within(pop).getByText('Headcount placeholder')).toBeInTheDocument();
      expect(pop.querySelector('.staff-stepper-val')!.textContent).toBe('1.0');
      expect(pop.querySelector('button[title="+0.5"]')).toBeInTheDocument();
      expect(pop.querySelector('button[title="-0.5"]')).not.toBeDisabled();
    });

    // 旧 "owner popover lists people (name + primary role) and clears" 的
    // 等价断言: 负责人弹层退役,RoleCell 弹层承接(人 · 占用% + Detach)
    test('role popover lists people (name + primary role) and detaches', async () => {
      const user = userEvent.setup(); /* 保留 userEvent: 弹层人员列表依赖
        react-query 异步流,fireEvent 不推进事件循环(2026-09-23 提速改造实测) */
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
      });

      const childRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      await user.click(childRow.querySelector('.req-role--se')!);

      const pop = await waitFor(() => {
        const el = document.querySelector<HTMLElement>('.role-pop');
        expect(el).not.toBeNull();
        return el as HTMLElement;
      });
      expect(within(pop).getByText('王后端 · 50%')).toBeInTheDocument();
      // 候选列表: 姓名 + 主角色 meta
      await waitFor(() => {
        expect(within(pop).getAllByText('陈主管').length).toBeGreaterThanOrEqual(1);
      });
      expect(within(pop).getAllByText('SE').length).toBeGreaterThanOrEqual(1);

      fireEvent.click(within(pop).getByText('Detach'));
      await waitFor(() => {
        expect(api.assignments.delete).toHaveBeenCalledWith('as-se-1');
      });
    });

    // 旧 "owner popover assigns from the unassigned row" 的等价断言
    test('role popover assigns from the unassigned row', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Beta')).toBeInTheDocument();
      });

      const betaRow = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      fireEvent.click(betaRow.querySelector('.req-role--mde')!);

      const pop = document.querySelector('.role-pop') as HTMLElement;
      // 候选就绪(角色档案到位后才可派)
      const candidate = await waitFor(() => {
        const el = within(pop).getByText('李四');
        expect(el.closest('button')).not.toBeDisabled();
        return el as HTMLElement;
      });

      // U13 两段式(2026-10-17 迁移):点击进草稿,确认才写入
      fireEvent.click(candidate);
      await waitFor(() => {
        expect(within(pop).getByText(/assignment draft/i)).toBeInTheDocument();
      });
      expect(api.assignments.create).not.toHaveBeenCalled();

      fireEvent.click(within(pop).getByRole('button', { name: /^confirm$/i }));

      await waitFor(() => {
        expect(api.people.list).toHaveBeenCalled();
        expect(api.assignments.create).toHaveBeenCalledWith(expect.objectContaining({
          project_id: 'proj-2',
          person_id: 'p-2',
          role_id: 'r-mde',
          status: 'active'
        }));
      });
    });

    test('priority popover selects P1 and persists', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(alphaRow).getByTestId('priority-edit-btn'));

      const popover = await screen.findByTestId('priority-popover');
      fireEvent.click(within(popover).getByText('Highest'));

      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1', { priority: 1 });
      });
    });

    test('tags popover toggles off and submits the full set', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(alphaRow).getByTestId('tags-edit-btn'));

      const popover = await screen.findByTestId('tags-popover');
      fireEvent.click(within(popover).getByText('Reserved'));

      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1', { tag_ids: ['2'] });
      });
    });

    test('tags popover creates a new tag and applies it', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Beta')).toBeInTheDocument();
      });

      const betaRow = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(betaRow).getByTestId('tags-edit-btn'));

      const popover = await screen.findByTestId('tags-popover');
      const input = within(popover).getByPlaceholderText('New tag…');
      await user.type(input, 'Urgent{Enter}');

      await waitFor(() => {
        expect(api.tags.create).toHaveBeenCalledWith({ name: 'Urgent' });
        expect(api.projects.update).toHaveBeenCalledWith('proj-2', { tag_ids: ['9'] });
      });
    });

    test('component cell shows value and commits via combobox', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      expect(within(alphaRow).getByText('HCCL_驱动组')).toBeInTheDocument();

      fireEvent.click(within(alphaRow).getByTestId('component-edit-btn'));
      const pop = await screen.findByTestId('component-popover');
      const input = pop.querySelector('.cell-pop-search input') as HTMLInputElement;
      await user.clear(input);
      await user.type(input, '调度组{Enter}');

      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1', { component: '调度组' });
      });
    });

    // 旧 ScaleCell(.req-scale--empty) → 评估链两格: KlocCell + EffortCell
    test('kloc & effort cells render estimation and em-dash when absent', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
      });

      const childRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      expect(childRow.querySelector('.req-kloc-num')!.textContent).toBe('4K');
      expect(childRow.querySelector('.req-effort-num')!.textContent).toBe('8');

      const betaRow = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      // 空值仍是可编辑按钮(2026-09-23 就地编辑);2026-11-25 起空格子画一条短横线,不写字
      for (const cell of ['.req-kloc', '.req-effort']) {
        expect(betaRow.querySelector(`${cell} .req-empty-dash`)).toBeInTheDocument();
        expect(betaRow.querySelector(cell)!.textContent).not.toContain('—');
      }
    });

    // I21a/F-03: parseFloat 会把 1,5 存成 1、12k 存成 12，abc 静默关面；
    // 现在非法输入保持编辑面 + 行内错误，不发 mutation。
    test('numeric cells reject malformed input without writing', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Login Rework')).toBeInTheDocument());
      const row = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      (api.projects.update as jest.Mock).mockClear();

      for (const bad of ['1,5', 'abc', '12k']) {
        fireEvent.click(row.querySelector('.req-kloc')!);
        const input = document.querySelector('.req-kloc-input') as HTMLInputElement;
        fireEvent.change(input, { target: { value: bad } });
        fireEvent.blur(input);
        await waitFor(() => expect(document.querySelector('.req-inline-edit-error')).not.toBeNull());
        expect(document.querySelector('.req-inline-edit-error')!.textContent).toContain('Enter a number');
        expect(document.querySelector('.req-kloc-input')).not.toBeNull(); // 编辑面保持
        expect(api.projects.update).not.toHaveBeenCalled();
        fireEvent.keyDown(input, { key: 'Escape' });
      }

      // 合法值正常保存
      fireEvent.click(row.querySelector('.req-kloc')!);
      const okInput = document.querySelector('.req-kloc-input') as HTMLInputElement;
      fireEvent.change(okInput, { target: { value: '1.5' } });
      fireEvent.blur(okInput);
      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1a', { estimated_kloc: 1.5 });
      });
    });

    test('I21a/§8: primary-dev cell title carries pct and window', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());
      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      const title = row.querySelector('.req-primary')!.getAttribute('title') || '';
      expect(title).toContain('100%');
      expect(title).toContain('2026-11-01');
      expect(title).toContain('2026-11-30');
    });

    test('component filter narrows rows client-side', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await pickFilter('component-filter', 'HCCL_驱动组');
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
    });

    test('I21a/F-02: every toolbar filter control has an accessible name', async () => {
      const { container } = renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      // 2026-11-24 起工具栏筛选框是应用自绘的菜单触发钮(不再是 select),同样必须有名
      const triggers = Array.from(container.querySelectorAll('.projects-toolbar .board-filter-trigger'));
      expect(triggers.length).toBe(6);
      for (const trigger of triggers) {
        const name = trigger.getAttribute('aria-label')?.trim();
        if (!name) throw new Error(`filter control without accessible name: ${trigger.outerHTML}`);
      }
      // 任务视图行里的个人视图选择器同样要有名（不在 .projects-toolbar 内）
      expect(screen.getByTestId('personal-view-select').getAttribute('aria-label')).toBeTruthy();

      // 重置按钮在筛选激活后出现，也必须有名
      await pickFilter('component-filter', 'HCCL_驱动组');
      expect(screen.getByTestId('reset-filters').getAttribute('aria-label')).toBeTruthy();
    });

    test('I21b/F-04 + I33: conflict/overdue rows carry icons whose tooltip lists who is overloaded, and a drawer risk table', async () => {
      const people = [
        { person_id: 'p-w', person_name: '王开发', role_names: 'Dev', allocation_pct: 30, person_total_pct: 265, availability_pct: 100 },
        // 可用率不是 100%：侧栏显示的利用率必须等于人员页那个数（分配 ÷ 可用率），并另列两个原始数
        { person_id: 'p-z', person_name: '张前端', role_names: 'SE, Dev', allocation_pct: 20, person_total_pct: 226, availability_pct: 80 },
        // 残缺条目：被丢弃，且丢弃的人数要显示出来
        { person_id: 'p-x', person_name: '残缺', allocation_pct: null }
      ];
      const rows = mockProjects.map((row) => ({
        has_conflict: false,
        is_overdue: false,
        conflict_people: [],
        ...row,
        ...(row.id === 'proj-1b'
          ? { has_conflict: true, is_overdue: true, conflict_people: people, planned_finish: '2026-11-19', overdue_days: 5 }
          : {})
      }));
      (api.projects.boardFeed as jest.Mock).mockResolvedValue({
        data: { data: { data: rows, total: rows.length } }
      });
      (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: rows } });
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());

      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      // 悬停提示：一人一行 —— 谁 / 利用率 / 本需求占多少；逾期 = 计划完成日 + 天数（日历日）
      expect(within(row).getByTestId('risk-icon-conflict').getAttribute('title')).toBe(
        '王开发 · Dev: load 265%, this requirement 30%\n张前端 · SE, Dev: load 282.5% (allocated 226% / available 80%), this requirement 20%'
      );
      expect(within(row).getByTestId('risk-icon-overdue').getAttribute('title')).toBe('Planned finish 2026-11-19, 5 calendar days overdue');

      // 侧栏风险区：整表
      fireEvent.click(within(row).getByTestId('row-detail-btn'));
      const drawer = await screen.findByTestId('row-detail-drawer');
      const conflictCard = within(drawer).getByTestId('drawer-risk-conflict');
      expect(conflictCard.textContent).toContain('Allocation conflict: 2 person(s) over capacity');
      const table = conflictCard.querySelector('table');
      if (!table) throw new Error('conflict card has no detail table');
      expect(table.getAttribute('aria-label')).toBe('Allocation conflict: 2 person(s) over capacity');
      expect(Array.from(table.querySelectorAll('th')).map((th) => th.textContent)).toEqual(['Person', 'Utilization', 'Share']);
      const body = Array.from(table.querySelectorAll('tbody tr')).map((tr) => Array.from(tr.querySelectorAll('td')).map((td) => td.textContent));
      expect(body[0]).toEqual(['王开发 · Dev', '265%', '30%']);
      expect(body[1][0]).toBe('张前端 · SE, Dev');
      expect(body[1][1]).toContain('282.5%');
      expect(body[1][1]).toContain('load 226%');
      expect(body[1][1]).toContain('available 80%');
      expect(body[1][2]).toBe('20%');
      expect(body).toHaveLength(2);
      // 丢弃的那一个人被说出来，而不是让"2 人"悄悄变小
      expect(within(conflictCard).getByTestId('drawer-risk-conflict-dropped').textContent).toBe('1 more person(s) have incomplete details and are not listed');
      // 三列的定义常显（不靠悬停）
      expect(conflictCard.textContent).toContain('Utilization = load ÷ availability, the same calculation as the People page');
      expect(within(drawer).getByTestId('drawer-risk-overdue').textContent).toContain('Planned finish 2026-11-19, 5 calendar days overdue');
    });

    test('I33: an overdue row names the reference date when it is not today', async () => {
      const rows = mockProjects.map((row) => ({
        has_conflict: false,
        is_overdue: false,
        conflict_people: [],
        ...row,
        ...(row.id === 'proj-1b'
          ? { is_overdue: true, planned_finish: '2026-06-01', overdue_days: 14, overdue_reference_date: '2026-06-15' }
          : {})
      }));
      (api.projects.boardFeed as jest.Mock).mockResolvedValue({
        data: { data: { data: rows, total: rows.length } }
      });
      (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: rows } });
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());

      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      expect(within(row).getByTestId('risk-icon-overdue').getAttribute('title')).toBe(
        'As of 2026-06-15: planned finish 2026-06-01, 14 calendar days overdue'
      );
    });

    test('I33: a flagged row without usable detail keeps the icons and falls back to the generic hints (old cache rows)', async () => {
      const rows = mockProjects.map((row) => ({
        has_conflict: false,
        is_overdue: false,
        ...row,
        ...(row.id === 'proj-1b' ? { has_conflict: true, is_overdue: true } : {})
      }));
      (api.projects.boardFeed as jest.Mock).mockResolvedValue({
        data: { data: { data: rows, total: rows.length } }
      });
      (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: rows } });
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());

      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      expect(within(row).getByTestId('risk-icon-conflict').getAttribute('title')).toBe(
        'This row has an allocation conflict; refresh the page to load the details'
      );
      expect(within(row).getByTestId('risk-icon-overdue').getAttribute('title')).toBe(
        'Planned completion is past the reference date and the item is not delivered/cancelled'
      );

      fireEvent.click(within(row).getByTestId('row-detail-btn'));
      const drawer = await screen.findByTestId('row-detail-drawer');
      const conflictCard = within(drawer).getByTestId('drawer-risk-conflict');
      expect(conflictCard.textContent).toContain('Conflict');
      expect(conflictCard.querySelector('table')).toBeNull();
      expect(conflictCard.textContent).not.toContain('undefined');
      expect(within(conflictCard).queryByTestId('drawer-risk-conflict-dropped')).toBeNull();
      expect(within(drawer).getByTestId('drawer-risk-overdue').textContent).toContain('Overdue');
    });

    test('I21b/F-08: dense person cells use a color dot, not the initial avatar', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Login Rework')).toBeInTheDocument());

      const seRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      expect(seRow.querySelector('.req-role--se .req-person-dot')).toBeTruthy();
      expect(seRow.querySelector('.req-role--se .req-avatar')).toBeNull();

      const pdRow = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      expect(pdRow.querySelector('.req-primary .req-person-dot')).toBeTruthy();
      expect(pdRow.querySelector('.req-primary .req-avatar')).toBeNull();
    });

    test('I23①: role popover distinguishes loading, error and empty', async () => {
      let rejectPeople: (reason: Error) => void = () => {};
      (api.people.list as jest.Mock).mockReturnValueOnce(new Promise((_, reject) => { rejectPeople = reject; }));
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Beta')).toBeInTheDocument());

      const row = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      fireEvent.click(row.querySelector('.req-role--se')!);
      await waitFor(() => expect(document.querySelector('.role-pop')?.textContent).toContain('Loading people'));
      expect(document.querySelector('.role-pop')!.textContent).not.toContain('No match');

      rejectPeople(new Error('boom'));
      await waitFor(() => expect(document.querySelector('.role-pop')?.textContent).toContain('Failed to load people'));
      expect(document.querySelector('.role-pop')!.textContent).not.toContain('No match');

      (api.people.list as jest.Mock).mockResolvedValueOnce({ data: { data: [] } });
      fireEvent.click(screen.getByRole('button', { name: /retry/i }));
      await waitFor(() => expect(document.querySelector('.role-pop')?.textContent).toContain('No match'));
    });

    test('I23①: primary popover does not turn loading/failure into "No match"', async () => {
      let rejectPeople: (reason: Error) => void = () => {};
      (api.people.list as jest.Mock).mockReturnValueOnce(new Promise((_, reject) => { rejectPeople = reject; }));
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());

      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      fireEvent.click(row.querySelector('.req-primary')!);
      await waitFor(() => expect(document.querySelector('.primary-pop')?.textContent).toContain('Loading people'));
      expect(document.querySelector('.primary-pop')!.textContent).not.toContain('No match');

      rejectPeople(new Error('boom'));
      await waitFor(() => expect(document.querySelector('.primary-pop')?.textContent).toContain('Failed to load people'));
      expect(document.querySelector('.primary-pop')!.textContent).not.toContain('No match');
    });

    test('I23②: cell popover trigger exposes aria-expanded', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Portal Home Rework')).toBeInTheDocument());

      const row = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      const trigger = row.querySelector('.req-primary') as HTMLElement;
      expect(trigger.getAttribute('aria-expanded')).toBe('false');

      fireEvent.click(trigger);
      await waitFor(() => expect(document.querySelector('.primary-pop')).not.toBeNull());
      expect(trigger.getAttribute('aria-expanded')).toBe('true');

      fireEvent.click(trigger);
      await waitFor(() => expect(document.querySelector('.primary-pop')).toBeNull());
      expect(trigger.getAttribute('aria-expanded')).toBe('false');
    });

    test('I21c/F-11: every row keeps at most five tab stops', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      const rows = Array.from(document.querySelectorAll('.requirements-row'));
      expect(rows.length).toBeGreaterThan(0);
      for (const row of rows) {
        const tabbable = Array.from(row.querySelectorAll<HTMLElement>('button, input, select, textarea, a[href], [tabindex]'))
          .filter((el) => {
            if ((el as HTMLButtonElement).disabled) return false;
            const ti = el.getAttribute('tabindex');
            return ti == null || Number(ti) >= 0;
          });
        if (tabbable.length > 5) {
          throw new Error(`${row.className}: ${tabbable.map((el) => `${el.tagName}.${el.className}[${el.getAttribute('tabindex')}]`).join(' | ')}`);
        }
      }
    });

    test('I21c/F-11: the row name opens the drawer from the keyboard', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      const name = screen.getByText('Project Beta').closest('.requirements-name-text') as HTMLElement;
      expect(name.getAttribute('tabindex')).toBe('0');
      fireEvent.keyDown(name, { key: 'Enter' });
      expect(await screen.findByTestId('row-detail-drawer')).toBeInTheDocument();
    });

    test('I21c/F-12: the empty board offers an inline create action', async () => {
      (api.projects.boardFeed as jest.Mock).mockResolvedValue({ data: { data: { data: [], total: 0 } } });
      (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
      renderComponent();

      await waitFor(() => expect(document.querySelector('.requirements-empty-add')).not.toBeNull());
      const inline = document.querySelector('.requirements-empty-add') as HTMLElement;
      fireEvent.click(inline);
      expect(await screen.findByTestId('project-modal')).toBeInTheDocument();
    });

    test('I21c: row icon actions carry accessible names', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      const row = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      const actions = Array.from(row.querySelectorAll('.requirements-actions button'));
      expect(actions.length).toBe(3);
      for (const btn of actions) {
        expect(btn.getAttribute('aria-label')?.trim()).toBeTruthy();
      }
    });

    test('I21b/③: drawer uses the table format and aggregates child rows', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      const tablePriority = alphaRow.querySelector('.req-pri')?.textContent;
      expect(tablePriority).toBeTruthy();

      fireEvent.click(within(alphaRow).getByTestId('row-detail-btn'));
      const drawer = await screen.findByTestId('row-detail-drawer');
      expect(drawer.textContent).toContain(tablePriority!);
      expect(drawer.textContent).toContain('Σ 1.5pm');
      expect(drawer.textContent).toContain('Σ 0.8pm');
      expect(drawer.textContent).toContain('1 primary dev');
      expect(drawer.textContent).toContain('Iter 2026-11');
      expect(drawer.textContent).toContain('Iter 2026-12');
    });

    test('row click does not fire when clicking edit triggers', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
      });

      const childRow = screen.getByText('Portal Login Rework').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(childRow).getByTestId('priority-edit-btn'));
      fireEvent.click(within(childRow).getByTestId('tags-edit-btn'));
      fireEvent.click(within(childRow).getByTestId('component-edit-btn'));
      // 新增触发点: SE/MDE 格与实名投入格(负责人格退役)
      fireEvent.click(childRow.querySelector('.req-role--se')!);
      fireEvent.click(childRow.querySelector('.req-primary')!);

      expect(mockNavigate).not.toHaveBeenCalled();
    });
  });

  describe('Release plan (交付计划, B3c)', () => {
    test('release cell shows only RP; iteration in separate cell', async () => {
      renderComponent();
      await waitFor(() => { expect(screen.getByText('Project Alpha')).toBeInTheDocument(); });
      const relCell = document.querySelector('.req-release');
      expect(relCell).not.toBeNull();
      // Release 列只含 VersionPart(RP),无迭代尾行
      expect(relCell?.querySelector('.req-release-iter')).toBeNull();
      // 迭代在独立格
      expect(document.querySelector('.req-iter-cell')).not.toBeNull();
    });

    test('iteration cell opens the picker and re-attaches', async () => {
      renderComponent();
      await waitFor(() => { expect(screen.getByText('Project Alpha')).toBeInTheDocument(); });
      const iterBtn = document.querySelector('.req-iter-cell .req-iter-val');
      expect(iterBtn).not.toBeNull();
      if (iterBtn) fireEvent.click(iterBtn);
      await waitFor(() => {
        expect(document.querySelector('.iter-pop')).not.toBeNull();
      });
    });

  });

  describe('SR→AR decomposition', () => {
    test('SR row renders with AR count, state distribution and child rows', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const srRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      expect(srRow).toHaveClass('requirements-row--sr');
      expect(within(srRow).getByText('(2 AR)')).toBeInTheDocument();
      // 状态分布: 1 子行待RAT + 1 已启动(SR 行不进单胶囊,页面侧状态分布)
      expect(within(srRow).getByText(/Pending RAT/)).toBeInTheDocument();
      expect(within(srRow).getByText(/Started/)).toBeInTheDocument();

      const childRows = document.querySelectorAll('.requirements-row--child');
      expect(childRows.length).toBe(2);
      expect(within(childRows[0] as HTMLElement).getByText('AR-2026-101')).toBeInTheDocument();
    });

    // 旧 "SR aggregates equal child sums (staffing & scale)" 的新列模型版:
    // 汇总只读=子行之和(规模/人力/SE/MDE/实名),同一数据源
    test('SR aggregates equal child sums (kloc/effort/roles/primary)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const srRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      // 规模/人力: 仅 proj-1a 有评估 4K/8pm;SR 自身无值 → 子行聚合推导,带 Σ 标记(db7dfb4)
      expect(srRow.querySelector('.req-kloc-num')!.textContent).toBe('Σ4K');
      expect(srRow.querySelector('.req-effort-num')!.textContent).toBe('Σ8');
      // SE/MDE: Σ粗估(1.5/0.8,单人无 ·N人 尾注)
      expect(Array.from(srRow.querySelectorAll('.req-role--agg')).map((el) => el.textContent))
        .toEqual(['Σ1.5', 'Σ0.8']);
      // 实名投入: 1 名主投入
      expect(srRow.querySelector('.req-primary--agg')!.textContent).toBe('1人');
    });

    test('SR chevron toggles children; SR row click opens its detail (same as other rows)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });
      expect(document.querySelectorAll('.requirements-row--child').length).toBe(2);

      // 折叠归箭头钮(2026-09-22 修正: SR 行点击进详情,不再折叠)
      fireEvent.click(document.querySelector('.req-sr-toggle')!);
      expect(document.querySelectorAll('.requirements-row--child').length).toBe(0);

      fireEvent.click(document.querySelector('.req-sr-toggle')!);
      expect(document.querySelectorAll('.requirements-row--child').length).toBe(2);

      fireEvent.click(screen.getByText('Project Alpha'));
      expect(mockNavigate).toHaveBeenCalledWith('/projects/proj-1');
    });

    test('decompose button opens the create modal preset to the parent', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // ＋AR 钮在名称格,display:none 悬停显示——jsdom 只断存在性/可点,
      // 不断可见性(见 App.css .req-ar-add)。产品现状: SR 名称格渲染了两个
      // ＋AR 钮(疑似重复,见报告),取第一个即可
      const srRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      const addBtns = within(srRow).getAllByTitle('Decompose into AR');
      expect(addBtns.length).toBeGreaterThanOrEqual(1);
      fireEvent.click(addBtns[0]);

      const hint = await screen.findByTestId('decompose-hint');
      expect(hint.textContent).toContain('Project Alpha');
    });

    test('number cell is inline-editable on every row type (SR/AR unified)', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Portal Home Rework')).toBeInTheDocument();
      });

      // 空外部号 → 弱化 #序号(列表截图永远携带可指代标识)
      const betaRow2 = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      expect(within(betaRow2).getByText('CAP-2')).toBeInTheDocument();

      // 子行(AR): 空 → 填 AR 号
      const childRow2 = screen.getByText('Portal Home Rework').closest('.requirements-row') as HTMLElement;
      fireEvent.click(childRow2.querySelector('.req-number-part')!);
      const input = await within(childRow2).findByRole('textbox');
      await user.type(input, 'AR-2026-999{Enter}');
      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-1b', { external_number: 'AR-2026-999' });
      });

      // 顶层行(混排: 本身就可能是 SR 或 AR 粒度): 填 SR 号
      const betaRow = screen.getByText('Project Beta').closest('.requirements-row') as HTMLElement;
      fireEvent.click(betaRow.querySelector('.req-number-part')!);
      const input2 = await within(betaRow).findByRole('textbox');
      await user.type(input2, 'SR-26-001{Enter}');
      await waitFor(() => {
        expect(api.projects.update).toHaveBeenCalledWith('proj-2', { external_number: 'SR-26-001' });
      });
    });

    test('subtype is not inline in the name cell and filters via toolbar', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // 2026-09-22 裁决: 子类型撤内联(常量重复零信息),分类走筛选
      expect(document.querySelectorAll('.requirements-subtype').length).toBe(0);

      await pickFilter('subtype-filter', '标准需求');
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();

      await pickFilter('subtype-filter', '定制需求');
      expect(screen.getByText('Project Beta')).toBeInTheDocument();
      expect(screen.queryByText('Project Alpha')).not.toBeInTheDocument();
    });

    test('search hitting a child keeps the whole tree visible', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await user.type(screen.getByTestId('search-input'), 'Portal Login');
      await waitFor(() => { // debounced filter
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
        expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
      });
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
    });
  });

  describe('Column resize (列宽拖拽)', () => {
    const lsStore = new Map<string, string>();
    beforeEach(() => {
      // jsdom 默认视口 1024 会走紧凑默认;列宽断言统一按宽屏档
      Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1900 }); // 全列档(≥1840,批 2C 内容地板门槛)
      // 本环境 localStorage 是哑实现(setItem 后 getItem 仍 undefined),装功能版
      lsStore.clear();
      Object.defineProperty(window, 'localStorage', {
        configurable: true,
        value: {
          getItem: (k: string) => lsStore.get(k) ?? null,
          setItem: (k: string, v: string) => lsStore.set(k, String(v)),
          removeItem: (k: string) => lsStore.delete(k),
          clear: () => lsStore.clear(),
          key: (i: number) => [...lsStore.keys()][i] ?? null,
          get length() { return lsStore.size; }
        }
      });
    });

    test('renders a grip on every resizable column header', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // 除操作列外全部有手柄(2026-09-23 修: 硬编码 i<10 漏掉后加列)
      const grips = screen.getAllByTestId(/^col-grip-/);
      expect(grips.map((g) => g.dataset.testid)).toEqual([
        'col-grip-name', 'col-grip-number', 'col-grip-component', 'col-grip-lifecycle',
        'col-grip-kloc', 'col-grip-effort', 'col-grip-se', 'col-grip-mde',
        'col-grip-version', 'col-grip-release', 'col-grip-iter',
        'col-grip-priority', 'col-grip-primary'
      ]);
    });

    test('persisted widths are applied as CSS vars on the table', async () => {
      localStorage.setItem('req-col-widths-v5', JSON.stringify({ version: 100, priority: 80 }));
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const table = screen.getByTestId('requirements-table');
      expect(table.style.getPropertyValue('--req-w-version')).toBe('100px');
      expect(table.style.getPropertyValue('--req-w-priority')).toBe('80px');
      // 默认宽以 REQ_COLUMNS 为准: name 236(批 2C 内容地板)
      expect(table.style.getPropertyValue('--req-w-name')).toBe('236px');
    });

    test('dragging the name column just sets its width (direct width, no elastic)', async () => {
      localStorage.setItem('req-col-widths-v5', JSON.stringify({ name: 150 }));
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // 2026-09-23 直宽裁决: 拖=直宽钉死(min/max 钳制);批 2C 后名称轨
      // minmax(w, --req-name-max) ——拖过即上限钉死(旧 --req-f-name fr 机制已废除)
      const table = screen.getByTestId('requirements-table');
      expect(table.style.getPropertyValue('--req-w-name')).toBe('150px');
      expect(table.style.getPropertyValue('--req-name-max')).toBe('150px');
    });

    test('dragging a column pins its width (no cap mechanism)', async () => {
      localStorage.setItem('req-col-widths-v5', JSON.stringify({ component: 200 }));
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // 2026-09-23 直宽裁决: 无 cap 机制,拖宽不再写 --req-cap-*
      const table = screen.getByTestId('requirements-table');
      expect(table.style.getPropertyValue('--req-w-component')).toBe('200px');
      expect(table.style.getPropertyValue('--req-cap-component')).toBe('');
    });

    test('double-click on a grip resets that column and persists the change', async () => {
      localStorage.setItem('req-col-widths-v5', JSON.stringify({ component: 150 }));
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const table = screen.getByTestId('requirements-table');
      expect(table.style.getPropertyValue('--req-w-component')).toBe('150px');

      fireEvent.dblClick(screen.getByTestId('col-grip-component'));

      // 重置回 REQ_COLUMNS 默认: component def[0]=96（批 2C 内容地板）
      await waitFor(() => {
        expect(table.style.getPropertyValue('--req-w-component')).toBe('96px');
      });
      expect(JSON.parse(localStorage.getItem('req-col-widths-v5')!)).toEqual({});
    });
  });

  describe('Operations', () => {
    test('edit icon opens the project modal', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      fireEvent.click(within(alphaRow).getByTitle('Edit'));

      await waitFor(() => {
        expect(screen.getByTestId('project-modal')).toBeInTheDocument();
        expect(screen.getByText('Edit Project')).toBeInTheDocument();
      });
    });

    test('delete is a two-click confirm (zero modal)', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      const deleteBtn = within(alphaRow).getByTitle('Delete');
      fireEvent.click(deleteBtn);

      // First click arms, second click executes — no window.confirm
      expect(api.projects.delete).not.toHaveBeenCalled();
      const confirmBtn = within(alphaRow).getByTitle('Confirm');
      fireEvent.click(confirmBtn);

      await waitFor(() => {
        expect(api.projects.delete).toHaveBeenCalledWith('proj-1');
      });
    });

    test('row click navigates to project detail', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Beta')).toBeInTheDocument();
      });

      fireEvent.click(screen.getByText('Project Beta'));
      expect(mockNavigate).toHaveBeenCalledWith('/projects/proj-2');
    });
  });

  describe('Filters', () => {
    test('search narrows rows client-side', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await user.type(screen.getByTestId('search-input'), 'Alpha');
      await waitFor(() => {
        expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
      });
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
    });

    test('count summary discloses the AR subtotal (口径不沉默)', async () => {
      renderComponent();
      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });
      expect(screen.getByText(/2 requirements \+ 2 AR/)).toBeInTheDocument();
    });

    test('filtered-empty differs from no-data and offers one-click clear', async () => {
      const user = userEvent.setup();
      renderComponent();
      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await user.type(screen.getByTestId('search-input'), 'ZZZ-no-hit');
      await waitFor(() => { // debounced filter
        expect(screen.getByText(/No matching items/)).toBeInTheDocument();
      });

      fireEvent.click(document.querySelector('.requirements-empty-clear') as HTMLButtonElement);
      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });
    });

    test('tags render inline in the name cell; chip click filters, click again clears (Q1-B/Q3)', async () => {
      renderComponent();
      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });
      const alphaRow = screen.getByText('Project Alpha').closest('.requirements-row') as HTMLElement;
      // 2 枚常态全量可见(治理后常态),不再折叠
      expect(within(alphaRow).getByText('Reserved')).toBeInTheDocument();
      expect(within(alphaRow).getByText('Urgent')).toBeInTheDocument();
      expect(within(alphaRow).queryByText('+1')).not.toBeInTheDocument();

      // chip 点击 = 按此标签过滤(无标签的 Beta 隐藏)
      fireEvent.click(within(alphaRow).getByText('Reserved'));
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();

      // 再点同枚取消
      fireEvent.click(within(alphaRow).getByText('Reserved'));
      expect(screen.getByText('Project Beta')).toBeInTheDocument();
    });

    test('decorative pencils are gone everywhere (2026-09-23 裁决: 点击即知可编辑)', async () => {
      renderComponent();
      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });
      // 纯提示铅笔全灭;唯一保留的是标签格的编辑入口按钮(--act,可点击本体)
      expect(document.querySelectorAll('.req-pencil:not(.req-pencil--act)').length).toBe(0);
    });

    test('search by external number locates the tree (parent or child hit)', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      await user.type(screen.getByTestId('search-input'), 'AR-2026-101');
      await waitFor(() => { // debounced: filter applies after the 150ms quiet window
        expect(screen.getByText('Portal Login Rework')).toBeInTheDocument();
        expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
      });
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
    });

    test('search by reference code locates the row (#序号)', async () => {
      const user = userEvent.setup();
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('Project Alpha')).toBeInTheDocument();
      });

      // CAP-1 = seq_number 精确命中 Alpha(#N 旧格式仍兼容)
      await user.type(screen.getByTestId('search-input'), 'CAP-1');
      await waitFor(() => { // debounced filter
        expect(screen.queryByText('Project Beta')).not.toBeInTheDocument();
      });
      expect(screen.getByText('Project Alpha')).toBeInTheDocument();
    });

    test('lifecycle filter passes through to the API', async () => {
      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('lifecycle-filter')).toBeInTheDocument();
      });

      await pickFilter('lifecycle-filter', 'designing');

      await waitFor(() => {
        // the board fetches from board-feed (P7 single-request source)
        expect(api.projects.boardFeed).toHaveBeenLastCalledWith(
          expect.objectContaining({ lifecycle_state: 'designing' })
        );
      });
    });
  });

  describe('States', () => {
    test('shows loading state (column-shaped skeleton)', () => {
      (api.projects.boardFeed as jest.Mock).mockImplementation(() => new Promise(() => {}));
      renderComponent();
      // 骨架屏 6 行 × 单元格占位(列形状,替代旧的转圈 spinner)
      expect(document.querySelectorAll('.req-skeleton-row').length).toBe(6);
      expect(document.querySelectorAll('.req-skeleton-cell').length).toBeGreaterThan(0);
      expect(document.querySelector('.req-skeleton')?.getAttribute('aria-busy')).toBe('true');
    });

    test('shows error state with a retry action', async () => {
      (api.projects.boardFeed as jest.Mock).mockRejectedValueOnce(new Error('Failed to load'));
      renderComponent();

      await waitFor(() => {
        expect(screen.getByTestId('error-message')).toBeInTheDocument();
      });
      expect(screen.getByRole('button', { name: /reload|重新加载/i })).toBeInTheDocument();
    });

    test('shows empty state when no demand items', async () => {
      (api.projects.boardFeed as jest.Mock).mockResolvedValueOnce({ data: { data: { data: [], total: 0 } } });
      renderComponent();

      await waitFor(() => {
        expect(screen.getByText('No requirements')).toBeInTheDocument();
      });
    });
  });

  // 2026-10-11 批量选择与批量操作: 统一闭包(勾 SR=整棵子树),条上计数=作用行数
  describe('Bulk selection & operations (批量选择)', () => {
    const rowCheckbox = (index: number) =>
      document.querySelectorAll('.requirements-row .req-select .req-checkbox')[index] as HTMLElement;
    const headerCheckbox = () =>
      document.querySelector('.requirements-thead .req-select .req-checkbox') as HTMLElement;
    /** 行序(平铺排序后): 0=Beta(plain P1) 1=Alpha(SR) 2=1a(child) 3=1b(child) */

    test('checking an SR selects its whole subtree — bar counts children too', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(1)); // SR 行
      expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument();
      // 闭包: proj-1 + 1a + 1b = 3 项
      expect(screen.getByTestId('req-bulk-bar').textContent).toContain('3 selected');
      expect(rowCheckbox(1).dataset.state).toBe('checked');
      expect(rowCheckbox(2).dataset.state).toBe('checked');
      // aria 计数=子项数,不含 SR 自身(审视#5: 原先多报 1)
      expect(rowCheckbox(1).getAttribute('aria-label')).toContain('2 child items');
    });

    test('partial subtree → SR & header show indeterminate; header select-all covers all rows', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(2)); // 仅子行 1a
      expect(rowCheckbox(1).dataset.state).toBe('indeterminate');
      expect(headerCheckbox().dataset.state).toBe('indeterminate');
      expect(screen.getByTestId('req-bulk-bar').textContent).toContain('1 selected');

      fireEvent.click(headerCheckbox()); // 全选当前筛选
      expect(screen.getByTestId('req-bulk-bar').textContent).toContain('4 selected');
      expect(headerCheckbox().dataset.state).toBe('checked');

      fireEvent.click(headerCheckbox()); // 再点全清
      expect(screen.queryByTestId('req-bulk-bar')).not.toBeInTheDocument();
    });

    test('checkbox click does not navigate (row click still opens detail)', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(0));
      expect(mockNavigate).not.toHaveBeenCalled();
      fireEvent.click(document.querySelectorAll('.requirements-row')[0]);
      expect(mockNavigate).toHaveBeenCalled();
    });

    test('batch priority applies to the full selection via batch-update', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(0)); // Beta
      fireEvent.click(screen.getByTestId('bulk-priority-btn'));
      await waitFor(() => {
        expect(document.querySelector('[data-testid="bulk-priority-btn-popover"]')).toBeInTheDocument();
      });
      const p1Item = Array.from(
        document.querySelectorAll('[data-testid="bulk-priority-btn-popover"] .cell-pop-item')
      ).find((b) => b.textContent?.includes('P1')) as HTMLElement;
      fireEvent.click(p1Item);

      await waitFor(() => {
        expect(api.projects.batchUpdate).toHaveBeenCalledWith(['proj-2'], { priority: 1 });
      });
    });

    test('batch version: input applies; empty input offers explicit clear', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(0));
      fireEvent.click(screen.getByTestId('bulk-product_version-btn'));
      await waitFor(() => {
        expect(document.querySelector('.bulk-version-input')).toBeInTheDocument();
      });
      const input = document.querySelector('.bulk-version-input') as HTMLInputElement;
      // 空输入 → 按钮文案显式"清空 N 项"(准破坏性可见)
      const applyBtn = () => document.querySelector('.bulk-apply-btn') as HTMLElement;
      expect(applyBtn().textContent).toContain('Clear 1 items');

      fireEvent.change(input, { target: { value: 'B' } });
      expect(applyBtn().textContent).toContain('Apply to 1 items');
      fireEvent.click(applyBtn());

      await waitFor(() => {
        expect(api.projects.batchUpdate).toHaveBeenCalledWith(['proj-2'], { product_version: 'B' });
      });
    });

    test('batch tags: add chips submit add/remove sets; remove section lists tags on selection', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(1)); // SR 子树( proj-1 带 Reserved/Urgent 标签)
      fireEvent.click(screen.getByTestId('bulk-tags-btn'));
      await waitFor(() => {
        expect(document.querySelector('[data-testid="bulk-tags-btn-popover"]')).toBeInTheDocument();
      });
      // 移除段候选=选中项身上的标签(Reserved 在 mock tags 里);
      // 按段圈定——add 段同名 chip 也在 DOM,不能混点
      const removeSection = Array.from(document.querySelectorAll('.bulk-tags-section'))[1];
      const removeChips = Array.from(removeSection.querySelectorAll('.bulk-tag-chip'))
        .filter((c) => c.textContent?.includes('Reserved'));
      expect(removeChips.length).toBeGreaterThan(0);

      fireEvent.click(removeChips[0]); // 加入移除集(chip 变红)
      fireEvent.click(document.querySelector('.bulk-apply-btn')!);

      await waitFor(() => {
        expect(api.projects.batchUpdate).toHaveBeenCalledWith(
          ['proj-1', 'proj-1a', 'proj-1b'],
          { add_tag_ids: [], remove_tag_ids: ['1'] }
        );
      });
    });

    test('batch iteration sends full id list (server skips SR rows)', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(1)); // SR 子树
      fireEvent.click(screen.getByTestId('bulk-iteration-btn'));
      // 迭代列表是异步 query——等目标项渲染出来再点
      await waitFor(() => {
        const hit = Array.from(
          document.querySelectorAll('[data-testid="bulk-iteration-btn-popover"] .cell-pop-item')
        ).find((b) => b.textContent?.includes('Iter 2026-11'));
        expect(hit).toBeInTheDocument();
      });
      const iterItem = Array.from(
        document.querySelectorAll('[data-testid="bulk-iteration-btn-popover"] .cell-pop-item')
      ).find((b) => b.textContent?.includes('Iter 2026-11')) as HTMLElement;
      fireEvent.click(iterItem);

      await waitFor(() => {
        expect(api.projects.batchUpdate).toHaveBeenCalledWith(
          ['proj-1', 'proj-1a', 'proj-1b'],
          { iteration_id: 'iter-11' }
        );
      });
    });

    test('batch delete is two-click confirm, then clears selection', async () => {
      (api.projects.batchDelete as jest.Mock).mockResolvedValueOnce({
        data: { deleted: 1, items: [{ id: 'proj-2', name: 'Project Beta' }] }
      });
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(0)); // Beta
      const delBtn = screen.getByTestId('bulk-delete-btn');
      expect(delBtn.textContent).toBe('Delete');
      fireEvent.click(delBtn); // 第一次: 进入确认态
      expect(delBtn.textContent).toContain('Delete 1?'); // U18: 确认文案带 SR/AR 构成
      fireEvent.click(delBtn); // 第二次: 执行

      await waitFor(() => {
        expect(api.projects.batchDelete).toHaveBeenCalledWith(['proj-2']);
      });
      // 删除成功后选择清除,条退场
      await waitFor(() => {
        expect(screen.queryByTestId('req-bulk-bar')).not.toBeInTheDocument();
      });
    });

    test('row-level delete reconciles selection — dead ids never enter a batch payload (审视#1)', async () => {
      // 数据源可变: 删除成功后刷新返回不含已删行的列表(对账的输入)
      let current = mockProjects;
      (api.projects.list as jest.Mock).mockImplementation(() => Promise.resolve({ data: { data: current } }));
      (api.projects.boardFeed as jest.Mock).mockImplementation(() =>
        Promise.resolve({ data: { data: { data: current, total: current.length } } }));
      (api.projects.delete as jest.Mock).mockImplementation((id: string) => {
        current = current.filter((p) => p.id !== id);
        return Promise.resolve({ data: {} });
      });
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(2)); // 1a
      fireEvent.click(rowCheckbox(3)); // 1b
      expect(screen.getByTestId('req-bulk-bar').textContent).toContain('2 selected');

      // 行内两击删除 1a(不经批量条)——原先死 id 留在选择集毒化后续批量
      const delBtn = document.querySelectorAll('.requirements-row .req-icon-btn[title="Delete"]')[2] as HTMLElement;
      fireEvent.click(delBtn);
      fireEvent.click(delBtn); // 确认击
      await waitFor(() => expect(api.projects.delete).toHaveBeenCalledWith('proj-1a'));

      // 对账: 死 id 移出选择集,条计数回落(全有或全无的 400 不再可能)
      await waitFor(() => expect(screen.getByTestId('req-bulk-bar').textContent).toContain('1 selected'));
    });

    test('tags add/remove same tag: one side disables the other (server remove-wins made visible, 审视#7)', async () => {
      renderComponent();
      await waitFor(() => expect(screen.getByText('Project Alpha')).toBeInTheDocument());

      fireEvent.click(rowCheckbox(1)); // Alpha 子树(行上有 Reserved 标签)
      fireEvent.click(screen.getByTestId('bulk-tags-btn'));
      await waitFor(() => expect(screen.getByTestId('bulk-tags-btn-popover')).toBeInTheDocument());

      const pop = screen.getByTestId('bulk-tags-btn-popover');
      const sections = pop.querySelectorAll('.bulk-tags-section');
      const addChip = [...sections[0].querySelectorAll('.bulk-tag-chip')]
        .find((c) => c.textContent?.includes('Reserved')) as HTMLButtonElement;
      const removeChip = [...sections[1].querySelectorAll('.bulk-tag-chip')]
        .find((c) => c.textContent?.includes('Reserved')) as HTMLButtonElement;
      expect(removeChip.disabled).toBe(false);

      fireEvent.click(addChip); // add 段勾 Reserved
      await waitFor(() => expect(removeChip.disabled).toBe(true)); // 对侧同步禁用
    });
  });
});

// ── U15 任务视图(IP-06d,2026-10-17):六视图=服务端事实的行级谓词, ──
// chips 计数与树过滤同源;个人视图 localStorage 保存/恢复/删除。
describe('Task views (U15)', () => {
  const viewRows = [
    {
      id: 'sr-1', seq_number: 11, name: 'Clean SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: null, lifecycle_warnings: [], tags: []
    },
    {
      id: 'ar-1a', seq_number: 12, name: 'Backlog AR', parent_id: 'sr-1',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [], tags: []
    },
    {
      id: 'ar-1b', seq_number: 13, name: 'Conflicted Estimate AR', parent_id: 'sr-1',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_LOC_ESTIMATE'],
      primary_dev: { person_name: '李四' }, has_conflict: true, tags: []
    },
    {
      id: 'sr-2', seq_number: 14, name: 'Rat SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'pending_rat', lifecycle_warnings: [],
      design_estimates: { se: 1, mde: null }, tags: []
    },
    {
      id: 'sr-3', seq_number: 15, name: 'Backfill SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'delivered', lifecycle_warnings: ['DESIGN_NOT_BACKFILLED'],
      primary_dev: { person_name: '王五' }, tags: []
    }
  ];

  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: viewRows, total: viewRows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: viewRows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
  });

  test('六 chips 计数来自行级事实(一每视图),与树过滤同源', async () => {
    // I21a/F-10: 风险字段必须完整才能计数——先补齐布尔，计数断言才成立
    const completeRows = viewRows.map((row) => ({ has_conflict: false, is_overdue: false, ...row }));
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: completeRows, total: completeRows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: completeRows } });
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());

    expect(screen.getByTestId('task-view-pendingDecision').textContent).toContain('1');
    expect(screen.getByTestId('task-view-pendingEstimate').textContent).toContain('1');
    expect(screen.getByTestId('task-view-pendingStaffing').textContent).toContain('1');
    expect(screen.getByTestId('task-view-hasConflict').textContent).toContain('1');
    expect(screen.getByTestId('task-view-pendingSchedule').textContent).toContain('1');
    expect(screen.getByTestId('task-view-pendingBackfill').textContent).toContain('1');
  });

  test('I21a/F-10: 风险字段缺失时 chip 显"数据不可用"而非 0', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());

    for (const id of ['hasConflict', 'overdue']) {
      const count = screen.getByTestId(`task-view-${id}`).querySelector('.task-view-count')!;
      expect(count.textContent).toBe('—');
      expect(count.getAttribute('data-unknown')).toBe('true');
    }
  });

  test('I21b/④: counts-overlap label is visible and the risk pair is separated', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());

    const group = screen.getByTestId('task-views');
    expect(group.textContent).toContain('Task views (counts may overlap)');
    expect(group.querySelector('.task-views-sep')).toBeTruthy();
  });

  test('点 chip 过滤=树语义(命中 AR 的整树保留为上下文,含未命中兄弟),再点取消恢复', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());
    expect(screen.getByText('Conflicted Estimate AR')).toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-view-pendingSchedule'));
    // 命中树(srp-1)整棵保留: 命中 AR + SR 上下文 + 未命中兄弟 AR(上下文行,
    // 命中/上下文的视觉区分属 U19);其他树整棵隐藏
    await waitFor(() => expect(screen.queryByText('Rat SR')).not.toBeInTheDocument());
    expect(screen.getByText('Backlog AR')).toBeInTheDocument();
    expect(screen.getByText('Clean SR')).toBeInTheDocument();
    expect(screen.getByText('Conflicted Estimate AR')).toBeInTheDocument();
    expect(screen.queryByText('Backfill SR')).not.toBeInTheDocument();

    fireEvent.click(screen.getByTestId('task-view-pendingSchedule')); // 再点取消
    await waitFor(() => expect(screen.getByText('Rat SR')).toBeInTheDocument());
    expect(screen.getByText('Conflicted Estimate AR')).toBeInTheDocument();
  });

  test('chips 与属性筛选 AND 组合;reset 一并清任务视图', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('task-view-hasConflict'));
    await waitFor(() => expect(screen.getByText('Conflicted Estimate AR')).toBeInTheDocument());
    expect(screen.queryByText('Rat SR')).not.toBeInTheDocument();

    // reset 出现(任务视图活跃即计入)并清空两者
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(screen.getByText('Rat SR')).toBeInTheDocument());
    expect(screen.getByText('Conflicted Estimate AR')).toBeInTheDocument();
  });

  test('个人视图:保存当前(任务视图+属性筛选)→改动→恢复→删除', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());

    // 组合一个上下文:任务视图 pendingBackfill + 生命周期筛选
    fireEvent.click(screen.getByTestId('task-view-pendingBackfill'));
    await waitFor(() => expect(screen.queryByText('Rat SR')).not.toBeInTheDocument());
    await pickFilter('lifecycle-filter', 'delivered');
    // lifecycle 键换→重取→骨架屏一瞬: 等"筛后内容"而非"目标消失"(消失在骨架态假真)
    await waitFor(() => expect(screen.getByText('Backfill SR')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Clean SR')).not.toBeInTheDocument());

    // 保存为 'my-queue'
    fireEvent.click(screen.getByTestId('personal-view-save'));
    fireEvent.change(screen.getByTestId('personal-view-name'), { target: { value: 'my-queue' } });
    fireEvent.click(screen.getByTestId('personal-view-confirm'));
    await rtlWaitFor(async () => {
      expect(await selectOptionValues('personal-view-select')).toContain('my-queue');
    });

    // 打散上下文
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(screen.getByText('Rat SR')).toBeInTheDocument());

    // 恢复 my-queue：同值再选不会触发 onChange（原生下拉在真实浏览器里同样如此——旧用例
    // 用合成 change 绕过了这一层），先清回占位再选回，走真实用户能做的路径
    await pickSelectOption('personal-view-select', '');
    await pickSelectOption('personal-view-select', 'my-queue');
    await waitFor(() => expect(screen.getByText('Backfill SR')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Rat SR')).not.toBeInTheDocument());
    // 筛选框全文里还有撑宽度的隐藏候选文字，当前值只看这一格
    expect(document.querySelector('[data-testid="lifecycle-filter"] .board-filter-trigger-current')).toHaveTextContent('Delivered');

    // 删除
    fireEvent.click(screen.getByTestId('personal-view-delete'));
    await rtlWaitFor(async () => {
      expect(await selectOptionValues('personal-view-select')).not.toContain('my-queue');
    });
  });

  test('localStorage 按 profile 分键:不同 currentUser 互不可见', async () => {
    window.localStorage.setItem('capacinator-req-personal-views:user-a',
      JSON.stringify([{ name: 'shared', taskView: 'hasConflict', filters: {} }]));
    renderBoard(); // 测试环境无 UserProvider → currentUser null → default 键
    await waitFor(() => expect(screen.getByText('Clean SR')).toBeInTheDocument());
    expect(await selectOptionValues('personal-view-select')).not.toContain('shared');
  });
});

// ── U16 列预设+行详情(IP-06d,2026-10-18): 预设=JS 渲染驱动隐藏(默认档走 ──
// CSS 媒体查询,零回归);选择/名称/状态三列任何预设不藏;隐藏字段由可键盘
// 到达的行详情侧栏承接,不靠 title。
// 档位确定性:某前序测试将 innerWidth 设 1700 未还原——本 describe 显式
// 钉 1700(全列档,无档位隐藏),断言纯预设集语义(∪空集)。
describe('Column presets & row detail (U16)', () => {
  const u16Rows = [
    {
      id: 'sr-u16', seq_number: 21, name: 'U16 Feature SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'in_iteration',
      lifecycle_warnings: ['NO_LOC_ESTIMATE', 'DEV_NO_MDE'],
      external_number: 'SR-2026-777', component: 'HCCL_驱动组',
      product_version: 'B', release_version: '26.RP4', priority: 2,
      estimation_summary: { kloc: 4, pm: 8 },
      design_estimates: { se: 0.5, mde: null },
      se_assignment: { person_name: '陈设计', allocation_pct: 25 },
      mde_assignment: null,
      primary_dev: { person_name: '李开发', allocation_pct: 100 },
      iteration: { id: 'it-1', name: '26FW43', start_date: '2026-10-19', end_date: '2026-11-16' },
      tags: [{ id: 1, name: 'Reserved', color: '#f59e0b' }]
    },
    {
      id: 'ar-u16', seq_number: 22, name: 'U16 Child AR', parent_id: 'sr-u16',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'scheduled', lifecycle_warnings: [],
      external_number: 'AR-2026-778', component: 'HCCL_驱动组',
      product_version: 'B', release_version: '26.RP4', priority: 3,
      tags: []
    }
  ];

  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1700 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: u16Rows, total: u16Rows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: u16Rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
  });

  const HEADER_LABELS: Record<string, string> = {
    name: 'Name', number: 'Req. No.', component: 'Component', lifecycle: 'Lifecycle',
    kloc: 'KLOC', effort: 'Effort (PM)', se: 'SE', mde: 'MDE',
    version: 'Version', release: 'Release', iter: 'Iteration', priority: 'Priority', primary: 'Lead dev'
  };
  const setPreset = async (v: string) => pickSelectOption('col-preset-select', v);

  const headText = () => document.querySelector('.requirements-thead')?.textContent ?? '';

  test('默认档: 全列表头在 DOM(档位视觉隐藏由 CSS 管,与既有行为一致)', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    for (const label of Object.values(HEADER_LABELS)) {
      expect(headText()).toContain(label);
    }
  });

  test('评估预设: 藏 组件/迭代/实名(+紧凑档编号/交付),名称与状态受保护', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    await setPreset('estimate');
    await waitFor(() => expect(headText()).not.toContain('Component'));
    // 预设集(1700 全列档∪空集): component/iter/primary 藏
    expect(headText()).not.toContain('Lead dev');
    expect(headText()).not.toContain('Iteration');
    // 非预设列仍在(1700 档无联合隐藏;批 2C 后 1700=中档,预设不吃档位隐藏)
    expect(headText()).toContain('Req. No.');
    expect(headText()).toContain('Release');
    // 受保护三列 + 评估域列仍在
    expect(headText()).toContain('Name');
    expect(headText()).toContain('Lifecycle');
    expect(headText()).toContain('KLOC');
    expect(headText()).toContain('SE');
    expect(headText()).toContain('MDE');
    // 隐藏列的单元格也从行 DOM 消失(不是仅视觉隐藏)
    expect(document.querySelector('.requirements-component-btn')).toBeNull();
  });

  test('配人预设: 藏 编号/组件/版本/RP/迭代(+档位),SE/MDE/实名投入保留', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    await setPreset('staffing');
    await waitFor(() => expect(headText()).not.toContain('Version'));
    expect(headText()).not.toContain('Req. No.');
    expect(headText()).not.toContain('Release');
    expect(headText()).not.toContain('Iteration');
    expect(headText()).toContain('Lead dev'); // 配人域列(1700 档无联合隐藏)
    expect(headText()).toContain('SE');
    expect(headText()).toContain('MDE');
    expect(headText()).toContain('Name');
    expect(headText()).toContain('Lifecycle');
  });

  test('交付预设: 藏 编号/组件/规模/人力/SE/MDE,版本/RP/迭代保留', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    await setPreset('delivery');
    await waitFor(() => expect(headText()).not.toContain('KLOC'));
    expect(headText()).not.toContain('Effort (PM)');
    expect(headText()).not.toContain('SE');
    expect(headText()).not.toContain('MDE');
    expect(headText()).not.toContain('Req. No.');
    expect(headText()).not.toContain('Component');
    expect(headText()).toContain('Version');
    expect(headText()).toContain('Lifecycle');
    expect(headText()).toContain('Priority');
  });

  test('预设持久化 + 恢复默认', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    await setPreset('estimate');
    await waitFor(() => expect(headText()).not.toContain('Component'));
    expect(window.localStorage.getItem('req-col-preset-v1')).toBe('"estimate"');

    await setPreset('default');
    await waitFor(() => expect(headText()).toContain('Component'));
    expect(window.localStorage.getItem('req-col-preset-v1')).toBe('"default"');
  });

  test('I21b/F-06: the header menu resets persisted column widths from the keyboard path', async () => {
    window.localStorage.setItem('req-col-widths-v5', JSON.stringify({ priority: 90 }));
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());

    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Columns'));
    fireEvent.click(await screen.findByText('Reset column widths'));
    await waitFor(() => expect(window.localStorage.getItem('req-col-widths-v5')).toBeNull());
  });

  // ── 列开关(2026-11-25 用户裁决): 默认档下逐列勾选显示或隐藏,自动记住,随"我的视图"保存 ──
  const openColumnMenu = async () => {
    const user = userEvent.setup();
    await user.click(screen.getByLabelText('Columns'));
    return within(await screen.findByRole('menu'));
  };
  const closeMenus = async () => {
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
  };
  const storedHidden = () => JSON.parse(window.localStorage.getItem('req-col-hidden-v1') ?? 'null');

  test('列开关: 取消勾选一列 → 表头和行里都不再有它; 记住; 重开页面仍在; 勾回来恢复', async () => {
    const first = renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    expect(headText()).toContain('Release');

    let menu = await openColumnMenu();
    fireEvent.click(menu.getByTestId('col-toggle-release'));
    await waitFor(() => expect(headText()).not.toContain('Release'));
    // 行里的格子也消失,不是只藏了表头
    expect(document.querySelectorAll('.requirements-row .req-col--release')).toHaveLength(0);
    // 勾完不关菜单,可以接着勾别的
    expect(screen.getByRole('menu')).toBeInTheDocument();
    expect(storedHidden()).toEqual(['release']);
    await closeMenus();
    first.unmount();

    // 重开页面: 记住的开关生效
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    expect(headText()).not.toContain('Release');

    menu = await openColumnMenu();
    expect(menu.getByTestId('col-toggle-release')).toHaveAttribute('aria-checked', 'false');
    fireEvent.click(menu.getByTestId('col-toggle-release'));
    await waitFor(() => expect(headText()).toContain('Release'));
    expect(storedHidden()).toEqual([]);
  });

  test('列开关: 选择/名称/状态/操作不在开关里; 预设下由预设决定(全部置灰)', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    let menu = await openColumnMenu();
    for (const kept of ['select', 'name', 'lifecycle', 'actions']) {
      expect(menu.queryByTestId(`col-toggle-${kept}`)).toBeNull();
    }
    expect(menu.getAllByTestId(/^col-toggle-/)).toHaveLength(11);
    await closeMenus();

    await setPreset('estimate');
    await waitFor(() => expect(headText()).not.toContain('Component'));
    menu = await openColumnMenu();
    menu.getAllByTestId(/^col-toggle-/).forEach((item) => expect(item).toHaveAttribute('data-disabled'));
    // 评估视图自己藏了实名投入: 菜单如实显示未勾选,但不允许在这里改
    expect(menu.getByTestId('col-toggle-primary')).toHaveAttribute('aria-checked', 'false');
    expect(menu.getByTestId('col-toggle-release')).toHaveAttribute('aria-checked', 'true');
  });

  test('列开关: 窗口窄时按档位隐藏的列不在这里强行显示(置灰且未勾选)', async () => {
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1500 });
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    const menu = await openColumnMenu();
    expect(menu.getByTestId('col-toggle-number')).toHaveAttribute('data-disabled');
    expect(menu.getByTestId('col-toggle-number')).toHaveAttribute('aria-checked', 'false');
    expect(menu.getByTestId('col-toggle-kloc')).not.toHaveAttribute('data-disabled');
    expect(menu.getByTestId('col-toggle-kloc')).toHaveAttribute('aria-checked', 'true');
    // 不写进"记住的开关": 换宽窗口后它自己会回来
    expect(storedHidden()).toBeNull();
  });

  test('个人视图连同列开关一起保存和恢复', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());

    let menu = await openColumnMenu();
    fireEvent.click(menu.getByTestId('col-toggle-release'));
    await waitFor(() => expect(headText()).not.toContain('Release'));
    await closeMenus();

    fireEvent.click(screen.getByTestId('personal-view-save'));
    fireEvent.change(screen.getByTestId('personal-view-name'), { target: { value: 'no-release' } });
    fireEvent.click(screen.getByTestId('personal-view-confirm'));
    await rtlWaitFor(async () => {
      expect(await selectOptionValues('personal-view-select')).toContain('no-release');
    });

    // 把列勾回来,再恢复视图: 视图记住的是"藏了交付计划"
    menu = await openColumnMenu();
    fireEvent.click(menu.getByTestId('col-toggle-release'));
    await waitFor(() => expect(headText()).toContain('Release'));
    await closeMenus();

    // 同值再选不会触发 onChange：先清回占位再选回（真实用户路径）
    await pickSelectOption('personal-view-select', '');
    await pickSelectOption('personal-view-select', 'no-release');
    await waitFor(() => expect(headText()).not.toContain('Release'));
    expect(storedHidden()).toEqual(['release']);
  });

  test('行详情:按钮打开侧栏,隐藏字段(编号/组件/完整告警)可见,Esc 关闭', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());

    fireEvent.click(screen.getAllByTestId('row-detail-btn')[0]);
    const drawer = await waitFor(() => screen.getByTestId('row-detail-drawer'));
    // 隐藏字段在侧栏完整可见——不再只靠 title(within 收窄:行内编号按钮同文)
    expect(within(drawer).getByText('SR-2026-777')).toBeInTheDocument();
    expect(within(drawer).getByText('HCCL_驱动组')).toBeInTheDocument();
    // 完整告警文案(不是截断 chip)
    expect(drawer.textContent).toContain('Scheduled / in iteration but no LOC estimation');
    expect(drawer.textContent).toContain('Primary dev assigned but no MDE pairing');
    // 迭代窗口与实名投入
    expect(drawer.textContent).toContain('26FW43');
    expect(drawer.textContent).toContain('李开发');
    expect(drawer.textContent).toContain('100%');
    // 键盘: Esc 关闭(监听在 document 上)
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('row-detail-drawer')).not.toBeInTheDocument());
  });

  test('SR 行详情列出子行名称', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('U16 Feature SR')).toBeInTheDocument());
    // 展开树(默认展开?——先点开 SR 折叠钮保险),再开 SR 详情
    fireEvent.click(screen.getAllByTestId('row-detail-btn')[0]);
    await waitFor(() => screen.getByTestId('row-detail-drawer'));
    // SR 的详情含子行清单
    expect(screen.getByTestId('row-detail-drawer').textContent).toContain('U16 Child AR');
  });
});

// ── 状态菜单(2026-11-25 用户裁决): 一点即生效的"›"并进菜单;没有需求编号时"已启动"置灰 ──
describe('Status menu (2026-11-25)', () => {
  const row = (over: Record<string, any>) => ({
    id: 's-1', seq_number: 50, name: 'Status Item', parent_id: null,
    project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
    priority: 1, tags: [], estimation_summary: null, external_number: null, component: null, ...over,
  });
  const renderRows = (rows: any[]) => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 2546 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({ data: { data: { data: rows, total: rows.length } } });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [{ id: 'r-dev', name: '开发' }] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.lifecycle.transition as jest.Mock).mockResolvedValue({ data: { project: {}, event: {} } });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Projects />
      </QueryClientProvider>
    );
  };
  const openMenu = async () => {
    await waitFor(() => expect(screen.getByText('Status Item')).toBeInTheDocument());
    const r = screen.getByText('Status Item').closest('.requirements-row') as HTMLElement;
    fireEvent.click(within(r).getByTestId('lifecycle-badge-btn'));
    return within(await screen.findByTestId('lc-state-list'));
  };

  test('without a requirement number "Started" is offered but locked, and says why', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', lifecycle_warnings: ['NO_ITERATION_NUMBER'] })]);
    const menu = await openMenu();
    const locked = menu.getByTestId('state-start-locked');
    expect(locked).toBeDisabled();
    expect(locked.textContent).toContain('Started');
    expect(locked.textContent).toContain('Decompose first');
    fireEvent.click(locked);
    expect(api.lifecycle.transition).not.toHaveBeenCalled();
    // 其余状态照旧可选
    expect(menu.getByText('Backlog')).toBeEnabled();
    expect(menu.getByText('Delivered')).toBeEnabled();
  });

  test('with a requirement number "Started" is a normal choice', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', external_number: 'SR-26-012', lifecycle_warnings: [] })]);
    const menu = await openMenu();
    expect(menu.queryByTestId('state-start-locked')).toBeNull();
    fireEvent.click(menu.getByText('Started'));
    await waitFor(() => expect(api.lifecycle.transition).toHaveBeenCalledWith('s-1', { to: 'in_iteration' }));
  });

  test('on a backlog row, choosing Scheduled opens the headcount-placeholder form (what the removed › did)', async () => {
    renderRows([row({ lifecycle_state: 'backlog', lifecycle_warnings: [] })]);
    const menu = await openMenu();
    // 不是直接流转: 先出现小表单
    fireEvent.click(menu.getByTestId('state-schedule'));
    await waitFor(() => expect(screen.getByText('Schedule: headcount placeholder')).toBeInTheDocument());
    expect(api.lifecycle.transition).not.toHaveBeenCalled();
    // 自绘下拉（I47）：展开后按 data-value 选
    await pickSelectOption('lc-popover-role-select', 'r-dev');
    fireEvent.click(screen.getByText('Confirm scheduling'));
    await waitFor(() => expect(api.lifecycle.transition).toHaveBeenCalledWith('s-1', {
      to: 'scheduled',
      pool: { role_id: 'r-dev', headcount: 2, start_date: null, end_date: null },
    }));
  });

  test('from other states, choosing Scheduled jumps directly (no form)', async () => {
    renderRows([row({ lifecycle_state: 'designing', external_number: 'SR-1', lifecycle_warnings: [] })]);
    const menu = await openMenu();
    expect(menu.queryByTestId('state-schedule')).toBeNull();
    fireEvent.click(menu.getByText('Scheduled'));
    await waitFor(() => expect(api.lifecycle.transition).toHaveBeenCalledWith('s-1', { to: 'scheduled' }));
  });

  // 2026-11-25 盲评 F1/F2: 菜单声明了 role="menu",就要有菜单的键盘行为
  test('keyboard: opening moves focus into the menu, arrow keys walk the items, every item has the menu role', async () => {
    renderRows([row({ lifecycle_state: 'designing', external_number: 'SR-1', lifecycle_warnings: [] })]);
    await openMenu();
    const menu = screen.getByTestId('lc-state-list');
    const items = Array.from(menu.querySelectorAll<HTMLButtonElement>('[role="menuitem"]:not([disabled])'));
    expect(items.length).toBeGreaterThan(2);
    // 打开即聚焦第一个可操作项
    expect(document.activeElement).toBe(items[0]);
    fireEvent.keyDown(items[0], { key: 'ArrowDown' });
    expect(document.activeElement).toBe(items[1]);
    fireEvent.keyDown(items[1], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[0]);
    // 首尾循环
    fireEvent.keyDown(items[0], { key: 'ArrowUp' });
    expect(document.activeElement).toBe(items[items.length - 1]);
    fireEvent.keyDown(items[items.length - 1], { key: 'Home' });
    expect(document.activeElement).toBe(items[0]);
    // 菜单里的每个按钮都是菜单项(「裁决取消」曾漏掉角色)
    const buttons = Array.from(menu.querySelectorAll('button'));
    expect(buttons.length).toBeGreaterThan(0);
    expect(buttons.every((b) => b.getAttribute('role') === 'menuitem')).toBe(true);
  });

  test('keyboard: Escape closes and gives focus back to the badge; focus leaving or the table scrolling closes too', async () => {
    renderRows([row({ lifecycle_state: 'designing', external_number: 'SR-1', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Status Item')).toBeInTheDocument());
    const badge = within(screen.getByText('Status Item').closest('.requirements-row') as HTMLElement).getByTestId('lifecycle-badge-btn');

    fireEvent.click(badge);
    await screen.findByTestId('lc-state-list');
    fireEvent.keyDown(document, { key: 'Escape' });
    await waitFor(() => expect(screen.queryByTestId('lc-state-list')).toBeNull());
    expect(document.activeElement).toBe(badge);

    // 焦点走出弹层(如 Tab 到别处)就关
    fireEvent.click(badge);
    await screen.findByTestId('lc-state-list');
    const first = screen.getByTestId('lc-state-list').querySelector<HTMLElement>('[role="menuitem"]:not([disabled])')!;
    fireEvent.focusOut(first, { relatedTarget: document.body });
    await waitFor(() => expect(screen.queryByTestId('lc-state-list')).toBeNull());

    // 表格滚动就关: 位置只在打开那一刻算一次,滚动后弹层会留在原地(盲评 F3)
    fireEvent.click(badge);
    await screen.findByTestId('lc-state-list');
    fireEvent.scroll(document.querySelector('[data-testid="requirements-table"]')!);
    await waitFor(() => expect(screen.queryByTestId('lc-state-list')).toBeNull());
  });
});

// ── 空格子两级与提醒归位(2026-11-25 用户裁决) ──
// 空着 = 一条淡短横线;这一步该有、却还没有 = 橙色空位写明待办。规则在服务端
// (lifecycle_warnings),这里只验"哪一格画什么",以及需求编号的可改不可清。
describe('Empty cells and gaps (2026-11-25)', () => {
  const row = (over: Record<string, any>) => ({
    id: 'g-1', seq_number: 40, name: 'Gap Item', parent_id: null,
    project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
    priority: 1, tags: [], estimation_summary: null, external_number: null, component: null,
    product_version: null, release_version: null, ...over,
  });
  const renderRows = (rows: any[]) => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 2546 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({ data: { data: { data: rows, total: rows.length } } });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    render(
      <QueryClientProvider client={new QueryClient({ defaultOptions: { queries: { retry: false } } })}>
        <Projects />
      </QueryClientProvider>
    );
  };
  const rowOf = (name: string) => screen.getByText(name).closest('.requirements-row') as HTMLElement;
  const cell = (r: HTMLElement, col: string) => within(r).queryByTestId(`cell-gap-${col}`);

  test('a started item missing everything: each gap sits in its own cell with its to-do', async () => {
    renderRows([row({
      lifecycle_state: 'in_iteration',
      lifecycle_warnings: ['NO_NAMED_DEV', 'NO_ITERATION_NUMBER', 'NO_ITERATION', 'NO_LOC_ESTIMATE'],
    })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const r = rowOf('Gap Item');
    expect(cell(r, 'decompose')?.textContent).toContain('To decompose');
    expect(cell(r, 'staffing')?.textContent).toContain('To staff');
    expect(cell(r, 'estimate')?.textContent).toContain('To estimate');
    expect(cell(r, 'iteration')?.textContent).toContain('To schedule');
    // 各自在自己的列里
    expect(r.querySelector('.req-col--number [data-testid="cell-gap-decompose"]')).toBeInTheDocument();
    expect(r.querySelector('.req-col--primary [data-testid="cell-gap-staffing"]')).toBeInTheDocument();
    expect(r.querySelector('.req-col--kloc [data-testid="cell-gap-estimate"]')).toBeInTheDocument();
    expect(r.querySelector('.req-col--iter [data-testid="cell-gap-iteration"]')).toBeInTheDocument();
    // 有缺口的格子,title 先说待办
    expect(r.querySelector('.req-col--primary button')!.getAttribute('title')).toMatch(/^To staff · /);
  });

  test('empty cells that are not due yet show only the short dash — no words at all', async () => {
    renderRows([row({ lifecycle_state: 'backlog', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const r = rowOf('Gap Item');
    for (const col of ['.req-col--version', '.req-col--release', '.req-col--iter', '.req-col--primary', '.req-col--se', '.req-col--mde', '.req-col--component']) {
      const el = r.querySelector(col)!;
      expect(el.querySelector('.req-empty-dash')).toBeInTheDocument();
      expect(el.querySelector('.req-gap')).toBeNull();
    }
    // 五种旧写法都不再出现;还没到该分解的阶段,编号格仍显示内部序号
    expect(r.textContent).not.toMatch(/—|unset|unscheduled|Unassigned/);
    expect(r.querySelector('.req-col--number')!.textContent).toContain('CAP-40');
    // 人力(人月)由代码量换算,代码规模空着时它也只是短横线
    expect(r.querySelector('.req-col--effort .req-empty-dash')).toBeInTheDocument();
  });

  test('the short dash carries a hidden pencil — what the cell shows in its place on hover', async () => {
    renderRows([row({ lifecycle_state: 'backlog', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const dash = rowOf('Gap Item').querySelector('.req-col--iter .req-empty-dash')!;
    // 线和铅笔同在一个图形里,显示哪一个由 App.css 按悬停决定。
    // 少了铅笔这一笔,空格子悬停时什么都不出现;图形不写 fill="none",铅笔会被填成实心黑块
    expect(dash.querySelector('.req-empty-dash__line')).toBeInTheDocument();
    expect(dash.querySelector('.req-empty-dash__pencil')).toBeInTheDocument();
    expect(dash.getAttribute('fill')).toBe('none');
  });

  test('a version is drawn in its own text run, so a long one is shortened with an ellipsis instead of running on', async () => {
    renderRows([row({ lifecycle_state: 'backlog', lifecycle_warnings: [], product_version: 'B130' })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const text = rowOf('Gap Item').querySelector('.req-col--version .projects-version-part .projects-version-text');
    expect(text).not.toBeNull();
    expect(text!.textContent).toBe('B130');
  });

  test('scheduled: missing number and staffing are flagged, a missing iteration is not', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', lifecycle_warnings: ['NO_DEV_DEMAND', 'NO_ITERATION_NUMBER'] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const r = rowOf('Gap Item');
    expect(cell(r, 'decompose')).toBeInTheDocument();
    expect(cell(r, 'staffing')).toBeInTheDocument();
    expect(r.querySelector('.req-col--iter .req-empty-dash')).toBeInTheDocument();
    expect(cell(r, 'iteration')).toBeNull();
  });

  test('a scheduled item with a number shows it; the internal CAP id only stands in while there is none', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', external_number: 'SR-26-012', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    expect(rowOf('Gap Item').querySelector('.req-col--number')!.textContent).toContain('SR-26-012');
  });

  test('the same gap is visible on a child row (it used to be drawn on top-level and SR rows only)', async () => {
    const parent = row({ id: 'g-parent', seq_number: 39, name: 'Parent SR', lifecycle_state: 'scheduled', lifecycle_warnings: ['NO_ITERATION_NUMBER'] });
    const child = row({
      id: 'g-child', seq_number: 41, name: 'Parent SR:Child AR', parent_id: 'g-parent', lifecycle_state: 'in_iteration',
      lifecycle_warnings: ['NO_NAMED_DEV', 'NO_ITERATION_NUMBER', 'NO_ITERATION'],
    });
    renderRows([parent, child]);
    await waitFor(() => expect(screen.getByText('Child AR')).toBeInTheDocument());
    const childRow = document.querySelectorAll('.requirements-row--child')[0] as HTMLElement;
    expect(childRow.querySelectorAll('[data-testid="cell-gap-decompose"]')).toHaveLength(1);
    expect(childRow.querySelector('[data-testid="cell-gap-staffing"]')).toBeInTheDocument();
    expect(childRow.querySelector('[data-testid="cell-gap-iteration"]')).toBeInTheDocument();
    // 父行(SR)的迭代格是子行聚合的只读窗: 空着只画短横线,不画空位
    const parentRow = document.querySelector('.requirements-row--sr') as HTMLElement;
    expect(parentRow.querySelector('[data-testid="cell-gap-decompose"]')).toBeInTheDocument();
    // 任何行上都没有名称格小字与左侧竖条
    expect(document.querySelectorAll('.lifecycle-warn-chip, .requirements-row--warned')).toHaveLength(0);
  });

  test('clicking an amber to-do opens the same editor as the cell', async () => {
    renderRows([row({ lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_NAMED_DEV'] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    fireEvent.click(rowOf('Gap Item').querySelector('.req-col--primary [data-testid="cell-gap-staffing"]')!);
    await waitFor(() => expect(document.querySelector('.primary-pop')).toBeInTheDocument());
  });

  test('a started requirement keeps its number: clearing is refused on the page, changing it is saved', async () => {
    renderRows([row({ lifecycle_state: 'in_iteration', external_number: 'SR-1', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const button = rowOf('Gap Item').querySelector('[data-testid="number-edit-btn"]') as HTMLElement;
    fireEvent.click(button);
    const input = document.querySelector('.req-number-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    // 一清空就说明原因(不必等到离开输入框),不发请求
    expect(document.querySelector('.req-inline-edit-error')!.textContent).toContain('must keep its requirement number');
    expect(api.projects.update).not.toHaveBeenCalled();
    // 离开输入框: 编辑面收起、编号原样保留——不留一个失焦的编辑面(2026-11-25 盲评 F7)
    fireEvent.blur(input);
    expect(document.querySelector('.req-number-input')).toBeNull();
    expect(rowOf('Gap Item').querySelector('[data-testid="number-edit-btn"]')!.textContent).toBe('SR-1');
    expect(api.projects.update).not.toHaveBeenCalled();
    // 改成别的编号: 照常保存
    fireEvent.click(rowOf('Gap Item').querySelector('[data-testid="number-edit-btn"]')!);
    const again = document.querySelector('.req-number-input') as HTMLInputElement;
    fireEvent.change(again, { target: { value: 'SR-2' } });
    fireEvent.blur(again);
    await waitFor(() => expect(api.projects.update).toHaveBeenCalledWith('g-1', { external_number: 'SR-2' }));
  });

  test('a number that is not saved is reported with the server\'s reason (2026-11-25 blind review F6/F8)', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', external_number: 'SR-3', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    (api.projects.update as jest.Mock).mockRejectedValueOnce({
      response: { status: 409, data: { error: 'Conflict', message: 'a started requirement must keep its requirement number' } }
    });
    fireEvent.click(rowOf('Gap Item').querySelector('[data-testid="number-edit-btn"]')!);
    const input = document.querySelector('.req-number-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    // 说明句胜过类别词"Conflict";字段名跟着原因一起出现
    await waitFor(() => expect(document.body.textContent).toContain('Req. No. was not saved: a started requirement must keep its requirement number'));
    expect(document.body.textContent).not.toContain('Req. No. was not saved: Conflict');
  });

  test('a requirement that is not started can still clear its number', async () => {
    renderRows([row({ lifecycle_state: 'scheduled', external_number: 'SR-3', lifecycle_warnings: [] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    fireEvent.click(rowOf('Gap Item').querySelector('[data-testid="number-edit-btn"]')!);
    const input = document.querySelector('.req-number-input') as HTMLInputElement;
    fireEvent.change(input, { target: { value: '' } });
    fireEvent.blur(input);
    await waitFor(() => expect(api.projects.update).toHaveBeenCalledWith('g-1', { external_number: null }));
    expect(document.querySelector('.req-inline-edit-error')).toBeNull();
  });

  test('the counter above the table is named like the cell: To staff', async () => {
    renderRows([row({ lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_NAMED_DEV'] })]);
    await waitFor(() => expect(screen.getByText('Gap Item')).toBeInTheDocument());
    const chips = Array.from(document.querySelectorAll('.task-view-chip')).map((c) => c.textContent);
    expect(chips.some((t) => t?.startsWith('To staff'))).toBe(true);
  });
});

// ── U17 可操作告警(IP-06d,2026-10-18): 行详情侧栏的问题面板,每条告警含
// 原因/排产影响/推荐动作+对应字段定位;“只看同类”接入属性筛选管线;纯建议不设
// 生命周期硬门禁。入口原为名称格的提醒小字;2026-11-25 小字移除后从行详情按钮进入。
describe('Actionable warnings (U17)', () => {
  const warnRows = [
    {
      id: 'sr-w17', seq_number: 31, name: 'Warned SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'in_iteration',
      lifecycle_warnings: ['NO_LOC_ESTIMATE', 'DEV_NO_MDE'],
      external_number: null, component: null,
      tags: []
    },
    {
      id: 'ar-w17', seq_number: 32, name: 'Peer AR', parent_id: 'sr-w17',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'in_iteration', lifecycle_warnings: ['NO_LOC_ESTIMATE'],
      tags: []
    },
    {
      id: 'sr-clean', seq_number: 33, name: 'Clean Peer SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'designing', lifecycle_warnings: [],
      tags: []
    }
  ];

  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1700 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: warnRows, total: warnRows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: warnRows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
  });

  /** 问题面板的入口: 行详情按钮(名称格的提醒小字 2026-11-25 已移除) */
  const openDetailOf = async (name: string) => {
    const row = screen.getByText(name).closest('.requirements-row') as HTMLElement;
    fireEvent.click(within(row).getByTestId('row-detail-btn'));
    return waitFor(() => screen.getByTestId('row-detail-drawer'));
  };

  test('行详情按钮打开侧栏,告警区仍在;小字与竖条已不在行上(缺的标在格子里)', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Warned SR')).toBeInTheDocument());
    // 两种行上都没有小字和竖条;缺的 LOC 估算标在代码规模那一格(SR 行与子行各一处)
    expect(document.querySelectorAll('.lifecycle-warn-chip')).toHaveLength(0);
    expect(document.querySelectorAll('.requirements-row--warned')).toHaveLength(0);
    expect(document.querySelectorAll('[data-testid="cell-gap-estimate"]')).toHaveLength(2);
    const drawer = await openDetailOf('Warned SR');
    expect(drawer.querySelector('[data-warn-section]')).not.toBeNull();
  });

  test('告警卡片含 原因/排产影响/推荐动作 三段 + 对应字段高亮', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Warned SR')).toBeInTheDocument());
    const drawer = await openDetailOf('Warned SR');
    // 原因(已有全文)
    expect(drawer.textContent).toContain('Scheduled / in iteration but no LOC estimation');
    // 排产影响 + 推荐动作(本批新增文案)
    expect(drawer.textContent).toContain('Dev demand unknown');
    expect(drawer.textContent).toContain('Fill the LOC estimate');
    // 对应字段高亮: NO_LOC_ESTIMATE → KLOC 字段卡带 locate 类
    const klocField = drawer.querySelector('[data-field="kloc"]');
    expect(klocField?.className).toContain('row-detail-field--locate');
  });

  test('“只看同类”过滤看板:点 NO_LOC_ESTIMATE 后只剩命中树,清筛选恢复', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Warned SR')).toBeInTheDocument());
    await openDetailOf('Warned SR');
    // 卡片上的“只看同类”
    const sameBtn = screen.getAllByTestId('filter-same-warn')[0];
    fireEvent.click(sameBtn);
    await waitFor(() => expect(screen.queryByTestId('row-detail-drawer')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Clean Peer SR')).not.toBeInTheDocument());
    expect(screen.getByText('Warned SR')).toBeInTheDocument();
    // 活跃同类筛选 pill 可见且可清(sr-w17+ar-w17 两行带该码)
    const pill = screen.getByTestId('warn-filter-pill');
    expect(pill.textContent).toContain('2');
    fireEvent.click(screen.getByTestId('warn-filter-clear'));
    await waitFor(() => expect(screen.getByText('Clean Peer SR')).toBeInTheDocument());
  });

  test('同类筛选与属性筛选 AND 组合,reset 一并清', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Warned SR')).toBeInTheDocument());
    await openDetailOf('Warned SR');
    fireEvent.click(screen.getAllByTestId('filter-same-warn')[0]);
    await waitFor(() => expect(screen.queryByText('Clean Peer SR')).not.toBeInTheDocument());
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(screen.getByText('Clean Peer SR')).toBeInTheDocument());
  });
});

// ── U18 批量选择可见性(IP-06d,2026-10-18): 条上 总数/可见/隐藏 + 选中清单 ──
// (点击定位=清筛选+滚到行+flash) + 清除隐藏;版本/迭代/删除弹层预检摘要
// (SR/AR 数、值分布、跳过数、可计算冲突徽章)。
describe('Bulk selection visibility (U18)', () => {
  const u18Rows = [
    {
      id: 'sr-u18a', seq_number: 41, name: 'Bulk SR A', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [],
      product_version: 'B', release_version: '26.RP4', priority: 2, tags: []
    },
    {
      id: 'ar-u18a', seq_number: 42, name: 'Bulk AR A1', parent_id: 'sr-u18a',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [],
      product_version: '', release_version: '', priority: 3,
      primary_dev: { person_name: '李开发', end_date: '2026-12-31' }, tags: []
    },
    {
      id: 'sr-u18b', seq_number: 43, name: 'Bulk SR B', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '定制需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [],
      product_version: 'A', release_version: '', priority: 1, tags: []
    }
  ];

  let u18QueryClient: QueryClient | null = null;
  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    u18QueryClient = queryClient;
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  const rowCheckbox = (idx: number) =>
    document.querySelectorAll('.requirements-row .req-select input, .requirements-row .req-select [role="checkbox"], .requirements-row .req-select button')[idx];

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    mockSearchString = ''; // I51: URL 筛选夹具按用例设置，默认清空防串场
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1700 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: u18Rows, total: u18Rows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: u18Rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({
      data: { data: [
        { id: 'it-x', name: '26FW45', start_date: '2026-11-02', end_date: '2026-11-29' },
        { id: 'it-y', name: '26FW43', start_date: '2026-10-19', end_date: '2026-11-15' }
      ] }
    });
  });

  test('条上显示 总数/可见/隐藏;清除隐藏只留可见集', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    // 勾两棵树(全部 3 行)——平铺序: [0]=sr-u18b(P1) [1]=sr-u18a(P2,勾=整树2行)
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());
    expect(screen.getByTestId('req-bulk-bar').textContent).toContain('3');

    // 筛掉 SR B(子类型=定制需求只剩 sr-u18b → 不对,子类型筛选定制需求=sr-u18b 树)——
    // 用搜索词筛掉 B 树
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Bulk SR A' } });
    await waitFor(() => expect(screen.queryByText('Bulk SR B')).not.toBeInTheDocument());
    // 条上: 总 3,可见 2(sr-u18a+ar-u18a),隐藏 1
    const barText = screen.getByTestId('req-bulk-bar').textContent;
    expect(barText).toContain('3');
    expect(barText).toMatch(/2.*1/); // 可见2 隐藏1

    fireEvent.click(screen.getByTestId('bulk-clear-hidden'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar').textContent).not.toContain('3'));
    // 清筛选恢复全部
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(screen.getByText('Bulk SR B')).toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar').textContent).toContain('2'));
  });

  test('选中清单: 列名字+SR/AR;点隐藏项=清筛选+定位该行', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());

    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Bulk SR A' } });
    await waitFor(() => expect(screen.queryByText('Bulk SR B')).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId('bulk-roster-btn'));
    const roster = await waitFor(() => screen.getByTestId('bulk-roster-btn-popover'));
    expect(roster.textContent).toContain('Bulk SR B');
    expect(roster.textContent).toContain('SR');
    expect(roster.textContent).toContain('AR');

    // 点击隐藏项 Bulk SR B → 筛选被清 + 行回到视野
    fireEvent.click(within(roster).getByText('Bulk SR B'));
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const located = screen.getByText('Bulk SR B').closest('.requirements-row');
    await waitFor(() => expect(located?.className).toContain('requirements-row--flash'));
    // I51: 高亮 900ms 后自动消退，不再一直留着（旧实现只 setFlashId 没有定时）
    await new Promise((resolve) => setTimeout(resolve, 1000));
    expect(located?.className).not.toContain('requirements-row--flash');
  });

  test('I51 切状态筛选时工具栏不卸载，焦点回到筛选框', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());

    // 第二次 board-feed 挂起：模拟新查询键第一次取数
    let release!: (value: any) => void;
    const pending = new Promise((resolve) => { release = resolve; });
    (api.projects.boardFeed as jest.Mock).mockImplementationOnce(() => pending);

    const trigger = screen.getByTestId('lifecycle-filter');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const option = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[role="menuitemradio"][data-value="in_iteration"]');
      if (!node) throw new Error('lifecycle option not rendered');
      return node;
    });
    fireEvent.click(option);

    // 请求还没回来：工具栏仍在、焦点回到触发框（旧实现整页骨架，工具栏被卸载）
    await waitFor(() => expect(screen.getByTestId('filter-bar')).toBeInTheDocument());
    await waitFor(() => expect(document.activeElement).toBe(trigger));
    expect(screen.queryByTestId('search-input')).toBeInTheDocument();
    const board = document.querySelector('.projects-board');
    expect(board).toHaveAttribute('aria-busy', 'true');
    expect(board).toHaveAttribute('data-placeholder', 'true'); // 行降对比只绑占位
    expect(screen.getByTestId('filter-bar').textContent).toContain('Updating');

    release({ data: { data: { data: mockProjects, total: mockProjects.length } } });
    await waitFor(() => expect(screen.getByTestId('filter-bar')).toBeInTheDocument());
    await waitFor(() => expect(document.querySelector('.projects-board')).not.toHaveAttribute('data-placeholder'));
  });

  test('I51 上一档为空时，切筛选的加载期不显示“无结果”空态', async () => {
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: [], total: 0 } }
    });
    renderBoard();
    await waitFor(() => expect(document.querySelector('.requirements-empty')).toBeInTheDocument());
    const actionBefore = document.querySelector('.requirements-empty-add');
    expect(actionBefore).toBeInTheDocument();

    let release!: (value: any) => void;
    (api.projects.boardFeed as jest.Mock).mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; })
    );
    const trigger = screen.getByTestId('lifecycle-filter');
    trigger.focus();
    fireEvent.keyDown(trigger, { key: 'ArrowDown' });
    const option = await waitFor(() => {
      const node = document.querySelector<HTMLElement>('[role="menuitemradio"][data-value="in_iteration"]');
      if (!node) throw new Error('lifecycle option not rendered');
      return node;
    });
    fireEvent.click(option);

    await waitFor(() => expect(document.querySelector('.projects-board')).toHaveAttribute('data-placeholder', 'true'));
    // I55: 空态块保留（不抖高度），文案换成“更新中”，不再冒充“无结果”；按钮同节点换标签
    const empty = document.querySelector('.requirements-empty');
    expect(empty).toBeInTheDocument();
    expect(empty?.textContent).toContain('Updating');
    expect(document.querySelector('.requirements-empty-clear')).toBe(actionBefore);

    release({ data: { data: { data: [], total: 0 } } });
    await waitFor(() => expect(document.querySelector('.requirements-empty')).toBeInTheDocument());
    await waitFor(() => expect(document.querySelector('.requirements-empty')?.textContent).not.toContain('Updating'));
  });

  test('I51 已删除标签的筛选可见且可从下拉清除', async () => {
    mockSearchString = 'tag=deleted-42';
    renderBoard();
    await waitFor(() => expect(screen.getByTestId('filter-bar')).toBeInTheDocument());

    const trigger = screen.getByTestId('tag-filter');
    expect(trigger.querySelector('.board-filter-trigger-current')?.textContent).toBe('Deleted tag');
    // 没有行带这个标签：行被筛掉，但筛选仍然可见
    expect(screen.queryByText('Bulk SR A')).not.toBeInTheDocument();

    await pickFilter('tag-filter', '');
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
  });

  test('I51 点搜索框的放大镜聚焦输入框', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    fireEvent.click(document.querySelector('.board-search-icon') as Element);
    expect(document.activeElement).toBe(screen.getByTestId('search-input'));
  });

  test('I51 参考日 URL 会话首次定位：等新键 settle 后再闪（不提前判缺）', async () => {
    mockSearchString = '?reference_date=2026-11-13';
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    fireEvent.click(within(boxes()[2] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Bulk SR A' } });
    await waitFor(() => expect(screen.queryByText('Bulk SR B')).not.toBeInTheDocument());

    // 清参考日会换查询键；I55 起同场景保留占位：工具栏不卸载、行降透明，再等新键 settle
    let release!: (value: any) => void;
    (api.projects.boardFeed as jest.Mock).mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; })
    );
    fireEvent.click(screen.getByTestId('bulk-roster-btn'));
    const roster = await waitFor(() => screen.getByTestId('bulk-roster-btn-popover'));
    fireEvent.click(within(roster).getByText('Bulk SR B'));
    await waitFor(() => expect(screen.getByTestId('filter-bar')).toBeInTheDocument());
    expect(document.querySelector('.projects-board')).toHaveAttribute('data-placeholder', 'true');

    release({ data: { data: { data: u18Rows, total: u18Rows.length } } });
    const located = await waitFor(() => screen.getByText('Bulk SR B').closest('.requirements-row'));
    await waitFor(() => expect(located?.className).toContain('requirements-row--flash'));
  });

  test('I51 定位折叠 SR 下的子行：先展开祖先再闪', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());

    fireEvent.click(document.querySelector('.requirements-row--sr .req-sr-toggle') as Element);
    await waitFor(() => expect(screen.queryByText('Bulk AR A1')).not.toBeInTheDocument());

    fireEvent.click(screen.getByTestId('bulk-roster-btn'));
    const roster = await waitFor(() => screen.getByTestId('bulk-roster-btn-popover'));
    fireEvent.click(within(roster).getByText('Bulk AR A1'));

    const child = await waitFor(() => screen.getByText('Bulk AR A1').closest('.requirements-row'));
    await waitFor(() => expect(child?.className).toContain('requirements-row--flash'));
  });

  test('I51 同键后台重取只标 aria-busy，不把整表降透明', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    let release!: (value: any) => void;
    (api.projects.boardFeed as jest.Mock).mockImplementationOnce(
      () => new Promise((resolve) => { release = resolve; })
    );
    void u18QueryClient?.invalidateQueries();
    const board = document.querySelector('.projects-board');
    await waitFor(() => expect(board).toHaveAttribute('aria-busy', 'true'));
    expect(board).not.toHaveAttribute('data-placeholder');

    release({ data: { data: { data: u18Rows, total: u18Rows.length } } });
    await waitFor(() => expect(board).not.toHaveAttribute('aria-busy'));
  });

  test('I51 标签列表未 settle 时不误标已删除：加载中/不可用各有标识', async () => {
    mockSearchString = '?tag=99';
    let resolveTags!: (value: any) => void;
    (api.tags.list as jest.Mock).mockReturnValueOnce(
      new Promise((resolve) => { resolveTags = resolve; })
    );
    const first = renderBoard();
    const currentTag = () =>
      screen.getByTestId('tag-filter').querySelector('.board-filter-trigger-current')?.textContent;
    await waitFor(() => expect(currentTag()).toBe('Loading tags'));
    resolveTags({ data: { data: [{ id: 99, name: 'Real tag' }] } });
    await waitFor(() => expect(currentTag()).toBe('Real tag'));
    first.unmount();

    mockSearchString = '?tag=99';
    (api.tags.list as jest.Mock).mockRejectedValueOnce(new Error('tags down'));
    renderBoard();
    await waitFor(() => expect(currentTag()).toBe('Tags unavailable'));
  });

  test('版本弹层: 选中项当前值分布 + 清空后果计数', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('bulk-product_version-btn'));
    const pop = await waitFor(() => screen.getByTestId('bulk-product_version-btn-popover'));
    // 分布(选中= sr-b:A + sr-a:B + ar:空): B×1 A×1 空×1
    expect(pop.textContent).toContain('B×1');
    expect(pop.textContent).toContain('A×1');
    // 清空显式标后果: 2 项已有值将被清空
    expect(pop.textContent).toContain('2 items with a value');
  });

  test('迭代弹层: SR/AR 数 + 有子行 SR 跳过提示 + 冲突徽章(节拍不符可计算)', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());

    fireEvent.click(screen.getByTestId('bulk-iteration-btn'));
    const pop = await waitFor(() => screen.getByTestId('bulk-iteration-btn-popover'));
    expect(pop.textContent).toContain('SR 2');
    expect(pop.textContent).toContain('AR 1');
    expect(pop.textContent).toContain('1'); // 1 个有子行 SR 将跳过
    // it-x(11 月起=26.RP4) 对 sr-u18a 的 26.RP4 不冲突;it-y(10 月起=26.RP4? 10月=Q4→26.RP4)——
    // 用 primary_dev 越窗: ar-u18a 主投入末 2026-12-31 > it-y 末 11-15 → it-y 带徽章
    const badges = pop.querySelectorAll('.bulk-iter-warn');
    expect(badges.length).toBeGreaterThan(0);
  });

  test('删除确认含 SR/AR 构成', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Bulk SR A')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[1] as HTMLElement).getByRole('checkbox')); // sr-u18a 整树
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('bulk-delete-btn'));
    const confirmText = screen.getByTestId('bulk-delete-btn').textContent;
    expect(confirmText).toContain('SR 1');
    expect(confirmText).toContain('AR 1');
  });
});

// ── U19 命中/上下文区分(IP-06d,2026-10-18): 树语义保留的上下文行视觉弱化, ──
// 真命中高亮;计数"命中 N/连同上下文 M";筛选自动展开命中路径,清除恢复原折叠。
describe('Hit vs context distinction (U19)', () => {
  const u19Rows = [
    {
      id: 'sr-mix', seq_number: 51, name: 'Parent SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'designing', lifecycle_warnings: [], product_version: 'B', tags: []
    },
    {
      id: 'ar-hit', seq_number: 52, name: 'Payment AR hit', parent_id: 'sr-mix',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'designing', lifecycle_warnings: [], product_version: 'B', tags: []
    },
    {
      id: 'ar-miss', seq_number: 53, name: 'Sibling AR', parent_id: 'sr-mix',
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [], product_version: 'A', tags: []
    },
    {
      id: 'sr-hit', seq_number: 54, name: 'Payment standalone SR', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'designing', lifecycle_warnings: [], product_version: 'B', tags: []
    }
  ];

  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1700 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: u19Rows, total: u19Rows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: u19Rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
  });

  const rowClassOf = (name: string) => {
    const el = [...document.querySelectorAll('.requirements-name-text')]
      .find((e) => (e.getAttribute('title') ?? e.textContent) === name);
    return el?.closest('.requirements-row')?.className ?? '';
  };

  test('无筛选: 行无命中/上下文类;搜索后: 命中行高亮、上下文行弱化', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Parent SR')).toBeInTheDocument());
    expect(rowClassOf('Parent SR')).not.toContain('requirements-row--hit');
    expect(rowClassOf('Parent SR')).not.toContain('requirements-row--context');

    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Payment' } });
    // 等命中类出现(防抖 150ms 后过滤才生效——行本身未过滤时就在 DOM,存在≠已筛)
    await waitFor(() => expect(rowClassOf('Payment AR hit')).toContain('requirements-row--hit'));
    // 命中: 两个 Payment 行
    expect(rowClassOf('Payment standalone SR')).toContain('requirements-row--hit');
    // 上下文: 父 SR + 未命中兄弟 AR(树语义保留但弱化)
    expect(rowClassOf('Parent SR')).toContain('requirements-row--context');
    expect(rowClassOf('Sibling AR')).toContain('requirements-row--context');
  });

  test('计数文案区分 命中/连同上下文', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Parent SR')).toBeInTheDocument());
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Payment' } });
    await waitFor(() => expect((document.querySelector('.board-count')?.textContent ?? '').toLowerCase()).toMatch(/hit|命中/));
    const countText = document.querySelector('.board-count')?.textContent ?? '';
    expect(countText).toContain('2');
    expect(countText).toContain('4');
    // 清筛选恢复普通计数
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(document.querySelector('.board-count')?.textContent).not.toMatch(/hit|命中/i));
  });

  test('搜索自动展开命中路径;清筛选恢复原折叠', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Parent SR')).toBeInTheDocument());
    // 先折叠 sr-mix
    fireEvent.click(document.querySelector('.req-sr-toggle') as HTMLElement);
    await waitFor(() => expect(screen.queryByText('Sibling AR')).not.toBeInTheDocument());
    // 搜索命中其子行 → 自动展开
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Payment' } });
    await waitFor(() => expect(screen.getByText('Payment AR hit')).toBeInTheDocument());
    expect(screen.getByText('Sibling AR')).toBeInTheDocument(); // 展开后上下文也可见
    // 清筛选 → 恢复折叠
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(screen.getByText('Parent SR')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Sibling AR')).not.toBeInTheDocument());
  });

  test('任务视图同样区分命中/上下文', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Parent SR')).toBeInTheDocument());
    // backlog 只有 ar-miss 命中
    fireEvent.click(screen.getByTestId('task-view-pendingSchedule'));
    await waitFor(() => expect(screen.getByText('Sibling AR')).toBeInTheDocument());
    expect(rowClassOf('Sibling AR')).toContain('requirements-row--hit');
    expect(rowClassOf('Parent SR')).toContain('requirements-row--context');
    expect(rowClassOf('Payment AR hit')).toContain('requirements-row--context');
  });
});

// ── U20 URL 视图状态+返回上下文+同级位次(IP-06d,2026-10-18): 筛选/任务视图 ──
// /同类告警/列预设写入 URL(可分享/可恢复);详情返回保留滚动与选择
// (sessionStorage);同级同优先级显示位次(P2·1/P2·2——队列顺序显式化)。
describe('URL state & board context (U20)', () => {
  const u20Rows = [
    {
      id: 'sr-p2a', seq_number: 61, name: 'Queue SR Alpha', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [], priority: 2, tags: []
    },
    {
      id: 'sr-p2b', seq_number: 62, name: 'Queue SR Beta', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '定制需求',
      lifecycle_state: 'backlog', lifecycle_warnings: [], priority: 2, tags: []
    },
    {
      id: 'sr-p1', seq_number: 63, name: 'Queue SR Top', parent_id: null,
      project_type_id: 'type-1', project_type_name: '需求交付', project_sub_type_name: '标准需求',
      lifecycle_state: 'pending_rat', lifecycle_warnings: [], priority: 1, tags: []
    }
  ];

  const renderBoard = () => {
    const queryClient = new QueryClient({ defaultOptions: { queries: { retry: false } } });
    return render(
      <QueryClientProvider client={queryClient}>
        <Projects />
      </QueryClientProvider>
    );
  };

  beforeEach(() => {
    jest.clearAllMocks();
    window.localStorage.clear();
    window.sessionStorage.clear();
    window.sessionStorage.clear();
    mockSearchString = '';
    Object.defineProperty(window, 'innerWidth', { writable: true, configurable: true, value: 1700 });
    (useScenario as jest.Mock).mockReturnValue({
      currentScenario: { id: 'baseline-0000-0000-0000-000000000000', name: 'Baseline' }
    });
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: u20Rows, total: u20Rows.length } }
    });
    (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: u20Rows } });
    (api.tags.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.projects.update as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.delete as jest.Mock).mockResolvedValue({ data: {} });
    (api.projects.batchDelete as jest.Mock).mockResolvedValue({ data: { deleted: 0, items: [] } });
    (api.projects.batchUpdate as jest.Mock).mockResolvedValue({ data: { updated: 0, skipped: 0, items: [] } });
    (api.roles.list as jest.Mock).mockResolvedValue({ data: [] });
    (api.people.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
    (api.people.getUtilization as jest.Mock).mockResolvedValue({ data: [] });
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: { data: [] } });
  });

  test('URL 恢复: q+tv 初始即筛选+任务视图激活', async () => {
    mockSearchString = '?q=Queue+SR+Top&tv=pendingDecision';
    renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    await waitFor(() => expect(screen.queryByText('Queue SR Alpha')).not.toBeInTheDocument());
    expect(screen.getByTestId('task-view-pendingDecision').getAttribute('aria-pressed')).toBe('true');
  });

  test('I02g URL 恢复: tv=overdue + reference_date 传给 board-feed', async () => {
    mockSearchString = '?tv=overdue&reference_date=2026-11-13';
    const rows = u20Rows.map((row) => ({ ...row, is_overdue: row.name === 'Queue SR Top' }));
    (api.projects.boardFeed as jest.Mock).mockResolvedValue({
      data: { data: { data: rows, total: rows.length } }
    });
    renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    expect(screen.queryByText('Queue SR Alpha')).not.toBeInTheDocument();
    expect(screen.getByTestId('task-view-overdue').getAttribute('aria-pressed')).toBe('true');
    expect(api.projects.boardFeed).toHaveBeenLastCalledWith(
      expect.objectContaining({ reference_date: '2026-11-13' })
    );
  });

  test('筛选变化写入 URL(replace),reset 清 URL', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    mockSetSearchParams.mockClear();
    fireEvent.change(screen.getByTestId('search-input'), { target: { value: 'Alpha' } });
    await waitFor(() => expect(mockSetSearchParams).toHaveBeenCalled());
    const last = mockSetSearchParams.mock.calls[mockSetSearchParams.mock.calls.length - 1];
    const obj = last[0] as Record<string, string>;
    expect(obj.q).toBe('Alpha');
    // reset → 空 URL
    mockSetSearchParams.mockClear();
    fireEvent.click(screen.getByTestId('reset-filters'));
    await waitFor(() => expect(mockSetSearchParams).toHaveBeenCalled());
    const cleared = mockSetSearchParams.mock.calls[mockSetSearchParams.mock.calls.length - 1][0] as Record<string, string>;
    expect(Object.keys(cleared)).toHaveLength(0);
  });

  test('选择集跨卸载/重挂保留(sessionStorage),对账剔除已消失行', async () => {
    const { unmount } = renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    const boxes = () => document.querySelectorAll('.requirements-row .req-select');
    fireEvent.click(within(boxes()[0] as HTMLElement).getByRole('checkbox'));
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());
    expect(screen.getByTestId('req-bulk-bar').textContent).toContain('1');
    unmount();

    renderBoard(); // 详情返回等价:同会话重挂
    await waitFor(() => expect(screen.getByTestId('req-bulk-bar')).toBeInTheDocument());
    expect(screen.getByTestId('req-bulk-bar').textContent).toContain('1');
  });

  test('滚动位置恢复: 预存 ctx scrollTop=200,数据到位后应用', async () => {
    window.sessionStorage.setItem('req-board-ctx-v1', JSON.stringify({ scrollTop: 200, selected: [] }));
    renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    await waitFor(() => expect(document.querySelector('.requirements-table')?.scrollTop).toBe(200));
  });

  test('同级位次: 两个 P2 顶层行显示 ·1/·2(按显示顺序)', async () => {
    renderBoard();
    await waitFor(() => expect(screen.getByText('Queue SR Top')).toBeInTheDocument());
    const ranks = [...document.querySelectorAll('.req-pri-rank')].map((e) => e.textContent);
    // 排序: P1 Top 在前(P1 组 ·1),两个 P2 依次 P2 组 ·1 ·2——组内编号,组间独立
    expect(ranks).toEqual(['·1', '·1', '·2']);
  });
});
