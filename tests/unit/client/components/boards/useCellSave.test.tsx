import React from 'react';
import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { useMutationFailureToaster } from '../../../../../client/src/hooks/useMutationFailureToaster';
import { useCellSave } from '../../../../../client/src/components/boards/useCellSave';

/**
 * 看板单元格"选中即存"：保存失败必须看得见、能重试（2026-11-22）。
 * 此前这些单元格直接调接口，而项目页的失败提示条只观察 mutation 缓存，
 * 所以失败时界面没有任何提示。
 */
let attempts = 0;
/** 当前每次保存抛出的错误；null = 成功。测试在重试前可以把它改成 null。 */
let failing: unknown;
const saved = jest.fn();

function Harness() {
  const { failure, dismiss } = useMutationFailureToaster();
  const { save, busy } = useCellSave(saved);
  return (
    <div>
      <button
        onClick={() =>
          save('Priority', async () => {
            attempts += 1;
            if (failing) throw failing;
            return 'ok';
          })
        }
      >
        save
      </button>
      <span data-testid="busy">{String(busy)}</span>
      {failure && (
        <div role="alert">
          <span>{failure.message}</span>
          <button onClick={failure.retry} disabled={!failure.canRetry}>
            retry
          </button>
          <button onClick={dismiss}>dismiss</button>
        </div>
      )}
    </div>
  );
}

const transient = () => ({ response: { status: 503 }, message: 'Request failed with status code 503' });
const rejected = () => ({
  response: { status: 409, data: { error: 'Conflict' } },
  message: 'Request failed with status code 409',
});

describe('useCellSave', () => {
  let queryClient: QueryClient;

  const renderHarness = () => {
    render(
      <QueryClientProvider client={queryClient}>
        <Harness />
      </QueryClientProvider>
    );
    return jest.spyOn(queryClient, 'invalidateQueries');
  };

  beforeEach(() => {
    attempts = 0;
    failing = null;
    saved.mockClear();
    queryClient = new QueryClient({ defaultOptions: { queries: { retry: false }, mutations: { retry: false } } });
  });

  test('a save that succeeds is sent once, refreshes the board and shows nothing', async () => {
    const invalidate = renderHarness();
    await userEvent.click(screen.getByText('save'));

    await waitFor(() => expect(saved).toHaveBeenCalled());
    expect(attempts).toBe(1);
    expect(invalidate).toHaveBeenCalled();
    await waitFor(() => expect(screen.getByTestId('busy')).toHaveTextContent('false'));
    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });

  test('a transient failure is retried twice before it counts as failed; the bar names the field', async () => {
    failing = transient();
    renderHarness();
    await userEvent.click(screen.getByText('save'));
    // 两次自动重试各等一会（300ms、600ms）
    await screen.findByRole('alert', {}, { timeout: 4000 });

    expect(attempts).toBe(3);
    expect(screen.getByText(/Priority was not saved: Request failed with status code 503/)).toBeInTheDocument();
    expect(screen.getByText('retry')).toBeEnabled();
    await waitFor(() => expect(screen.getByTestId('busy')).toHaveTextContent('false'));
  });

  test('a non-transient failure is not retried; the bar shows the server reason', async () => {
    failing = rejected();
    renderHarness();
    await userEvent.click(screen.getByText('save'));

    expect(await screen.findByRole('alert')).toBeInTheDocument();
    expect(attempts).toBe(1);
    // 服务端给的文案（接口层已翻译）优先于传输层的通用文案
    expect(screen.getByText('Priority was not saved: Conflict')).toBeInTheDocument();
  });

  test('retry sends the same request again; if it fails once more the bar stays and the button is disabled', async () => {
    failing = rejected();
    renderHarness();
    await userEvent.click(screen.getByText('save'));
    await screen.findByRole('alert');

    await userEvent.click(screen.getByText('retry'));

    await waitFor(() => expect(attempts).toBe(2));
    expect(screen.getByRole('alert')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByText('retry')).toBeDisabled());
  });

  test('a retry that succeeds clears the bar', async () => {
    failing = rejected();
    renderHarness();
    await userEvent.click(screen.getByText('save'));
    await screen.findByRole('alert');

    failing = null;
    await userEvent.click(screen.getByText('retry'));

    await waitFor(() => expect(attempts).toBe(2));
    await waitFor(() => expect(screen.queryByRole('alert')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('busy')).toHaveTextContent('false'));
  });

  test('dismiss clears the bar', async () => {
    failing = rejected();
    renderHarness();
    await userEvent.click(screen.getByText('save'));
    await screen.findByRole('alert');

    await userEvent.click(screen.getByText('dismiss'));

    expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  });
});
