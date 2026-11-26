import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { isImeComposing } from '../../lib/ime';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog';

/**
 * 新建 / 编辑迭代（设计 §9）。
 *
 * 立项日 = 开始日、结项日 = 结束日（2026-11-26 确认的定义）；关键日期是过程节点，
 * 必须落在这一对日期之间。所属项目是文本 + 建议列表（没有项目主数据）。
 * 输入法输入中不响应方向键与回车——建议列表自己做，不交给原生 datalist。
 */
export interface IterationMilestoneDraft {
  label: string;
  date: string;
}

export interface IterationFormValues {
  name: string;
  start_date: string;
  end_date: string;
  project_name: string;
  milestones: IterationMilestoneDraft[];
}

interface IterationFormDialogProps {
  open: boolean;
  /** null = 新建 */
  iteration: {
    id: string;
    name: string;
    start_date: string;
    end_date: string;
    project_name?: string | null;
    milestones?: Array<{ label: string; date: string }>;
  } | null;
  /** 已有迭代的项目名，用于输入建议 */
  projectNames: string[];
  onClose: () => void;
}

const EMPTY: IterationFormValues = { name: '', start_date: '', end_date: '', project_name: '', milestones: [] };

type FieldErrors = Record<string, string>;

const REASON_KEY: Record<string, string> = {
  name_required: 'nameRequired',
  name_too_long: 'nameTooLong',
  start_after_end: 'endBeforeStart',
  date_invalid: 'dateInvalid',
  date_out_of_window: 'milestoneOutOfWindow',
  label_required: 'labelRequired',
  label_too_long: 'labelTooLong',
  project_name_too_long: 'projectNameTooLong',
};

