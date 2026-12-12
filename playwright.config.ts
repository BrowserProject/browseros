import { defineConfig } from '@playwright/test'
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.e2e.ts',
  workers: 1,
  timeout: 50000,
  use: {
    baseURL: 'http://localhost:5413',
    viewport: { width: 1366, height: 820 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: 'npm start',
    url: 'http://localhost:5413/health',
    env: { PORT: '5413', DATA_DIR: '.data/e2e-' + Date.now(), MODE: 'dev', ORIGIN: 'http://localhost:5413' },
    reuseExistingServer: false,
  },
})
