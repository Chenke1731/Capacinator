import { isTransientSaveError, saveWithRetry } from '../retryableSave';

/** 错误对象与接口层抛出的一致：带 response.status 的 HTTP 错误，或没有 response 的传输层错误。 */
const httpError = (status: number, data?: Record<string, unknown>) => ({
  response: { status, data },
  message: `Request failed with status code ${status}`,
});
const networkError = () => new Error('Network Error');
const recordingSleep = (sleeps: number[]) => async (ms: number) => {
  sleeps.push(ms);
};

describe('saveWithRetry', () => {
  test('a save that succeeds is sent once, with no waiting', async () => {
    const save = jest.fn().mockResolvedValue('ok');
    const sleeps: number[] = [];

    await expect(saveWithRetry(save, { sleep: recordingSleep(sleeps) })).resolves.toBe('ok');

    expect(save).toHaveBeenCalledTimes(1);
    expect(sleeps).toEqual([]);
  });

  test('a transient failure is retried until it succeeds — 300ms, then 600ms', async () => {
    const save = jest
      .fn()
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(httpError(503))
      .mockResolvedValue('ok');
    const sleeps: number[] = [];

    await expect(saveWithRetry(save, { sleep: recordingSleep(sleeps) })).resolves.toBe('ok');

    expect(save).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([300, 600]);
  });

  test('three failed attempts is the end: the last error is thrown', async () => {
    const last = httpError(500);
    const save = jest
      .fn()
      .mockRejectedValueOnce(networkError())
      .mockRejectedValueOnce(httpError(429))
      .mockRejectedValue(last);
    const sleeps: number[] = [];

    await expect(saveWithRetry(save, { sleep: recordingSleep(sleeps) })).rejects.toBe(last);

    expect(save).toHaveBeenCalledTimes(3);
    expect(sleeps).toEqual([300, 600]);
  });

  test.each([[400], [401], [403], [404], [409], [422]])(
    'a %s is not retried — the same request would fail again',
    async (status) => {
      const error = httpError(status);
      const save = jest.fn().mockRejectedValue(error);
      const sleep = jest.fn();

      await expect(saveWithRetry(save, { sleep })).rejects.toBe(error);

      expect(save).toHaveBeenCalledTimes(1);
      expect(sleep).not.toHaveBeenCalled();
    }
  );
});

describe('isTransientSaveError', () => {
  test.each([
    [429, true],
    [500, true],
    [502, true],
    [503, true],
    [400, false],
    [401, false],
    [403, false],
    [409, false],
  ])('%s → %s', (status, expected) => {
    expect(isTransientSaveError(httpError(status))).toBe(expected);
  });

  test('no response at all (offline, timeout) counts as transient', () => {
    expect(isTransientSaveError(networkError())).toBe(true);
    expect(isTransientSaveError({})).toBe(true);
  });
});
