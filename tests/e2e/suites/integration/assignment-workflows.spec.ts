/**
 * Assignment Integration Workflows Test Suite
 * Tests complex assignment workflows that span multiple features and pages
 */
import type { APIRequestContext, Page } from '@playwright/test';
import { test, expect, tags } from '../../fixtures';

type SharedRow = { id: string; allocation: number };

/** Read one assignment through the API: the restore target must not depend on UI state. */
async function readAssignment(apiContext: APIRequestContext, id: string) {
  const response = await apiContext.get(`/api/assignments/${id}`);
  const body = await response.json();
  return (body.data ?? body) as { id: string; allocation_percentage?: number };
}

/**
 * Put a shared seed row back and prove it. An unverified restore silently leaves
 * the mutated value behind for the retry and for every other worker in the run.
 */
async function restoreAllocation(apiContext: APIRequestContext, { id, allocation }: SharedRow) {
  const put = await apiContext.put(`/api/assignments/${id}`, { data: { allocation_percentage: allocation } });
  if (!put.ok()) throw new Error(`restore of assignment ${id} failed: PUT ${put.status()}`);
  const current = await readAssignment(apiContext, id);
  if (current.allocation_percentage !== allocation) {
    throw new Error(
      `restore of assignment ${id} not applied: allocation_percentage=${current.allocation_percentage}, expected ${allocation}`,
    );
  }
}

/**
 * Run `body` against a shared seed row and restore the row afterwards, whether
 * the body passed or failed. A failed restore is surfaced even when the body
 * already failed, so neither failure hides the other.
 */
async function withRestoredRow<T>(apiContext: APIRequestContext, row: SharedRow, body: () => Promise<T>): Promise<T> {
  let outcome: { ok: true; value: T } | { ok: false; error: unknown };
  try {
    outcome = { ok: true, value: await body() };
  } catch (error) {
    outcome = { ok: false, error };
  }
  try {
    await restoreAllocation(apiContext, row);
  } catch (restoreError) {
    if (outcome.ok) throw restoreError;
    const cause = outcome.error instanceof Error ? outcome.error.message : String(outcome.error);
    const effect = restoreError instanceof Error ? restoreError.message : String(restoreError);
    throw new Error(`${cause}\n…and the shared row was left mutated: ${effect}`);
  }
  if (!outcome.ok) throw outcome.error;
  return outcome.value;
}

