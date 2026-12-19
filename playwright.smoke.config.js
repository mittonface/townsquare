// @ts-check
const { defineConfig, devices } = require("@playwright/test");

/**
 * Post-deploy smoke tests (tests/smoke, `npm run test:smoke`).
 *
 * Runs against an already deployed stack, named by SMOKE_BASE_URL (for
 * example https://play.ottawaplaysbotc.com), and starts no servers. The
 * tests register their own throwaway accounts and delete them again, so
 * nothing needs provisioning. See tests/smoke/README.md.
 */
const baseURL = process.env.SMOKE_BASE_URL;
if (!baseURL) {
  throw new Error(
    "Set SMOKE_BASE_URL to the deployment to check, e.g. SMOKE_BASE_URL=https://play.ottawaplaysbotc.com npm run test:smoke",
  );
}

module.exports = defineConfig({
  testDir: "./tests/smoke",
  // one run registers two accounts, and registration is limited to a few per
  // IP per hour: no parallelism, and no retries (each would register again)
  fullyParallel: false,
  workers: 1,
  retries: 0,
  forbidOnly: !!process.env.CI,
  timeout: 60 * 1000,
  expect: { timeout: 15 * 1000 },
  reporter: process.env.CI ? [["list"], ["html", { open: "never" }]] : "list",
  outputDir: "test-results-smoke",
  use: {
    baseURL: baseURL.replace(/\/*$/, "/"),
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
    viewport: { width: 1400, height: 1000 },
    // a stack with a certificate from its own CA (the Docker Compose stack in
    // CI, with Caddy's internal CA): the browser can't be told to trust it.
    // Node's side (the WebSocket checks) trusts it through NODE_EXTRA_CA_CERTS.
    ignoreHTTPSErrors: process.env.SMOKE_IGNORE_HTTPS_ERRORS === "1",
  },
  projects: [{ name: "chromium", use: { ...devices["Desktop Chrome"] } }],
});
