import React, { useEffect, useRef, useState } from 'react';

export interface PaneSplitterProps {
  /** 当前宽度（rem），受控 */
  value: number;
  min: number;
  max: number;
  /** 键盘微调步长（rem），默认 0.5 */
  step?: number;
  /** Shift+方向键步长（rem），默认 2 */
  bigStep?: number;
  label: string;
  title?: string;
  onChange: (next: number) => void;
  onCommit?: (next: number) => void;
  onReset?: () => void;
  testId: string;
  className?: string;
}

const rootRem = (): number => {
  if (typeof document === 'undefined') return 16;
  return Number.parseFloat(getComputedStyle(document.documentElement).fontSize) || 16;
};

const clamp = (value: number, min: number, max: number): number => Math.min(max, Math.max(min, value));
const ariaValue = (value: number): number => Math.round(value * 2) / 2;

/**
 * 竖向分隔条原语（设计 docs/plans/2026-11-27-iterations-splitters-design.md）。
 * 拖动只回调 onChange，松手/键盘/复位才 onCommit；Esc/失焦/pointercancel 取消本次拖动。
 */
export function PaneSplitter({
  value,
  min,
  max,
  step = 0.5,
  bigStep = 2,
  label,
  title,
  onChange,
  onCommit,
  onReset,
  testId,
  className,
}: PaneSplitterProps) {
  const ref = useRef<HTMLDivElement | null>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const [dragging, setDragging] = useState(false);

  useEffect(() => () => cleanupRef.current?.(), []);

  const onPointerDown = (event: React.PointerEvent<HTMLDivElement>) => {
    if (event.button !== 0) return;
    const el = event.currentTarget;
    const startX = event.clientX;
    const startValue = value;
    let latest = startValue;

    const finish = () => {
      cleanupRef.current?.();
      cleanupRef.current = null;
      setDragging(false);
    };

    const move = (ev: PointerEvent) => {
      const next = clamp(startValue + (ev.clientX - startX) / rootRem(), min, max);
      latest = next;
      onChange(next);
    };
    const up = () => {
      finish();
      onCommit?.(latest);
    };
    const cancel = () => {
      finish();
      onChange(startValue);
    };
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') {
        ev.preventDefault();
        cancel();
      }
    };

    el.setPointerCapture?.(event.pointerId);
    el.addEventListener('pointermove', move);
    el.addEventListener('pointerup', up);
    el.addEventListener('pointercancel', cancel);
    window.addEventListener('keydown', onKey);
    window.addEventListener('blur', cancel);
    setDragging(true);
    cleanupRef.current = () => {
      el.removeEventListener('pointermove', move);
      el.removeEventListener('pointerup', up);
      el.removeEventListener('pointercancel', cancel);
      window.removeEventListener('keydown', onKey);
      window.removeEventListener('blur', cancel);
      el.releasePointerCapture?.(event.pointerId);
    };
  };

  const onKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const delta = event.shiftKey ? bigStep : step;
    let next: number | null = null;
    if (event.key === 'ArrowLeft') next = value - delta;
    else if (event.key === 'ArrowRight') next = value + delta;
    else if (event.key === 'Home') next = min;
    else if (event.key === 'End') next = max;
    if (next == null) return;
    event.preventDefault();
    const clamped = clamp(next, min, max);
    onChange(clamped);
    onCommit?.(clamped);
  };

  return (
    <div
      ref={ref}
      role="separator"
      aria-orientation="vertical"
      aria-label={label}
      aria-valuemin={min}
      aria-valuemax={max}
      aria-valuenow={ariaValue(value)}
      aria-valuetext={`${ariaValue(value)} rem`}
      tabIndex={0}
      title={title ?? label}
      data-testid={testId}
      data-state={dragging ? 'dragging' : 'idle'}
      className={`it-split${className ? ` ${className}` : ''}${dragging ? ' it-split--dragging' : ''}`}
      onPointerDown={onPointerDown}
      onKeyDown={onKeyDown}
      onDoubleClick={() => onReset?.()}
    />
  );
}
