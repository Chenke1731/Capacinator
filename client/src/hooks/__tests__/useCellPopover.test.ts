/**
 * useCellPopover positioning.
 *
 * 2026-11-22: the default (below) dock used `top = min(anchor.bottom + 6,
 * innerHeight − estimatedHeight)`. For rows low in the viewport the clamp moved
 * the popover UP over the cell that opened it (measured on /projects: at
 * 1366×768 the priority popover covered its own cell from row 6 of 10, at
 * 1600×900 the last row; the primitive's DEV self-check had flagged it all
 * along, but the states sweep silently stopped at 70 trigger families).
 *
 * The numbers below are those measurements.
 */
import { renderHook, act } from '@testing-library/react';
import { computeCellPopoverPlacement, useCellPopover } from '../useCellPopover';

// Same arguments as the consumers pass.
const PRIORITY = { width: 180, height: 260 };
const TAGS = { width: 262, height: 400 };
const ROLE = { width: 268, height: 360 };
const LAPTOP = { width: 1366, height: 768 };
const DESKTOP = { width: 1600, height: 900 };

const cell = (top: number, left = 1281) => ({ top, bottom: top + 24, left });

describe('computeCellPopoverPlacement', () => {
  test('docks 6px below the anchor when it fits — unchanged behaviour', () => {
    const placement = computeCellPopoverPlacement(cell(266, 1279), DESKTOP, PRIORITY);
    expect(placement.dock).toBe('below');
    expect(placement.top).toBe(296);
    expect(placement.left).toBe(1279);
    expect(placement.maxHeight).toBe(900 - 296 - 8);
  });

  test('1600×900: the bottom row flips above instead of covering its own cell', () => {
    // Old formula: top = min(874, 900 − 260) = 640 → popover 640–849 over the
    // trigger at 844–868.
    const placement = computeCellPopoverPlacement(cell(844), DESKTOP, PRIORITY);
    expect(placement.dock).toBe('above');
    expect(placement.top).toBeUndefined();
    // `bottom` is the CSS offset: the popover's bottom edge is 6px above the trigger.
    expect(900 - (placement.bottom as number)).toBe(844 - 6);
  });

  test('1366×768: a row at 550–574 flips above (old formula: 508–717, covering)', () => {
    const placement = computeCellPopoverPlacement(cell(550), LAPTOP, PRIORITY);
    expect(placement.dock).toBe('above');
    expect(768 - (placement.bottom as number)).toBe(550 - 6);
  });

  test('1366×768: a row that fits below still docks below', () => {
    const placement = computeCellPopoverPlacement(cell(344), LAPTOP, PRIORITY);
    expect(placement).toMatchObject({ dock: 'below', top: 374 });
  });

  test('the explicit above dock (bulk action bar) is unchanged', () => {
    const placement = computeCellPopoverPlacement(cell(812, 40), DESKTOP, { ...PRIORITY, dock: 'above' });
    expect(placement).toEqual({ dock: 'above', left: 40, bottom: 900 - 812 + 6, maxHeight: 812 - 12 });
  });

  test('a taller popover flips earlier than a short one', () => {
    // Row at 400–424 on the laptop: 768 − 430 − 8 = 330px of room below.
    const row = cell(400);
    expect(computeCellPopoverPlacement(row, LAPTOP, PRIORITY).dock).toBe('below'); // 330 ≥ 260
    expect(computeCellPopoverPlacement(row, LAPTOP, TAGS).dock).toBe('above'); // 330 < 400, and 386px above
  });

  test('left is clamped into the viewport', () => {
    const placement = computeCellPopoverPlacement(cell(266, 1590), DESKTOP, PRIORITY);
    expect(placement.left).toBe(1600 - 180 - 12);
    expect(computeCellPopoverPlacement(cell(266, 2), DESKTOP, PRIORITY).left).toBe(8);
  });

  test('never covers the anchor, whatever the row, viewport or popover height', () => {
    const viewports = [LAPTOP, DESKTOP, { width: 2552, height: 1400 }];
    let smallestGap = Number.POSITIVE_INFINITY;
    let compared = 0;
    for (const viewport of viewports) {
      for (const popover of [PRIORITY, TAGS, ROLE]) {
        for (let top = 40; top + 24 <= viewport.height - 8; top += 7) {
          const placement = computeCellPopoverPlacement(cell(top), viewport, popover);
          compared += 1;
          // Signed distance from the popover edge to the cell on the side it docked.
          const gap =
            placement.dock === 'below'
              ? (placement.top as number) - (top + 24)
              : top - (viewport.height - (placement.bottom as number));
          smallestGap = Math.min(smallestGap, gap);
        }
      }
    }
    expect(compared).toBeGreaterThan(500);
    expect(smallestGap).toBeGreaterThanOrEqual(6);
  });
});

