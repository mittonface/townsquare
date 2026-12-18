// @vitest-environment node
// Authenticated /v2 (ADR 0002 phase 4) on a real Postgres: the session
// cookie is checked during the upgrade, the member is the account, and
// account changes (display name, logout, password change) reach live games.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { startServer } from "../helpers.js";
import {
  PASSWORD,
  randomIp,
  register,
  request,
  startAccountsServer,
  tokenOf,
} from "../accounts/helpers.js";

const DAY = 24 * 3600 * 1000;
const cookie = (token, name = "__Host-ts_session") => `${name}=${token}`;

describe("without a database", () => {
  it("refuses every /v2 upgrade with 503: live games need accounts", async () => {
    const server = await startServer({ authenticate: undefined });
    try {
      await expect(server.connect("game1", { cookie: null })).rejects.toThrow(
        /503/,
      );
      await expect(
        server.connect("game1", { cookie: cookie("x".repeat(43)) }),
      ).rejects.toThrow(/503/);
    } finally {
      await server.stop();
    }
  });
});

describeDb("authenticated /v2", () => {
  let db;
  let server;
  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db);
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  /** A socket for `token`'s account on `session`, joined `as`. */
  async function join(session, as, token) {
    const client = await server.connect(session, { cookie: cookie(token) });
    client.send({ t: "join", as });
    const welcome = await client.next((m) => m.t !== "pong");
    if (welcome.t !== "welcome") throw new Error(`join: ${welcome.code}`);
    client.me = welcome.me;
    client.view = (await client.next((m) => m.t === "view")).view;
    return client;
  }

  /** The next view on `client` that satisfies `predicate`. */
  async function viewWhere(client, predicate) {
    for (;;) {
      const { view } = await client.next((m) => m.t === "view");
      client.view = view;
      if (predicate(view)) return view;
    }
  }

  const nameOf = (view, id) => view.members.find((m) => m.id === id)?.name;

  describe("the handshake", () => {
    it("refuses an upgrade without a session cookie with 401", async () => {
      await expect(server.connect("game1", { cookie: null })).rejects.toThrow(
        /401/,
      );
    });

    it("refuses a cookie that isn't a live auth session", async () => {
      for (const bad of [
        cookie("A".repeat(43)), // well-formed, unknown
        cookie("not a token"),
        cookie(""),
        "__Host-ts_session",
        "ts_session=" + "A".repeat(43),
      ]) {
        await expect(server.connect("game1", { cookie: bad })).rejects.toThrow(
          /401/,
        );
      }
    });

    it("refuses an expired auth session", async () => {
      const { token } = await register(server);
      // fine now...
      const ok = await server.connect("game1", { cookie: cookie(token) });
      await ok.close();
      // ...but not 30 days later, unused
      server.clock.advance(31 * DAY);
      await expect(
        server.connect("game1", { cookie: cookie(token) }),
      ).rejects.toThrow(/401/);
    });

    it("refuses a logged-out cookie", async () => {
      const { token } = await register(server);
      const res = await server.api("POST", "/api/logout", { cookie: token });
      expect(res.status).toBe(204);
      await expect(
        server.connect("game1", { cookie: cookie(token) }),
      ).rejects.toThrow(/401/);
    });

    it("keeps the Origin check: a good cookie from another site is refused", async () => {
      const { token } = await register(server);
      await expect(
        server.connect("game1", {
          cookie: cookie(token),
          origin: "https://evil.example",
        }),
      ).rejects.toThrow(/401/);
      await expect(
        server.connect("game1", { cookie: cookie(token), origin: null }),
      ).rejects.toThrow(/401/);
    });

    it("accepts the development cookie only where the API sets it", async () => {
      // this server has no insecureCookies: the non-Secure name is ignored
      const { token } = await register(server);
      await expect(
        server.connect("game1", { cookie: cookie(token, "ts_session") }),
      ).rejects.toThrow(/401/);

      const dev = await startAccountsServer(db, { insecureCookies: true });
      try {
        const res = await request(dev.port, "POST", "/api/login", {
          body: { email: (await register(dev)).email, password: PASSWORD },
          ip: randomIp(),
          headers: { Host: `localhost:${dev.port}` },
        });
        const devToken = res.cookies.find((c) => c.name === "ts_session").value;
        const client = await dev.connect("game1", {
          cookie: cookie(devToken, "ts_session"),
        });
        // ws sends Host 127.0.0.1:<port>, a local host too
        expect(client.isOpen).toBe(true);
      } finally {
        await dev.stop();
      }
    });
  });

  describe("joining", () => {
    it("joins as the account: its id and display name", async () => {
      const { token, account } = await register(server, {
        displayName: "Storyteller Sam",
      });
      const st = await join("j1", "storyteller", token);
      expect(st.me).toEqual({
        id: account.id,
        kind: "storyteller",
        name: "Storyteller Sam",
        connected: true,
      });
    });

    it("the same account on two devices is one member", async () => {
      const st = await join(
        "j2",
        "storyteller",
        (await register(server)).token,
      );
      const { email, token } = await register(server, { displayName: "Pat" });
      const login = await server.api("POST", "/api/login", {
        body: { email, password: PASSWORD },
        ip: randomIp(),
      });
      const phone = await join("j2", "player", token);
      const laptop = await join("j2", "player", tokenOf(login));
      expect(laptop.me.id).toBe(phone.me.id);
      const view = await viewWhere(st, (v) => v.members.length === 2);
      expect(view.members.filter((m) => m.kind === "player")).toHaveLength(1);
    });
  });

  describe("display name changes", () => {
    it("rename the member mid-game for everyone in every live session", async () => {
      const st = await join(
        "r1",
        "storyteller",
        (await register(server)).token,
      );
      const other = await join(
        "r2",
        "storyteller",
        (await register(server)).token,
      );
      const { token, account } = await register(server, {
        displayName: "Alice",
      });
      const alice = await join("r1", "player", token);
      const alice2 = await join("r2", "player", token);
      st.send({ t: "command", id: 1, command: { type: "addSeats", count: 1 } });
      const { seats } = (await viewWhere(st, (v) => v.public.seats.length))
        .public;
      alice.send({
        t: "command",
        id: 1,
        command: { type: "claimSeat", seat: seats[0] },
      });
      await viewWhere(st, (v) => v.public.seatsById[seats[0]].occupant);

      const res = await server.api("PATCH", "/api/me", {
        cookie: token,
        body: { displayName: "Alicia" },
      });
      expect(res.status).toBe(200);

      // the storytellers of both games, and Alice herself, see it at once
      await viewWhere(st, (v) => nameOf(v, account.id) === "Alicia");
      await viewWhere(other, (v) => nameOf(v, account.id) === "Alicia");
      await viewWhere(alice, (v) => nameOf(v, account.id) === "Alicia");
      await viewWhere(alice2, (v) => nameOf(v, account.id) === "Alicia");
      // still seated: the seat follows the member, not the name
      expect(st.view.public.seatsById[seats[0]].occupant).toBe(account.id);
    });

    it("renames a member who is away, and is corrected on rejoin after a restart", async () => {
      const st = await join(
        "r3",
        "storyteller",
        (await register(server)).token,
      );
      const { token, account } = await register(server, { displayName: "Bo" });
      const bo = await join("r3", "player", token);
      await bo.close();
      await viewWhere(st, (v) =>
        v.members.some((m) => m.id === account.id && !m.connected),
      );
      await server.api("PATCH", "/api/me", {
        cookie: token,
        body: { displayName: "Beau" },
      });
      await viewWhere(st, (v) => nameOf(v, account.id) === "Beau");

      // a session that isn't loaded when the name changes: fixed on join
      await server.stop();
      server = await startAccountsServer(db, { clock: server.clock });
      await server.api("PATCH", "/api/me", {
        cookie: token,
        body: { displayName: "Bobby" },
      });
      const back = await join("r3", "player", token);
      expect(back.me.name).toBe("Bobby");
    });
  });

  describe("signing out", () => {
    it("logout closes that auth session's sockets with 4002, nobody else's", async () => {
      const st = await join(
        "s1",
        "storyteller",
        (await register(server)).token,
      );
      const { email, token, account } = await register(server);
      const login = await server.api("POST", "/api/login", {
        body: { email, password: PASSWORD },
        ip: randomIp(),
      });
      const here = await join("s1", "player", token);
      const elsewhere = await join("s1", "player", tokenOf(login));

      await server.api("POST", "/api/logout", { cookie: token });
      expect(await here.next((m) => m.t === "error")).toMatchObject({
        code: "signed_out",
      });
      expect((await here.closed).code).toBe(4002);
      // the other device is still signed in, and the member still connected
      expect(elsewhere.isOpen).toBe(true);
      expect(st.isOpen).toBe(true);
      elsewhere.send({ t: "ping" });
      expect(await elsewhere.next((m) => m.t === "pong")).toMatchObject({
        t: "pong",
      });
      const view = await viewWhere(st, (v) =>
        v.members.some((m) => m.id === account.id),
      );
      expect(view.members.find((m) => m.id === account.id).connected).toBe(
        true,
      );
    });

    it("a password change closes the account's other sessions' sockets", async () => {
      const { email, token } = await register(server);
      const login = await server.api("POST", "/api/login", {
        body: { email, password: PASSWORD },
        ip: randomIp(),
      });
      const here = await join("s2", "storyteller", token);
      const other = await join("s2", "storyteller", tokenOf(login));
      const res = await server.api("POST", "/api/me/password", {
        cookie: token,
        body: {
          currentPassword: PASSWORD,
          newPassword: "a different long passphrase",
        },
        ip: randomIp(),
      });
      expect(res.status).toBe(204);
      expect((await other.closed).code).toBe(4002);
      expect(here.isOpen).toBe(true);
      await expect(
        server.connect("s2", { cookie: cookie(tokenOf(login)) }),
      ).rejects.toThrow(/401/);
    });
  });
});

