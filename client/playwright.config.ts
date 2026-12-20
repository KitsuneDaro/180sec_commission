import { fileURLToPath } from 'node:url'

const serverDirectory = fileURLToPath(new URL('../server', import.meta.url))
const clientDirectory = fileURLToPath(new URL('.', import.meta.url))

export default {
  testDir: '../tests/ui',
  fullyParallel: false,
  forbidOnly: Boolean(process.env.CI),
  retries: process.env.CI ? 1 : 0,
  workers: 1,
  reporter: 'list',
  use: {
    baseURL: 'http://127.0.0.1:5175',
    browserName: 'chromium',
    trace: 'retain-on-failure',
  },
  webServer: [
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 3101 --strictPort',
      cwd: serverDirectory,
      url: 'http://127.0.0.1:3101/health',
      env: {
        ALLOWED_ORIGINS: 'http://127.0.0.1:5175',
        MATCH_BATCH_INTERVAL_MS: '500',
        MATCH_DURATION_MS: '10000',
        NODE_ENV: 'test',
        PORT: '3101',
      },
      reuseExistingServer: false,
      timeout: 30_000,
    },
    {
      command: 'npm run dev -- --host 127.0.0.1 --port 5175 --strictPort --bypass-lock',
      cwd: clientDirectory,
      url: 'http://127.0.0.1:5175',
      env: { VITE_WS_URL: 'ws://127.0.0.1:3101/ws' },
      reuseExistingServer: false,
      timeout: 30_000,
    },
  ],
}