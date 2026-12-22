import { defineConfig } from '@playwright/test'
const port = Number(process.env.E2E_PORT || 5413)
const origin = 'http://localhost:' + port
export default defineConfig({
  testDir: 'tests',
  testMatch: '*.e2e.ts',
  workers: process.env.CI ? 2 : 4,
  fullyParallel: true,
  // On a busy machine the first page of a browser takes long, and Firefox needs seconds to create a database
  timeout: 120000,
  expect: { timeout: 15000 },
  use: {
    baseURL: origin,
    viewport: { width: 1366, height: 820 },
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: 'npm start',
    url: origin + '/health',
    env: {
      PORT: String(port),
      DATA_DIR: '.data/e2e-' + port + '-' + Date.now(),
      MODE: 'dev',
      ORIGIN: origin,
      // All tests share one address
      RATE_ADDRESS: '100000',
    },
    reuseExistingServer: false,
  },
})
