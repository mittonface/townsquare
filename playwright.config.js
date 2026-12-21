// @ts-check
const { defineConfig, devices } = require("@playwright/test");

// Ports are overridable so the suite can run next to a normal dev setup.
const WS_PORT = Number(process.env.E2E_WS_PORT) || 18001;
const APP_PORT = Number(process.env.E2E_APP_PORT) || 18080;
// email (#331: verification on registering, reset links) goes to the SMTP
// catcher tests/e2e/mailCatcher.js runs for the whole run
const { SMTP_PORT } = require("./tests/e2e/mail");
// the accounts and live sessions; docker-compose.yml's database by default
const DATABASE_URL =
  process.env.E2E_DATABASE_URL ||
  "postgres://townsquare:townsquare@localhost:55432/townsquare";

/**
 * End-to-end multiplayer tests.
 *
 * Requires the character icons in src/assets/icons (npm run fetch-assets)
 * and Postgres for accounts: `docker compose up -d db`, or E2E_DATABASE_URL.
 * The app server below builds and previews directly, so a test run never
 * re-clones them.
 */
module.exports = defineConfig({
  testDir: "./tests/e2e",
  // the SMTP catcher the server's email goes to (#331)
  globalSetup: "./tests/e2e/mailCatcher.js",
  // tests share the single ws server but use unique channels, so they can run in parallel
  fullyParallel: true,
  forbidOnly: !!process.env.CI,
  retries: process.env.CI ? 1 : 0,
  workers: process.env.CI ? 4 : undefined,
  timeout: 60 * 1000,
  expect: { timeout: 10 * 1000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    baseURL: `http://localhost:${APP_PORT}/`,
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1400, height: 1000 },
  },
  projects: [
    {
      name: "chromium",
      use: {
        ...devices["Desktop Chrome"],
        // voice: no microphone prompt, and audio may play without a click
        launchOptions: {
          args: [
            "--use-fake-ui-for-media-stream",
            "--use-fake-device-for-media-stream",
            "--autoplay-policy=no-user-gesture-required",
          ],
        },
      },
    },
  ],
  webServer: [
    {
      command: "node server/index.js",
      env: {
        NODE_ENV: "development",
        PORT: String(WS_PORT),
        // keep heartbeats from interfering
        PING_INTERVAL: "30000",
        // live games need accounts, and so Postgres (docker compose up -d db)
        DATABASE_URL: DATABASE_URL,
        // tests register from a random X-Forwarded-For each, so they don't
        // share the per-IP registration limit (tests/e2e/helpers.js)
        TRUST_PROXY: "1",
        // a short grace before the storyteller role opens to claims, so
        // tests/e2e/storytellers.spec.js needn't wait 5 minutes
        STORYTELLER_GRACE_MS: "3000",
        // a game nobody is connected to ends after 10 s, checked every
        // second, without the startup grace, so tests/e2e/landing.spec.js
        // can host an ended game's id again (#281). Matches SESSION_TTL_MS
        // in tests/e2e/helpers.js
        SESSION_TTL: "10000",
        SESSION_SWEEP_MS: "1000",
        STARTUP_GRACE_MS: "0",
        // email on (#331): verification and "Forgot password?"; the links
        // point at the app
        SMTP_HOST: "127.0.0.1",
        SMTP_PORT: String(SMTP_PORT),
        SMTP_TLS: "none",
        EMAIL_FROM: "Town Square e2e <noreply@example.com>",
        SITE_URL: `http://localhost:${APP_PORT}`,
        // voice (tests/e2e/voice.spec.js) only with a LiveKit server
        ...(process.env.E2E_LIVEKIT_URL
          ? {
              LIVEKIT_URL: process.env.E2E_LIVEKIT_URL,
              LIVEKIT_API_KEY: process.env.E2E_LIVEKIT_API_KEY || "devkey",
              LIVEKIT_API_SECRET:
                process.env.E2E_LIVEKIT_API_SECRET || "secret",
            }
          : {}),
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
      // the app talks to its own origin, as in production: vite preview
      // proxies /api and /v2 to the game server (vite.config.mjs)
      env: {
        GAME_SERVER_URL: `http://localhost:${WS_PORT}`,
      },
      url: `http://localhost:${APP_PORT}/`,
      reuseExistingServer: !process.env.CI,
      timeout: 2 * 60 * 1000,
      stdout: "ignore",
      stderr: "pipe",
    },
  ],
});
