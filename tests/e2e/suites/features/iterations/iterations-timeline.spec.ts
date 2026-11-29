/**
 * Iterations timeline · the one smoke journey through the real page.
 *
 * The page has unit coverage for geometry, the pool predicate, the menu attach
 * and drag, and the states sweep renders both profiles — but until this spec
 * nothing clicked the whole loop on the real stack: the create dialog writes an
 * iteration, the timeline draws its bar, an unassigned demand shows up in the
 * left column, attaching it through the menu empties the pool, and clicking the
 * bar opens the drawer with that demand listed.
 *
 * The E2E seed ships no iterations and no lifecycle projects, and its demand
 * types are named "需求交付-E2E-…" — the create path only enables the lifecycle
 * for the exact type name "需求交付", so a project made from a seed type would
 * never enter the pool. The spec therefore creates its own demand type + subtype
 * through the API for the duration of the test and removes them afterwards.
 * The iteration itself is created through the form — that is the write path a
 * user takes, and it exercises the dialog's validation, the 201 response and the
 * React Query invalidation that makes the bar appear.
 */
import { test, expect, tags } from '../../../fixtures';

/** Local-date ISO, so a run near midnight does not shift the window a day. */
function iso(offsetDays: number): string {
  const d = new Date(Date.now() + offsetDays * 86400000);
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  const dd = String(d.getDate()).padStart(2, '0');
  return `${d.getFullYear()}-${mm}-${dd}`;
}

