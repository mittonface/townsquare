// @vitest-environment node
// DELETE /api/me (ADR 0002 section 7, phase 6) on a real Postgres: the
// account, its auth sessions and throttle row go, its history is
// anonymised (other players' rows untouched), the email is free again, and
// live games lose the member while carrying on for everyone else.
import crypto from "node:crypto";
import { createRequire } from "node:module";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { silentLogger } from "../helpers.js";
import { historyRows, seedGame, seedMessage } from "./history.js";
import {
  PASSWORD,
  randomIp,
  register,
  startAccountsServer,
  tokenOf,
} from "./helpers.js";

const require = createRequire(import.meta.url);
const { deleteAccount } = require("../../../server/accounts/deletion.js");
const {
  listenForAccountEvents,
} = require("../../../server/accounts/notify.js");

const cookie = (token) => `__Host-ts_session=${token}`;

describeDb("DELETE /api/me", () => {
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

  const deleteMe = (token, body = { password: PASSWORD }, options = {}) =>
    server.api("DELETE", "/api/me", {
      cookie: token,
      body,
      ip: randomIp(),
      ...options,
    });

  const count = async (sql, params) =>
    (await db.pool.query(sql, params)).rows[0].n;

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

  async function viewWhere(client, predicate) {
    if (client.view && predicate(client.view)) return client.view;
    for (;;) {
      const { view } = await client.next((m) => m.t === "view");
      client.view = view;
      if (predicate(view)) return view;
    }
  }

  async function command(client, cmd) {
    const id = Math.random().toString(36).slice(2);
    client.send({ t: "command", id, command: cmd });
    const result = await client.next((m) => m.t === "result" && m.id === id);
    if (!result.ok) throw new Error(`${cmd.type}: ${result.error}`);
  }

  describe("the database", () => {
    it("deletes the account, its sessions and throttle row, and anonymises its history only", async () => {
      const alice = await register(server, { displayName: "Alice" });
      const second = tokenOf(
        await server.api("POST", "/api/login", {
          body: { email: alice.email, password: PASSWORD },
          ip: randomIp(),
        }),
      );
      const bob = await register(server, { displayName: "Bob" });
      // a failed login leaves a throttle row for Alice's email (and Bob's)
      for (const email of [alice.email, bob.email]) {
        await server.api("POST", "/api/login", {
          body: { email, password: "a wrong guess" },
          ip: randomIp(),
        });
      }
      const g1 = await seedGame(db.pool, {
        participants: [
          {
            accountId: alice.account.id,
            name: "Alice",
            seatIndex: 0,
            character: "chef",
            told: "chef",
            alignment: "good",
            result: "win",
          },
          {
            accountId: bob.account.id,
            name: "Bob",
            seatIndex: 1,
            character: "imp",
            alignment: "evil",
            result: "loss",
          },
        ],
        votes: [
          {
            nominator: 0,
            nominee: 1,
            ballots: [
              [0, 1],
              [1, 1],
            ],
          },
        ],
      });
      const g2 = await seedGame(db.pool, {
        participants: [
          { accountId: bob.account.id, name: "Bob", seatIndex: 0 },
          {
            accountId: alice.account.id,
            name: "Alice",
            kind: "storyteller",
          },
        ],
      });
      const g3 = await seedGame(db.pool, {
        participants: [{ accountId: bob.account.id, name: "Bob" }],
      });
      const games = [g1.gameId, g2.gameId, g3.gameId];
      const before = await historyRows(db.pool, games);

      const res = await deleteMe(alice.token);
      expect(res.status).toBe(204);
      expect(res.text).toBe("");
      // the cookie is cleared
      expect(res.cookies).toEqual([
        expect.objectContaining({
          name: "__Host-ts_session",
          value: "",
          attributes: expect.objectContaining({ "max-age": "0" }),
        }),
      ]);

      expect(
        await count("SELECT count(*)::int AS n FROM accounts WHERE id = $1", [
          alice.account.id,
        ]),
      ).toBe(0);
      expect(
        await count(
          "SELECT count(*)::int AS n FROM auth_sessions WHERE account_id = $1",
          [alice.account.id],
        ),
      ).toBe(0);
      const throttle = (
        await db.pool.query("SELECT key FROM login_throttle")
      ).rows.map((r) => r.key);
      expect(throttle.some((k) => k.startsWith(`email:${alice.email}`))).toBe(
        false,
      );
      expect(throttle).toContain(`email:${bob.email}`);

      // history: Alice's rows anonymised, everything else exactly as it was
      const after = await historyRows(db.pool, games);
      expect(after.games).toEqual(before.games);
      expect(after.votes).toEqual(before.votes);
      expect(after.ballots).toEqual(before.ballots);
      expect(after.participants).toHaveLength(before.participants.length);
      for (const row of before.participants) {
        const now = after.participants.find((p) => p.id === row.id);
        if (row.account_id === alice.account.id) {
          expect(now).toEqual({
            ...row,
            account_id: null,
            name: "Deleted player",
          });
        } else {
          expect(now).toEqual(row);
        }
      }
      expect(
        await count(
          "SELECT count(*)::int AS n FROM game_participants WHERE account_id = $1",
          [bob.account.id],
        ),
      ).toBe(3);

      // every session is dead: both devices get 401 everywhere
      for (const token of [alice.token, second]) {
        expect(
          (await server.api("GET", "/api/me", { cookie: token })).status,
        ).toBe(401);
        expect(
          (await server.api("GET", "/api/me/export", { cookie: token })).status,
        ).toBe(401);
        expect((await deleteMe(token)).status).toBe(401);
        await expect(
          server.connect("gone", { cookie: cookie(token) }),
        ).rejects.toThrow(/401/);
      }
      // and the old password no longer logs in
      const login = await server.api("POST", "/api/login", {
        body: { email: alice.email, password: PASSWORD },
        ip: randomIp(),
      });
      expect(login.status).toBe(401);
      // Bob is untouched
      expect(
        (await server.api("GET", "/api/me", { cookie: bob.token })).status,
      ).toBe(200);
    });

    it("anonymises the chat messages it sent and its id in thread names; others' stay", async () => {
      const alice = await register(server, { displayName: "Alice" });
      const bob = await register(server, { displayName: "Bob" });
      const live = crypto.randomUUID();
      const [a, b] = [alice.account.id, bob.account.id].sort();
      const dm = `dm:${a}:${b}`;
      const base = { liveSessionId: live, channel: "neighbour", thread: dm };
      await seedMessage(db.pool, {
        ...base,
        ordinal: 1,
        senderId: alice.account.id,
        senderName: "Alice",
        text: "from alice",
      });
      await seedMessage(db.pool, {
        ...base,
        ordinal: 2,
        senderId: bob.account.id,
        senderName: "Bob",
        text: "from bob",
        removedAt: new Date(),
        removedBy: alice.account.id, // (as if she had been a storyteller)
      });
      await seedMessage(db.pool, {
        liveSessionId: live,
        channel: "storyteller",
        thread: `st:${bob.account.id}`,
        ordinal: 1,
        senderId: bob.account.id,
        senderName: "Bob",
        text: "bob to the storytellers",
      });

      expect((await deleteMe(alice.token)).status).toBe(204);

      const { rows } = await db.pool.query(
        `SELECT thread, ordinal, sender_account_id, sender_name, text,
                removed_at IS NOT NULL AS removed, removed_by_account_id
         FROM game_messages WHERE live_session_id = $1
         ORDER BY thread, ordinal`,
        [live],
      );
      // a random stand-in for her id, the same in all her threads
      const anonymisedDm = rows[0].thread;
      expect(anonymisedDm).toBe(
        dm.replace(
          alice.account.id,
          anonymisedDm.match(/deleted-[0-9a-f]{12}/)?.[0],
        ),
      );
      expect(rows).toEqual([
        {
          thread: anonymisedDm,
          ordinal: 1,
          sender_account_id: null,
          sender_name: "Deleted player",
          text: "from alice",
          removed: false,
          removed_by_account_id: null,
        },
        {
          thread: anonymisedDm,
          ordinal: 2,
          sender_account_id: bob.account.id,
          sender_name: "Bob",
          text: "from bob",
          removed: true,
          removed_by_account_id: null,
        },
        {
          thread: `st:${bob.account.id}`,
          ordinal: 1,
          sender_account_id: bob.account.id,
          sender_name: "Bob",
          text: "bob to the storytellers",
          removed: false,
          removed_by_account_id: null,
        },
      ]);
      const all = JSON.stringify(
        (await db.pool.query("SELECT * FROM game_messages")).rows,
      );
      expect(all).not.toContain(alice.account.id);
    });

    it("keeps two deleted players' threads apart", async () => {
      const live = crypto.randomUUID();
      const people = [
        await register(server, { displayName: "Dee" }),
        await register(server, { displayName: "Eve" }),
      ];
      for (const p of people) {
        await seedMessage(db.pool, {
          liveSessionId: live,
          channel: "storyteller",
          thread: `st:${p.account.id}`,
          ordinal: 1,
          senderId: p.account.id,
          senderName: p.account.displayName,
          text: "hello",
        });
      }
      for (const p of people)
        expect((await deleteMe(p.token)).status).toBe(204);
      const { rows } = await db.pool.query(
        "SELECT thread FROM game_messages WHERE live_session_id = $1",
        [live],
      );
      expect(rows).toHaveLength(2);
      expect(new Set(rows.map((r) => r.thread)).size).toBe(2);
      for (const r of rows)
        expect(r.thread).toMatch(/^st:deleted-[0-9a-f]{12}$/);
    });

    it("frees the email: it can register again, as a new account", async () => {
      const first = await register(server, { displayName: "First" });
      expect((await deleteMe(first.token)).status).toBe(204);
      const again = await register(server, {
        email: first.email.toUpperCase(),
        displayName: "Second",
      });
      expect(again.account.id).not.toBe(first.account.id);
      expect(again.account.displayName).toBe("Second");
    });
  });

  describe("refusals", () => {
    it("needs the right password, and changes nothing without it", async () => {
      const alice = await register(server);
      for (const [body, status] of [
        [{ password: "not my password at all" }, 403],
        [{ password: "" }, 400],
        [{ password: 12345678 }, 400],
        [{}, 400],
        [{ password: PASSWORD, extra: 1 }, 400],
      ]) {
        const res = await deleteMe(alice.token, body);
        expect(res.status, JSON.stringify(body)).toBe(status);
      }
      const res = await deleteMe(alice.token, { password: "wrong password!" });
      expect(res.json).toEqual({
        error: "invalid_credentials",
        message: "Password is incorrect",
      });
      expect(
        (await server.api("GET", "/api/me", { cookie: alice.token })).status,
      ).toBe(200);
    });

    it("refuses a missing or foreign Origin and a non-JSON body (CSRF)", async () => {
      const alice = await register(server);
      for (const origin of [null, "https://evil.example", "null"]) {
        const res = await deleteMe(alice.token, undefined, {
          body: { password: PASSWORD },
          headers: { Origin: origin },
        });
        expect(res.status, String(origin)).toBe(403);
        expect(res.json.error).toBe("forbidden_origin");
      }
      const form = await deleteMe(alice.token, undefined, {
        raw: `password=${encodeURIComponent(PASSWORD)}`,
        headers: { "Content-Type": "application/x-www-form-urlencoded" },
      });
      expect(form.status).toBe(415);
      expect(
        (await server.api("GET", "/api/me", { cookie: alice.token })).status,
      ).toBe(200);
    });

    it("needs a session", async () => {
      const r0 = await deleteMe(undefined);
      expect(r0.status).toBe(401);
      expect((await deleteMe("A".repeat(43))).status).toBe(401);
    });

    it("throttles password guesses per account", async () => {
      const alice = await register(server);
      const ip = randomIp();
      let last;
      for (let i = 0; i < 11; i++) {
        last = await deleteMe(
          alice.token,
          { password: `wrong guess ${i}` },
          {
            ip,
          },
        );
      }
      expect(last.status).toBe(429);
      // locked even with the right password, and nothing was deleted
      expect((await deleteMe(alice.token)).status).toBe(429);
      expect(
        (await server.api("GET", "/api/me", { cookie: alice.token })).status,
      ).toBe(200);
      server.clock.advance(60 * 60 * 1000);
      expect((await deleteMe(alice.token)).status).toBe(204);
    });
  });

  describe("live games", () => {
    it("removes the member and vacates their seat; the game carries on", async () => {
      const st = await join(
        "del1",
        "storyteller",
        (await register(server)).token,
      );
      const alice = await register(server, { displayName: "Alice" });
      const aliceLaptop = tokenOf(
        await server.api("POST", "/api/login", {
          body: { email: alice.email, password: PASSWORD },
          ip: randomIp(),
        }),
      );
      const bob = await register(server, { displayName: "Bob" });
      const alicePhone = await join("del1", "player", alice.token);
      const aliceOther = await join("del1", "player", aliceLaptop);
      const bobSocket = await join("del1", "player", bob.token);

      await command(st, { type: "addSeats", count: 2 });
      const { seats } = (
        await viewWhere(st, (v) => v.public.seats.length === 2)
      ).public;
      await command(alicePhone, { type: "claimSeat", seat: seats[0] });
      await command(bobSocket, { type: "claimSeat", seat: seats[1] });
      await viewWhere(
        st,
        (v) =>
          v.public.seatsById[seats[0]].occupant === alice.account.id &&
          v.public.seatsById[seats[1]].occupant === bob.account.id,
      );

      expect((await deleteMe(alice.token)).status).toBe(204);

      // both of Alice's devices are told, and closed with 4006
      for (const socket of [alicePhone, aliceOther]) {
        expect(await socket.next((m) => m.t === "error")).toEqual({
          t: "error",
          code: "account_deleted",
          message: "Account deleted",
        });
        expect(await socket.closed).toEqual({
          code: 4006,
          reason: "Account deleted",
        });
      }
      // the storyteller and Bob see her gone and her seat empty
      for (const client of [st, bobSocket]) {
        const view = await viewWhere(
          client,
          (v) => !v.members.some((m) => m.id === alice.account.id),
        );
        expect(view.public.seatsById[seats[0]].occupant ?? null).toBeNull();
        expect(view.public.seatsById[seats[1]].occupant).toBe(bob.account.id);
      }
      // the game continues
      expect(st.isOpen && bobSocket.isOpen).toBe(true);
      await command(st, { type: "addSeats", count: 1 });
      await viewWhere(bobSocket, (v) => v.public.seats.length === 3);
      // nobody's view mentions her any more
      expect(
        JSON.stringify(st.view.members) + JSON.stringify(st.view.public.seats),
      ).not.toContain(alice.account.id);
    });

    it("removes the member from a stored game that isn't loaded", async () => {
      const stAccount = await register(server);
      const st = await join("del2", "storyteller", stAccount.token);
      const alice = await register(server, { displayName: "Alice" });
      const aliceSocket = await join("del2", "player", alice.token);
      await aliceSocket.close();
      await st.close();
      // a restart: nothing is loaded now
      await server.stop();
      server = await startAccountsServer(db, { clock: server.clock });
      const stored = async () =>
        (
          await db.pool.query(
            "SELECT state FROM live_sessions WHERE name = 'del2'",
          )
        ).rows[0].state.members;
      expect(Object.keys(await stored())).toContain(alice.account.id);

      expect((await deleteMe(alice.token)).status).toBe(204);
      await expect
        .poll(async () => Object.keys(await stored()))
        .not.toContain(alice.account.id);
      // the storyteller comes back to a game without her
      const back = await join("del2", "storyteller", stAccount.token);
      expect(back.view.members.map((m) => m.id)).toEqual([
        stAccount.account.id,
      ]);
    });

    it("removes the member from every live game, storyteller or not, and nobody else", async () => {
      const st = await join(
        "del3",
        "storyteller",
        (await register(server)).token,
      );
      const alice = await register(server);
      const bob = await register(server, { displayName: "Bob" });
      // a player in one game, and the storyteller of her own
      await join("del3", "player", alice.token);
      await join("del4", "storyteller", alice.token);
      const bob3 = await join("del3", "player", bob.token);
      const bob4 = await join("del4", "player", bob.token);
      expect((await deleteMe(alice.token)).status).toBe(204);

      const ids = (v) => v.members.map((m) => m.id);
      for (const client of [st, bob3, bob4]) {
        await viewWhere(
          client,
          (v) =>
            ids(v).includes(bob.account.id) &&
            !ids(v).includes(alice.account.id),
        );
        expect(client.isOpen).toBe(true);
      }
      expect(st.view.members.map((m) => m.id).sort()).toEqual(
        [st.me.id, bob.account.id].sort(),
      );
      // with its storyteller gone, Bob's game is still there for him
      bob4.send({ t: "ping" });
      expect(await bob4.next((m) => m.t === "pong")).toMatchObject({
        t: "pong",
      });
    });
  });
});

// #157: the server that deleted an account through the API has removed it
// from its games already; its own notification used to make it look the
// account up in every stored session a second time.
describeDb("account deleted notifications", () => {
  let db;
  let listener;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    listener?.close();
    await db?.drop();
  });

  it("carry the deleting server's origin, which skips its own", async () => {
    const heard = [];
    listener = await listenForAccountEvents(
      db.pool,
      {
        onDeleted: (deleted) => heard.push(deleted.id),
        onRevoked() {},
        origin: "this-server",
      },
      silentLogger,
    );
    const remove = async (email, origin) => {
      const { rows } = await db.pool.query(
        `INSERT INTO accounts (email, email_normalized, password_hash, display_name)
         VALUES ($1, $1, '$argon2id$x', 'X') RETURNING id`,
        [email],
      );
      const client = await db.pool.connect();
      try {
        await deleteAccount(
          client,
          { id: rows[0].id },
          origin ? { origin } : undefined,
        );
      } finally {
        client.release();
      }
      return rows[0].id;
    };
    await remove("ours@example.com", "this-server");
    const theirs = await remove("theirs@example.com", "another-server");
    const operator = await remove("operator@example.com");
    await expect.poll(() => heard).toEqual([theirs, operator]);
  });
});
