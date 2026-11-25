import { useCallback } from 'react';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { queryKeys } from '../../lib/queryKeys';
import { saveWithRetry } from '../../lib/retryableSave';
import { translateServerMessage } from '../../lib/i18n-error';

/**
 * 看板单元格"选中即存"的统一出口（2026-11-22）。
 *
 * 此前每个单元格直接调接口、各自 try/finally：保存失败时气泡已关、按钮恢复、
 * 界面没有任何提示，单元格还是旧值——用户以为已经改好了（盲评 F7）。
 * 项目页其实早有"保存失败"提示条（信息 + 重试 + 关闭），但它只观察 React
 * Query 的 mutation 缓存，直接调接口的保存它看不见。
 *
 * - 走 mutation：失败进入那条提示条，重试按钮用同一份请求再发一次。
 * - 瞬时失败（断网、超时、5xx、429）先自动重试两次，仍失败才提示。
 * - 提示带上字段名："优先级没有保存成功：<原因>"，而不是一句裸错误。
 * - 成功后失效项目查询并通知看板刷新。
 *
 * 用法：const { save, busy } = useCellSave(onSaved);
 *       save(t('projects:board.colPriority'), () => api.projects.update(id, { priority: p }));
 */
interface CellSave {
  /** 字段的显示名（已翻译），只用于失败提示。 */
  field: string;
  /** 要执行的写入。重试时原样再执行一次，所以它必须是幂等或可重放的。 */
  work: () => Promise<unknown>;
}

/** 失败提示上显示的原因：优先服务端给的说明句，其次类别词，最后传输层的。
 *  控制器的 4xx 是 `{ error: 'Conflict', message: '…' }`——error 只是类别，真正的原因在 message 里。
 *  接口层只就地翻译了 error，这句在这里翻：认识的原句换成中文，不认识的保留原文。 */
export function saveFailureReason(error: unknown, fallback: string): string {
  const data = (error as { response?: { data?: { error?: unknown; message?: unknown } } } | null)?.response?.data;
  if (data && typeof data.message === 'string' && data.message.trim()) return translateServerMessage(data.message.trim());
  if (data && typeof data.error === 'string' && data.error.trim()) return data.error.trim();
  const message = (error as { message?: unknown } | null)?.message;
  return typeof message === 'string' && message.trim() ? message.trim() : fallback;
}

export function useCellSave(onSaved?: () => void) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const { mutate, isPending } = useMutation({
    mutationFn: async ({ field, work }: CellSave) => {
      try {
        await saveWithRetry(work);
      } catch (error) {
        throw new Error(
          t('projects:cellSave.failed', { field, reason: saveFailureReason(error, t('common:unknownError')) })
        );
      }
    },
    onSuccess: async () => {
      await queryClient.invalidateQueries({ queryKey: queryKeys.projects.all });
      onSaved?.();
    },
  });
  const save = useCallback((field: string, work: () => Promise<unknown>) => mutate({ field, work }), [mutate]);
  return { save, busy: isPending };
}
