/**
 * Utilization Report Accuracy Tests
 * Validates utilization calculations and metrics
 * Uses dynamic test data for proper isolation
 */
import { test, expect, tags, patterns } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';
test.describe('Utilization Report Accuracy', () => {
  let testContext: TestDataContext;
  let testData: any;
  test.beforeEach(async ({ testDataHelpers, testHelpers, apiContext, authenticatedPage }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('utilaccuracy');
    // Create test data for utilization report testing
    // Create more assignments than available hours to ensure some over-utilization
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 3,
      people: 5,
      assignments: 15 // More assignments to create varied utilization levels
    });
    await testHelpers.navigateTo('/reports');
    await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
    // Switch to Utilization Report tab
    const utilizationTab = authenticatedPage.locator('button:has-text("Utilization Report"), button:has-text("Utilization")').first();
    if (await utilizationTab.isVisible()) {
      await utilizationTab.click();
      await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    }
    // 等利用率页签自己的图画出来。"网络空闲"不等页面切换：用例正文开始时页面上还是需求页签的图
    // （柱子都在），紧接着切换完成、图被撤掉——按数量断言的用例首次 0、重试通过（2026-12-01 实录）。
    await expect(
      authenticatedPage.locator('.chart-container').filter({ has: authenticatedPage.getByRole('heading', { name: 'Utilization by Person' }) })
    ).toBeVisible({ timeout: 15000 });
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });
  test(`${tags.reports} should display utilization summary metrics`, async ({ 
    authenticatedPage 
  }) => {
    // Anchor on the rendered report: the summary cards only exist once the
    // utilization response has been applied (the loading state has none). The
    // old code relied on a swallowed networkidle after the tab click, which can
    // resolve before the click's request even starts.
    await expect(
      authenticatedPage.locator('.summary-card:has-text("Overutilized")')
    ).toBeVisible({ timeout: 15000 });
    await expect(
      authenticatedPage.locator('.summary-card:has-text("Optimally Utilized")')
    ).toBeVisible({ timeout: 15000 });

    // Read every metric in ONE evaluate = one DOM snapshot. Per-card Playwright
    // roundtrips can straddle a re-render commit: the card set is replaced
    // atomically, so a mid-loop read silently sums an arbitrary subset of the
    // bucket cards (observed: 2 while the settled DOM showed 5/2/2).
    const metrics = await authenticatedPage.evaluate(() => {
      const cardMetric = (label: string) => {
        const card = [...document.querySelectorAll('.summary-card')].find((el) =>
          (el.textContent || '').includes(label)
        );
        return card?.querySelector('.metric')?.textContent?.trim() ?? null;
      };
      return {
        utilization: cardMetric('Utilization %'),
        over: cardMetric('# People Overutilized'),
        under: cardMetric('# People Underutilized'),
        optimal: cardMetric('# People Optimally Utilized')
      };
    });

    expect(metrics.utilization).toMatch(/^\d+(\.\d+)?%$/);
    const buckets = [metrics.over, metrics.under, metrics.optimal];
    for (const value of buckets) {
      // No vacuous pass: every bucket card must carry a real count.
      expect(value).toMatch(/^\d+$/);
    }
    const totalPeople = buckets.reduce<number>((sum, value) => sum + Number(value), 0);
    // Over + Under + Optimal buckets: seed population is 4 people but the
    // zero-utilization person belongs to no bucket — floor is 3
    expect(totalPeople).toBeGreaterThanOrEqual(3);
  });
  test(`${tags.reports} should display utilization distribution chart`, async ({ 
    authenticatedPage 
  }) => {
    // Look for utilization charts
    const chartContainers = authenticatedPage.locator('.chart-container');
    const chartCount = await chartContainers.count();
    if (chartCount > 0) {
      // Check first chart
      const firstChart = chartContainers.first();
      await expect(firstChart).toBeVisible();
      // Check for chart SVG (svg + wrapper both match — strict-mode safe)
      const chartSvg = firstChart.locator('svg, .recharts-wrapper').first();
      await expect(chartSvg).toBeVisible();
      // Check for data elements (bars, pie slices, etc)
        const dataElements = firstChart.locator('.recharts-bar, .recharts-pie-sector, rect[width]');
        // 柱子要等数据回来才画：外框先到、数据后到（并行时更慢）。等到有为止，不要只采样一次——
        // 2026-12-01 全量运行首次采样到 0、重试通过
        await dataElements.first().waitFor({ state: 'attached', timeout: 15000 });
        const elementCount = await dataElements.count();
      // Should have data elements (at least one per utilization category)
      expect(elementCount).toBeGreaterThan(0);
      if (elementCount > 0) {
        // Verify chart is interactive — hover a VISIBLE element: the raw
        // union also matches hidden scaffolding rects (count>0 while none
        // visible), and .first() then blocked on hover for the full 30s.
        const visibleData = firstChart.locator('.recharts-bar:visible, .recharts-pie-sector:visible, rect[width]:visible');
        const visibleCount = await visibleData.count();
        if (visibleCount > 0) {
          await visibleData.first().hover();
          await authenticatedPage.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {});
        }
      }
    }
  });
  test(`${tags.reports} should display person-level utilization table`, async ({ 
    authenticatedPage,
    testDataHelpers 
  }) => {
    // 2026-12-01：这条用例的断言原先全包在"表格可见才断言"里，而页签切换没等完时表格还不在页面上，
    // 整段一直空转。前置步骤现在等到利用率页签自己的图出现，这里按"表格必须画出来"写。
    const table = authenticatedPage.locator('table:has(th:has-text("Name")), table:has(th:has-text("Person"))').first();
    await expect(table).toBeVisible();
    for (const header of ['Name', 'Role', 'Utilization (%)', 'Available Capacity (%)']) {
      await expect(table.locator('thead th', { hasText: header }).first()).toBeVisible();
    }
    // Data rows (should include our test people)
    const rows = table.locator('tbody tr');
    expect(await rows.count()).toBeGreaterThanOrEqual(testData.people.length);
    // 一行里有两格带百分号（利用率、可用产能）：按表头定"利用率"所在的列，不按"含 % 的格"找
    const utilizationColumn = await table.locator('thead th').evaluateAll((ths) =>
      ths.findIndex((th) => th.textContent?.trim() === 'Utilization (%)')
    );
    expect(utilizationColumn).toBeGreaterThanOrEqual(0);
    const utilizationCell = (row: import('@playwright/test').Locator) =>
      row.locator('td').nth(utilizationColumn);
    // First person's data: name not empty, utilization is a percentage.
    // 超配没有天然上限（旧写法里"≤ 200%"那顶帽子是拍脑袋的，还包在条件里）；数值对不对由本文件的接口用例核对
    const firstRow = rows.first();
    expect(((await firstRow.locator('td').first().textContent()) ?? '').trim()).not.toBe('');
    expect(await utilizationCell(firstRow).textContent()).toMatch(/\d+\.?\d*%/);
    // At least one test person appears, with utilization data
    const escapeRe = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
    const testPersonRow = table.locator('tbody tr').filter({
      hasText: new RegExp(testData.people.map((person: any) => escapeRe(person.name)).join('|'))
    }).first();
    await expect(testPersonRow).toBeVisible();
    expect(await utilizationCell(testPersonRow).textContent()).toMatch(/\d+\.?\d*%/);
  });
  test(`${tags.reports} should show utilization color coding`, async ({ 
    authenticatedPage 
  }) => {
    const table = authenticatedPage.locator('table').first();
    if (await table.isVisible()) {
      const rows = table.locator('tbody tr');
      const rowCount = await rows.count();
      if (rowCount > 0) {
        // Check for color-coded utilization indicators
        const utilizationIndicators = table.locator('.utilization-indicator, .status-badge, [class*="bg-"]');
        if (await utilizationIndicators.count() > 0) {
          // Check different utilization levels
          const overUtilized = table.locator('[class*="red"], [class*="danger"], .over-utilized');
          const underUtilized = table.locator('[class*="yellow"], [class*="warning"], .under-utilized');
          const optimal = table.locator('[class*="green"], [class*="success"], .optimal');
          // At least one type should exist given our test data with varied assignments
          const hasIndicators = 
            await overUtilized.count() > 0 ||
            await underUtilized.count() > 0 ||
            await optimal.count() > 0;
          expect(hasIndicators).toBeTruthy();
        }
      }
    }
  });
  test(`${tags.reports} ${tags.api} should verify utilization calculations`, async ({ 
    apiContext,
    testDataHelpers 
  }) => {
    const response = await apiContext.get('/api/reporting/utilization');
    if (response.ok()) {
      const data = await response.json();
      // Verify data structure
      expect(data).toBeTruthy();
      if (data.summary) {
        // Check summary metrics
        if (data.summary.averageUtilization !== undefined) {
          const avgUtil = data.summary.averageUtilization;
          expect(avgUtil).toBeGreaterThanOrEqual(0);
          expect(avgUtil).toBeLessThanOrEqual(200);
        }
        // Check counts (should include our test people)
        const totalPeople = (data.summary.overUtilized || 0) + 
                          (data.summary.underUtilized || 0) + 
                          (data.summary.optimal || 0);
        if (totalPeople > 0) {
          expect(totalPeople).toBeGreaterThanOrEqual(testData.people.length);
        }
      }
      if (data.people && Array.isArray(data.people)) {
        // Should include our test people
        expect(data.people.length).toBeGreaterThanOrEqual(testData.people.length);
        // Validate person utilization data
        if (data.people.length > 0) {
          const firstPerson = data.people[0];
          expect(firstPerson).toHaveProperty('name');
          expect(firstPerson).toHaveProperty('utilization');
          expect(firstPerson).toHaveProperty('availableHours');
          expect(firstPerson).toHaveProperty('assignedHours');
          // Verify utilization calculation
          if (firstPerson.availableHours > 0) {
            const calculatedUtil = (firstPerson.assignedHours / firstPerson.availableHours) * 100;
            const reportedUtil = firstPerson.utilization;
            // Should be within 1% due to rounding
            expect(Math.abs(calculatedUtil - reportedUtil)).toBeLessThan(1);
          }
          // Verify our test people are included
          const apiPeopleNames = data.people.map((p: any) => p.name);
          for (const testPerson of testData.people) {
            expect(apiPeopleNames).toContain(testPerson.name);
          }
        }
      }
    }
  });
  test(`${tags.reports} should filter by utilization level`, async ({ 
    authenticatedPage,
    testHelpers 
  }) => {
    // Look for utilization level filter
    const filterButtons = authenticatedPage.locator('button:has-text("Over-utilized"), button:has-text("Under-utilized"), button:has-text("Optimal")');
    if (await filterButtons.count() > 0) {
      // Get initial row count
      const table = authenticatedPage.locator('table').first();
      const initialRows = await table.locator('tbody tr').count();
      // With our test data, we should have at least some people
      expect(initialRows).toBeGreaterThanOrEqual(testData.people.length);
      // Click over-utilized filter
      const overUtilizedButton = authenticatedPage.locator('button:has-text("Over-utilized")').first();
      if (await overUtilizedButton.isVisible()) {
        await overUtilizedButton.click();
        await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
        // Check filtered results
        const filteredRows = await table.locator('tbody tr').count();
        // Should have filtered some results (or show empty state)
        expect(filteredRows).toBeLessThanOrEqual(initialRows);
        // If we have filtered results, verify they are over-utilized
        if (filteredRows > 0) {
          const firstRow = table.locator('tbody tr').first();
          const utilCell = firstRow.locator('td:has-text("%")');
          if (await utilCell.count() > 0) {
            const utilText = await utilCell.textContent();
            const utilValue = parseFloat(utilText?.match(/\d+\.?\d*/)?.[0] || '0');
            // Over-utilized is typically > 100%
            expect(utilValue).toBeGreaterThan(90); // Allow some margin
          }
        }
        // Verify no errors
        await testHelpers.verifyNoErrors();
      }
    }
  });
  // "should show utilization trends over time" removed (2026-11-20): the
  // utilization trend chart no longer exists in the product — UtilizationReport
  // renders byPerson/byRole/distribution only (git -S confirms the removal);
  // the test waited 15s for a container that can never appear. Dead-premise
  // test deleted, not faked green.
  test(`${tags.reports} should export utilization data`, async ({ 
    authenticatedPage,
    testHelpers 
  }) => {
    // Look for export button
    const exportButton = authenticatedPage.locator('button:has-text("Export"), button[aria-label*="export"]');
    if (await exportButton.isVisible()) {
      await exportButton.click();
      // Check for export options
      const csvOption = authenticatedPage.locator('text=CSV');
      const excelOption = authenticatedPage.locator('text=Excel');
      const hasExportOptions = await csvOption.isVisible() || await excelOption.isVisible();
      expect(hasExportOptions).toBeTruthy();
      // If CSV option exists, verify it would export our test data
      if (await csvOption.isVisible()) {
        // Set up download promise
        const downloadPromise = authenticatedPage.waitForEvent('download', { timeout: 5000 }).catch(() => null);
        await csvOption.click();
        const download = await downloadPromise;
        if (download) {
          // Verify file name
          expect(download.suggestedFilename()).toMatch(/utilization.*\.csv/i);
        }
      }
      // Verify no errors on export dialog
      await testHelpers.verifyNoErrors();
    }
  });
});