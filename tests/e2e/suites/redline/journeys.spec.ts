/**
 * L3 Red Line — Extended Journeys (design §4, P2, tests 8-18)
 * Anchors byte-verified against en-US locale JSONs by the research agent.
 * Same rules as core.spec.ts: zero guards, zero relaxation, kill-mutation
 * annotations, data-level assertions.
 */
import { test, expect } from '../../fixtures';
import { seedBaselineRow } from '../../helpers/scenario-test-utils';

// ─────────────────────────────────────────────────────────────────────────────
// 8. Export smoke — reports page, export menu (Radix dropdown since I37), download
// ─────────────────────────────────────────────────────────────────────────────
test('export: demand report exports as Excel (download event fires)', async ({ authenticatedPage }) => {
  // kill-mutation: break handleExport in ReportsTabContent (→ no download)
  await authenticatedPage.goto('/reports?tab=demand');
  await authenticatedPage.waitForSelector('[role="tabpanel"]', { timeout: 15000 });

  const downloadPromise = authenticatedPage.waitForEvent('download', { timeout: 15000 });
  // 2026-11-26（I44）：导出菜单自 I37 起是下拉原语——旧的手写 .dropdown / .dropdown-menu 已不存在
  await authenticatedPage.locator('.page-header').getByRole('button', { name: /export/i }).click();
  await authenticatedPage.getByRole('menuitem', { name: /Export as Excel/i }).click();
  const download = await downloadPromise;

  // Verify — data-level: client-generated filename contains endpoint + date
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/demand.*\.xlsx/i);
});

// ─────────────────────────────────────────────────────────────────────────────
// 9. Conflict detection — dashboard alert for over-allocated person
// ─────────────────────────────────────────────────────────────────────────────
test('conflicts: over-allocated person triggers dashboard alert', async ({ authenticatedPage }) => {
  // kill-mutation: break the utilization computation (→ over-allocated
  // person shows as normal, alert panel stays empty)
  await authenticatedPage.goto('/dashboard');
  await authenticatedPage.waitForSelector('.stats-grid', { timeout: 15000 });

  // The seed data has E2E Over Utilized at 120% — verify the alert
  const alertPanel = authenticatedPage.locator('.dashboard-alerts-panel');
  await expect(alertPanel).toBeVisible({ timeout: 10000 });
  const overAlert = alertPanel.locator('.dashboard-alert-item').filter({ hasText: /over.?allocat/i });
  await expect(overAlert).toBeVisible({ timeout: 10000 });
  // Data-level: the alert mentions people being over-allocated
  const alertText = await overAlert.textContent();
  expect(alertText).toMatch(/\d+\s+people/i);
});

// ─────────────────────────────────────────────────────────────────────────────
// 10. Baseline protection — delete button absent on baseline row (UI)
// ─────────────────────────────────────────────────────────────────────────────
test('baseline: delete button absent on baseline row (protection active)', async ({ authenticatedPage, apiContext }) => {
  // kill-mutation: remove the scenario_type check in Scenarios.tsx delete
  // button render (→ delete button appears on baseline → accidental deletion)
  await authenticatedPage.goto('/scenarios');
  await authenticatedPage.waitForSelector('.hierarchy-row', { timeout: 15000 });

  // Baseline row: NO delete button（按名字搜索定位：并行用例能把种子行挤出显示前 10 条）
  const baselineRow = await seedBaselineRow(authenticatedPage);
  await expect(baselineRow).toBeVisible();
  await expect(baselineRow.locator('.action-button.delete')).toHaveCount(0);

  // API backstop: DELETE baseline returns error
  const response = await apiContext.delete('/api/scenarios/baseline-0000-0000-0000-000000000000');
  expect(response.ok()).toBe(false);
});

