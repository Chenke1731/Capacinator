import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { Plus, X } from 'lucide-react';
import { api } from '../../lib/api-client';
import { queryKeys } from '../../lib/queryKeys';
import { isImeComposing } from '../../lib/ime';
import { Button } from '../../components/ui/button';
import { Input } from '../../components/ui/input';
import { Label } from '../../components/ui/label';
import { FormSelect } from '../ui/FormSelect';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../components/ui/dialog';

const FIXED_NODES = [
  { type: 'start', labelKey: 'iterations:nodes.start' },
  { type: 'deliverable_review', labelKey: 'iterations:nodes.deliverable_review' },
  { type: 'code', labelKey: 'iterations:nodes.code' },
  { type: 'integration', labelKey: 'iterations:nodes.integration' },
  { type: 'test_handoff', labelKey: 'iterations:nodes.test_handoff' },
  { type: 'close', labelKey: 'iterations:nodes.close' },
] as const;
const NOT_APPLICABLE_NODES = new Set(['deliverable_review', 'code', 'integration', 'test_handoff']);
/** 节点行与表头行共用同一组列宽（整串写在一起，构建时才扫得到） */
const MILESTONE_GRID = 'grid grid-cols-[minmax(5rem,1fr)_8rem_7.5rem_4.5rem_2rem] items-center gap-2';

export interface IterationMilestoneDraft {
  id?: string | null;
  node_type?: string | null;
  label: string;
  date: string;
  owner_id?: string | null;
  not_applicable?: boolean;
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
    milestones?: Array<{
      id?: string;
      node_type?: string | null;
      label: string;
      date?: string | null;
      owner_id?: string | null;
      not_applicable?: boolean;
    }>;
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
  milestone_order_invalid: 'milestoneOrderInvalid',
  not_applicable_not_allowed: 'notApplicableNotAllowed',
};

