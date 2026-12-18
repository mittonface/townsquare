// Helpers for black-box tests of the /v2/<session> engine protocol: a real
// server on a free port and real ws clients. See engine/protocol.ts.
//
// Sockets are authenticated by the stand-in accounts of testAccounts()
// (tests/server/helpers.js), so these tests need no database; auth.test.js
// covers the real session cookie.
import { createRequire } from "node:module";
import WebSocket from "ws";
import { ALLOWED_ORIGIN, silentLogger, testAccounts } from "../helpers";

const require = createRequire(import.meta.url);
const { createServer } = require("../../../server/server.js");

/**
 * Start a server; returns { url, connect, join, stop, server, accounts }.
 * Options go to createServer(), except `accounts`: a testAccounts() to
 * share between servers (e.g. across a restart). `accounts.create(name)`
 * makes an account; pass it to `connect` or `join` to act as it.
 */
export async function startV2Server({ accounts, ...options } = {}) {
  accounts ??= testAccounts();
  const server = await createServer({
    logger: silentLogger,
    authenticate: accounts.authenticate,
    ...options,
    port: 0,
  });
  const base = `ws://127.0.0.1:${server.port}/v2/`;
  const clients = new Set();

  /** Open a socket as `account` (a new one by default). */
  async function connect(session, account = accounts.create()) {
    const client = createClient(base + encodeURIComponent(session), {
      cookie: account.cookie,
    });
    // the account; its id is the member id
    client.member = account;
    clients.add(client);
    await client.opened;
    return client;
  }

  return {
    server,
    port: server.port,
    accounts,
    connect,
    /**
     * Connect and join. Resolves with the client once its welcome and first
     * view have arrived. `account` defaults to a new account named `name`.
     * `host`: as the storyteller's Host (#281); `sandbox`: a sandbox game.
     */
    async join(session, as, { account, name = as, host, sandbox } = {}) {
      const client = await connect(session, account ?? accounts.create(name));
      client.send({
        t: "join",
        as,
        ...(host ? { host: true } : {}),
        ...(sandbox ? { sandbox: true } : {}),
      });
      const first = await client.next((m) => m.t !== "pong");
      if (first.t !== "welcome") {
        throw Object.assign(new Error(`join failed: ${first.code}`), {
          reply: first,
        });
      }
      client.me = first.me;
      await client.next((m) => m.t === "view");
      return client;
    },
    async stop() {
      for (const c of clients) c.ws.terminate();
      await server.close();
    },
  };
}

let nextCommandId = 1;

function createClient(target, { cookie } = {}) {
  const ws = new WebSocket(target, {
    origin: ALLOWED_ORIGIN,
    ...(cookie ? { headers: { Cookie: cookie } } : {}),
  });
  const raw = []; // every text frame received, for leak checks
  const queue = [];
  const waiters = [];
  let lastView = null;
  let closeResolve;
  const closed = new Promise((r) => (closeResolve = r));
  const opened = new Promise((resolve, reject) => {
    ws.once("open", resolve);
    ws.once("unexpected-response", (req, res) =>
      reject(new Error(`handshake rejected: ${res.statusCode}`)),
    );
    ws.once("error", reject);
  });
  opened.catch(() => {});

  ws.on("message", (data) => {
    const text = data.toString();
    raw.push(text);
    const msg = JSON.parse(text);
    if (msg.t === "view") lastView = msg.view;
    const i = waiters.findIndex((w) => w.predicate(msg));
    if (i >= 0) {
      const [w] = waiters.splice(i, 1);
      clearTimeout(w.timer);
      w.resolve(msg);
    } else {
      queue.push(msg);
    }
  });
  ws.on("error", () => {});
  ws.on("close", (code, reason) =>
    closeResolve({ code, reason: reason.toString() }),
  );

  const client = {
    ws,
    opened,
    closed,
    raw,
    get view() {
      return lastView;
    },
    send(message) {
      ws.send(typeof message === "string" ? message : JSON.stringify(message));
    },
    /** First queued or future message matching predicate. */
    next(predicate = () => true, timeout = 3000) {
      const i = queue.findIndex(predicate);
      if (i >= 0) return Promise.resolve(queue.splice(i, 1)[0]);
      return new Promise((resolve, reject) => {
        const w = { predicate, resolve };
        w.timer = setTimeout(() => {
          waiters.splice(waiters.indexOf(w), 1);
          reject(new Error(`timed out waiting for a message on ${target}`));
        }, timeout);
        waiters.push(w);
      });
    },
    /** Send a command; resolves with its result message. */
    async command(command) {
      const id = nextCommandId++;
      client.send({ t: "command", id, command });
      return client.next((m) => m.t === "result" && m.id === id);
    },
    /** Send a command that must succeed; resolves with the new view. */
    async must(command) {
      const result = await client.command(command);
      if (!result.ok) {
        throw new Error(`${command.type} rejected: ${result.error}`);
      }
      return lastView;
    },
    /** Resolve with the first view (already received or future) matching. */
    async viewWhere(predicate, timeout) {
      if (lastView && predicate(lastView)) return lastView;
      const msg = await client.next(
        (m) => m.t === "view" && predicate(m.view),
        timeout,
      );
      return msg.view;
    },
    /**
     * Resolve with the latest view once the client has everything the server
     * sent it before now: at once if a view at or past `version` has
     * arrived, else after a ping's pong (which comes after them). A client
     * that can see nothing new in a change gets no view for it (#158), so
     * the view may be older than `version` and still current.
     */
    async viewAt(version, timeout) {
      if (lastView && lastView.version >= version) return lastView;
      await client.settled(timeout);
      return lastView;
    },
    /** Resolve once everything the server sent before now has arrived. */
    async settled(timeout) {
      client.send({ t: "ping" });
      await client.next((m) => m.t === "pong", timeout);
    },
    close() {
      ws.close();
      return closed;
    },
  };
  return client;
}

/**
 * Resolve once the promise callbacks pending now have run: whatever the
 * server's calls to a fake LiveKit chained on them has happened.
 */
export const drain = () => new Promise((r) => setImmediate(r));

/**
 * A storyteller, two seated players (a, b) and a spectator in `session`.
 * Returns { st, a, b, spec, seats: [seatA, seatB] } once everyone has the
 * latest view.
 */
export async function seatedGame(srv, session) {
  const st = await srv.join(session, "storyteller", { name: "Storyteller" });
  const a = await srv.join(session, "player", { name: "Alice" });
  const b = await srv.join(session, "player", { name: "Bob" });
  const spec = await srv.join(session, "spectator", { name: "SPEC-NAME" });
  const view = await st.must({ type: "addSeats", count: 2 });
  const seats = view.public.seats;
  await a.must({ type: "claimSeat", seat: seats[0] });
  const last = await b.must({ type: "claimSeat", seat: seats[1] });
  await Promise.all([st, a, b, spec].map((c) => c.viewAt(last.version)));
  return { st, a, b, spec, seats };
}
