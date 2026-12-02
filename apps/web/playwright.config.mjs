import { defineConfig } from '@playwright/test';

export default defineConfig({
  testDir: './visual',
  testMatch: '**/*.pw.mjs',
  timeout: 60000,
  workers: 4,
  use: {
    baseURL: 'http://127.0.0.1:5189',
    viewport: { width: 1280, height: 720 },
    contextOptions: { reducedMotion: 'reduce' },
    screenshot: 'only-on-failure',
    launchOptions: { executablePath: process.env.CHROMIUM_PATH },
  },
  webServer: {
    command: 'node node_modules/vite/bin/vite.js --host 127.0.0.1 --port 5189',
    url: 'http://127.0.0.1:5189',
    reuseExistingServer: !process.env.CI,
  },
});
