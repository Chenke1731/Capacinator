/**
 * 记复盘小对话框（设计 4.6 / §8）：日期必填、总结可空；保存把两个字段一起写回迭代。
 * 抽屉里三种状态（进行中无入口、已结束未复盘、已复盘显示总结）由页面测试覆盖。
 */
import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import '@testing-library/jest-dom';
import { RetroDialog } from '../RetroDialog';
import { api } from '../../../lib/api-client';
import { toLocalISO } from '../timelineMath';

jest.mock('../../../lib/api-client', () => ({
  api: {
    iterations: { update: jest.fn() },
  },
}));

const iteration = { id: 'it-1', name: '门户项目11月迭代', retro_date: null as string | null, retro_summary: null as string | null };

function renderDialog(onClose = jest.fn()) {
  const client = new QueryClient({ defaultOptions: { mutations: { retry: false } } });
  render(
    <QueryClientProvider client={client}>
      <RetroDialog open iteration={iteration} onClose={onClose} />
    </QueryClientProvider>,
  );
  return onClose;
}

beforeEach(() => {
  jest.clearAllMocks();
  (api.iterations.update as jest.Mock).mockResolvedValue({ success: true });
});

test('保存：日期默认今天，空总结写成 null', async () => {
  const onClose = renderDialog();
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.iterations.update).toHaveBeenCalledWith('it-1', {
    retro_date: toLocalISO(new Date()),
    retro_summary: null,
  }));
  expect(onClose).toHaveBeenCalled();
});

test('保存：填了总结就把原文写回（判断空看 trim 后的值）', async () => {
  renderDialog();
  fireEvent.change(screen.getByLabelText('Summary'), { target: { value: '  提测晚了两天，下次提前一轮联调  ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.iterations.update).toHaveBeenCalledWith('it-1', {
    retro_date: toLocalISO(new Date()),
    retro_summary: '  提测晚了两天，下次提前一轮联调  ',
  }));
});

test('保存：只有空白字符的总结按空处理', async () => {
  renderDialog();
  fireEvent.change(screen.getByLabelText('Summary'), { target: { value: '   ' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  await waitFor(() => expect(api.iterations.update).toHaveBeenCalledWith('it-1', {
    retro_date: toLocalISO(new Date()),
    retro_summary: null,
  }));
});

test('日期清空：提示必填，不发出写请求', () => {
  renderDialog();
  fireEvent.change(screen.getByLabelText('Retro date'), { target: { value: '' } });
  fireEvent.click(screen.getByRole('button', { name: 'Save' }));
  expect(screen.getByRole('alert').textContent).toContain('Pick the retro date');
  expect(api.iterations.update).not.toHaveBeenCalled();
});
