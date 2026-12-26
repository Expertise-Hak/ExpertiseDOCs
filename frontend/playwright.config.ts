import { defineConfig, devices } from '@playwright/test';

const demoUrl = 'http://127.0.0.1:15173';
const realAdapterUrl = 'http://127.0.0.1:15174';
const liveUrl = process.env.TEST_LIVE_URL;

export default defineConfig({
  testDir: './e2e',
  timeout: 90_000,
  forbidOnly: !!process.env.CI,
  workers: 1,
  reporter: [
    ['list'],
    ['html', { open: 'never' }],
    ['junit', { outputFile: 'test-results/playwright.xml' }],
  ],
  use: {
    ...devices['Desktop Chrome'],
    trace: 'retain-on-failure',
    screenshot: 'only-on-failure',
  },
  projects: [
    { name: 'demo', testMatch: ['**/demo.spec.ts', '**/review-editor.spec.ts'], use: { baseURL: demoUrl } },
    { name: 'real-adapters', testMatch: '**/adapters.spec.ts', use: { baseURL: realAdapterUrl } },
    { name: 'admin-real', testMatch: '**/admin.spec.ts', use: { baseURL: realAdapterUrl } },
    { name: 'secretary-real', testMatch: '**/secretary.spec.ts', use: { baseURL: realAdapterUrl } },
    ...(liveUrl ? [{ name: 'live', testMatch: '**/live.spec.ts', use: { baseURL: liveUrl } }] : []),
  ],
  webServer: {
    command: 'npm run dev -- --host 127.0.0.1 --port 15173 --strictPort & VITE_USE_MOCK=false npm run dev -- --host 127.0.0.1 --port 15174 --strictPort & wait',
    env: { VITE_USE_MOCK: 'true' },
    url: demoUrl,
    reuseExistingServer: false,
  },
});