describeDb("the periodic auth session check", () => {
  // on the heartbeat, the server checks that its sockets' auth sessions
  // still exist and haven't expired: a session deleted without a NOTIFY
  // (another task, a lost notification) or one that simply expired must not
  // keep its socket
  let db;
  let server;
  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db, { server: { pingInterval: 50 } });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  async function pong(client) {
    client.send({ t: "ping" });
    return client.next((m) => m.t === "pong");
  }

  /** One whole run of the periodic auth-session check, now. */
  async function checkAuthSessions() {
    // the first may join a run that started earlier
    await server.runJob("auth sessions");
    await server.runJob("auth sessions");
  }

  it("closes the socket of a deleted auth session with 4002", async () => {
    const gone = await register(server);
    const kept = await register(server);
    const goneSocket = await server.connect("chk1", {
      cookie: cookie(gone.token),
    });
    const keptSocket = await server.connect("chk1", {
      cookie: cookie(kept.token),
    });
    // deleted behind the server's back: no NOTIFY, no event
    await db.pool.query("DELETE FROM auth_sessions WHERE account_id = $1", [
      gone.account.id,
    ]);
    expect(await goneSocket.closed).toEqual({
      code: 4002,
      reason: "Signed out",
    });
    expect(await pong(keptSocket)).toMatchObject({ t: "pong" });
    await keptSocket.close();
  });

  it("a password change gives this device a new token: the old one is 401, its socket stays", async () => {
    const { token } = await register(server);
    const socket = await server.connect("chk3", { cookie: cookie(token) });
    const res = await server.api("POST", "/api/me/password", {
      cookie: token,
      body: {
        currentPassword: PASSWORD,
        newPassword: "a different long passphrase",
      },
      ip: randomIp(),
    });
    expect(res.status).toBe(204);
    const fresh = tokenOf(res);
    expect(fresh).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(fresh).not.toBe(token);
    expect((await server.api("GET", "/api/me", { cookie: token })).status).toBe(
      401,
    );
    expect((await server.api("GET", "/api/me", { cookie: fresh })).status).toBe(
      200,
    );
    await expect(
      server.connect("chk3", { cookie: cookie(token) }),
    ).rejects.toThrow(/401/);
    // this tab's socket moved to the new auth session: the periodic check
    // keeps it, and a logout with the new token closes it
    await checkAuthSessions();
    expect(await pong(socket)).toMatchObject({ t: "pong" });
    await server.api("POST", "/api/logout", { cookie: fresh });
    expect((await socket.closed).code).toBe(4002);
  });

  it("closes the socket of an auth session that expired while open", async () => {
    const { token } = await register(server);
    const socket = await server.connect("chk2", { cookie: cookie(token) });
    await checkAuthSessions();
    expect(await pong(socket)).toMatchObject({ t: "pong" });
    server.clock.advance(31 * DAY);
    expect(await socket.closed).toEqual({ code: 4002, reason: "Signed out" });
  });
});
