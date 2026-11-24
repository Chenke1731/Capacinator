/**
 * Demand board · in-place cell popovers anchor to their cell.
 *
 * Until 2026-11-22 no E2E test ever opened one of these popovers (nothing in
 * tests/e2e referenced their test ids or classes), and the only other coverage —
 * the states sweep's trigger discovery — silently stopped at 70 trigger
 * families, which left every popover in the lower rows unaudited. There the
 * shared primitive clamped the popover up to keep it inside the viewport and
 * it landed on top of the cell that opened it (1366×768: priority popover from
 * row 6 of 10; 1600×900: the last row).
 *
 * What a user must be able to rely on, asserted on the real board:
 * - the popover sits 6px from its cell — below when it fits, above when the
 *   row is too low — and never covers the cell (you keep seeing what you edit);
 * - closing and reopening the same cell positions it the same way;
 * - choosing the last option saves and the cell shows the new value.
 */
import { test, expect, tags } from '../../fixtures';
import type { Locator, Page } from '@playwright/test';

const CELL = '[data-testid="priority-edit-btn"]';
const POPOVER = '[data-testid="priority-popover"]';

type Box = { x: number; y: number; width: number; height: number };

async function openCell(page: Page, cell: Locator) {
  await cell.scrollIntoViewIfNeeded();
  const cellBox = await cell.boundingBox();
  await cell.click();
  const popover = page.locator(POPOVER);
  await expect(popover).toBeVisible();
  // The primitive's own DEV self-check runs two frames after opening.
  await page.waitForTimeout(150);
  await expect(popover).not.toHaveClass(/lc-popover--selfcheck-fail/);
  const popoverBox = await popover.boundingBox();
  if (!cellBox || !popoverBox) throw new Error('cell or popover has no box');
  return { cellBox, popoverBox };
}

/** Signed distance from the popover to the cell on each side; positive = clear of the cell. */
function geometry({ cellBox, popoverBox }: { cellBox: Box; popoverBox: Box }) {
  return {
    below: Math.round(popoverBox.y - (cellBox.y + cellBox.height)),
    above: Math.round(cellBox.y - (popoverBox.y + popoverBox.height)),
    overlaps: popoverBox.y < cellBox.y + cellBox.height && popoverBox.y + popoverBox.height > cellBox.y,
  };
}