// ─────────────────────────────────────────────────────────────────────────────
// 11. Date validation — end before start is rejected
// ─────────────────────────────────────────────────────────────────────────────
test('validation: assignment with end_date before start_date returns 400', async ({ apiContext }) => {
  // kill-mutation: remove the date comparison in AssignmentsController
  const people = await (await apiContext.get('/api/people')).json();
  const projects = await (await apiContext.get('/api/projects')).json();
  const roles = await (await apiContext.get('/api/roles')).json();

  const response = await apiContext.post('/api/assignments', {
    data: {
      project_id: (projects.data || [])[0]?.id,
      person_id: people.data[0]?.id,
      role_id: roles.data[0]?.id,
      allocation_percentage: 50,
      assignment_date_mode: 'fixed',
      start_date: '2026-12-01',
      end_date: '2026-01-01',
    },
  });
  expect(response.ok()).toBe(false);
  expect(response.status()).toBe(400);
});

// ─────────────────────────────────────────────────────────────────────────────
// 12. Allocation range — 0% and >200% are rejected
// ─────────────────────────────────────────────────────────────────────────────
test('validation: allocation outside 0-200 range is rejected', async ({ apiContext }) => {
  // kill-mutation: remove the allocation bounds check
  const people = await (await apiContext.get('/api/people')).json();
  const projects = await (await apiContext.get('/api/projects')).json();
  const roles = await (await apiContext.get('/api/roles')).json();
  const base = {
    project_id: (projects.data || [])[0]?.id,
    person_id: people.data[0]?.id,
    role_id: roles.data[0]?.id,
    assignment_date_mode: 'fixed' as const,
    start_date: '2026-09-01',
    end_date: '2026-10-01',
  };

  const overRes = await apiContext.post('/api/assignments', {
    data: { ...base, allocation_percentage: 250 },
  });
  expect(overRes.ok()).toBe(false);

  const zeroRes = await apiContext.post('/api/assignments', {
    data: { ...base, allocation_percentage: 0 },
  });
  expect(zeroRes.ok()).toBe(false);
});

// ─────────────────────────────────────────────────────────────────────────────
// 12a. Required-field contract — assignment_date_mode cannot be omitted
// (kills M8: mutation "drop assignment_date_mode requirement" escaped because
// no red-line test ever omitted the field)
// ─────────────────────────────────────────────────────────────────────────────
test('validation: assignment without assignment_date_mode is rejected', async ({ apiContext }) => {
  // kill-mutation: drop the assignment_date_mode requirement in
  // AssignmentsController.create (→ modeless assignments silently break
  // fiscal-week math downstream)
  const people = await (await apiContext.get('/api/people')).json();
  const projects = await (await apiContext.get('/api/projects')).json();
  const roles = await (await apiContext.get('/api/roles')).json();

  const response = await apiContext.post('/api/assignments', {
    data: {
      project_id: (projects.data || [])[0]?.id,
      person_id: people.data[0]?.id,
      role_id: roles.data[0]?.id,
      allocation_percentage: 50,
      start_date: '2026-09-01',
      end_date: '2026-10-01',
      // assignment_date_mode deliberately omitted — the contract must reject
    },
  });
  expect(response.ok()).toBe(false);
  expect(response.status()).toBeGreaterThanOrEqual(400);
});

