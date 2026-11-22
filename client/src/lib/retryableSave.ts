/**
 * 看板单元格"选中即存"的瞬时失败自动重试（2026-11-22）。
 *
 * 哪些失败值得再发一次：没有响应（断网、超时）、5xx、429。4xx（校验、冲突、
 * 无权限）不重试——同一个请求再发一次不会变对，直接按失败处理。
 *
 * 纯函数、不依赖 React：sleep 可注入，单测不需要真等。
 */
export interface RetryOptions {
  /** 总尝试次数（含第一次）。 */
  attempts?: number;
  /** 第 n 次重试前等待 baseDelayMs × n。 */
  baseDelayMs?: number;
  sleep?: (ms: number) => Promise<void>;
}

const defaultSleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export function isTransientSaveError(error: unknown): boolean {
  const status = (error as { response?: { status?: number } } | null)?.response?.status;
  if (typeof status !== 'number') return true;
  return status === 429 || status >= 500;
}

export async function saveWithRetry<T>(save: () => Promise<T>, options: RetryOptions = {}): Promise<T> {
  const attempts = Math.max(1, options.attempts ?? 3);
  const baseDelayMs = options.baseDelayMs ?? 300;
  const sleep = options.sleep ?? defaultSleep;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      return await save();
    } catch (error) {
      if (attempt === attempts || !isTransientSaveError(error)) throw error;
      await sleep(baseDelayMs * attempt);
    }
  }
  // Unreachable: the loop returns or throws.
  throw new Error('saveWithRetry: no attempt was made');
}
