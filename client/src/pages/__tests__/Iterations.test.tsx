/**
 * 迭代页（重排后）：左栏口径、点选挂接、抽屉（含复盘与移出）、锚点状态、空态。
 * 时间表几何由 timelineMath 单测覆盖；这里只验证页面把数据摆对、写请求发对。
 */
import React from 'react';
import { render, screen, fireEvent, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { MemoryRouter } from 'react-router-dom';
import '@testing-library/jest-dom';
import { Iterations } from '../Iterations';
import { api } from '../../lib/api-client';

jest.mock('../../lib/api-client', () => ({
  api: {
    iterations: { list: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
    projects: { list: jest.fn(), get: jest.fn(), update: jest.fn() },
  },
}));

const today = new Date();
const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const shift = (n: number) => { const d = new Date(today); d.setDate(d.getDate() + n); return iso(d); };

const iterations = [
  {
    id: 'it-cur',
    name: '门户项目11月迭代',
    start_date: shift(-10),
    end_date: shift(10),
    project_name: '门户项目',
    retro_date: null,
    unestimated_count: 1,
    milestones: [{ id: 'ms-1', label: '提测', date: shift(3) }],
    stats: {
      item_count: 2, se_pm: 0.9, mde_pm: 1.1, dev_pm: 8,
      load: [
        { role: 'SE', person: '沈设计', person_id: 'se1', items: 1, pm: 0.9, alloc_pct: 60, intensity_pct: 120, window: { start: shift(-10), end: shift(10) } },
        { role: 'MDE', person: '马架构', person_id: 'mde1', items: 1, pm: 1.1, alloc_pct: 40, intensity_pct: null, window: { start: shift(-10), end: shift(10) } },
      ],
    },
  },
  {
    id: 'it-past',
    name: '门户项目10月迭代',
    start_date: shift(-40),
    end_date: shift(-15),
    project_name: '门户项目',
    retro_date: null,
    unestimated_count: 0,
    milestones: [],
    stats: { item_count: 0, se_pm: 0, mde_pm: 0, dev_pm: 0, load: [] },
  },
];

const projects = [
  // 未挂、已启动 → 左栏 + 橙标
  { id: 'p1', name: '分析-报表-数据脱敏', project_type_name: '需求交付', lifecycle_state: 'in_iteration', priority: 1, iteration_attached: false, lifecycle_warnings: ['NO_ITERATION'], parent_id: null },
  // 未挂、待排序 → 左栏、无橙标
  { id: 'p2', name: '分析-平台-多租户隔离', project_type_name: '需求交付', lifecycle_state: 'backlog', priority: 2, iteration_attached: false, lifecycle_warnings: [], parent_id: null },
  // 已挂 → 不在左栏
  { id: 'p3', name: '已挂的需求', project_type_name: '需求交付', lifecycle_state: 'designing', priority: 2, iteration_attached: true, lifecycle_warnings: [], parent_id: null, iteration_id: 'it-cur', primary_dev: { person_name: '赵设计' } },
  // 已结束 → 不在左栏
  { id: 'p4', name: '已交付的需求', project_type_name: '需求交付', lifecycle_state: 'delivered', priority: 2, iteration_attached: false, lifecycle_warnings: [], parent_id: null },
  // 非需求类 → 不在左栏
  { id: 'p5', name: '问题单', project_type_name: '问题单支持', lifecycle_state: 'backlog', priority: 2, iteration_attached: false, lifecycle_warnings: [], parent_id: null },
  // 父需求（未挂）+ 子需求（未挂）→ 成组
  { id: 'p6', name: '分析-平台-开放API网关', project_type_name: '需求交付', lifecycle_state: 'in_iteration', priority: 1, iteration_attached: false, lifecycle_warnings: ['NO_ITERATION'], parent_id: null },
  { id: 'p7', name: '分析-平台-开放API网关:审计中心', project_type_name: '需求交付', lifecycle_state: 'backlog', priority: 2, iteration_attached: false, lifecycle_warnings: [], parent_id: 'p6' },
];

const renderPage = (entry = '/iterations') => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[entry]}>
        <Iterations />
      </MemoryRouter>
    </QueryClientProvider>
  );
};

beforeEach(() => {
  jest.clearAllMocks();
  localStorage.clear();
  if (!(window as any).PointerEvent) (window as any).PointerEvent = (window as any).MouseEvent;
  (api.iterations.list as jest.Mock).mockResolvedValue({ data: iterations });
  (api.projects.list as jest.Mock).mockResolvedValue({ data: { data: projects } });
  (api.projects.update as jest.Mock).mockResolvedValue({ success: true });
  (api.iterations.update as jest.Mock).mockResolvedValue({ success: true, data: {} });
  (api.projects.get as jest.Mock).mockResolvedValue({ data: { data: projects[0] } });
});

