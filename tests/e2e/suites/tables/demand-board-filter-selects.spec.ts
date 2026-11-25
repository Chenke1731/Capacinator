/**
 * Demand board · the six toolbar filters open a list drawn by the app (2026-11-24).
 *
 * The lists used to be the browser's own: nothing in the page could say where they opened or
 * what they looked like, and on the user's machine one of them sat on top of its own box. They
 * are now a menu built on the installed Radix primitive, styled like the in-cell popovers.
 * What is asserted here could only be seen in a real browser:
 * - where the list sits: 6px under its box, flush with the box's left edge, never over the box,
 *   never over the window edge, and on top of whatever it overlaps;
 * - focus: the keyboard drives the highlighted row with a focus ring and gets focus back on the
 *   box, while the mouse leaves no ring anywhere;
 * - the last entry of every list can be reached and applies.
 * The wording of the entries and the value reported by a pick are covered by
 * client/src/components/boards/__tests__/BoardFilterSelect.test.tsx.
 */
import { test, expect, tags } from '../../fixtures';
import type { Locator, Page } from '@playwright/test';

const FILTERS = ['lifecycle-filter', 'tag-filter', 'component-filter', 'subtype-filter', 'product-filter', 'release-filter'];
/** The list keeps this much room to the window edge (collisionPadding of the menu content). */
const EDGE = 8;
/** 6px below the box; the primitive rounds its coordinates, so half a pixel either way. */
const GAP_MIN = 5.5;
const GAP_MAX = 7.5;
/** A list may leave the box's left edge only to keep clear of the window edge. */
const SIDE_ROOM = 1;

const noTransitions = (page: Page) =>
  page.addStyleTag({ content: '*, *::before, *::after { transition: none !important; animation: none !important; }' });

async function openBoard(page: Page, viewport: { width: number; height: number }) {
  await page.setViewportSize(viewport);
  await page.goto('/projects');
  await expect(page.locator('.requirements-row').first()).toBeVisible({ timeout: 30000 });
  // The box's focus ring fades in over 0.25s; measured mid-transition it is still transparent.
  await noTransitions(page);
}

const list = (page: Page) => page.getByRole('menu');
const entries = (page: Page) => page.getByRole('menuitemradio');
const shownValue = (page: Page, testId: string) => page.getByTestId(testId).locator('.board-filter-trigger-current');

async function openList(page: Page, testId: string) {
  await page.getByTestId(testId).click();
  await expect(list(page)).toBeVisible();
}

async function closeList(page: Page) {
  await page.keyboard.press('Escape');
  await expect(list(page)).toHaveCount(0);
}

/** Where the open list sits relative to its box and to the window. */
async function placement(page: Page) {
  return page.evaluate(() => {
    const menu = document.querySelector<HTMLElement>('[role="menu"]');
    const trigger = document.querySelector<HTMLElement>('.board-filter-trigger[data-state="open"]');
    if (!menu || !trigger) throw new Error('the list and its open box must both be in the page');
    const box = menu.getBoundingClientRect();
    const anchor = trigger.getBoundingClientRect();
    const firstEntry = menu.querySelector<HTMLElement>('[role="menuitemradio"]');
    const probeY = firstEntry ? firstEntry.getBoundingClientRect().top + firstEntry.getBoundingClientRect().height / 2 : box.top + 10;
    const onTop = document.elementFromPoint(box.left + box.width / 2, probeY);
    return {
      gap: box.top - anchor.bottom,
      leftOffset: box.left - anchor.left,
      overTheBox: box.top < anchor.bottom - 0.5 && box.bottom > anchor.top + 0.5,
      coversBoxWidth: box.width >= anchor.width - 1,
      roomLeft: box.left,
      roomRight: window.innerWidth - box.right,
      roomBottom: window.innerHeight - box.bottom,
      onTopOfPage: !!onTop && menu.contains(onTop),
      layer: Number(getComputedStyle(menu).zIndex),
    };
  });
}

/** How the focused control shows its focus: outline and ring (box-shadow), after transitions. */
function focusLook(locator: Locator) {
  return locator.evaluate((el) => {
    const style = getComputedStyle(el);
    return {
      focused: document.activeElement === el,
      focusVisible: el.matches(':focus-visible'),
      outlineWidth: parseFloat(style.outlineWidth) || 0,
      outlineStyle: style.outlineStyle,
      ring: style.boxShadow !== 'none',
      open: el.getAttribute('data-state'),
    };
  });
}

