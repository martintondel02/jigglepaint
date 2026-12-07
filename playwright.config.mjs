/**
 * Playwright configuration for the JigglePaint E2E suite.
 *
 * The app is a zero-build, statically served ES-module app. These tests drive it in
 * headless Chromium against the real dev server (`npm run dev`) at 127.0.0.1:4180.
 *
 * @see docs/CONTRACTS.md — window.__jiggle test-hook contract used by every spec.
 */
import { defineConfig, devices } from 'playwright/test';

const PORT = 4180;
const BASE_URL = `http://127.0.0.1:${PORT}`;

export default defineConfig({
  testDir: './tests/e2e',
  testMatch: '**/*.spec.mjs',
  fullyParallel: true,
  // Two workers keeps the animated-canvas and MediaRecorder tests deterministic
  // without serialising the whole suite.
  workers: 2,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  // 90s is enough for real-time video capture (~2s) plus GIF encoding; the
  // export specs raise their own timeout for the heavier cases.
  timeout: 90_000,
  expect: { timeout: 10_000 },
  outputDir: 'test-results',
  reporter: [
    ['list'],
    ['html', { outputFolder: 'playwright-report', open: 'never' }],
    ['json', { outputFile: 'test-results/results.json' }],
  ],
  use: {
    baseURL: BASE_URL,
    viewport: { width: 1440, height: 900 },
    actionTimeout: 20_000,
    navigationTimeout: 30_000,
    acceptDownloads: true,
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: {
        ...devices['Desktop Chrome'],
        viewport: { width: 1440, height: 900 },
      },
    },
  ],
  webServer: {
    command: 'npm run dev',
    url: BASE_URL,
    reuseExistingServer: true,
    timeout: 30_000,
    stdout: 'pipe',
    stderr: 'pipe',
    env: {
      PORT: String(PORT),
      HOST: '127.0.0.1',
    },
  },
});
