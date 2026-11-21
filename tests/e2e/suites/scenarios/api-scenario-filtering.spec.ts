import { test, expect } from '../../fixtures';
import { ScenarioTestUtils, createUniqueTestPrefix, waitForSync } from '../../helpers/scenario-test-utils';
import { TestDataContext } from '../../utils/test-data-helpers';

test.describe('Scenario API Filtering', () => {
  let testContext: TestDataContext;
  let scenarioUtils: ScenarioTestUtils;
  let userId: string;

  test.beforeEach(async ({ authenticatedPage, testDataHelpers, apiContext }) => {
    // Create test context
    const uniquePrefix = createUniqueTestPrefix('apitest');
    testContext = testDataHelpers.createTestContext(uniquePrefix);
    
    // Initialize scenario utils
    scenarioUtils = new ScenarioTestUtils({
      page: authenticatedPage,
      apiContext,
      testPrefix: uniquePrefix
    });

    // Resolve the scenario creator PER TEST (2026-09-27 closure fix):
    // /api/profile does not exist (always 404) and describe-scope userId
    // held the FIRST test's person, deleted by its afterEach — later
    // creates then hit the people FK (the fourth suite with this bug).
    // Anchor to a seed person (person-e2e-*), which lives for the whole run.
    try {
      const peopleResponse = await apiContext.get('/api/people');
      const peopleBody = await peopleResponse.json();
      const people = peopleBody.data || peopleBody;
      userId =
        people?.find((p: any) => String(p.id).startsWith('person-e2e-'))?.id
        || people?.[0]?.id
        || '';
    } catch (error) {
      console.error('Error resolving creator:', error);
    }

    if (!userId) {
      const testUser = await testDataHelpers.createTestUser(testContext);
      userId = testUser.id;
    }
  });

  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up test data
    await scenarioUtils.cleanupScenariosByPrefix(testContext.prefix);
    await testDataHelpers.cleanupTestContext(testContext);
  });

  test('should include scenario ID in API request headers', async ({ authenticatedPage }) => {
    // Set up request interception
    const requestHeaders: Record<string, string> = {};
    
    authenticatedPage.on('request', request => {
      if (request.url().includes('/api/')) {
        const headers = request.headers();
        if (headers['x-scenario-id']) {
          requestHeaders['x-scenario-id'] = headers['x-scenario-id'];
        }
      }
    });

    // Navigate to assignments page
    await authenticatedPage.goto('/assignments');
    await authenticatedPage.waitForLoadState('networkidle');

    // Wait for API calls to complete
    await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});

    // Check that scenario header was included. The auto-selected seed
    // baseline carries the SENTINEL id (baseline-0000-…), not a UUID —
    // a UUID-only regex made this test pass/fail depending on which
    // scenario happened to be current when auth state was captured.
    expect(requestHeaders['x-scenario-id']).toBeDefined();
    expect(requestHeaders['x-scenario-id']).toMatch(
      /^(baseline-0000-0000-0000-000000000000|[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})$/
    );
  });

  test('should filter assignments by selected scenario', async ({ authenticatedPage, apiContext }) => {
    // First, get the baseline scenario assignments
    await authenticatedPage.goto('/assignments');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Count assignments in the table or list
    const baselineAssignments = await authenticatedPage.locator('tbody tr, .assignment-row, .assignment-card').count();
    expect(baselineAssignments, 'baseline must expose assignments before the switch').toBeGreaterThan(0);
    
    // Create a new scenario via API
    const newScenarioName = `${testContext.prefix}-Filter-Test`;
    const createResponse = await apiContext.post('/api/scenarios', {
      data: {
        name: newScenarioName,
        description: 'Testing scenario filtering functionality',
        scenario_type: 'branch',
        status: 'active',
        created_by: userId
      }
    });
    
    expect(createResponse.ok()).toBeTruthy();
    const newScenario = await createResponse.json();
    const newScenarioId = newScenario.id;
    
    // Switch to the new scenario using the header dropdown — reload first:
    // React Query caches the scenario list; API-created scenarios need a
    // fresh page load to appear in the dropdown (same as line 217 fix).
    await authenticatedPage.reload();
    await authenticatedPage.waitForLoadState('networkidle');
    const scenarioSelector = authenticatedPage.locator('.scenario-selector, [data-testid="scenario-selector"]');
    if (await scenarioSelector.isVisible()) {
      await scenarioSelector.click();
      await authenticatedPage.click(`text="${newScenarioName}"`);
      await waitForSync(authenticatedPage);
    } else {
      // If no dropdown, set scenario in context directly
      await authenticatedPage.evaluate((id) => {
        localStorage.setItem('currentScenarioId', id);
      }, newScenarioId);
    }
    
    // Navigate to assignments and verify filtering
    await authenticatedPage.goto('/assignments');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Check that assignments are different — a brand-new scenario has no rows,
    // so this must be strictly fewer (<= also blessed "unchanged").
    const newScenarioAssignments = await authenticatedPage.locator('tbody tr, .assignment-row, .assignment-card').count();
    expect(newScenarioAssignments).toBeLessThan(baselineAssignments);
  });

  test('should respect includeAllScenarios parameter', async ({ authenticatedPage, apiContext }) => {
    // Guarantee another scenario carries a row: a fresh parentless branch
    // starts empty and accepts one write via the scenario header, so the
    // all-scenarios union must be STRICTLY larger than the current view
    // (>= also blessed "nothing differs").
    const branchResponse = await apiContext.post('/api/scenarios', {
      data: {
        name: `${testContext.prefix}-All-Scenarios`,
        description: 'Holds one assignment so includeAllScenarios differs',
        scenario_type: 'branch',
        status: 'active',
        created_by: userId
      }
    });
    expect(branchResponse.ok(), `scenario create answered ${branchResponse.status()}`).toBeTruthy();
    const branchScenario = await branchResponse.json();
    const [peopleBody, projectsBody, rolesBody] = await Promise.all([
      apiContext.get('/api/people?limit=50').then((r) => r.json()),
      apiContext.get('/api/projects?limit=50').then((r) => r.json()),
      apiContext.get('/api/roles').then((r) => r.json()),
    ]);
    const person = (peopleBody.data ?? peopleBody)[0];
    const project = (projectsBody.data ?? projectsBody)[0];
    const role = (rolesBody.data ?? rolesBody)[0];
    let createdAssignmentId = '';
    try {
      const created = await apiContext.post('/api/assignments', {
        headers: { 'X-Scenario-Id': branchScenario.id },
        data: {
          project_id: project.id,
          person_id: person.id,
          role_id: role.id,
          allocation_percentage: 10,
          assignment_date_mode: 'fixed',
          start_date: '2026-11-01',
          end_date: '2026-11-30'
        }
      });
      expect(created.ok(), `assignment create in branch answered ${created.status()}`).toBeTruthy();
      const createdBody = await created.json();
      createdAssignmentId = (createdBody.data ?? createdBody)?.id ?? '';

      // The assignments PAGE does not consume this parameter (no
      // includeAllScenarios consumer in client/src), so the shippable
      // contract is the API's: without the flag the list is scoped to the
      // header scenario, with it the union spans every scenario. Pin both
      // ends with the row we just created in another scenario. The old UI
      // assertion compared two identical views and could only ever be equal.
      const scopedResponse = await apiContext.get('/api/assignments?limit=2000');
      const allResponse = await apiContext.get('/api/assignments?limit=2000&includeAllScenarios=true');
      expect(scopedResponse.ok() && allResponse.ok()).toBeTruthy();
      const idsOf = (body: any): string[] => ((body.data ?? body) as Array<{ id: string }>).map((row) => row.id);
      // The list serves scenario rows as `spa-<uuid>` while the create
      // response returns the bare uuid.
      const bare = (id: string) => String(id).replace(/^spa-/, '');
      const scopedIds = idsOf(await scopedResponse.json()).map(bare);
      const allIds = idsOf(await allResponse.json()).map(bare);
      expect(scopedIds).not.toContain(bare(createdAssignmentId));
      expect(allIds).toContain(bare(createdAssignmentId));
      expect(allIds.length).toBeGreaterThan(scopedIds.length);
    } finally {
      // Delete the row before its scenario; do not rely on FK cascade.
      if (createdAssignmentId) {
        await apiContext.delete(`/api/assignments/${createdAssignmentId}`, {
          headers: { 'X-Scenario-Id': branchScenario.id }
        }).catch(() => {});
      }
      await apiContext.delete(`/api/scenarios/${branchScenario.id}`).catch(() => {});
    }
  });

  test('should filter demand report data by scenario', async ({ authenticatedPage, apiContext }) => {
    // Baseline demand must be non-empty before the switch
    await authenticatedPage.goto('/reports?tab=demand');
    await authenticatedPage.waitForLoadState('networkidle');
    await expect(authenticatedPage.getByText('No Demand Data Found')).toHaveCount(0);

    // Create and switch to a new scenario (no parent → no copied rows)
    const emptyScenarioName = `${testContext.prefix}-Empty-Scenario`;
    const createResponse = await apiContext.post('/api/scenarios', {
      data: {
        name: emptyScenarioName,
        description: 'Scenario with no assignments for testing',
        scenario_type: 'branch',
        status: 'active',
        created_by: userId
      }
    });

    expect(createResponse.ok()).toBeTruthy();
    const emptyScenario = await createResponse.json();

    // The header selector only renders once the page's scenario list knows
    // about a non-baseline scenario — the /reports page loaded BEFORE the
    // create, so its list is stale and the selector is hidden (the old
    // else-branch then wrote a dead key 'currentScenarioId' and the
    // navigation silently restored Baseline). Reload so the header
    // re-fetches, then switch through the real dropdown.
    await authenticatedPage.goto('/');
    const scenarioSelector = authenticatedPage.locator('.scenario-selector');
    await expect(scenarioSelector).toBeVisible({ timeout: 15000 });
    await scenarioSelector.locator('.scenario-button').click();
    const option = authenticatedPage.locator('.scenario-dropdown .scenario-option', { hasText: emptyScenarioName });
    await expect(option).toBeVisible({ timeout: 10000 });
    await option.click();
    await expect(scenarioSelector.locator('.scenario-name')).toContainText(emptyScenarioName);
    // The localStorage write happens in a useEffect AFTER paint — the
    // trigger text can be observed before the id is persisted, and an
    // immediate goto() would restore the PREVIOUS scenario in the new
    // document. Wait for the id before navigating.
    await expect.poll(() =>
      authenticatedPage.evaluate(() => localStorage.getItem('capacinator-current-scenario'))
    ).toBe(emptyScenario.id);

    // Navigate back to demand report
    await authenticatedPage.goto('/reports?tab=demand');
    await authenticatedPage.waitForLoadState('networkidle');

    // The empty scenario's demand renders the real empty state
    // (reports:demand.empty.title)
    await expect(authenticatedPage.getByText('No Demand Data Found')).toBeVisible({ timeout: 15000 });
  });

  test('should maintain scenario context across navigation', async ({ authenticatedPage, apiContext }) => {
    // Create a test scenario
    const navScenarioName = `${testContext.prefix}-Navigation-Test`;
    const createResponse = await apiContext.post('/api/scenarios', {
      data: {
        name: navScenarioName,
        description: 'Testing navigation scenario persistence',
        scenario_type: 'sandbox',
        status: 'active',
        created_by: userId
      }
    });
    
    expect(createResponse.ok()).toBeTruthy();
    const navScenario = await createResponse.json();
    
    // Switch to the test scenario — reload first: React Query caches the
    // scenario list and has no cross-context invalidation, so an API-created
    // scenario won't appear in the dropdown until a fresh page load.
    await authenticatedPage.reload();
    await authenticatedPage.waitForLoadState('networkidle');
    const scenarioSelector = authenticatedPage.locator('.scenario-selector, [data-testid="scenario-selector"]');
    if (await scenarioSelector.isVisible()) {
      await scenarioSelector.click();
      await authenticatedPage.click(`text="${navScenarioName}"`);
      await waitForSync(authenticatedPage);
    } else {
      await authenticatedPage.evaluate((data) => {
        localStorage.setItem('currentScenario', JSON.stringify(data));
        localStorage.setItem('currentScenarioId', data.id);
      }, navScenario);
    }
    
    // Navigate through different pages
    const pagesToTest = ['/assignments', '/projects', '/people', '/reports'];
    
    for (const pageUrl of pagesToTest) {
      await authenticatedPage.goto(pageUrl);
      await authenticatedPage.waitForLoadState('networkidle');
      
      // Verify scenario is still in context (either in header or localStorage)
      const scenarioContext = await authenticatedPage.evaluate(() => {
        return localStorage.getItem('currentScenario') || localStorage.getItem('currentScenarioId');
      });
      
      expect(scenarioContext).toBeTruthy();
      
      // If we have a scenario selector, verify it shows the correct scenario
      const selectedScenarioEl = authenticatedPage.locator('.scenario-selector .selected-scenario, .current-scenario');
      if (await selectedScenarioEl.isVisible()) {
        const selectedText = await selectedScenarioEl.textContent();
        expect(selectedText).toContain(navScenarioName);
      }
    }
  });

  test('should handle scenario API errors gracefully', async ({ authenticatedPage }) => {
    // Set an invalid scenario ID in localStorage
    await authenticatedPage.evaluate(() => {
      localStorage.setItem('currentScenario', JSON.stringify({
        id: 'invalid-scenario-id',
        name: 'Invalid Scenario'
      }));
      localStorage.setItem('currentScenarioId', 'invalid-scenario-id');
    });
    
    // Navigate to assignments
    await authenticatedPage.goto('/assignments');
    await authenticatedPage.waitForLoadState('networkidle');
    
    // Page should still load without crashing
    const pageContent = authenticatedPage.locator('.assignments-page, main, .content');
    await expect(pageContent.first()).toBeVisible();
    
    // Should show some content (either error message or fallback data)
    const hasContent = await authenticatedPage.locator('tbody tr, .assignment-row, .error-message, .empty-state').count();
    expect(hasContent).toBeGreaterThan(0);
  });
});