const fixedMilestones = (start: string, end: string): IterationMilestoneDraft[] => FIXED_NODES.map((node) => ({
  node_type: node.type,
  label: '',
  date: node.type === 'start' ? start : node.type === 'close' ? end : '',
  owner_id: null,
  not_applicable: false,
}));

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
  const previousStartRef = useRef('');
  const { data: people = [] } = useQuery({
    queryKey: queryKeys.people.list(),
    queryFn: async () => {
      const response = await api.people.list({ limit: 500 });
      const payload = response.data as any;
      return payload?.data ?? [];
    },
  });
  const ownerOptions = people.map((p: any) => ({ value: p.id, label: p.name }));

  const isEdit = Boolean(iteration);

  useEffect(() => {
    if (!open) return;
    setErrors({});
    setServerError(null);
    setActiveSuggestion(-1);
    if (iteration) {
      const byType = new Map((iteration.milestones ?? []).filter((m) => m.node_type).map((m) => [m.node_type, m]));
      const fixed = FIXED_NODES.map((node) => {
        const found = byType.get(node.type) as any;
        return {
          id: found?.id ?? null,
          node_type: node.type,
          label: t(node.labelKey),
          date: found?.date ?? (node.type === 'start' ? iteration.start_date : node.type === 'close' ? iteration.end_date : ''),
          owner_id: found?.owner_id ?? null,
          not_applicable: Boolean(found?.not_applicable),
        };
      });
      const custom = (iteration.milestones ?? []).filter((m) => !m.node_type).map((m) => ({
        id: m.id,
        node_type: null,
        label: m.label,
        date: m.date ?? '',
        owner_id: m.owner_id ?? null,
        not_applicable: Boolean(m.not_applicable),
      }));
      previousStartRef.current = iteration.start_date;
      setValues({
        name: iteration.name,
        start_date: iteration.start_date,
        end_date: iteration.end_date,
        project_name: iteration.project_name ?? '',
        milestones: [...fixed, ...custom],
      });
    } else {
      previousStartRef.current = '';
      setValues({ ...EMPTY, milestones: fixedMilestones('', '') });
    }
  }, [open, iteration, t]);

  // 开始日变化：未手改的开工日期跟随；结项日期始终等于结束日。
  useEffect(() => {
    const oldStart = previousStartRef.current;
    previousStartRef.current = values.start_date;
    setValues((cur) => ({
      ...cur,
      milestones: cur.milestones.map((m) => {
        if (m.node_type === 'close') return { ...m, date: cur.end_date };
        if (m.node_type === 'start' && (!m.date || m.date === oldStart)) return { ...m, date: cur.start_date };
        return m;
      }),
    }));
  }, [values.start_date, values.end_date]);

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
    setValues((cur) => ({
      ...cur,
      milestones: [...cur.milestones, { node_type: null, label: '', date: '', owner_id: null, not_applicable: false }],
    }));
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
      if (!m.node_type && !m.label.trim()) next[`milestones[${i}].label`] = t('iterations:form.labelRequired');
      if (m.not_applicable) return;
      if (!m.node_type && !m.date) {
        next[`milestones[${i}].date`] = t('iterations:form.dateRequired');
        return;
      }
      if (m.date && values.start_date && values.end_date && (m.date < values.start_date || m.date > values.end_date)) {
        next[`milestones[${i}].date`] = t('iterations:form.milestoneOutOfWindow');
      }
    });
    const ordered = values.milestones
      .map((m, index) => ({ m, index }))
      .filter(({ m }) => m.node_type && m.date && !m.not_applicable);
    let previous: { date: string; index: number } | null = null;
    for (const { m, index } of ordered) {
      if (previous && m.date! < previous.date) {
        next[`milestones[${index}].date`] = t('iterations:form.milestoneOrderInvalid');
        break;
      }
      previous = { date: m.date!, index };
    }
    return next;
  };

  const applyServerErrors = (details: Array<{ field: string; reason: string }>) => {
    const mapped: FieldErrors = {};
    for (const detail of details) {
      const message = t(`iterations:form.${REASON_KEY[detail.reason] ?? 'saveFailed'}`);
      const nodeMatch = /^milestones\.([a-z_]+)\.date$/.exec(detail.field);
      if (nodeMatch) {
        const index = values.milestones.findIndex((m) => m.node_type === nodeMatch[1]);
        if (index >= 0) mapped[`milestones[${index}].date`] = message;
        continue;
      }
      mapped[detail.field] = message;
    }
    setErrors((cur) => ({ ...cur, ...mapped }));
  };

  const mutation = useMutation({
    mutationFn: async () => {
      const payload = {
        name: values.name.trim(),
        start_date: values.start_date,
        end_date: values.end_date,
        project_name: values.project_name.trim() || null,
        milestones: values.milestones.map((m) => ({
          id: m.id ?? null,
          node_type: m.node_type ?? null,
          label: m.label.trim(),
          date: m.not_applicable ? null : (m.date || null),
          owner_id: m.owner_id ?? null,
          not_applicable: Boolean(m.not_applicable),
        })),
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
        applyServerErrors(details);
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
      <DialogContent
        className="sm:max-w-[34rem]"
        data-testid="iteration-form-dialog"
        onOpenAutoFocus={(event) => {
          event.preventDefault();
          document.getElementById('iteration-name')?.focus();
        }}
      >
        <DialogHeader>
          <DialogTitle>{isEdit ? t('iterations:form.editTitle') : t('iterations:form.createTitle')}</DialogTitle>
          <DialogDescription>{t('iterations:form.windowHint')}</DialogDescription>
        </DialogHeader>

        {/* 弹窗自己滚动（与其他弹窗一致）：贴底操作区的渐隐提示与焦点避让都挂在“弹窗是滚动容器”上，
            这里再套一层内层滚动区，那两条规则就永远不触发（2026-12-01 窄窗口实测：操作区直接盖住内容） */}
        <div className="space-y-3 py-2">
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
                {t('iterations:form.addCustomMilestone')}
              </Button>
            </div>
            <div className="space-y-2">
              {/* 每一列都有看得见的名字：只靠"不指定"这种空值文案，读不出那一列是负责人 */}
              <div className={`${MILESTONE_GRID} text-xs text-[var(--text-tertiary)]`} aria-hidden="true">
                <span>{t('iterations:form.colNode')}</span>
                <span>{t('iterations:form.milestoneDate')}</span>
                <span>{t('iterations:form.owner')}</span>
                <span>{t('iterations:form.notApplicable')}</span>
                <span />
              </div>
              {values.milestones.map((m, index) => {
                const fixed = Boolean(m.node_type);
                const canNa = !fixed || NOT_APPLICABLE_NODES.has(m.node_type ?? '');
                return (
                  <div key={m.id ?? `${m.node_type ?? 'custom'}-${index}`} className="space-y-1">
                    <div className={MILESTONE_GRID}>
                      {fixed ? (
                        <span className="text-sm font-medium text-[var(--text-primary)]">{m.label || t(`iterations:nodes.${m.node_type}`)}</span>
                      ) : (
                        <Input
                          value={m.label}
                          placeholder={t('iterations:form.milestoneLabel')}
                          aria-label={t('iterations:form.milestoneLabel')}
                          aria-invalid={Boolean(errors[`milestones[${index}].label`])}
                          onChange={(e) => setMilestone(index, { label: e.target.value })}
                        />
                      )}
                      <Input
                        type="date"
                        value={m.date}
                        disabled={m.not_applicable || m.node_type === 'close'}
                        aria-label={t('iterations:form.milestoneDate')}
                        aria-invalid={Boolean(errors[`milestones[${index}].date`])}
                        onChange={(e) => setMilestone(index, { date: e.target.value })}
                      />
                      <FormSelect
                        testId={`iteration-owner-${index}`}
                        ariaLabel={t('iterations:form.owner')}
                        value={m.owner_id ?? ''}
                        onChange={(value) => setMilestone(index, { owner_id: value || null })}
                        options={ownerOptions}
                        emptyLabel={t('iterations:form.noOwner')}
                      />
                      {canNa ? (
                        <label className="flex items-center gap-1 text-xs text-[var(--text-secondary)] whitespace-nowrap">
                          <input
                            type="checkbox"
                            checked={Boolean(m.not_applicable)}
                            aria-label={t('iterations:form.notApplicableAria')}
                            onChange={(e) => setMilestone(index, { not_applicable: e.target.checked })}
                          />
                          {t('iterations:form.notApplicable')}
                        </label>
                      ) : <span />}
                      {fixed ? (
                        <span className="w-8" />
                      ) : (
                        <Button
                          type="button"
                          variant="ghost"
                          size="icon"
                          aria-label={t('iterations:form.removeMilestone')}
                          onClick={() => removeMilestone(index)}
                        >
                          <X size={14} />
                        </Button>
                      )}
                    </div>
                    {/* 派生日期的原因贴在它自己那一行下面：集中写在别处的一行小字，看不出说的是哪一行 */}
                    {m.node_type === 'start' && <p className="text-xs text-[var(--text-tertiary)]">{t('iterations:form.startFollows')}</p>}
                    {m.node_type === 'close' && <p className="text-xs text-[var(--text-tertiary)]">{t('iterations:form.closeLocked')}</p>}
                    {(errors[`milestones[${index}].label`] || errors[`milestones[${index}].date`]) && (
                      <p className="text-xs text-[var(--status-danger-text)]">
                        {errors[`milestones[${index}].label`] ?? errors[`milestones[${index}].date`]}
                      </p>
                    )}
                  </div>
                );
              })}
            </div>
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
