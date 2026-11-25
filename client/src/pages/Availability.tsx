import { ImeSafeForm } from '../components/ui/ime-safe-form';
import React, { useState, useMemo } from 'react';
import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { Calendar, Plus, Edit2, Trash2, Check, ChevronLeft, ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { useSearchParams } from 'react-router-dom';
import { api } from '../lib/api-client';
import { Dialog, DialogContent, DialogHeader, DialogTitle, DialogFooter } from '../components/ui/dialog';
import { FormSelect } from '../components/ui/FormSelect';
import { FilterSelect } from '../components/ui/FilterSelect';
import { queryKeys } from '../lib/queryKeys';
import { useBookmarkableTabs } from '../hooks/useBookmarkableTabs';
import { useConfirmDialog } from '../hooks/useConfirmDialog';
import { getLocale } from '../i18n';
import type { Person, PersonAvailabilityOverride } from '../types';

interface OverrideForm {
  person_id: string;
  start_date: string;
  end_date: string;
  override_type: 'vacation' | 'training' | 'partial' | 'medical' | 'other';
  hours_per_day: number;
  reason: string;
  is_approved: boolean;
}

export default function Availability() {
  const queryClient = useQueryClient();
  const { t } = useTranslation();
  const confirm = useConfirmDialog();
  // U03: 跳转上下文预选——/people?tab=availability&person=<id> 直达该人员的日历
  const [searchParams] = useSearchParams();
  const [selectedPerson, setSelectedPerson] = useState<string>(searchParams.get('person') || '');

  // Define availability view tabs configuration (inside the component so labels
  // re-resolve when the UI language changes)
  const availabilityViewTabs = useMemo(() => [
    { id: 'calendar', label: t('people:availability.calendar') },
    { id: 'list', label: t('people:availability.listView') }
  ], [t]);
  
  // Use bookmarkable tabs for view mode selection
  const { activeTab, setActiveTab, isActiveTab } = useBookmarkableTabs({
    tabs: availabilityViewTabs,
    defaultTab: 'calendar',
    paramName: 'view'
  });
  const viewMode = activeTab as 'calendar' | 'list';
  const [currentMonth, setCurrentMonth] = useState(new Date());
  const [showAddForm, setShowAddForm] = useState(false);
  // G-13 收口：受控打开记住触发元素，关闭后焦点返回添加/编辑钮
  const overrideFormTriggerRef = React.useRef<HTMLElement | null>(null);
  React.useEffect(() => {
    if (showAddForm) overrideFormTriggerRef.current = document.activeElement as HTMLElement | null;
  }, [showAddForm]);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formData, setFormData] = useState<OverrideForm>({
    person_id: '',
    start_date: '',
    end_date: '',
    override_type: 'vacation',
    hours_per_day: 0,
    reason: '',
    is_approved: false
  });

  // Fetch data
  const { data: people } = useQuery({
    queryKey: queryKeys.people.list(),
    queryFn: async () => {
      const response = await api.people.list({ limit: 500 });
      return response.data.data as Person[];
    }
  });

  const { data: overrides, isLoading } = useQuery({
    queryKey: queryKeys.availability.overrides(selectedPerson, currentMonth.toISOString()),
    queryFn: async () => {
      const response = await api.availability.list({
        person_id: selectedPerson || undefined,
        start_date: new Date(currentMonth.getFullYear(), currentMonth.getMonth(), 1).toISOString(),
        end_date: new Date(currentMonth.getFullYear(), currentMonth.getMonth() + 1, 0).toISOString()
      } as never);
      return response.data.data as PersonAvailabilityOverride[];
    }
  });

  // Mutations
  const createMutation = useMutation({
    mutationFn: (data: OverrideForm) => api.availability.create(data),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.availability.all });
      setShowAddForm(false);
      resetForm();
    }
  });

  const updateMutation = useMutation({
    mutationFn: ({ _id, data }: { _id: string; data: Partial<OverrideForm> }) => {
      // For now, we'll use create as update is not available
      return api.availability.create(data);
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.availability.all });
      setEditingId(null);
    }
  });

  const deleteMutation = useMutation({
    mutationFn: (_id: string) => {
      // Delete functionality would need to be implemented in the API
      console.warn('Delete availability override not yet implemented');
      return Promise.resolve();
    },
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.availability.all });
    }
  });

  const approveMutation = useMutation({
    mutationFn: (id: string) => api.availability.approve(id, { approved: true }),
    onSuccess: () => {
      queryClient.invalidateQueries({ queryKey: queryKeys.availability.all });
    }
  });

  const resetForm = () => {
    setFormData({
      person_id: '',
      start_date: '',
      end_date: '',
      override_type: 'vacation',
      hours_per_day: 0,
      reason: '',
      is_approved: false
    });
  };

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    // 下拉改成自绘后不再有原生 required；人员是必填项（类型总有值）
    if (!formData.person_id) return;
    if (editingId) {
      updateMutation.mutate({ id: editingId, data: formData } as never);
    } else {
      createMutation.mutate(formData as never);
    }
  };

  const handleEdit = (override: PersonAvailabilityOverride) => {
    setEditingId(override.id);
    setFormData({
      person_id: override.person_id,
      start_date: override.start_date.split('T')[0],
      end_date: override.end_date.split('T')[0],
      override_type: override.override_type,
      hours_per_day: override.hours_per_day || 0,
      reason: override.reason || '',
      is_approved: override.is_approved
    });
    setShowAddForm(true);
  };

  const getOverrideTypeColor = (type: string) => {
    switch (type) {
      case 'vacation': return 'blue';
      case 'training': return 'green';
      case 'partial': return 'purple';
      case 'medical': return 'orange';
      default: return 'gray';
    }
  };

  const renderCalendarView = () => {
    const year = currentMonth.getFullYear();
    const month = currentMonth.getMonth();
    const firstDay = new Date(year, month, 1);
    const lastDay = new Date(year, month + 1, 0);
    const startDate = new Date(firstDay);
    startDate.setDate(startDate.getDate() - firstDay.getDay());

    const days = [];
    const current = new Date(startDate);

    while (current <= lastDay || current.getDay() !== 0) {
      days.push(new Date(current));
      current.setDate(current.getDate() + 1);
    }

    return (
      <div className="calendar-view">
        <div className="calendar-header">
          <button
            className="btn-icon"
            onClick={() => setCurrentMonth(new Date(year, month - 1))}
            aria-label={t('common:previousMonth')}
            title={t('common:previousMonth')}
          >
            <ChevronLeft size={20} />
          </button>
          <h3>{currentMonth.toLocaleDateString(getLocale(), { month: 'long', year: 'numeric' })}</h3>
          <button
            className="btn-icon"
            onClick={() => setCurrentMonth(new Date(year, month + 1))}
            aria-label={t('common:nextMonth')}
            title={t('common:nextMonth')}
          >
            <ChevronRight size={20} />
          </button>
        </div>
        <div className="calendar-grid">
          <div className="calendar-weekdays">
            {/* 2023-01-01 is a Sunday; derive localized weekday abbreviations from the locale */}
            {[0, 1, 2, 3, 4, 5, 6].map(i => {
              const day = new Date(2023, 0, 1 + i).toLocaleDateString(getLocale(), { weekday: 'short' });
              return <div key={day} className="weekday">{day}</div>;
            })}
          </div>
          <div className="calendar-days">
            {days.map((day, index) => {
              const dayOverrides = overrides?.filter(o => {
                const overrideDate = new Date(o.start_date);
                return overrideDate.toDateString() === day.toDateString();
              }) || [];

              return (
                <div 
                  key={index} 
                  className={`calendar-day ${day.getMonth() !== month ? 'other-month' : ''}`}
                >
                  <div className="day-number">{day.getDate()}</div>
                  {dayOverrides.map(override => (
                    <div 
                      key={override.id}
                      className="calendar-override"
                      style={{ backgroundColor: `var(--color-${getOverrideTypeColor(override.override_type)})` }}
                      title={`${override.override_type}: ${override.reason}`}
                    >
                      {people?.find(p => p.id === override.person_id)?.name}
                    </div>
                  ))}
                </div>
              );
            })}
          </div>
        </div>
      </div>
    );
  };

  const renderListView = () => (
    <div className="list-view">
      <table className="table">
        <thead>
          <tr>
            <th>{t('people:availability.person')}</th>
            <th>{t('people:columns.type')}</th>
            <th>{t('common:startDate')}</th>
            <th>{t('common:endDate')}</th>
            <th>{t('people:columns.hoursPerDay')}</th>
            <th>{t('people:details.reason')}</th>
            <th>{t('common:status')}</th>
            <th>{t('common:actions')}</th>
          </tr>
        </thead>
        <tbody>
          {overrides?.map(override => (
            <tr key={override.id}>
              <td>{people?.find(p => p.id === override.person_id)?.name}</td>
              <td>
                <span className={`badge badge-${getOverrideTypeColor(override.override_type)}`}>
                  {override.override_type}
                </span>
              </td>
              <td>{new Date(override.start_date).toLocaleDateString(getLocale())}</td>
              <td>{new Date(override.end_date).toLocaleDateString(getLocale())}</td>
              <td>{override.hours_per_day}</td>
              <td>{override.reason}</td>
              <td>
                {override.is_approved ? (
                  <span className="badge badge-success">{t('people:availability.approved')}</span>
                ) : (
                  <span className="badge badge-warning">{t('people:availability.pending')}</span>
                )}
              </td>
              <td>
                <div className="table-actions">
                  {!override.is_approved && (
                    <button
                      className="btn table-action-btn"
                      onClick={() => approveMutation.mutate(override.id)}
                      title={t('people:availability.approve')}
                    >
                      <Check size={14} />
                      {t('people:availability.approve')}
                    </button>
                  )}
                  <button
                    className="btn table-action-btn"
                    onClick={() => handleEdit(override)}
                    title={t('common:edit')}
                  >
                    <Edit2 size={14} />
                    {t('common:edit')}
                  </button>
                  <button
                    className="btn table-action-btn btn-danger"
                    onClick={async () => {
                      const confirmed = await confirm.ask({
                        title: t('common:delete'),
                        message: t('people:availability.deleteConfirm'),
                        confirmText: t('common:delete'),
                        variant: 'danger',
                      });
                      if (confirmed) {
                        deleteMutation.mutate(override.id);
                      }
                    }}
                    title={t('common:delete')}
                  >
                    <Trash2 size={14} />
                    {t('common:delete')}
                  </button>
                </div>
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );

  if (isLoading) {
    return <div className="loading">{t('people:availability.loading')}</div>;
  }

  return (
    <div className="page-container">
      <div className="page-header">
        <h1>{t('people:availability.title')}</h1>
        <div className="header-actions">
          <div className="view-toggle">
            {availabilityViewTabs.map((tab) => (
              <button
                key={tab.id}
                className={`btn ${isActiveTab(tab.id) ? 'btn-primary' : 'btn-secondary'}`}
                onClick={() => setActiveTab(tab.id)}
              >
                {tab.id === 'calendar' && <Calendar size={20} />}
                {tab.label}
              </button>
            ))}
          </div>
          <button
            className="btn btn-primary"
            onClick={() => setShowAddForm(true)}
          >
            <Plus size={20} />
            {t('people:availability.addOverride')}
          </button>
        </div>
      </div>

      <div className="filter-section">
        <div className="filter-group">
          <label>{t('people:availability.person')}</label>
          <FilterSelect
            testId="availability-person-filter"
            label={t('people:availability.person')}
            value={selectedPerson}
            onChange={setSelectedPerson}
            options={(people ?? []).map(person => ({ value: person.id, label: person.name }))}
            allText={t('people:availability.allPeople')}
          />
        </div>
      </div>

      {/* 覆盖表单 — D-04 Stage 2（2026-11-11）：手写 .modal 外壳迁 Radix；
          内层 form-grid/form-group 等为全局所有者类，传送门内照常生效。
          G-13 收口：关闭后焦点返回触发钮。 */}
      <Dialog open={showAddForm} onOpenChange={(next) => { if (!next) { setShowAddForm(false); setEditingId(null); resetForm(); } }}>
        <DialogContent
          className="max-w-lg"
          style={{
            backgroundColor: 'var(--bg-primary)',
            color: 'var(--text-primary)',
            borderColor: 'var(--border-color)',
          }}
          onCloseAutoFocus={(event) => {
            event.preventDefault();
            overrideFormTriggerRef.current?.focus();
          }}
        >
          <DialogHeader>
            <DialogTitle>{editingId ? t('people:availability.editTitle') : t('people:availability.addTitle')}</DialogTitle>
          </DialogHeader>
          <ImeSafeForm onSubmit={handleSubmit}>
            <div className="form-grid">
              <div className="form-group">
                <label className="form-label">{t('people:availability.person')}</label>
                <FormSelect
                  testId="availability-person-select"
                  value={formData.person_id}
                  onChange={(value) => setFormData({...formData, person_id: value})}
                  emptyLabel={t('people:availability.selectPerson')}
                  options={(people ?? []).map(person => ({ value: person.id, label: person.name }))}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('people:columns.type')}</label>
                <FormSelect
                  testId="availability-type-select"
                  value={formData.override_type}
                  onChange={(value) => setFormData({...formData, override_type: value as OverrideForm['override_type']})}
                  options={[
                    { value: 'vacation', label: t('people:availability.overrideType.vacation') },
                    { value: 'training', label: t('people:availability.overrideType.training') },
                    { value: 'partial', label: t('people:availability.overrideType.partial') },
                    { value: 'medical', label: t('people:availability.overrideType.medical') },
                    { value: 'other', label: t('people:availability.overrideType.other') }
                  ]}
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('common:startDate')}</label>
                <input
                  type="date"
                  value={formData.start_date}
                  onChange={(e) => setFormData({...formData, start_date: e.target.value})}
                  className="form-input"
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('common:endDate')}</label>
                <input
                  type="date"
                  value={formData.end_date}
                  onChange={(e) => setFormData({...formData, end_date: e.target.value})}
                  className="form-input"
                  required
                />
              </div>
              <div className="form-group">
                <label className="form-label">{t('people:details.hoursPerDay')}</label>
                <input
                  type="number"
                  value={formData.hours_per_day}
                  onChange={(e) => setFormData({...formData, hours_per_day: parseInt(e.target.value, 10) || 0})}
                  className="form-input"
                  min="0"
                  max="8"
                  required
                />
              </div>
              <div className="form-group full-width">
                <label className="form-label">{t('people:details.reason')}</label>
                <textarea
                  value={formData.reason}
                  onChange={(e) => setFormData({...formData, reason: e.target.value})}
                  className="form-input"
                  rows={3}
                />
              </div>
            </div>
            <DialogFooter className="mt-2 gap-2">
              <button
                type="submit"
                className="dialog-primary-btn"
                disabled={!formData.person_id}
                title={!formData.person_id ? t('people:availability.selectPerson') : undefined}
              >
                {editingId ? t('common:update') : t('common:create')}
              </button>
              <button
                type="button"
                className="dialog-secondary-btn"
                onClick={() => {
                  setShowAddForm(false);
                  setEditingId(null);
                  resetForm();
                }}
              >
                {t('common:cancel')}
              </button>
            </DialogFooter>
          </ImeSafeForm>
        </DialogContent>
      </Dialog>

      {viewMode === 'calendar' ? renderCalendarView() : renderListView()}

      {confirm.dialog}
    </div>
  );
}