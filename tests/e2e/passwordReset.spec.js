// Password reset by email (#331), end to end: "Forgot password?" on the
// sign-in form, the email through a real SMTP conversation (a catcher on
// E2E_SMTP_PORT, which playwright.config.js points the server at), the
// link's set-a-new-password form, and signing in with the new password.
const crypto = require("crypto");
const { test, expect } = require("@playwright/test");
const {
  PASSWORD,
  accountForm,
  closePeople,
  createAccount,
  openPerson,
  toast,
} = require("./helpers");

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT) || 18025;
const NEW_PASSWORD = "e2e a fresh passphrase";

// one catcher on the server's SMTP port: these tests take turns
test.describe.configure({ mode: "serial" });

let catcher;
test.beforeAll(async () => {
  const { startSmtpCatcher } = await import(
    "../server/accounts/smtpCatcher.js"
  );
  catcher = await startSmtpCatcher({ port: SMTP_PORT });
});
test.afterAll(() => catcher?.close());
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

/** The reset link mailed to `email` (waits for it). */
async function linkMailedTo(email) {
  let message;
  await expect
    .poll(() => {
      message = catcher.messages.find((m) => m.to.includes(`<${email}>`));
      return !!message;
    })
    .toBe(true);
  // undo quoted-printable's soft line breaks and escapes
  const body = message.data.replace(/=\n/g, "").replace(/=3D/g, "=");
  const match = /(http:\/\/localhost:\d+\/#reset=[A-Za-z0-9_-]{43})/.exec(body);
  expect(match, body).not.toBeNull();
  return match[1];
}

test("forgot password: the email's link sets a new one", async ({
  browser,
}) => {
  const owner = await browser.newContext();
  const account = await createAccount(owner, "Forgetful");
  await owner.close();

  const page = await openPerson(browser, "/", { name: null });
  await ownAddress(page);
  const form = accountForm(page);
  await form.locator('[data-test="email"]').fill(account.email);
  await form.locator('[data-test="to-forgot"]').click();
  await expect(form.locator("h3")).toHaveText("Reset your password");
  await form.locator('[data-test="reset-request-submit"]').click();
  await expect(form.locator('[data-test="reset-sent"]')).toContainText(
    "If an account has that email",
  );

  const link = await linkMailedTo(account.email);
  await page.goto(link);
  // the token leaves the address bar at once
  await expect(page).toHaveURL(/\/$/);
  const reset = page.locator('[data-test="reset-password"]');
  await expect(reset).toBeVisible();
  await reset.locator('[data-test="new-password"]').fill(NEW_PASSWORD);
  await reset.locator('[data-test="new-password-again"]').fill(NEW_PASSWORD);
  await reset.locator('[data-test="reset-submit"]').click();
  await expect(toast(page)).toContainText("Your password is changed");

  // the sign-in form again: the old password fails, the new one works
  await expect(form.locator('[data-test="sign-in-form"]')).toBeVisible();
  await form.locator('[data-test="email"]').fill(account.email);
  await form.locator('[data-test="password"]').fill(PASSWORD);
  await form.locator('[data-test="account-submit"]').click();
  await expect(form.locator('[data-test="account-error"]')).toBeVisible();
  await form.locator('[data-test="password"]').fill(NEW_PASSWORD);
  await form.locator('[data-test="account-submit"]').click();
  await expect(page.locator('[data-test="host-button"]')).toBeVisible();

  // the link worked once
  await page.goto(link);
  const again = page.locator('[data-test="reset-password"]');
  await again.locator('[data-test="new-password"]').fill(NEW_PASSWORD);
  await again.locator('[data-test="new-password-again"]').fill(NEW_PASSWORD);
  await again.locator('[data-test="reset-submit"]').click();
  await expect(again.locator('[data-test="reset-error"]')).toContainText(
    "expired or has already been used",
  );
});
