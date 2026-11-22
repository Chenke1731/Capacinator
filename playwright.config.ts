import { defineConfig, devices } from '@playwright/test';
import * as path from 'path';
import { fileURLToPath } from 'url';
import { attachE2EWorldLock } from './tests/e2e/helpers/e2e-world-lock.js';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

// E2E 环境互斥锁（盲审 2026-11-22，D 项）。两个套件（本文件与
// playwright.scenario.config.ts）共用后端 3111 / 前端 3122 / 一个库 / 一份登录
// 状态；此前两个运行重叠时后来者直接复用前者的服务和库，没有任何东西拦。
// 锁必须在配置加载时拿：Playwright 的顺序是「清空 outputDir → 启动/复用
// webServer → globalSetup」，等 globalSetup 能检查时目录已经清过了。被占用时
// 这里抛错，Playwright 带着持有者信息退出（exit 1），不启动任何东西。
// 任何加载本文件且不带 --list 的长驻进程（例如 IDE 的测试发现）也会持锁；
// 被拒时的提示里有它的 pid 和命令，关掉它即可。
// `--list` 只枚举用例、不碰环境，不拿锁（集合台账就是用它计数的）。
// 工作进程也会加载本文件（每个 worker 一遍）：锁只属于运行器主进程，工作进程
// 不拿也不判——否则 worker 会被自己这一轮运行拒绝，用例凭空变成 flaky。
const isPlaywrightWorker = process.env.TEST_WORKER_INDEX !== undefined;
if (!isPlaywrightWorker && !process.argv.includes('--list')) attachE2EWorldLock('playwright.config.ts');

/**
 * Unified Playwright Configuration
 * Single source of truth for all e2e tests
 */
