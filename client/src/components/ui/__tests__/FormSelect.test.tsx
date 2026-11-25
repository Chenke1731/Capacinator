import React from 'react';
import { render, screen } from '@testing-library/react';
import { FormSelect } from '../FormSelect';

/**
 * FormSelect — 表单单选用下拉（I39）。
 * 开列表后的键盘选择是 Radix 原语的行为（与看板/报表同一套），由真实页面走查覆盖；
 * 这里钉住本包装负责的四件事：空值项文案、选中值回显、错误态、禁用态。
 */
describe('FormSelect', () => {
  const options = [
    { value: 'fte', label: '正式员工' },
    { value: 'contract', label: '合同工' }
  ];

  test('未选时触发钮显示空值项文案（与原来的原生下拉一致）', () => {
    render(<FormSelect value="" onChange={() => {}} options={options} emptyLabel="请选择用工类型" testId="wt" />);
    expect(screen.getByTestId('wt')).toHaveTextContent('请选择用工类型');
  });

  test('选中后显示选项文案', () => {
    render(<FormSelect value="contract" onChange={() => {}} options={options} emptyLabel="请选择" testId="wt" />);
    expect(screen.getByTestId('wt')).toHaveTextContent('合同工');
  });

  test('错误态标 aria-invalid，正常态不标', () => {
    const { rerender } = render(<FormSelect value="" onChange={() => {}} options={options} emptyLabel="请选择" error testId="wt" />);
    expect(screen.getByTestId('wt')).toHaveAttribute('aria-invalid', 'true');
    rerender(<FormSelect value="" onChange={() => {}} options={options} emptyLabel="请选择" testId="wt" />);
    expect(screen.getByTestId('wt')).not.toHaveAttribute('aria-invalid');
  });

  test('禁用时触发钮不可用（未选类型时的子类型下拉即此形态）', () => {
    render(<FormSelect value="" onChange={() => {}} options={options} emptyLabel="请选择" disabled testId="wt" />);
    expect(screen.getByTestId('wt')).toBeDisabled();
  });
});
