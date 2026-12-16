// Helpers for the accounts API tests (server/accounts/). Requests go
// through node:http, not fetch, so tests can send any header (Origin,
// Cookie, X-Forwarded-For) and read every Set-Cookie.
import crypto from "node:crypto";
import http from "node:http";
import { createRequire } from "node:module";
import { ALLOWED_ORIGIN, startServer } from "../helpers.js";

const require = createRequire(import.meta.url);
const {
  createPasswordHasher,
} = require("../../../server/accounts/passwords.js");

export { ALLOWED_ORIGIN };

/** Cheap argon2 parameters so tests run fast. Production uses ARGON2_PARAMS. */
export const FAST_ARGON2 = { memoryCost: 1024, timeCost: 1 };

/** A good password: long, not common, not an email. */
export const PASSWORD = "correct horse battery staple";

/** A hasher with the fast parameters; spy on its methods in tests. */
export function fastHasher(options = {}) {
  return createPasswordHasher({ params: FAST_ARGON2, ...options });
}

/** A clock tests can step: `now()` in ms, `advance(ms)`. */
export function createClock(start = Date.UTC(2026, 0, 1, 12)) {
  let t = start;
  return {
    now: () => t,
    advance(ms) {
      t += ms;
    },
  };
}

/**
 * Start a server on `db` with the accounts API. The clock is injected and
 * X-Forwarded-For is trusted (one proxy), so tests can pick client IPs.
 * `server` holds other createServer() options (e.g. `pingInterval`).
 * Returns the server plus `api(method, path, options)` bound to it.
 */
export async function startAccountsServer(
  db,
  { clock, server: serverOptions, ...accounts } = {},
) {
  clock ??= createClock();
  const server = await startServer({
    ...serverOptions,
    databaseUrl: db.url,
    accounts: {
      now: clock.now,
      argon2: FAST_ARGON2,
      trustProxy: 1,
      ...accounts,
    },
  });
  return {
    ...server,
    clock,
    api: (method, path, options) => request(server.port, method, path, options),
  };
}

/**
 * Send a request. Non-GET requests get an allowed Origin and a JSON
 * Content-Type unless `headers` overrides them (null leaves one out).
 * `body` is JSON-encoded; `raw` is sent as is. `cookie` is a session token,
 * `ip` goes in X-Forwarded-For.
 * @returns {Promise<{status, headers, text, json, cookies}>}
 */
export function request(
  port,
  method,
  path,
  {
    body,
    raw,
    headers = {},
    cookie,
    ip,
    cookieName = "__Host-ts_session",
  } = {},
) {
  const all = {
    ...(method === "GET"
      ? {}
      : { Origin: ALLOWED_ORIGIN, "Content-Type": "application/json" }),
    ...(cookie ? { Cookie: `${cookieName}=${cookie}` } : {}),
    ...(ip ? { "X-Forwarded-For": ip } : {}),
    ...headers,
  };
  for (const [k, v] of Object.entries(all)) if (v === null) delete all[k];
  const payload =
    raw ?? (body === undefined ? undefined : JSON.stringify(body));
  // as a browser does; node:http doesn't frame a DELETE body by itself
  if (payload !== undefined && !("Content-Length" in all)) {
    all["Content-Length"] = Buffer.byteLength(payload);
  }
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, method, path, headers: all },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () => {
          const text = Buffer.concat(chunks).toString("utf8");
          let json = null;
          try {
            json = text ? JSON.parse(text) : null;
          } catch {
            // not JSON
          }
          resolve({
            status: res.statusCode,
            headers: res.headers,
            text,
            json,
            cookies: parseSetCookies(res.headers["set-cookie"]),
          });
        });
        res.on("error", reject);
      },
    );
    req.on("error", reject);
    if (payload !== undefined) req.write(payload);
    req.end();
  });
}

/** Set-Cookie headers as [{ name, value, attributes: { lowercased: value } }]. */
export function parseSetCookies(headers = []) {
  return headers.map((header) => {
    const [pair, ...rest] = header.split(";").map((s) => s.trim());
    const eq = pair.indexOf("=");
    const attributes = {};
    for (const attr of rest) {
      const [k, ...v] = attr.split("=");
      attributes[k.toLowerCase()] = v.length ? v.join("=") : true;
    }
    return {
      name: pair.slice(0, eq),
      value: pair.slice(eq + 1),
      attributes,
      header,
    };
  });
}

/** The session token a response set, or undefined. */
export function tokenOf(res) {
  return res.cookies.find((c) => c.name === "__Host-ts_session" && c.value)
    ?.value;
}

/** The known-device token a response set, or undefined. */
export function deviceOf(res) {
  return res.cookies.find((c) => c.name === "__Host-ts_device" && c.value)
    ?.value;
}

let counter = 0;
/** A fresh, unique email address. */
export function uniqueEmail(prefix = "user") {
  counter += 1;
  return `${prefix}${counter}.${crypto.randomBytes(3).toString("hex")}@example.com`;
}

/** A random client address, so tests don't share the per-IP limits. */
export function randomIp() {
  const b = crypto.randomBytes(3);
  return `10.${b[0]}.${b[1]}.${b[2]}`;
}

/**
 * Register an account (from a random IP unless `ip` is given); resolves to
 * { email, password, token, account, response }.
 */
export async function register(server, overrides = {}) {
  const email = overrides.email ?? uniqueEmail();
  const password = overrides.password ?? PASSWORD;
  const res = await server.api("POST", "/api/register", {
    body: { email, password, displayName: overrides.displayName ?? "Alice" },
    ip: overrides.ip ?? randomIp(),
  });
  if (res.status !== 201) {
    throw new Error(`register failed: ${res.status} ${res.text}`);
  }
  return {
    email,
    password,
    token: tokenOf(res),
    account: res.json,
    response: res,
  };
}

/** SHA-256 of a cookie token, as stored in auth_sessions.token_hash. */
export function sha256(token) {
  return crypto.createHash("sha256").update(token).digest();
}
