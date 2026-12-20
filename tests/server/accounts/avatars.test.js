// @vitest-environment node
// Avatars (#150) on a real Postgres: uploads (checked by decoding,
// re-encoded, content-hashed), built-ins, removal, the export, deletion,
// throttling, CSRF, serving /avatars/ from local storage, and live games
// seeing a change at once while spectators' avatars never reach players.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import fs from "node:fs";
import http from "node:http";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import {
  ALLOWED_ORIGIN,
  register,
  request,
  startAccountsServer,
} from "./helpers.js";
import { animatedGif, animatedWebp, metadata, png } from "./avatarFixtures.js";

const require = createRequire(import.meta.url);
const {
  createLocalStorage,
} = require("../../../server/accounts/avatarStorage.js");
const { main } = require("../../../server/admin.js");

const cookie = (token) => `__Host-ts_session=${token}`;
const KEY = /^\/avatars\/([0-9a-f]{32})\.webp$/;

describeDb("avatars", () => {
  let db;
  let server;
  let dir;
  let storage;
  const api = (...args) => server.api(...args);

  beforeAll(async () => {
    db = await createTestDatabase();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "avatars-test-"));
    storage = createLocalStorage(dir);
    server = await startAccountsServer(db, {
      server: { avatarStorage: storage },
      // small limits, so tests can cross them with small images
      avatarLimits: { maxBytes: 64 * 1024, maxFrames: 10 },
      limits: { avatarUpload: { burst: 3, interval: 60 * 60 * 1000 } },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
    fs.rmSync(dir, { recursive: true, force: true });
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const upload = (token, body, type = "image/png", headers = {}) =>
    api("POST", "/api/me/avatar", {
      raw: body,
      cookie: token,
      headers: { "Content-Type": type, ...headers },
    });
  const files = () => fs.readdirSync(dir).sort();
  const storedOf = async (id) =>
    (await db.pool.query("SELECT avatar FROM accounts WHERE id = $1", [id]))
      .rows[0]?.avatar;

  describe("uploads", () => {
    it.each([
      ["PNG", () => png(), "image/png", false],
      ["GIF", () => animatedGif({ width: 80, height: 60 }), "image/gif", true],
      [
        "WebP",
        () => animatedWebp({ width: 80, height: 60 }),
        "image/webp",
        true,
      ],
    ])(
      "stores a %s re-encoded, served from the site's origin",
      async (_, make, type, animated) => {
        const { token, account } = await register(server);
        const res = await upload(token, await make(), type);
        expect(res.status).toBe(200);
        const { avatar } = res.json;
        expect(avatar.kind).toBe("upload");
        const key = KEY.exec(avatar.src)[1];
        expect(avatar.still).toBe(`/avatars/${key}-still.webp`);
        expect(await storedOf(account.id)).toBe(`upload:${key}`);
        // /api/me says the same
        const me = await api("GET", "/api/me", { cookie: token });
        expect(me.json.avatar).toEqual(avatar);

        const served = await request(server.port, "GET", avatar.src);
        expect(served.status).toBe(200);
        expect(served.headers["content-type"]).toBe("image/webp");
        expect(served.headers["cache-control"]).toBe(
          "public, max-age=31536000, immutable",
        );
        expect(served.headers["x-content-type-options"]).toBe("nosniff");
        const bytes = fs.readFileSync(path.join(dir, `${key}.webp`));
        const m = await metadata(bytes);
        expect(m.format).toBe("webp");
        expect((m.pages ?? 1) > 1).toBe(animated);
        const still = await metadata(
          fs.readFileSync(path.join(dir, `${key}-still.webp`)),
        );
        expect(still.pages ?? 1).toBe(1);
      },
    );

    it("keys change with the content and differ between accounts", async () => {
      const image = await png({ width: 50, height: 50 });
      const a = await register(server);
      const b = await register(server);
      const ka = (await upload(a.token, image)).json.avatar.src;
      const kb = (await upload(b.token, image)).json.avatar.src;
      expect(ka).not.toBe(kb);
      const other = await png({
        width: 50,
        height: 50,
        colour: { r: 1, g: 2, b: 3 },
      });
      const ka2 = (await upload(a.token, other)).json.avatar.src;
      expect(ka2).not.toBe(ka);
      // the replaced upload's objects are gone; b's are untouched
      const name = (src) => src.slice("/avatars/".length);
      expect(files()).not.toContain(name(ka));
      expect(files()).toContain(name(kb));
      expect(files()).toContain(name(ka2));
    });

    it("refuses what isn't a supported image, whatever its Content-Type says", async () => {
      const { token, account } = await register(server);
      for (const body of [
        Buffer.from("<svg xmlns='http://www.w3.org/2000/svg'/>"),
        Buffer.from("GIF89a not really"),
        Buffer.from("%PDF-1.4"),
      ]) {
        const res = await upload(token, body, "image/png");
        expect(res.status).toBe(400);
        expect(res.json.error).toBe("invalid_image");
      }
      expect(await storedOf(account.id)).toBeNull();
    });

    it("refuses a body over the size limit with 413", async () => {
      const { token } = await register(server);
      const res = await upload(token, Buffer.alloc(70 * 1024, 1));
      expect(res.status).toBe(413);
      expect(res.json.error).toBe("too_large");
    });

    it("refuses an animation with too many frames", async () => {
      const { token } = await register(server);
      const res = await upload(
        token,
        await animatedGif({ count: 12, width: 20, height: 20 }),
        "image/gif",
      );
      expect(res.status).toBe(400);
      expect(res.json.error).toBe("too_many_frames");
    });

    it("throttles uploads per account", async () => {
      const { token } = await register(server);
      const image = await png({ width: 20, height: 20 });
      for (let i = 0; i < 3; i++) {
        expect((await upload(token, image)).status).toBe(200);
      }
      const res = await upload(token, image);
      expect(res.status).toBe(429);
      expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
      // another account isn't affected
      const other = await register(server);
      expect((await upload(other.token, image)).status).toBe(200);
    });

    it("needs a signed-in account", async () => {
      const res = await upload(undefined, await png());
      expect(res.status).toBe(401);
    });
  });

  describe("CSRF", () => {
    it("refuses another origin, and no Origin, for every change", async () => {
      const { token } = await register(server);
      const image = await png({ width: 20, height: 20 });
      for (const origin of ["https://evil.example", null]) {
        const headers = { Origin: origin };
        expect((await upload(token, image, "image/png", headers)).status).toBe(
          403,
        );
        for (const [method, body] of [
          ["PUT", { builtin: "fox" }],
          ["DELETE", {}],
        ]) {
          const res = await api(method, "/api/me/avatar", {
            body,
            cookie: token,
            headers,
          });
          expect(res.status, method).toBe(403);
        }
      }
    });

    it("refuses form-safe Content-Types, which need no preflight", async () => {
      const { token } = await register(server);
      const image = await png({ width: 20, height: 20 });
      for (const type of [
        "multipart/form-data; boundary=x",
        "application/x-www-form-urlencoded",
        "text/plain",
        "application/json",
      ]) {
        expect((await upload(token, image, type)).status, type).toBe(415);
      }
      const res = await api("PUT", "/api/me/avatar", {
        raw: JSON.stringify({ builtin: "fox" }),
        cookie: token,
        headers: { "Content-Type": "text/plain" },
      });
      expect(res.status).toBe(415);
    });
  });

  describe("built-ins and removal", () => {
    it("chooses a built-in, replacing an upload, and removes it", async () => {
      const { token, account } = await register(server);
      const up = await upload(token, await png({ width: 30, height: 30 }));
      const key = KEY.exec(up.json.avatar.src)[1];
      expect(files()).toContain(`${key}.webp`);

      const res = await api("PUT", "/api/me/avatar", {
        body: { builtin: "fox" },
        cookie: token,
      });
      expect(res.status).toBe(200);
      expect(res.json.avatar).toEqual({
        kind: "builtin",
        id: "fox",
        src: "/static/avatars/fox.svg",
        still: "/static/avatars/fox.svg",
      });
      expect(await storedOf(account.id)).toBe("builtin:fox");
      expect(files()).not.toContain(`${key}.webp`);
      expect(files()).not.toContain(`${key}-still.webp`);

      const removed = await api("DELETE", "/api/me/avatar", {
        body: {},
        cookie: token,
      });
      expect(removed.status).toBe(200);
      expect(removed.json.avatar).toBeNull();
      expect(await storedOf(account.id)).toBeNull();
    });

    it("refuses unknown built-ins and extra fields", async () => {
      const { token } = await register(server);
      for (const body of [
        { builtin: "../../etc/passwd" },
        { builtin: "imp" },
        { builtin: null },
        { builtin: "fox", src: "https://evil.example/x.png" },
        {},
      ]) {
        const res = await api("PUT", "/api/me/avatar", { body, cookie: token });
        expect(res.status, JSON.stringify(body)).toBe(400);
      }
    });
  });

  describe("export and deletion", () => {
    it("exports a built-in, and an upload with its image", async () => {
      const { token } = await register(server);
      await api("PUT", "/api/me/avatar", {
        body: { builtin: "owl" },
        cookie: token,
      });
      let data = (await api("GET", "/api/me/export", { cookie: token })).json;
      expect(data.avatar).toEqual({
        kind: "builtin",
        id: "owl",
        src: "/static/avatars/owl.svg",
        still: "/static/avatars/owl.svg",
      });

      const up = await upload(
        token,
        await animatedGif({ width: 30, height: 30 }),
        "image/gif",
      );
      const key = KEY.exec(up.json.avatar.src)[1];
      data = (await api("GET", "/api/me/export", { cookie: token })).json;
      expect(data.avatar).toMatchObject({
        kind: "upload",
        src: `/avatars/${key}.webp`,
        contentType: "image/webp",
      });
      expect(Buffer.from(data.avatar.data, "base64")).toEqual(
        fs.readFileSync(path.join(dir, `${key}.webp`)),
      );
      expect(Buffer.from(data.avatar.stillData, "base64")).toEqual(
        fs.readFileSync(path.join(dir, `${key}-still.webp`)),
      );
    });

    it("deleting the account deletes the uploaded avatar", async () => {
      const { token, password } = await register(server);
      const up = await upload(token, await png({ width: 30, height: 30 }));
      const key = KEY.exec(up.json.avatar.src)[1];
      expect(files()).toContain(`${key}.webp`);
      const res = await api("DELETE", "/api/me", {
        body: { password },
        cookie: token,
      });
      expect(res.status).toBe(204);
      expect(files()).not.toContain(`${key}.webp`);
      expect(files()).not.toContain(`${key}-still.webp`);
      expect(
        (await request(server.port, "GET", up.json.avatar.src)).status,
      ).toBe(404);
    });

    it("the operator tool deletes it too, given AVATAR_DIR", async () => {
      const { token, email } = await register(server);
      const up = await upload(token, await png({ width: 30, height: 30 }));
      const key = KEY.exec(up.json.avatar.src)[1];
      const out = [];
      const sink = { write: (s) => out.push(s) };
      const code = await main(["delete-account", email, "--yes"], {
        env: { DATABASE_URL: db.url, AVATAR_DIR: dir },
        stdout: sink,
        stderr: sink,
        stdin: { isTTY: false },
      });
      expect(code, out.join("")).toBe(0);
      expect(files()).not.toContain(`${key}.webp`);
    });

    it("the operator tool deletes nothing when the avatar settings are bad (#391)", async () => {
      const { token, email } = await register(server);
      const up = await upload(token, await png({ width: 30, height: 30 }));
      const key = KEY.exec(up.json.avatar.src)[1];
      const out = [];
      const sink = { write: (s) => out.push(s) };
      const code = await main(["delete-account", email, "--yes"], {
        env: {
          DATABASE_URL: db.url,
          AVATAR_BUCKET: "b",
          AVATAR_S3_ENDPOINT: "not a url",
        },
        stdout: sink,
        stderr: sink,
        stdin: { isTTY: false },
      });
      expect(code).not.toBe(0);
      expect(out.join("")).toMatch(/AVATAR_S3_ENDPOINT.*nothing was deleted/);
      const { rows } = await db.pool.query(
        "SELECT 1 FROM accounts WHERE email_normalized = $1",
        [email.toLowerCase()],
      );
      expect(rows).toHaveLength(1);
      expect(files()).toContain(`${key}.webp`);
    });
  });

  describe("serving /avatars/", () => {
    it("serves only content-hashed names, read-only", async () => {
      for (const bad of [
        "/avatars/../package.json",
        "/avatars/%2e%2e%2fpackage.json",
        "/avatars/x.webp",
        `/avatars/${"a".repeat(32)}.png`,
        `/avatars/${"a".repeat(32)}.webp`,
      ]) {
        expect((await request(server.port, "GET", bad)).status, bad).toBe(404);
      }
      const res = await request(
        server.port,
        "POST",
        `/avatars/${"a".repeat(32)}.webp`,
      );
      expect(res.status).toBe(405);
    });
  });

  describe("live games", () => {
    async function join(session, as, token) {
      const client = await server.connect(session, { cookie: cookie(token) });
      client.send({ t: "join", as });
      const welcome = await client.next((m) => m.t !== "pong");
      if (welcome.t !== "welcome") throw new Error(`join: ${welcome.code}`);
      client.me = welcome.me;
      client.view = (await client.next((m) => m.t === "view")).view;
      return client;
    }
    async function viewWhere(client, predicate) {
      for (;;) {
        const { view } = await client.next((m) => m.t === "view");
        client.view = view;
        if (predicate(view)) return view;
      }
    }
    const avatarOf = (view, id) =>
      view.members.find((m) => m.id === id)?.avatar;

    it("shows a member's avatar, and a change at once, to everyone who may see them", async () => {
      const st = await register(server, { displayName: "Sam" });
      const pl = await register(server, { displayName: "Pat" });
      await api("PUT", "/api/me/avatar", {
        body: { builtin: "cat" },
        cookie: pl.token,
      });
      const stc = await join("avatar1", "storyteller", st.token);
      const plc = await join("avatar1", "player", pl.token);
      expect(plc.me.avatar).toEqual({
        src: "/static/avatars/cat.svg",
        still: "/static/avatars/cat.svg",
      });
      await viewWhere(stc, (v) => avatarOf(v, pl.account.id));
      expect(avatarOf(stc.view, pl.account.id).src).toBe(
        "/static/avatars/cat.svg",
      );

      // a change mid-game reaches both at once
      const up = await upload(pl.token, await png({ width: 20, height: 20 }));
      for (const c of [stc, plc]) {
        const v = await viewWhere(
          c,
          (view) => avatarOf(view, pl.account.id)?.src === up.json.avatar.src,
        );
        expect(avatarOf(v, pl.account.id).still).toBe(up.json.avatar.still);
      }
      // removal too
      await api("DELETE", "/api/me/avatar", { body: {}, cookie: pl.token });
      await viewWhere(stc, (view) => !avatarOf(view, pl.account.id));
    });

    it("never sends a spectator's avatar to players", async () => {
      const st = await register(server, { displayName: "Sam" });
      const pl = await register(server, { displayName: "Pat" });
      const sp = await register(server, { displayName: "Spec" });
      const up = await upload(sp.token, await png({ width: 20, height: 20 }));
      const key = KEY.exec(up.json.avatar.src)[1];
      const stc = await join("avatar2", "storyteller", st.token);
      const plc = await join("avatar2", "player", pl.token);
      const wire = [];
      plc.ws.on("message", (data) => wire.push(data.toString()));
      const spc = await join("avatar2", "spectator", sp.token);
      expect(spc.me.avatar.src).toBe(up.json.avatar.src);
      await viewWhere(stc, (v) => avatarOf(v, sp.account.id));
      // the spectator changes it mid-game: storytellers see it, players never
      await api("PUT", "/api/me/avatar", {
        body: { builtin: "mask" },
        cookie: sp.token,
      });
      await viewWhere(
        stc,
        (v) => avatarOf(v, sp.account.id)?.src === "/static/avatars/mask.svg",
      );
      // a command after it, so the player has had every broadcast
      stc.send({
        t: "command",
        id: 1,
        command: { type: "addSeats", count: 1 },
      });
      await viewWhere(plc, (v) => v.public.seats.length === 1);
      const all = wire.join("\n");
      expect(all).not.toContain(key);
      expect(all).not.toContain(sp.account.id);
      expect(all).not.toContain("mask.svg");
    });
  });
});

// #159: profile changes fan out to every live game the account is in, so
// they are limited per account; and an upload holds one of the server's
// image-processing slots only while its image is processed, never while a
// (possibly slow) client is still sending it.
describeDb("profile edit limits and upload slots (#159)", () => {
  let db;
  let server;
  let dir;
  const api = (...args) => server.api(...args);

  beforeAll(async () => {
    db = await createTestDatabase();
    dir = fs.mkdtempSync(path.join(os.tmpdir(), "avatars-limits-test-"));
    server = await startAccountsServer(db, {
      server: { avatarStorage: createLocalStorage(dir) },
      avatarLimits: { maxBytes: 64 * 1024, maxFrames: 10 },
      avatarReadTimeout: 300,
      limits: { profileEdit: { burst: 3, interval: 60 * 60 * 1000 } },
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
    fs.rmSync(dir, { recursive: true, force: true });
  });

  const upload = (token, body) =>
    api("POST", "/api/me/avatar", {
      raw: body,
      cookie: token,
      headers: { "Content-Type": "image/png" },
    });

  /**
   * An upload that sends its headers and a few bytes, then stalls.
   * `response` resolves with the server's answer, if it ever sends one.
   */
  function stalledUpload(token) {
    let req;
    const response = new Promise((resolve, reject) => {
      req = http.request(
        {
          host: "127.0.0.1",
          port: server.port,
          method: "POST",
          path: "/api/me/avatar",
          headers: {
            Origin: ALLOWED_ORIGIN,
            "Content-Type": "image/png",
            "Content-Length": 4096,
            Cookie: cookie(token),
          },
        },
        (res) => {
          const chunks = [];
          res.on("data", (c) => chunks.push(c));
          res.on("end", () =>
            resolve({
              status: res.statusCode,
              json: JSON.parse(Buffer.concat(chunks).toString() || "null"),
            }),
          );
        },
      );
      req.on("error", reject);
      req.write(Buffer.alloc(16));
    });
    response.catch(() => {});
    return { response, abort: () => req.destroy() };
  }

  /** Wait until the account's upload has been counted, so it is reading. */
  async function counted(accountId) {
    for (let i = 0; i < 200; i++) {
      const { rowCount } = await db.pool.query(
        "SELECT 1 FROM login_throttle WHERE key = $1",
        [`account:${accountId} avatar`],
      );
      if (rowCount > 0) return;
      await new Promise((resolve) => setTimeout(resolve, 5));
    }
    throw new Error("the upload was never counted");
  }

  it("limits display name, pronoun and avatar changes per account, together", async () => {
    const { token } = await register(server);
    const edits = [
      // a name and pronouns in one request are one edit (#307)
      () =>
        api("PATCH", "/api/me", {
          body: { displayName: "A", pronouns: "she/her" },
          cookie: token,
        }),
      () =>
        api("PUT", "/api/me/avatar", {
          body: { builtin: "cat" },
          cookie: token,
        }),
      () => api("DELETE", "/api/me/avatar", { body: {}, cookie: token }),
    ];
    for (const edit of edits) expect((await edit()).status).toBe(200);
    const pronouns = () =>
      api("PATCH", "/api/me", { body: { pronouns: "" }, cookie: token });
    for (const edit of [
      ...edits,
      pronouns,
      () => upload(token, Buffer.alloc(8)),
    ]) {
      const res = await edit();
      expect(res.status).toBe(429);
      expect(res.json.error).toBe("too_many_attempts");
      expect(Number(res.headers["retry-after"])).toBeGreaterThan(0);
    }
    // another account isn't affected
    const other = await register(server);
    const res = await api("PATCH", "/api/me", {
      body: { displayName: "B" },
      cookie: other.token,
    });
    expect(res.status).toBe(200);
  });

  it("doesn't let slow uploads hold the processing slots", async () => {
    const slow = [await register(server), await register(server)];
    const stalled = slow.map(({ token }) => stalledUpload(token));
    try {
      for (const { account } of slow) await counted(account.id);
      const { token } = await register(server);
      const res = await upload(token, await png({ width: 20, height: 20 }));
      expect(res.status).toBe(200);
    } finally {
      for (const s of stalled) s.abort();
    }
  });

  it("gives up on an upload that stops sending, with 408", async () => {
    const { token, account } = await register(server);
    const res = await stalledUpload(token).response;
    expect(res.status).toBe(408);
    expect(res.json.error).toBe("timeout");
    const { rows } = await db.pool.query(
      "SELECT avatar FROM accounts WHERE id = $1",
      [account.id],
    );
    expect(rows[0].avatar).toBeNull();
  });
});
