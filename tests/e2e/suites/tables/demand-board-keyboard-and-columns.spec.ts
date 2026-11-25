/**
 * Demand board · keyboard walk and "fit to content" column widths.
 *
 * Both behaviours existed before 2026-11-24 without a test in a real browser:
 * - "at most five Tab stops per row" was asserted on tabindex attributes only,
 *   which cannot see where the browser actually moves focus, whether the focused
 *   control is scrolled clear of the sticky header, or whether its focus ring is
 *   painted over by that header (the first row's buttons sat flush with it);
 * - "Fit to content" (autoFitWidths) had no assertion at all. It measured each
 *   cell's own scrollWidth, but the content of cells such as the number or the
 *   iteration is shortened inside an inner button, so the cell never "overflows"
 *   and the fit only ever added 8px to the current width.
 *
 * What a user must be able to rely on, asserted on the real board:
 * - Tab moves through the rows in order, takes at most five stops in a row, and
 *   every stop is inside the visible table with its focus ring clear of the
 *   sticky header and the table edges (at least 1px of room, not just flush);
 * - after "Fit to content", a column either shows its content whole or has been
 *   widened to its limit.
 */
import { test, expect, tags } from '../../fixtures';
import type { Page } from '@playwright/test';
import { REQ_COLUMNS, REQ_WIDTHS_STORE } from '../../../../client/src/lib/reqBoardColumns';

const LIMIT_OF = Object.fromEntries(REQ_COLUMNS.map((col) => [col.key, col.max]));
/** Columns that start at their minimum width so that something is clipped before the fit.
 *  The name column carries that precondition: the seeded names are 18-20 characters and do not fit
 *  in 120px. The status column used to be the one that was cut (badge plus the separate "advance"
 *  button); since the advance button became a caret inside the badge (2026-11-25) it fits, and the
 *  other cells of the seeded rows are empty (a dash has no text to cut). */
const NARROW_START: Record<string, number> = Object.fromEntries(
  REQ_COLUMNS.filter((col) => ['name', 'number', 'lifecycle', 'release', 'iter', 'primary', 'effort', 'version', 'kloc'].includes(col.key))
    .map((col) => [col.key, col.min])
);

type Stop = {
  index: string;
  tag: string;
  focusVisible: boolean;
  /** How far the focus ring reaches outside the control (0 when the control draws no ring). */
  reach: number;
  insideTable: boolean;
  ringClear: boolean;
};

/** The focused control, when it is inside a board row: where it is and whether its focus ring is clear. */
async function activeStop(page: Page): Promise<Stop | null> {
  return page.evaluate(() => {
    const el = document.activeElement as HTMLElement | null;
    const row = el?.closest('.requirements-row');
    const wrapper = row?.parentElement;
    const table = document.querySelector('[data-testid="requirements-table"]');
    const head = table?.querySelector('.requirements-thead');
    if (!el || !row || !wrapper || !table || !head) return null;
    const box = el.getBoundingClientRect();
    const tableBox = table.getBoundingClientRect();
    const headBox = head.getBoundingClientRect();
    const style = getComputedStyle(el);
    // A negative outline-offset pulls the ring in.
    const reach = (parseFloat(style.outlineWidth) || 0) + (parseFloat(style.outlineOffset) || 0);
    const focusVisible = el.matches(':focus-visible');
    // 1px of room: a ring that merely touches the header reads as clipped at some zoom levels.
    const room = 1;
    return {
      index: wrapper.dataset.index ?? '?',
      tag: el.getAttribute('data-testid') ?? el.className.split(' ')[0],
      focusVisible,
      reach,
      insideTable:
        box.top >= headBox.bottom - 0.5 && box.bottom <= tableBox.bottom + 0.5 &&
        box.left >= tableBox.left && box.right <= tableBox.right,
      ringClear: !focusVisible || (box.top - reach >= headBox.bottom + room && box.bottom + reach <= tableBox.bottom),
    };
  });
}

