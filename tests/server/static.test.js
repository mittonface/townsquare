// @vitest-environment node
// STATIC_DIR (#323): the server serves the built app itself, for
// self-hosting on one origin: SPA fallback, cache headers, the security
// headers, and never in place of the server's own paths.
import { describe, it, expect, beforeAll, afterAll } from "vitest";
import crypto from "node:crypto";
import fs from "node:fs";
import http from "node:http";
import { createRequire } from "node:module";
import os from "node:os";
import path from "node:path";
import { startServer } from "./helpers.js";

const require = createRequire(import.meta.url);
const { loadConfig } = require("../../server/config.js");
const { connectSources } = require("../../server/static.js");
const { createVoice } = require("../../server/voice/index.js");

const INLINE = "window.__boot = 1;";
const INDEX = `<!doctype html><html><head><script>${INLINE}</script><script type="module" src="/assets/index-abc123.js"></script></head><body><div id="app"></div></body></html>`;

let dir;
let server;

function makeDist() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), "ts-dist-"));
  fs.mkdirSync(path.join(root, "assets"));
  fs.mkdirSync(path.join(root, "img"));
  fs.writeFileSync(path.join(root, "index.html"), INDEX);
  fs.writeFileSync(path.join(root, "assets/index-abc123.js"), "console.log(1)");
  fs.writeFileSync(path.join(root, "assets/index-abc123.css"), "body{}");
  fs.writeFileSync(
    path.join(root, "assets/rnnoise-abc.wasm"),
    Buffer.from([0, 0x61, 0x73, 0x6d]),
  );
  fs.writeFileSync(path.join(root, "manifest.webmanifest"), "{}");
  fs.writeFileSync(path.join(root, "img/icon.png"), "png");
  fs.writeFileSync(path.join(root, ".env"), "SECRET=1");
  return root;
}

/** GET (or `method`) a raw path: fetch would normalise "..". */
function get(port, target, { method = "GET", headers = {} } = {}) {
  return new Promise((resolve, reject) => {
    const req = http.request(
      { host: "127.0.0.1", port, path: target, method, headers },
      (res) => {
        const chunks = [];
        res.on("data", (c) => chunks.push(c));
        res.on("end", () =>
          resolve({
            status: res.statusCode,
            headers: res.headers,
            body: Buffer.concat(chunks).toString("utf8"),
          }),
        );
      },
    );
    req.on("error", reject);
    req.end();
  });
}

beforeAll(async () => {
  dir = makeDist();
  server = await startServer({
    staticSite: { dir, https: true },
    allowedOrigins: ["https://play.example.com", "*.example.org"],
    metrics: { token: "t" },
    authenticate: undefined,
  });
});
afterAll(async () => {
  await server?.stop();
  fs.rmSync(dir, { recursive: true, force: true });
});

