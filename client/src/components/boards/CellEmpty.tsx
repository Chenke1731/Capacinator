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
 */
export function CellEmpty({ gap, className = '' }: { gap?: BoardGap; className?: string }) {
  const { t } = useTranslation();
  const cls = className.trim();
  if (!gap) {
    return (
      <svg
        className={cls ? `req-empty-dash ${cls}` : 'req-empty-dash'}
        width="14" height="14" viewBox="0 0 14 14" aria-hidden="true" focusable="false"
      >
        <path d="M2 7h10" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
      </svg>
    );
  }
  return (
    <span className={cls ? `req-gap ${cls}` : 'req-gap'} data-testid={`cell-gap-${gap}`}>
      {t(`projects:board.gaps.${gap}`)}
      <ChevronRight size={11} strokeWidth={2.4} aria-hidden="true" />
    </span>
  );
}

/** 有缺口时 title 先说待办、再说原来的操作提示；没有缺口时原样返回。 */
export function titleWithGap(title: string, gap: BoardGap | undefined, t: (key: string) => string): string {
  return gap ? `${t(`projects:board.gaps.${gap}`)} · ${title}` : title;
}
