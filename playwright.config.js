// @ts-check
const { defineConfig, devices } = require("@playwright/test");

// Ports are overridable so the suite can run next to a normal dev setup.
const WS_PORT = Number(process.env.E2E_WS_PORT) || 18001;
const APP_PORT = Number(process.env.E2E_APP_PORT) || 18080;

/**
 * End-to-end multiplayer tests.
 *
 * Requires the character icons in src/assets/icons (npm run fetch-assets).
 * The app server below builds and previews directly, so a test run never
 * re-clones them.
 */
module.exports = defineConfig({
  testDir: "./tests/e2e",
  // tests share the single ws server but use unique channels, so they can run in parallel
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 2 : undefined,
  timeout: 60 * 1000,
  expect: { timeout: 10 * 1000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${APP_PORT}/`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1400, height: 1000 },
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
  webServer: [
    {
      command: "node server/index.js",
      env: {
        NODE_ENV: "development",
        PORT: String(WS_PORT),
        // keep heartbeats from interfering, and avoid the rate limiter
        PING_INTERVAL: "30000",
      },
      port: WS_PORT,
      reuseExistingServer: !process.env.CI,
      timeout: 30 * 1000,
      stdout: "ignore",
      stderr: "pipe",
    },
    {
      // a production build served by vite preview: no live reload or error
      // overlay to interfere with tests, and closest to what users run
      command: `npx vite build --outDir dist-e2e --emptyOutDir && npx vite preview --outDir dist-e2e --port ${APP_PORT} --strictPort`,
      env: {
        VITE_WS_URL: `ws://localhost:${WS_PORT}/`,
      },
      url: `http://localhost:${APP_PORT}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 2 * 60 * 1000,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