/** Per visible column: track width and how many rendered cells shorten their text with an ellipsis. */
async function columnReport(page: Page): Promise<Record<string, { width: number; cells: number; clipped: number }>> {
  return page.evaluate(() => {
    const table = document.querySelector('[data-testid="requirements-table"]');
    if (!table) throw new Error('board table not found');
    const context = document.createElement('canvas').getContext('2d');
    if (!context) throw new Error('canvas 2d context is not available');
    /** Text laid out directly in the element, or in a single inline wrapper inside it. */
    const ownText = (el: HTMLElement): { text: string; source: HTMLElement } | null => {
      const direct = Array.from(el.childNodes).filter((node) => node.nodeType === Node.TEXT_NODE).map((node) => node.textContent ?? '').join('').trim();
      if (direct) return { text: direct, source: el };
      const only = el.children.length === 1 ? (el.firstElementChild as HTMLElement) : null;
      if (only && only.children.length === 0 && (only.textContent ?? '').trim()) return { text: (only.textContent ?? '').trim(), source: only };
      return null;
    };
    // Shortened with an ellipsis: the text needs more room than the element has.
    // Measured against the text itself, not scrollWidth — these controls also carry an
    // invisible 8px hit area that sticks out on the right and would always count as overflow.
    // Compared with the fractional box width and 1px of tolerance: text measurement and
    // layout differ by a fraction of a pixel, and clientWidth is rounded down.
    const shortened = (el: HTMLElement): boolean => {
      const style = getComputedStyle(el);
      if (style.textOverflow !== 'ellipsis') return false;
      const own = ownText(el);
      if (!own) return false;
      const text = getComputedStyle(own.source);
      context.font = `${text.fontStyle} ${text.fontWeight} ${text.fontSize} ${text.fontFamily}`;
      const needed = context.measureText(own.text).width + parseFloat(style.paddingLeft) + parseFloat(style.paddingRight);
      return needed > el.getBoundingClientRect().width + 1;
    };
    const report: Record<string, { width: number; cells: number; clipped: number }> = {};
    for (const head of Array.from(table.querySelectorAll<HTMLElement>('.requirements-thead [data-col]'))) {
      const key = head.dataset.col;
      const width = head.getBoundingClientRect().width;
      if (!key || width < 1) continue; // hidden by tier or preset
      let cells = 0;
      let clipped = 0;
      for (const cell of Array.from(table.querySelectorAll<HTMLElement>(`.requirements-row .req-col--${key}`))) {
        if (!cell.getClientRects().length) continue;
        cells += 1;
        if (shortened(cell) || Array.from(cell.querySelectorAll<HTMLElement>('*')).some(shortened)) clipped += 1;
      }
      report[key] = { width: Math.round(width * 10) / 10, cells, clipped };
    }
    return report;
  });
}

