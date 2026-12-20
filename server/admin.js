#!/usr/bin/env node
// Operator tool (ADR 0002 section 3). There is no email, so a forgotten
// password is reset by someone with access to the database:
//
//   DATABASE_URL=postgres://... node server/admin.js reset-password <email>
//   printf '%s' "$NEW_PASSWORD" | node server/admin.js reset-password <email> --password-stdin
//
// It sets the new password (same rules as the API), revokes every auth
// session of the account (a running server hears of it, NOTIFY, and closes
// their sockets) and clears the email's login lock.
//
//   DATABASE_URL=postgres://... node server/admin.js delete-account <email> [--yes]
//
// deletes an account exactly as DELETE /api/me does (server/accounts/
// deletion.js): history anonymised, auth sessions and throttle row deleted,
// the email freed. A running server hears of it (NOTIFY) and removes the
// member from its live games. An uploaded avatar is deleted from
// AVATAR_BUCKET (or AVATAR_DIR) when set, as in the server's environment
// (#150). Asks for the email again unless --yes.
//
//   DATABASE_URL=postgres://... node server/admin.js list-accounts
//   DATABASE_URL=postgres://... node server/admin.js whoami <email>
//
// print account ids (for SANDBOX_ACCOUNTS) without signing in as anyone
// (#326). In the Docker Compose stack, run any of these with
// `docker compose exec server node admin.js <command>`.
const readline = require("readline");
const { Client } = require("pg");
const { deleteAccount } = require("./accounts/deletion");
const { createAvatarStorage } = require("./accounts/avatarStorage");
const { removeStoredAvatar, uploadKeyOf } = require("./accounts/avatars");
const { avatarConfig } = require("./config");
const { notifySessionsRevoked } = require("./accounts/notify");
const { clearAccount } = require("./accounts/throttle");
const { createPasswordHasher } = require("./accounts/passwords");
const {
  normalizeEmail,
  normalizePassword,
  passwordProblem,
} = require("./accounts/inputs");

const USAGE = `Usage:
  node server/admin.js reset-password <email> [--password-stdin]
  node server/admin.js delete-account <email> [--yes]
  node server/admin.js list-accounts
  node server/admin.js whoami <email>

Reads DATABASE_URL.

list-accounts prints every account: its id, email, display name and when it
was created, oldest first. whoami prints the id of the account with that
email, alone (for SANDBOX_ACCOUNTS, say).

reset-password prompts for the new password (not echoed), or reads it from
standard input with --password-stdin (one trailing newline is dropped).

delete-account permanently deletes the account: its auth sessions go, its
game history is anonymised ("Deleted player") and the email can register
again. It asks you to type the email again, unless --yes.`;

class UsageError extends Error {}

/** Read all of a stream as text. */
async function readAll(stream) {
  const chunks = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks).toString("utf8");
}

/** Ask for a line on a TTY without echoing it. */
function promptHidden(question, { stdin, stderr }) {
  return new Promise((resolve, reject) => {
    stderr.write(question);
    let input = "";
    stdin.setRawMode(true);
    stdin.resume();
    stdin.setEncoding("utf8");
    function done(error) {
      stdin.setRawMode(false);
      stdin.pause();
      stdin.off("data", onData);
      stderr.write("\n");
      if (error) reject(error);
      else resolve(input);
    }
    function onData(data) {
      for (const ch of data) {
        if (ch === "\r" || ch === "\n" || ch === "\u0004") return done();
        if (ch === "\u0003") return done(new UsageError("Cancelled"));
        if (ch === "\u007f" || ch === "\b")
          input = [...input].slice(0, -1).join("");
        else input += ch;
      }
    }
    stdin.on("data", onData);
  });
}

async function readNewPassword({ fromStdin, stdin, stderr }) {
  if (fromStdin) return (await readAll(stdin)).replace(/\r?\n$/, "");
  if (!stdin.isTTY) {
    throw new UsageError(
      "Standard input is not a terminal: pass the password with --password-stdin",
    );
  }
  const first = await promptHidden("New password: ", { stdin, stderr });
  const second = await promptHidden("Repeat it: ", { stdin, stderr });
  if (first !== second) throw new UsageError("The passwords don't match");
  return first;
}

/** Ask for a line on a TTY (echoed). */
function promptLine(question, { stdin, stderr }) {
  return new Promise((resolve, reject) => {
    const rl = readline.createInterface({
      input: stdin,
      output: stderr,
      terminal: false,
    });
    let answered = false;
    stderr.write(question);
    rl.once("line", (line) => {
      answered = true;
      rl.close();
      resolve(line);
    });
    rl.once("close", () => {
      if (!answered) reject(new UsageError("Cancelled"));
    });
  });
}

