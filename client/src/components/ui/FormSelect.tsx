import * as React from 'react';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from './select';

export interface FormSelectOption {
  value: string;
  label: string;
}

/** Radix Select 不允许空串作为选项值：未选用内部哨兵表示，交给调用方前再换回 '' */
const EMPTY = '__empty__';

/**
 * FormSelect — 表单里的单选用下拉（I39）：在 ui/select（Radix Select）上包一层。
 *
 * - value 传 '' 表示未选；列表与触发钮都显示 emptyLabel（必填项的"请选择××"、
 *   可选项的"无负责人/无上级"），与原来的原生下拉一致；
 * - error 为真时标 aria-invalid（错误文案仍由调用方在下方显示）；
 * - 触发钮样式完全交给 ui/select.css（与原生输入框同令牌、高度随浏览器字号缩放）。
 */
export function FormSelect({
  value,
  onChange,
  options,
  emptyLabel,
  disabled,
  error,
  testId,
  id,
  describedBy,
  ariaRequired,
  ariaLabel,
  autoFocus,
  triggerRef,
  className
}: {
  value: string;
  onChange: (value: string) => void;
  options: FormSelectOption[];
  /** 空值项文案；不传则没有"未选"这一档（如优先级/用工类型这类总有值的字段） */
  emptyLabel?: string;
  disabled?: boolean;
  error?: boolean;
  testId?: string;
  /** 触发钮的 id（<label htmlFor> 指向它，与原生输入框一致） */
  id?: string;
  /** 帮助文字的 id（aria-describedby） */
  describedBy?: string;
  /** 必填语义（aria-required；提交校验仍由调用方负责） */
  ariaRequired?: boolean;
  /** 无可见 label 时的可访问名（aria-label） */
  ariaLabel?: string;
  /** 挂载即聚焦（就地编辑进入编辑态时用，与原生控件的 autoFocus 一致） */
  autoFocus?: boolean;
  /** 触发钮引用（打开面板即聚焦、校验失败回焦等原来的 select ref 用法） */
  triggerRef?: React.Ref<HTMLButtonElement>;
  className?: string;
}) {
  return (
    <Select
      value={value || EMPTY}
      onValueChange={(next) => onChange(next === EMPTY ? '' : next)}
      disabled={disabled}
    >
      <SelectTrigger
        ref={triggerRef}
        id={id}
        data-testid={testId}
        aria-label={ariaLabel}
        aria-invalid={error || undefined}
        aria-describedby={describedBy}
        aria-required={ariaRequired || undefined}
        autoFocus={autoFocus}
        className={className}
      >
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        {emptyLabel !== undefined && <SelectItem value={EMPTY} data-value="">{emptyLabel}</SelectItem>}
        {options.map((option) => (
          <SelectItem key={option.value} value={option.value} data-value={option.value}>
            {option.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  );
}
