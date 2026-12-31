import { defineConfig, devices } from "@playwright/test";

// Set in the runner before workers fork; names this run's database files so two runs in one worktree don't collide.
process.env.FIFORE_E2E_RUN_ID ??= String(process.pid);

/**
 * Playwright configuration for fi-fore UI tests
 *
 * Tests run against the Electron app running locally.
 * For now, tests are designed to run manually during development.
 */
export default defineConfig({
  testDir: "./test/e2e",

  // Unpacks Electron before workers fork, so cold workers don't race on it (#2744).
  globalSetup: "./test/e2e/electron-global-setup.ts",

  // Test timeout
  timeout: 30 * 1000,
  expect: {
    timeout: 5000,
  },

  // Run all tests in parallel across files and within files
  fullyParallel: true,

  // Workers - one per CPU core, capped to avoid port exhaustion
  workers: process.env.CI ? 4 : 8,

  // Fail the build on CI if you accidentally left test.only in the source code
  forbidOnly: !!process.env.CI,

  // Retry on CI only
  retries: process.env.CI ? 2 : 0,

  // Reporter
  reporter: [["html", { open: "never" }]],

  // Shared settings for all projects
  use: {
    // Collect trace when retrying the failed test
    trace: "on-first-retry",

    // Screenshot on failure
    screenshot: "only-on-failure",
  },

  // Configure projects for different browsers
  projects: [
    {
      name: "chromium",
      use: { ...devices["Desktop Chrome"] },
    },
  ],

  // Force exit after tests complete to prevent hanging
  updateSnapshots: "missing",
});