describe("serving the app", () => {
  it("serves index.html at /, never cached without revalidation", async () => {
    const res = await get(server.port, "/");
    expect(res.status).toBe(200);
    expect(res.body).toBe(INDEX);
    expect(res.headers["content-type"]).toBe("text/html; charset=utf-8");
    expect(res.headers["cache-control"]).toBe("no-cache");
    expect(res.headers.etag).toBeTruthy();
    const again = await get(server.port, "/", {
      headers: { "If-None-Match": res.headers.etag },
    });
    expect(again.status).toBe(304);
    expect(again.body).toBe("");
  });

  it("serves hashed bundles with a year-long immutable cache", async () => {
    const js = await get(server.port, "/assets/index-abc123.js");
    expect(js.status).toBe(200);
    expect(js.body).toBe("console.log(1)");
    expect(js.headers["content-type"]).toBe("text/javascript; charset=utf-8");
    expect(js.headers["cache-control"]).toBe(
      "public, max-age=31536000, immutable",
    );
    expect(js.headers["content-length"]).toBe("14");
    const css = await get(server.port, "/assets/index-abc123.css");
    expect(css.headers["content-type"]).toBe("text/css; charset=utf-8");
  });

  it("serves WebAssembly as application/wasm (RNNoise, #304)", async () => {
    const res = await get(server.port, "/assets/rnnoise-abc.wasm");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe("application/wasm");
  });

  it("caches other files for an hour, as the deploy does", async () => {
    const res = await get(server.port, "/manifest.webmanifest");
    expect(res.status).toBe(200);
    expect(res.headers["content-type"]).toBe(
      "application/manifest+json; charset=utf-8",
    );
    expect(res.headers["cache-control"]).toBe("public, max-age=3600");
    const png = await get(server.port, "/img/icon.png");
    expect(png.headers["content-type"]).toBe("image/png");
  });

  it("answers HEAD without a body, and 304 for a matching ETag", async () => {
    const head = await get(server.port, "/assets/index-abc123.js", {
      method: "HEAD",
    });
    expect(head.status).toBe(200);
    expect(head.body).toBe("");
    expect(head.headers["content-length"]).toBe("14");
    const cached = await get(server.port, "/assets/index-abc123.js", {
      headers: { "If-None-Match": head.headers.etag },
    });
    expect(cached.status).toBe(304);
  });

  it("refuses other methods", async () => {
    const res = await get(server.port, "/", { method: "POST" });
    expect(res.status).toBe(405);
    expect(res.headers.allow).toBe("GET, HEAD");
  });

  it.each(["/index.html", "/game/abc", "/join/abc123/", "/assets"])(
    "answers %s with index.html (the SPA fallback)",
    async (target) => {
      const res = await get(server.port, target);
      expect(res.status).toBe(200);
      expect(res.body).toBe(INDEX);
      expect(res.headers["cache-control"]).toBe("no-cache");
    },
  );

  it.each(["/missing.js", "/assets/gone-123.js", "/img/nope.png"])(
    "answers a missing file %s with 404, not the app",
    async (target) => {
      const res = await get(server.port, target);
      expect(res.status).toBe(404);
      expect(res.body).not.toContain("<!doctype html>");
    },
  );

  it.each([
    "/.env",
    "/../package.json",
    "/assets/..%2f..%2fpackage.json",
    "/%2e%2e/%2e%2e/package.json",
    "/assets%5c..%5cindex.html",
    "/a%00.js",
    "/%E0%A4%A",
  ])("never serves outside the app or a dotfile: %s", async (target) => {
    const res = await get(server.port, target);
    expect(res.status).toBe(404);
    expect(res.body).not.toContain("SECRET");
    expect(res.body).not.toContain('"name"');
  });

  it("answers an encoded .. route with the app, not the file it names", async () => {
    // URL parsing resolves %2e%2e first: this is /etc/passwd, a client route
    const res = await get(server.port, "/%2e%2e/%2e%2e/etc/passwd");
    expect(res.body).toBe(INDEX);
  });
});

describe("the server's own paths come first", () => {
  it("answers /healthz itself", async () => {
    const res = await get(server.port, "/healthz");
    expect(res.status).toBe(200);
    expect(JSON.parse(res.body)).toEqual({ status: "ok" });
  });

  it("keeps /metrics behind its token", async () => {
    expect((await get(server.port, "/metrics")).status).toBe(401);
  });

  it.each([
    "/api",
    "/api/me",
    "/api/nope",
    "/v2",
    "/v2/abc",
    "/avatars/x.webp",
    "/avatars/",
    "/livekit/webhook",
    "/livekit/other",
    "/healthz/x",
    "/metrics/x",
  ])("never answers %s with the app", async (target) => {
    const res = await get(server.port, target);
    expect(res.body).not.toContain("<!doctype html>");
    expect(res.status).not.toBe(200);
  });

  it("lets /v2 WebSocket upgrades through", async () => {
    // no database: the upgrade reaches the /v2 handler, which answers 503
    await expect(
      server.connect("static1", { origin: "https://play.example.com" }),
    ).rejects.toThrow(/handshake rejected: 503/);
  });
});