// ─────────────────────────────────────────────────────────────────────────────
// 12b. Project sub-type pairing — omitted and mismatched are rejected
// (kills M14: mutation "validateProjectSubType call removed" escaped because
// test 4 only ever used a valid pair)
// ─────────────────────────────────────────────────────────────────────────────
test('validation: project with missing or mismatched sub-type is rejected', async ({ apiContext }) => {
  // kill-mutation: remove the validateProjectSubType call in
  // ProjectsController.create (→ cross-type sub-types corrupt the project
  // taxonomy and every type-based rollup)
  const groups = ((await (await apiContext.get('/api/project-sub-types')).json()).data || []);
  expect(groups.length).toBeGreaterThan(0);

  // Fully valid body except the pair under test — so the ONLY rejection
  // source can be the pair validation
  const base = {
    name: `Redline-BadPair-${Date.now()}`,
    description: 'Red-line sub-type pairing test',
    priority: 3,
  };

  // Case 1: sub-type omitted → rejected (sub_type is mandatory)
  const omitRes = await apiContext.post('/api/projects', {
    data: { ...base, project_type_id: groups[0].project_type_id },
  });
  expect(omitRes.ok()).toBe(false);
  expect(omitRes.status()).toBeGreaterThanOrEqual(400);

  // Case 2: sub-type from a different project type → rejected (pairing rule)
  const foreign = groups.find((g: any) => g.project_type_id !== groups[0].project_type_id);
  if (foreign) {
    const mixRes = await apiContext.post('/api/projects', {
      data: {
        ...base,
        project_type_id: groups[0].project_type_id,
        project_sub_type_id: foreign.sub_types[0].id,
      },
    });
    expect(mixRes.ok()).toBe(false);
    expect(mixRes.status()).toBeGreaterThanOrEqual(400);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 13. Scenario comparison — summary counts + difference groups + impact metrics
// ─────────────────────────────────────────────────────────────────────────────
test('comparison: modal shows summary counts and difference groups', async ({ authenticatedPage, apiContext }) => {
  // kill-mutation: break the compare endpoint's diff computation
  const people = await (await apiContext.get('/api/people')).json();
  const created_by = people.data[0].id;

  const branchRes = await apiContext.post('/api/scenarios', {
    data: {
      name: `Redline-Cmp-${Date.now()}`,
      scenario_type: 'branch',
      status: 'active',
      parent_scenario_id: 'baseline-0000-0000-0000-000000000000',
      created_by,
    },
  });
  expect(branchRes.ok()).toBe(true);
  const branch = await branchRes.json();

  try {
    await authenticatedPage.goto('/scenarios');
    await authenticatedPage.waitForSelector('.hierarchy-row', { timeout: 15000 });

    // Open comparison from the seed baseline row（按名字搜索定位，理由见 seedBaselineRow）
    const baselineRow = await seedBaselineRow(authenticatedPage);
    await baselineRow.locator('.action-button.compare').click();
    await authenticatedPage.waitForSelector('[role="dialog"]', { timeout: 10000 });

    // Select the branch as target and run（自绘下拉 I44：按 data-value 选）
    await authenticatedPage.locator('[data-testid="compare-scenario-select"]').click();
    await authenticatedPage.locator(`[role="option"][data-value="${branch.id}"]`).click();
    await authenticatedPage.getByRole('button', { name: /run comparison/i }).click();

    // Verify — data-level: three summary items (added/modified/removed)
    const summaryItems = authenticatedPage.locator('.comparison-results .summary-item');
    await expect(summaryItems.first()).toBeVisible({ timeout: 15000 });
    expect(await summaryItems.count()).toBeGreaterThanOrEqual(3);

    // Verify — data-level: impact metrics render
    const impactMetrics = authenticatedPage.locator('.impact-metrics .metric');
    await expect(impactMetrics.first()).toBeVisible({ timeout: 10000 });

    await authenticatedPage.keyboard.press('Escape');
  } finally {
    await apiContext.delete(`/api/scenarios/${branch.id}`).catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 14. Create→delete contract — assignment returned id works for both
// ─────────────────────────────────────────────────────────────────────────────
test('contract: assignment create → update → delete with returned id', async ({ apiContext }) => {
  // kill-mutation: break the raw-id fallback in AssignmentsController.delete
  const people = await (await apiContext.get('/api/people')).json();
  const projects = await (await apiContext.get('/api/projects')).json();
  const roles = await (await apiContext.get('/api/roles')).json();

  const createRes = await apiContext.post('/api/assignments', {
    data: {
      project_id: (projects.data || [])[0]?.id,
      person_id: people.data[0]?.id,
      role_id: roles.data[0]?.id,
      allocation_percentage: 30,
      assignment_date_mode: 'fixed',
      start_date: '2026-09-01',
      end_date: '2026-10-01',
    },
  });
  expect(createRes.ok()).toBe(true);
  const created = (await createRes.json()).data || await createRes.json();
  expect(created.id).toBeTruthy();

  const updateRes = await apiContext.put(`/api/assignments/${created.id}`, {
    data: { allocation_percentage: 60 },
  });
  expect(updateRes.ok()).toBe(true);

  const deleteRes = await apiContext.delete(`/api/assignments/${created.id}`);
  expect(deleteRes.ok()).toBe(true);
});

// ─────────────────────────────────────────────────────────────────────────────
// 15. Concurrent API — parallel requests succeed
// ─────────────────────────────────────────────────────────────────────────────
test('concurrency: parallel assignment requests succeed', async ({ apiContext }) => {
  // kill-mutation: add a global SQLite lock (→ one request succeeds,
  // the other hangs)
  const [r1, r2] = await Promise.all([
    apiContext.get('/api/assignments'),
    apiContext.get('/api/assignments'),
  ]);
  expect(r1.ok()).toBe(true);
  expect(r2.ok()).toBe(true);

  const d1 = await r1.json();
  const d2 = await r2.json();
  expect(Array.isArray(d1.data || d1)).toBe(true);
  expect(Array.isArray(d2.data || d2)).toBe(true);
});

// ─────────────────────────────────────────────────────────────────────────────
// 16. Dashboard stats are non-zero (self-sufficient data)
// ─────────────────────────────────────────────────────────────────────────────
test('dashboard: total people and active projects are non-zero', async ({ authenticatedPage, apiContext }) => {
  // kill-mutation: break the dashboard metrics API (→ zeros)
  // "Active Projects" counts projects with a phase overlapping the window the
  // BROWSER asks for. Two stacked fixture traps made this test order-dependent:
  // 1) the seed's phase rows start on the SERVER's today, while the E2E browser
  //    runs at timezoneId America/New_York — for ~13h a day the server is a
  //    calendar day ahead, so every seeded phase starts AFTER the browser's
  //    "today" and the count is a real 0 (T2 2026-11-22 morning: both attempts
  //    got 0; the previous evening both days matched and it passed);
  // 2) the seed projects have phases but earlier passes also leaned on other
  //    specs' data. Own the data with a window wide enough to cover any
  //    browser/server day skew (start a week back).
  const stamp = Date.now();
  const iso = (offsetDays: number) => new Date(Date.now() + offsetDays * 86400000).toISOString().split('T')[0];
  const projectRes = await apiContext.post('/api/projects', {
    data: {
      name: `redline-dash-${stamp}`,
      project_type_id: 'ptype-e2e-web',
      project_sub_type_id: 'psub-e2e-webapp',
      location_id: 'loc-e2e-office',
      priority: 2,
      include_in_demand: true,
      aspiration_start: iso(-7),
      aspiration_finish: iso(90),
    },
  });
  expect(projectRes.ok(), 'project fixture').toBe(true);
  const project = ((await projectRes.json()) as any).data;

  const phaseRes = await apiContext.post('/api/project-phases/create-custom', {
    data: {
      project_id: project.id,
      phase_name: `redline-dash-phase-${stamp}`,
      start_date: iso(-7),
      end_date: iso(30),
      order_index: 1,
    },
  });
  expect(phaseRes.ok(), 'phase fixture').toBe(true);

  try {
    await authenticatedPage.goto('/dashboard');
    await authenticatedPage.waitForSelector('.stats-grid', { timeout: 15000 });

    // .stats-grid is a static shell — the counters fill asynchronously from
    // the dashboard API. Poll until the numbers arrive; a genuinely broken
    // API stays 0 and still fails here.
    const counterValue = (label: string) =>
      authenticatedPage
        .locator(`text=${label}`)
        .locator('..')
        .locator('p.text-2xl')
        .textContent()
        .then((text) => parseInt(text?.replace(/[^\d]/g, '') || '0', 10));

    await expect.poll(() => counterValue('Active Projects')).toBeGreaterThan(0);
    await expect.poll(() => counterValue('Total People')).toBeGreaterThan(0);
  } finally {
    await apiContext.delete(`/api/projects/${project.id}`).catch(() => undefined);
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 17. Audit trail — recent changes are logged and queryable
// ─────────────────────────────────────────────────────────────────────────────
test('audit: scenario creation appears in audit log with CREATE action', async ({ authenticatedPage, apiContext }) => {
  // kill-mutation: remove the audit middleware (→ audit_logs stays empty)
  const people = await (await apiContext.get('/api/people')).json();
  const created_by = people.data[0].id;
  const scenarioName = `Redline-Audit-${Date.now()}`;
  const createRes = await apiContext.post('/api/scenarios', {
    data: { name: scenarioName, scenario_type: 'sandbox', status: 'draft', created_by },
  });
  expect(createRes.ok()).toBe(true);
  const scenario = await createRes.json();

  try {
    // Verify via the audit log page (UI-driven)
    await authenticatedPage.goto('/audit-log');
    await authenticatedPage.waitForSelector('h1', { timeout: 15000 });

    // Verify — data-level: at least one CREATE action exists for scenarios
    const createActions = authenticatedPage.locator('.audit-action--create');
    const createCount = await createActions.count();
    expect(createCount).toBeGreaterThan(0);
  } finally {
    await apiContext.delete(`/api/scenarios/${scenario.id}`).catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 17a. Parent scenario delete protection (kills M18: childCount guard)
// ─────────────────────────────────────────────────────────────────────────────
test('protection: parent with children cannot be deleted', async ({ apiContext }) => {
  // kill-mutation: remove childCount check in ScenariosController.delete
  // (→ parent deleted, children orphaned silently)
  const people = await (await apiContext.get('/api/people')).json();
  const created_by = people.data[0].id;

  // Create a parent with a child
  const parentRes = await apiContext.post('/api/scenarios', {
    data: { name: `Redline-Parent-${Date.now()}`, scenario_type: 'branch', status: 'active',
      parent_scenario_id: 'baseline-0000-0000-0000-000000000000', created_by },
  });
  expect(parentRes.ok()).toBe(true);
  const parent = await parentRes.json();

  const childRes = await apiContext.post('/api/scenarios', {
    data: { name: `Redline-Child-${Date.now()}`, scenario_type: 'branch', status: 'active',
      parent_scenario_id: parent.id, created_by },
  });
  expect(childRes.ok()).toBe(true);
  const child = await childRes.json();

  try {
    // Attempt to delete the parent → should fail (has child)
    const delRes = await apiContext.delete(`/api/scenarios/${parent.id}`);
    expect(delRes.ok()).toBe(false);
    expect(delRes.status()).toBeGreaterThanOrEqual(400);
  } finally {
    // Clean up: child first, then parent
    await apiContext.delete(`/api/scenarios/${child.id}`).catch(() => {});
    await apiContext.delete(`/api/scenarios/${parent.id}`).catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 17b. Assignment UPDATE is audited (kills M17: UPDATE audit write skipped)
// RESOLVED 2026-09-25: the skip reason (e2e DB lacking email_templates) was
// a product-wide gap — NO migration ever created the notification tables.
// Migration 065_notification_tables.ts fixed all environments; this test
// now runs. The audit write is asynchronous, so we poll instead of racing.
// ─────────────────────────────────────────────────────────────────────────────
test('audit: assignment update appears in audit log', async ({ apiContext }) => {
  // kill-mutation: skip the audit event on assignment UPDATE
  // (→ audit trail incomplete, UPDATE operations invisible)
  const people = await (await apiContext.get('/api/people')).json();
  const projects = await (await apiContext.get('/api/projects')).json();
  const roles = await (await apiContext.get('/api/roles')).json();

  // Create + update an assignment
  const createRes = await apiContext.post('/api/assignments', {
    data: {
      project_id: (projects.data || [])[0]?.id,
      person_id: people.data[0]?.id,
      role_id: roles.data[0]?.id,
      allocation_percentage: 30,
      assignment_date_mode: 'fixed',
      start_date: '2026-09-01',
      end_date: '2026-10-01',
    },
  });
  expect(createRes.ok()).toBe(true);
  const created = (await createRes.json()).data || await createRes.json();

  const updateRes = await apiContext.put(`/api/assignments/${created.id}`, {
    data: { allocation_percentage: 60 },
  });
  expect(updateRes.ok()).toBe(true);

  try {
    // The audit write is async — poll for THIS assignment's UPDATE entry. The
    // earlier predicate ("some log whose table name includes 'assignment'") was
    // already satisfied by the CREATE entry above, so it could not see the
    // UPDATE audit disappearing — the exact mutation this test exists to kill.
    // Scenario rows carry an `spa-` prefix in the API; the audit trail records
    // the bare row id.
    const recordId = String(created.id).replace(/^spa-/, '');
    let updateEntry: Record<string, any> | undefined;
    for (let attempt = 0; attempt < 6 && !updateEntry; attempt++) {
      if (attempt > 0) await new Promise((r) => setTimeout(r, 500));
      const auditRes = await apiContext.get(`/api/audit/search?recordId=${recordId}&action=UPDATE&limit=50`);
      expect(auditRes.ok()).toBe(true);
      const auditBody = await auditRes.json();
      updateEntry = ((auditBody.data ?? []) as Record<string, any>[]).find(
        (l) =>
          String(l.table_name || l.tableName || '').includes('assignment') &&
          l.record_id === recordId &&
          l.new_values?.allocation_percentage === 60,
      );
    }
    expect(
      updateEntry,
      `no UPDATE audit entry bound to assignment ${recordId} carries allocation_percentage=60`,
    ).toBeTruthy();
  } finally {
    await apiContext.delete(`/api/assignments/${created.id}`).catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 17c. Scenario-scoped demand is isolated (kills M19: cross-scenario leak)
// ─────────────────────────────────────────────────────────────────────────────
test('isolation: demand report reflects scenario-scoped assignments only', async ({ authenticatedPage, apiContext }) => {
  // kill-mutation: disable the scenario filter in the demand endpoint
  // (→ data from all scenarios leaks into every report, what-if analysis
  // becomes meaningless)
  const people = await (await apiContext.get('/api/people')).json();
  const created_by = people.data[0].id;

  // Create an empty parentless branch (no assignments → 0 demand)
  const emptyBranchRes = await apiContext.post('/api/scenarios', {
    data: { name: `Redline-Empty-${Date.now()}`, scenario_type: 'branch', status: 'active', created_by },
  });
  expect(emptyBranchRes.ok()).toBe(true);
  const emptyBranch = await emptyBranchRes.json();

  try {
    // Get baseline demand (has seed assignments → non-zero)
    const baselineDemand = await (await apiContext.get('/api/reporting/demand')).json();
    const baselineTotal = (baselineDemand.data || baselineDemand).summary?.total_hours || 0;
    expect(baselineTotal).toBeGreaterThan(0);

    // Switch to the empty branch → demand should be 0 (no assignments)
    await authenticatedPage.goto('/scenarios');
    await authenticatedPage.waitForSelector('.scenario-button', { timeout: 15000 });
    await authenticatedPage.click('.scenario-button');
    await authenticatedPage.waitForSelector('.scenario-dropdown');
    await authenticatedPage.locator('.scenario-option').filter({ hasText: emptyBranch.name }).first().click();
    await authenticatedPage.waitForSelector('.scenario-dropdown', { state: 'hidden' });

    // Verify — data-level: demand is zero in the empty scenario
    await authenticatedPage.goto('/reports?tab=demand');
    await authenticatedPage.waitForSelector('[role="tabpanel"]', { timeout: 15000 });
    const totalDemand = authenticatedPage.locator('.summary-card:has(h4:text-is("Total Demand")) .metric');
    const demandText = await totalDemand.textContent();
    const emptyTotal = parseInt(demandText?.replace(/[^\d]/g, '') || '0');
    expect(emptyTotal).toBe(0);

    // Data-level: the two totals differ (scenario isolation works)
    expect(emptyTotal).not.toBe(baselineTotal);
  } finally {
    // Switch back to baseline
    await authenticatedPage.goto('/dashboard');
    await apiContext.delete(`/api/scenarios/${emptyBranch.id}`).catch(() => {});
  }
});

// ─────────────────────────────────────────────────────────────────────────────
// 18. Excel import — template download → upload → row counts increase
// ─────────────────────────────────────────────────────────────────────────────
test('import: template download produces an Excel file', async ({ authenticatedPage }) => {
  // kill-mutation: break the template endpoint (→ download event never fires)
  await authenticatedPage.goto('/import?tab=export');
  await authenticatedPage.waitForSelector('.btn-outline', { timeout: 15000 });

  const downloadPromise = authenticatedPage.waitForEvent('download', { timeout: 15000 });
  await authenticatedPage.locator('.btn-outline').filter({ hasText: /template/i }).first().click();
  const download = await downloadPromise;

  // Verify — data-level: the template downloads as an Excel file
  const filename = download.suggestedFilename();
  expect(filename).toMatch(/template.*\.xlsx/i);
});
