/**
 * Settings → User Permissions tab.
 *
 * Until 2026-11-22 every test in this file was wrapped in "if the control
 * exists" guards written against an imagined UI (an add-user button, a role
 * filter, bulk actions, a live region — none of them exist). The tab's three
 * endpoints had answered 500 since the 2025-07-17 schema rebaseline dropped
 * the permission tables, and the page fell back to its "no roles / loading"
 * copy, so 16 tests passed on a page that could not load anything.
 *
 * Migration 078 restored the tables. The tab is a read-only view of three
 * sections (roles, permission catalogue, users) and every endpoint behind it
 * is gated. This file keeps the same 16 slots and asserts what really happens:
 *
 * - the tab opens from the tab bar and renders its shell;
 * - for the signed-in user — a non-administrator in the E2E seed — the gated
 *   routes answer an explicit 403, a request without a token answers 401, a
 *   forged token answers 401; none of them is ever a 500 (the shape of the
 *   original defect);
 * - the public "does this user have permission X" check answers a real boolean;
 * - the page renders no roles, no catalogue and no users for that non-admin.
 *
 * The populated view needs a system administrator. The E2E seed has none and
 * nothing in the product can make one, so that path is covered at the route
 * level by tests/integration/api/user-permissions.test.ts. If the seed ever
 * gets an administrator, the 403 expectations below must be re-pointed at a
 * test-owned non-administrator instead of deleted.
 */
import { test, expect, tags } from '../../fixtures';

const BASE = '/api/user-permissions';
const GATED_READS: Array<[string, string]> = [
  ['permission catalogue', `${BASE}/permissions`],
  ['role list', `${BASE}/roles`],
  ['users list', `${BASE}/users`],
];
const SECTION_HEADINGS = [/User Roles/, /System Permissions/, /User Management/];

/** The page's own bearer token: the same identity the tab's requests use. */
async function sessionToken(authenticatedPage: import('@playwright/test').Page): Promise<string> {
  const token = await authenticatedPage.evaluate(() => localStorage.getItem('auth_token'));
  expect(token).toBeTruthy();
  return token as string;
}
const as = (token: string) => ({ Authorization: `Bearer ${token}` });

async function firstPersonId(apiContext: import('@playwright/test').APIRequestContext): Promise<string> {
  const response = await apiContext.get('/api/people?limit=1');
  expect(response.status()).toBe(200);
  const body = await response.json();
  expect(Array.isArray(body.data) && body.data.length > 0).toBe(true);
  return body.data[0].id as string;
}

