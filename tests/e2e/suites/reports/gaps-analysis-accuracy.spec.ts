/**
 * Gaps Analysis Report Accuracy Tests
 * 2026-11-24（I28）重写断言：此前多数用例靠 `if (visible)` / `if (data.gaps)` 包着，页面没画出来、
 * 接口字段不存在时一条断言都不做。现在按页面收到的那一份数据核对：
 *  - 卡片 = 接口汇总；换日期范围，卡片跟着变（这一页最初的诉求）；
 *  - 角色图的柱数 = 有需求或有产能的角色数；项目图 / 项目清单与"存在缺口项目数"同源；
 *  - 接口：缺口与富余不抵消但两者的差等于 需求 − 产能；汇总 = 各角色之和。
 * 测试条数不变（集合台账按条数对账）。
 */
import { test, expect, tags } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';

const GAPS_API = '/api/reporting/gaps';

type GapSummary = {
  totalGapHours: number;
  projectsWithGaps: number;
  rolesWithGaps: number;
  unutilizedHours: number;
};
type GapRole = {
  role_name: string;
  people_count: number;
  total_demand_hours: number;
  total_capacity_hours: number;
  shortage_hours: number;
  surplus_hours: number;
  unscheduled_demand_fte: number;
  peak_shortage_month: string | null;
  peak_shortage_fte: number;
  status: 'GAP' | 'TIGHT' | 'OK';
};

