import { defineConfig } from '@playwright/test';
// The platform bundle in the fake SuperCloud workplace (tests/werkplek). Build it first: pnpm build:platform.
export default defineConfig({
  testDir: './tests/werkplek',
  use: { ...(process.env.PAINT_TEST_BROWSER_CHANNEL ? { channel: process.env.PAINT_TEST_BROWSER_CHANNEL } : {}), baseURL: 'http://localhost:49332', viewport: { width: 1600, height: 1000 } },
  webServer: { command: 'node tests/werkplek/server.mjs', url: 'http://localhost:49332', reuseExistingServer: false },
});
