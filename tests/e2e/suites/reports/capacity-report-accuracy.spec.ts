/**
 * Capacity Report — accuracy of what the tab shows.
 *
 * Until 2026-11-22 every test here bailed out when the tab had not rendered
 * yet ("no summary card → return", "no chart → return", "table not visible →
 * skip") and the API test sat entirely inside `if (response.ok())` — and then
 * probed fields the endpoint never returns (byPerson, summary.total_capacity).
 * A blank tab and a 500 both passed.
 *
 * The tab is built from ONE response (GET /api/reporting/capacity):
 *   4 summary cards · 2 charts · "People Capacity Overview" · "Role Capacity Analysis"
 * These tests assert that structure against test-owned data and check that the
 * cards summarise the same response (2026-11-23 I25: total capacity = Σ monthly
 * timeline, peak month = its highest month; people / roles = table rows; read in
 * one DOM pass, so a concurrent refetch cannot split the comparison).
 */
import { test, expect, tags } from '../../fixtures';
import type { Page } from '@playwright/test';
import { TestDataContext } from '../../utils/test-data-helpers';

const CAPACITY_API = '/api/reporting/capacity';
const PEOPLE_TABLE = '.report-table-container:has-text("People Capacity Overview") table.report-table';
const ROLE_TABLE = '.report-table-container:has-text("Role Capacity Analysis") table.report-table';
const SUMMARY_TITLES = ['Total Capacity', '# People with Capacity', '# Roles with Capacity', 'Peak Month'];

const card = (page: Page, title: string) => page.locator('.summary-card').filter({ hasText: title });
const chart = (page: Page, title: string) =>
  page.locator('.chart-container').filter({ has: page.getByRole('heading', { name: title }) });
const headers = async (page: Page, table: string, count: number) =>
  (await page.locator(`${table} thead th`).allTextContents()).map((text) => text.trim()).slice(0, count);

/** Cards and tables in one DOM read: they have to agree on the same render. */
async function readSummaryAndTables(page: Page) {
  return page.evaluate(() => {
    const number = (text: string | null | undefined) => Number((text ?? '').replace(/[^\d.-]/g, ''));
    const metricOf = (title: string) => {
      const cardEl = [...document.querySelectorAll<HTMLElement>('.summary-card')].find((el) => el.textContent?.includes(title));
      return number(cardEl?.querySelector('.metric')?.textContent);
    };
    const table = (title: string) =>
      [...document.querySelectorAll<HTMLElement>('.report-table-container')].find(
        (el) => el.querySelector('h3')?.textContent?.trim() === title
      )?.querySelector<HTMLTableElement>('table.report-table');
    const rows = (tableEl: HTMLTableElement | undefined | null) => (tableEl ? [...tableEl.querySelectorAll('tbody tr')] : []);
    // 2026-11-23（I25）：表题带上了单位，h3 文本要整串相等才认得出
    // （2026-11-24 I28：角色表的数值是所选日期内的工时，表题随之改名）
    const roles = rows(table('Role Capacity Analysis (Hours in Selected Range)'));
    return {
      cardTotal: metricOf('Total Capacity'),
      cardPeople: metricOf('# People with Capacity'),
      cardRoles: metricOf('# Roles with Capacity'),
      peopleRows: rows(table('People Capacity Overview')).length,
      roleRows: roles.length,
      roleCapacitySum: roles.reduce((sum, row) => sum + number(row.querySelectorAll('td')[1]?.textContent), 0),
      roleDemandSum: roles.reduce((sum, row) => sum + number(row.querySelectorAll('td')[2]?.textContent), 0),
      roleShortageSum: roles.reduce((sum, row) => sum + number(row.querySelectorAll('td')[3]?.textContent), 0),
    };
  });
}