/**
 * Set an account's password, revoke all its auth sessions, forget its known
 * devices and clear its login limits, in one transaction. Resolves to the number of sessions revoked, or null if no
 * account has that (normalised) email.
 */
async function resetPassword(client, normalizedEmail, passwordHash) {
  await client.query("BEGIN");
  try {
    const { rows } = await client.query(
      "SELECT id FROM accounts WHERE email_normalized = $1 FOR UPDATE",
      [normalizedEmail],
    );
    if (rows.length === 0) {
      await client.query("ROLLBACK");
      return null;
    }
    const { id } = rows[0];
    await client.query(
      "UPDATE accounts SET password_hash = $2, updated_at = now() WHERE id = $1",
      [id, passwordHash],
    );
    const { rows: revoked } = await client.query(
      "DELETE FROM auth_sessions WHERE account_id = $1 RETURNING token_hash",
      [id],
    );
    // a running server closes those sessions' sockets (4002) on commit
    await notifySessionsRevoked(
      client,
      revoked.map((r) => r.token_hash.toString("hex")),
      "Password reset",
    );
    await clearAccount(client, { email: normalizedEmail, accountId: id });
    // whoever logged in with the old password loses their known devices too
    await client.query("DELETE FROM known_devices WHERE account_id = $1", [id]);
    await client.query("COMMIT");
    return revoked.length;
  } catch (error) {
    await client.query("ROLLBACK").catch(() => {});
    throw error;
  }
}

/**
 * Run the tool. Resolves to the process exit code.
 * @param {string[]} argv the arguments after the script name
 */
async function main(
  argv,
  {
    env = process.env,
    stdin = process.stdin,
    stdout = process.stdout,
    stderr = process.stderr,
    hasher = createPasswordHasher(),
  } = {},
) {
  try {
    const [command, ...rest] = argv;
    if (command === "delete-account") {
      return await deleteAccountCommand(rest, { env, stdin, stdout, stderr });
    }
    if (command === "list-accounts") {
      return await listAccountsCommand(rest, { env, stdout });
    }
    if (command === "whoami") {
      return await whoamiCommand(rest, { env, stdout, stderr });
    }
    if (command !== "reset-password") throw new UsageError(USAGE);
    const fromStdin = rest.includes("--password-stdin");
    const positional = rest.filter((a) => a !== "--password-stdin");
    if (positional.length !== 1 || positional[0].startsWith("-")) {
      throw new UsageError(USAGE);
    }
    const email = normalizeEmail(positional[0]);
    if (!email) throw new UsageError("That is not a valid email address");
    if (!env.DATABASE_URL) throw new UsageError("DATABASE_URL is not set");

    const password = normalizePassword(
      await readNewPassword({ fromStdin, stdin, stderr }),
    );
    const problem = password
      ? passwordProblem(password, email.normalized)
      : "Password must be 8 to 128 characters";
    if (problem) throw new UsageError(problem);
    const passwordHash = await hasher.hash(password);

    const client = new Client({ connectionString: env.DATABASE_URL });
    await client.connect();
    try {
      const revoked = await resetPassword(
        client,
        email.normalized,
        passwordHash,
      );
      if (revoked === null) {
        stderr.write(`No account with the email ${email.normalized}\n`);
        return 1;
      }
      stdout.write(
        `Password reset for ${email.normalized}; ${revoked} session(s) revoked.\n`,
      );
      return 0;
    } finally {
      await client.end();
    }
  } catch (error) {
    if (error instanceof UsageError) {
      stderr.write(`${error.message}\n`);
      return 2;
    }
    stderr.write(`Failed: ${error.message}\n`);
    return 1;
  }
}

/** Run `fn` with a client connected to DATABASE_URL. */
async function withDatabase(env, fn) {
  if (!env.DATABASE_URL) throw new UsageError("DATABASE_URL is not set");
  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    return await fn(client);
  } finally {
    await client.end();
  }
}

/** Rows as aligned, tab-free columns under a header. */
function table(header, rows) {
  const widths = header.map((h, i) =>
    Math.max(h.length, ...rows.map((row) => row[i].length)),
  );
  return [header, ...rows]
    .map((row) =>
      row
        .map((cell, i) =>
          i === row.length - 1 ? cell : cell.padEnd(widths[i]),
        )
        .join("  "),
    )
    .join("\n");
}

