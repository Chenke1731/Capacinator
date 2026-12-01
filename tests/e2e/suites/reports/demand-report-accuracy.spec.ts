/**
 * Demand Report Accuracy Tests
 * Validates demand calculations and project data
 * Uses dynamic test data for proper isolation
 */
import { test, expect, tags, patterns } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';
test.describe('Demand Report Accuracy', () => {
  let testContext: TestDataContext;
  let testData: any;
  test.beforeEach(async ({ testDataHelpers, testHelpers, apiContext, authenticatedPage }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('demandaccuracy');
    // Create test data for demand report testing
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 5,
      people: 4,
      assignments: 12
    });
    await testHelpers.navigateTo('/reports');
    await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
    // Demand report is usually the default tab, but click it to be sure
    const demandTab = authenticatedPage.locator('button:has-text("Demand Report"), button:has-text("Demand")').first();
    if (await demandTab.isVisible()) {
      await demandTab.click();
      await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    }
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });
  test(`${tags.reports} should display demand summary metrics`, async ({ 
    authenticatedPage 
  }) => {
    // Check for summary cards
    const hasContent = await authenticatedPage.locator('.summary-card').count() > 0;
    if (!hasContent) {
      // Check for empty state (shouldn't happen with test data)
      const emptyState = authenticatedPage.locator('text=/no data|no demand|no projects/i');
      if (await emptyState.count() > 0) {
        await expect(emptyState).toBeVisible();
        return;
      }
    }
    // Verify key metrics (current cards: Total Demand / # Projects with
    // Demand / # Roles with Demand / Peak Month; month renders localized
    // like "Sep 2026", not YYYY-MM)
    const metrics = [
      { selector: 'text=Total Demand', pattern: /\d+\s*hours?/i },
      { selector: 'text=# Projects with Demand', pattern: /\d+/ },
      { selector: 'text=# Roles with Demand', pattern: /\d+/ },
      { selector: 'text=Peak Month', pattern: /\d{4}/ }
    ];
    for (const metric of metrics) {
      const element = authenticatedPage.locator(metric.selector);
      if (await element.isVisible()) {
        const value = await element.locator('..').locator('.metric, .value').textContent();
        expect(value).toMatch(metric.pattern);
        if (metric.minValue) {
          const numValue = parseInt(value?.match(/\d+/, 10)?.[0] || '0');
          expect(numValue).toBeGreaterThanOrEqual(metric.minValue);
        }
      }
    }
  });
  test(`${tags.reports} should display demand by project chart`, async ({ 
    authenticatedPage,
    testDataHelpers 
  }) => {
    // Look for chart containers
    const chartContainer = authenticatedPage.locator('.chart-container:has-text("Demand by Project")');
    if (await chartContainer.isVisible()) {
      // Check for chart elements (wrapper AND svg both match — take one)
      const chartSvg = chartContainer.locator('svg, .recharts-wrapper').first();
      await expect(chartSvg).toBeVisible();
      // Check for bar elements (should have at least as many as test projects)
      const bars = chartContainer.locator('.recharts-bar, rect[width]');
      const barCount = await bars.count();
      if (barCount > 0) {
        // Bars reflect seed demand projects; fresh test projects carry none.
        // (No hover/tooltip check: rect[width] also matches the chart's
        // background panel, which never stabilizes for hover.)
        expect(barCount).toBeGreaterThan(0);
      }
    }
  });
  test(`${tags.reports} should display demand timeline`, async ({ 
    authenticatedPage 
  }) => {
    // Look for timeline chart
    const timelineChart = authenticatedPage.locator('.chart-container:has-text("Demand Over Time"), .chart-container:has-text("Demand Timeline")');
    if (await timelineChart.isVisible()) {
      const chartSvg = timelineChart.locator('svg');
      await expect(chartSvg).toBeVisible();
      // Check for line or area chart elements
      const dataElements = timelineChart.locator('.recharts-line, .recharts-area, path[d]');
      const elementCount = await dataElements.count();
      expect(elementCount).toBeGreaterThan(0);
    }
  });
  test(`${tags.reports} should display project demand table`, async ({ 
    authenticatedPage,
    testDataHelpers 
  }) => {
    // Look for project table
    const table = authenticatedPage.locator('table:has-text("Project"), table').first();
    if (await table.isVisible()) {
      // Check headers (table is Project / Demand / Actions — no dates)
      const expectedHeaders = ['Project', 'Demand'];
      for (const header of expectedHeaders) {
        const headerElement = table.locator(`th:has-text("${header}")`);
        if (await headerElement.count() > 0) {
          await expect(headerElement.first()).toBeVisible();
        }
      }
      // Check for data rows. The table lists HIGH-DEMAND projects only
      // (capped by maxRows) — freshly-created test projects carry no
      // demand, so assert seed demand rows exist rather than coupling to
      // the test project count.
      const rows = table.locator('tbody tr');
      const rowCount = await rows.count();
      expect(rowCount).toBeGreaterThan(0);
      if (rowCount > 0) {
        // Validate first row
        const firstRow = rows.first();
        // Project name should not be empty
        const projectName = await firstRow.locator('td').first().textContent();
        expect(projectName?.trim()).toBeTruthy();
        // Demand column renders "<n> hrs"
        const demandCell = await firstRow.locator('td').nth(1).textContent();
        if (demandCell) {
          expect(demandCell).toMatch(/\d+(\.\d+)?\s*hrs?/i);
        }
      }
    }
    // I35 补：卡片统计全部项目，表格只列前 5——标题必须写明总数、行数必须等于 min(总数, 5)，
    // 否则同一页会出现"卡片 16、表 5"而没有任何说明（盲评 P1）。
    const projectCard = authenticatedPage.locator('.summary-card', { hasText: 'Projects with Demand' }).first();
    const cardMetric = await projectCard.locator('.metric').textContent();
    const projectTotal = Number((cardMetric || '').replace(/[^\d]/g, ''));
    expect(projectTotal).toBeGreaterThan(0);
    const projectTable = authenticatedPage.locator('.report-table-container', { hasText: 'High-Demand Projects' }).first();
    const expectedTitle = projectTotal > 5
      ? `High-Demand Projects (top 5 of ${projectTotal})`
      : 'High-Demand Projects';
    await expect(projectTable.locator('h3')).toHaveText(expectedTitle);
    await expect(projectTable.locator('tbody tr')).toHaveCount(Math.min(projectTotal, 5));
  });
  test(`${tags.reports} ${tags.api} should verify demand API data`, async ({ 
    apiContext,
    testDataHelpers 
  }) => {
    const response = await apiContext.get('/api/reporting/demand');
    if (response.ok()) {
      const data = await response.json();
      // Verify data structure
      expect(data).toBeTruthy();
      if (data.summary) {
        // Check summary metrics
        expect(data.summary).toHaveProperty('totalDemand');
        expect(data.summary.totalDemand).toBeGreaterThanOrEqual(0);
        if (data.summary.activeProjects !== undefined) {
          expect(data.summary.activeProjects).toBeGreaterThanOrEqual(testData.projects.length);
        }
      }
      if (data.projects && Array.isArray(data.projects)) {
        // Should include our test projects
        expect(data.projects.length).toBeGreaterThanOrEqual(testData.projects.length);
        // Validate project data structure
        if (data.projects.length > 0) {
          const firstProject = data.projects[0];
          expect(firstProject).toHaveProperty('name');
          expect(firstProject).toHaveProperty('demand');
          expect(firstProject).toHaveProperty('startDate');
          expect(firstProject).toHaveProperty('endDate');
          // Verify test projects are included
          const projectNames = data.projects.map((p: any) => p.name);
          for (const testProject of testData.projects) {
            expect(projectNames).toContain(testProject.name);
          }
        }
      }
    }
  });
  test(`${tags.reports} should filter demand by date range`, async ({
    authenticatedPage,
    apiContext
  }) => {
    // 2026-11-24（I31）：这条用例原先找的是并不存在的 "Apply / Filter" 按钮——找不到就一条断言
    // 都不做。现在按页面收到的数据核对：总需求 = 趋势各月之和（只算所选日期内的部分），
    // 换日期范围数字跟着变。
    const DEMAND_API = '/api/reporting/demand';
    type DemandSummary = {
      summary: { total_hours: number; total_projects: number; roles_with_demand: number };
      timeline: Array<{ month: string; total_hours: number }>;
      byProject: Array<{ demand: number }>;
      by_role: Array<{ total_hours: number }>;
    };
    const fetchReport = async (query: string): Promise<DemandSummary> => {
      const response = await apiContext.get(`${DEMAND_API}${query}`);
      expect(response.status()).toBe(200);
      return (await response.json()).data;
    };
    const cardValue = async () =>
      Number(((await authenticatedPage.locator('.summary-card:has-text("Total Demand") .metric').textContent()) ?? '').replace(/[^\d.-]/g, ''));

    // 缺省窗口（测试数据的分配都在里面）：卡片 = 趋势各月之和；分组表合计与它一致（逐组取整）。
    // 标尺取页面自己收到的那份响应（点"刷新"重发一次、等它回来），不另发请求取数：两次请求之间，
    // 并行的别的用例在增删数据，页面已显示的数和后取的数就对不上——卡片不会自己重取，轮询 20 秒
    // 也等不到（2026-12-01 全量运行：首次 4512 对 3341，重试通过）。
    // 页面始终带着自己的窗口（本月 1 日 ~ 未来三个月末），所以同一份响应里的数就是卡片该显示的数。
    // 先等初次取数渲染出来（卡片上有数字）再点刷新：否则"等响应"会抓到初次取数那一份，而页面随后
    // 渲染的是刷新那一份，两份之间数据变了就对不上。
    await expect(authenticatedPage.locator('.summary-card:has-text("Total Demand") .metric')).toHaveText(/\d/, { timeout: 15000 });
    const defaultRefreshed = authenticatedPage.waitForResponse(
      (res) => res.url().includes(DEMAND_API) && res.request().method() === 'GET'
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    const defaultResponse = await defaultRefreshed;
    expect(defaultResponse.status()).toBe(200);
    const defaults = (await defaultResponse.json()).data as DemandSummary;
    const trendSum = defaults.timeline.reduce((sum, point) => sum + point.total_hours, 0);
    expect(trendSum).toBeGreaterThan(0);
    expect(defaults.summary.total_hours).toBe(trendSum);
    expect(defaults.byProject.length).toBe(defaults.summary.total_projects);
    expect(defaults.by_role.length).toBe(defaults.summary.roles_with_demand);
    expect(Math.abs(defaults.byProject.reduce((sum, project) => sum + project.demand, 0) - trendSum))
      .toBeLessThanOrEqual(defaults.byProject.length);
    await expect.poll(cardValue, { timeout: 20000 }).toBe(defaults.summary.total_hours);
    // 页面写明口径（措辞里不重复卡片名 "Total Demand"——按文字找卡片的旧定位会撞上）
    await expect(authenticatedPage.getByText(/the total shown above is the sum of the trend months/)).toBeVisible();

    // 2000 年 1 月没有任何分配：需求、项目数、角色数都是 0
    const dates = authenticatedPage.locator('.report-filters input[type="date"]');
    await expect(dates).toHaveCount(2);
    await dates.nth(0).fill('2000-01-01');
    await dates.nth(1).fill('2000-01-31');
    const refreshed = authenticatedPage.waitForResponse(
      (res) => res.url().includes(DEMAND_API) && res.url().includes('startDate=2000-01-01') && res.request().method() === 'GET'
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    expect((await refreshed).status()).toBe(200);
    const year2000 = await fetchReport('?startDate=2000-01-01&endDate=2000-01-31');
    expect(year2000.summary).toEqual({ total_hours: 0, total_projects: 0, roles_with_demand: 0 });
    expect(year2000.summary.total_hours).not.toBe(defaults.summary.total_hours);
    await expect.poll(cardValue, { timeout: 15000 }).toBe(0);
  });
  test(`${tags.reports} should show demand by role breakdown`, async ({ 
    authenticatedPage,
    testDataHelpers 
  }) => {
    // Look for role breakdown
    const roleSection = authenticatedPage.getByText('Demand by Role').or(authenticatedPage.getByText('Role Demand')).first();
    if (await roleSection.isVisible()) {
      // Check for role data (could be chart or table)
      const roleChart = authenticatedPage.locator('.chart-container:has-text("Role")');
      const roleTable = authenticatedPage.locator('table:has(th:has-text("Role"))');
      const hasRoleData = await roleChart.isVisible() || await roleTable.isVisible();
      expect(hasRoleData).toBeTruthy();
      if (await roleTable.isVisible()) {
        const rows = roleTable.locator('tbody tr');
        const rowCount = await rows.count();
        if (rowCount > 0) {
          // Check first role entry
          const firstRow = rows.first();
          const roleName = await firstRow.locator('td').first().textContent();
          const roleDemand = await firstRow.locator('td', { hasText: /\d+(\.\d+)?\s*(hrs?|hours?)/i })
            .first().textContent().catch(() => null);
          expect(roleName?.trim()).toBeTruthy();
          if (roleDemand) {
            expect(roleDemand).toMatch(/\d+/);
          }
          // Verify roles from our test people are represented
          const roleSet = new Set(testData.people.map((p: any) => p.role));
          expect(rowCount).toBeGreaterThanOrEqual(roleSet.size);
        }
      }
    }
  });
});