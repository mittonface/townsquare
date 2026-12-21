// Email (#331), end to end through a real SMTP conversation (the catcher
// tests/e2e/mailCatcher.js runs for the whole run): registering mails a
// verification link, which confirms the address; then "Forgot password?"
// on the sign-in form mails a reset link, whose form sets a new password.
const crypto = require("crypto");
const { test, expect } = require("@playwright/test");
const {
  PASSWORD,
  accountForm,
  closePeople,
  openPerson,
  registerInForm,
  toast,
} = require("./helpers");
const { linkMailedTo } = require("./mail");

const NEW_PASSWORD = "e2e a fresh passphrase";

test.afterEach(({ browser }) => closePeople(browser));

/** Requests from the page get their own X-Forwarded-For (per-IP limits). */
async function ownAddress(page) {
  const b = crypto.randomBytes(3);
  const ip = `10.${b[0]}.${b[1]}.${b[2]}`;
  await page.route("**/api/**", (route) =>
    route.continue({
      headers: { ...route.request().headers(), "x-forwarded-for": ip },
    }),
  );
}

/** The newest link of `kind` mailed to `email` (waits for it). */
async function mailedLink(email, kind) {
  let link = null;
  await expect
    .poll(() => (link = linkMailedTo(email, kind)), { timeout: 15000 })
    .not.toBeNull();
  return link;
}

test("verify the address, then reset a forgotten password by email", async ({
  browser,
}) => {
  // registering mails a verification link; the landing page asks for it
  const page = await openPerson(browser, "/", { name: null });
  await registerInForm(page, "Forgetful");
  const { email } = page.account;
  const nudge = page.locator('[data-test="verify-nudge"]');
  await expect(nudge).toContainText(email);
  const verify = await mailedLink(email, "verify");
  await page.goto(verify);
  await expect(toast(page, "Your email address is confirmed.")).toBeVisible();
  // the token leaves the address bar at once
  await expect(page).toHaveURL(/\/$/);
  await expect(nudge).toHaveCount(0);

  // later, on another browser: forgot password
  const other = await openPerson(browser, "/", { name: null });
  await ownAddress(other);
  const form = accountForm(other);
  await form.locator('[data-test="email"]').fill(email);
  await form.locator('[data-test="to-forgot"]').click();
  await expect(form.locator("h3")).toHaveText("Reset your password");
  await form.locator('[data-test="reset-request-submit"]').click();
  await expect(form.locator('[data-test="reset-sent"]')).toContainText(
    "If an account has that email",
  );

  const link = await mailedLink(email, "reset");
  await other.goto(link);
  await expect(other).toHaveURL(/\/$/);
  const reset = other.locator('[data-test="reset-password"]');
  await expect(reset).toBeVisible();
  await reset.locator('[data-test="new-password"]').fill(NEW_PASSWORD);
  await reset.locator('[data-test="new-password-again"]').fill(NEW_PASSWORD);
  await reset.locator('[data-test="reset-submit"]').click();
  await expect(toast(other, "Your password is changed")).toBeVisible();

  // the sign-in form again: the old password fails, the new one works
  await expect(form.locator('[data-test="sign-in-form"]')).toBeVisible();
  await form.locator('[data-test="email"]').fill(email);
  await form.locator('[data-test="password"]').fill(PASSWORD);
  await form.locator('[data-test="account-submit"]').click();
  await expect(form.locator('[data-test="account-error"]')).toBeVisible();
  await form.locator('[data-test="password"]').fill(NEW_PASSWORD);
  await form.locator('[data-test="account-submit"]').click();
  await expect(other.locator('[data-test="host-button"]')).toBeVisible();

  // the link worked once
  await other.goto(link);
  const again = other.locator('[data-test="reset-password"]');
  await again.locator('[data-test="new-password"]').fill(NEW_PASSWORD);
  await again.locator('[data-test="new-password-again"]').fill(NEW_PASSWORD);
  await again.locator('[data-test="reset-submit"]').click();
  await expect(again.locator('[data-test="reset-error"]')).toContainText(
    "expired or has already been used",
  );
});
