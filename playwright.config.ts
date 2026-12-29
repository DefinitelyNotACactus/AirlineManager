import { defineConfig, devices } from '@playwright/test';

const BASE_URL = 'http://127.0.0.1:4173/AirlineManager/';
const IS_CI = Boolean(process.env['CI']);

export default defineConfig({
  testDir: './e2e',
  testMatch: /(landing|globe)\.spec\.ts/,
  forbidOnly: IS_CI,
  retries: IS_CI ? 1 : 0,
  reporter: [['list'], ['html', { open: 'never' }]],
  use: {
    baseURL: BASE_URL,
    trace: 'retain-on-failure',
  },
  projects: [
    {
      name: 'chromium',
      use: { ...devices['Desktop Chrome'] },
    },
  ],
  webServer: {
    command: 'pnpm run preview --host 127.0.0.1 --port 4173 --strictPort',
    url: BASE_URL,
    reuseExistingServer: !IS_CI,
  },
});
