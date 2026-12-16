// Helpers for the smoke tests. Self-contained on purpose: they run against a
// live deployment, so they share nothing with the e2e helpers (which assume a
// localhost server and block every other host).
const crypto = require("crypto");
const { expect } = require("@playwright/test");

const PASSWORD = "smoke correct horse battery";

/** The deployment's origin, without a trailing slash. */
function baseOrigin(baseURL) {
  return new URL(baseURL).origin;
}

/** Header checks that only CloudFront adds are skipped on localhost. */
function isLocal(baseURL) {
  // to try the header checks against a stand-in for CloudFront
  if (process.env.SMOKE_EXPECT_CLOUDFRONT === "1") return false;
  const { hostname } = new URL(baseURL);
  return ["localhost", "127.0.0.1", "[::1]"].includes(hostname);
}

/**
 * A throwaway account's email. `.invalid` is a reserved TLD, so it can never
 * be a real address.
 */
function randomEmail() {
  return `smoke+${crypto.randomBytes(8).toString("hex")}@example.invalid`;
}

/** A session name: 1 to 10 lowercase letters or digits. */
function randomSessionId() {
  const random = Array.from(crypto.randomBytes(7), (b) =>
    (b % 36).toString(36),
  ).join("");
  return `sm${random}`;
}

/**
 * Register a new account through the real API in `context`, which then holds
 * its session cookie (a signed-in browser).
 */
async function registerAccount(context, baseURL, displayName) {
  const origin = baseOrigin(baseURL);
  const email = randomEmail();
  const res = await context.request.post(`${origin}/api/register`, {
    data: { email, password: PASSWORD, displayName },
    headers: { Origin: origin },
  });
  expect(res.status(), `register: ${await res.text()}`).toBe(201);
  const { id } = await res.json();
  return { id, email, password: PASSWORD, displayName };
}

/**
 * Delete the account `context` is signed in to (DELETE /api/me needs the
 * password). Never throws: a failure is returned, so every account gets its
 * attempt.
 */
async function deleteAccount(context, baseURL, account) {
  const origin = baseOrigin(baseURL);
  try {
    const res = await context.request.delete(`${origin}/api/me`, {
      data: { password: account.password },
      headers: { Origin: origin },
    });
    if (res.status() !== 204) {
      return `HTTP ${res.status()} ${await res.text()}`;
    }
    return null;
  } catch (error) {
    return String(error);
  }
}

/** The page's live session indicator (shows the connection state). */
function sessionIndicator(page) {
  return page.locator("#controls > span.session");
}

async function expectConnected(page, { storyteller }) {
  const indicator = sessionIndicator(page);
  await expect(indicator).toHaveAttribute("data-status", "connected");
  if (storyteller) await expect(indicator).not.toHaveClass(/spectator/);
  else await expect(indicator).toHaveClass(/spectator/);
}

async function openMenu(page, tab) {
  const menu = page.locator("#controls .menu");
  if (!(await menu.evaluate((el) => el.classList.contains("open")))) {
    await menu.locator("svg.fa-cog").click();
  }
  await menu.locator(`li.tabs svg.fa-${tab}`).click();
  return menu;
}

async function closeMenu(page) {
  const menu = page.locator("#controls .menu");
  if (await menu.evaluate((el) => el.classList.contains("open"))) {
    await menu.locator("svg.fa-cog").click();
  }
}

/**
 * Storyteller: host a live session from the menu. Resolves with the share
 * link the app copies to the clipboard.
 */
async function hostSession(page, sessionId) {
  const menu = await openMenu(page, "broadcast-tower");
  await menu.locator("li", { hasText: "Host (Storyteller)" }).click();
  const dialog = page.locator('[data-test="dialog"]');
  await expect(dialog).toBeVisible();
  await dialog.locator('[data-test="dialog-input"]').fill(sessionId);
  await dialog.locator('[data-test="dialog-ok"]').click();
  await expect(dialog).toHaveCount(0);
  await expectConnected(page, { storyteller: true });
  await closeMenu(page);
  const link = await page.evaluate(() => navigator.clipboard.readText());
  expect(link).toMatch(new RegExp(`#${sessionId}$`));
  return link;
}

module.exports = {
  PASSWORD,
  baseOrigin,
  isLocal,
  randomSessionId,
  registerAccount,
  deleteAccount,
  expectConnected,
  hostSession,
};
