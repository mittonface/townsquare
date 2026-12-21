// The e2e run's email (#331): where the SMTP catcher (mailCatcher.js)
// listens and keeps what it receives, and reading it back in tests.
const fs = require("fs");
const os = require("os");
const path = require("path");

const SMTP_PORT = Number(process.env.E2E_SMTP_PORT) || 18025;
const MAIL_DIR =
  process.env.E2E_MAIL_DIR ||
  path.join(os.tmpdir(), `townsquare-e2e-mail-${SMTP_PORT}`);

/** Every message received so far: `{ from, to: ["<a@b>"], data }`. */
function receivedMail() {
  let files;
  try {
    files = fs.readdirSync(MAIL_DIR).filter((f) => f.endsWith(".json"));
  } catch {
    return [];
  }
  return files.map((f) =>
    JSON.parse(fs.readFileSync(path.join(MAIL_DIR, f), "utf8")),
  );
}

/**
 * The link of `kind` ("reset" or "verify") in the newest message to
 * `email`, or null: quoted-printable's soft line breaks and escapes undone.
 */
function linkMailedTo(email, kind) {
  const pattern = new RegExp(`(https?://[^/\\s]+/#${kind}=[A-Za-z0-9_-]{43})`);
  const links = receivedMail()
    .filter((m) => m.to.includes(`<${email}>`))
    .map((m) => pattern.exec(m.data.replace(/=\n/g, "").replace(/=3D/g, "=")))
    .filter(Boolean);
  return links.length ? links.at(-1)[1] : null;
}

module.exports = { MAIL_DIR, SMTP_PORT, linkMailedTo, receivedMail };
