import React, { useEffect, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Textarea } from '../ui/textarea';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../ui/dialog';
import { toLocalISO } from './timelineMath';

interface RetroDialogProps {
  open: boolean;
  iteration: { id: string; name: string; retro_date?: string | null; retro_summary?: string | null } | null;
  onClose: () => void;
}

/** 记复盘（设计 4.6/§8）：复盘日期 + 总结；日期必填（有日期即"已复盘"），总结可空 */
export function RetroDialog({ open, iteration, onClose }: RetroDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [date, setDate] = useState('');
  const [summary, setSummary] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!open || !iteration) return;
    setDate(iteration.retro_date ?? toLocalISO(new Date()));
    setSummary(iteration.retro_summary ?? '');
    setError(null);
  }, [open, iteration]);

  const mutation = useMutation({
    mutationFn: () => api.iterations.update(iteration!.id, {
      retro_date: date,
      retro_summary: summary.trim() ? summary : null,
    }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
      onClose();
    },
    onError: (err: any) => setError(err?.response?.data?.message ?? t('iterations:retro.failed')),
  });

  const submit = () => {
    if (!date) {
      setError(t('iterations:retro.dateRequired'));
      return;
    }
    setError(null);
    mutation.mutate();
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[32rem]" data-testid="retro-dialog">
        <DialogHeader>
          <DialogTitle>{t('iterations:retro.title', { name: iteration?.name ?? '' })}</DialogTitle>
          <DialogDescription>{t('iterations:retro.hint')}</DialogDescription>
        </DialogHeader>
        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-2">
          <div className="space-y-1">
            <Label htmlFor="retro-date">{t('iterations:retro.date')}</Label>
            <Input id="retro-date" type="date" value={date} onChange={(e) => setDate(e.target.value)} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="retro-summary">{t('iterations:retro.summary')}</Label>
            <Textarea
              id="retro-summary"
              rows={8}
              value={summary}
              placeholder={t('iterations:retro.placeholder')}
              onChange={(e) => setSummary(e.target.value)}
            />
          </div>
          {error && <p className="text-sm text-[var(--status-danger-text)]" role="alert">{error}</p>}
        </div>
        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('iterations:retro.cancel')}</Button>
          <Button type="button" onClick={submit} disabled={mutation.isPending}>{t('iterations:retro.save')}</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
