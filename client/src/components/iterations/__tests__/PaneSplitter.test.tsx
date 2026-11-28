import React, { useState } from 'react';
import { render, screen, fireEvent } from '@testing-library/react';
import '@testing-library/jest-dom';
import { PaneSplitter } from '../PaneSplitter';

/**
 * 分隔条原语：指针拖动、钳制、Esc/失焦取消、双击复位、键盘、重复手势。
 * jsdom 没有 PointerEvent：用 MouseEvent 顶上（与 Iterations.test.tsx 的拖动用例同法）。
 */
const originalFont = document.documentElement.style.fontSize;
const hadPointer = 'PointerEvent' in window;

beforeEach(() => {
  if (!hadPointer) (window as any).PointerEvent = window.MouseEvent;
  document.documentElement.style.fontSize = '20px';
});
afterAll(() => {
  document.documentElement.style.fontSize = originalFont;
});

interface HarnessProps {
  onChange?: (v: number) => void;
  onCommit?: (v: number) => void;
  onReset?: () => void;
  initial?: number;
  min?: number;
  max?: number;
}

function Harness({ onChange, onCommit, onReset, initial = 5, min = 2, max = 12 }: HarnessProps) {
  const [value, setValue] = useState(initial);
  return (
    <PaneSplitter
      value={value}
      min={min}
      max={max}
      label="调整宽度"
      testId="splitter"
      onChange={(v) => { setValue(v); onChange?.(v); }}
      onCommit={(v) => onCommit?.(v)}
      onReset={() => { setValue(initial); onReset?.(); }}
    />
  );
}

const el = () => screen.getByTestId('splitter');

test('渲染为竖向 separator，带 label 与当前/最小/最大值', () => {
  render(<Harness />);
  const s = el();
  expect(s).toHaveAttribute('role', 'separator');
  expect(s).toHaveAttribute('aria-orientation', 'vertical');
  expect(s).toHaveAttribute('aria-label', '调整宽度');
  expect(s).toHaveAttribute('aria-valuemin', '2');
  expect(s).toHaveAttribute('aria-valuemax', '12');
  expect(s).toHaveAttribute('aria-valuenow', '5');
  expect(s).toHaveAttribute('tabindex', '0');
});

test('指针拖动按 1rem=20px 换算，松手才提交', () => {
  const onChange = jest.fn();
  const onCommit = jest.fn();
  render(<Harness onChange={onChange} onCommit={onCommit} />);
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el(), { clientX: 220, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(11); // 5 + 120/20
  expect(onCommit).not.toHaveBeenCalled();
  fireEvent.pointerUp(el(), { clientX: 220, pointerId: 1 });
  expect(onCommit).toHaveBeenLastCalledWith(11);
});

test('拖动越过上下限时钳制', () => {
  const onChange = jest.fn();
  render(<Harness onChange={onChange} />);
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el(), { clientX: 10000, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(12);
  fireEvent.pointerMove(el(), { clientX: -10000, pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(2);
  fireEvent.pointerUp(el(), { clientX: -10000, pointerId: 1 });
});

test('Esc 取消本次拖动：恢复到按下时的值，不提交', () => {
  const onChange = jest.fn();
  const onCommit = jest.fn();
  render(<Harness onChange={onChange} onCommit={onCommit} />);
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el(), { clientX: 220, pointerId: 1 });
  fireEvent.keyDown(window, { key: 'Escape' });
  expect(onChange).toHaveBeenLastCalledWith(5);
  expect(onCommit).not.toHaveBeenCalled();
  expect(el()).toHaveAttribute('data-state', 'idle');
});

test('pointercancel 取消', () => {
  const onChange = jest.fn();
  const onCommit = jest.fn();
  render(<Harness onChange={onChange} onCommit={onCommit} />);
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el(), { clientX: 160, pointerId: 1 });
  fireEvent.pointerCancel(el(), { pointerId: 1 });
  expect(onChange).toHaveBeenLastCalledWith(5);
  expect(onCommit).not.toHaveBeenCalled();
});

test('双击复位', () => {
  const onReset = jest.fn();
  render(<Harness onReset={onReset} />);
  fireEvent.doubleClick(el());
  expect(onReset).toHaveBeenCalledTimes(1);
});

test('键盘：方向键 ±0.5、Shift ±2、Home/End 到端点，并提交', () => {
  const onCommit = jest.fn();
  render(<Harness onCommit={onCommit} />);
  fireEvent.keyDown(el(), { key: 'ArrowRight' });
  expect(onCommit).toHaveBeenLastCalledWith(5.5);
  fireEvent.keyDown(el(), { key: 'ArrowRight', shiftKey: true });
  expect(onCommit).toHaveBeenLastCalledWith(7.5);
  fireEvent.keyDown(el(), { key: 'Home' });
  expect(onCommit).toHaveBeenLastCalledWith(2);
  fireEvent.keyDown(el(), { key: 'End' });
  expect(onCommit).toHaveBeenLastCalledWith(12);
});

test('重复手势：第二次从第一次提交后的宽度继续', () => {
  const onCommit = jest.fn();
  render(<Harness onCommit={onCommit} />);
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 1 });
  fireEvent.pointerMove(el(), { clientX: 160, pointerId: 1 }); // +3rem → 8
  fireEvent.pointerUp(el(), { clientX: 160, pointerId: 1 });
  fireEvent.pointerDown(el(), { button: 0, clientX: 100, pointerId: 2 });
  fireEvent.pointerMove(el(), { clientX: 160, pointerId: 2 }); // 8+3 → 11
  fireEvent.pointerUp(el(), { clientX: 160, pointerId: 2 });
  expect(onCommit.mock.calls.map((c) => c[0])).toEqual([8, 11]);
});