test.describe('Settings User Permissions', () => {
  test.beforeEach(async ({ authenticatedPage }) => {
    await authenticatedPage.goto('/settings', { waitUntil: 'domcontentloaded' });
    // The tab strip is a real tablist: `tab "User Permissions"` → `tabpanel`.
    await authenticatedPage.getByRole('tab', { name: 'User Permissions' }).click();
    await expect(authenticatedPage.getByRole('tabpanel', { name: 'User Permissions' })).toBeVisible({
      timeout: 20000,
    });
  });

  test.describe('The tab itself', () => {
    test(`${tags.smoke} should open from the tab bar and show its three sections`, async ({ authenticatedPage }) => {
      const panel = authenticatedPage.getByRole('tabpanel', { name: 'User Permissions' });
      await expect(panel.getByRole('heading', { name: 'User Permissions', exact: true })).toBeVisible();
      for (const heading of SECTION_HEADINGS) {
        await expect(panel.getByRole('heading', { name: heading })).toBeVisible();
      }
    });

    test('should say what the tab governs', async ({ authenticatedPage }) => {
      await expect(authenticatedPage.getByText(/Role-based access control/)).toBeVisible();
    });

    test('should render without an error message', async ({ authenticatedPage, testHelpers }) => {
      await testHelpers.verifyNoErrors();
    });
  });

  test.describe('Access is decided by the server — never a 500', () => {
    for (const [label, path] of GATED_READS) {
      test(`should refuse the ${label} for the signed-in non-admin with 403`, async ({ authenticatedPage, apiContext }) => {
        const response = await apiContext.get(path, { headers: as(await sessionToken(authenticatedPage)) });
        const body = await response.json();
        expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
      });
    }

    test('should refuse the per-role permission list with 403', async ({ authenticatedPage, apiContext }) => {
      const token = await sessionToken(authenticatedPage);
      const response = await apiContext.get(`${BASE}/roles/any-role/permissions`, { headers: as(token) });
      const body = await response.json();
      expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    });

    test('should refuse the per-user permission list with 403', async ({ authenticatedPage, apiContext }) => {
      const response = await apiContext.get(`${BASE}/users/${await firstPersonId(apiContext)}/permissions`, {
        headers: as(await sessionToken(authenticatedPage)),
      });
      const body = await response.json();
      expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'PERMISSION_DENIED' });
    });

    test('should refuse a role assignment by a non-admin with 403', async ({ authenticatedPage, apiContext }) => {
      const response = await apiContext.put(`${BASE}/users/${await firstPersonId(apiContext)}/role`, {
        headers: as(await sessionToken(authenticatedPage)),
        data: { roleId: 'any-role' },
      });
      const body = await response.json();
      expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'NOT_ADMIN' });
    });

    test('should refuse a permission override by a non-admin with 403', async ({ authenticatedPage, apiContext }) => {
      const response = await apiContext.put(`${BASE}/users/${await firstPersonId(apiContext)}/permissions`, {
        headers: as(await sessionToken(authenticatedPage)),
        data: { permissionId: 'any-permission', granted: true },
      });
      const body = await response.json();
      expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'NOT_ADMIN' });
    });

    test('should refuse removing an override by a non-admin with 403', async ({ authenticatedPage, apiContext }) => {
      const response = await apiContext.delete(
        `${BASE}/users/${await firstPersonId(apiContext)}/permissions/any-permission`,
        { headers: as(await sessionToken(authenticatedPage)) }
      );
      const body = await response.json();
      expect({ status: response.status(), code: body.code }).toEqual({ status: 403, code: 'NOT_ADMIN' });
    });

    test('should answer the public permission check with a real boolean', async ({ apiContext }) => {
      const response = await apiContext.get(`${BASE}/users/${await firstPersonId(apiContext)}/check/project:view`);
      expect(response.status()).toBe(200);
      const body = await response.json();
      expect(body.success).toBe(true);
      // The seed person has no role and is not an administrator: a plain false,
      // not 0/1 and not an error.
      expect(body.data.hasPermission).toBe(false);
    });

    test('should refuse the reads without a token with 401', async ({ apiContext }) => {
      for (const [label, path] of GATED_READS) {
        const response = await apiContext.get(path);
        const body = await response.json();
        expect({ label, status: response.status(), code: body.code }).toEqual({ label, status: 401, code: 'NO_USER' });
      }
    });

    test('should refuse a forged token with 401', async ({ apiContext }) => {
      const response = await apiContext.get(`${BASE}/users`, { headers: as('not-a-real-token') });
      const body = await response.json();
      // 这条守的是"服务端拒绝伪造令牌、绝不 500"。具体错误代码取决于哪一层先回绝：业务路由前
      // 多了一层识别登录人的中间件之后（2026-12-01），伪造令牌由它回 INVALID_TOKEN；此前走到
      // 权限中间件回 NO_USER。两种都是 401。
      expect(response.status()).toBe(401);
      expect(['NO_USER', 'INVALID_TOKEN', 'INVALID_TOKEN_FORMAT', 'TOKEN_EXPIRED']).toContain(body.code);
    });
  });

  test.describe('What a non-admin sees', () => {
    test('should keep the tab shell rendered after the refusals', async ({ authenticatedPage, apiContext }) => {
      // Make sure the refusals have actually happened for this page's identity.
      for (const [, path] of GATED_READS) {
        expect((await apiContext.get(path, { headers: as(await sessionToken(authenticatedPage)) })).status()).toBe(403);
      }
      await authenticatedPage.reload({ waitUntil: 'networkidle' });
      // Selecting an already selected tab is a no-op, so this works whether or
      // not the URL carried the tab across the reload.
      await authenticatedPage.getByRole('tab', { name: 'User Permissions' }).click();
      const panel = authenticatedPage.getByRole('tabpanel', { name: 'User Permissions' });
      await expect(panel.getByRole('heading', { name: 'User Permissions', exact: true })).toBeVisible({ timeout: 20000 });
      for (const heading of SECTION_HEADINGS) {
        await expect(panel.getByRole('heading', { name: heading })).toBeVisible();
      }
    });

    test('should render no roles, no catalogue and no users', async ({ authenticatedPage }) => {
      await authenticatedPage.waitForLoadState('networkidle').catch(() => {});
      await expect(authenticatedPage.getByText(/No user roles configured/)).toBeVisible();
      await expect(authenticatedPage.getByText(/System permissions are loading or not yet configured/)).toBeVisible();
      await expect(authenticatedPage.getByText(/No users found/)).toBeVisible();
      await expect(authenticatedPage.locator('.role-card')).toHaveCount(0);
      await expect(authenticatedPage.locator('.permission-item')).toHaveCount(0);
      await expect(authenticatedPage.locator('.settings-section table tbody tr')).toHaveCount(0);
    });
  });
});