test.describe('Iterations timeline', () => {
  test(`${tags.smoke} ${tags.ui} creates an iteration, attaches a demand from the pool and opens the drawer`, async ({ authenticatedPage, apiContext }) => {
    const stamp = Date.now();
    const iterationName = `E2E iteration ${stamp}`;
    const iterationProject = `E2E portal ${stamp}`;
    const demandName = `E2E unassigned demand ${stamp}`;
    let projectId: string | null = null;
    let iterationId: string | null = null;
    let projectTypeId: string | null = null;
    let subTypeId: string | null = null;

    try {
      // 1) Create the iteration through the form, as a user would.
      await authenticatedPage.goto('/iterations');
      await expect(authenticatedPage.getByTestId('itp-pool')).toBeVisible({ timeout: 30000 });

      await authenticatedPage.getByTestId('it-new-iteration').click();
      const dialog = authenticatedPage.getByTestId('iteration-form-dialog');
      await expect(dialog).toBeVisible();

      await dialog.locator('#iteration-project').fill(iterationProject);
      await dialog.locator('#iteration-name').fill(iterationName);
      await dialog.locator('#iteration-start').fill(iso(-7));
      await dialog.locator('#iteration-end').fill(iso(7));
      // The project input opens its suggestion list on focus; a click on the
      // heading closes it without landing on an option or the footer.
      await dialog.getByRole('heading').first().click();
      await dialog.getByRole('button', { name: 'Save' }).click();
      await expect(dialog).toBeHidden();

      const bar = authenticatedPage.locator('[data-testid^="itl-bar-"]').filter({ hasText: iterationName });
      await expect(bar).toHaveCount(1);
      await expect(bar).toBeVisible();

      const listRes = await apiContext.get('/api/iterations');
      expect(listRes.ok()).toBe(true);
      const iterations = ((await listRes.json()) as any).data as Array<{ id: string; name: string }>;
      iterationId = iterations.find((it) => it.name === iterationName)?.id ?? null;
      expect(iterationId, 'created iteration is in the list').toBeTruthy();

      // 2) An unassigned demand, plus the lifecycle-enabled demand type it
      //    needs (see the header comment). Both live only for this test.
      const typeRes = await apiContext.post('/api/project-types', {
        data: { name: '需求交付', color_code: '#3B82F6' },
      });
      expect(typeRes.ok(), 'demand project type fixture').toBe(true);
      projectTypeId = ((await typeRes.json()) as any).id;
      expect(projectTypeId).toBeTruthy();

      const subRes = await apiContext.post('/api/project-sub-types', {
        data: { project_type_id: projectTypeId, name: `E2E demand subtype ${stamp}` },
      });
      expect(subRes.ok(), 'demand subtype fixture').toBe(true);
      subTypeId = ((await subRes.json()) as any).data.id;
      expect(subTypeId).toBeTruthy();

      const projectRes = await apiContext.post('/api/projects', {
        data: {
          name: demandName,
          project_type_id: projectTypeId,
          project_sub_type_id: subTypeId,
          location_id: 'loc-e2e-office',
          priority: 2,
          include_in_demand: true,
          aspiration_start: iso(-7),
          aspiration_finish: iso(30),
        },
      });
      expect(projectRes.ok(), 'demand fixture').toBe(true);
      projectId = ((await projectRes.json()) as any).data.id;
      expect(projectId).toBeTruthy();

      // 3) The demand appears in the pool; attach it through the grouped menu.
      await authenticatedPage.reload();
      const poolRow = authenticatedPage.getByTestId(`itp-row-${projectId}`);
      await expect(poolRow).toBeVisible({ timeout: 30000 });
      await poolRow.getByRole('button', { name: 'Attach' }).click();
      await authenticatedPage.getByTestId(`itp-attach-${projectId}-${iterationId}`).click();

      // A successful attach leaves the pool and lands on the timeline.
      await expect(poolRow).toBeHidden();

      // 4) Opening the bar shows the drawer with the attached demand.
      await bar.click();
      const drawer = authenticatedPage.getByTestId('itd-drawer');
      await expect(drawer).toBeVisible();
      await expect(authenticatedPage.getByTestId(`itd-item-${projectId}`)).toBeVisible();
      await expect(drawer.locator('#itd-title')).toHaveText(iterationName);

      // Six fixed checklist nodes are present; confirming one and undoing it
      // exercises the status endpoint without changing the demand.
      const fixedNodes = drawer.locator('[data-testid^="itd-ms-ms-"]');
      await expect(fixedNodes).toHaveCount(6);
      const integration = drawer.locator('[data-testid^="itd-ms-ms-integration-"]');
      await integration.getByRole('button', { name: 'Mark done' }).click();
      await expect(integration).toContainText('Done');
      await integration.getByRole('button', { name: 'Undo' }).click();
      await expect(integration).toContainText('Unscheduled');

      // Columns line up across row types. Each row used to size its own columns, so
      // the close node (no "Not applicable" button) pushed its date and its primary
      // action sideways compared with the other rows.
      const spread = (xs: number[]) => Math.max(...xs) - Math.min(...xs);
      const dateLefts = await drawer.locator('.itd-ms-date').evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
      expect(dateLefts.length, 'every node row shows a date cell').toBeGreaterThanOrEqual(6);
      expect(spread(dateLefts), 'date column edge across rows').toBeLessThanOrEqual(1);
      const confirmLefts = await drawer.getByRole('button', { name: 'Mark done' }).evaluateAll((els) => els.map((el) => el.getBoundingClientRect().left));
      expect(confirmLefts.length, 'rows with and without the secondary action both have the primary one').toBeGreaterThanOrEqual(2);
      expect(spread(confirmLefts), 'primary action edge across rows').toBeLessThanOrEqual(1);

      // Every diamond shape drawn on the timeline has exactly one name in the legend:
      // a scheduled node that is not due yet is "Upcoming", never "N/A / unscheduled".
      const legend = authenticatedPage.locator('.itl-legend');
      await expect(legend.filter({ hasText: 'Upcoming' })).toHaveCount(1);
      await expect(legend.filter({ hasText: /unscheduled/i })).toHaveCount(0);

      // The timeline status contract, stated as intent and not as the absence
      // of one bug: a status has two carriers. The diamond carries it as a
      // fill; the text label carries it as text colour and nothing else. Every
      // label on the page is checked — the first version of this assertion
      // looked at one label's background only and stayed green while the
      // status colour was being overridden on all of them.
      const labels = authenticatedPage.locator('.itl-ms-label');
      const labelCount = await labels.count();
      expect(labelCount, 'the timeline draws milestone labels').toBeGreaterThan(0);
      for (let i = 0; i < labelCount; i += 1) {
        await expect(labels.nth(i)).toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
        await expect(labels.nth(i)).not.toHaveClass(/(^|\s)itl-ms--/);
      }
      const overdueLabel = authenticatedPage.locator('.itl-ms-label.itl-ms-label--overdue').first();
      await expect(overdueLabel).not.toBeEmpty();
      const overdueDiamond = authenticatedPage.locator('.itl-ms.itl-ms--overdue').first();
      await expect(overdueDiamond).not.toHaveCSS('background-color', 'rgba(0, 0, 0, 0)');
      await expect(overdueLabel).toHaveCSS('color', await overdueDiamond.evaluate((el) => getComputedStyle(el).backgroundColor));
    } finally {
      if (projectId) await apiContext.delete(`/api/projects/${projectId}`).catch(() => {});
      if (iterationId) await apiContext.delete(`/api/iterations/${iterationId}`).catch(() => {});
      if (subTypeId) await apiContext.delete(`/api/project-sub-types/${subTypeId}`).catch(() => {});
      if (projectTypeId) {
        // Creating a parent type also creates a "（默认）" child; the parent
        // cannot be deleted while that child exists.
        const listRes = await apiContext.get('/api/project-types').catch(() => null);
        const body = listRes?.ok() ? ((await listRes.json()) as any) : null;
        const rows: any[] = body?.data ?? body ?? [];
        const child = rows.find((row: any) => row.parent_id === projectTypeId);
        if (child) await apiContext.delete(`/api/project-types/${child.id}`).catch(() => {});
        await apiContext.delete(`/api/project-types/${projectTypeId}`).catch(() => {});
      }
    }
  });
});
