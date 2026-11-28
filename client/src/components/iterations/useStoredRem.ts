import { useCallback, useState } from 'react';

/**
 * 分隔条宽度（rem）的本地记忆。只负责"读消毒 + 内存值 + 提交时落盘"；
 * 动态上限（板宽/时间表宽度百分比）由调用方在显示和提交前再钳一次。
 *
 * 拖动过程只调 setValue（不写盘），松手/键盘/复位才 commit。
 */
export function clampRem(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function readStored(key: string, min: number, max: number, fallback: number | null): number | null {
  try {
    const raw = localStorage.getItem(key);
    if (raw == null) return fallback;
    const parsed = JSON.parse(raw);
    if (typeof parsed !== 'number' || !Number.isFinite(parsed)) return fallback;
    return clampRem(parsed, min, max);
  } catch {
    return fallback;
  }
}

export interface StoredRemOptions {
  min: number;
  max: number;
  /** null = 没有用户值时回到自动（响应式）宽度 */
  fallback: number | null;
}

export function useStoredRem(key: string, { min, max, fallback }: StoredRemOptions) {
  const [value, setValueState] = useState<number | null>(() => readStored(key, min, max, fallback));

  const setValue = useCallback((next: number | null) => {
    setValueState(next == null ? null : clampRem(next, min, max));
  }, [min, max]);

  const commit = useCallback((next: number | null) => {
    const clamped = next == null ? null : clampRem(next, min, max);
    setValueState(clamped);
    try {
      if (clamped == null) localStorage.removeItem(key);
      else localStorage.setItem(key, JSON.stringify(clamped));
    } catch {
      // 存储不可用（隐私模式/配额）时保持内存值，不阻断交互
    }
    return clamped;
  }, [key, min, max]);

  return { value, setValue, commit };
}