describe('useCellPopover', () => {
  const setViewport = () => {
    (window as unknown as { innerWidth: number }).innerWidth = 1600;
    (window as unknown as { innerHeight: number }).innerHeight = 900;
  };
  /** Anchor whose rect the test can move, standing in for a board row that scrolls. */
  const mountAnchor = (result: { current: { anchorRef: React.MutableRefObject<HTMLSpanElement | null> } }, top = 844) => {
    const anchor = document.createElement('span');
    const rect = { top, bottom: top + 24, left: 1281, width: 50, height: 24, right: 1331, x: 1281, y: top };
    // A fresh object per call, like the real DOMRect: mutating `rect` must not
    // also move the rect the hook captured when it opened.
    anchor.getBoundingClientRect = () => ({ ...rect }) as DOMRect;
    result.current.anchorRef.current = anchor;
    return { anchor, rect };
  };

  test('positions through the pure function: a bottom-row cell gets a bottom-anchored popover', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    mountAnchor(result);

    act(() => result.current.toggle());

    expect(result.current.open).toBe(true);
    expect(result.current.style).toMatchObject({ top: undefined, bottom: 62, left: 1281 });
  });

  test('closes when its anchor moves away — the board scrolled under an open popover', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    const { rect } = mountAnchor(result, 300);
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);

    // The row scrolls up 120px; the popover (fixed) would stay where it was.
    rect.top -= 120;
    rect.bottom -= 120;
    act(() => {
      document.dispatchEvent(new Event('scroll'));
    });

    expect(result.current.open).toBe(false);
  });

  test('stays open on a scroll that does not move its anchor — the popover scrolling its own list', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    mountAnchor(result, 300);
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);

    act(() => {
      const list = document.createElement('div');
      list.className = 'cell-pop-list';
      document.body.appendChild(list);
      list.dispatchEvent(new Event('scroll'));
    });

    expect(result.current.open).toBe(true);
  });

  test('closes when another cell is activated from the keyboard (a click with no mousedown)', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    mountAnchor(result, 300);
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);

    // Like the real cell: its wrapper stops click propagation (so that a click
    // on a cell does not also count as a click on the row). The hook therefore
    // has to listen in the capture phase — with a bubbling listener this test
    // is red.
    const otherCell = document.createElement('button');
    otherCell.addEventListener('click', (event) => event.stopPropagation());
    document.body.appendChild(otherCell);
    act(() => {
      otherCell.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(result.current.open).toBe(false);
  });

  test('stays open when the click lands inside its own popover', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    mountAnchor(result, 300);
    act(() => result.current.toggle());
    expect(result.current.open).toBe(true);

    const option = document.createElement('button');
    const popover = document.createElement('div');
    popover.className = 'lc-popover cell-pop pri-pop';
    popover.appendChild(option);
    document.body.appendChild(popover);
    act(() => {
      option.dispatchEvent(new MouseEvent('click', { bubbles: true }));
    });

    expect(result.current.open).toBe(true);
  });

  test('marks the row that owns the open popover, and only while it is open', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    const row = document.createElement('div');
    row.className = 'requirements-row';
    document.body.appendChild(row);
    const { anchor } = mountAnchor(result, 300);
    row.appendChild(anchor);
    expect(row.hasAttribute('data-popover-owner')).toBe(false);

    act(() => result.current.toggle());
    expect(row.getAttribute('data-popover-owner')).toBe('');

    act(() => result.current.setOpen(false));
    expect(row.hasAttribute('data-popover-owner')).toBe(false);
  });

  test('re-marks the row after it re-renders (React rewriting the row does not lose the mark)', () => {
    setViewport();
    const { result, rerender } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    const row = document.createElement('div');
    row.className = 'requirements-row';
    document.body.appendChild(row);
    const { anchor } = mountAnchor(result, 300);
    row.appendChild(anchor);
    act(() => result.current.toggle());
    expect(row.getAttribute('data-popover-owner')).toBe('');

    // A board refresh replaces the row's attributes (React only maintains what it renders).
    row.removeAttribute('data-popover-owner');
    rerender();

    expect(row.getAttribute('data-popover-owner')).toBe('');
  });

  test('a popover whose anchor has no row is harmless', () => {
    setViewport();
    const { result } = renderHook(() => useCellPopover('pri-pop', 180, 260));
    mountAnchor(result, 300);
    expect(() => act(() => result.current.toggle())).not.toThrow();
    expect(result.current.open).toBe(true);
  });
});
