import { defineConfig, devices } from '@playwright/test';

/**
 * E2E against a running stack (API :4000, games origin :4100, web :3000).
 * Start it with `pnpm dev:api` and `pnpm --filter @h5/web build && pnpm --filter @h5/web start`, or see README.
 * Uses the locally installed Chrome; CI installs browsers with `npx playwright install --with-deps`.
 */
export default defineConfig({
  testDir: 'tests/e2e',
  timeout: 60_000,
  fullyParallel: false,
  workers: process.env.CI ? 1 : undefined,
  reporter: [['list']],
  use: { baseURL: process.env.E2E_BASE_URL ?? 'http://localhost:3000', trace: 'retain-on-failure', screenshot: 'only-on-failure' },
  projects: [
    { name: 'desktop-chrome', use: { ...devices['Desktop Chrome'], channel: process.env.PW_CHANNEL ?? 'chrome' }, testIgnore: /mobile\.spec\.ts/ },
    { name: 'mobile-chrome', use: { ...devices['Pixel 7'], channel: process.env.PW_CHANNEL ?? 'chrome' }, testMatch: /mobile\.spec\.ts/ },
    // Cross-browser (OPS-007): runs in CI, where Playwright can download Firefox and WebKit.
    ...(process.env.PW_ALL_BROWSERS ? [
      { name: 'desktop-firefox', use: { ...devices['Desktop Firefox'] }, testIgnore: /mobile\.spec\.ts/ },
      { name: 'desktop-webkit', use: { ...devices['Desktop Safari'] }, testIgnore: /mobile\.spec\.ts/ },
      { name: 'mobile-webkit', use: { ...devices['iPhone 14'] }, testMatch: /mobile\.spec\.ts/ },
    ] : []),
  ],
});