describe('Iterations 页（重排后）', () => {
  test('左栏口径：未挂、非终态、需求类；父需求成组；橙标按服务端告警计数', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itp-waiting')).toHaveTextContent('3'));
    expect(screen.getByTestId('itp-row-p1')).toBeInTheDocument();
    expect(screen.getByTestId('itp-row-p2')).toBeInTheDocument();
    expect(screen.queryByTestId('itp-row-p3')).not.toBeInTheDocument();
    expect(screen.queryByTestId('itp-row-p4')).not.toBeInTheDocument();
    expect(screen.queryByTestId('itp-row-p5')).not.toBeInTheDocument();
    // 父需求行 + 子需求行
    expect(screen.getByTestId('itp-group-p6')).toBeInTheDocument();
    expect(screen.getByTestId('itp-row-p7')).toBeInTheDocument();
    // 橙标：p1 与父需求 p6（2 行带 NO_ITERATION）
    expect(screen.getByTestId('itp-alert-count')).toHaveTextContent('2');
  });

  test('点选挂接：菜单里选一个即保存，并发出 iteration_id 写请求', async () => {
    const user = userEvent.setup();
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itp-row-p1')).toBeInTheDocument());
    await user.click(within(screen.getByTestId('itp-row-p1')).getByRole('button', { name: /挂到迭代|Attach/ }));
    const item = await screen.findByTestId('itp-attach-p1-it-cur');
    await user.click(item);
    await waitFor(() => expect(api.projects.update).toHaveBeenCalledWith('p1', { iteration_id: 'it-cur' }));
  });

  test('抽屉：立项/结项、负载按窗口分组、强度算不出写"—"、已结束未复盘可记复盘', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-cur')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-cur'));
    const drawer = await screen.findByTestId('itd-drawer');
    expect(within(drawer).getByText(iterations[0].name)).toBeInTheDocument();
    expect(drawer.textContent).toContain(`kickoff ${iterations[0].start_date} · close ${iterations[0].end_date}`);
    expect(screen.getByTestId('itd-load-se1').textContent).toContain('120%');
    expect(screen.getByTestId('itd-load-mde1').textContent).toContain('—');
    expect(screen.getByTestId('itd-unestimated')).toHaveTextContent('1');
    // 进行中的迭代：复盘区写"迭代结束后复盘"，没有"记复盘"
    expect(within(drawer).queryByTestId('itd-retro-record')).not.toBeInTheDocument();
  });

  test('抽屉：已完成的节点没有记录确认人时，不露出空的分隔点', async () => {
    const doneAt = new Date(2026, 10, 29, 10, 10).toISOString();
    const done = (id: string, label: string, nodeType: string, name: string | null) => ({
      id, label, node_type: nodeType, date: shift(-10), status: 'done', risk: null, completed_at: doneAt, completed_by_name: name,
    });
    (api.iterations.list as jest.Mock).mockResolvedValue({
      data: [
        { ...iterations[0], milestones: [done('ms-a', '开工', 'start', '陈主管'), done('ms-b', '联调', 'integration', null)] },
        iterations[1],
      ],
    });
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-cur')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-cur'));
    const drawer = await screen.findByTestId('itd-drawer');
    // 有确认人：第二行"确认人 · 时间"；没有确认人：第二行只有时间，不能是 "Done · · 11-29 10:10"
    expect(within(drawer).getByTestId('itd-ms-ms-a')).toHaveTextContent(/Done\s*陈主管 · 11-29 10:10/);
    expect(within(drawer).getByTestId('itd-ms-ms-b')).toHaveTextContent(/Done\s*11-29 10:10/);
    expect(within(drawer).getByTestId('itd-ms-ms-b').textContent).not.toContain('· ·');
  });

  test('抽屉：移出需求 → iteration_id 置空并刷新', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-cur')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-cur'));
    await screen.findByTestId('itd-drawer');
    fireEvent.click(screen.getByTestId('itd-remove-p3'));
    await waitFor(() => expect(api.projects.update).toHaveBeenCalledWith('p3', { iteration_id: null }));
  });

  test('已结束的迭代：抽屉里给"记复盘"', async () => {
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-past')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-past'));
    await screen.findByTestId('itd-drawer');
    expect(screen.getByTestId('itd-retro-record')).toBeInTheDocument();
    fireEvent.click(screen.getByTestId('itd-retro-record'));
    expect(await screen.findByTestId('retro-dialog')).toBeInTheDocument();
  });

  test('已复盘：抽屉显示总结与"编辑复盘"，不再显示"记复盘"', async () => {
    (api.iterations.list as jest.Mock).mockResolvedValue({
      data: [{ ...iterations[1], id: 'it-done', name: '门户项目10月迭代（已复盘）', retro_date: shift(-16), retro_summary: '提测晚了两天，下阶段提前一轮联调' }],
    });
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-done')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-done'));
    await screen.findByTestId('itd-drawer');
    expect(screen.getByTestId('itd-retro-summary').textContent).toContain('提测晚了两天，下阶段提前一轮联调');
    expect(screen.queryByTestId('itd-retro-record')).not.toBeInTheDocument();
    expect(screen.queryByTestId('itd-retro-toggle')).not.toBeInTheDocument();
    fireEvent.click(screen.getByRole('button', { name: /编辑复盘|^Edit$/ }));
    expect(await screen.findByTestId('retro-dialog')).toBeInTheDocument();
  });

  test('复盘总结很长：默认折叠，可展开与收起', async () => {
    const longSummary = '第一段总结，提测晚了两天。'.repeat(20);
    (api.iterations.list as jest.Mock).mockResolvedValue({
      data: [{ ...iterations[1], id: 'it-long', name: '门户项目10月迭代（长复盘）', retro_date: shift(-16), retro_summary: longSummary }],
    });
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-long')).toBeInTheDocument());
    fireEvent.click(screen.getByTestId('itl-bar-it-long'));
    const summary = await screen.findByTestId('itd-retro-summary');
    expect(summary).not.toHaveClass('itd-retro--open');
    fireEvent.click(screen.getByTestId('itd-retro-toggle'));
    expect(summary).toHaveClass('itd-retro--open');
    fireEvent.click(screen.getByTestId('itd-retro-toggle'));
    expect(summary).not.toHaveClass('itd-retro--open');
  });

  test('锚点：已挂接 → 横幅 + 查看迭代', async () => {
    (api.projects.get as jest.Mock).mockResolvedValueOnce({ data: { ...projects[2] } });
    renderPage('/iterations?projectId=p3');
    const banner = await screen.findByTestId('iterations-anchor-banner');
    expect(banner.textContent).toContain('门户项目11月迭代');
    expect(screen.getByTestId('iterations-anchor-view-iteration')).toBeInTheDocument();
  });

  test('锚点：已结束的需求 → 横幅说明不参与排迭代', async () => {
    (api.projects.get as jest.Mock).mockResolvedValueOnce({ data: { ...projects[3] } });
    renderPage('/iterations?projectId=p4');
    const banner = await screen.findByTestId('iterations-anchor-banner');
    expect(banner.textContent).toMatch(/does not take part|不参与排迭代/);
  });

  test('锚点：需求找不到 → 横幅说明', async () => {
    (api.projects.get as jest.Mock).mockRejectedValueOnce(new Error('404'));
    renderPage('/iterations?projectId=gone');
    const banner = await screen.findByTestId('iterations-anchor-banner');
    expect(banner.textContent).toContain('Project not found');
  });

  test('锚点：非需求类 → 横幅 + 去需求台，没有"查看迭代"', async () => {
    (api.projects.get as jest.Mock).mockResolvedValueOnce({ data: { ...projects[4] } });
    renderPage('/iterations?projectId=p5');
    const banner = await screen.findByTestId('iterations-anchor-banner');
    expect(banner.textContent).toContain('This project type does not support iterations');
    expect(screen.queryByTestId('iterations-anchor-view-iteration')).not.toBeInTheDocument();
  });

  test('锚点：父需求（聚合行）→ 横幅指向子行', async () => {
    (api.projects.get as jest.Mock).mockResolvedValueOnce({ data: { ...projects[5] } });
    renderPage('/iterations?projectId=p6');
    const banner = await screen.findByTestId('iterations-anchor-banner');
    expect(banner.textContent).toContain('This project aggregates child items');
  });

  test('拖动挂接：位移超过阈值、落在未结束的段上才写入；Esc 取消不写入', async () => {
    // jsdom 没有 PointerEvent：用 MouseEvent 顶上，事件才带 clientX / button
    const w = window as any;
    const hadPointer = w.PointerEvent;
    if (!hadPointer) w.PointerEvent = w.MouseEvent;
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itp-row-p1')).toBeInTheDocument());
    const row = screen.getByTestId('itp-row-p1');
    const bar = screen.getByTestId('itl-bar-it-cur');
    const orig = (document as any).elementFromPoint;
    (document as any).elementFromPoint = () => bar;
    try {
      fireEvent.pointerDown(row, { button: 0, clientX: 100, clientY: 100, pointerId: 1 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 200, pointerId: 1 });
      expect(bar.className).toContain('itl-bar--drop');
      fireEvent.pointerUp(window, { clientX: 220, clientY: 200, pointerId: 1 });
      await waitFor(() => expect(api.projects.update).toHaveBeenCalledWith('p1', { iteration_id: 'it-cur' }));

      (api.projects.update as jest.Mock).mockClear();
      fireEvent.pointerDown(row, { button: 0, clientX: 100, clientY: 100, pointerId: 2 });
      fireEvent.pointerMove(window, { clientX: 220, clientY: 200, pointerId: 2 });
      fireEvent.keyDown(window, { key: 'Escape' });
      fireEvent.pointerUp(window, { clientX: 220, clientY: 200, pointerId: 2 });
      expect(api.projects.update).not.toHaveBeenCalled();
      expect(bar.className).not.toContain('itl-bar--drop');
    } finally {
      (document as any).elementFromPoint = orig;
      if (!hadPointer) delete w.PointerEvent;
    }
  });

  test('空态：没有迭代时时间表给空态与新建入口', async () => {
    (api.iterations.list as jest.Mock).mockResolvedValue({ data: [] });
    renderPage();
    expect(await screen.findByTestId('itl-empty')).toBeInTheDocument();
    fireEvent.click(within(screen.getByTestId('itl-empty')).getByRole('button'));
    expect(await screen.findByTestId('iteration-form-dialog')).toBeInTheDocument();
  });

  test('分隔条 A：拖动改左栏宽度并持久化，双击复位', async () => {
    document.documentElement.style.fontSize = '20px';
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itp-row-p1')).toBeInTheDocument());
    const split = screen.getByTestId('it-split-pool');
    const pool = screen.getByTestId('itp-pool');
    expect(pool.style.flexBasis).toBe('');
    fireEvent.pointerDown(split, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(split, { clientX: 220, pointerId: 1 }); // +6rem：17 → 23
    fireEvent.pointerUp(split, { clientX: 220, pointerId: 1 });
    expect(pool.style.flexBasis).toBe('23rem');
    expect(localStorage.getItem('iterations-pool-width-v1')).toBe('23');
    fireEvent.doubleClick(split);
    expect(pool.style.flexBasis).toBe('');
    expect(localStorage.getItem('iterations-pool-width-v1')).toBeNull();
    document.documentElement.style.fontSize = '';
  });

  test('分隔条 B：拖动项目列宽度，今天线用变量，双击复位', async () => {
    document.documentElement.style.fontSize = '20px';
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-cur')).toBeInTheDocument());
    const split = screen.getByTestId('it-split-gutter');
    const timeline = document.querySelector('.itl') as HTMLElement;
    expect(timeline.style.getPropertyValue('--itl-gutter')).toBe('8.5rem');
    expect(document.querySelector('.itl-today-line')?.getAttribute('style')).toContain('var(--itl-gutter)');
    fireEvent.pointerDown(split, { button: 0, clientX: 100, pointerId: 1 });
    fireEvent.pointerMove(split, { clientX: 140, pointerId: 1 }); // +2rem：8.5 → 10.5
    fireEvent.pointerUp(split, { clientX: 140, pointerId: 1 });
    expect(timeline.style.getPropertyValue('--itl-gutter')).toBe('10.5rem');
    expect(localStorage.getItem('iterations-gutter-width-v1')).toBe('10.5');
    fireEvent.doubleClick(split);
    expect(timeline.style.getPropertyValue('--itl-gutter')).toBe('8.5rem');
    expect(localStorage.getItem('iterations-gutter-width-v1')).toBeNull();
    document.documentElement.style.fontSize = '';
  });

  test('分隔条宽度从本地存储恢复', async () => {
    localStorage.setItem('iterations-pool-width-v1', '22');
    localStorage.setItem('iterations-gutter-width-v1', '11');
    renderPage();
    await waitFor(() => expect(screen.getByTestId('itl-bar-it-cur')).toBeInTheDocument());
    expect(screen.getByTestId('itp-pool').style.flexBasis).toBe('22rem');
    expect(document.querySelector('.itl')?.getAttribute('style')).toContain('--itl-gutter: 11rem');
    expect(screen.getByTestId('it-split-pool')).toHaveAttribute('aria-valuenow', '22');
    expect(screen.getByTestId('it-split-gutter')).toHaveAttribute('aria-valuenow', '11');
  });
});