test.describe('Demand board keyboard walk and column fit @demand @board', () => {
  test(`${tags.ui} Tab walks the rows with at most five stops per row, each stop and its focus ring clear of the sticky header`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    await page.setViewportSize({ width: 1600, height: 900 });
    await page.goto('/projects');
    await expect(page.locator('.requirements-row').first()).toBeVisible({ timeout: 30000 });
    // The focus ring fades in over 0.25s; measured mid-transition its outline is still 0px wide.
    // Geometry is what this test is about, so transitions are switched off (as the visual checks do).
    await page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });
    await page.getByTestId('search-input').focus();

    const stops: Stop[] = [];
    const rowsWalked = () => new Set(stops.map((stop) => stop.index)).size;
    let leftTheTable = false;
    // Focus passes the toolbar and the header first; those stops are not in a row and are skipped.
    for (let i = 0; i < 150 && rowsWalked() < 3 && !leftTheTable; i++) {
      await page.keyboard.press('Tab');
      const stop = await activeStop(page);
      if (stop) stops.push(stop);
      else leftTheTable = stops.length > 0;
    }

    expect(stops.length, 'Tab never reached a board row').toBeGreaterThan(0);
    // Without this the ring check below could pass on a walk that never drew a ring.
    expect(stops.some((stop) => stop.focusVisible && stop.reach > 0), 'no visited control draws a focus ring outside its box').toBe(true);
    const perRow = new Map<string, number>();
    for (const stop of stops) {
      perRow.set(stop.index, (perRow.get(stop.index) ?? 0) + 1);
      expect(stop.insideTable, `stop ${stop.tag} in row ${stop.index} is not fully inside the visible table`).toBe(true);
      expect(stop.ringClear, `the focus ring of ${stop.tag} in row ${stop.index} touches the sticky header or runs past a table edge`).toBe(true);
    }
    expect(perRow.size, 'Tab did not move on to a second row').toBeGreaterThanOrEqual(2);
    for (const [index, count] of perRow) {
      expect(count, `row ${index} takes ${count} Tab stops`).toBeLessThanOrEqual(5);
    }
  });

  test(`${tags.ui} "Fit to content" widens clipped columns until the content fits or the column reaches its limit`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    // Wide enough for the "all columns" tier, so every column of the test is rendered.
    await page.setViewportSize({ width: 1900, height: 900 });
    await page.addInitScript(({ key, widths }) => localStorage.setItem(key, JSON.stringify(widths)), { key: REQ_WIDTHS_STORE, widths: NARROW_START });
    await page.goto('/projects');
    await expect(page.locator('.requirements-row').first()).toBeVisible({ timeout: 30000 });

    const before = await columnReport(page);
    // The narrow start must really cut something short; otherwise the fit below would prove nothing.
    const clippedBefore = Object.entries(before).filter(([, col]) => col.clipped > 0).map(([key]) => key);
    expect(clippedBefore.length, `no column cuts its content short at its minimum width: ${JSON.stringify(before)}`).toBeGreaterThan(0);

    await page.getByRole('button', { name: 'Columns' }).click();
    await page.getByRole('menuitem', { name: 'Fit to content' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);

    const after = await columnReport(page);
    const missing = Object.keys(NARROW_START).filter((key) => !after[key]);
    expect(missing, 'columns that disappeared after the fit').toEqual([]);
    // A column may still cut content short only when it is at its limit.
    const stillClipped = Object.entries(after)
      .filter(([key, col]) => col.clipped > 0 && col.width < LIMIT_OF[key] - 0.5)
      .map(([key, col]) => `${key} still cuts ${col.clipped} of ${col.cells} cells short at ${col.width}px (limit ${LIMIT_OF[key]})`);
    expect(stillClipped).toEqual([]);

    // The result is what the column-width persistence holds, so it survives a reload.
    const stored = await page.evaluate((key) => JSON.parse(localStorage.getItem(key) ?? '{}'), REQ_WIDTHS_STORE);
    const notStored = clippedBefore.filter((key) => typeof stored[key] !== 'number');
    expect(notStored, 'columns whose width was not stored').toEqual([]);
  });

  test(`${tags.ui} "Fit to content" leaves the table starting at its left edge`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    // Narrow enough that the fitted table is wider than its container by more than the last column (the test
    // starts from the narrowest widths, so the unfitted table still fits) - only then is the column-widths
    // button out of view at the moment of the fit, and only then can returning focus to it scroll the table.
    await page.setViewportSize({ width: 1100, height: 720 });
    await page.addInitScript(({ key, widths }) => localStorage.setItem(key, JSON.stringify(widths)), { key: REQ_WIDTHS_STORE, widths: NARROW_START });
    await page.goto('/projects');
    await expect(page.locator('.requirements-row').first()).toBeVisible({ timeout: 30000 });

    await page.getByRole('button', { name: 'Columns' }).click();
    await page.getByRole('menuitem', { name: 'Fit to content' }).click();
    await expect(page.getByRole('menu')).toHaveCount(0);

    const view = await page.evaluate(() => {
      const table = document.querySelector('[data-testid="requirements-table"]')!;
      const box = table.getBoundingClientRect();
      const checkbox = table.querySelector('.requirements-row .req-checkbox')?.getBoundingClientRect();
      const name = table.querySelector('.requirements-row .requirements-name-text')?.getBoundingClientRect();
      return {
        overflowed: table.scrollWidth > table.clientWidth + 1,
        widths: `${table.scrollWidth}/${table.clientWidth}`,
        scrollLeft: table.scrollLeft,
        checkboxLeft: checkbox?.left ?? null,
        nameLeft: name?.left ?? null,
        left: box.left,
        focused: document.activeElement?.getAttribute('aria-label'),
      };
    });
    expect(view.overflowed, `the fitted table should be wider than its container in this window (content ${view.widths}px); otherwise this test proves nothing`).toBe(true);
    // The menu returns focus to its button in the last column; the browser would scroll the table sideways to show it.
    expect(view.scrollLeft, 'the table is scrolled sideways after the fit').toBe(0);
    expect(view.checkboxLeft, 'no row checkbox found after the fit').not.toBeNull();
    expect(view.checkboxLeft! - view.left, 'the checkbox column is not in view after the fit').toBeGreaterThanOrEqual(0);
    expect(view.nameLeft! - view.left, 'the start of the names is not in view after the fit').toBeGreaterThanOrEqual(0);
    expect(view.focused, 'focus must return to the column-widths button').toBe('Columns');
  });
});
