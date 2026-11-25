import { ChevronRight } from 'lucide-react';
import { useTranslation } from 'react-i18next';
import type { BoardGap } from '../../lib/boardGaps';

/**
 * 空格子的两种样子（2026-11-25 用户裁决）：
 *  - 空着 = 一条淡短横线，不写字。统一取代原先的"— / 未投入 / 未排迭代 / 未排 / 未派"五种写法。
 *  - 这一步该有、却还没有 = 橙色空位，写明待办（待分解 / 待安排 / 待估算 / 待挂迭代）。
 * 两种都画在原来的按钮里：点空位 = 点这个格子，打开原来的编辑入口。
 * 短横线对读屏隐藏——格子上原有的 title 仍然说明这一格是什么、点了做什么。
 * 短横线画成图形而不是文字（如"—"）: 颜色取按钮自己的文字色(currentColor),
 * 页面状态检查据此量到的就是短横线真实的对比度。
 * 同一个图形里还藏着一支铅笔（平时不画）: 鼠标移到格子上时它接替短横线，
 * 说明"这里是空的、可以填"。
 */
export function CellEmpty({ gap, className = '' }: { gap?: BoardGap; className?: string }) {
  const { t } = useTranslation();
  const cls = className.trim();
  if (!gap) {
    return (
      <svg
        className={cls ? `req-empty-dash ${cls}` : 'req-empty-dash'}
        width="14" height="14" viewBox="0 0 14 14" fill="none" aria-hidden="true" focusable="false"
      >
        <path className="req-empty-dash__line" d="M2 7h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
        {/* 铅笔平时不画： 鼠标移到格子上时它接替短横线(样式在 App.css 的"悬停编辑提示")。
            图形与 App.css 里 --req-pencil-icon 是同一支(lucide pencil, 24 格), 缩到 10px 居中 */}
        <g className="req-empty-dash__pencil" transform="translate(2.17 2) scale(0.4167)">
          <path
            d="M21.174 6.812a1 1 0 0 0-3.986-3.987L3.842 16.174a2 2 0 0 0-.5.83l-1.321 4.352a.5.5 0 0 0 .623.622l4.353-1.32a2 2 0 0 0 .83-.497z"
            stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
          />
          <path d="m15 5 4 4" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" />
        </g>
      </svg>
    );
  }
  return (
    <span
      className={cls ? `req-gap ${cls}` : 'req-gap'}
      data-testid={`cell-gap-${gap}`}
      title={t(`projects:board.gaps.${gap}`)}
    >
      {/* 文字单独成段: 列比空位窄时(.req-gap-label)截成省略号,不伸进邻列;全文在 title 里 */}
      <span className="req-gap-label">{t(`projects:board.gaps.${gap}`)}</span>
      <ChevronRight size={11} strokeWidth={2.4} aria-hidden="true" />
    </span>
  );
}

/** 有缺口时 title 先说待办、再说原来的操作提示；没有缺口时原样返回。 */
export function titleWithGap(title: string, gap: BoardGap | undefined, t: (key: string) => string): string {
  return gap ? `${t(`projects:board.gaps.${gap}`)} · ${title}` : title;
}
