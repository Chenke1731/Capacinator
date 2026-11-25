import React from 'react';
import { render, screen } from '@testing-library/react';
import '@testing-library/jest-dom';

import { PhaseAddModal } from '../phase-manager/PhaseAddModal';
import { PhaseEditModal } from '../phase-manager/PhaseEditModal';
import { DependencyModal } from '../phase-manager/DependencyModal';

import { I18nextProvider } from 'react-i18next';
import i18n from '../../i18n';

// D-04 Stage 2（2026-11-11）：玩具级类名渲染测试升级为 Radix 结构断言——
// 旧 .modal-* 家族已全站退役，迁移后的 phase modal 必须挂真实 dialog 语义
// （aria-modal/关闭钮/Esc 通道由 ui/dialog 原语承接）。
const wrap = (node: React.ReactNode) => (
  <I18nextProvider i18n={i18n}>{node}</I18nextProvider>
);

const addForm = { phase_id: '', phase_order: 1, start_date: '2026-01-01', end_date: '2026-01-05' };
const editForm = { phase_name: '设计', phase_order: 1, start_date: '2026-01-01', end_date: '2026-01-05' };
const depForm = {
  predecessor_phase_timeline_id: '',
  successor_phase_timeline_id: '',
  dependency_type: 'FS' as const,
  lag_days: 0,
};

describe('Radix modal structure (D-04 Stage 2)', () => {
  it('PhaseAddModal renders a real dialog with modal semantics and close button', () => {
    render(wrap(
      <PhaseAddModal
        isOpen
        formData={addForm}
        phaseTemplates={[]}
        onFormChange={() => {}}
        onSubmit={() => {}}
        onClose={() => {}}
      />
    ));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.querySelector('.dialog-close-btn')).not.toBeNull();
    // 表单字段沿用全局 owner 类（消费方合法），不再依赖手写 modal 样式
    expect(dialog.querySelectorAll('.form-group').length).toBeGreaterThan(0);
    expect(document.querySelector('.modal-overlay')).toBeNull();
  });

  it('PhaseEditModal keeps dialog semantics for the edit form', () => {
    render(wrap(
      <PhaseEditModal
        isOpen
        editingPhase={{ id: 'p1', phase_name: '设计' } as never}
        formData={editForm}
        onFormChange={() => {}}
        onSubmit={() => {}}
        onClose={() => {}}
      />
    ));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    expect(dialog.querySelector('.dialog-close-btn')).not.toBeNull();
  });

  it('DependencyModal renders its three app-drawn selects inside the dialog', () => {
    render(wrap(
      <DependencyModal
        isOpen
        editingDependency={null}
        formData={depForm}
        timelineItems={[]}
        onFormChange={() => {}}
        onSubmit={() => {}}
        onClose={() => {}}
      />
    ));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveAttribute('aria-modal', 'true');
    // I41：下拉改成自绘（FormSelect → ui/select 的 combobox 触发钮），盒样式由 .ui-select-trigger 承担
    expect(dialog.querySelectorAll('[role="combobox"]').length).toBeGreaterThanOrEqual(3);
  });
});

// 弹窗高度契约（2026-11-24，台账 I33）：底部操作区贴底由共享原语的 .dialog-content /
// .dialog-footer 承担（样式断言在 tests/unit/meta/ui-primitives-css-contracts.test.ts）。
// 这里钉 DOM 侧：类名确实挂上了、贴底用的底色变量确实按弹窗背景设好了。
// 几何（按钮在不在可视区）jsdom 量不了，由 scripts/check-dialog-footers.mjs 在浏览器里量。
describe('dialog height contract (I33)', () => {
  const renderPhaseAdd = () => render(wrap(
    <PhaseAddModal
      isOpen
      formData={addForm}
      phaseTemplates={[]}
      onFormChange={() => {}}
      onSubmit={() => {}}
      onClose={() => {}}
    />
  ));

  it('the dialog and its footer carry the classes the sticky-footer rule targets', () => {
    renderPhaseAdd();
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveClass('dialog-content');
    const footer = dialog.querySelector('.dialog-footer');
    expect(footer).not.toBeNull();
    // 操作区在弹窗的滚动内容里，且是表单的最后一个孩子（贴底停位才与滚到末尾的位置重合）
    expect(footer!.closest('form')?.lastElementChild).toBe(footer);
  });

  it('the footer background follows the dialog background through --dialog-bg', () => {
    renderPhaseAdd();
    const dialog = screen.getByRole('dialog') as HTMLElement;
    expect(dialog.style.getPropertyValue('--dialog-bg')).toBe('var(--bg-primary)');
    // jsdom 的 style.longHand 不保留 var() 值，背景色这一句从内联样式文本里读
    expect(dialog.getAttribute('style')).toContain('--dialog-bg: var(--bg-primary)');
    expect(dialog.getAttribute('style')).toMatch(/background-color:\s*var\(--dialog-bg\)/);
  });
});
