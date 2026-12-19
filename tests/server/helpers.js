// Helpers for black-box integration tests of the live session server.
// Each test file starts its own in-process server (server/server.js) on a
// free port, without TLS, and talks to it through real ws clients.
import crypto from "node:crypto";
import { createRequire } from "node:module";
import WebSocket from "ws";

const require = createRequire(import.meta.url);
const { createServer } = require("../../server/server.js");

export const ALLOWED_ORIGIN = "http://localhost:8080";

/** A logger that drops everything; pass `logger` to capture records instead. */
export const silentLogger = {
  debug() {},
  info() {},
  warn() {},
  error() {},
};

/** The cookie the stand-in authenticator reads (see testAccounts). */
export const TEST_COOKIE = "test-account";

/**
 * Accounts without a database, for protocol tests: `createServer({
 * authenticate })` replaces the session-cookie lookup of /v2 upgrades with
 * this one, which reads a `test-account=<token>` cookie. The real lookup is
 * tested in tests/server/v2/auth.test.js against Postgres.
 */
export function testAccounts() {
  const byToken = new Map();
  return {
    /**
     * A new account; `cookie` is the Cookie header that authenticates as it.
     * `pronouns` (#307) are the account's, as /api/me has them.
     */
    create(displayName = "Someone", { pronouns } = {}) {
      const token = crypto.randomBytes(16).toString("hex");
      const account = {
        id: crypto.randomUUID(),
        displayName,
        ...(pronouns === undefined ? {} : { pronouns }),
      };
      byToken.set(token, account);
      return { ...account, token, cookie: `${TEST_COOKIE}=${token}` };
    },
    /** Rename (as PATCH /api/me would); the server must be told separately. */
    rename(token, displayName) {
      byToken.get(token).displayName = displayName;
    },
    async authenticate(req) {
      const match = /(?:^|;\s*)test-account=([0-9a-f]+)/.exec(
        req.headers.cookie ?? "",
      );
      const account = match && byToken.get(match[1]);
      return account
        ? { account: { ...account }, sessionKey: `test-${match[1]}` }
        : null;
    },
  };
}

/**
 * Start a server instance on a free port.
 * Options are passed to createServer(). Without a `databaseUrl`, /v2
 * upgrades are authenticated by `testAccounts()` (pass `authenticate:
 * undefined` for the real, database-less behaviour). Returns { port, url,
 * connect, stop, accounts }.
 */
export async function startServer(options = {}) {
  const accounts = testAccounts();
  const server = await createServer({
    logger: silentLogger,
    ...(options.databaseUrl ? {} : { authenticate: accounts.authenticate }),
    ...options,
    port: 0,
  });
  const { port } = server;

  const clients = new Set();
  const url = `ws://127.0.0.1:${port}/`;

  return {
    port,
    url,
    httpUrl: `http://127.0.0.1:${port}`,
    accounts,
    close: () => server.close(),
    /** Resolves once every pending session and history write has landed. */
    idle: () => server.idle(),
    /** Run a background job now (createServer's runJob). */
    runJob: (name) => server.runJob(name),
    /**
     * Connect a client to /v2/<session> (or to `path`, relative to the
     * server's root, when given). Resolves once open; rejects if the
     * handshake fails (e.g. origin rejected). Defaults to an allowed origin
     * and a new test account's cookie; `cookie` overrides it (null: none).
     */
    async connect(session, { origin = ALLOWED_ORIGIN, path, cookie } = {}) {
      const target = url + (path ?? "v2/" + encodeURIComponent(session));
      if (cookie === undefined) cookie = accounts.create().cookie;
      const client = createClient(target, origin, cookie);
      clients.add(client);
      await client.opened;
      return client;
    },
    async stop() {
      for (const c of clients) c.ws.terminate();
      clients.clear();
      await server.close();
    },
  };
}

function createClient(target, origin, cookie) {
  const ws = new WebSocket(target, {
    ...(origin === null ? {} : { origin }),
    ...(cookie ? { headers: { Cookie: cookie } } : {}),
  });
  const queue = [];
  const waiters = [];
  let closeInfo = null;
  let closeResolve;
  const closed = new Promise((r) => (closeResolve = r));

  const opened = new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("unexpected-response", (req, res) =>
      reject(new Error(`handshake rejected: ${res.statusCode}`)),
    );
    ws.once("error", reject);
  });
  // avoid unhandled rejections when a test only inspects `opened` later
  opened.catch(() => {});

  ws.on("message", (data) => {
    const raw = data.toString();
    let msg;
    try {
      msg = JSON.parse(raw);
    } catch {
      msg = raw;
    }
    const entry = { msg, raw };
    const i = waiters.findIndex((w) => w.predicate(msg));
    if (i >= 0) {
      const [w] = waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    } else {
      queue.push(entry);
    }
  });
  ws.on("error", () => {});
  ws.on("close", (code, reason) => {
    closeInfo = { code, reason: reason.toString() };
    closeResolve(closeInfo);
  });

  return {
    ws,
    opened,
    closed,
    /** All buffered, not yet consumed messages (parsed). */
    get messages() {
      return queue.map((e) => e.msg);
    },
    get closeInfo() {
      return closeInfo;
    },
    get isOpen() {
      return ws.readyState === WebSocket.OPEN;
    },
    /** Send a protocol message (engine/protocol.ts), e.g. { t: "ping" }. */
    send(message) {
      ws.send(JSON.stringify(message));
    },
    sendRaw(data) {
      ws.send(data);
    },
    /**
     * Resolve with the first (queued or future) message matching predicate.
     */
    next(predicate = () => true, timeout = 2000) {
      const i = queue.findIndex((e) => predicate(e.msg));
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0].msg);
      return new Promise((resolve, reject) => {
        const w = { predicate, resolve };
        w.timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`timed out waiting for message on ${target}`));
        }, timeout);
        waiters.push(w);
      });
    },
    close(code, reason) {
      ws.close(code, reason);
      return closed;
    },
  };
}
