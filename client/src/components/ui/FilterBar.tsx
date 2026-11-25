import { Search } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import { FilterSelect } from './FilterSelect';
import './FilterBar.css';

interface FilterOption {
  value: string;
  label: string;
}

interface Filter {
  name: string;
  label: string;
  type: 'select' | 'search';
  options?: FilterOption[];
  placeholder?: string;
}

interface FilterBarProps {
  filters: Filter[];
  values: Record<string, string>;
  onChange: (name: string, value: string) => void;
  onReset?: () => void;
}

export function FilterBar({ filters, values, onChange, onReset }: FilterBarProps) {
  const { t } = useTranslation();
  const hasActiveFilters = Object.values(values).some(v => v !== '');
  // 有些页面在选项里自带一个空值项（自定义"全部××"文案）。首项由原语统一提供，
  // 这里把自带的那条取出来当文案、并从选项里去掉，避免列表出现两遍"全部××"。
  const optionsWithoutAll = (filter: Filter) => (filter.options ?? []).filter((option) => option.value !== '');
  const allText = (filter: Filter) => filter.options?.find((option) => option.value === '')?.label;

  return (
    <div className="filter-bar" data-testid="filter-panel">
      <div className="filter-bar-content">
        {filters.map((filter) => (
          <div key={filter.name} className="filter-item">
            <label className="filter-label">{filter.label}</label>
            {filter.type === 'search' ? (
              <div className="search-input-wrapper">
                <Search size={16} className="search-icon" />
                <input
                  type="text"
                  className="form-control search-input"
                  placeholder={filter.placeholder || `Search ${filter.label.toLowerCase()}...`}
                  value={values[filter.name] || ''}
                  onChange={(e) => onChange(filter.name, e.target.value)}
                />
              </div>
            ) : (
              <FilterSelect
                testId={`${filter.name}-filter`}
                label={filter.label}
                value={values[filter.name] || ''}
                onChange={(value) => onChange(filter.name, value)}
                options={optionsWithoutAll(filter)}
                allText={allText(filter)}
              />
            )}
          </div>
        ))}
      </div>
      {hasActiveFilters && onReset && (
        <button className="btn btn-secondary btn-sm" onClick={onReset}>
          {t('common:resetFilters')}
        </button>
      )}
    </div>
  );
}