/**
 * Utilization Report Assignment Workflow Test Suite
 * Tests both Add Projects and Reduce Load modals from the Utilization report tab.
 * Uses isolated per-test data contexts so parallel E2E runs never interfere.
 */
import { test, expect, tags } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';

async function openUtilizationTab(authenticatedPage: any, testHelpers: any) {
  await testHelpers.navigateTo('/reports');
  const utilizationTab = authenticatedPage.locator('[role="tab"]:has-text("Utilization")').first();
  await utilizationTab.click();
  await expect(
    authenticatedPage.locator('.chart-container').filter({
      has: authenticatedPage.getByRole('heading', { name: 'Utilization by Person' })
    })
  ).toBeVisible({ timeout: 15000 });
}

test.describe('Utilization Report Assignment Workflow', () => {
  let testContext: TestDataContext;
  let testData: any;

  test.beforeEach(async ({ testDataHelpers }) => {
    const suffix = `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;
    testContext = testDataHelpers.createTestContext(`utilwf-${suffix}`);
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 3,
      people: 2,
      assignments: 0
    });
  });

  test.afterEach(async ({ testDataHelpers }) => {
    await testDataHelpers.cleanupTestContext(testContext);
  });

  test(`${tags.integration} ${tags.reports} create assignment via Add Projects modal from utilization report`, async ({
    authenticatedPage,
    testHelpers
  }) => {
    const targetPerson = testData.people[0];
    const targetProject = testData.projects[0];

    await openUtilizationTab(authenticatedPage, testHelpers);

    const personRow = authenticatedPage.locator('table tbody tr').filter({
      has: authenticatedPage.locator('td', { hasText: targetPerson.name })
    }).first();
    await expect(personRow).toBeVisible({ timeout: 15000 });
    await expect(personRow).toContainText('0%');

    const addProjectsButton = personRow.getByRole('button', { name: /Add Projects/i });
    await expect(addProjectsButton).toBeVisible();
    await addProjectsButton.click();

    const dialog = authenticatedPage.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByRole('heading', { name: new RegExp(`Add Projects:\\s*${targetPerson.name}`) })).toBeVisible();

    // Set allocation to 40% and filter to our isolated test project
    const allocationInput = dialog.getByLabel('Allocation (%)');
    await allocationInput.fill('40');
    await expect(dialog.getByText('Projected total: 40%')).toBeVisible();

    const searchInput = dialog.getByPlaceholder(/Search projects/i);
    await searchInput.fill(targetProject.name);

    const projectRow = dialog.locator('.util-modal-row').filter({ hasText: targetProject.name }).first();
    await expect(projectRow).toBeVisible({ timeout: 10000 });

    const createResponsePromise = authenticatedPage.waitForResponse(
      (res) => res.url().includes('/api/assignments') && res.request().method() === 'POST',
      { timeout: 15000 }
    );
    await projectRow.getByRole('button', { name: /^Assign$/ }).click();
    const createResponse = await createResponsePromise;
    expect([200, 201]).toContain(createResponse.status());

    const createdPayload = await createResponse.json();
    const createdId = createdPayload?.data?.id ?? createdPayload?.id;
    if (createdId) {
      testContext.createdIds.assignments.push(createdId);
    }

    // Modal stays open for consecutive assignments, updates live banner & chip, then closes cleanly
    await expect(dialog.getByText(/Current utilization is 40%/)).toBeVisible({ timeout: 15000 });
    await expect(projectRow.getByText('Assigned 40%')).toBeVisible({ timeout: 15000 });

    await dialog.locator('.dialog-footer').getByRole('button', { name: /^Close$/ }).click();
    await expect(dialog).not.toBeVisible({ timeout: 10000 });
    await expect(personRow).toContainText('40%', { timeout: 15000 });
  });

  test(`${tags.reports} reduce overallocated person via Reduce Load modal from utilization report`, async ({
    authenticatedPage,
    testHelpers,
    apiContext
  }) => {
    const targetPerson = testData.people[1];
    const projectA = testData.projects[0];
    const projectB = testData.projects[1];

    // Fetch current roles and assign two overlapping 70% allocations (140% total)
    const rolesRes = await apiContext.get('/api/roles');
    expect(rolesRes.ok()).toBeTruthy();
    const rolesJson = await rolesRes.json();
    const roleList = rolesJson.data ?? rolesJson;
    const roleId = targetPerson.primary_role_id || roleList[0]?.id;
    expect(roleId).toBeTruthy();

    const now = new Date();
    const startDate = new Date(now.getFullYear(), now.getMonth(), 1).toISOString().split('T')[0];
    const endDate = new Date(now.getFullYear(), now.getMonth() + 3, 0).toISOString().split('T')[0];

    for (const proj of [projectA, projectB]) {
      const res = await apiContext.post('/api/assignments', {
        data: {
          person_id: targetPerson.id,
          project_id: proj.id,
          role_id: roleId,
          allocation_percentage: 70,
          assignment_date_mode: 'fixed',
          start_date: startDate,
          end_date: endDate
        }
      });
      expect([200, 201]).toContain(res.status());
      const body = await res.json();
      const id = body?.data?.id ?? body?.id;
      if (id) testContext.createdIds.assignments.push(id);
    }

    await openUtilizationTab(authenticatedPage, testHelpers);

    const personRow = authenticatedPage.locator('table tbody tr').filter({
      has: authenticatedPage.locator('td', { hasText: targetPerson.name })
    }).first();
    await expect(personRow).toBeVisible({ timeout: 15000 });
    await expect(personRow).toContainText('140%');

    const reduceButton = personRow.getByRole('button', { name: /Reduce Load/i });
    await expect(reduceButton).toBeVisible();
    await reduceButton.click();

    const dialog = authenticatedPage.getByRole('dialog');
    await expect(dialog).toBeVisible({ timeout: 10000 });
    await expect(dialog.getByRole('heading', { name: new RegExp(`Reduce Load:\\s*${targetPerson.name}`) })).toBeVisible();

    // 1. Reduce projectA from 70% to 40%
    const rowA = dialog.locator('.util-modal-row').filter({ hasText: projectA.name }).first();
    await expect(rowA).toBeVisible({ timeout: 10000 });
    await rowA.locator('input[type="number"]').fill('40');
    await expect(rowA.getByText('After change: 110%')).toBeVisible();

    const updatePromise = authenticatedPage.waitForResponse(
      (res) => res.url().includes('/api/assignments/') && res.request().method() === 'PUT',
      { timeout: 15000 }
    );
    await rowA.getByRole('button', { name: /^Save$/ }).click();
    const updateRes = await updatePromise;
    expect(updateRes.status()).toBe(200);
    await expect(dialog.getByText(/Allocated at 110%/)).toBeVisible({ timeout: 15000 });

    // 2. Remove projectB via two-step confirm
    const rowB = dialog.locator('.util-modal-row').filter({ hasText: projectB.name }).first();
    await expect(rowB).toBeVisible();
    await rowB.getByRole('button', { name: /^Remove$/ }).click();
    await expect(rowB.getByRole('button', { name: /^Confirm Remove$/ })).toBeVisible();

    const deletePromise = authenticatedPage.waitForResponse(
      (res) => res.url().includes('/api/assignments/') && res.request().method() === 'DELETE',
      { timeout: 15000 }
    );
    await rowB.getByRole('button', { name: /^Confirm Remove$/ }).click();
    const deleteRes = await deletePromise;
    expect(deleteRes.status()).toBe(200);

    await expect(dialog.getByText(/Current utilization is 40%/)).toBeVisible({ timeout: 15000 });

    // Close modal and verify table row shows 40%
    await dialog.locator('.dialog-footer').getByRole('button', { name: /^Close$/ }).click();
    await expect(dialog).not.toBeVisible({ timeout: 10000 });
    await expect(personRow).toContainText('40%', { timeout: 15000 });
  });
});
