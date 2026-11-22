import { useEffect, useRef, useState, type CSSProperties, type RefObject } from 'react';
import { IS_DEV } from '../lib/devEnv';

/** 锚点与气泡之间的间距（px）。开发期自检按 3–10px 判定贴锚。 */
const ANCHOR_GAP = 6;

export interface CellPopoverPlacement {
  /** 向下停靠时的顶边（视口坐标）。 */
  top?: number;
  /** 向上停靠时的底边偏移（CSS `bottom` 值）。 */
  bottom?: number;
  left: number;
  maxHeight: number;
  dock: 'below' | 'above';
}

/**
 * 气泡位置（纯函数，便于单测）：锚点矩形 + 视口 → 位置。
 *
 * - `dock: 'above'`（批量条气泡）：底边锚定在锚点上方 6px，与改动前完全一致。
 * - 默认：下方放得下 `height` 就向下停靠（顶边 = 锚点底边 + 6px）；放不下就
 *   整体上翻、底边锚定在锚点上方 6px；两边都放不下时取空间大的一侧。
 * - maxHeight 一律按该侧的实际可用空间给，内容更高时内部滚动兜底
 *   （2026-10-11：SE 人员弹层实际内容比预估高，曾越出视口底 195px）。
 *
 * 绝不为了留在视口里把气泡往上平移。2026-11-22 之前的公式是
 * `top = min(锚点底边 + 6, 视口高 − 预估高)`：靠下的行被整体上钳位，气泡正好
 * 盖住触发它的单元格（实测 1366×768 下优先级气泡从第 6 行起盖住，1600×900
 * 下最后一行盖住；原语自检早已标出 `lc-popover--selfcheck-fail`，但被状态
 * 检查的触发器上限静默截断挡在了检查之外）。
 */
export function computeCellPopoverPlacement(
  anchor: { top: number; bottom: number; left: number },
  viewport: { width: number; height: number },
  opts: { width: number; height: number; dock?: 'below' | 'above' }
): CellPopoverPlacement {
  const left = Math.max(8, Math.min(anchor.left, viewport.width - opts.width - 12));
  if (opts.dock === 'above') {
    return {
      dock: 'above',
      left,
      bottom: viewport.height - anchor.top + ANCHOR_GAP,
      maxHeight: Math.max(120, anchor.top - 12),
    };
  }
  const top = anchor.bottom + ANCHOR_GAP;
  const roomBelow = viewport.height - top - 8;
  const roomAbove = anchor.top - ANCHOR_GAP - 8;
  if (roomBelow >= opts.height || roomBelow >= roomAbove) {
    return { dock: 'below', left, top, maxHeight: Math.max(120, roomBelow) };
  }
  return {
    dock: 'above',
    left,
    bottom: viewport.height - anchor.top + ANCHOR_GAP,
    maxHeight: Math.max(120, roomAbove),
  };
}

/**
 * 锚定气泡的共用骨架: 视口内定位 + 外点/Esc 关闭。
 * 需求台所有就地编辑控件(人力/优先级/负责人/标签)共用同一套交互词汇,
 * 交互原则见 UI 约定: 零弹窗、单轴驱动、气泡锚定不遮行。
 */