export function IterationFormDialog({ open, iteration, projectNames, onClose }: IterationFormDialogProps) {
  const { t } = useTranslation();
  const queryClient = useQueryClient();
  const [values, setValues] = useState<IterationFormValues>(EMPTY);
  const [errors, setErrors] = useState<FieldErrors>({});
  const [serverError, setServerError] = useState<string | null>(null);
  const [projectFocus, setProjectFocus] = useState(false);
  const [composing, setComposing] = useState(false);
  const [activeSuggestion, setActiveSuggestion] = useState(-1);
  const projectWrapRef = useRef<HTMLDivElement | null>(null);

  const isEdit = Boolean(iteration);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setServerError(null);
    setActiveSuggestion(-1);
    if (iteration) {
      setValues({
        name: iteration.name,
        start_date: iteration.start_date,
        end_date: iteration.end_date,
        project_name: iteration.project_name ?? '',
        milestones: (iteration.milestones ?? []).map((m) => ({ label: m.label, date: m.date })),
      });
    } else {
      setValues(EMPTY);
    }
  }, [open, iteration]);

  // 外点收起建议列表
  useEffect(() => {
    if (!open) return;
    const onDown = (ev: MouseEvent) => {
      if (!projectWrapRef.current?.contains(ev.target as Node)) setProjectFocus(false);
    };
    document.addEventListener('mousedown', onDown);
    return () => document.removeEventListener('mousedown', onDown);
  }, [open]);

  const suggestions = useMemo(() => {
    const q = values.project_name.trim().toLowerCase();
    const names = [...new Set(projectNames.map((n) => n.trim()).filter(Boolean))];
    return names.filter((n) => !q || n.toLowerCase().includes(q)).slice(0, 6);
  }, [projectNames, values.project_name]);

  const setField = <K extends keyof IterationFormValues>(key: K, value: IterationFormValues[K]) => {
    setValues((cur) => ({ ...cur, [key]: value }));
    setErrors((cur) => {
      if (!cur[key as string]) return cur;
      const next = { ...cur };
      delete next[key as string];
      return next;
    });
  };

  const setMilestone = (index: number, patch: Partial<IterationMilestoneDraft>) => {
    setValues((cur) => ({
      ...cur,
      milestones: cur.milestones.map((m, i) => (i === index ? { ...m, ...patch } : m)),
    }));
    setErrors((cur) => {
      const next = { ...cur };
      delete next[`milestones[${index}].label`];
      delete next[`milestones[${index}].date`];
      return next;
    });
  };

  const addMilestone = () => {
    setValues((cur) => ({ ...cur, milestones: [...cur.milestones, { label: '', date: '' }] }));
  };

  const removeMilestone = (index: number) => {
    setValues((cur) => ({ ...cur, milestones: cur.milestones.filter((_, i) => i !== index) }));
  };

  const validate = (): FieldErrors => {
    const next: FieldErrors = {};
    if (!values.name.trim()) next.name = t('iterations:form.nameRequired');
    if (!values.start_date) next.start_date = t('iterations:form.dateRequired');
    if (!values.end_date) next.end_date = t('iterations:form.dateRequired');
    if (values.start_date && values.end_date && values.end_date < values.start_date) {
      next.end_date = t('iterations:form.endBeforeStart');
    }
    values.milestones.forEach((m, i) => {
      if (!m.label.trim()) next[`milestones[${i}].label`] = t('iterations:form.labelRequired');
      if (!m.date) next[`milestones[${i}].date`] = t('iterations:form.dateRequired');
      else if (values.start_date && values.end_date && (m.date < values.start_date || m.date > values.end_date)) {
        next[`milestones[${i}].date`] = t('iterations:form.milestoneOutOfWindow');
      }
    });
    return next;
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: values.name.trim(),
        start_date: values.start_date,
        end_date: values.end_date,
        project_name: values.project_name.trim() || null,
        milestones: values.milestones.map((m) => ({ label: m.label.trim(), date: m.date })),
      };
      return iteration ? api.iterations.update(iteration.id, payload as any) : api.iterations.create(payload as any);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.iterations.all });
      onClose();
    },
    onError: (err: any) => {
      const body = err?.response?.data;
      if (err?.response?.status === 409) {
        setErrors((cur) => ({ ...cur, name: t('iterations:form.duplicateName') }));
        return;
      }
      const details: Array<{ field: string; reason: string }> = Array.isArray(body?.details) ? body.details : [];
      if (details.length) {
        const mapped: FieldErrors = {};
        for (const d of details) {
          mapped[d.field] = t(`iterations:form.${REASON_KEY[d.reason] ?? 'saveFailed'}`);
        }
        setErrors((cur) => ({ ...cur, ...mapped }));
        return;
      }
      setServerError(body?.message ?? t('iterations:form.saveFailed'));
    },
  });

  const submit = () => {
    const next = validate();
    setErrors(next);
    setServerError(null);
    if (Object.keys(next).length) return;
    mutation.mutate();
  };

  const onProjectKeyDown = (ev: React.KeyboardEvent<HTMLInputElement>) => {
    if (isImeComposing(ev)) return;
    if (!suggestions.length) return;
    if (ev.key === 'ArrowDown') {
      ev.preventDefault();
      setActiveSuggestion((cur) => (cur + 1) % suggestions.length);
    } else if (ev.key === 'ArrowUp') {
      ev.preventDefault();
      setActiveSuggestion((cur) => (cur <= 0 ? suggestions.length - 1 : cur - 1));
    } else if (ev.key === 'Enter' && !isImeComposing(ev) && activeSuggestion >= 0) {
      ev.preventDefault();
      setField('project_name', suggestions[activeSuggestion]);
      setProjectFocus(false);
      setActiveSuggestion(-1);
    } else if (ev.key === 'Escape') {
      setProjectFocus(false);
      setActiveSuggestion(-1);
    }
  };

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!next) onClose(); }}>
      <DialogContent className="flex max-h-[85vh] flex-col sm:max-w-[36rem]" data-testid="iteration-form-dialog">
        <DialogHeader>
          <DialogTitle>{isEdit ? t('iterations:form.editTitle') : t('iterations:form.createTitle')}</DialogTitle>
          <DialogDescription>{t('iterations:form.windowHint')}</DialogDescription>
        </DialogHeader>

        <div className="min-h-0 flex-1 space-y-3 overflow-y-auto py-2">
          <div className="space-y-1">
            <Label htmlFor="iteration-project">{t('iterations:form.project')}</Label>
            <div className="relative" ref={projectWrapRef}>
              <Input
                id="iteration-project"
                value={values.project_name}
                placeholder={t('iterations:form.projectPlaceholder')}
                autoComplete="off"
                onFocus={() => setProjectFocus(true)}
                onCompositionStart={() => setComposing(true)}
                onCompositionEnd={() => setComposing(false)}
                onKeyDown={onProjectKeyDown}
                onChange={(e) => {
                  setField('project_name', e.target.value);
                  setProjectFocus(true);
                  setActiveSuggestion(-1);
                }}
              />
              {projectFocus && !composing && suggestions.length > 0 && (
                <div
                  className="absolute left-0 right-0 top-full z-20 mt-1 max-h-48 overflow-auto rounded-md border bg-[var(--bg-primary)] py-1 shadow-lg"
                  role="listbox"
                  data-testid="iteration-project-suggestions"
                >
                  {suggestions.map((name, index) => (
                    <button
                      key={name}
                      type="button"
                      role="option"
                      aria-selected={index === activeSuggestion}
                      className={`block w-full px-3 py-1.5 text-left text-sm ${index === activeSuggestion ? 'bg-[var(--bg-hover)]' : ''}`}
                      onMouseDown={(e) => e.preventDefault()}
                      onClick={() => {
                        setField('project_name', name);
                        setProjectFocus(false);
                        setActiveSuggestion(-1);
                      }}
                    >
                      {name}
                    </button>
                  ))}
                </div>
              )}
            </div>
            {errors.project_name && <p className="text-xs text-[var(--status-danger-text)]">{errors.project_name}</p>}
          </div>

          <div className="space-y-1">
            <Label htmlFor="iteration-name">{t('iterations:form.name')}</Label>
            <Input
              id="iteration-name"
              value={values.name}
              placeholder={t('iterations:namePlaceholder')}
              aria-invalid={Boolean(errors.name)}
              onChange={(e) => setField('name', e.target.value)}
            />
            {errors.name && <p className="text-xs text-[var(--status-danger-text)]">{errors.name}</p>}
          </div>

          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1">
              <Label htmlFor="iteration-start">{t('iterations:form.startDate')}</Label>
              <Input
                id="iteration-start"
                type="date"
                value={values.start_date}
                aria-invalid={Boolean(errors.start_date)}
                onChange={(e) => setField('start_date', e.target.value)}
              />
              {errors.start_date && <p className="text-xs text-[var(--status-danger-text)]">{errors.start_date}</p>}
            </div>
            <div className="space-y-1">
              <Label htmlFor="iteration-end">{t('iterations:form.endDate')}</Label>
              <Input
                id="iteration-end"
                type="date"
                value={values.end_date}
                aria-invalid={Boolean(errors.end_date)}
                onChange={(e) => setField('end_date', e.target.value)}
              />
              {errors.end_date && <p className="text-xs text-[var(--status-danger-text)]">{errors.end_date}</p>}
            </div>
          </div>

          <div className="space-y-2">
            <div className="flex items-center justify-between">
              <Label>{t('iterations:form.milestones')}</Label>
              <Button type="button" variant="outline" size="sm" onClick={addMilestone} data-testid="iteration-add-milestone">
                <Plus size={14} />
                {t('iterations:form.addMilestone')}
              </Button>
            </div>
            {values.milestones.length === 0 ? (
              <p className="text-xs text-[var(--text-secondary)]">{t('iterations:form.noMilestones')}</p>
            ) : (
              <div className="space-y-2">
                {values.milestones.map((m, index) => (
                  <div key={index} className="space-y-1">
                    <div className="flex items-center gap-2">
                      <Input
                        value={m.label}
                        placeholder={t('iterations:form.milestoneLabel')}
                        aria-label={t('iterations:form.milestoneLabel')}
                        aria-invalid={Boolean(errors[`milestones[${index}].label`])}
                        className="flex-1"
                        onChange={(e) => setMilestone(index, { label: e.target.value })}
                      />
                      <Input
                        type="date"
                        value={m.date}
                        aria-label={t('iterations:form.milestoneDate')}
                        aria-invalid={Boolean(errors[`milestones[${index}].date`])}
                        className="w-40"
                        onChange={(e) => setMilestone(index, { date: e.target.value })}
                      />
                      <Button
                        type="button"
                        variant="ghost"
                        size="icon"
                        aria-label={t('iterations:form.removeMilestone')}
                        onClick={() => removeMilestone(index)}
                      >
                        <X size={14} />
                      </Button>
                    </div>
                    {(errors[`milestones[${index}].label`] || errors[`milestones[${index}].date`]) && (
                      <p className="text-xs text-[var(--status-danger-text)]">
                        {errors[`milestones[${index}].label`] ?? errors[`milestones[${index}].date`]}
                      </p>
                    )}
                  </div>
                ))}
              </div>
            )}
          </div>

          {serverError && <p className="text-sm text-[var(--status-danger-text)]" role="alert">{serverError}</p>}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>{t('iterations:cancel')}</Button>
          <Button type="button" onClick={submit} disabled={mutation.isPending}>
            {mutation.isPending ? t('iterations:form.saving') : t('iterations:save')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}
