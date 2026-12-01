/**
 * Export Scenario Feature Test Suite
 * (modernized 2026-09-26, L4 harvest slice 6 — import-export self-sufficiency)
 *
 * The old version failed 11/11 in beforeEach on a fabricated
 * `[data-testid="export-section"]` and never reached the export tab
 * (import is the DEFAULT tab on /import). Anchored to the real
 * ImportUnified.tsx contract:
 *
 * - `/import?tab=export` selects the export tab directly
 *   (useBookmarkableTabs syncs the `tab` URL param)
 * - the export card is `.import-card.export-section` — no testid exists
 * - the scenario select is the only select in the
 *   "Choose Scenario to Export:" form-group
 * - assignment/phase checkboxes sit behind the "Show Options"
 *   disclosure button (aria-label anchors)
 * - the export button shares its text with the card heading (strict-mode
 *   unsafe) — select it by aria-label instead
 * - failures surface inside OperationProgress (no alert()): an aborted
 *   request renders "No response from server..." plus a Retry button
 * - server sheet contract (ImportController.exportScenarioData):
 *   Projects, Rosters, Standard Allocations, [Project Assignments],
 *   [Project Phase Timelines], Export Metadata — filename
 *   `{name}_export_{date}.xlsx`, metadata row Export Type =
 *   'Capacinator Scenario Export'
 */
import { test, expect, tags } from '../../../fixtures';
import { TestDataContext } from '../../../utils/test-data-helpers';
import fs from 'fs/promises';
import path from 'path';
import ExcelJS from 'exceljs';
import { fileURLToPath } from 'url';
const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

