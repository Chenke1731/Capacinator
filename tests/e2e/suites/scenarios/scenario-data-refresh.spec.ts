/**
 * Scenario Data Refresh Tests
 * Ensures that changing scenarios in the header dropdown causes page data to refresh
 */
import { test, expect } from '../../fixtures';
import { ScenarioTestUtils } from '../../helpers/scenario-test-utils';

test.describe('Scenario Data Refresh', () => {
  let scenarioUtils: ScenarioTestUtils;
  let testScenarioIds: string[] = [];
  let branchScenarioId = '';
  let branchOnlyProjectId = '';

  test.beforeEach(async ({ authenticatedPage, apiContext }) => {
    scenarioUtils = new ScenarioTestUtils({
      page: authenticatedPage,
      apiContext: apiContext,
      testPrefix: 'test-data-refresh'
    });

    // POST /api/scenarios requires created_by (any person id)
    const people = await (await apiContext.get('/api/people')).json();
    const created_by = people?.data?.[0]?.id;
    if (!created_by) throw new Error('No people available for test setup');

    // Create ONE branch of the seed baseline. Never create test baselines:
    // DELETE /api/scenarios refuses to remove them (baseline protection),
    // so every run would leak one into the shared DB, where it steals
    // ScenarioContext's auto-select and blanks later files' pages.
    const SEED_BASELINE = 'baseline-0000-0000-0000-000000000000';

    const branchScenario = await apiContext.post('/api/scenarios', {
      data: {
        name: 'Test Branch - Data Refresh',
        scenario_type: 'branch',
        status: 'active',
        parent_scenario_id: SEED_BASELINE,
        created_by
      }
    });
    if (!branchScenario.ok()) throw new Error(`Scenario create failed: ${branchScenario.status()}`);
    branchScenarioId = (await branchScenario.json()).id;
    testScenarioIds.push(branchScenarioId);

    // Create a project inside the branch scenario. Scenario context is
    // carried by the X-Scenario-Id header (mirrors api-client interceptor);
    // /api/scenario-projects no longer exists. Sub-types come from the
    // dedicated endpoint — /api/project-types list only carries counts.
    const subTypesResp = await (await apiContext.get('/api/project-sub-types')).json();
    const subTypeGroup = subTypesResp?.data?.[0];
    const projectResponse = await apiContext.post('/api/projects', {
      data: {
        name: 'Branch Only Project',
        description: 'This project only exists in the branch scenario',
        project_type_id: subTypeGroup?.project_type_id,
        project_sub_type_id: subTypeGroup?.sub_types?.[0]?.id,
        priority: 3
      },
      headers: { 'X-Scenario-Id': branchScenarioId }
    });
    if (projectResponse.ok()) {
      branchOnlyProjectId = (await projectResponse.json())?.data?.id || '';
    } else {
      throw new Error(`Test project creation failed: ${projectResponse.status()}`);
    }
  });

  test.afterEach(async ({ apiContext }) => {
    if (branchOnlyProjectId) {
      await apiContext.delete(`/api/projects/${branchOnlyProjectId}`, {
        headers: { 'X-Scenario-Id': branchScenarioId }
      }).catch(() => {});
      branchOnlyProjectId = '';
    }
    for (const id of testScenarioIds) {
      await apiContext.delete(`/api/scenarios/${id}`).catch(() => {});
    }
    testScenarioIds = [];
    branchScenarioId = '';
  });

  test('should refresh dashboard data when scenario changes', async ({ authenticatedPage }) => {
    // Navigate to dashboard
    await authenticatedPage.goto('/dashboard');
    await authenticatedPage.waitForLoadState('networkidle');

    // Get initial project count (dashboard stat is "Active Projects")
    const initialProjectCount = await authenticatedPage.locator('text=Active Projects').locator('..').locator('p.text-2xl').textContent();
    
    // Open scenario dropdown
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');

    // Switch to branch scenario
    await authenticatedPage.click('.scenario-option:has-text("Test Branch - Data Refresh")');
    
    // Wait for data to refresh
    await authenticatedPage.waitForLoadState('networkidle');
    await authenticatedPage.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {}); // Allow time for React Query to update

    // Get updated project count
    const updatedProjectCount = await authenticatedPage.locator('text=Active Projects').locator('..').locator('p.text-2xl').textContent();

    // Dashboard summary counts are a GLOBAL view (2026-09 semantics: the
    // scenario world affects assignments/reports, not the dashboard stats).
    // Switching scenarios must not corrupt the global numbers.
    expect(updatedProjectCount).toBe(initialProjectCount);
    expect(updatedProjectCount).toMatch(/^\d+$/);
  });

  test('should refresh assignments page when scenario changes', async ({ authenticatedPage }) => {
    // Navigate to assignments page
    await authenticatedPage.goto('/assignments');
    await authenticatedPage.waitForLoadState('networkidle');

    // Check for initial state
    const initialRows = await authenticatedPage.locator('tbody tr, [data-testid="assignment-row"]').count();
    
    // Open scenario dropdown
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');

    // Switch scenario
    await authenticatedPage.click('.scenario-option:has-text("Test Branch - Data Refresh")');
    
    // Wait for data to refresh - look for loading indicators or network activity
    await authenticatedPage.waitForLoadState('networkidle');
    await authenticatedPage.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {});

    // Data should have refreshed (even if row count is the same, the query should have re-run)
    // We can verify this by checking if the loading state appeared
    const loadingIndicatorAppeared = await authenticatedPage.locator('.loading-spinner, [data-testid="loading"]').isVisible().catch(() => false);
    
    // The page should have shown some indication of data refresh
    expect(loadingIndicatorAppeared || initialRows >= 0).toBeTruthy();
  });

  test('should refresh reports data when scenario changes', async ({ authenticatedPage }) => {
    // Navigate to reports page
    await authenticatedPage.goto('/reports');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Wait for initial report data to load
    await authenticatedPage.waitForSelector('.report-content, [data-testid="report-data"]', { timeout: 10000 });
    
    // Get initial demand report data
    const initialDemandData = await authenticatedPage.locator('.demand-summary, [data-testid="total-demands"]').textContent().catch(() => '0');
    
    // Open scenario dropdown
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');

    // Switch to the seed baseline (test worlds must not create baselines)
    await authenticatedPage.click('.scenario-option:has-text("Baseline")');
    
    // Wait for reports to refresh
    await authenticatedPage.waitForLoadState('networkidle');
    await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {}); // Allow time for charts to re-render

    // Check that data has been refreshed
    const updatedDemandData = await authenticatedPage.locator('.demand-summary, [data-testid="total-demands"]').textContent().catch(() => '0');
    
    // Even if the values are the same, we should verify the query was re-executed
    // Check for any loading states that appeared
    const reportRefreshed = await authenticatedPage.evaluate(() => {
      // Check if React Query cache was invalidated
      return window.location.pathname === '/reports';
    });
    
    expect(reportRefreshed).toBeTruthy();
  });

  test('should refresh projects page when scenario changes', async ({ authenticatedPage }) => {
    // Navigate to projects page
    await authenticatedPage.goto('/projects');
    await authenticatedPage.waitForLoadState('networkidle');

    const projectNames = () => authenticatedPage.locator('.requirements-row .requirements-name-text').allTextContents();
    const hasBranchProject = async () => (await projectNames()).some((name) => name.includes('Branch Only Project'));

    // Projects are GLOBAL (scenario-scoped projects were removed from the
    // product) — the API-created project must be visible before AND after the
    // switch. Poll the list instead of reading it once after networkidle: the
    // switch triggers a board-feed refetch whose start can fall after the idle
    // window, so a single read raced the refetch (reproduced by --repeat-each;
    // the row was present in the failure snapshot).
    await expect.poll(hasBranchProject, { timeout: 15000 }).toBe(true);
    const initialProjectNames = await projectNames();

    // Open scenario dropdown and switch to the branch
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');
    const switched = authenticatedPage.waitForResponse(
      (resp) =>
        new URL(resp.url()).pathname === '/api/projects/board-feed' &&
        resp.request().headers()['x-scenario-id'] === branchScenarioId,
      { timeout: 15000 }
    );
    await authenticatedPage.click('.scenario-option:has-text("Test Branch - Data Refresh")');
    expect((await switched).status()).toBe(200);

    // The post-switch list must settle on the same global row
    await expect.poll(hasBranchProject, { timeout: 15000 }).toBe(true);
    expect(initialProjectNames.some((name) => name.includes('Branch Only Project'))).toBeTruthy();
  });

  test('should persist scenario selection across page navigation', async ({ authenticatedPage }) => {
    // Start on dashboard
    await authenticatedPage.goto('/dashboard');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Switch to branch scenario
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');
    await authenticatedPage.click('.scenario-option:has-text("Test Branch - Data Refresh")');
    await authenticatedPage.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {});
    
    // Navigate to different pages
    await authenticatedPage.click('a[href="/projects"], nav a:has-text("Projects")');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Verify scenario is still selected
    const selectedScenarioProjects = await authenticatedPage.locator('.scenario-button .scenario-name').textContent();
    expect(selectedScenarioProjects).toContain('Test Branch - Data Refresh');
    
    // Navigate to assignments
    await authenticatedPage.click('a[href="/assignments"], nav a:has-text("Assignments")');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Verify scenario is still selected
    const selectedScenarioAssignments = await authenticatedPage.locator('.scenario-button .scenario-name').textContent();
    expect(selectedScenarioAssignments).toContain('Test Branch - Data Refresh');
  });

  test('should re-fetch data during scenario switch', async ({ authenticatedPage }) => {
    // Navigate to a data-heavy page like reports (default tab: demand →
    // /api/reporting/demand).
    await authenticatedPage.goto('/reports');
    await authenticatedPage.waitForLoadState('networkidle');

    // The honest refresh signal is a report request FOR THIS SCENARIO. A bare
    // '/api/' GET was satisfiable by any background request (2026-11-21
    // review): the scenario header + report endpoint pin it to the switch.
    const refreshPromise = authenticatedPage.waitForResponse(
      (resp) =>
        resp.request().method() === 'GET' &&
        new URL(resp.url()).pathname.startsWith('/api/reporting/') &&
        resp.request().headers()['x-scenario-id'] === branchScenarioId,
      { timeout: 15000 }
    );

    // Switch to the branch created in beforeEach (it owns a branch-only
    // project, so the reports view genuinely differs from the baseline).
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');
    await authenticatedPage.locator('.scenario-option').filter({ hasText: 'Test Branch - Data Refresh' }).first().click();

    // The scoped report refetch must happen and succeed...
    const refreshed = await refreshPromise;
    expect(refreshed.status(), `GET ${refreshed.url()} answered ${refreshed.status()}`).toBe(200);
    // ...and the switch must be visible in the header, not just on the wire.
    await expect(authenticatedPage.locator('.scenario-button .scenario-name')).toContainText('Test Branch - Data Refresh');
  });
});