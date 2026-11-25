import { render, screen, fireEvent, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { FilterSelect, type FilterOption } from '../FilterSelect';

/**
 * FilterSelect — 应用自绘的单选下拉（需求页筛选栏与报表页筛选栏共用）。
 * 每个用例对应一条故障假设（会红的原因写在用例名里）。列表的位置、层级、焦点环、高度上限
 * 这些几何与绘制上的假设 jsdom 量不了，由 tests/e2e/suites/tables/demand-board-filter-selects.spec.ts
 * 与 tests/unit/meta/filter-select-contracts.test.ts 覆盖。
 */

const options: FilterOption[] = [
  { value: 'designing', label: 'Designing' },
  { value: 'delivered', label: 'Delivered' }
];

type Props = {
  testId: string;
  label: string;
  value: string;
  onChange: (value: string) => void;
  options: FilterOption[];
  allText?: string;
};

function setup(props: Partial<Props> = {}, neighbours = false) {
  const onChange = jest.fn();
  const merged: Props = { testId: 'lifecycle-filter', label: 'Status', value: '', options, onChange, ...props };
  const control = (next: Partial<Props> = {}) => <FilterSelect {...merged} {...next} />;
  const view = render(
    neighbours ? (
      <>
        <button type="button" data-testid="before">Before</button>
        {control()}
        <button type="button" data-testid="after">After</button>
      </>
    ) : (
      control()
    )
  );
  const trigger = screen.getByTestId(merged.testId);
  return { onChange, trigger, view, rerender: (next: Partial<Props>) => view.rerender(control(next)) };
}

async function open(trigger: HTMLElement) {
  fireEvent.keyDown(trigger, { key: 'ArrowDown' });
  return screen.findByRole('menu');
}

const entry = (value: string) =>
  document.querySelector<HTMLElement>(`[role="menuitemradio"][data-value="${value}"]`);

describe('FilterSelect', () => {
  test('first entry says "All Status" — the filter name alone with a check reads like a title', async () => {
    setup();
    await open(screen.getByTestId('lifecycle-filter'));

    const entries = screen.getAllByRole('menuitemradio');
    expect(entries.map((item) => item.textContent)).toEqual(['All Status', 'Designing', 'Delivered']);
    expect(entries[0]).toHaveAttribute('aria-checked', 'true');
    expect(entries[1]).toHaveAttribute('aria-checked', 'false');
  });

  test('the first entry can carry its own wording ("All Types") instead of "All {label}"', async () => {
    setup({ allText: 'All Types' });
    await open(screen.getByTestId('lifecycle-filter'));

    expect(screen.getAllByRole('menuitemradio')[0]).toHaveTextContent(/^All Types$/);
  });

  test('box shows the name of the filter while nothing is filtered, the chosen value afterwards', () => {
    const { rerender } = setup();
    const trigger = screen.getByTestId('lifecycle-filter');
    // 按钮的全文里还有撑宽度用的隐藏候选文字，可见值只看当前值这一格
    const shown = () => trigger.querySelector('.board-filter-trigger-current');
    expect(shown()).toHaveTextContent(/^Status$/);

    rerender({ value: 'delivered' });
    expect(shown()).toHaveTextContent(/^Delivered$/);
  });

  test('the name spoken for the box carries the chosen value — the box hides it from the name by laying the candidates out invisibly', () => {
    const { rerender, trigger } = setup();
    expect(trigger).toHaveAccessibleName('Status');

    rerender({ value: 'delivered' });
    expect(trigger).toHaveAccessibleName('Status: Delivered');
  });

  test('follows a value set from outside (reset button, saved view, link) — check, text and name move with it', async () => {
    const { rerender, trigger } = setup();
    rerender({ value: 'delivered' });
    await open(trigger);

    expect(entry('delivered')).toHaveAttribute('aria-checked', 'true');
    expect(entry('')).toHaveAttribute('aria-checked', 'false');
    expect(trigger).toHaveAccessibleName('Status: Delivered');
  });

  test('choosing an entry reports its value; "All" reports the empty value', async () => {
    const { onChange, trigger } = setup();
    await open(trigger);
    fireEvent.click(entry('designing')!);
    expect(onChange).toHaveBeenLastCalledWith('designing');

    await open(trigger);
    fireEvent.click(entry('')!);
    expect(onChange).toHaveBeenLastCalledWith('');
  });

  test('choosing an entry closes the list and hands focus back to the box', async () => {
    const { trigger } = setup();
    trigger.focus();
    await open(trigger);
    fireEvent.click(entry('designing')!);

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute('data-state', 'closed');
    expect(trigger).toHaveAttribute('aria-expanded', 'false');
  });

  test('Esc closes the list and hands focus back to the box', async () => {
    const { onChange, trigger } = setup();
    trigger.focus();
    await open(trigger);
    expect(trigger).toHaveAttribute('data-state', 'open');

    fireEvent.keyDown(document.activeElement ?? document, { key: 'Escape' });

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(onChange).not.toHaveBeenCalled();
  });

  test('Tab while the list is open closes it and moves on to the next control; Shift+Tab to the previous one', async () => {
    const { trigger } = setup({}, true);
    trigger.focus();
    await open(trigger);

    fireEvent.keyDown(document.activeElement ?? document, { key: 'Tab' });

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(screen.getByTestId('after')).toHaveFocus());
    expect(trigger).toHaveAttribute('data-state', 'closed');

    trigger.focus();
    await open(trigger);
    fireEvent.keyDown(document.activeElement ?? document, { key: 'Tab', shiftKey: true });

    await waitFor(() => expect(screen.getByTestId('before')).toHaveFocus());
    expect(screen.queryByRole('menu')).not.toBeInTheDocument();
  });

  test('after choosing with the pointer the box takes the focus back and is marked as pointer-driven, so that no ring is drawn', async () => {
    const user = userEvent.setup();
    const { trigger } = setup();
    // The primitive opens the list on a left pointer press and keeps the browser from focusing the box.
    await user.pointer({ keys: '[MouseLeft]', target: trigger });
    await screen.findByRole('menu');
    expect(trigger).toHaveAttribute('data-modality', 'pointer');

    fireEvent.click(entry('designing')!);

    await waitFor(() => expect(screen.queryByRole('menu')).not.toBeInTheDocument());
    await waitFor(() => expect(trigger).toHaveFocus());
    expect(trigger).toHaveAttribute('data-modality', 'pointer');
  });

  test('keyboard keys switch the list back to keyboard mode — the row ring follows the keys, not the pointer that opened it', async () => {
    const user = userEvent.setup();
    const { trigger } = setup();
    await user.pointer({ keys: '[MouseLeft]', target: trigger });
    await screen.findByRole('menu');
    const list = screen.getByRole('menu');
    expect(list).toHaveAttribute('data-modality', 'pointer');

    fireEvent.keyDown(document.activeElement ?? list, { key: 'ArrowDown' });

    expect(list).toHaveAttribute('data-modality', 'keyboard');
    expect(trigger).toHaveAttribute('data-modality', 'keyboard');
  });

  test('box is as wide as its longest entry — every candidate is laid out, only the current one is visible', () => {
    setup({
      options: [
        { value: 'a', label: 'X' },
        { value: 'b', label: 'A much longer entry' }
      ]
    });
    const trigger = screen.getByTestId('lifecycle-filter');
    const current = trigger.querySelector('.board-filter-trigger-current');
    expect(current).toHaveTextContent('Status');

    const candidates = [...trigger.querySelectorAll('.board-filter-trigger-label')];
    expect(candidates.map((node) => node.textContent)).toEqual(['Status', 'X', 'A much longer entry', 'Status']);
    // the hidden candidates are layout only: not read out, not selectable
    expect(candidates.slice(0, -1).every((node) => node.getAttribute('aria-hidden') === 'true')).toBe(true);
    expect(current).not.toHaveAttribute('aria-hidden');
  });
});
