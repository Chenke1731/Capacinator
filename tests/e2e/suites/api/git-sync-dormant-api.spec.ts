/**
 * Git sync surface — dormant-contract tests (2026-11-21).
 *
 * The git-sync feature was built in 2026-01 (backend services, 11 sync routes,
 * a component library) but never wired: ENABLE_GIT_SYNC is set in no env file,
 * the AppHeader indicator is gated by a VITE flag that is never set anywhere,
 * and every other sync component is mounted nowhere. The six E2E suites that
 * aimed at that designed UX never asserted anything meaningful and targeted
 * test ids that never existed in client/src; they now live in
 * tests/e2e/archived/ (see that commit for the full timeline).
 *
 * What remains is a real, shippable contract: the authenticated sync surface
 * answers 503 while the feature is unconfigured (the controller cannot
 * initialize without a repository). That is pinned here. When git sync is
 * actually enabled for an environment, this test must change — that red is the
 * signal that the real lane (bare git remote fixture + the real components) is
 * due.
 */
import { test, expect, tags } from '../../fixtures';

test.describe('Git sync surface (dormant contract)', () => {
  test(`${tags.api} authenticated sync endpoints answer 503 while the feature is unconfigured`, async ({ apiContext }) => {
    // The e2e API context carries no token; log in the way the UI does so the
    // request exercises the authenticated branch (requireAuth passes, then the
    // feature gate answers) rather than stopping at 401.
    const peopleResponse = await apiContext.get('/api/people?limit=1');
    const peopleBody = await peopleResponse.json();
    const person = (peopleBody.data?.data ?? peopleBody.data ?? peopleBody)[0];
    expect(person?.id, 'the e2e seed must provide an identity to log in as').toBeTruthy();
    const loginResponse = await apiContext.post('/api/auth/login', { data: { personId: person.id } });
    const loginBody = await loginResponse.json();
    const token = (loginBody.data ?? loginBody).accessToken;
    expect(token, 'login must return an access token').toBeTruthy();

    for (const endpoint of ['/api/sync/status', '/api/sync/branches']) {
      const response = await apiContext.get(endpoint, { headers: { Authorization: `Bearer ${token}` } });
      expect(response.status(), `${endpoint} must report the dormant feature (503), not a phantom success`).toBe(503);
      const body = await response.json();
      expect(body.success, `${endpoint} must not claim success while the feature is off`).toBe(false);
    }
  });
});
