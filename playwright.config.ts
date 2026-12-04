import { defineConfig } from '@playwright/test';
import { randomUUID } from 'node:crypto';

const port = Number(process.env.MI_TEST_PORT || 3012);
const baseURL = 'http://127.0.0.1:' + port;

export default defineConfig({
  testDir: './tests/browser',
  timeout: 90_000,
  workers: 1,
  use: {
    baseURL,
    launchOptions: { executablePath: process.env.MI_CHROMIUM || undefined },
    viewport: { width: 1440, height: 1100 },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: 'node server/index.ts', url: baseURL, reuseExistingServer: false, timeout: 15_000,
    env: {
      PORT: String(port), HOST: '127.0.0.1', MI_FIXTURE_MODE: '1', MI_SECURE_COOKIES: '0',
      MI_STUDIO_PASSWORD: 'fixture-browser-password',
      MI_SESSION_KEY: 'fixture-browser-key-32-characters-is-not-a-real-secret',
      MI_DB_PATH: '.local/browser-' + randomUUID() + '.sqlite',
    },
  },
});
