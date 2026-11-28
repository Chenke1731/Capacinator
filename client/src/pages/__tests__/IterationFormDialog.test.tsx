/**
 * 新建/编辑迭代对话框（设计 §9，第一批）。
 * 覆盖：必填与窗口校验、关键日期落在窗口内、提交载荷（项目 + 关键日期）、
 * 编辑预填与更新、服务端 409/400 明细落到字段上。
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';
import { IterationFormDialog } from '../../components/iterations/IterationFormDialog';
import { api } from '../../lib/api-client';

jest.mock('../../lib/api-client', () => ({
  api: {
    iterations: { list: jest.fn(), create: jest.fn(), update: jest.fn(), delete: jest.fn() },
  },
}));

const renderDialog = (props: Partial<React.ComponentProps<typeof IterationFormDialog>> = {}) => {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  const onClose = jest.fn();
  render(
    <QueryClientProvider client={client}>
      <IterationFormDialog
        open
        iteration={null}
        projectNames={['门户项目', '数据平台项目']}
        onClose={onClose}
        {...props}
      />
    </QueryClientProvider>
  );
  return { onClose };
};

const fillCore = () => {
  fireEvent.change(screen.getByLabelText('Name'), { target: { value: '门户项目1月迭代' } });
  fireEvent.change(screen.getByLabelText('Kickoff (start)'), { target: { value: '2027-01-04' } });
  fireEvent.change(screen.getByLabelText('Close (end)'), { target: { value: '2027-01-29' } });
};

beforeEach(() => jest.clearAllMocks());

describe('IterationFormDialog', () => {
  test('必填校验：空表单保存不发请求，名称与日期都提示', async () => {
    renderDialog();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Enter a name')).toBeInTheDocument();
    expect(screen.getAllByText('Pick a date').length).toBe(2);
    expect(api.iterations.create).not.toHaveBeenCalled();
  });

  test('结项日早于立项日：拦下并发提示', async () => {
    renderDialog();
    fillCore();
    fireEvent.change(screen.getByLabelText('Close (end)'), { target: { value: '2027-01-01' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('The close date cannot be earlier than the kickoff date')).toBeInTheDocument();
    expect(api.iterations.create).not.toHaveBeenCalled();
  });

  test('关键日期必须落在窗口内', async () => {
    renderDialog();
    fillCore();
    fireEvent.click(screen.getByTestId('iteration-add-milestone'));
    fireEvent.change(screen.getByLabelText('Name (e.g. handover)'), { target: { value: '提测' } });
    fireEvent.change(screen.getAllByLabelText('Date').at(-1)!, { target: { value: '2027-02-02' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Key dates must fall between the kickoff and close dates')).toBeInTheDocument();
    expect(api.iterations.create).not.toHaveBeenCalled();
  });

  test('创建：带所属项目与关键日期，保存后关闭并提交完整载荷', async () => {
    (api.iterations.create as jest.Mock).mockResolvedValue({ success: true, data: {} });
    const { onClose } = renderDialog();
    fillCore();
    const project = screen.getByLabelText('Project');
    fireEvent.focus(project);
    fireEvent.click(await screen.findByRole('option', { name: '门户项目' }));
    fireEvent.click(screen.getByTestId('iteration-add-milestone'));
    fireEvent.change(screen.getByLabelText('Name (e.g. handover)'), { target: { value: '提测' } });
    fireEvent.change(screen.getAllByLabelText('Date').at(-1)!, { target: { value: '2027-01-18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(api.iterations.create).toHaveBeenCalledWith({
      name: '门户项目1月迭代',
      start_date: '2027-01-04',
      end_date: '2027-01-29',
      project_name: '门户项目',
      milestones: expect.arrayContaining([
        expect.objectContaining({ label: '提测', date: '2027-01-18', node_type: null }),
      ]),
    }));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('编辑：预填名称/日期/项目/关键日期，保存走 update', async () => {
    (api.iterations.update as jest.Mock).mockResolvedValue({ success: true, data: {} });
    const { onClose } = renderDialog({
      iteration: {
        id: 'it-1',
        name: '门户项目11月迭代',
        start_date: '2026-11-01',
        end_date: '2026-11-30',
        project_name: '门户项目',
        milestones: [{ label: '评审', date: '2026-11-28' }],
      },
    });
    expect(screen.getByText('Edit iteration')).toBeInTheDocument();
    expect(screen.getByLabelText('Name')).toHaveValue('门户项目11月迭代');
    expect(screen.getByLabelText('Kickoff (start)')).toHaveValue('2026-11-01');
    expect(screen.getAllByLabelText('Name (e.g. handover)').at(-1)).toHaveValue('评审');

    fireEvent.change(screen.getByLabelText('Name'), { target: { value: '门户项目11月迭代（改）' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(api.iterations.update).toHaveBeenCalledWith('it-1', expect.objectContaining({
      name: '门户项目11月迭代（改）',
      milestones: expect.arrayContaining([
        expect.objectContaining({ label: '评审', date: '2026-11-28', node_type: null }),
      ]),
    })));
    await waitFor(() => expect(onClose).toHaveBeenCalled());
  });

  test('服务端 409：同名错误落到名称字段', async () => {
    (api.iterations.create as jest.Mock).mockRejectedValue({ response: { status: 409, data: { message: '同名迭代已存在' } } });
    renderDialog();
    fillCore();
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('An iteration with this name already exists')).toBeInTheDocument();
  });

  test('服务端 400 明细：越界的关键日期落到那一行', async () => {
    (api.iterations.create as jest.Mock).mockRejectedValue({
      response: { status: 400, data: { message: '迭代参数不合法', details: [{ field: 'milestones[6].date', reason: 'date_out_of_window' }] } },
    });
    renderDialog();
    fillCore();
    fireEvent.click(screen.getByTestId('iteration-add-milestone'));
    fireEvent.change(screen.getByLabelText('Name (e.g. handover)'), { target: { value: '提测' } });
    fireEvent.change(screen.getAllByLabelText('Date').at(-1)!, { target: { value: '2027-01-18' } });
    fireEvent.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByText('Key dates must fall between the kickoff and close dates')).toBeInTheDocument();
  });
});
