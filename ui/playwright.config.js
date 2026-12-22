import { defineConfig } from '@playwright/test'

// Set E2E_PORT to run two sets at the same time.
const port = Number(process.env.E2E_PORT || 5199)
const baseURL = `http://127.0.0.1:${port}`

export default defineConfig({
  testDir: './e2e',
  outputDir: `./test-results/${port}`,
  fullyParallel: true,
  forbidOnly: Boolean(process.env.CI),
  reporter: 'list',
  use: {
    baseURL,
    browserName: 'chromium',
    viewport: { width: 1440, height: 900 },
    contextOptions: { reducedMotion: 'reduce' },
    trace: 'retain-on-failure',
  },
  webServer: {
    command: `npx vite --config demo/vite.config.js --host 127.0.0.1 --port ${port} --strictPort`,
    url: `${baseURL}/gallery.html`,
    reuseExistingServer: false,
  },
})
