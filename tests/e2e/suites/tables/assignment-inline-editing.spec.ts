/**
 * Assignment Inline Editing Test Suite
 * Tests inline editing functionality in the assignments table.
 *
 * 2026-11-21 rewrite (deterministic-failure debt, review follow-up): the old
 * family edited whatever row sorted first — a SHARED SEED row it never
 * restored (the seed "E2E Critical Project" allocation drifted across runs),
 * reloaded before the blur-triggered PUT could land (the reload raced the
 * write; "flaky, passes on retry" was attempt 2 asserting the value attempt 1
 * had just polluted), and skipped silently whenever its locator matched
 * nothing. Every test now edits only this context's throwaway rows (deleted
 * by afterEach), waits for the write it triggered, and re-finds the same row
 * after reload.
 */
import { test, expect, tags } from '../../fixtures';
import type { Page } from '@playwright/test';
import { TestDataContext } from '../../utils/test-data-helpers';

test.describe('Assignment Inline Editing', () => {
  let testContext: any;
  // Bulk data of THIS context: tests bind to these rows only, never to seed rows.
  let bulk: { projects: any[]; people: any[]; assignments: any[] };

  /** Narrow the table to this context's project so every row below is throwaway.
   *  The filter bar is an app-drawn list since 2026-11-26 (no native <select> is left on the
   *  page): open the project trigger, then pick the row that carries the project id. The old
   *  `selectOption` on `select.form-select` waited 30s per test and failed all eleven. */
  async function filterToProject(page: Page, projectId: string) {
    await page.getByTestId('project_id-filter').click();
    await page.locator(`.board-filter-item[data-value="${projectId}"]`).click();
    await page.waitForTimeout(500); // filter → refetch → table
  }

  const rowFor = (page: Page, personName: string) => page.locator('tbody tr').filter({ hasText: personName });

  /** Promise for the next assignment PUT — resolve it after the gesture that fires it. */
  const nextAssignmentPut = (page: Page) =>
    page.waitForResponse((response) => {
      const method = response.request().method();
      return method === 'PUT' && /\/api\/assignments\/[^/]+$/.test(new URL(response.url()).pathname);
    });

  test.beforeEach(async ({ authenticatedPage, testHelpers, testDataHelpers }) => {
    // Create test data to ensure we have assignments to edit
    testContext = testDataHelpers.createTestContext('inline-edit');
    bulk = await testDataHelpers.createBulkTestData(testContext, {
      projects: 1,
      people: 2,
      // 1 project × 2 people gives only 2 unique keys; the previous request for
      // 4 silently dropped 2 on ASSIGNMENT_DUPLICATE. The spec needs one row
      // per person (assertion: >= 2 rows).
      assignments: 2
    });

    // Navigate to Assignments page and isolate this context's rows
    await testHelpers.navigateTo('/assignments');
    await testHelpers.waitForDataTable();
    await authenticatedPage.waitForSelector('table tbody tr', { timeout: 10000 });
    await filterToProject(authenticatedPage, bulk.projects[0].id);
    const rowCount = await authenticatedPage.locator('tbody tr').count();
    expect(rowCount, 'the project filter must surface the throwaway rows').toBeGreaterThanOrEqual(2);
  });

  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up test data
    if (testContext) {
      await testDataHelpers.cleanupTestContext(testContext);
    }
  });

  test.describe('Allocation Percentage Editing', () => {
    test(`${tags.crud} edit allocation percentage inline`, async ({ authenticatedPage, testHelpers }) => {
      const person = bulk.people[0].name;
      const row = rowFor(authenticatedPage, person).first();
      await expect(row).toBeVisible();
      const input = row.locator('input[type="number"]');
      const original = await input.inputValue();
      const target = original === '75' ? '76' : '75';

      const put = nextAssignmentPut(authenticatedPage);
      await input.click();
      await input.fill(target);
      await input.press('Enter'); // Enter → blur → PUT (the page's commit gesture)
      const response = await put;
      expect(response.status(), `PUT ${response.url()} must succeed`).toBe(200);

      await expect(input).toHaveValue(target);

      // Persistence: reload, re-isolate the project, find the same person's row
      await authenticatedPage.reload();
      await testHelpers.waitForDataTable();
      await filterToProject(authenticatedPage, bulk.projects[0].id);
      await expect(rowFor(authenticatedPage, person).first().locator('input[type="number"]')).toHaveValue(target);
    });

    test(`${tags.crud} validate allocation percentage range`, async ({ authenticatedPage }) => {
      // Over 100 is INTENTIONALLY permitted (over-allocated people are the
      // dashboard's alert signal); the contract is accept-and-surface up to 200.
      const person = bulk.people[0].name;
      const row = rowFor(authenticatedPage, person).first();
      const input = row.locator('input[type="number"]');

      const put = nextAssignmentPut(authenticatedPage);
      await input.click();
      await input.fill('150');
      await input.press('Enter');
      expect((await put).status()).toBe(200);

      await expect(input).toHaveValue('150');
      // The surfaced signal: the over-100 warning icon in the allocation cell
      await expect(row.locator('.allocation-cell svg').first()).toBeVisible();
    });

    test(`${tags.crud} handle fractional allocations`, async ({ authenticatedPage }) => {
      // The server accepts any finite number in (0, 200]; the input keeps the
      // fraction — nothing rounds silently.
      const person = bulk.people[1].name;
      const row = rowFor(authenticatedPage, person).first();
      const input = row.locator('input[type="number"]');

      const put = nextAssignmentPut(authenticatedPage);
      await input.click();
      await input.fill('33.33');
      await input.press('Enter');
      expect((await put).status()).toBe(200);

      await expect(input).toHaveValue('33.33');
      expect(parseFloat(await input.inputValue())).toBeCloseTo(33.33, 2);
    });
  });

  test.describe('Notes Editing', () => {
    test(`${tags.crud} edit notes inline`, async ({ authenticatedPage, testHelpers }) => {
      const person = bulk.people[1].name;
      const row = rowFor(authenticatedPage, person).first();
      const notesInput = row.locator('input[type="text"]').first();
      await expect(notesInput).toBeVisible();
      const notes = `inline notes ${testContext.prefix}`;

      const put = nextAssignmentPut(authenticatedPage);
      await notesInput.click();
      await notesInput.fill(notes);
      await notesInput.press('Enter');
      expect((await put).status()).toBe(200);

      await expect(notesInput).toHaveValue(notes);

      await authenticatedPage.reload();
      await testHelpers.waitForDataTable();
      await filterToProject(authenticatedPage, bulk.projects[0].id);
      await expect(rowFor(authenticatedPage, person).first().locator('input[type="text"]').first()).toHaveValue(notes);
    });

    test(`${tags.crud} handle special characters in notes`, async ({ authenticatedPage }) => {
      const person = bulk.people[0].name;
      const notesInput = rowFor(authenticatedPage, person).first().locator('input[type="text"]').first();
      const specialChars = `Special chars: & "quotes" 'apostrophes' émojis 🎉 ${testContext.prefix}`;

      const put = nextAssignmentPut(authenticatedPage);
      await notesInput.click();
      await notesInput.fill(specialChars);
      await notesInput.press('Enter');
      expect((await put).status()).toBe(200);

      await expect(notesInput).toHaveValue(specialChars);
    });
  });

  test.describe('Edit Controls', () => {
    test(`${tags.crud} cancel edit with Escape key`, async ({ authenticatedPage }) => {
      const person = bulk.people[0].name;
      const row = rowFor(authenticatedPage, person).first();
      const input = row.locator('input[type="number"]');
      const original = await input.inputValue();
      const typed = original === '99' ? '98' : '99';

      // Escape must cancel without any write leaving the page
      const writes: string[] = [];
      authenticatedPage.on('request', (request) => {
        if (request.method() === 'PUT' && /\/api\/assignments\/[^/]+$/.test(new URL(request.url()).pathname)) {
          writes.push(request.url());
        }
      });

      await input.click();
      await input.fill(typed);
      await input.press('Escape');

      await expect(input).toHaveValue(original);
      await authenticatedPage.waitForTimeout(800);
      expect(writes, 'Escape cancels the edit; no PUT may leave the page').toHaveLength(0);
    });

    test(`${tags.crud} handle blur event to save changes`, async ({ authenticatedPage }) => {
      const person = bulk.people[1].name;
      const row = rowFor(authenticatedPage, person).first();
      const input = row.locator('input[type="number"]');
      await expect(row).toBeVisible();

      const put = nextAssignmentPut(authenticatedPage);
      await input.click();
      await input.fill('80');
      await input.press('Tab'); // move focus away — blur is the commit gesture
      expect((await put).status()).toBe(200);

      await expect(input).toHaveValue('80');
    });

    test(`${tags.ui} show visual feedback during edit`, async ({ authenticatedPage }) => {
      const person = bulk.people[0].name;
      const input = rowFor(authenticatedPage, person).first().locator('input[type="number"]');
      await input.click();
      await expect(input).toBeFocused();
      const inputStyles = await input.evaluate(el => {
        const styles = window.getComputedStyle(el);
        return {
          borderColor: styles.borderColor,
          outline: styles.outline,
          boxShadow: styles.boxShadow,
          background: styles.background
        };
      });
      // The page styles the focused editor (tinted background on focus)
      expect(inputStyles.background).not.toBe('transparent');
    });
  });

  test.describe('Concurrent Operations', () => {
    test(`${tags.crud} handle concurrent edits properly`, async ({ authenticatedPage }) => {
      const rowA = rowFor(authenticatedPage, bulk.people[0].name).first();
      const rowB = rowFor(authenticatedPage, bulk.people[1].name).first();
      const inputA = rowA.locator('input[type="number"]');
      const inputB = rowB.locator('input[type="number"]');
      await expect(rowA).toBeVisible();
      await expect(rowB).toBeVisible();

      // Edit A, then focus B: the blur commits A before B is edited
      const putA = nextAssignmentPut(authenticatedPage);
      await inputA.click();
      await inputA.fill('60');
      await inputB.click();
      expect((await putA).status()).toBe(200);
      await expect(inputA).toHaveValue('60');

      const putB = nextAssignmentPut(authenticatedPage);
      await inputB.fill('40');
      await inputB.press('Enter');
      expect((await putB).status()).toBe(200);
      await expect(inputB).toHaveValue('40');
    });

    test(`${tags.crud} maintain table sorting after inline edit`, async ({ authenticatedPage }) => {
      // Row identity/order by everything EXCEPT the edited allocation cell
      const signature = async () => {
        const rows = authenticatedPage.locator('tbody tr');
        const out: string[] = [];
        for (let i = 0; i < await rows.count(); i++) {
          const cells = await rows.nth(i).locator('td:not(:has(input[type="number"]))').allInnerTexts();
          out.push(cells.join('¶'));
        }
        return out;
      };

      const before = await signature();
      const input = rowFor(authenticatedPage, bulk.people[0].name).first().locator('input[type="number"]');

      const put = nextAssignmentPut(authenticatedPage);
      await input.click();
      await input.fill('90');
      await input.press('Enter');
      expect((await put).status()).toBe(200);
      await authenticatedPage.waitForTimeout(500); // let the refetch re-render

      expect(await signature()).toEqual(before);
    });
  });

  test.describe('Accessibility', () => {
    test(`${tags.accessibility} keyboard navigation through editable fields`, async ({ authenticatedPage }) => {
      const editableInputs = authenticatedPage.locator('tbody tr td input[type="number"], tbody tr td input[type="text"], tbody tr td textarea');
      const inputCount = await editableInputs.count();
      expect(inputCount, 'the isolated rows expose editable fields').toBeGreaterThanOrEqual(2);

      await editableInputs.first().click();
      await authenticatedPage.keyboard.press('Tab');
      const focusedTagName = await authenticatedPage.locator(':focus').evaluate(el => el.tagName.toLowerCase());
      expect(['input', 'textarea', 'button', 'a']).toContain(focusedTagName);
    });
  });
});
