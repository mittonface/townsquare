// Playwright global setup (#331): an SMTP catcher on E2E_SMTP_PORT for the
// whole run, which the e2e server sends its email to (playwright.config.js).
// Every account registered in any test gets a verification email, so it
// listens from the start; each message lands in E2E_MAIL_DIR as a JSON
// file, which tests/e2e/passwordReset.spec.js reads (tests run in other
// processes). Returns the teardown.
const fs = require("fs");
const { MAIL_DIR, SMTP_PORT } = require("./mail");

module.exports = async function startMailCatcher() {
  fs.rmSync(MAIL_DIR, { recursive: true, force: true });
  fs.mkdirSync(MAIL_DIR, { recursive: true });
  const { startSmtpCatcher } = await import(
    "../server/accounts/smtpCatcher.js"
  );
  const catcher = await startSmtpCatcher({ port: SMTP_PORT, dir: MAIL_DIR });
  return () => catcher.close();
};
