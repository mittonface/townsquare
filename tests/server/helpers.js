// Helpers for black-box integration tests of server/index.js.
// The server is spawned as a child process in development mode (plain ws,
// no TLS, no metrics endpoint) on a free port.
import { spawn } from "node:child_process";
import net from "node:net";
import path from "node:path";
import { fileURLToPath } from "node:url";
import WebSocket from "ws";

const ROOT = path.resolve(
  path.dirname(fileURLToPath(import.meta.url)),
  "../..",
);
export const ALLOWED_ORIGIN = "http://localhost:8080";

function getFreePort() {
  return new Promise((resolve, reject) => {
    const srv = net.createServer();
    srv.unref();
    srv.on("error", reject);
    srv.listen(0, "127.0.0.1", () => {
      const { port } = srv.address();
      srv.close(() => resolve(port));
    });
  });
}

function canConnect(port) {
  return new Promise((resolve) => {
    const sock = net.connect(port, "127.0.0.1");
    sock.once("connect", () => {
      sock.destroy();
      resolve(true);
    });
    sock.once("error", () => resolve(false));
  });
}

/**
 * Start a server instance and wait until it accepts TCP connections.
 * Returns { port, url, connect, stop }.
 */
export async function startServer({ pingInterval } = {}) {
  const port = await getFreePort();
  const env = { ...process.env, NODE_ENV: "development", PORT: String(port) };
  if (pingInterval) env.PING_INTERVAL = String(pingInterval);
  const proc = spawn(process.execPath, ["server/index.js"], {
    cwd: ROOT,
    env,
    stdio: ["ignore", "ignore", "pipe"],
  });
  let stderr = "";
  proc.stderr.on("data", (d) => (stderr += d));
  let exited = false;
  const exitPromise = new Promise((resolve) =>
    proc.once("exit", () => {
      exited = true;
      resolve();
    }),
  );

  const deadline = Date.now() + 5000;
  while (!(await canConnect(port))) {
    if (exited || Date.now() > deadline) {
      proc.kill("SIGKILL");
      throw new Error(`server did not start on port ${port}: ${stderr}`);
    }
    await new Promise((r) => setTimeout(r, 25));
  }

  const clients = new Set();
  const url = `ws://127.0.0.1:${port}/`;

  return {
    port,
    url,
    /**
     * Connect a client. Resolves once open; rejects if the handshake fails
     * (e.g. origin rejected). Defaults to an allowed origin.
     */
    async connect(channel, playerId, { origin = ALLOWED_ORIGIN, secret } = {}) {
      let target =
        url + encodeURIComponent(channel) + "/" + encodeURIComponent(playerId);
      if (secret !== undefined) {
        target += "?secret=" + encodeURIComponent(secret);
      }
      const client = createClient(target, origin);
      clients.add(client);
      await client.opened;
      return client;
    },
    async stop() {
      for (const c of clients) c.ws.terminate();
      clients.clear();
      if (!exited) {
        proc.kill("SIGTERM");
        await exitPromise;
      }
    },
  };
}

function createClient(target, origin) {
  const ws = new WebSocket(target, origin === null ? {} : { origin });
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
    send(command, params) {
      ws.send(JSON.stringify([command, params]));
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

/**
 * Generate a player id + secret exactly like the client does in
 * src/store/socket.js connect(): SHA-256 over pepper bytes + secret,
 * base64url encoded via btoa.
 */
export async function makePlayerIdentity() {
  function toBase64URL(u8Array) {
    return btoa(String.fromCharCode(...u8Array))
      .replaceAll("+", "-")
      .replaceAll("/", "_")
      .replace(/=+$/, "");
  }
  const playerSecret = globalThis.crypto.getRandomValues(new Uint8Array(32));
  const digestInput = new Uint8Array([
    155,
    113,
    7,
    193,
    229,
    225,
    124,
    147,
    153,
    27,
    254,
    60,
    164,
    234,
    108,
    10,
    ...playerSecret,
  ]);
  const playerId =
    "__s_" +
    toBase64URL(
      new Uint8Array(
        await globalThis.crypto.subtle.digest("SHA-256", digestInput),
      ),
    );
  return { playerId, playerSecret: toBase64URL(playerSecret) };
}

/** Resolve after ms milliseconds. */
export const delay = (ms) => new Promise((r) => setTimeout(r, ms));
