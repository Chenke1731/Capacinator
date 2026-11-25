import { useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Check } from 'lucide-react';
import * as Menu from '@radix-ui/react-dropdown-menu';
import './FilterSelect.css';

export type FilterOption = { value: string; label: string };

/**
 * 把焦点移到 Tab 本来会去的那个控件上（文档顺序里 from 之后 / 之前的第一个可聚焦元素）。
 * 逐个试 focus()：隐藏的元素 focus() 不生效，跳过它继续找——这样不用量几何。
 */
function focusNeighbour(from: HTMLElement | null, backwards: boolean) {
  if (!from) return;
  const position = backwards ? Node.DOCUMENT_POSITION_PRECEDING : Node.DOCUMENT_POSITION_FOLLOWING;
  const candidates = Array.from(document.querySelectorAll<HTMLElement>('a[href], button, input, select, textarea, [tabindex]')).filter(
    (element) => element !== from && element.tabIndex >= 0 && from.compareDocumentPosition(element) & position
  );
  if (backwards) candidates.reverse();
  for (const element of candidates) {
    element.focus();
    if (document.activeElement === element) return;
  }
}

/**
 * FilterSelect — 应用自绘的单选下拉（2026-11-24 需求页裁决：展开后的列表由应用绘制；
 * 2026-11-26 起报表页筛选栏共用，故从 components/boards 移到 components/ui）。
 *
 * 浏览器给原生 <select> 画的列表应用管不到：长相随浏览器变，位置不受控（使用者的机器上
 * 压在下拉框自己身上），首项与筛选框同名、带勾时像一行标题。这里换成已装的下拉菜单原语：
 *  - 触发框沿用 .board-select 的盒与箭头，宽度取最长的选项（同原生下拉，选中不挪位）；
 *  - 列表沿用表格内弹层的样式，贴框正下方、不盖框，高度不超过下方可用空间；首项"全部××"= 不按此项筛选；
 *  - 碰撞翻转、键盘上下/首尾/输入定位、Esc 与外点关闭由原语提供。
 * 焦点按原生下拉的规矩补齐了两件原语不做的事（见下方 data-modality 与 Tab 的处理）：
 *  - 列表收起后焦点回到框上，鼠标操作时框不画环；
 *  - 列表打开时按 Tab：收起列表并把焦点移到下一个（Shift：上一个）控件。
 * 列表经 Portal 挂到 body，不受表格滚动容器裁剪。
 * 类名仍用 .board-select / .board-filter-*：触发框的盒与箭头样式在 App.css 的 .board-select，
 * 改名会牵动看板（单独一批做）。
 */
export function FilterSelect({
  testId,
  label,
  value,
  onChange,
  options,
  allText
}: {
  testId: string;
  /** 筛选项名称：未筛选时框里显示的文字，也是"全部××"里的×× */
  label: string;
  value: string;
  /** 空串 = 全部 */
  onChange: (value: string) => void;
  options: FilterOption[];
  /** 列表首项"全部"的完整文案；缺省为「全部{{label}}」（报表页可传「所有类型」这类既有说法） */
  allText?: string;
}) {
  const { t } = useTranslation();
  const [open, setOpen] = useState(false);
  // 是鼠标还是键盘在操作。原语打开列表后会把焦点交给行（鼠标悬停也会），关闭时把焦点
  // 送回框上；浏览器对这种脚本焦点按"键盘焦点"画环。只在确实是键盘操作时才画环。
  const [keyboard, setKeyboard] = useState(true);
  const triggerRef = useRef<HTMLButtonElement>(null);
  // 刚才是用 Tab 离开列表的：收起后不把焦点送回框，而是移到相邻控件
  const tabbedOut = useRef<{ backwards: boolean } | null>(null);
  const current = options.find((option) => option.value === value);
  const modality = keyboard ? 'keyboard' : 'pointer';
  const allEntry: FilterOption = { value: '', label: allText ?? t('common:filterAll', { label }) };

  const item = (option: FilterOption) => {
    const checked = option.value === value;
    return (
      <Menu.RadioItem asChild key={option.value} value={option.value}>
        <button
          type="button"
          data-value={option.value}
          className={`cell-pop-item board-filter-item${checked ? ' cell-pop-item--active' : ''}`}
        >
          <span className="cell-pop-item-label">{option.label}</span>
          {checked && <Check size={13} className="cell-pop-check" />}
        </button>
      </Menu.RadioItem>
    );
  };

  return (
    <Menu.Root open={open} onOpenChange={setOpen}>
      <Menu.Trigger asChild>
        <button
          ref={triggerRef}
          type="button"
          className="board-select board-filter-trigger"
          data-testid={testId}
          data-modality={modality}
          // 框里只显示当前值，名称里带上筛选项名：选中后读出来是"版本: B130"
          aria-label={current && current.value !== '' ? `${label}: ${current.label}` : label}
          onPointerDown={() => setKeyboard(false)}
          onKeyDown={() => setKeyboard(true)}
        >
          {/* 框宽取最长的选项：候选文字叠在同一格里，只有当前值可见（见样式表） */}
          <span className="board-filter-trigger-label" aria-hidden="true">{label}</span>
          {options.map((option) => (
            <span key={option.value} className="board-filter-trigger-label" aria-hidden="true">{option.label}</span>
          ))}
          <span className="board-filter-trigger-label board-filter-trigger-current">
            {current ? current.label : label}
          </span>
        </button>
      </Menu.Trigger>
      <Menu.Portal>
        <Menu.Content
          className="lc-popover board-filter-pop"
          data-modality={modality}
          sideOffset={6}
          align="start"
          collisionPadding={8}
          onPointerDown={() => setKeyboard(false)}
          onPointerMove={() => setKeyboard(false)}
          onKeyDown={(event) => {
            if (event.key === 'Tab') {
              // 原语在列表打开时拦下 Tab（只能先按 Esc）；原生下拉是收起列表、焦点移到下一个控件
              event.preventDefault();
              tabbedOut.current = { backwards: event.shiftKey };
              setOpen(false);
              return;
            }
            setKeyboard(true);
          }}
          onCloseAutoFocus={(event) => {
            const tab = tabbedOut.current;
            tabbedOut.current = null;
            if (tab) {
              event.preventDefault();
              focusNeighbour(triggerRef.current, tab.backwards);
            }
          }}
        >
          <Menu.RadioGroup className="board-filter-group" value={value} onValueChange={onChange}>
            {item(allEntry)}
            {options.map(item)}
          </Menu.RadioGroup>
        </Menu.Content>
      </Menu.Portal>
    </Menu.Root>
  );
}