test.describe('Gaps Analysis Report Accuracy', () => {
  let testContext: TestDataContext;
  let testData: any;
  test.beforeEach(async ({ testDataHelpers, testHelpers, authenticatedPage }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('gapsaccuracy');
    // 12 条 20%~70% 的分配（今天 ~ 下个月）压在 4 个人身上 → 缺省窗口里有缺口
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 6,
      people: 4,
      // 6 × 4 project/person pairs repeat after lcm = 12; asking for 20 used
      // to create 12 and silently drop 8 on ASSIGNMENT_DUPLICATE.
      assignments: 12
    });
    await testHelpers.navigateTo('/reports');
    await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
    // Switch to Gaps Report tab
    const gapsTab = authenticatedPage.locator('button:has-text("Gaps Report"), button:has-text("Gaps Analysis"), button:has-text("Gaps")').first();
    await gapsTab.click();
    await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
    // 等缺口页签自己的卡片画出来。"网络空闲"不等页面切换：正文开始时页面上可能还是上一个页签的内容，
    // 按"可见才断言"写的用例会整段空转（利用率报表那条用例 2026-12-01 实录）。
    await expect(authenticatedPage.locator('.summary-card:has-text("Total Gap in Hours")')).toBeVisible({ timeout: 15000 });
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });

  const card = (page: import('@playwright/test').Page, title: string) =>
    page.locator('.summary-card').filter({ hasText: title });
  const cardValue = async (page: import('@playwright/test').Page, title: string) =>
    Number(((await card(page, title).locator('.metric').textContent()) ?? '').replace(/[^\d.-]/g, ''));
  const chart = (page: import('@playwright/test').Page, title: string) =>
    page.locator('.chart-container').filter({ has: page.getByRole('heading', { name: title }) });
  const section = (page: import('@playwright/test').Page, title: string) =>
    page.locator('.actionable-table-container').filter({ hasText: title });

  test(`${tags.reports} should display gaps summary metrics`, async ({
    authenticatedPage,
    apiContext
  }) => {
    // 卡片是接口汇总的展示：总缺口 / 缺口项目数 / 缺口角色数 逐一等于接口的数
    const expected = async (query: string): Promise<GapSummary> => {
      const response = await apiContext.get(`${GAPS_API}${query}`);
      expect(response.status()).toBe(200);
      return (await response.json()).data.summary;
    };
    const expectCards = async (summary: GapSummary) => {
      await expect.poll(() => cardValue(authenticatedPage, 'Total Gap in Hours'), { timeout: 20000 }).toBe(Math.round(summary.totalGapHours));
      await expect(card(authenticatedPage, 'Total Gap in Hours')).toContainText(/hours/);
      await expect.poll(() => cardValue(authenticatedPage, '# Projects with Gaps')).toBe(summary.projectsWithGaps);
      await expect.poll(() => cardValue(authenticatedPage, '# Roles with Gaps')).toBe(summary.rolesWithGaps);
      await expect.poll(() => cardValue(authenticatedPage, '# Unutilized Hours')).toBe(Math.round(summary.unutilizedHours));
    };

    // 缺省窗口：测试数据的分配都在里面 → 有缺口。
    // 标尺取页面自己收到的那份响应（点"刷新"重发一次、等它回来），不另发请求取数：两次请求之间，
    // 并行的别的用例在增删数据，页面已显示的数和后取的数就对不上——卡片不会自己重取，轮询也等不到
    // （需求报表那条用例 2026-12-01 全量运行实录：首次 4512 对 3341，重试通过）。页面默认窗口是
    // 本月 1 日 ~ 未来三个月末，不拿不带参数的接口当缺省——两边的缺省窗口不保证相同，月初会差 19 小时。
    // 先等页签初次取数渲染出来（卡片上有数字）再点刷新：否则"等响应"会抓到初次取数那一份，而页面随后
    // 渲染的是刷新那一份——两份之间别的用例增删了数据，数字就对不上（2026-12-01 实录：富余工时 15531 对
    // 12811，其余三张卡碰巧没变）。
    await expect(card(authenticatedPage, 'Total Gap in Hours').locator('.metric')).toHaveText(/\d/, { timeout: 15000 });
    const defaultRefreshed = authenticatedPage.waitForResponse(
      (res) => res.url().includes(GAPS_API) && res.request().method() === 'GET'
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    const defaultResponse = await defaultRefreshed;
    expect(defaultResponse.status()).toBe(200);
    const defaults = ((await defaultResponse.json()).data.summary) as GapSummary;
    expect(defaults.totalGapHours).toBeGreaterThan(0);
    await expectCards(defaults);

    // I28 的原始诉求：换日期范围，卡片必须跟着变。2000 年 1 月没有任何分配 → 缺口为 0
    const dates = authenticatedPage.locator('.report-filters input[type="date"]');
    await expect(dates).toHaveCount(2);
    await dates.nth(0).fill('2000-01-01');
    await dates.nth(1).fill('2000-01-31');
    const refreshed = authenticatedPage.waitForResponse(
      (res) => res.url().includes(GAPS_API) && res.url().includes('startDate=2000-01-01') && res.request().method() === 'GET'
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    expect((await refreshed).status()).toBe(200);
    const year2000 = await expected('?startDate=2000-01-01&endDate=2000-01-31');
    expect(year2000.totalGapHours).toBe(0);
    expect(year2000.totalGapHours).not.toBe(defaults.totalGapHours);
    await expectCards(year2000);
    // 富余还在：那一个月的人仍然有产能
    expect(year2000.unutilizedHours).toBeGreaterThan(0);
  });

  test(`${tags.reports} should display gaps by role table`, async ({
    authenticatedPage
  }) => {
    // Gaps-by-role is no longer a Role/Demand/Capacity/Gap/Status table — the
    // report renders role cards (critical shortages / adequate capacity).
    // Two actionable containers render (Projects first, Roles second) —
    // anchor by section title instead of positional .first().
    const roles = section(authenticatedPage, 'Actionable Roles');
    await roles.waitFor({ state: 'visible', timeout: 15000 });
    const items = roles.locator('.actionable-item');
    await expect(items.first()).toBeVisible({ timeout: 10000 });
    const firstCard = items.first();
    await expect(firstCard.locator('strong')).not.toBeEmpty();
    await expect(firstCard.locator('.item-detail')).toContainText(/\d/);
  });

  test(`${tags.reports} should display gap visualization chart`, async ({
    authenticatedPage,
    apiContext
  }) => {
    const response = await apiContext.get(GAPS_API);
    expect(response.status()).toBe(200);
    const roles = ((await response.json()).data.capacityGaps as GapRole[])
      .filter((role) => role.total_demand_hours > 0 || role.total_capacity_hours > 0 || role.unscheduled_demand_fte > 0);

    // 角色图：有需求或有产能的角色各一根柱子
    const roleChart = chart(authenticatedPage, 'Gaps by Role');
    await expect(roleChart).toBeVisible({ timeout: 15000 });
    await expect(roleChart.locator('svg.recharts-surface')).toBeVisible();
    await expect(roleChart.locator('.recharts-bar-rectangle')).toHaveCount(roles.length, { timeout: 15000 });
    // 角色清单：有缺口的角色都在"严重短缺"里（文案写明缺多少小时、最缺的是哪个月）；
    // 页面把小时取整后再判断，这里按同样的口径数
    const shortageRoles = roles.filter((role) => Math.round(role.shortage_hours) > 0).length;
    const criticalItems = section(authenticatedPage, 'Actionable Roles').locator('.actionable-item.danger');
    await expect(criticalItems).toHaveCount(shortageRoles, { timeout: 15000 });
    await expect(criticalItems.first().locator('.item-detail')).toContainText(/hours short \(worst in /);

    // 项目图 / 项目清单与"存在缺口项目数"同源：测试数据没有开放需求 → 0 根柱子 + 明确说明
    const projectChart = chart(authenticatedPage, 'Gaps by Project');
    await expect(projectChart).toBeVisible({ timeout: 15000 });
    const projectItems = section(authenticatedPage, 'Actionable Projects').locator('.actionable-item');
    const projectCount = await projectItems.count();
    await expect(projectChart.locator('.recharts-bar-rectangle')).toHaveCount(projectCount, { timeout: 15000 });
    await expect(projectChart.getByRole('note')).toHaveCount(projectCount === 0 ? 1 : 0);
    expect(await projectChart.getByRole('note').allTextContents()).toEqual(
      projectCount === 0 ? [expect.stringMatching(/No unassigned open demand/)] : []
    );
    expect(await cardValue(authenticatedPage, '# Projects with Gaps')).toBe(projectCount);
  });

  test(`${tags.reports} should show actionable recommendations`, async ({
    authenticatedPage
  }) => {
    // 有缺口的角色卡片提供"查看人员 / 增聘人员"两个入口
    const links = section(authenticatedPage, 'Actionable Roles').locator('.actionable-item.danger .item-actions a');
    await expect(links.first()).toBeVisible({ timeout: 15000 });
    expect(await links.count()).toBeGreaterThan(0);
    await expect(links.filter({ hasText: 'View People' }).first()).toBeVisible();
    await expect(links.filter({ hasText: 'Hire More' }).first()).toBeVisible();
  });

  test(`${tags.reports} ${tags.api} should verify gap calculations via API`, async ({
    apiContext
  }) => {
    const response = await apiContext.get(GAPS_API);
    expect(response.status()).toBe(200);
    const { data } = await response.json();
    const roles = data.capacityGaps as GapRole[];
    expect(roles.length).toBeGreaterThan(0);

    for (const role of roles) {
      // 缺口与富余都不为负；两者的差等于整段净额（需求 − 产能）
      expect(role.shortage_hours).toBeGreaterThanOrEqual(0);
      expect(role.surplus_hours).toBeGreaterThanOrEqual(0);
      expect(Math.abs((role.shortage_hours - role.surplus_hours) - (role.total_demand_hours - role.total_capacity_hours))).toBeLessThanOrEqual(0.05);
      // 状态为缺口的角色：要么某个月缺超过半个人，要么这个角色没有人却有需求
      expect(role.status === 'GAP' ? (role.peak_shortage_fte > 0.5 || role.people_count === 0) : true).toBe(true);
      expect(role.status === 'TIGHT' ? role.peak_shortage_fte > 0 : true).toBe(true);
      expect(['GAP', 'TIGHT', 'OK']).toContain(role.status);
    }
    // 汇总是同一份响应里各角色之和
    const sum = (field: keyof GapRole) => roles.reduce((total: number, role: GapRole) => total + Number(role[field]), 0);
    expect(Math.abs(data.summary.totalGapHours - sum('shortage_hours'))).toBeLessThanOrEqual(0.05 * roles.length + 0.01);
    expect(Math.abs(data.summary.unutilizedHours - sum('surplus_hours'))).toBeLessThanOrEqual(0.05 * roles.length + 0.01);
    expect(data.summary.rolesWithGaps).toBe(roles.filter((role: GapRole) => role.status === 'GAP').length);
    // 12 条分配压在 4 个人身上：缺省窗口里一定有缺口
    expect(data.summary.totalGapHours).toBeGreaterThan(0);
    expect(roles.some((role: GapRole) => role.status === 'GAP')).toBe(true);
  });

  test(`${tags.reports} should highlight critical gaps`, async ({
    authenticatedPage
  }) => {
    // 短缺角色卡片带危险色（红左边条）；产能充足的角色是绿色
    const dangerItems = section(authenticatedPage, 'Actionable Roles').locator('.actionable-item.danger');
    await expect(dangerItems.first()).toBeVisible({ timeout: 15000 });
    expect(await dangerItems.count()).toBeGreaterThan(0);
  });

  test(`${tags.reports} should filter gaps by severity`, async ({
    authenticatedPage,
    testHelpers
  }) => {
    // Look for severity filter
    const severityFilter = authenticatedPage.locator('select:has-text("Severity"), button:has-text("Critical"), button:has-text("All Gaps")');
    if (await severityFilter.isVisible()) {
      const table = authenticatedPage.locator('table').first();
      const initialRowCount = await table.locator('tbody tr').count();
      // Should have some rows initially
      expect(initialRowCount).toBeGreaterThan(0);
      // Apply critical filter
      if (await severityFilter.first().getAttribute('role') === 'combobox') {
        // It's a select dropdown
        await severityFilter.selectOption({ label: 'Critical' });
      } else {
        // It's a button
        await severityFilter.first().click();
      }
      await authenticatedPage.waitForLoadState("networkidle", { timeout: 10000 }).catch(() => {});
      // Check filtered results
      const filteredRowCount = await table.locator('tbody tr').count();
      expect(filteredRowCount).toBeLessThanOrEqual(initialRowCount);
      // If we have critical gaps, verify they are indeed critical
      if (filteredRowCount > 0) {
        const firstRow = table.locator('tbody tr').first();
        const gapCell = firstRow.locator('td').nth(3);
        const gapText = await gapCell.textContent();
        const gapValue = parseFloat(gapText?.match(/\d+\.?\d*/)?.[0] || '0');
        // Critical gaps are typically large
        expect(gapValue).toBeGreaterThan(20); // Arbitrary threshold for critical
      }
      // Verify no errors
      await testHelpers.verifyNoErrors();
    }
  });

  test(`${tags.reports} should show the monthly gap trend built from the timeline the page received`, async ({
    authenticatedPage,
  }) => {
    // 2026-11-24（I27）：这张图原先按 ×0.8 / ×0.5 编两个点、标题写"(Projected)"；旧用例找的是
    // "Projection / Gap Over Time" 两个并不存在的标题，找不到就一条断言都不做。
    const refreshed = authenticatedPage.waitForResponse(
      (res) => res.url().includes(GAPS_API) && res.request().method() === 'GET'
    );
    await authenticatedPage.getByRole('button', { name: 'Refresh' }).click();
    const body = await (await refreshed).json();
    const timeline = body.data.timeline as Array<{
      period: string;
      demand_hours: number;
      capacity_hours: number;
      gap_hours: number;
    }>;
    expect(timeline.length).toBeGreaterThan(0);
    for (const entry of timeline) {
      expect(entry.gap_hours).toBe(entry.demand_hours - entry.capacity_hours);
    }

    const trendChart = chart(authenticatedPage, 'Monthly Gap Trend');
    await expect(trendChart).toBeVisible({ timeout: 20000 });
    // 三条线（需求 / 产能 / 缺口），每条线的点数等于时间线的月数；零线区分"缺口"与"富余"。
    // Recharts 3 把点画在独立的 .recharts-line-dots 层里（不在 .recharts-line 之下）。
    await expect(trendChart.locator('.recharts-line')).toHaveCount(3, { timeout: 15000 });
    const dotLayers = trendChart.locator('.recharts-line-dots');
    await expect(dotLayers).toHaveCount(3);
    for (const layer of await dotLayers.all()) {
      await expect(layer.locator('.recharts-dot')).toHaveCount(timeline.length);
    }
    await expect(trendChart.locator('.recharts-reference-line')).toHaveCount(1);
    for (const name of ['Demand', 'Capacity', 'Gap']) {
      await expect(trendChart.locator('.recharts-legend-item-text', { hasText: name })).toBeVisible();
    }
  });

  test(`${tags.reports} should provide gap resolution options`, async ({
    authenticatedPage
  }) => {
    // 短缺角色的卡片提供两个入口：查看人员 / 增聘人员，都带着这次的缺口小时与日期范围
    const roles = section(authenticatedPage, 'Actionable Roles');
    await roles.waitFor({ state: 'visible', timeout: 15000 });
    const links = roles.locator('.actionable-item.danger .item-actions a');
    await expect(links.first()).toBeVisible({ timeout: 10000 });
    expect(await links.count()).toBeGreaterThan(0);
    expect(await links.first().getAttribute('href')).toMatch(/^\/people\?/);
    // 项目区：每张项目卡两个入口；没有开放需求时写明"没有未分配的开放需求"
    const projects = section(authenticatedPage, 'Actionable Projects');
    const projectItems = projects.locator('.actionable-item');
    const projectCount = await projectItems.count();
    await expect(projects.locator('.item-actions a')).toHaveCount(projectCount * 2);
    await expect(projects.getByRole('note')).toHaveCount(projectCount === 0 ? 1 : 0);
  });
});