test.describe('Export Scenario Functionality', () => {
  let testContext: TestDataContext;
  let downloadDir: string;

  // Stable anchors into the export tab of ImportUnified.tsx
  const exportCard = () => page.locator('.import-card.export-section');
  const scenarioTrigger = () => page.locator('[data-testid="export-scenario-select"]');
  // 自绘下拉（I43）：打开列表，返回菜单项（首项是"当前场景"占位）
  const openScenarioList = async () => {
    await scenarioTrigger().click();
    const options = page.getByRole('option');
    await expect(options.first()).toBeVisible({ timeout: 10000 });
    return options;
  };
  const showOptionsButton = () => page.locator('button[aria-label="Show export options"]');
  const includeAssignmentsCheckbox = () =>
    page.locator('.checkbox-label:has-text("Include Project Assignments") input');
  const includePhasesCheckbox = () =>
    page.locator('.checkbox-label:has-text("Include Phase Timelines") input');
  const exportButton = () =>
    page.locator('button[aria-label="Export selected scenario data as Excel file"]');

  let page: import('@playwright/test').Page;
  /** 本用例上下文自己建的那条分支场景：下拉里要选它，不按位置选 */
  let ownScenario: { id: string; name: string };
  // 每条用例一个唯一前缀（场景名按前缀生成）。固定前缀"export"时，上一条用例清理超时会留下同名的
  // "export-Scenario-1"，下一条按名字选就撞车（2026-12-01 全量验证实录：期望 1 个选项、实得 2 个）
  const uniquePrefix = () => `export-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 6)}`;

  test.beforeEach(async ({ testDataHelpers, testHelpers, authenticatedPage }) => {
    page = authenticatedPage;
    testContext = testDataHelpers.createTestContext(uniquePrefix());

    // A branch scenario beside the seed Baseline gives the dropdown a real
    // second entry (selection/switching tests) — assignments copied from
    // parent by branchFromParent keep the export sheets non-empty.
    const bulk = await testDataHelpers.createBulkTestData(testContext, {
      projects: 2,
      people: 3,
      assignments: 4,
      scenarios: 1
    });
    ownScenario = bulk.scenarios[0];

    downloadDir = path.join(__dirname, '../../../test-results', `export-${Date.now()}`);
    await fs.mkdir(downloadDir, { recursive: true });

    await testHelpers.navigateTo('/import?tab=export');
    await expect(exportCard()).toBeVisible();
    await expect(scenarioTrigger()).toBeVisible();
  });

  test.afterEach(async ({ testDataHelpers }) => {
    await testDataHelpers.cleanupTestContext(testContext).catch(() => {});
    await fs.rm(downloadDir, { recursive: true, force: true }).catch(() => {});
  });

  /** Click export, capture the download, return the saved path. */
  async function exportAndSave(): Promise<string> {
    // 导出由服务端现场生成 xlsx:并行 lane(workers=5)下 10s 动作超时常在
    // 下载事件前触发(全套实测、单跑即过)。这里只等下载事件,给 30s 预算。
    const downloadPromise = page.waitForEvent('download', { timeout: 30000 });
    await exportButton().click();
    const download = await downloadPromise;
    const target = path.join(downloadDir, download.suggestedFilename());
    await download.saveAs(target);
    return target;
  }

  test(`${tags.smoke} should display export scenario section`, async () => {
    await expect(page.locator('h2', { hasText: 'Export Data' })).toBeVisible();
    await expect(page.locator('h3', { hasText: 'Export Scenario Data' })).toBeVisible();
    await expect(
      page.getByText('Export current scenario data in re-importable Excel format')
    ).toBeVisible();

    // Placeholder (Current: …) + at least Baseline and the branch scenario
    const scenarioOptions = await openScenarioList();
    const optionCount = await scenarioOptions.count();
    expect(optionCount).toBeGreaterThanOrEqual(3);
    await page.keyboard.press('Escape');

    await expect(exportButton()).toBeVisible();
    await expect(exportButton()).toBeEnabled();
  });

  test(`${tags.critical} should export current scenario data successfully`, async () => {
    // Options disclosure: both checkboxes default to checked
    await showOptionsButton().click();
    await expect(includeAssignmentsCheckbox()).toBeChecked();
    await expect(includePhasesCheckbox()).toBeChecked();

    const savedPath = await exportAndSave();

    const stats = await fs.stat(savedPath);
    expect(stats.size).toBeGreaterThan(1000);

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(savedPath);

    const worksheetNames = workbook.worksheets.map(ws => ws.name);
    expect(worksheetNames).toContain('Projects');
    expect(worksheetNames).toContain('Rosters');
    expect(worksheetNames).toContain('Export Metadata');
    expect(worksheetNames).toContain('Project Assignments');

    const projectsSheet = workbook.getWorksheet('Projects');
    expect(projectsSheet!.rowCount).toBeGreaterThan(1);

    const metadataSheet = workbook.getWorksheet('Export Metadata');
    let foundExportType = false;
    metadataSheet!.eachRow((row, rowNumber) => {
      if (rowNumber > 1) {
        const property = row.getCell(1).value?.toString();
        const value = row.getCell(2).value?.toString();
        if (property === 'Export Type' && value === 'Capacinator Scenario Export') {
          foundExportType = true;
        }
      }
    });
    expect(foundExportType).toBe(true);

    await expect(page.getByText('Export completed successfully')).toBeVisible();
  });

  test(`should export a specific scenario when selected`, async () => {
    // 按名字选本用例自己建的分支场景。自绘下拉（I43）首项是"当前场景"占位；但并行时列表里
    // 混着别的用例的临时场景，按位置取"第一条真实场景"可能选中别人的——对方清理数据后它就
    // 没了，导出请求 404、下载永远不来（2026-12-01 全量验证实录，服务端日志有那条 404）。
    const options = await openScenarioList();
    expect(await options.count(), 'no real scenario option in export dropdown').toBeGreaterThan(1);
    const ownOption = options.filter({ hasText: ownScenario.name });
    await expect(ownOption).toHaveCount(1);
    const pickedLabel = ((await ownOption.textContent()) || '').trim();
    await ownOption.click();
    await expect(scenarioTrigger()).toContainText(pickedLabel);

    const savedPath = await exportAndSave();

    // Server filename contract: {scenario}_export_{date}.xlsx
    const filename = path.basename(savedPath);
    expect(filename).toMatch(/\.xlsx$/);
    expect(filename).toContain('export');

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(savedPath);
    expect(workbook.getWorksheet('Export Metadata')).toBeDefined();
  });

  test(`should omit optional sheets when both export options are unchecked`, async () => {
    await showOptionsButton().click();
    await includeAssignmentsCheckbox().uncheck();
    await includePhasesCheckbox().uncheck();

    const savedPath = await exportAndSave();

    const workbook = new ExcelJS.Workbook();
    await workbook.xlsx.readFile(savedPath);
    const worksheetNames = workbook.worksheets.map(ws => ws.name);

    expect(worksheetNames).toContain('Projects');
    expect(worksheetNames).toContain('Rosters');
    expect(worksheetNames).toContain('Export Metadata');
    expect(worksheetNames).not.toContain('Project Assignments');
    expect(worksheetNames).not.toContain('Project Phase Timelines');
  });

  test(`should be keyboard accessible`, async () => {
    // 自绘下拉（I43）：触发钮本身可聚焦（按钮）
    await scenarioTrigger().focus();
    await expect(scenarioTrigger()).toBeFocused();

    // Disclosure reveals the checkboxes; Space toggles
    await showOptionsButton().click();
    await includeAssignmentsCheckbox().focus();
    await expect(includeAssignmentsCheckbox()).toBeFocused();
    await page.keyboard.press('Space');
    await expect(includeAssignmentsCheckbox()).not.toBeChecked();

    // DOM tab order: assignments checkbox → phases checkbox → export button
    await page.keyboard.press('Tab');
    await expect(includePhasesCheckbox()).toBeFocused();
    await page.keyboard.press('Tab');
    await expect(exportButton()).toBeFocused();
    await expect(exportButton()).toBeEnabled();
  });

  test(`should surface loading state while export runs`, async () => {
    // Hold the export request long enough to observe the progress UI
    await page.route('**/api/import/export/scenario*', async route => {
      await new Promise(resolve => setTimeout(resolve, 1500));
      await route.continue();
    });

    await exportButton().click();

    // While running: button replaced by OperationProgress with its message
    await expect(page.getByText('Preparing scenario export...')).toBeVisible();
    await expect(exportButton()).toBeHidden();

    // Completion restores a success state
    await expect(page.getByText('Export completed successfully')).toBeVisible({
      timeout: 15000
    });
  });

  test(`should handle export errors gracefully`, async () => {
    await page.route('**/api/import/export/scenario*', route => route.abort('failed'));

    await exportButton().click();

    // Error surfaces in OperationProgress (no browser alert)
    await expect(
      page.getByText('No response from server. Please check your connection')
    ).toBeVisible({ timeout: 10000 });

    // Retry is offered for a failed export
    await expect(page.locator('button', { hasText: 'Retry' }).first()).toBeVisible();
  });

  test(`should work on mobile viewport`, async () => {
    await page.setViewportSize({ width: 375, height: 667 });

    await expect(page.locator('h3', { hasText: 'Export Scenario Data' })).toBeVisible();
    await expect(scenarioTrigger()).toBeVisible();
    await expect(exportButton()).toBeEnabled();

    const downloadPromise = page.waitForEvent('download');
    // click, not tap: the scenario-chrome context doesn't enable hasTouch,
    // and the layout adaptation is what this test is about
    await exportButton().click();
    const download = await downloadPromise;
    expect(download.suggestedFilename()).toMatch(/\.xlsx$/);
  });

  test(`${tags.slow} should export large datasets efficiently`, async ({ testDataHelpers }) => {
    test.setTimeout(90000);
    await testDataHelpers.createBulkTestData(testContext, {
      projects: 25,
      people: 50,
      // lcm(25, 50) = 50 unique project/person keys; the old 75 silently
      // dropped 25 on ASSIGNMENT_DUPLICATE. The export assertions only need a
      // large dataset, not a specific count.
      assignments: 50
    });

    await page.reload({ waitUntil: 'domcontentloaded' });
    await expect(exportCard()).toBeVisible();

    const startTime = Date.now();
    const savedPath = await exportAndSave();
    const exportTime = Date.now() - startTime;

    const stats = await fs.stat(savedPath);
    expect(stats.size).toBeGreaterThan(5000);
    expect(exportTime).toBeLessThan(30000);
  });

  test(`should only list valid scenarios in the dropdown`, async () => {
    const options = await openScenarioList();
    const labels = (await options.allTextContents()).map((text) => text.trim());

    // 首项是"当前场景"占位，其后至少 Baseline 与测试分支
    expect(labels.length).toBeGreaterThanOrEqual(3);
    expect(labels[0]).toContain('Current:');
    const realOptions = labels.slice(1);
    expect(realOptions.length).toBeGreaterThanOrEqual(2);
    for (const text of realOptions) {
      // 每个真实场景都带类型括号
      expect(text).toMatch(/\([^)]+\)/);
    }
    await page.keyboard.press('Escape');
  });

  test(`should keep export available when switching scenarios`, async () => {
    const initialText = ((await scenarioTrigger().textContent()) || '').trim();

    // 换成本用例自己的分支场景（首项是"当前场景"占位）；不按位置选，理由见上一条用例
    const options = await openScenarioList();
    expect(await options.count(), 'no alternative scenario to switch to').toBeGreaterThan(1);
    const ownOption = options.filter({ hasText: ownScenario.name });
    await expect(ownOption).toHaveCount(1);
    const picked = ((await ownOption.textContent()) || '').trim();
    await ownOption.click();

    expect(((await scenarioTrigger().textContent()) || '').trim()).not.toBe(initialText);
    await expect(scenarioTrigger()).toContainText(picked);
    await expect(exportButton()).toBeEnabled();
  });
});
