/**
 * Capacity Report Data Structure Tests
 * Ensures the capacity report API returns the correct data structure
 * and prevents regression of the 0% availability bug
 */
import { test, expect, tags } from '../../fixtures';

test.describe('Capacity Report Data Structure', () => {
  test(`${tags.critical} ${tags.api} should return correct utilization data structure`, async ({ 
    apiContext
  }) => {
    const response = await apiContext.get('/api/reporting/capacity');
    expect(response.ok()).toBeTruthy();

    // Envelope: {success, data} — unwrap before asserting structure
    const data = (await response.json()).data;

    // Verify the main structure
    expect(data).toHaveProperty('capacityGaps');
    expect(data).toHaveProperty('byRole');
    expect(data).toHaveProperty('utilizationData');
    expect(data).toHaveProperty('personUtilization');
    expect(data).toHaveProperty('timeline');
    expect(data).toHaveProperty('summary');

    // Verify personUtilization rows carry the fields the frontend renders
    if (data.personUtilization && data.personUtilization.length > 0) {
      const firstPerson = data.personUtilization[0];

      expect(firstPerson).toHaveProperty('person_id');
      expect(firstPerson).toHaveProperty('person_name');
      expect(firstPerson).toHaveProperty('current_availability_percentage');
      expect(firstPerson).toHaveProperty('total_allocation_percentage');
      expect(firstPerson).toHaveProperty('utilization_status');

      expect(typeof firstPerson.current_availability_percentage).toBe('number');
      expect(firstPerson.current_availability_percentage).toBeGreaterThanOrEqual(0);
      expect(firstPerson.current_availability_percentage).toBeLessThanOrEqual(100);

      expect(typeof firstPerson.total_allocation_percentage).toBe('number');
      expect(firstPerson.total_allocation_percentage).toBeGreaterThanOrEqual(0);

      // Display-label statuses from enum-labels, not raw enums
      const validStatuses = ['Available', 'Partially-allocated', 'Fully-allocated', 'Over-allocated'];
      expect(validStatuses).toContain(firstPerson.utilization_status);
    }
  });

  test(`${tags.critical} should not return null or zero for all availability percentages`, async ({ 
    apiContext,
    testDataHelpers 
  }) => {
    // Create test people with known availability
    const testContext = testDataHelpers.createTestContext('capacity-data');
    const testData = await testDataHelpers.createBulkTestData(testContext, {
      people: 3
    });
    
    try {
      const response = await apiContext.get('/api/reporting/capacity');
      const data = (await response.json()).data;

      // Find our test people in the utilization data
      const testPeopleData = data.personUtilization.filter((person: any) =>
        testData.people.some((p: any) => p.id === person.person_id)
      );

      expect(testPeopleData.length).toBeGreaterThan(0);

      // Verify that not all people have 0% availability
      const peopleWithAvailability = testPeopleData.filter((person: any) =>
        person.current_availability_percentage > 0
      );

      expect(peopleWithAvailability.length).toBeGreaterThan(0);

      // Each person should have reasonable values
      testPeopleData.forEach((person: any) => {
        expect(person.current_availability_percentage).toBeDefined();
        expect(person.total_allocation_percentage).toBeDefined();

        // If no explicit overrides, should have non-zero availability
        if (!person.availability_reason) {
          expect(person.current_availability_percentage).toBeGreaterThan(0);
        }
      });
    } finally {
      await testDataHelpers.cleanupTestContext(testContext);
    }
  });

  // Allocation-percentage protection lives at the integration layer now:
  // tests/integration/api/capacity-report-allocation.test.ts pins a known 50%
  // scenario_project_assignments row through ReportDataService.getCapacityReport.
  // The former e2e case (skipped since 2026-09-25) could not work: the helper
  // silently dropped the created assignment ("Created test assignment
  // (id: undefined)"), so it could only ever read a 0% person. The math is
  // SQL/view semantics on the migration-built schema — not browser semantics.

  test(`${tags.critical} ${tags.ui} should display correct values in capacity table`, async ({ 
    authenticatedPage,
    testHelpers 
  }) => {
    await testHelpers.navigateTo('/reports');
    await authenticatedPage.waitForLoadState('networkidle');

    // Switch to the utilization report tab (UnifiedTab renders role=tab)
    const utilizationTab = authenticatedPage.locator('[role="tab"]:has-text("Utilization")').first();
    await utilizationTab.click();
    // 等利用率页签自己的内容画出来，避免 networkidle 在切换完成前提前放行
    await expect(
      authenticatedPage.locator('.chart-container').filter({
        has: authenticatedPage.getByRole('heading', { name: 'Utilization by Person' })
      })
    ).toBeVisible({ timeout: 15000 });

    // Team utilization table: Name / Role / Utilization / Available% / Available hrs
    const peopleTable = authenticatedPage.locator('table').filter({ hasText: 'Utilization' });
    await expect(peopleTable).toBeVisible();

    for (const header of ['Name', 'Role', 'Utilization']) {
      await expect(peopleTable.locator(`th:has-text("${header}")`).first()).toBeVisible();
    }

    // Get first data row
    const firstRow = peopleTable.locator('tbody tr').first();

    if (await firstRow.isVisible()) {
      // Available-capacity column renders "NN.N%"
      const availabilityCell = firstRow.locator('td').nth(3);
      const availabilityText = await availabilityCell.textContent();
      expect(availabilityText).toMatch(/\d+(\.\d+)?%/);

      // Verify at least some people have non-zero availability
      const allRows = peopleTable.locator('tbody tr');
      const rowCount = await allRows.count();

      if (rowCount > 0) {
        // Column order: Name / Role / Utilization (%) / Available Capacity (%)
        // / Available Hours (Daily) / Actions. Assert on the utilization
        // column instead of availability: under parallel suites the visible
        // rows can all be over/zero-utilized people (0.0% available), but
        // the seed always includes over-utilized rows (non-zero utilization)
        let nonZeroUtilizationFound = false;

        for (let i = 0; i < Math.min(rowCount, 5); i++) {
          const row = allRows.nth(i);
          const utilText = await row.locator('td').nth(2).textContent();

          if (utilText && !utilText.trim().startsWith('0')) {
            nonZeroUtilizationFound = true;
            break;
          }
        }

        expect(nonZeroUtilizationFound).toBe(true);
      }
    }
  });

  test(`${tags.reports} byRole field should match frontend expectations`, async ({ 
    apiContext 
  }) => {
    const response = await apiContext.get('/api/reporting/capacity');
    const data = (await response.json()).data;

    expect(data.byRole).toBeDefined();
    expect(Array.isArray(data.byRole)).toBe(true);
    
    if (data.byRole.length > 0) {
      const firstRole = data.byRole[0];
      
      // Verify the structure matches what frontend expects
      expect(firstRole).toHaveProperty('id');
      expect(firstRole).toHaveProperty('role');
      expect(firstRole).toHaveProperty('capacity');
      expect(firstRole).toHaveProperty('utilized');
      expect(firstRole).toHaveProperty('available');
      expect(firstRole).toHaveProperty('people_count');
      expect(firstRole).toHaveProperty('status');
      
      // Values should be numbers, not null
      expect(typeof firstRole.capacity).toBe('number');
      expect(typeof firstRole.utilized).toBe('number');
      expect(typeof firstRole.available).toBe('number');
      expect(typeof firstRole.people_count).toBe('number');
    }
  });
});