describe("security headers", () => {
  const sha = (text) =>
    `'sha256-${crypto.createHash("sha256").update(text).digest("base64")}'`;

  it("sends production's headers with the app", async () => {
    const res = await get(server.port, "/");
    expect(res.headers["strict-transport-security"]).toBe(
      "max-age=63072000; includeSubDomains",
    );
    expect(res.headers["x-content-type-options"]).toBe("nosniff");
    expect(res.headers["x-frame-options"]).toBe("DENY");
    expect(res.headers["referrer-policy"]).toBe(
      "strict-origin-when-cross-origin",
    );
    expect(res.headers["cross-origin-opener-policy"]).toBe("same-origin");
    expect(res.headers["permissions-policy"]).toBe(
      "camera=(), microphone=(), geolocation=(), payment=(), usb=()",
    );
    const csp = res.headers["content-security-policy"];
    expect(csp).toContain(
      `script-src 'self' 'wasm-unsafe-eval' ${sha(INLINE)};`,
    );
    expect(csp).toContain("connect-src 'self' wss://play.example.com https:;");
    expect(csp).toContain("frame-ancestors 'none'");
    expect(csp).toMatch(/upgrade-insecure-requests$/);
  });

  it("sends them on the API's answers and 404s too, as CloudFront does", async () => {
    for (const target of ["/healthz", "/api/me", "/missing.js"]) {
      const res = await get(server.port, target);
      expect(res.headers["x-frame-options"]).toBe("DENY");
      expect(res.headers["content-security-policy"]).toBeTruthy();
    }
  });

  it("allows camera and microphone, and LiveKit's socket, with voice", async () => {
    const voice = {
      url: "wss://lk.example.com",
      apiKey: "devkey",
      apiSecret: "a-secret-that-is-long-enough-for-hs256",
    };
    const voiced = await startServer({
      staticSite: { dir, https: true },
      allowedOrigins: ["play.example.com"],
      voice,
      // LiveKit is never called: a RoomService with no rooms
      voiceClient: createVoice({
        ...voice,
        roomService: {
          listRooms: async () => [],
          listParticipants: async () => [],
          removeParticipant: async () => {},
          updateParticipant: async () => ({}),
          deleteRoom: async () => {},
        },
      }),
    });
    const res = await get(voiced.port, "/");
    expect(res.headers["permissions-policy"]).toMatch(
      /^camera=\(self\), microphone=\(self\),/,
    );
    expect(res.headers["content-security-policy"]).toContain(
      "connect-src 'self' wss://play.example.com wss://lk.example.com https:;",
    );
    await voiced.stop();
    expect(
      connectSources({
        https: true,
        allowedOrigins: ["play.example.com"],
        voiceUrl: "wss://lk.example.com",
      }),
    ).toEqual(["wss://play.example.com", "wss://lk.example.com"]);
  });

  it("leaves HSTS and upgrade-insecure-requests out for plain-HTTP development", async () => {
    const dev = await startServer({ staticSite: { dir, https: false } });
    const res = await get(dev.port, "/");
    expect(res.headers["strict-transport-security"]).toBeUndefined();
    expect(res.headers["content-security-policy"]).not.toContain(
      "upgrade-insecure-requests",
    );
    expect(res.headers["content-security-policy"]).toContain(
      "connect-src 'self' https:;",
    );
    await dev.stop();
  });

  it("are not sent without STATIC_DIR (production: CloudFront adds them)", async () => {
    const plain = await startServer();
    const res = await get(plain.port, "/");
    expect(res.status).toBe(404);
    expect(res.headers["content-security-policy"]).toBeUndefined();
    await plain.stop();
  });
});

describe("STATIC_DIR in loadConfig", () => {
  const env = {
    NODE_ENV: "production",
    TLS: "off",
    ALLOWED_ORIGINS: "https://play.example.com",
  };

  it("is off when unset", () => {
    expect(loadConfig(env).staticSite).toBeUndefined();
  });

  it("serves over HTTPS behind the proxy with TLS=off outside development", () => {
    expect(loadConfig({ ...env, STATIC_DIR: dir }).staticSite).toEqual({
      dir: path.resolve(dir),
      https: true,
    });
  });

  it("is plain HTTP in development without certificates", () => {
    expect(
      loadConfig({ NODE_ENV: "development", STATIC_DIR: dir }).staticSite,
    ).toEqual({ dir: path.resolve(dir), https: false });
  });

  it("refuses a directory without index.html", () => {
    const empty = fs.mkdtempSync(path.join(os.tmpdir(), "ts-empty-"));
    expect(() => loadConfig({ ...env, STATIC_DIR: empty })).toThrow(
      /STATIC_DIR must be the built app .* has no index.html/,
    );
    expect(() =>
      loadConfig({ ...env, STATIC_DIR: path.join(empty, "nope") }),
    ).toThrow(/no index.html/);
    fs.rmSync(empty, { recursive: true });
  });
});
