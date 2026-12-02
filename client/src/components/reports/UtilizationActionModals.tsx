import React, { useEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { AlertTriangle, CheckCircle2, Minus, Plus, Search } from 'lucide-react';
import { api } from '../../lib/api-client';
import { queryKeys, type ReportFilters } from '../../lib/queryKeys';
import { translateAxiosMessage, translateServerMessage } from '../../lib/i18n-error';
import { getDefaultReportDateRange } from '../../utils/date';
import { useToast } from '../../hooks/use-toast';
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from '../ui/dialog';
import { Button } from '../ui/button';
import { Input } from '../ui/input';
import { Label } from '../ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../ui/select';
import { Alert, AlertDescription } from '../ui/alert';
import { Spinner } from '../ui/spinner';
import { ReportStatusBadge } from './ReportStatusBadge';
import type { PersonUtilizationData } from './types';
import type { Project, ProjectAssignment, Role } from '../../types';
import './UtilizationActionModals.css';

const INITIAL_PROJECT_LIMIT = 12;
const PROJECTS_FETCH_LIMIT = 500;

function formatAssignmentDates(assignment: ProjectAssignment): string | null {
  const start = (assignment.computed_start_date || assignment.start_date || '').split('T')[0];
  const end = (assignment.computed_end_date || assignment.end_date || '').split('T')[0];
  if (start && end) return `${start} – ${end}`;
  return start || end || null;
}

function parseAllocationInt(raw: string): number | null {
  const trimmed = raw.trim();
  if (!/^\d+$/.test(trimmed)) return null;
  const n = Number(trimmed);
  if (!Number.isInteger(n) || n < 1 || n > 100) return null;
  return n;
}

function defaultSuggestedAllocation(utilization: number): number {
  const available = Math.max(0, Math.round(100 - utilization));
  if (available <= 0) return 20;
  return Math.min(Math.max(available, 10), Math.min(available, 50));
}

function rangesOverlap(
  aStart?: string,
  aEnd?: string,
  bStart?: string,
  bEnd?: string
): boolean {
  if (!aStart || !aEnd || !bStart || !bEnd) return true;
  return aStart <= bEnd && aEnd >= bStart;
}

function getHttpStatus(error: unknown): number | undefined {
  if (error && typeof error === 'object') {
    const errObj = error as { response?: { status?: number } };
    return errObj.response?.status;
  }
  return undefined;
}

function extractApiError(error: unknown, fallback: string): string {
  if (error && typeof error === 'object') {
    const errObj = error as {
      response?: { data?: { message?: string; error?: string } };
      message?: string;
    };
    const serverMsg = errObj.response?.data?.message || errObj.response?.data?.error;
    if (serverMsg) {
      const translated = translateServerMessage(serverMsg);
      if (translated) return translated;
    }
    if (errObj.message) {
      const translated = translateAxiosMessage(errObj.message);
      if (translated) return translated;
    }
  }
  return fallback;
}

function buildWindowAssignmentParams(personId: string, filters: ReportFilters) {
  return {
    person_id: personId,
    status: 'active',
    ...(filters.startDate ? { start_date: filters.startDate } : {}),
    ...(filters.endDate ? { end_date: filters.endDate } : {}),
    limit: 2000,
  };
}

function focusAndReveal(el: HTMLElement | null) {
  if (!el) return;
  if (typeof el.scrollIntoView === 'function') {
    el.scrollIntoView({ block: 'nearest' });
  }
  el.focus();
}

const LoadingSkeleton: React.FC<{ label: string }> = ({ label }) => (
  <div className="util-modal-skeleton-list" aria-busy="true">
    <div className="util-modal-loading">
      <Spinner size="sm" />
      <span>{label}</span>
    </div>
    <div className="util-modal-skeleton-card" aria-hidden="true" />
    <div className="util-modal-skeleton-card" aria-hidden="true" />
    <div className="util-modal-skeleton-card" aria-hidden="true" />
  </div>
);

export interface ReduceLoadModalProps {
  isOpen: boolean;
  onClose: () => void;
  person: PersonUtilizationData | null;
  filters: ReportFilters;
  scenarioId?: string;
}

export const ReduceLoadModal: React.FC<ReduceLoadModalProps> = ({
  isOpen,
  onClose,
  person,
  filters,
  scenarioId,
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const [draftAllocations, setDraftAllocations] = useState<Record<string, string>>({});
  const [confirmRemoveId, setConfirmRemoveId] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);

  const removeBtnRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const cancelConfirmRefs = useRef<Map<string, HTMLButtonElement | null>>(new Map());
  const alertRef = useRef<HTMLDivElement | null>(null);
  const personId = person?.id;

  useEffect(() => {
    if (!isOpen) {
      setDraftAllocations({});
      setConfirmRemoveId(null);
      setBusyId(null);
      setErrorMessage(null);
    }
  }, [isOpen, personId]);

  // 与利用率报表同源口径：只取当前场景、status='active'、且与报表日期窗口重叠的分配（F1）
  const {
    data: personAssignments = [],
    isLoading,
    isError,
    refetch,
  } = useQuery({
    queryKey: queryKeys.reports.utilizationPersonAssignments(
      personId ?? '',
      scenarioId,
      filters.startDate,
      filters.endDate
    ),
    queryFn: async () => {
      const response = await api.assignments.list(
        buildWindowAssignmentParams(personId!, filters) as never
      );
      return (response.data?.data ?? []) as ProjectAssignment[];
    },
    enabled: isOpen && !!personId,
  });

  const sortedAssignments = useMemo(
    () => [...personAssignments].sort((a, b) => (b.allocation_percentage || 0) - (a.allocation_percentage || 0)),
    [personAssignments]
  );

  const currentUtilization = person?.utilization ?? 0;
  const overBy = Math.max(0, Math.round(currentUtilization - 100));
  const anyBusy = busyId !== null;
  const untitledProject = t('reports:utilization.modals.untitledProject');

  const invalidateAfterChange = async () => {
    await Promise.all([
      queryClient.invalidateQueries({
        queryKey: queryKeys.reports.utilizationPersonAssignments(
          personId ?? '',
          scenarioId,
          filters.startDate,
          filters.endDate
        ),
      }),
      queryClient.invalidateQueries({ queryKey: queryKeys.people.assignments(personId ?? '', scenarioId) }),
      queryClient.invalidateQueries({ queryKey: queryKeys.reports.all }),
      queryClient.invalidateQueries({ queryKey: queryKeys.assignments.all }),
    ]);
  };

  const enterRemoveConfirm = (assignmentId: string) => {
    setConfirmRemoveId(assignmentId);
    // 卸载原按钮后把焦点稳妥移至「取消」（破坏性操作保守焦点，F5）
    requestAnimationFrame(() => {
      cancelConfirmRefs.current.get(assignmentId)?.focus();
    });
  };

  const exitRemoveConfirm = (assignmentId: string) => {
    setConfirmRemoveId(null);
    requestAnimationFrame(() => {
      removeBtnRefs.current.get(assignmentId)?.focus();
    });
  };

  const handleSaveAllocation = async (assignment: ProjectAssignment) => {
    if (!person || anyBusy) return;
    const raw = draftAllocations[assignment.id] ?? String(assignment.allocation_percentage);
    const nextAllocation = parseAllocationInt(raw);
    if (nextAllocation === null) {
      setErrorMessage(t('reports:utilization.modals.reduce.invalidAllocation'));
      return;
    }
    setErrorMessage(null);
    setBusyId(assignment.id);
    try {
      await api.assignments.update(assignment.id, {
        allocation_percentage: nextAllocation,
        expected_version: assignment.version,
      });
      setDraftAllocations((prev) => {
        const next = { ...prev };
        delete next[assignment.id];
        return next;
      });
      await invalidateAfterChange();
      toast({
        title: t('reports:utilization.modals.reduce.updatedToast', {
          person: person.name,
          project: assignment.project_name || untitledProject,
          allocation: nextAllocation,
        }),
      });
    } catch (error) {
      if (getHttpStatus(error) === 409) {
        // 乐观锁冲突时自动刷新列表拿最新 version 并清除陈旧草稿（F4）
        setDraftAllocations((prev) => {
          const next = { ...prev };
          delete next[assignment.id];
          return next;
        });
        await refetch();
        setErrorMessage(t('reports:utilization.modals.conflictReloaded'));
      } else {
        setErrorMessage(extractApiError(error, t('reports:utilization.modals.actionFailedRetry')));
      }
      requestAnimationFrame(() => focusAndReveal(alertRef.current));
    } finally {
      setBusyId(null);
    }
  };

  const handleRemoveAssignment = async (assignment: ProjectAssignment) => {
    if (!person || anyBusy) return;
    setErrorMessage(null);
    setBusyId(assignment.id);
    try {
      await api.assignments.delete(assignment.id);
      setConfirmRemoveId(null);
      await invalidateAfterChange();
      toast({
        title: t('reports:utilization.modals.reduce.removedToast', {
          person: person.name,
          project: assignment.project_name || untitledProject,
        }),
      });
    } catch (error) {
      setErrorMessage(extractApiError(error, t('reports:utilization.modals.actionFailedRetry')));
      requestAnimationFrame(() => focusAndReveal(alertRef.current));
    } finally {
      setBusyId(null);
    }
  };

  if (!person) return null;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('reports:utilization.modals.reduce.title', { name: person.name })}
          </DialogTitle>
          <DialogDescription>
            {person.role}
            {filters.startDate && filters.endDate
              ? ` · ${t('reports:utilization.modals.dateRange', { start: filters.startDate, end: filters.endDate })}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="util-modal-body">
          <div
            className={`util-modal-banner ${
              currentUtilization > 100 ? 'util-modal-banner--danger' : 'util-modal-banner--success'
            }`}
          >
            {currentUtilization > 100 ? (
              <AlertTriangle size={18} className="util-modal-banner-icon" aria-hidden="true" />
            ) : (
              <CheckCircle2 size={18} className="util-modal-banner-icon" aria-hidden="true" />
            )}
            <span>
              {currentUtilization > 100
                ? t('reports:utilization.modals.reduce.overallocatedBanner', {
                    utilization: Math.round(currentUtilization),
                    over: overBy,
                  })
                : t('reports:utilization.modals.reduce.withinCapacityBanner', {
                    utilization: Math.round(currentUtilization),
                  })}
            </span>
          </div>

          {errorMessage && (
            <div ref={alertRef} tabIndex={-1}>
              <Alert variant="destructive" role="alert">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            </div>
          )}

          <div className="util-modal-section-header">
            <h3 className="util-modal-section-title">
              {t('reports:utilization.modals.reduce.sectionTitle', { count: sortedAssignments.length })}
            </h3>
          </div>

          {isLoading ? (
            <LoadingSkeleton label={t('reports:utilization.modals.loadingAssignments')} />
          ) : isError ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription className="flex items-center justify-between gap-2">
                <span>{t('reports:utilization.modals.loadError')}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => refetch()}>
                  {t('common:retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : sortedAssignments.length === 0 ? (
            <div className="util-modal-empty">{t('reports:utilization.modals.reduce.empty')}</div>
          ) : (
            <div className="util-modal-list">
              {sortedAssignments.map((assignment) => {
                const projectDisplayName = assignment.project_name || untitledProject;
                const draftRaw = draftAllocations[assignment.id] ?? String(assignment.allocation_percentage);
                const isModified = draftRaw !== String(assignment.allocation_percentage);
                const parsedDraft = parseAllocationInt(draftRaw);
                const isInvalidDraft = isModified && parsedDraft === null;
                const canSave = parsedDraft !== null && parsedDraft !== assignment.allocation_percentage;
                const projected =
                  parsedDraft !== null
                    ? Math.max(0, Math.round(currentUtilization - assignment.allocation_percentage + parsedDraft))
                    : null;
                const dates = formatAssignmentDates(assignment);
                const isRowBusy = busyId === assignment.id;
                const isConfirming = confirmRemoveId === assignment.id;
                const errorId = `reduce-alloc-error-${assignment.id}`;

                return (
                  <div key={assignment.id} className="util-modal-row">
                    <div className="util-modal-row-head">
                      <div className="util-modal-row-title-block">
                        <span className="util-modal-row-title">{projectDisplayName}</span>
                        <div className="util-modal-row-meta">
                          {assignment.role_name && <span className="util-modal-chip">{assignment.role_name}</span>}
                          {dates && <span>{dates}</span>}
                        </div>
                      </div>
                      {/* 单项比例使用中性样式，避免 30%/60% 误亮红黄告警（F7） */}
                      <ReportStatusBadge
                        status={`${assignment.allocation_percentage}%`}
                        variant={assignment.allocation_percentage > 100 ? 'danger' : 'default'}
                      />
                    </div>

                    <div className="util-modal-row-actions">
                      <div className="util-modal-alloc-control">
                        <Label htmlFor={`reduce-alloc-${assignment.id}`} className="sr-only">
                          {t('reports:utilization.modals.reduce.allocationLabel')}
                        </Label>
                        <Input
                          id={`reduce-alloc-${assignment.id}`}
                          type="number"
                          min={1}
                          max={100}
                          step={5}
                          value={draftRaw}
                          disabled={anyBusy}
                          aria-invalid={isInvalidDraft}
                          aria-describedby={isInvalidDraft ? errorId : undefined}
                          className="util-modal-alloc-input"
                          aria-label={`${projectDisplayName} ${t('reports:utilization.modals.reduce.allocationLabel')}`}
                          onChange={(e) =>
                            setDraftAllocations((prev) => ({ ...prev, [assignment.id]: e.target.value }))
                          }
                        />
                        <span aria-hidden="true">%</span>
                        {canSave && projected !== null && (
                          <span
                            className={`util-modal-projected ${
                              projected <= 100 ? 'util-modal-projected--ok' : 'util-modal-projected--over'
                            }`}
                          >
                            {t('reports:utilization.modals.reduce.projected', { value: projected })}
                          </span>
                        )}
                      </div>

                      <div className="util-modal-btn-group">
                        {isConfirming ? (
                          <>
                            <Button
                              type="button"
                              variant="destructive"
                              size="sm"
                              disabled={anyBusy}
                              onClick={() => handleRemoveAssignment(assignment)}
                            >
                              {isRowBusy
                                ? t('reports:utilization.modals.reduce.removing')
                                : t('reports:utilization.modals.reduce.confirmRemove')}
                            </Button>
                            <Button
                              ref={(node) => {
                                cancelConfirmRefs.current.set(assignment.id, node);
                              }}
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={anyBusy}
                              onClick={() => exitRemoveConfirm(assignment.id)}
                            >
                              {t('common:cancel')}
                            </Button>
                          </>
                        ) : (
                          <>
                            <Button
                              type="button"
                              size="sm"
                              className="dialog-primary-btn"
                              disabled={!canSave || anyBusy}
                              onClick={() => handleSaveAllocation(assignment)}
                            >
                              {isRowBusy
                                ? t('reports:utilization.modals.reduce.saving')
                                : t('reports:utilization.modals.reduce.save')}
                            </Button>
                            <Button
                              ref={(node) => {
                                removeBtnRefs.current.set(assignment.id, node);
                              }}
                              type="button"
                              variant="outline"
                              size="sm"
                              className="util-modal-icon-btn"
                              disabled={anyBusy}
                              onClick={() => enterRemoveConfirm(assignment.id)}
                            >
                              <Minus size={14} aria-hidden="true" />
                              {t('reports:utilization.modals.reduce.remove')}
                            </Button>
                          </>
                        )}
                      </div>
                    </div>

                    {isInvalidDraft && (
                      <div id={errorId} className="util-modal-field-error" role="alert">
                        {t('reports:utilization.modals.reduce.invalidAllocation')}
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};

interface AddFormErrors {
  role?: string;
  allocation?: string;
  startDate?: string;
  endDate?: string;
}

export interface AddProjectsModalProps {
  isOpen: boolean;
  onClose: () => void;
  person: PersonUtilizationData | null;
  filters: ReportFilters;
  roles: Role[];
  scenarioId?: string;
}

export const AddProjectsModal: React.FC<AddProjectsModalProps> = ({
  isOpen,
  onClose,
  person,
  filters,
  roles,
  scenarioId,
}) => {
  const { t } = useTranslation();
  const { toast } = useToast();
  const queryClient = useQueryClient();

  const fallbackDates = useMemo(() => getDefaultReportDateRange(), []);

  const [selectedRoleId, setSelectedRoleId] = useState<string>('');
  const [allocationRaw, setAllocationRaw] = useState<string>('20');
  const [startDate, setStartDate] = useState<string>('');
  const [endDate, setEndDate] = useState<string>('');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [showAll, setShowAll] = useState<boolean>(false);
  const [busyProjectId, setBusyProjectId] = useState<string | null>(null);
  const [errorMessage, setErrorMessage] = useState<string | null>(null);
  const [fieldErrors, setFieldErrors] = useState<AddFormErrors>({});

  const initKeyRef = useRef<string | null>(null);
  const roleTriggerRef = useRef<HTMLButtonElement | null>(null);
  const allocationInputRef = useRef<HTMLInputElement | null>(null);
  const startDateInputRef = useRef<HTMLInputElement | null>(null);
  const endDateInputRef = useRef<HTMLInputElement | null>(null);
  const alertRef = useRef<HTMLDivElement | null>(null);

  const personId = person?.id;
  const personRoleId = person?.role_id;
  const personUtilization = person?.utilization ?? 0;

  // 仅在弹窗打开或切换人员时初始化一次，不因后台 refetch 重置用户草稿（F3）
  useEffect(() => {
    if (!isOpen || !personId) {
      initKeyRef.current = null;
      return;
    }
    if (initKeyRef.current !== personId) {
      initKeyRef.current = personId;
      setSelectedRoleId(personRoleId || roles[0]?.id || '');
      setAllocationRaw(String(defaultSuggestedAllocation(personUtilization)));
      setStartDate(filters.startDate || fallbackDates.startDate || '');
      setEndDate(filters.endDate || fallbackDates.endDate || '');
      setSearchQuery('');
      setShowAll(false);
      setBusyProjectId(null);
      setErrorMessage(null);
      setFieldErrors({});
    }
  }, [
    isOpen,
    personId,
    personRoleId,
    personUtilization,
    filters.startDate,
    filters.endDate,
    fallbackDates.startDate,
    fallbackDates.endDate,
    roles,
  ]);

  // 角色列表异步到达时，仅当角色尚未选中时补填默认值，不覆盖其余草稿（F3）
  useEffect(() => {
    if (isOpen && personId && !selectedRoleId && roles.length > 0) {
      setSelectedRoleId(personRoleId || roles[0].id);
    }
  }, [isOpen, personId, personRoleId, selectedRoleId, roles]);

  // 与利用率报表同源口径：只取当前报表窗口内的 active 分配（F1 + F6）
  const {
    data: personAssignments = [],
    isLoading: assignmentsLoading,
    isError: assignmentsError,
    refetch: refetchAssignments,
  } = useQuery({
    queryKey: queryKeys.reports.utilizationPersonAssignments(
      personId ?? '',
      scenarioId,
      filters.startDate,
      filters.endDate
    ),
    queryFn: async () => {
      const response = await api.assignments.list(
        buildWindowAssignmentParams(personId!, filters) as never
      );
      return (response.data?.data ?? []) as ProjectAssignment[];
    },
    enabled: isOpen && !!personId,
  });

  const {
    data: projectsPage,
    isLoading: projectsLoading,
    isError: projectsError,
    refetch: refetchProjects,
  } = useQuery({
    queryKey: queryKeys.reports.availableProjects(personId, scenarioId),
    queryFn: async () => {
      const response = await api.projects.list({ limit: PROJECTS_FETCH_LIMIT });
      const items = (response.data?.data ?? []) as Project[];
      const total = response.data?.pagination?.total ?? items.length;
      return { items, total };
    },
    enabled: isOpen && !!personId,
  });

  const availableProjects = useMemo(() => projectsPage?.items ?? [], [projectsPage]);
  const totalServerProjects = projectsPage?.total ?? availableProjects.length;
  const isTruncated = totalServerProjects > availableProjects.length;

  const assignedByProject = useMemo(() => {
    const map = new Map<string, number>();
    for (const a of personAssignments) {
      map.set(a.project_id, (map.get(a.project_id) || 0) + (a.allocation_percentage || 0));
    }
    return map;
  }, [personAssignments]);

  const filteredProjects = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    const matches = availableProjects.filter((project) => {
      if (!q) return true;
      const name = (project.name || '').toLowerCase();
      const typeName = (project.project_type_name || '').toLowerCase();
      return name.includes(q) || typeName.includes(q);
    });
    return [...matches].sort((a, b) => {
      const aAssigned = assignedByProject.has(a.id) ? 1 : 0;
      const bAssigned = assignedByProject.has(b.id) ? 1 : 0;
      if (aAssigned !== bAssigned) return aAssigned - bAssigned;
      const pa = a.priority ?? 99;
      const pb = b.priority ?? 99;
      if (pa !== pb) return pa - pb;
      return (a.name || '').localeCompare(b.name || '');
    });
  }, [availableProjects, searchQuery, assignedByProject]);

  const visibleProjects = showAll
    ? filteredProjects
    : filteredProjects.slice(0, INITIAL_PROJECT_LIMIT);

  const parsedAllocation = parseAllocationInt(allocationRaw);
  const availableCapacity = Math.max(0, Math.round(100 - personUtilization));
  const overlapsReportWindow = rangesOverlap(startDate, endDate, filters.startDate, filters.endDate);
  const projectedTotal =
    parsedAllocation !== null && overlapsReportWindow
      ? Math.round(personUtilization + parsedAllocation)
      : null;

  const handleAssignProject = async (project: Project) => {
    if (!person || busyProjectId !== null) return;

    const nextErrors: AddFormErrors = {};
    if (!selectedRoleId) {
      nextErrors.role = t('reports:utilization.modals.add.roleRequired');
    }
    if (parsedAllocation === null) {
      nextErrors.allocation = t('reports:utilization.modals.add.invalidAllocation');
    }
    if (!startDate) {
      nextErrors.startDate = t('reports:utilization.modals.add.datesRequired');
    }
    if (!endDate) {
      nextErrors.endDate = t('reports:utilization.modals.add.datesRequired');
    } else if (startDate && endDate < startDate) {
      nextErrors.endDate = t('reports:utilization.modals.add.invalidDateRange');
    }

    if (Object.keys(nextErrors).length > 0) {
      setFieldErrors(nextErrors);
      setErrorMessage(null);
      // 校验失败时滚动并聚焦第一个出错字段（F2）
      if (nextErrors.role) focusAndReveal(roleTriggerRef.current);
      else if (nextErrors.allocation) focusAndReveal(allocationInputRef.current);
      else if (nextErrors.startDate) focusAndReveal(startDateInputRef.current);
      else if (nextErrors.endDate) focusAndReveal(endDateInputRef.current);
      return;
    }

    setFieldErrors({});
    setErrorMessage(null);
    setBusyProjectId(project.id);
    try {
      await api.assignments.create({
        person_id: person.id,
        project_id: project.id,
        role_id: selectedRoleId,
        allocation_percentage: parsedAllocation!,
        assignment_date_mode: 'fixed',
        start_date: startDate,
        end_date: endDate,
      });
      await Promise.all([
        queryClient.invalidateQueries({
          queryKey: queryKeys.reports.utilizationPersonAssignments(
            person.id,
            scenarioId,
            filters.startDate,
            filters.endDate
          ),
        }),
        queryClient.invalidateQueries({ queryKey: queryKeys.people.assignments(person.id, scenarioId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.reports.availableProjects(person.id, scenarioId) }),
        queryClient.invalidateQueries({ queryKey: queryKeys.reports.all }),
        queryClient.invalidateQueries({ queryKey: queryKeys.assignments.all }),
      ]);
      toast({
        title: t('reports:utilization.modals.add.assignedToast', {
          person: person.name,
          project: project.name,
          allocation: parsedAllocation!,
        }),
      });
      // D1：分配成功后保持弹窗打开并即时刷新横幅与已分配标记，支持连续分配多个项目
    } catch (error) {
      setErrorMessage(extractApiError(error, t('reports:utilization.modals.actionFailedRetry')));
      requestAnimationFrame(() => focusAndReveal(alertRef.current));
    } finally {
      setBusyProjectId(null);
    }
  };

  if (!person) return null;

  const isListLoading = projectsLoading || assignmentsLoading;
  const isOverCapacity = personUtilization > 100;
  const isAtCapacity = personUtilization === 100;

  return (
    <Dialog open={isOpen} onOpenChange={(open) => { if (!open) onClose(); }}>
      <DialogContent className="max-w-2xl">
        <DialogHeader>
          <DialogTitle>
            {t('reports:utilization.modals.add.title', { name: person.name })}
          </DialogTitle>
          <DialogDescription>
            {person.role}
            {filters.startDate && filters.endDate
              ? ` · ${t('reports:utilization.modals.dateRange', { start: filters.startDate, end: filters.endDate })}`
              : ''}
          </DialogDescription>
        </DialogHeader>

        <div className="util-modal-body">
          <div
            className={`util-modal-banner ${
              isOverCapacity
                ? 'util-modal-banner--danger'
                : isAtCapacity
                  ? 'util-modal-banner--success'
                  : 'util-modal-banner--warning'
            }`}
          >
            {isAtCapacity ? (
              <CheckCircle2 size={18} className="util-modal-banner-icon" aria-hidden="true" />
            ) : (
              <AlertTriangle size={18} className="util-modal-banner-icon" aria-hidden="true" />
            )}
            <span>
              {isOverCapacity
                ? t('reports:utilization.modals.reduce.overallocatedBanner', {
                    utilization: Math.round(personUtilization),
                    over: Math.round(personUtilization - 100),
                  })
                : isAtCapacity
                  ? t('reports:utilization.modals.add.atCapacityBanner', {
                      utilization: Math.round(personUtilization),
                    })
                  : t('reports:utilization.modals.add.underutilizedBanner', {
                      utilization: Math.round(personUtilization),
                      available: availableCapacity,
                    })}
            </span>
          </div>

          {errorMessage && (
            <div ref={alertRef} tabIndex={-1}>
              <Alert variant="destructive" role="alert">
                <AlertDescription>{errorMessage}</AlertDescription>
              </Alert>
            </div>
          )}

          {assignmentsError && (
            <Alert variant="destructive" role="alert">
              <AlertDescription className="flex items-center justify-between gap-2">
                <span>{t('reports:utilization.modals.add.assignmentsLoadWarning')}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => refetchAssignments()}>
                  {t('common:retry')}
                </Button>
              </AlertDescription>
            </Alert>
          )}

          <div className="util-modal-form-grid">
            <div className="util-modal-field">
              <Label htmlFor="add-projects-role">{t('reports:utilization.modals.add.roleLabel')}</Label>
              <Select
                value={selectedRoleId}
                onValueChange={(value) => {
                  setSelectedRoleId(value);
                  setFieldErrors((prev) => ({ ...prev, role: undefined }));
                }}
              >
                <SelectTrigger
                  ref={roleTriggerRef}
                  id="add-projects-role"
                  className="dialog-field"
                  aria-invalid={!!fieldErrors.role}
                  aria-describedby={fieldErrors.role ? 'add-projects-role-error' : undefined}
                >
                  <SelectValue placeholder={t('reports:utilization.modals.add.rolePlaceholder')} />
                </SelectTrigger>
                <SelectContent>
                  {roles.map((role) => (
                    <SelectItem key={role.id} value={role.id}>
                      {role.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
              {fieldErrors.role && (
                <span id="add-projects-role-error" className="util-modal-field-error" role="alert">
                  {fieldErrors.role}
                </span>
              )}
            </div>

            <div className="util-modal-field">
              <Label htmlFor="add-projects-allocation">
                {t('reports:utilization.modals.add.allocationLabel')}
              </Label>
              <Input
                ref={allocationInputRef}
                id="add-projects-allocation"
                type="number"
                min={1}
                max={100}
                step={5}
                value={allocationRaw}
                aria-invalid={!!fieldErrors.allocation}
                aria-describedby={fieldErrors.allocation ? 'add-projects-allocation-error' : undefined}
                onChange={(e) => {
                  setAllocationRaw(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, allocation: undefined }));
                }}
              />
              {fieldErrors.allocation && (
                <span id="add-projects-allocation-error" className="util-modal-field-error" role="alert">
                  {fieldErrors.allocation}
                </span>
              )}
            </div>

            <div className="util-modal-field">
              <Label htmlFor="add-projects-start">{t('reports:utilization.modals.add.startDateLabel')}</Label>
              <Input
                ref={startDateInputRef}
                id="add-projects-start"
                type="date"
                value={startDate}
                aria-invalid={!!fieldErrors.startDate}
                aria-describedby={fieldErrors.startDate ? 'add-projects-start-error' : undefined}
                onChange={(e) => {
                  setStartDate(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, startDate: undefined, endDate: undefined }));
                }}
              />
              {fieldErrors.startDate && (
                <span id="add-projects-start-error" className="util-modal-field-error" role="alert">
                  {fieldErrors.startDate}
                </span>
              )}
            </div>

            <div className="util-modal-field">
              <Label htmlFor="add-projects-end">{t('reports:utilization.modals.add.endDateLabel')}</Label>
              <Input
                ref={endDateInputRef}
                id="add-projects-end"
                type="date"
                value={endDate}
                aria-invalid={!!fieldErrors.endDate}
                aria-describedby={fieldErrors.endDate ? 'add-projects-end-error' : undefined}
                onChange={(e) => {
                  setEndDate(e.target.value);
                  setFieldErrors((prev) => ({ ...prev, endDate: undefined }));
                }}
              />
              {fieldErrors.endDate && (
                <span id="add-projects-end-error" className="util-modal-field-error" role="alert">
                  {fieldErrors.endDate}
                </span>
              )}
            </div>
          </div>

          <div className="util-modal-section-header">
            <h3 className="util-modal-section-title">
              {t('reports:utilization.modals.add.projectsTitle', {
                shown: visibleProjects.length,
                total: filteredProjects.length,
              })}
            </h3>
            {!overlapsReportWindow && startDate && endDate ? (
              <span className="util-modal-projected">
                {t('reports:utilization.modals.add.outsideReportWindow')}
              </span>
            ) : projectedTotal !== null ? (
              <span
                className={`util-modal-projected ${
                  projectedTotal > 100 ? 'util-modal-projected--over' : 'util-modal-projected--ok'
                }`}
              >
                {projectedTotal > 100
                  ? t('reports:utilization.modals.add.projectedOver', { value: projectedTotal })
                  : t('reports:utilization.modals.add.projected', { value: projectedTotal })}
              </span>
            ) : null}
          </div>

          {isTruncated && (
            <p className="util-modal-note">
              {t('reports:utilization.modals.add.truncatedNote', {
                loaded: availableProjects.length,
                total: totalServerProjects,
              })}
            </p>
          )}

          <div className="util-modal-search-wrap">
            <Search size={16} className="util-modal-search-icon" aria-hidden="true" />
            <Input
              type="search"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder={t('reports:utilization.modals.add.searchPlaceholder')}
              aria-label={t('reports:utilization.modals.add.searchPlaceholder')}
              className="util-modal-search-input"
            />
          </div>

          {isListLoading ? (
            <LoadingSkeleton label={t('reports:utilization.modals.loadingProjects')} />
          ) : projectsError ? (
            <Alert variant="destructive" role="alert">
              <AlertDescription className="flex items-center justify-between gap-2">
                <span>{t('reports:utilization.modals.loadError')}</span>
                <Button type="button" variant="outline" size="sm" onClick={() => refetchProjects()}>
                  {t('common:retry')}
                </Button>
              </AlertDescription>
            </Alert>
          ) : visibleProjects.length === 0 ? (
            <div className="util-modal-empty">
              {searchQuery.trim() ? (
                <>
                  <span>
                    {t('reports:utilization.modals.add.emptySearch', { query: searchQuery.trim() })}
                  </span>
                  <Button type="button" variant="outline" size="sm" onClick={() => setSearchQuery('')}>
                    {t('reports:utilization.modals.add.clearSearch')}
                  </Button>
                </>
              ) : (
                <span>{t('reports:utilization.modals.add.empty')}</span>
              )}
            </div>
          ) : (
            <div className="util-modal-list">
              {visibleProjects.map((project) => {
                const existingPct = assignedByProject.get(project.id);
                const isRowBusy = busyProjectId === project.id;
                return (
                  <div key={project.id} className="util-modal-row">
                    <div className="util-modal-row-head">
                      <div className="util-modal-row-title-block">
                        <span className="util-modal-row-title">{project.name}</span>
                        <div className="util-modal-row-meta">
                          <span>{project.project_type_name || t('reports:utilization.modals.add.noType')}</span>
                          {project.priority != null && (
                            <ReportStatusBadge
                              status={`P${project.priority}`}
                              variant={project.priority === 1 ? 'danger' : project.priority === 2 ? 'warning' : 'default'}
                            />
                          )}
                          {existingPct !== undefined && (
                            <span className="util-modal-chip util-modal-chip--assigned">
                              {t('reports:utilization.modals.add.alreadyAssigned', { value: existingPct })}
                            </span>
                          )}
                        </div>
                      </div>

                      <Button
                        type="button"
                        size="sm"
                        className="dialog-primary-btn util-modal-icon-btn"
                        disabled={busyProjectId !== null}
                        onClick={() => handleAssignProject(project)}
                      >
                        <Plus size={14} aria-hidden="true" />
                        {isRowBusy
                          ? t('reports:utilization.modals.add.assigning')
                          : t('reports:utilization.modals.add.assign')}
                      </Button>
                    </div>
                  </div>
                );
              })}

              {!showAll && filteredProjects.length > INITIAL_PROJECT_LIMIT && (
                <Button
                  type="button"
                  variant="outline"
                  size="sm"
                  className="util-modal-show-more"
                  onClick={() => setShowAll(true)}
                >
                  {t('reports:utilization.modals.add.showAll', { total: filteredProjects.length })}
                </Button>
              )}
            </div>
          )}
        </div>

        <DialogFooter>
          <Button type="button" variant="outline" onClick={onClose}>
            {t('common:close')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
};
