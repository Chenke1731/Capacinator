/**
 * Authentication and Authorization Security Tests
 * Critical tests for authentication flows, session management,
 * and access control to prevent unauthorized access to sensitive data
 * Uses dynamic test data for proper isolation
 */
import { test, expect, tags, Page } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';
test.describe('Authentication and Authorization Security', () => {
  let testContext: TestDataContext;
  let testData: any;
  // Helper function to clear all authentication state
  async function clearAuthState(page: Page) {
    try {
      await page.evaluate(() => {
        if (typeof localStorage !== 'undefined') {
          localStorage.clear();
        }
        if (typeof sessionStorage !== 'undefined') {
          sessionStorage.clear();
        }
      });
    } catch (error) {
      // Storage might not be available in some contexts
      console.log('Storage not available, skipping clear');
    }
    await page.goto('/');
    await page.waitForLoadState('networkidle', { timeout: 30000 });
  }
  test.beforeEach(async ({ testDataHelpers, apiContext }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('authsec');
    // Create minimal test data
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 1,
      people: 1,
      assignments: 1
    });
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });
  test.describe('Authentication Flow Security', () => {
    test(`${tags.security} ${tags.critical} should require authentication before accessing protected pages`, async ({ 
      page // Using regular page, not authenticated
    }) => {
      console.log('🔒 Testing authentication requirement');
      // Clear any existing auth state
      await clearAuthState(page);
      // Try to access protected pages directly without authentication
      const protectedPages = [
        '/dashboard',
        '/projects', 
        '/people',
        '/assignments',
        '/scenarios',
        '/reports'
      ];
      for (const protectedPage of protectedPages) {
        await page.goto(protectedPage);
        await page.waitForLoadState('networkidle', { timeout: 30000 });
        // Without a session the app must show the identity picker on every
        // protected route. (The old predicate OR-ed in `url.includes('/')`,
        // which every URL satisfies — it could not fail.)
        await expect(page.locator('#person-select'), `${protectedPage} must ask to sign in`).toBeVisible();
        console.log(`✅ Page ${protectedPage} properly requires authentication`);
      }
    });
    test(`${tags.security} should validate user selection and prevent empty/invalid login`, async ({ 
      page // Using regular page
    }) => {
      console.log('🔒 Testing user validation during login');
      await clearAuthState(page);
      // The old body ran only when the picker happened to exist (otherwise it
      // passed silently) and called selectOption() on a Radix trigger, which
      // threw into a catch that only logged. Pin the real contract instead:
      // nothing is preselected and sign-in stays disabled until a person is.
      const picker = page.locator('#person-select');
      await expect(picker).toBeVisible();
      await expect(picker).toHaveText(/Select your name/);
      await expect(page.getByRole('button', { name: 'Continue', exact: true })).toBeDisabled();
      console.log('✅ Sign-in is disabled until a person is selected');
    });
    test(`${tags.security} should establish user session after successful login`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing session establishment');
      // authenticatedPage fixture already handles login
      // Verify user session is established
      const storedUser = await authenticatedPage.evaluate(() => {
        return localStorage.getItem('capacinator_current_user');
      });
      expect(storedUser).toBeTruthy();
      const userObject = JSON.parse(storedUser);
      expect(userObject).toHaveProperty('id');
      expect(userObject).toHaveProperty('name');
      console.log('✅ User session established in localStorage');
      // Verify can access protected pages
      await testHelpers.navigateTo('/dashboard');
      const dashboardVisible = await authenticatedPage.locator('h1:has-text("Dashboard"), h2:has-text("Dashboard"), [data-testid="dashboard"]').first().isVisible();
      expect(dashboardVisible).toBe(true);
      console.log('✅ Can access protected pages after authentication');
    });
    test(`${tags.security} should persist authentication across page reloads`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing session persistence');
      // Navigate to dashboard
      await testHelpers.navigateTo('/dashboard');
      const initiallyLoggedIn = await authenticatedPage.locator('h1:has-text("Dashboard"), h2:has-text("Dashboard"), [data-testid="dashboard"]').first().isVisible();
      expect(initiallyLoggedIn).toBe(true);
      // Simulate browser reload
      await authenticatedPage.reload();
      await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
      // Should still be logged in (no login screen shown)
      const stillLoggedIn = await authenticatedPage.locator('#person-select').count() === 0;
      expect(stillLoggedIn).toBe(true);
      console.log('✅ Authentication persists across page reloads');
    });
    test(`${tags.security} should handle logout and clear session properly`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing logout functionality');
      // Navigate to a protected page
      await testHelpers.navigateTo('/dashboard');
      // Log out lives in the profile dropdown (header "E2E" button → Log Out)
      await authenticatedPage.locator('.profile-dropdown-trigger').first().click();
      const logoutButton = authenticatedPage.locator('button:has-text("Log Out")');
      // 下拉菜单打开要一点时间：等到它出现，不要只采样一次（采样到 0 就走到"手动清会话"分支去了）
      const hasLogoutButton = await logoutButton.first().waitFor({ state: 'visible', timeout: 5000 })
        .then(() => true)
        .catch(() => false);
      if (hasLogoutButton) {
        await logoutButton.first().click();
        await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
        // Should be redirected to login（登录框渲染要一点时间：等到可见。此前只采样一次，全量并行下
        // 采样到 false、重试通过——2026-12-01 全量验证实录）
        await expect(authenticatedPage.locator('#person-select')).toBeVisible({ timeout: 15000 });
        console.log('✅ Logout button properly clears session');
      } else {
        // Manually clear session (simulating logout)
        await authenticatedPage.evaluate(() => {
          localStorage.removeItem('capacinator_current_user');
        });
        // Navigate to protected page - should require re-authentication
        await authenticatedPage.goto('/projects');
        await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
        await expect(authenticatedPage.locator('#person-select')).toBeVisible({ timeout: 15000 });
        console.log('✅ Manual session clear requires re-authentication');
      }
    });
  });
  test.describe('Session Security and Data Access', () => {
    test(`${tags.security} should maintain user context across navigation`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing user context consistency');
      // Navigate through multiple pages and verify user context is maintained
      const pages = ['/dashboard', '/projects', '/people', '/assignments'];
      for (const testPage of pages) {
        await testHelpers.navigateTo(testPage);
        // Verify still authenticated (no login screen)
        const isAuthenticated = await authenticatedPage.locator('#person-select').count() === 0;
        expect(isAuthenticated).toBe(true);
        // Verify user session still exists
        const storedUser = await authenticatedPage.evaluate(() => {
          return localStorage.getItem('capacinator_current_user');
        });
        expect(storedUser).toBeTruthy();
      }
      console.log('✅ User context maintained across all pages');
    });
    test(`${tags.security} should handle corrupted session data gracefully`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing corrupted session handling');
      // Navigate to a protected page first
      await testHelpers.navigateTo('/dashboard');
      // Corrupt the session data
      await authenticatedPage.evaluate(() => {
        localStorage.setItem('capacinator_current_user', 'invalid-json-data');
      });
      // Navigate to another protected page - should handle corruption gracefully
      await authenticatedPage.goto('/projects');
      // The old check raced two instant `isVisible()` calls: the losing branch
      // resolved to `false` immediately, so the outcome label was noise and
      // both labels were accepted — a blank page passed too. With a valid
      // token the provider rebuilds the user from /api/auth/me, so the page
      // must render AND the stored user must be repaired.
      await expect(
        authenticatedPage.locator('#person-select, .projects-board').first(),
        'the app must reach a usable state after corrupted session data',
      ).toBeVisible({ timeout: 15000 });
      await expect(authenticatedPage.locator('.projects-board')).toBeVisible();
      await expect(authenticatedPage.locator('#person-select')).toHaveCount(0);
      const repaired = await authenticatedPage.evaluate(() => {
        const stored = localStorage.getItem('capacinator_current_user');
        try {
          return Boolean(stored && JSON.parse(stored).id);
        } catch {
          return false;
        }
      });
      expect(repaired, 'corrupted current user must be rebuilt from the token').toBe(true);
      console.log('✅ Corrupted session handled gracefully (session rebuilt from token)');
    });
    test(`${tags.security} should validate data access permissions`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing data access controls');
      // Navigate to assignments page and verify data access
      await testHelpers.navigateTo('/assignments');
      await testHelpers.waitForDataTable();
      // Check that user can see assignment data (proving they're authenticated)
      const hasAssignmentData = await authenticatedPage.locator('table, .assignment-card, [data-testid="assignments-table"]').count() > 0;
      expect(hasAssignmentData).toBe(true);
      console.log('✅ Authenticated user can access assignment data');
      // Verify test data is accessible
      const testAssignmentVisible = await authenticatedPage.locator(`text=${testData.people[0].name}`).count() > 0 ||
                                   await authenticatedPage.locator(`text=${testData.projects[0].name}`).count() > 0;
      if (testAssignmentVisible) {
        console.log('✅ Can access test data created for this session');
      }
    });
  });
  test.describe('API Security and Authentication', () => {
    test(`${tags.security} ${tags.api} should verify API endpoints handle authentication properly`, async ({ 
      apiContext 
    }) => {
      console.log('🔒 Testing API endpoint protection');
      // The desktop trust model, pinned so that a change in either direction
      // shows up: the UI login is an identity picker for audit attribution, not
      // an access gate — business APIs answer unauthenticated calls (this
      // apiContext carries no token), and only the sync and auth routes enforce
      // a bearer token. The old assertion accepted 200/401/403 for every
      // endpoint, so it could not see requireAuth disappearing from a route.
      const openEndpoints = ['/api/people', '/api/projects', '/api/assignments', '/api/scenarios'];
      for (const endpoint of openEndpoints) {
        const response = await apiContext.get(endpoint);
        expect(response.status(), `${endpoint} is served without a token under the desktop trust model`).toBe(200);
      }
      const tokenOnlyEndpoints = ['/api/auth/me', '/api/auth/verify', '/api/sync/status', '/api/sync/branches'];
      for (const endpoint of tokenOnlyEndpoints) {
        const missing = await apiContext.get(endpoint);
        expect(missing.status(), `${endpoint} must reject a request without a token`).toBe(401);
        const forged = await apiContext.get(endpoint, { headers: { Authorization: 'Bearer not-a-real-token' } });
        expect(forged.status(), `${endpoint} must reject a forged token`).toBe(401);
      }
      console.log('✅ API endpoint authentication contract verified');
    });
    test(`${tags.security} ${tags.api} should validate API responses contain appropriate data`, async ({ 
      authenticatedPage,
      testHelpers,
      apiContext 
    }) => {
      console.log('🔒 Testing API data access controls');
      // Make API request for test data
      const peopleResponse = await apiContext.get('/api/people');
      expect(peopleResponse.ok()).toBe(true);
      const peopleBody = await peopleResponse.json();
      const people = peopleBody.data || peopleBody; // envelope: {success, data}
      // Should include our test person
      const testPersonInResponse = people.some((p: any) => p.id === testData.people[0].id);
      expect(testPersonInResponse).toBe(true);
      console.log('✅ API returns appropriate data for authenticated user');
      // Test that sensitive fields are not exposed
      if (people.length > 0) {
        const person = people[0];
        // Check that no sensitive fields like passwords are exposed
        expect(person).not.toHaveProperty('password');
        expect(person).not.toHaveProperty('passwordHash');
        expect(person).not.toHaveProperty('salt');
        console.log('✅ API responses do not contain sensitive fields');
      }
    });
    test(`${tags.security} should handle session timeout gracefully`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('🔒 Testing session timeout handling');
      // Navigate to a page
      await testHelpers.navigateTo('/projects');
      // Simulate session expiry by modifying timestamp
      await authenticatedPage.evaluate(() => {
        const user = JSON.parse(localStorage.getItem('capacinator_current_user') || '{}');
        if (user.sessionStart) {
          // Set session start to very old date
          user.sessionStart = new Date('2020-01-01').toISOString();
          localStorage.setItem('capacinator_current_user', JSON.stringify(user));
        }
      });
      // Try to navigate - should handle expired session
      await authenticatedPage.goto('/assignments');
      // The old check counted `table, #person-select, h1`, which is true on any
      // page — a blank one included. Nothing in the client reads sessionStart,
      // so there is no timeout to exercise; the contract to pin is the narrower
      // one: a stale stamp must not break the session.
      await expect(
        authenticatedPage.locator('#person-select, table').first(),
        'the app must reach a usable state after a stale session stamp',
      ).toBeVisible({ timeout: 15000 });
      await expect(authenticatedPage.locator('table')).toBeVisible();
      await expect(authenticatedPage.locator('#person-select')).toHaveCount(0);
      console.log('✅ Session timeout handled appropriately');
    });
  });
});