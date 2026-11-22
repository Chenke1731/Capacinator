import { defineConfig, devices } from '@playwright/test';
import { attachE2EWorldLock } from './tests/e2e/helpers/e2e-world-lock.js';

// E2E 环境互斥锁（见 playwright.config.ts 里同一段说明）：与主套件共用同一个
// 环境，配置加载时拿锁，被占用即带持有者信息退出。`--list` 不拿锁；工作进程
// 不拿也不判。
const isPlaywrightWorker = process.env.TEST_WORKER_INDEX !== undefined;
if (!isPlaywrightWorker && !process.argv.includes('--list')) attachE2EWorldLock('playwright.scenario.config.ts');

/**
 * Playwright configuration specifically for scenario planning tests.
 * These tests focus on database corruption prevention and require special handling.
 */
export default defineConfig({
  testDir: './tests/e2e',
  // v1.4 consolidation: this config is the SOLE scenario runner — the pattern
  // absorbs every *scenario* spec (not just scenario-* prefixed), taking over
  // the 141 tests the main config's deleted `scenarios` project used to run.
  testMatch: /.*scenario.*\.spec\.ts$/,
  // Archived specs stay archived (v1.4: the 3 zombies in archived/
  // scenario-basic-test ran green here for weeks before anyone noticed)
  testIgnore: ['**/archived/**'],
  
  /* Run tests in files in parallel but run tests within files serially for database safety */
  fullyParallel: false,
  // 2026-09-24 (D13): raised 1 → 2 after the suite moved to per-run DB
  // rebuild + prefix-isolated API data; files no longer share mutable state.
  // If cross-file flakes appear (e.g. auto-select stealing), drop back to 1.
  // 2026-11-22: local 2 → 5 (CI stays 2). Measured with --retries=0 on the
  // full 141-test lane: 2 workers 786s → 3 workers 534s → 5 workers 366s,
  // 141/141 green at each. Utilization ~92% at 2 workers proved the lane was
  // parallelism-bound (19 files, longest 184s serial ≪ ideal), and no
  // cross-file interference appeared up to 5.
  workers: process.env.CI ? 2 : 5,
  
  /* Unconditional since 2026-11-22 (no CI in this project): a local `.only`
     could shrink the lane to one test while `--list` still counted 145. */
  forbidOnly: true,
  
  /* Retry on CI only for flaky network issues, not for logic errors */
  retries: process.env.CI ? 1 : 0,

  /* Reporter to use. See https://playwright.dev/docs/test-reporters */
  reporter: [
    ['html', { outputFolder: 'test-results/scenario-html-report' }],
    ['json', { outputFile: 'test-results/scenario-results.json' }],
    ['junit', { outputFile: 'test-results/scenario-junit.xml' }]
  ],
  
  /* Shared settings for all the projects below. See https://playwright.dev/docs/api/class-testoptions. */
  use: {
    /* Base URL to use in actions like `await page.goto('/')`. */
    baseURL: 'http://localhost:3122',
    
    /* API base URL for request operations */
    extraHTTPHeaders: {
      'Accept': 'application/json',
    },
    
    /* Collect trace when retrying the failed test. See https://playwright.dev/docs/trace-viewer */
    trace: 'retain-on-failure',
    
    /* Screenshot on failure */
    screenshot: 'only-on-failure',
    
    /* Video recording for critical scenario tests */
    video: 'retain-on-failure',
    
    /* Longer timeout for database operations */
    actionTimeout: 10000,
    navigationTimeout: 15000,
  },

  /* Configure global setup and teardown */
  globalSetup: './tests/e2e/helpers/global-setup.ts',
  globalTeardown: './tests/e2e/helpers/global-teardown.ts',

  /* Configure projects for major browsers */
  projects: [
    {
      name: 'scenario-chrome',
      use: { ...devices['Desktop Chrome'] },
      // Project-level testMatch replaces the config-level one — keep both in
      // sync (same broad pattern, per the v1.4 sole-runner consolidation).
      testMatch: /.*scenario.*\.spec\.ts$/
    }
  ],

  /* E2E world servers — same pair as playwright.config.ts (must mirror
     E2E_PORTS in tests/e2e/helpers/port-cleanup.ts). The old pair
     (backend 3131 / frontend 3130) was self-contradictory: the frontend
     had no PORT env, so its /api proxy silently targeted 3110 — the dev
     backend. Unified onto the e2e world (3111/3122). */
  webServer: [
    {
      command: 'npx tsx src/server/index.ts',
      url: 'http://localhost:3111/api/health',
      timeout: 90_000,
      reuseExistingServer: !process.env.CI,
      env: { NODE_ENV: 'e2e', PORT: '3111', FORCE_COLOR: '0' },
      stdout: 'pipe',
    },
    {
      command:
        'npx vite --config client-vite.config.ts --port 3122 --strictPort',
      url: 'http://localhost:3122',
      timeout: 30_000,
      reuseExistingServer: !process.env.CI,
      // PORT feeds the /api proxy target in client-vite.config.ts — without
      // it the proxy silently defaults to 3110 = the DEV backend (see
      // playwright.config.ts webServer comment).
      env: { VITE_E2E: '1', PORT: '3111' },
    }
  ],

  /* Test timeouts */
  timeout: 30000,
  expect: {
    timeout: 10000
  },

  /* Output directory for test artifacts */
  outputDir: 'test-results/scenario-artifacts/',
  
  /* Global test configuration */
  // 49 scenario tests exceed the old 10-minute cap (2026-09-24 run: 9 passed,
  // 40 "did not run" at cutoff). 30 minutes covers the full suite.
  globalTimeout: 1800000,
  
  /* Metadata for test reports */
  metadata: {
    testType: 'Scenario Planning E2E Tests',
    focus: 'Database Corruption Prevention',
    criticality: 'HIGH - These tests prevent data loss',
    description: 'Critical tests ensuring scenario merge operations never corrupt the database'
  }
});