test.describe('Demand board filter lists @demand @board', () => {
  test(`${tags.ui} every filter list opens right under its box, never over the box or the window edge, on top of the page`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    for (const viewport of [{ width: 1600, height: 900 }, { width: 1366, height: 768 }]) {
      await openBoard(page, viewport);
      for (const testId of FILTERS) {
        await openList(page, testId);
        const where = await placement(page);
        await expect(page.getByTestId(testId)).toHaveAttribute('data-state', 'open');
        expect(where.gap, `${testId} at ${viewport.width}: distance between box and list`).toBeGreaterThanOrEqual(GAP_MIN);
        expect(where.gap, `${testId} at ${viewport.width}: distance between box and list`).toBeLessThanOrEqual(GAP_MAX);
        expect(where.overTheBox, `${testId} at ${viewport.width}: the list covers its own box`).toBe(false);
        expect(where.coversBoxWidth, `${testId} at ${viewport.width}: the list is narrower than its box`).toBe(true);
        // A list leaves the box's left edge only when that is what keeps it inside the window.
        const attachedOrAtTheEdge = Math.abs(where.leftOffset) <= SIDE_ROOM || where.roomRight < EDGE + 1;
        expect(attachedOrAtTheEdge, `${testId} at ${viewport.width}: the list is ${where.leftOffset.toFixed(1)}px off its box without being at the window edge (room right ${where.roomRight.toFixed(1)}px)`).toBe(true);
        expect(where.roomLeft, `${testId} at ${viewport.width}: room to the left window edge`).toBeGreaterThanOrEqual(EDGE - 0.5);
        expect(where.roomRight, `${testId} at ${viewport.width}: room to the right window edge`).toBeGreaterThanOrEqual(EDGE - 0.5);
        expect(where.roomBottom, `${testId} at ${viewport.width}: room to the bottom window edge`).toBeGreaterThanOrEqual(EDGE - 0.5);
        expect(where.onTopOfPage, `${testId} at ${viewport.width}: something is painted over the list`).toBe(true);
        // same layer as the in-cell popovers: above the bulk bar and the side drawer, below toasts and dialogs
        expect(where.layer, `${testId}: layer of the list`).toBe(950);
        await closeList(page);
        await expect(page.getByTestId(testId)).toHaveAttribute('data-state', 'closed');
      }
    }
  });

  test(`${tags.ui} the keyboard opens a list, moves on its entries with a focus ring, chooses, and gets back on the box`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    await openBoard(page, { width: 1600, height: 900 });
    // The version filter sorts rows in the page: choosing an entry does not reload the board,
    // so the box stays the same element and can take the focus back.
    const box = page.getByTestId('product-filter');
    await box.focus();
    const atRest = await focusLook(box);
    expect(atRest.focused && atRest.focusVisible && atRest.ring, `keyboard focus on the box draws no ring: ${JSON.stringify(atRest)}`).toBe(true);

    await page.keyboard.press('ArrowDown');
    await expect(list(page)).toBeVisible();
    const highlighted = page.locator('[role="menuitemradio"][data-highlighted]');
    await expect(highlighted).toHaveCount(1);
    await expect(entries(page).first()).toHaveAttribute('data-highlighted', '');
    const ring = await focusLook(highlighted);
    expect(ring.focusVisible && ring.outlineStyle === 'solid' && ring.outlineWidth >= 2, `the highlighted entry shows no focus ring: ${JSON.stringify(ring)}`).toBe(true);

    await page.keyboard.press('End');
    const last = entries(page).last();
    await expect(last).toHaveAttribute('data-highlighted', '');
    const chosen = (await last.innerText()).trim();
    await page.keyboard.press('Enter');
    await expect(list(page)).toHaveCount(0);
    await expect(shownValue(page, 'product-filter')).toHaveText(chosen);

    const back = await focusLook(box);
    expect(back.focused && back.focusVisible && back.ring && back.open === 'closed', `focus did not return to the box after choosing: ${JSON.stringify(back)}`).toBe(true);

    // Reopened, the check sits on the chosen entry; Esc closes the list and hands focus back.
    await page.keyboard.press('ArrowDown');
    await expect(page.locator('[role="menuitemradio"][aria-checked="true"]')).toHaveText(chosen);
    await closeList(page);
    await expect(box).toBeFocused();

    // Tab while the list is open closes it and moves on to the neighbouring control, as it does for a
    // native select (the menu primitive on its own would swallow the key).
    await page.keyboard.press('ArrowDown');
    await expect(list(page)).toBeVisible();
    await page.keyboard.press('Tab');
    await expect(list(page)).toHaveCount(0);
    await expect(page.getByTestId('release-filter')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(box).toBeFocused();
    await page.keyboard.press('ArrowDown');
    await expect(list(page)).toBeVisible();
    await page.keyboard.press('Shift+Tab');
    await expect(list(page)).toHaveCount(0);
    await expect(page.getByTestId('subtype-filter')).toBeFocused();
  });

  test(`${tags.ui} the mouse leaves no focus ring on the box or on the entries, and the keyboard ring follows the arrow keys once they are used`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    await openBoard(page, { width: 1600, height: 900 });
    const box = page.getByTestId('product-filter');

    await openList(page, 'product-filter');
    // How many entries there are depends on the data. Two is the least there can be ("All …" and
    // the entry for "no version"), and two are enough for everything this test does.
    expect(await entries(page).count(), 'entries in the version list').toBeGreaterThanOrEqual(2);
    const outlineOfEntries = () => entries(page).evaluateAll((nodes) => nodes.map((node) => getComputedStyle(node).outlineStyle));
    await entries(page).first().hover();
    await expect(entries(page).first()).toHaveAttribute('data-highlighted', '');
    expect(await outlineOfEntries(), 'an entry draws a focus ring while the mouse drives').not.toContain('solid');

    // Arrow keys from an open list switch to the keyboard: the highlighted entry gets its ring...
    await page.keyboard.press('ArrowDown');
    await expect(entries(page).nth(1)).toHaveAttribute('data-highlighted', '');
    expect((await focusLook(entries(page).nth(1))).outlineWidth, 'no ring on the entry the arrow key moved to').toBeGreaterThanOrEqual(2);
    // ...and moving the mouse takes it away again.
    await entries(page).last().hover();
    expect((await focusLook(entries(page).last())).outlineWidth, 'the ring stays after the mouse took over').toBe(0);

    await entries(page).last().click();
    await expect(list(page)).toHaveCount(0);
    // The box takes the focus back, so that Tab goes on from here as it does for a native select;
    // but a focus that came from the pointer draws no ring.
    const after = await focusLook(box);
    expect(after.focused, `focus does not return to the box after choosing with the mouse: ${JSON.stringify(after)}`).toBe(true);
    expect(after.ring, `a ring stays on the box after choosing with the mouse: ${JSON.stringify(after)}`).toBe(false);
    await page.keyboard.press('Tab');
    await expect(page.getByTestId('release-filter')).toBeFocused();
    await page.keyboard.press('Shift+Tab');
    await expect(box).toBeFocused();
    // Arriving by keyboard, the same box shows its ring.
    expect((await focusLook(box)).ring, 'no ring on the box when the keyboard reaches it').toBe(true);
  });

  test(`${tags.ui} the last entry of every list can be reached and becomes the filter`, async ({ authenticatedPage }) => {
    const page = authenticatedPage;
    await openBoard(page, { width: 1600, height: 900 });
    for (const testId of FILTERS) {
      const box = page.getByTestId(testId);
      // With nothing filtered the name of the box is the name of the filter.
      const filterName = (await box.getAttribute('aria-label')) ?? '';
      expect(filterName, `${testId}: the box has no name`).not.toBe('');
      await box.click();
      const last = entries(page).last();
      await expect(last).toBeInViewport();
      const label = (await last.innerText()).trim();
      // A list with a single entry has "All …" as its last entry: choosing it filters nothing,
      // and the box shows the name of the filter again.
      const expected = (await last.getAttribute('data-value')) === '' ? filterName : label;
      await last.click();
      await expect(list(page)).toHaveCount(0);
      await expect(shownValue(page, testId)).toHaveText(expected);
      // Back to an unfiltered board, so the next list starts from the same place (a list whose
      // last entry was "All …" offers no reset because nothing is filtered).
      const reset = page.getByTestId('reset-filters');
      if (await reset.isVisible()) await reset.click();
      await expect(page.getByTestId(testId)).toBeVisible();
    }
  });
});