/** `list-accounts`: every account's id, email, name and creation. */
async function listAccountsCommand(args, { env, stdout }) {
  if (args.length) throw new UsageError(USAGE);
  const rows = await withDatabase(env, async (client) => {
    const { rows } = await client.query(
      `SELECT id, email, display_name, created_at
         FROM accounts ORDER BY created_at, id`,
    );
    return rows;
  });
  if (rows.length === 0) {
    stdout.write("No accounts yet.\n");
    return 0;
  }
  stdout.write(
    table(
      ["ID", "EMAIL", "CREATED", "DISPLAY NAME"],
      rows.map((r) => [
        r.id,
        r.email,
        r.created_at.toISOString().slice(0, 16).replace("T", " "),
        // a name is the player's own text: no control characters (line
        // breaks, terminal escapes) reach the operator's terminal
        r.display_name.replace(/\p{Cc}/gu, " "),
      ]),
    ) + `\n${rows.length} account(s).\n`,
  );
  return 0;
}

/** `whoami <email>`: the account's id, alone on a line. */
async function whoamiCommand(args, { env, stdout, stderr }) {
  if (args.length !== 1 || args[0].startsWith("-")) {
    throw new UsageError(USAGE);
  }
  const email = normalizeEmail(args[0]);
  if (!email) throw new UsageError("That is not a valid email address");
  const id = await withDatabase(env, async (client) => {
    const { rows } = await client.query(
      "SELECT id FROM accounts WHERE email_normalized = $1",
      [email.normalized],
    );
    return rows[0]?.id;
  });
  if (!id) {
    stderr.write(`No account with the email ${email.normalized}\n`);
    return 1;
  }
  stdout.write(`${id}\n`);
  return 0;
}

/** `delete-account <email> [--yes]`; resolves to the exit code. */
async function deleteAccountCommand(args, { env, stdin, stdout, stderr }) {
  const yes = args.includes("--yes");
  const positional = args.filter((a) => a !== "--yes");
  if (positional.length !== 1 || positional[0].startsWith("-")) {
    throw new UsageError(USAGE);
  }
  const email = normalizeEmail(positional[0]);
  if (!email) throw new UsageError("That is not a valid email address");
  if (!env.DATABASE_URL) throw new UsageError("DATABASE_URL is not set");
  // before anything is deleted: a bad avatar setting (AVATAR_S3_ENDPOINT,
  // ...) must stop here, not leave the uploaded avatar behind afterwards
  let storage;
  try {
    storage = createAvatarStorage(avatarConfig(env, false));
  } catch (error) {
    throw new UsageError(`${error.message}; nothing was deleted`);
  }
  if (!yes) {
    if (!stdin.isTTY) {
      throw new UsageError(
        "Standard input is not a terminal: pass --yes to delete without asking",
      );
    }
    const typed = normalizeEmail(
      await promptLine(
        `This permanently deletes the account ${email.normalized}.\n` +
          "Type its email again to confirm: ",
        { stdin, stderr },
      ),
    );
    if (typed?.normalized !== email.normalized) {
      throw new UsageError("The email doesn't match; nothing was deleted");
    }
  }

  const client = new Client({ connectionString: env.DATABASE_URL });
  await client.connect();
  try {
    const deleted = await deleteAccount(client, {
      emailNormalized: email.normalized,
    });
    if (!deleted) {
      stderr.write(`No account with the email ${email.normalized}\n`);
      return 1;
    }
    stdout.write(
      `Deleted ${email.normalized}; ${deleted.sessionKeys.length} session(s) ` +
        `revoked, ${deleted.anonymised} game record(s) anonymised.\n`,
    );
    const key = uploadKeyOf(deleted.avatar);
    if (key) {
      if (storage) {
        const logger = {
          error: (msg, { error }) => stderr.write(`${msg}: ${error.message}\n`),
        };
        await removeStoredAvatar(storage, deleted.avatar, logger);
        stdout.write("Deleted the uploaded avatar.\n");
      } else {
        stderr.write(
          `Set AVATAR_BUCKET or AVATAR_DIR to delete the uploaded avatar ` +
            `(avatars/${key}.webp and avatars/${key}-still.webp).\n`,
        );
      }
    }
    return 0;
  } finally {
    await client.end();
  }
}

if (require.main === module) {
  main(process.argv.slice(2)).then((code) => {
    process.exitCode = code;
  });
}

module.exports = { main, resetPassword };
