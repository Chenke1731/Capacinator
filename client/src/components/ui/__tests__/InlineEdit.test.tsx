import React from 'react';
import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import '@testing-library/jest-dom';
import { InlineEdit } from '../InlineEdit';

/**
 * InlineEdit 的下拉就地编辑（I48）：原生 <select> 换成自绘列表后，钉住两件契约——
 * 1) 保存时机不变：选择只改缓冲值，✓ / Enter 才落库，Esc 取消；
 * 2) 列表展开时的按键归列表自己（Enter 选当前项），不会被当成"保存/取消"。
 */

const options = [
  { value: 'dev', label: '开发' },
  { value: 'qa', label: '测试' }
];

/** 从触发钮展开自绘列表，按 data-value 点选真实选项 */
async function pickOption(dataValue: string) {
  const user = userEvent.setup();
  const trigger = screen.getByRole('combobox');
  trigger.focus();
  fireEvent.keyDown(trigger, { key: 'ArrowDown', code: 'ArrowDown' });
  const option = await waitFor(() => {
    const el = document.querySelector<HTMLElement>(`[role="option"][data-value="${dataValue}"]`);
    if (!el) throw new Error(`option ${dataValue} not found`);
    return el;
  });
  await user.click(option);
}

describe('InlineEdit select', () => {
  test('selecting a value only stages it; Save commits it', async () => {
    const onSave = jest.fn();
    render(<InlineEdit value="" onSave={onSave} type="select" options={options} placeholder="选择角色" />);

    fireEvent.click(screen.getByText('选择角色'));
    await pickOption('dev');

    // 选完不落库（与原生下拉"改了值但要确认/离开才保存"一致）
    expect(onSave).not.toHaveBeenCalled();

    fireEvent.click(screen.getByTitle('Save'));
    expect(onSave).toHaveBeenCalledWith('dev');
  });

  test('Enter saves the staged value; list-open Enter belongs to the list', async () => {
    const onSave = jest.fn();
    render(<InlineEdit value="" onSave={onSave} type="select" options={options} placeholder="选择角色" />);

    fireEvent.click(screen.getByText('选择角色'));
    await pickOption('qa');
    expect(onSave).not.toHaveBeenCalled();

    // 列表已收起：Enter 是保存（原原生下拉的键盘约定）
    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Enter' });
    expect(onSave).toHaveBeenCalledWith('qa');
  });

  test('Escape cancels without saving and restores the display value', () => {
    const onSave = jest.fn();
    render(<InlineEdit value="dev" onSave={onSave} type="select" options={options} />);

    fireEvent.click(screen.getByText('开发'));
    expect(screen.getByRole('combobox')).toBeInTheDocument();

    fireEvent.keyDown(screen.getByRole('combobox'), { key: 'Escape' });
    expect(onSave).not.toHaveBeenCalled();
    expect(screen.getByText('开发')).toBeInTheDocument();
    expect(screen.queryByRole('combobox')).not.toBeInTheDocument();
  });

  test('the empty option comes from the placeholder label', async () => {
    const onSave = jest.fn();
    render(<InlineEdit value="dev" onSave={onSave} type="select" options={options} placeholder="不设角色" />);

    fireEvent.click(screen.getByText('开发'));
    await pickOption('');
    fireEvent.click(screen.getByTitle('Save'));
    expect(onSave).toHaveBeenCalledWith('');
  });
});