export function useCellPopover(
  popoverClass: string,
  width = 280,
  height = 320,
  opts: { dock?: 'below' | 'above' } = {}
): {
  open: boolean;
  setOpen: (v: boolean) => void;
  anchorRef: RefObject<HTMLSpanElement | null>;
  style: CSSProperties;
  toggle: () => void;
} {
  const [open, setOpen] = useState(false);
  // dock:'above'(2026-10-11 批量条气泡): 底边贴锚上翻——用 bottom 锚定而非
  // top=预估高反推,内容实际高度变化时贴合关系不漂移(优先级气泡曾因
  // top 钳位公式悬空 228px+被批量条盖住底缘)。
  const [pos, setPos] = useState<CellPopoverPlacement>({ top: -9999, left: -9999, maxHeight: 0, dock: 'below' });
  const anchorRef = useRef<HTMLSpanElement>(null);

  useEffect(() => {
    if (!open) return;
    const outside = (target: Node) =>
      !anchorRef.current?.contains(target) && !(target as HTMLElement).closest?.(`.${popoverClass}`);
    const onDown = (e: MouseEvent) => {
      if (outside(e.target as Node)) setOpen(false);
    };
    // 键盘激活（Enter/空格）只派发 click、没有 mousedown。只听 mousedown 时，气泡 A
    // 开着、用键盘打开相邻单元格的气泡 B，两个会叠在一起（2026-11-22 盲评）。
    // 必须用捕获：单元格容器对 click 调 stopPropagation（防止点单元格触发行点击），
    // 冒泡阶段的事件到不了 document。
    const onClick = (e: MouseEvent) => {
      if (outside(e.target as Node)) setOpen(false);
    };
    // 气泡位置只在打开时按锚点矩形算一次，而锚点在滚动容器里。看板一滚，气泡
    // 不跟着走，悬在别的行上——此时点选项改的仍是原来那一行的项目，用户却以为
    // 在改它浮着的那一行（同次盲评，改错数据的风险）。锚点一动就关；气泡自己
    // 的内部滚动不动锚点，不受影响。
    const anchorAtOpen = anchorRef.current?.getBoundingClientRect();
    const onScroll = () => {
      const now = anchorRef.current?.getBoundingClientRect();
      if (!anchorAtOpen || !now) return;
      if (Math.abs(now.top - anchorAtOpen.top) > 0.5 || Math.abs(now.left - anchorAtOpen.left) > 0.5) setOpen(false);
    };
    const onKey = (e: KeyboardEvent) => e.key === 'Escape' && setOpen(false);
    document.addEventListener('mousedown', onDown);
    document.addEventListener('click', onClick, true);
    // scroll 不冒泡：用捕获才能收到内层滚动容器的事件。
    document.addEventListener('scroll', onScroll, true);
    document.addEventListener('keydown', onKey);
    return () => {
      document.removeEventListener('mousedown', onDown);
      document.removeEventListener('click', onClick, true);
      document.removeEventListener('scroll', onScroll, true);
      document.removeEventListener('keydown', onKey);
    };
  }, [open, popoverClass]);

  // 打开时给气泡所属的那一行挂标记（2026-11-22）：气泡约 180×209，会压住相邻
  // 5 行的同类单元格，被压住的行看不出自己正被谁编辑——给所属行描一圈，任何
  // 位置都能对上"这个列表是哪一行的"。用属性而不是类名：行会因数据刷新重渲染，
  // React 只维护它自己声明的类名，外部加的类会被整个覆盖，属性不会；这里不写
  // 依赖数组，每次渲染按当前 open 重新挂一次，覆盖刷新后的行。
  useEffect(() => {
    if (!open) return;
    const row = anchorRef.current?.closest('.requirements-row');
    if (!row) return;
    row.setAttribute('data-popover-owner', '');
    return () => row.removeAttribute('data-popover-owner');
  });

  // 产物时刻自检(2026-10-11 气泡事故沉淀;DEV 常驻,release 构建剔除——同
  // CapaDebug 模式): 贴锚间距/层顶归属/视口越界,违例即红框+console 自曝。
  // 这批缺陷曾以"走查看一眼"漏过交付(P5 被批量条截断/应用钮被盖),守卫只
  // 覆盖已交付路径;自检让任何未来基于本钩子的气泡在开发时自行报错。
  useEffect(() => {
    if (!open || !IS_DEV) return;
    let cancelled = false;
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => {
      if (cancelled) return;
      const pop = document.querySelector(`.${popoverClass}`) as HTMLElement | null;
      const anchor = anchorRef.current;
      if (!pop || !anchor) return;
      const pr = pop.getBoundingClientRect();
      const ar = anchor.getBoundingClientRect();
      const problems: string[] = [];
      // 贴锚间距按实际停靠方向算：默认方向现在会自动上翻。
      const gap = Math.round(pos.dock === 'above' ? ar.top - pr.bottom : pr.top - ar.bottom);
      if (gap < 3 || gap > 10) problems.push(`贴锚间距 ${gap}px(期望≈${ANCHOR_GAP})`);
      const coversAnchor = pr.top < ar.bottom && pr.bottom > ar.top;
      if (coversAnchor) problems.push('气泡盖住了触发它的单元格');
      const cx = pr.left + pr.width / 2;
      const cy = Math.max(2, Math.min(window.innerHeight - 2, pr.top + pr.height / 2));
      const topEl = document.elementFromPoint(cx, cy) as HTMLElement | null;
      if (topEl && !pop.contains(topEl)) {
        problems.push(`中心点被遮挡(层顶=${topEl.className?.toString().split(' ')[0] || topEl.tagName},z 低于它)`);
      }
      if (pr.bottom > window.innerHeight + 1 || pr.top < -1 || pr.left < -1 || pr.right > window.innerWidth + 1) {
        problems.push(`视口越界(b=${Math.round(pr.bottom)}/${window.innerHeight})`);
      }
      if (problems.length > 0) {
        pop.classList.add('lc-popover--selfcheck-fail');
        console.error(`[useCellPopover] .${popoverClass} 自检失败: ${problems.join('; ')}`);
      }
    }));
    return () => { cancelled = true; cancelAnimationFrame(raf); };
  }, [open, popoverClass, pos.dock]);

  const toggle = () => {
    if (open) {
      setOpen(false);
      return;
    }
    const r = anchorRef.current?.getBoundingClientRect();
    if (r) {
      setPos(
        computeCellPopoverPlacement(
          { top: r.top, bottom: r.bottom, left: r.left },
          { width: window.innerWidth, height: window.innerHeight },
          { width, height, dock: opts.dock }
        )
      );
    }
    setOpen(true);
  };

  return { open, setOpen, anchorRef, style: { top: pos.top, bottom: pos.bottom, left: pos.left, maxHeight: pos.maxHeight }, toggle };
}
