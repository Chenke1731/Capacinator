/**
 * Performance and Load Testing Suite
 * Validates the application's performance under various load conditions:
 * - API response time benchmarks
 * - Concurrent user simulation
 * - Memory usage monitoring
 * - Database query performance
 * - Frontend rendering performance
 * Uses dynamic test data for proper isolation
 */
import { test, expect, tags } from '../../fixtures';
import { TestDataContext } from '../../utils/test-data-helpers';
import { TestHelpers } from '../../utils/test-helpers';
// Performance measurement helper
async function measureApiResponse(apiContext: any, endpoint: string, method: string = 'GET', data?: any) {
  const startTime = Date.now();
  try {
    let response;
    if (method === 'GET') {
      response = await apiContext.get(endpoint);
    } else if (method === 'POST') {
      response = await apiContext.post(endpoint, { data });
    } else if (method === 'PUT') {
      response = await apiContext.put(endpoint, { data });
    }
    const endTime = Date.now();
    const duration = endTime - startTime;
    const responseText = await response.text();
    return {
      duration,
      status: response.status(),
      success: response.ok(),
      size: responseText.length
    };
  } catch (error) {
    const endTime = Date.now();
    return {
      duration: endTime - startTime,
      status: 0,
      success: false,
      error: error.message
    };
  }
}
test.describe('Performance and Load Testing', () => {
  let testContext: TestDataContext;
  let testData: any;
  test.beforeEach(async ({ testDataHelpers, apiContext }) => {
    // Create isolated test context
    testContext = testDataHelpers.createTestContext('perftest');
    // Create test data for performance testing
    testData = await testDataHelpers.createBulkTestData(testContext, {
      projects: 5,
      people: 10,
      // lcm(5, 10) = 10 unique project/person keys; the old 20 silently
      // dropped 10 rows on ASSIGNMENT_DUPLICATE.
      assignments: 10
    });
  });
  test.afterEach(async ({ testDataHelpers }) => {
    // Clean up all test data
    await testDataHelpers.cleanupTestContext(testContext);
  });
  test.describe('API Response Time Benchmarks', () => {
    test(`${tags.performance} should meet response time SLAs for critical APIs`, async ({ 
      apiContext,
      testHelpers 
    }) => {
      console.log('⚡ Testing API response time benchmarks');
      const criticalEndpoints = [
        { endpoint: '/api/people', name: 'People List', maxTime: 500 },
        { endpoint: '/api/projects', name: 'Projects List', maxTime: 500 },
        { endpoint: '/api/assignments', name: 'Assignments List', maxTime: 750 },
        { endpoint: '/api/reporting/dashboard', name: 'Dashboard Data', maxTime: 1000 },
        { endpoint: '/api/roles', name: 'Roles List', maxTime: 300 },
        { endpoint: '/api/project-types', name: 'Project Types', maxTime: 300 }
      ];
      const performanceResults = [];
      for (const api of criticalEndpoints) {
        console.log(`Testing ${api.name} performance...`);
        // Warm up with one request
        await measureApiResponse(apiContext, api.endpoint);
        // Measure multiple requests
        const measurements = [];
        for (let i = 0; i < 5; i++) {
          const result = await measureApiResponse(apiContext, api.endpoint);
          measurements.push(result.duration);
          await new Promise(resolve => setTimeout(resolve, 100)); // Small delay between requests
        }
        const avgTime = measurements.reduce((a, b) => a + b, 0) / measurements.length;
        const maxTime = Math.max(...measurements);
        const minTime = Math.min(...measurements);
        performanceResults.push({
          endpoint: api.name,
          avgTime,
          maxTime,
          minTime,
          sla: api.maxTime,
          passes: avgTime <= api.maxTime
        });
        console.log(`${api.name}: avg=${avgTime.toFixed(0)}ms, max=${maxTime}ms, SLA=${api.maxTime}ms`);
        // Use softer assertion for CI environments
        if (process.env.CI) {
          // In CI, warn but don't fail if within 2x SLA
          expect(avgTime).toBeLessThan(api.maxTime * 2);
        } else {
          expect(avgTime).toBeLessThan(api.maxTime);
        }
        if (avgTime <= api.maxTime) {
          console.log(`✅ ${api.name} meets performance SLA`);
        } else {
          console.log(`⚠️ ${api.name} exceeds performance SLA (${avgTime.toFixed(0)}ms > ${api.maxTime}ms)`);
        }
      }
      // Summary report
      const passedSLAs = performanceResults.filter(r => r.passes).length;
      console.log(`\n📊 Performance Summary: ${passedSLAs}/${performanceResults.length} APIs meet SLA`);
    });
    test(`${tags.performance} should handle complex dashboard queries efficiently`, async ({ 
      authenticatedPage,
      testHelpers,
      apiContext 
    }) => {
      console.log('⚡ Testing complex dashboard query performance');
      await testHelpers.navigateTo('/dashboard');
      // Measure dashboard load time
      const startTime = Date.now();
      // Force dashboard refresh
      await authenticatedPage.reload();
      await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
      // Wait for dashboard elements to load
      await authenticatedPage.waitForSelector('h1:has-text("Dashboard"), h2:has-text("Dashboard"), [data-testid="dashboard"]', { 
        timeout: 10000 
      });
      const loadTime = Date.now() - startTime;
      console.log(`Dashboard load time: ${loadTime}ms`);
      // Dashboard should load within reasonable time (adjust for CI)
      const maxLoadTime = process.env.CI ? 5000 : 3000;
      expect(loadTime).toBeLessThan(maxLoadTime);
      // Test dashboard API performance specifically
      const dashboardApiResult = await measureApiResponse(apiContext, '/api/reporting/dashboard');
      console.log(`Dashboard API response time: ${dashboardApiResult.duration}ms`);
      expect(dashboardApiResult.success).toBe(true);
    });
  });
  test.describe('Concurrent User Simulation', () => {
    test(`${tags.performance} ${tags.slow} should handle multiple concurrent users`, async ({ 
      browser,
      testHelpers 
    }) => {
      console.log('⚡ Testing concurrent user load');
      const concurrentUsers = process.env.CI ? 3 : 5; // Fewer users in CI
      const contexts = [];
      const pages = [];
      try {
        // Create multiple browser contexts (simulating different users).
        // No shared storageState file here: e2e-auth.json is a
        // scenario-config artifact and does not exist in the main world —
        // each context authenticates through the profile-selection flow
        // (helpers.setupPage), same as the rest of the main suite.
        for (let i = 0; i < concurrentUsers; i++) {
          const context = await browser.newContext();
          const page = await context.newPage();
          contexts.push(context);
          pages.push(page);
        }
        // Login all users concurrently (profile-selection flow per context)
        console.log(`Logging in ${concurrentUsers} concurrent users...`);
        const loginPromises = pages.map(async (page, index) => {
          const helpers = new TestHelpers(page);
          await page.goto('/', { waitUntil: 'domcontentloaded' });
          await helpers.setupPage();
          return { page, helpers, index };
        });
        const loggedInUsers = await Promise.all(loginPromises);
        console.log(`✅ All ${concurrentUsers} users logged in`);
        // Simulate concurrent operations
        console.log('Simulating concurrent operations...');
        const operationPromises = loggedInUsers.map(async ({ page, helpers, index }) => {
          const operations = [
            async () => {
              await helpers.navigateTo('/projects');
              await helpers.waitForPageReady();
              console.log(`User ${index + 1}: Loaded projects`);
            },
            async () => {
              await helpers.navigateTo('/assignments');
              await helpers.waitForPageReady();
              console.log(`User ${index + 1}: Loaded assignments`);
            },
            async () => {
              await helpers.navigateTo('/people');
              await helpers.waitForPageReady();
              console.log(`User ${index + 1}: Loaded people`);
            }
          ];
          // Execute random operations
          const randomOp = operations[Math.floor(Math.random() * operations.length)];
          const startTime = Date.now();
          await randomOp();
          const duration = Date.now() - startTime;
          return { user: index + 1, duration };
        });
        const results = await Promise.all(operationPromises);
        // Check performance under load
        const avgDuration = results.reduce((sum, r) => sum + r.duration, 0) / results.length;
        console.log(`\n📊 Concurrent Operations Summary:`);
        console.log(`Average operation time: ${avgDuration.toFixed(0)}ms`);
        // Performance should not degrade significantly under concurrent load
        // (each operation includes full page loads on the shared e2e stack;
        // measured ~18s cold — 30s catches real degradation, not jitter)
        const maxAcceptableTime = 30000;
        expect(avgDuration).toBeLessThan(maxAcceptableTime);
      } finally {
        // Cleanup
        await Promise.all(contexts.map(context => context.close()));
      }
    });
  });
  test.describe('Frontend Rendering Performance', () => {
    test(`${tags.performance} should render large data tables efficiently`, async ({ 
      authenticatedPage,
      testHelpers,
      testDataHelpers 
    }) => {
      console.log('⚡ Testing large data table rendering');
      // Navigate to assignments (which has our test data)
      await testHelpers.navigateTo('/assignments');
      // Measure table rendering time
      const startTime = Date.now();
      await testHelpers.waitForDataTable();
      const tableLoadTime = Date.now() - startTime;
      console.log(`Table load time with ${testData.assignments.length} assignments: ${tableLoadTime}ms`);
      // Table should render quickly even with test data
      expect(tableLoadTime).toBeLessThan(2000);
      // Test pagination performance if available
      const nextPageButton = authenticatedPage.locator('button:has-text("Next"), [aria-label="Next page"]');
      if (await nextPageButton.isVisible()) {
        const paginationStart = Date.now();
        await nextPageButton.click();
        await authenticatedPage.waitForLoadState('networkidle', { timeout: 30000 });
        const paginationTime = Date.now() - paginationStart;
        console.log(`Pagination time: ${paginationTime}ms`);
        expect(paginationTime).toBeLessThan(1000);
      }
      // Test search/filter performance
      const searchInput = authenticatedPage.locator('input[placeholder*="search"], input[name*="search"]').first();
      if (await searchInput.isVisible()) {
        const searchStart = Date.now();
        await searchInput.fill(testContext.prefix);
        await authenticatedPage.waitForLoadState("domcontentloaded", { timeout: 3000 }).catch(() => {}); // Debounce
        const searchTime = Date.now() - searchStart;
        console.log(`Search filter time: ${searchTime}ms`);
        expect(searchTime).toBeLessThan(1500);
      }
    });
    test(`${tags.performance} should handle rapid navigation without memory leaks`, async ({ 
      authenticatedPage,
      testHelpers 
    }) => {
      console.log('⚡ Testing rapid navigation performance');
      const pages = ['/dashboard', '/projects', '/people', '/assignments', '/reports'];
      const navigationTimes = [];
      // Rapid navigation test
      for (let i = 0; i < 10; i++) {
        const targetPage = pages[i % pages.length];
        const navStart = Date.now();
        await testHelpers.navigateTo(targetPage);
        const navTime = Date.now() - navStart;
        navigationTimes.push(navTime);
        console.log(`Navigation ${i + 1} to ${targetPage}: ${navTime}ms`);
      }
      // Check for performance degradation
      const firstHalf = navigationTimes.slice(0, 5);
      const secondHalf = navigationTimes.slice(5);
      const avgFirstHalf = firstHalf.reduce((a, b) => a + b) / firstHalf.length;
      const avgSecondHalf = secondHalf.reduce((a, b) => a + b) / secondHalf.length;
      console.log(`\n📊 Navigation Performance:`);
      console.log(`First half average: ${avgFirstHalf.toFixed(0)}ms`);
      console.log(`Second half average: ${avgSecondHalf.toFixed(0)}ms`);
      // Performance should not degrade significantly
      const degradation = ((avgSecondHalf - avgFirstHalf) / avgFirstHalf) * 100;
      console.log(`Performance degradation: ${degradation.toFixed(1)}%`);
      // Allow up to 50% degradation (memory pressure, caching effects)
      expect(degradation).toBeLessThan(50);
    });
  });
  test.describe('Load Testing with Bulk Data', () => {
    test(`${tags.performance} ${tags.slow} should handle large dataset operations`, async ({ 
      apiContext,
      testDataHelpers 
    }) => {
      // Opt-in, not dead: the bulk dataset (500 assignments + ~650 cleanup
      // deletes) is too heavy for the default suite. test.skip here keeps the
      // gate real — RUN_PERFORMANCE_TESTS=1 actually executes the body.
      test.skip(
        !process.env.RUN_PERFORMANCE_TESTS,
        'Set RUN_PERFORMANCE_TESTS=1 to run the bulk-data performance test'
      );
      // Opt-in bulk runs are slower than the suite timeout: 500 creates plus
      // ~650 cleanup deletes.
      test.setTimeout(180_000);
      console.log('⚡ Testing with large dataset');

      const largeTestContext = testDataHelpers.createTestContext('perfbulk');
      // Create the entities first, then generate 500 assignments over distinct
      // project/person keys. The generic createBulkTestData loop pairs
      // i % projects with i % people, so 500 rows would repeat after
      // lcm(50, 100) = 100 keys and used to drop 400 on ASSIGNMENT_DUPLICATE
      // while still reporting success.
      const largeTestData = await testDataHelpers.createBulkTestData(largeTestContext, {
        projects: 50,
        people: 100,
        assignments: 0
      });
      const rolesResponse = await apiContext.get('/api/roles');
      const rolesBody = await rolesResponse.json();
      const role = rolesBody.data?.[0] ?? rolesBody?.[0];
      expect(role?.id, 'a role fixture is required for the bulk dataset').toBeTruthy();

      try {
        const targetAssignments = 500;
        for (let i = 0; i < targetAssignments; i++) {
          await testDataHelpers.createTestAssignment(largeTestContext, {
            project: largeTestData.projects[i % largeTestData.projects.length],
            person: largeTestData.people[Math.floor(i / largeTestData.projects.length)],
            role
          });
        }

        // Read back the rows from the API: a create that silently failed must
        // fail here instead of being averaged into the timings below.
        const listResponse = await apiContext.get('/api/assignments?limit=2000');
        const listBody = await listResponse.json();
        const listedRows = listBody?.data?.data ?? listBody?.data ?? [];
        const bulkProjectIds = new Set(largeTestData.projects.map((project: any) => String(project.id)));
        const bulkRows = listedRows.filter((row: any) => bulkProjectIds.has(String(row.project_id)));
        console.log(`Bulk assignments read back: ${bulkRows.length}/${targetAssignments}`);
        expect(bulkRows.length, 'bulk dataset size read back from the API').toBe(targetAssignments);

        // Measure paginated list endpoints at a page size that covers the
        // dataset (default limit=50 would hide it). Each request must succeed:
        // a fast 4xx/5xx is not a performance pass.
        const endpoints = [
          { url: '/api/projects?limit=500', name: 'Projects' },
          { url: '/api/people?limit=500', name: 'People' },
          { url: '/api/assignments?limit=500', name: 'Assignments' }
        ];
        for (const endpoint of endpoints) {
          const result = await measureApiResponse(apiContext, endpoint.url);
          console.log(`${endpoint.name} with large dataset: ${result.duration}ms (${result.size} bytes, status ${result.status})`);
          expect(result.status, `${endpoint.name} must answer 200`).toBe(200);
          expect(result.success, `${endpoint.name} must not be an error response`).toBe(true);
          expect(result.duration).toBeLessThan(2000);
        }
      } finally {
        // Clean up large dataset
        await testDataHelpers.cleanupTestContext(largeTestContext);
      }
    });
  });
});