test.describe('Capacity Report Accuracy', () => {
  let testContext: TestDataContext;
  let testData: any;
  // 2026-11-23（I25）："总产能"卡片与"产能趋势"图都出自页面的这一次响应里的真实月度产能时间线
  let capacityResponse: Promise<import('@playwright/test').Response>;
  test.beforeEach(async ({ testDataHelpers, testHelpers, authenticatedPage }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('capaccuracy');
    // Create test data for capacity report testing
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 4,
      people: 6,
      assignments: 10
    });
    await testHelpers.navigateTo('/reports');
    const capacityTab = authenticatedPage.locator('button:has-text("Capacity Report"), button:has-text("Capacity")').first();
    await expect(capacityTab).toBeVisible({ timeout: 30000 });
    capacityResponse = authenticatedPage.waitForResponse(
      (res) => res.url().includes(CAPACITY_API) && res.request().method() === 'GET'
    );
    await capacityTab.click();
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });

  test(`${tags.reports} should display accurate capacity summary metrics`, async ({ authenticatedPage }) => {
    await expect(authenticatedPage.locator('.summary-card')).toHaveCount(4, { timeout: 20000 });
    for (const title of SUMMARY_TITLES) {
      await expect(card(authenticatedPage, title).locator('.metric')).toHaveText(/\S/);
    }
    await expect(card(authenticatedPage, 'Total Capacity').locator('.metric')).toHaveText(/\d+\s*hours/);
    // The test people are available resources: they are counted.
    const snapshot = await readSummaryAndTables(authenticatedPage);
    expect(snapshot.cardTotal).toBeGreaterThan(0);
    expect(snapshot.cardPeople).toBeGreaterThanOrEqual(testData.people.length);
    expect(snapshot.cardRoles).toBeGreaterThan(0);
  });

  test(`${tags.reports} should display capacity charts with data`, async ({ authenticatedPage }) => {
    // 2026-11-23（I25）：柱状图带单位。2026-11-24（I28）：角色图从"每天"改成"所选日期内"
    // 2026-11-25（I35）：删掉"人员日工时"图（每人每日工时在下面的表里），角色图改成产能 vs 需求两根柱
    for (const title of ['Capacity and Demand by Role (Selected Range)', 'Capacity Trend Over Time']) {
      await expect(chart(authenticatedPage, title)).toBeVisible({ timeout: 20000 });
      // 图例项里的小图标也带 .recharts-surface 类；画布取 role="application" 的那个（I35 图例）
      await expect(chart(authenticatedPage, title).locator('svg.recharts-surface[role="application"]')).toBeVisible();
    }
    // The role chart draws two series; a rendered frame with no bars means the
    // response never reached the chart (Recharts animates, so poll).
    await expect(chart(authenticatedPage, 'Capacity and Demand by Role (Selected Range)').locator('.recharts-bar-rectangle')).not.toHaveCount(0, { timeout: 15000 });
  });

  test(`${tags.reports} should display capacity tables with realistic data`, async ({ authenticatedPage }) => {
    const peopleRows = authenticatedPage.locator(`${PEOPLE_TABLE} tbody tr`);
    // The table shell is visible before the report response fills it — poll
    // until the rows land (2026-11-22 w5 probe: an immediate count() read 0).
    await expect.poll(() => peopleRows.count(), { timeout: 15000 }).toBeGreaterThanOrEqual(testData.people.length);
    expect(await headers(authenticatedPage, PEOPLE_TABLE, 4)).toEqual(['Name', 'Daily Hours', 'Availability', 'Status']);
    const names = (await peopleRows.locator('td:first-child').allTextContents()).map((text) => text.trim());
    expect(testData.people.some((person: any) => names.includes(person.name))).toBe(true);
    for (const row of await peopleRows.all()) {
      await expect(row.locator('td').nth(1)).toHaveText(/\d+(\.\d+)?\s*hrs\/day/);
      await expect(row.locator('td').nth(2)).toHaveText(/\d+%/);
      // 2026-11-25（I35）：状态是本地化标签（英文端句首大写），不允许露出原始枚举（全大写）；
      // 服务端会产生的五种值都要有词条，否则会掉回原始枚举
      await expect(row.locator('td').nth(3)).toHaveText(/^(Available|Unavailable|Fully allocated|Partially allocated|Over-allocated|Under-allocated)$/);
    }

    const roleRows = authenticatedPage.locator(`${ROLE_TABLE} tbody tr`);
    expect(await roleRows.count()).toBeGreaterThan(0);
    // 2026-11-24（I28）：角色表是所选日期内的小时——产能 / 需求，以及按月分别取、不抵消的
    // 缺口 / 富余；状态看最缺的那个月。此前是"每天"的快照，且用不看时间的 FTE 换算。
    // 表头不带单位（单位在表题里）：8 列在 1366 宽度下才放得下、不折行
    expect(await headers(authenticatedPage, ROLE_TABLE, 7)).toEqual([
      'Role', 'Capacity', 'Demand', 'Shortage', 'Surplus', 'Worst Month', 'Status',
    ]);
    for (const row of await roleRows.all()) {
      const cells = row.locator('td');
      const [capacity, demand, shortage, surplus] = await Promise.all(
        [1, 2, 3, 4].map(async (index) => Number((await cells.nth(index).textContent())?.trim()))
      );
      expect([capacity, demand, shortage, surplus].every(Number.isFinite)).toBe(true);
      expect(capacity).toBeGreaterThanOrEqual(0);
      expect(demand).toBeGreaterThanOrEqual(0);
      expect(shortage).toBeGreaterThanOrEqual(0);
      expect(surplus).toBeGreaterThanOrEqual(0);
      // 各月缺口之和 − 各月富余之和 = 需求 − 产能（整段净额）；逐行取整，允许 2 小时误差
      expect(Math.abs((shortage - surplus) - (demand - capacity))).toBeLessThanOrEqual(2);
      await expect(cells.nth(6)).toHaveText(/\S/);
    }
  });

  test(`${tags.reports} should validate capacity calculations are reasonable`, async ({ authenticatedPage }) => {
    await expect(authenticatedPage.locator('.summary-card')).toHaveCount(4, { timeout: 20000 });
    await expect
      .poll(async () => (await readSummaryAndTables(authenticatedPage)).peopleRows, { timeout: 15000 })
      .toBeGreaterThanOrEqual(testData.people.length);
    // The cards are summaries of the response behind the tab, not independent numbers.
    // 2026-11-23（I25）："Total Capacity" is the total over the selected dates — the sum of
    // the real monthly capacity timeline the page received.
    // 2026-11-24（I28）：角色表的产能也是所选日期内的小时，各角色之和 = 时间线之和
    // （每个人的产能只归一个角色）；逐行取整，允许每行 1 小时误差
    const snapshot = await readSummaryAndTables(authenticatedPage);
    expect(snapshot.roleRows).toBeGreaterThan(0);
    const body = await (await capacityResponse).json();
    const timeline = body.data.timeline as Array<{ period: string; capacity?: number }>;
    expect(timeline.length).toBeGreaterThan(0);
    const timelineSum = timeline.reduce((sum, point) => sum + (Number(point.capacity) || 0), 0);
    expect(snapshot.cardTotal).toBe(timelineSum);
    expect(Math.abs(snapshot.cardTotal - snapshot.roleCapacitySum)).toBeLessThanOrEqual(snapshot.roleRows);
    // 峰值月份 = 时间线里产能最高的那个月（并列取先出现的），不再写死 N/A
    const peak = timeline.reduce((best, point) => ((Number(point.capacity) || 0) > (Number(best.capacity) || 0) ? point : best), timeline[0]);
    const [peakYear, peakMonth] = peak.period.split('-').map(Number);
    const expectedPeak = new Date(peakYear, peakMonth - 1).toLocaleDateString('en-US', { month: 'short', year: 'numeric' });
    await expect(card(authenticatedPage, 'Peak Month').locator('.metric')).toHaveText(expectedPeak);
    expect(snapshot.cardRoles).toBe(snapshot.roleRows);
    expect(snapshot.cardPeople).toBe(snapshot.peopleRows);
  });

  test(`${tags.reports} ${tags.api} should verify API data consistency`, async ({ apiContext }) => {
    const response = await apiContext.get(CAPACITY_API);
    expect(response.status()).toBe(200);
    const body = await response.json();
    expect(body.success).toBe(true);
    const { byRole, summary, utilizationData } = body.data;

    expect(Array.isArray(byRole)).toBe(true);
    expect(byRole.length).toBeGreaterThan(0);
    for (const role of byRole) {
      expect(role).toHaveProperty('role');
      expect(role.people_count).toBeGreaterThanOrEqual(0);
      // Each figure is rounded on its own, so allow one unit of rounding.
      expect(Math.abs(role.available - (role.capacity - role.utilized))).toBeLessThanOrEqual(1);
      expect(role.shortage_hours).toBeGreaterThanOrEqual(0);
      expect(role.surplus_hours).toBeGreaterThanOrEqual(0);
    }
    // The summary is a count over the same response.
    expect(summary.totalGaps).toBe(byRole.filter((role: any) => role.status === 'GAP').length);
    expect(summary.totalTight).toBe(byRole.filter((role: any) => role.status === 'TIGHT').length);
    expect(summary.totalGaps + summary.totalTight).toBeLessThanOrEqual(byRole.length);
    // 2026-11-24（I28）：缺口 / 富余小时是各角色各月之和（不抵消）——与缺口分析页同一个数
    const sum = (field: string) => byRole.reduce((total: number, role: any) => total + role[field], 0);
    expect(Math.abs(summary.totalGapHours - sum('shortage_hours'))).toBeLessThanOrEqual(0.05 * byRole.length + 0.01);
    expect(Math.abs(summary.unutilizedHours - sum('surplus_hours'))).toBeLessThanOrEqual(0.05 * byRole.length + 0.01);
    expect(summary.overAllocated).toBe(
      utilizationData.filter((person: any) => person.allocation_status === 'OVER_ALLOCATED').length
    );
    expect(summary.underAllocated).toBe(
      utilizationData.filter((person: any) => person.allocation_status === 'PARTIALLY_ALLOCATED').length
    );
  });

  test(`${tags.reports} should handle date filtering accurately`, async ({ authenticatedPage }) => {
    // 2026-11-24（I28）：角色表的数值跟着日期范围走。缺省窗口（本月起四个月）里有测试数据
    // 建出来的分配；2000 年 1 月没有任何分配，需求与缺口都应该是 0
    await expect
      .poll(async () => (await readSummaryAndTables(authenticatedPage)).roleDemandSum, { timeout: 20000 })
      .toBeGreaterThan(0);

    const dates = authenticatedPage.locator('.report-filters input[type="date"]');
    await expect(dates).toHaveCount(2);
    await dates.nth(0).fill('2000-01-01');
    await dates.nth(1).fill('2000-01-31');
    const filtered = authenticatedPage.waitForResponse(
      (res) =>
        res.url().includes(CAPACITY_API) &&
        res.url().includes('startDate=2000-01-01') &&
        res.url().includes('endDate=2000-01-31')
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    expect((await filtered).status()).toBe(200);
    // The tab re-renders from the filtered response.
    await expect(authenticatedPage.locator('.summary-card')).toHaveCount(4, { timeout: 20000 });
    await expect
      .poll(async () => {
        const snapshot = await readSummaryAndTables(authenticatedPage);
        return [snapshot.roleDemandSum, snapshot.roleShortageSum];
      }, { timeout: 15000 })
      .toEqual([0, 0]);
  });
});