export default defineConfig({
  testDir: './tests/e2e',
  // Exclude the archive as a DIRECTORY: the finer '**/archived/**/*.spec.ts'
  // glob failed to match files directly under archived/ — Playwright then
  // tried to load them, their broken relative imports (archived/fixtures)
  // errored, and whole-suite discovery collapsed to "0 tests".
  testIgnore: ['**/archived/**'],
  
  /* Unconditional since 2026-11-22: this project runs no CI, so gating on CI
     left `.only` free to shrink the whole lane to one test locally while the
     collection ledger (counted with `--list`, filterOnly:false) still said 278. */
  forbidOnly: true,
  
  /* Retry on CI only */
  retries: process.env.CI ? 2 : 1,
  
  /* Limit workers for better stability.
     Local 4 → 5 (2026-11-22): measured on the full 278-test run with
     --retries=0: 719s → 606s (−16%); the lane is fullyParallel=false with 34
     files (longest 246s ≪ ideal 487s), so the 5th worker is pure gain. The
     single zero-retry failure in that run (capacity tables read before data,
     9a0d6650) was a test defect, not concurrency. CI stays at 2 (never
     measured there). */
  workers: process.env.CI ? 2 : 5,
  
  /* Reporter configuration */
  reporter: process.env.CI 
    ? [['html'], ['github']]
    : [['list'], ['html', { open: 'never' }]],
  
  /* Global timeout for each test */
  timeout: 60000,
  
  /* Global timeout for expect assertions */
  expect: {
    timeout: 10000
  },

  /* Global setup and teardown */
  globalSetup: './tests/e2e/helpers/e2e-global-setup.ts',
  globalTeardown: './tests/e2e/helpers/global-teardown.ts',
  
  /* Shared settings for all projects */
  use: {
    /* Base URL — E2E frontend port, must mirror E2E_PORTS.frontend
       (tests/e2e/helpers/port-cleanup.ts). Never 3120 (dev client). */
    baseURL: process.env.BASE_URL || 'http://localhost:3122',
    
    /* Trace collection */
    trace: 'on-first-retry',
    
    /* Screenshots */
    screenshot: 'only-on-failure',
    
    /* Ignore HTTPS errors for local development */
    ignoreHTTPSErrors: true,
    
    /* Timeout configuration */
    actionTimeout: 30000,
    navigationTimeout: 30000,
    
    /* Video recording */
    video: 'retain-on-failure',
    
    /* Viewport */
    viewport: { width: 1280, height: 720 },
    
    /* Locale and timezone */
    locale: 'en-US',
    timezoneId: 'America/New_York',
  },

  /* Test projects configuration */
  projects: [
    // Quick smoke tests
    {
      name: 'smoke',
      testMatch: /.*smoke.*\.spec\.ts$/,
      use: { 
        ...devices['Desktop Chrome'],
        // Faster timeout for smoke tests
        navigationTimeout: 15000,
      },
    },

    // Main test suite - Chrome
    {
      name: 'chromium',
      // Project-level testIgnore REPLACES the config-level one, so the
      // archived/ exclusion must be repeated here — without it Playwright
      // loads the archive's specs, their broken imports (archived/fixtures)
      // error out, and default discovery collapses to "0 tests" (silently
      // zeroing the main suite; path-filtered runs kept working, which is
      // why nobody noticed).
      testMatch: /\.spec\.ts$/,
      // api specs are excluded: pure-API tests (no `page` usage) run in the
      // api project — one runner per world (v1.4 P4 migration).
      testIgnore: [/.*archived.*/, /.*smoke.*\.spec\.ts$/, /.*slow.*\.spec\.ts$/, /.*scenario.*\.spec\.ts$/, /.*api.*\.spec\.ts$/],
      use: { ...devices['Desktop Chrome'] },
    },

    // API tests (no browser needed). testIgnore REPLACES the config-level
    // one, so archived/ must be repeated here; scenario specs are excluded
    // because playwright.scenario.config.ts is their sole runner (v1.4) —
    // api-scenario-filtering drives a real browser page, not a request context.
    {
      name: 'api',
      testMatch: /.*api.*\.spec\.ts$/,
      testIgnore: ['**/archived/**', /.*scenario.*\.spec\.ts$/],
      use: {
        // No browser context for API tests
        browserName: 'chromium',
        headless: true,
      },
    },
  ],

  /* Folder for test artifacts. A subfolder of its own: Playwright empties
     outputDir when a run starts, and this used to be `test-results/` itself —
     so every main-lane start deleted the scenario lane's html / json / junit
     reports, which playwright.scenario.config.ts writes as siblings. */
  outputDir: 'test-results/main-artifacts/',

  /* E2E world servers — owned & reaped by Playwright (must mirror E2E_PORTS
     in tests/e2e/helpers/port-cleanup.ts; never 3110/3120 = dev stack).
     Backend NODE_ENV=e2e rebuilds .e2e-data/e2e-test.db from scratch. */
  webServer: [
    {
      command: 'npx tsx src/server/index.ts',
      url: `http://localhost:3111/api/health`,
      timeout: 90_000, // first run includes db rebuild + migrations + seed
      reuseExistingServer: !process.env.CI,
      env: { NODE_ENV: 'e2e', PORT: '3111', FORCE_COLOR: '0', AUDIT_ENABLED: 'true' },
      stdout: 'pipe',
    },
    {
      command:
        'npx vite --config client-vite.config.ts --port 3122 --strictPort',
      url: 'http://localhost:3122',
      timeout: 30_000,
      reuseExistingServer: !process.env.CI,
      // VITE_E2E disables the nginx-topology HMR websocket — its failed
      // wss handshake polluted the "no console errors" test (flaky).
      // PORT feeds the /api proxy target in client-vite.config.ts — without
      // it the proxy silently defaults to 3110 = the DEV backend, and the
      // e2e browser reads/writes dev data (incident: scenario tests never
      // saw apiContext-created data on 3111).
      env: { VITE_E2E: '1', PORT: '3111' },
    },
  ],

  /* Configure web server */
  // webServer: process.env.CI ? undefined : {
  //   command: 'npm run dev',
  //   url: 'http://localhost:3120/api/health',
  //   timeout: 120 * 1000,
  //   reuseExistingServer: true,
  //   stdout: 'pipe',
  //   stderr: 'pipe',
  // },
});