/** The workbench row whose inline edit the tests drive, read before anything is touched. */
async function firstEditableRow(page: Page, apiContext: APIRequestContext): Promise<SharedRow> {
  const id = await page
    .locator('.person-workload-page tr[data-assignment-id]:has(.pw-row-actions)')
    .first()
    .getAttribute('data-assignment-id');
  if (!id) throw new Error('No workbench row with inline actions');
  const stored = await readAssignment(apiContext, id);
  if (typeof stored.allocation_percentage !== 'number') {
    throw new Error(`Assignment ${id} has no allocation_percentage to restore to`);
  }
  return { id, allocation: stored.allocation_percentage };
}
test.describe('Assignment Integration Workflows', () => {
  test.describe('Complete Assignment Lifecycle', () => {
    test(`${tags.integration} complete assignment workflow from project to person`, async ({ 
      authenticatedPage, 
      testHelpers 
    }) => {
      // Start from projects page
      await testHelpers.navigateTo('/projects');
      await testHelpers.waitForDataTable();
      // Projects page is the requirements board (no tbody) — rows are
      // div.requirements-row with span columns; the name is the first span
      const projectName = await authenticatedPage
        .locator('.requirements-row')
        .first()
        .locator('span')
        .first()
        .textContent();
      console.log(`Starting with project: ${projectName}`);
      // Navigate to people page
      await testHelpers.navigateTo('/people');
      await testHelpers.waitForDataTable();
      // Find a person with availability
      const availablePerson = await authenticatedPage.locator('tbody tr').filter({
        has: authenticatedPage.locator('td:nth-child(5)').filter({ hasText: /[0-7]\d%/ })
      }).first();
      // A no-data seed must report skipped, not passed (debt-8).
      test.skip(
        (await availablePerson.count()) === 0,
        'No person with available capacity in the e2e seed — the cross-page entry cannot be exercised',
      );
      const personName = await availablePerson.locator('td:first-child').textContent();
      console.log(`Assigning to: ${personName}`);
      // Navigate to person details; Add Assignment now routes to the person
      // workbench (the SmartAssignmentModal this test drove has no
      // production entry any more). Creation mechanics through the task
      // picker are covered by person-workload.spec.ts (§18); this test pins
      // the cross-page entry contract.
      await availablePerson.click();
      await authenticatedPage.waitForSelector('text=Workload Insights', { timeout: 10000 });
      await authenticatedPage.getByRole('button', { name: /add assignment/i }).click();
      await authenticatedPage.waitForURL(/\/people\/[^/]+\/workload/, { timeout: 10000 });
      await expect(authenticatedPage.locator('.person-workload-page')).toBeVisible({ timeout: 10000 });
      await authenticatedPage.getByTestId('pw-add-assignment').click();
      const dialog = authenticatedPage.getByRole('dialog');
      await expect(dialog).toBeVisible();
      await expect(dialog.getByTestId('pw-task-board')).toBeVisible({ timeout: 15000 });
      await authenticatedPage.keyboard.press('Escape');
    });
  });
  test.describe('Utilization Impact', () => {
    test(`${tags.integration} assignment updates reflect in utilization metrics`, async ({
      authenticatedPage,
      testHelpers,
      apiContext
    }) => {
      // Inline allocation edit on the workbench moves the person's total.
      // Target a person WITH assignment rows (a 0-3x% person often has none).
      await testHelpers.navigateTo('/people');
      await testHelpers.waitForDataTable();
      const personWithWork = authenticatedPage.locator('tbody tr').filter({
        has: authenticatedPage.locator('td:nth-child(4):not(:has-text("0"))')
      }).first();
      test.skip(
        (await personWithWork.count()) === 0,
        'No person with assignments in the e2e seed — the utilization total cannot be exercised',
      );
      await personWithWork.click();
      await authenticatedPage.waitForSelector('text=Workload Insights', { timeout: 10000 });
      await authenticatedPage.getByRole('button', { name: /add assignment/i }).click();
      await authenticatedPage.waitForURL(/\/people\/[^/]+\/workload/, { timeout: 10000 });
      await expect(authenticatedPage.locator('.person-workload-page')).toBeVisible({ timeout: 10000 });

      // The restore target is read from the API before the form is touched.
      const row = await firstEditableRow(authenticatedPage, apiContext);
      await withRestoredRow(apiContext, row, async () => {
        const total = authenticatedPage.getByTestId('pw-total');
        await expect(total).toBeVisible({ timeout: 15000 });
        const before = parseInt((await total.textContent()) || '0', 10);

        // Step away from the cap so the write is always a real change.
        const bumped = row.allocation <= 190 ? row.allocation + 10 : row.allocation - 10;
        await authenticatedPage.locator('.pw-row-actions').first().getByRole('button', { name: /edit/i }).click();
        const allocationInput = authenticatedPage.locator('.pw-allocation-input').first();
        await expect(allocationInput).toBeVisible({ timeout: 10000 });
        await allocationInput.fill(String(bumped));
        await authenticatedPage.locator('.pw-row-actions').first().getByRole('button', { name: /save/i }).click();
        await expect(allocationInput).toHaveCount(0, { timeout: 10000 });
        // The total must move the same way the allocation did.
        const readTotal = async () => parseInt((await total.textContent()) || '0', 10);
        if (bumped > row.allocation) {
          await expect.poll(readTotal, { timeout: 15000 }).toBeGreaterThan(before);
        } else {
          await expect.poll(readTotal, { timeout: 15000 }).toBeLessThan(before);
        }
      });
    });
  });
  test.describe('Phase Timeline Integration', () => {
    test(`${tags.integration} phase-linked assignments expose their dates on the person details page`, async ({ 
      authenticatedPage, 
      testHelpers 
    }) => {
      // This test verifies that phase-linked assignments update when phase dates change
      await testHelpers.navigateTo('/people');
      await testHelpers.waitForDataTable();
      // Find person with phase-linked assignments
      const personWithAssignments = authenticatedPage.locator('tbody tr').filter({
        has: authenticatedPage.locator('td:nth-child(4):not(:has-text("0"))')
      }).first();
      test.skip(
        (await personWithAssignments.count()) === 0,
        'No person with assignments in the e2e seed — phase-linked rows cannot be exercised',
      );
      // Action-column densification (7c9e761) removed the per-row View button;
      // rows navigate on click since.
      await personWithAssignments.click();
      await authenticatedPage.waitForSelector('text=Workload Insights', { timeout: 10000 });
      // Look for phase indicators in assignments
      const phaseAssignments = authenticatedPage.locator('table').filter({
        has: authenticatedPage.locator('th:has-text("Project")')
      }).locator('tbody tr').filter({
        has: authenticatedPage.locator('text=/Phase|Design|Development|Testing/')
      });
      const phaseAssignmentCount = await phaseAssignments.count();
      test.skip(
        phaseAssignmentCount === 0,
        'No phase-linked assignments in the e2e seed — the phase date rendering cannot be exercised',
      );
      console.log(`Found ${phaseAssignmentCount} phase-linked assignments`);
      // Note the current dates
      const dateElements = phaseAssignments.first().locator('text=/\\d{1,2}\\/\\d{1,2}\\/\\d{4}/');
      const initialDates = await dateElements.allTextContents();
      console.log('Initial phase dates:', initialDates);
      expect(initialDates.length, 'a phase-linked assignment row must show a date').toBeGreaterThan(0);
    });
  });
  test.describe('Overallocation Prevention', () => {
    test(`${tags.integration} assignment conflicts prevent overallocation`, async ({
      authenticatedPage,
      testHelpers,
      apiContext
    }) => {
      // Premise inverted to the shipped design: over-allocation is ALLOWED
      // and SURFACED (the People insights / dashboard alert is the intended
      // signal), not blocked. Inline-edit one allocation to the max and
      // verify the over state becomes visible.
      await testHelpers.navigateTo('/people');
      await testHelpers.waitForDataTable();
      const personWithWork = authenticatedPage.locator('tbody tr').filter({
        has: authenticatedPage.locator('td:nth-child(4):not(:has-text("0"))')
      }).first();
      test.skip(
        (await personWithWork.count()) === 0,
        'No person with assignments in the e2e seed — overallocation cannot be exercised',
      );
      await personWithWork.click();
      await authenticatedPage.waitForSelector('text=Workload Insights', { timeout: 10000 });
      await authenticatedPage.getByRole('button', { name: /add assignment/i }).click();
      await authenticatedPage.waitForURL(/\/people\/[^/]+\/workload/, { timeout: 10000 });

      const row = await firstEditableRow(authenticatedPage, apiContext);
      await withRestoredRow(apiContext, row, async () => {
        const total = authenticatedPage.getByTestId('pw-total');
        await expect(total).toBeVisible({ timeout: 15000 });

        await authenticatedPage.locator('.pw-row-actions').first().getByRole('button', { name: /edit/i }).click();
        const allocationInput = authenticatedPage.locator('.pw-allocation-input').first();
        await expect(allocationInput).toBeVisible({ timeout: 10000 });
        await allocationInput.fill('200');
        await authenticatedPage.locator('.pw-row-actions').first().getByRole('button', { name: /save/i }).click();
        await expect(allocationInput).toHaveCount(0, { timeout: 10000 });
        await expect.poll(async () => parseInt((await total.textContent()) || '0', 10), { timeout: 15000 })
          .toBeGreaterThan(100);

        // The surfaced signal: People page over-allocated insight is live
        await testHelpers.navigateTo('/people');
        await testHelpers.waitForDataTable();
        await expect(authenticatedPage.locator('.insight-item.text-danger').first()).toBeVisible({ timeout: 10000 });
      });
    });
  });
  test.describe('Cross-Page Consistency', () => {
    test(`${tags.integration} assignment history and audit trail`, async ({
      authenticatedPage,
      testHelpers,
      apiContext
    }) => {
      // An assignment UPDATE must land in the audit trail bound to THIS row,
      // THIS action and THIS value. "The ledger shows some UPDATE row" was
      // already true before the write and stayed true with the audit write
      // removed, so it proved nothing about this operation.
      const assignmentsBody = await (await apiContext.get('/api/assignments?limit=10')).json();
      const assignment = (assignmentsBody.data || [])[0];
      test.skip(!assignment, 'No assignments in e2e database');
      const original: number = assignment.allocation_percentage ?? 50;
      const bumped = original >= 200 ? original - 1 : original + 1;
      // Scenario rows carry an `spa-` prefix in the API; the audit trail records the bare row id.
      const recordId = String(assignment.id).replace(/^spa-/, '');

      await withRestoredRow(apiContext, { id: assignment.id, allocation: original }, async () => {
        const update = await apiContext.put(`/api/assignments/${assignment.id}`, {
          data: { allocation_percentage: bumped },
        });
        expect(update.ok(), `PUT /api/assignments/${assignment.id} answered ${update.status()}`).toBeTruthy();

        // The audit write is asynchronous — poll for this row's UPDATE entry.
        const carriesUpdate = async () => {
          const search = await apiContext.get(`/api/audit/search?recordId=${recordId}&action=UPDATE&limit=50`);
          const body = await search.json();
          type Entry = { record_id?: string; table_name?: string; new_values?: { allocation_percentage?: number } | null };
          return ((body.data ?? []) as Entry[]).some(
            (entry) =>
              entry.record_id === recordId &&
              String(entry.table_name ?? '').includes('assignment') &&
              entry.new_values?.allocation_percentage === bumped,
          );
        };
        await expect.poll(carriesUpdate, { timeout: 5000 }).toBe(true);

        // The ledger page shows that same entry: filter by record id, then read
        // the action, the changed field and the new value off the row itself.
        await testHelpers.navigateTo('/audit-log');
        await authenticatedPage.locator('.audit-stats').first().waitFor({ timeout: 15000 });
        const filtered = authenticatedPage.waitForResponse(
          (response) => response.url().includes('/api/audit/search') && response.url().includes(`recordId=${recordId}`),
        );
        await authenticatedPage.getByPlaceholder('Record ID').fill(recordId);
        await filtered;
        const row = authenticatedPage.locator('tbody tr').first();
        await expect(row).toBeVisible({ timeout: 15000 });
        await expect(row).toContainText('UPDATE');
        await expect(row).toContainText('allocation_percentage');
        await row.getByRole('button', { name: 'Details' }).click();
        const newValues = authenticatedPage.locator('.audit-details .audit-values', { hasText: 'New Values' }).locator('pre');
        await expect(newValues).toContainText(`"allocation_percentage": ${bumped}`);
      });
    });
    test(`${tags.integration} cross-page assignment consistency`, async ({
      authenticatedPage,
      testHelpers,
      apiContext
    }) => {
      // Verify assignments show consistently across different views
      await testHelpers.navigateTo('/people');
      await testHelpers.waitForDataTable();
      // People table columns: Name / Role / Type / Location / Availability /
      // Hours / Workload / Quick Actions — there is NO assignment-count
      // column, so the source of truth is the API
      const personRow = authenticatedPage.locator('tbody tr').first();
      const personName = await personRow.locator('td:first-child').textContent();
      console.log(`Checking assignment consistency for: ${personName}`);

      const peopleBody = await (await apiContext.get('/api/people')).json();
      const person = (peopleBody.data || []).find((p: any) => p.name === personName);
      test.skip(
        !person,
        `Person "${personName}" from the first people row is not in the API response — nothing to compare`,
      );
      const assignmentsBody = await (await apiContext.get('/api/assignments')).json();
      const apiAssignments = (assignmentsBody.data || []).filter(
        (a: any) => a.person_id === person!.id
      );
      // 0 vs 0 would pass without observing anything: require real data first.
      expect(
        apiAssignments.length,
        `the first people row ("${personName}") must have assignments for a consistency check`,
      ).toBeGreaterThan(0);

      // Navigate to person details
      await personRow.click();
      await authenticatedPage.waitForSelector('text=Workload Insights', { timeout: 10000 });
      // Count assignments on detail page
      const detailAssignments = await authenticatedPage.locator('table').filter({
        has: authenticatedPage.locator('th:has-text("Project")')
      }).locator('tbody tr').count();
      console.log(`Detail page shows ${detailAssignments} assignments (API: ${apiAssignments.length})`);
      // Counts should match
      expect(detailAssignments).toBe(apiAssignments.length);
    });
  });
});