import { defineConfig } from '@playwright/test';

const executablePath = process.env.PLAYWRIGHT_CHROMIUM_EXECUTABLE;
const port = process.env.E2E_PORT ?? '4173';
const baseURL = `http://127.0.0.1:${port}`;

export default defineConfig({
  testDir: 'tests',
  outputDir: `test-results/${port}`,
  forbidOnly: Boolean(process.env.CI),
  use: {
    baseURL,
    ...(executablePath ? { launchOptions: { executablePath } } : {}),
  },
  webServer: {
    command: `node ./apps/web/node_modules/vite/bin/vite.js preview apps/web --host 127.0.0.1 --port ${port} --strictPort`,
    url: baseURL,
    reuseExistingServer: false,
    gracefulShutdown: { signal: "SIGINT", timeout: 3000 },
  },
});