test.describe('Demand board cell popovers', () => {
  test(`${tags.ui} a popover that fits opens 6px below its cell`, async ({ authenticatedPage }) => {
    // Tall enough that the first row has room below for the priority popover.
    await authenticatedPage.setViewportSize({ width: 1280, height: 1000 });
    await authenticatedPage.goto('/projects');
    const cell = authenticatedPage.locator(CELL).first();
    await expect(cell).toBeVisible({ timeout: 30000 });

    const g = geometry(await openCell(authenticatedPage, cell));

    expect(g.overlaps).toBe(false);
    expect(Math.abs(g.below - 6)).toBeLessThanOrEqual(1);
  });

  test(`${tags.ui} a popover in a low row opens 6px above its cell and never covers it`, async ({ authenticatedPage }) => {
    // A short window: the first row already lacks the 260px the popover wants.
    const viewport = { width: 1280, height: 560 };
    await authenticatedPage.setViewportSize(viewport);
    await authenticatedPage.goto('/projects');
    const cell = authenticatedPage.locator(CELL).first();
    await expect(cell).toBeVisible({ timeout: 30000 });

    const { cellBox, popoverBox } = await openCell(authenticatedPage, cell);
    const g = geometry({ cellBox, popoverBox });

    expect(g.overlaps).toBe(false);
    expect(Math.abs(g.above - 6)).toBeLessThanOrEqual(1);
    expect(popoverBox.y).toBeGreaterThanOrEqual(0);
    expect(popoverBox.y + popoverBox.height).toBeLessThanOrEqual(viewport.height);
  });

  test(`${tags.ui} reopening positions the popover the same way and the last option saves`, async ({ authenticatedPage, apiContext }) => {
    // A project of this test's own: the seed rows stay untouched, and the row
    // is found by its unique name (changing the priority re-sorts the board).
    const template = await (await apiContext.get('/api/projects?limit=1')).json();
    const sample = Array.isArray(template.data) ? template.data[0] : null;
    expect(sample).toBeTruthy();
    const name = `Popover Probe ${Date.now()}`;
    const created = await apiContext.post('/api/projects', {
      data: {
        name,
        project_type_id: sample.project_type_id,
        project_sub_type_id: sample.project_sub_type_id,
        location_id: sample.location_id,
        priority: 3,
        description: 'created by demand-board-cell-popovers.spec.ts',
      },
    });
    expect([200, 201]).toContain(created.status());
    const projectId = (await created.json()).data.id as string;
    const rowName = authenticatedPage.getByText(name, { exact: true });
    const rowFor = () => authenticatedPage.locator('.requirements-row').filter({ has: rowName });
    const cellFor = () => rowFor().locator(CELL);

    try {
      await authenticatedPage.goto('/projects');
      await expect(rowName).toBeVisible({ timeout: 30000 });
      const original = (await cellFor().textContent()) ?? '';
      expect(original.trim()).toMatch(/^P3/);

      // Repeat gesture: open, close, open again — same place both times, and the
      // row is marked each time.
      const first = (await openCell(authenticatedPage, cellFor())).popoverBox;
      await expect(rowFor()).toHaveAttribute('data-popover-owner', '');
      // "Marked" must mean visibly marked: a frame whose colour is transparent or
      // whose width is zero still reports a solid border style.
      const mark = await rowFor().evaluate((el) => {
        const parse = (value: string) => {
          const rgba = value.match(/rgba?\(\s*([\d.]+)[,\s]+([\d.]+)[,\s]+([\d.]+)(?:[,\s/]+([\d.]+))?\s*\)/i);
          if (rgba) return { r: +rgba[1], g: +rgba[2], b: +rgba[3], a: rgba[4] === undefined ? 1 : +rgba[4] };
          const srgb = value.match(/color\(srgb\s+([\d.]+)\s+([\d.]+)\s+([\d.]+)(?:\s*\/\s*([\d.]+))?\)/i);
          if (srgb) return { r: +srgb[1] * 255, g: +srgb[2] * 255, b: +srgb[3] * 255, a: srgb[4] === undefined ? 1 : +srgb[4] };
          return null;
        };
        const over = (fg: { r: number; g: number; b: number; a: number }, bg: { r: number; g: number; b: number }) => ({
          r: fg.r * fg.a + bg.r * (1 - fg.a),
          g: fg.g * fg.a + bg.g * (1 - fg.a),
          b: fg.b * fg.a + bg.b * (1 - fg.a),
        });
        const lum = (c: { r: number; g: number; b: number }) => {
          const f = (v: number) => {
            const x = v / 255;
            return x <= 0.03928 ? x / 12.92 : Math.pow((x + 0.055) / 1.055, 2.4);
          };
          return 0.2126 * f(c.r) + 0.7152 * f(c.g) + 0.0722 * f(c.b);
        };
        const ratio = (a: { r: number; g: number; b: number }, b: { r: number; g: number; b: number }) =>
          (Math.max(lum(a), lum(b)) + 0.05) / (Math.min(lum(a), lum(b)) + 0.05);
        const cs = getComputedStyle(el);
        const white = { r: 255, g: 255, b: 255 };
        const page = parse(getComputedStyle(document.body).backgroundColor) ?? { ...white, a: 1 };
        const paintedPage = over(page, white);
        const rowBg = parse(cs.backgroundColor) ?? { ...white, a: 1 };
        const paintedRow = over(rowBg, paintedPage);
        // The mark is a border on the row's ::after (it has to make room for the warning bar
        // some rows carry on their left edge; an outline would be painted on top of that bar).
        const frame = getComputedStyle(el, '::after');
        const outline = parse(frame.borderTopColor);
        const ring = outline ? over(outline, paintedRow) : null;
        return {
          width: parseFloat(frame.borderTopWidth),
          alpha: outline?.a ?? 0,
          contrast: ring ? ratio(ring, paintedRow) : 0,
          insets: { left: parseFloat(frame.left), top: parseFloat(frame.top), right: parseFloat(frame.right), bottom: parseFloat(frame.bottom) },
          warned: el.classList.contains('requirements-row--warned'),
        };
      });
      expect(mark.width).toBeGreaterThanOrEqual(1);
      expect(mark.alpha).toBeGreaterThanOrEqual(0.3);
      expect(mark.contrast).toBeGreaterThanOrEqual(2);
      // The frame hugs the row; on a warned row it starts after the 3px bar instead of across it.
      expect(Math.abs(mark.insets.left - (mark.warned ? 4.5 : 1.5))).toBeLessThanOrEqual(0.01);
      for (const side of ['top', 'right', 'bottom'] as const) {
        expect(Math.abs(mark.insets[side] - 1.5)).toBeLessThanOrEqual(0.01);
      }
      await authenticatedPage.keyboard.press('Escape');
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();
      await expect(rowFor()).not.toHaveAttribute('data-popover-owner');
      const second = (await openCell(authenticatedPage, cellFor())).popoverBox;
      expect(Math.abs(second.y - first.y)).toBeLessThanOrEqual(1);
      expect(Math.abs(second.x - first.x)).toBeLessThanOrEqual(1);
      await expect(rowFor()).toHaveAttribute('data-popover-owner', '');

      // Handing over to another row moves the mark: exactly one row at a time.
      await authenticatedPage.keyboard.press('Escape');
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();
      const otherCell = authenticatedPage.locator(CELL).first();
      const otherRowLabel = (await otherCell.evaluate(
        (el) => el.closest('.requirements-row')?.textContent?.trim().slice(0, 10) ?? ''
      )) as string;
      expect(otherRowLabel).toBeTruthy();
      expect(otherRowLabel).not.toContain(name.slice(0, 6));
      await openCell(authenticatedPage, otherCell);
      const marked = authenticatedPage.locator('[data-popover-owner]');
      await expect(marked).toHaveCount(1);
      await expect(marked).toContainText(otherRowLabel);
      await expect(rowFor()).not.toHaveAttribute('data-popover-owner');
      await authenticatedPage.keyboard.press('Escape');
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();

      // End operation: the last option ("P5") saves, and the cell shows it.
      await openCell(authenticatedPage, cellFor());
      const saved = authenticatedPage.waitForResponse(
        (response) => response.request().method() === 'PUT' && response.url().endsWith(`/api/projects/${projectId}`) && response.ok()
      );
      await authenticatedPage.locator(`${POPOVER} .cell-pop-item`).last().click();
      await saved;
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();
      await expect(cellFor()).toHaveText(/^P5/);
    } finally {
      await apiContext.delete(`/api/projects/${projectId}`);
    }
  });

  test(`${tags.ui} scrolling the board closes the open popover, and the keyboard cannot stack two`, async ({ authenticatedPage, apiContext }) => {
    // The E2E seed has three rows: the board cannot scroll. Add rows of this
    // test's own so it can, and remove them afterwards.
    const template = await (await apiContext.get('/api/projects?limit=1')).json();
    const sample = Array.isArray(template.data) ? template.data[0] : null;
    expect(sample).toBeTruthy();
    const createdIds: string[] = [];
    try {
      for (let index = 0; index < 8; index += 1) {
        const response = await apiContext.post('/api/projects', {
          data: {
            name: `Popover Scroll ${Date.now()} ${index}`,
            project_type_id: sample.project_type_id,
            project_sub_type_id: sample.project_sub_type_id,
            location_id: sample.location_id,
            priority: 3,
            description: 'created by demand-board-cell-popovers.spec.ts',
          },
        });
        expect([200, 201]).toContain(response.status());
        createdIds.push((await response.json()).data.id as string);
      }

      // Short window: with eleven rows the board has to scroll.
      await authenticatedPage.setViewportSize({ width: 1280, height: 420 });
      await authenticatedPage.goto('/projects');
      const cells = authenticatedPage.locator(CELL);
      await expect(cells.first()).toBeVisible({ timeout: 30000 });

      // The board scrolls under an open popover. The popover is positioned
      // once, when it opens; left open it would float over other rows while
      // its options still edit the row that opened it.
      const scroller = authenticatedPage.locator('[data-testid="requirements-table"]');
      const cell = cells.nth(Math.min(2, (await cells.count()) - 1));
      const { cellBox } = await openCell(authenticatedPage, cell);
      // Wheel over the board, on its left edge — away from the popover, which
      // opens next to the priority column on the right.
      const scrollerBox = (await scroller.boundingBox())!;
      await authenticatedPage.mouse.move(scrollerBox.x + 12, scrollerBox.y + scrollerBox.height / 2);
      await authenticatedPage.mouse.wheel(0, 150);
      // Preconditions, so a board that cannot scroll fails here and not below.
      await expect
        .poll(async () => Math.abs((await cell.boundingBox())!.y - cellBox.y), { timeout: 5000 })
        .toBeGreaterThan(1);
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();

      // Keyboard: Enter on one cell, then Enter on another — a click with no
      // mousedown. Exactly one popover may be open.
      await cells.nth(1).focus();
      await authenticatedPage.keyboard.press('Enter');
      await expect(authenticatedPage.locator(POPOVER)).toBeVisible();
      await cells.nth(2).focus();
      await authenticatedPage.keyboard.press('Enter');
      await expect(authenticatedPage.locator('.lc-popover')).toHaveCount(1);
      await authenticatedPage.keyboard.press('Escape');
      await expect(authenticatedPage.locator(POPOVER)).toBeHidden();
    } finally {
      for (const id of createdIds) {
        await apiContext.delete(`/api/projects/${id}`);
      }
    }
  });

  test(`${tags.ui} a save that drops is retried quietly; one that keeps failing is reported with a retry`, async ({ authenticatedPage, apiContext }) => {
    const template = await (await apiContext.get('/api/projects?limit=1')).json();
    const sample = Array.isArray(template.data) ? template.data[0] : null;
    expect(sample).toBeTruthy();
    const name = `Popover Save ${Date.now()}`;
    const created = await apiContext.post('/api/projects', {
      data: {
        name,
        project_type_id: sample.project_type_id,
        project_sub_type_id: sample.project_sub_type_id,
        location_id: sample.location_id,
        priority: 3,
        description: 'created by demand-board-cell-popovers.spec.ts',
      },
    });
    expect([200, 201]).toContain(created.status());
    const projectId = (await created.json()).data.id as string;
    const rowName = authenticatedPage.getByText(name, { exact: true });
    const cellFor = () => authenticatedPage.locator('.requirements-row').filter({ has: rowName }).locator(CELL);
    const putUrl = `**/api/projects/${projectId}`;
    const failureBar = authenticatedPage.getByRole('alert').filter({ hasText: 'Priority was not saved' });
    const choose = async (level: string) => {
      await openCell(authenticatedPage, cellFor());
      await authenticatedPage.locator(`${POPOVER} .cell-pop-item`).filter({ hasText: `P${level}` }).first().click();
    };

    try {
      await authenticatedPage.goto('/projects');
      await expect(rowName).toBeVisible({ timeout: 30000 });
      await expect(cellFor()).toHaveText(/^P3/);

      // 1. The first two attempts never get an answer (offline). The third goes
      //    through: the cell shows the new value and nothing is reported.
      let attempts = 0;
      await authenticatedPage.route(putUrl, async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        attempts += 1;
        return attempts <= 2 ? route.abort('failed') : route.continue();
      });
      await choose('5');
      await expect(cellFor()).toHaveText(/^P5/, { timeout: 20000 });
      expect(attempts).toBe(3);
      await expect(failureBar).toHaveCount(0);
      await authenticatedPage.unroute(putUrl);

      // 2. The server refuses every time (409 — not worth retrying): the bar
      //    names the field, and its button sends the request once more.
      let conflicts = 0;
      await authenticatedPage.route(putUrl, async (route) => {
        if (route.request().method() !== 'PUT') return route.continue();
        conflicts += 1;
        return route.fulfill({
          status: 409,
          contentType: 'application/json',
          body: JSON.stringify({ error: 'Refused by the test', message: 'Refused by the test' }),
        });
      });
      await choose('1');
      await expect(failureBar).toBeVisible({ timeout: 20000 });
      expect(conflicts).toBe(1);
      // The cell still shows what is actually saved.
      await expect(cellFor()).toHaveText(/^P5/);

      await failureBar.getByRole('button', { name: 'Retry' }).click();
      await expect.poll(() => conflicts).toBe(2);
      // One manual retry: the bar stays, and there is no second retry button.
      await expect(failureBar).toBeVisible();
      await expect(failureBar.getByRole('button', { name: 'Retry' })).toHaveCount(0);

      await failureBar.getByRole('button', { name: 'Close' }).click();
      await expect(failureBar).toHaveCount(0);
    } finally {
      await authenticatedPage.unroute(putUrl).catch(() => undefined);
      await apiContext.delete(`/api/projects/${projectId}`);
    }
  });
});
