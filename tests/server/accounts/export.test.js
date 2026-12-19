// @vitest-environment node
// GET /api/me/export (ADR 0002 section 7, phase 6) on a real Postgres: the
// shape of the download, and that no secret or other player's private data
// is in it. History is seeded directly (tests/server/accounts/history.js).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { seedGame, seedMessage } from "./history.js";
import {
  PASSWORD,
  randomIp,
  register,
  sha256,
  startAccountsServer,
  tokenOf,
} from "./helpers.js";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/;
const ISO = /^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/;

/** Replace ids and times that change between runs, for the snapshot. */
function normalise(value, known) {
  if (Array.isArray(value)) return value.map((v) => normalise(v, known));
  if (value && typeof value === "object") {
    return Object.fromEntries(
      Object.entries(value).map(([k, v]) => [k, normalise(v, known)]),
    );
  }
  if (typeof value === "string") {
    if (known.has(value)) return known.get(value);
    if (UUID.test(value)) return "<uuid>";
    if (ISO.test(value) && !value.startsWith("2026-01-01T")) return "<now>";
  }
  return value;
}

describeDb("GET /api/me/export", () => {
  let db;
  let server;
  let alice;
  let aliceLogin;
  let bob;
  let carol;
  let exported;

  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db);
    alice = await register(server, { displayName: "Alice" });
    // a second device, with a user agent
    aliceLogin = tokenOf(
      await server.api("POST", "/api/login", {
        body: { email: alice.email, password: PASSWORD },
        ip: randomIp(),
        headers: { "User-Agent": "Alice's phone" },
      }),
    );
    bob = await register(server, {
      displayName: "Bob",
      password: "bobs very own secret passphrase",
    });
    await server.api("POST", "/api/login", {
      body: { email: bob.email, password: bob.password },
      ip: randomIp(),
      headers: { "User-Agent": "BobsSecretBrowser/1.0" },
    });
    carol = await register(server, { displayName: "Carol" });
    // pronouns (#307), which are exported
    await server.api("PATCH", "/api/me", {
      body: { pronouns: "she/her" },
      cookie: alice.token,
    });
    // a notebook key, which must never be exported
    await db.pool.query(
      `UPDATE accounts SET notebook_key = '\\xdeadbeefcafe0123',
         notebook_salt = '\\x0102030405060708' WHERE id = $1`,
      [alice.account.id],
    );

    // game 1: Alice (a drunk who thought she was the Chef), Bob (the Lleech,
    // evil), Carol storytelling, and a deleted account
    await seedGame(db.pool, {
      winner: "good",
      participants: [
        {
          accountId: alice.account.id,
          name: "Alice",
          seatIndex: 0,
          character: "drunk",
          told: "chef",
          alignment: "good",
          isDead: false,
          result: "win",
        },
        {
          accountId: bob.account.id,
          name: "Bob",
          seatIndex: 1,
          character: "lleech",
          told: "vigormortis",
          alignment: "evil",
          isDead: true,
          result: "loss",
        },
        { accountId: carol.account.id, name: "Carol", kind: "storyteller" },
        {
          accountId: null,
          name: "Deleted player",
          seatIndex: 2,
          character: "mayor",
          told: "mayor",
          alignment: "good",
          isDead: false,
          result: "win",
        },
      ],
      votes: [
        // Alice nominates Bob, an open vote: everyone saw the hands
        {
          nominator: 0,
          nominee: 1,
          ballots: [
            [0, 1],
            [3, 1],
          ],
          majority: 2,
        },
        // Bob nominates the deleted player, a secret vote Alice voted in:
        // only her own ballot
        {
          nominator: 1,
          nominee: 3,
          ballots: [
            [0, 1],
            [1, 2],
          ],
          secret: true,
          day: 2,
        },
        // Bob nominates the deleted player, Alice not involved: left out
        { nominator: 1, nominee: 3, ballots: [[1, 1]], day: 2 },
      ],
    });
    // game 2: without Alice, left out entirely
    await seedGame(db.pool, {
      winner: "evil",
      scriptName: "BobAndCarolOnly",
      participants: [
        { accountId: bob.account.id, name: "Bob", seatIndex: 0 },
        { accountId: carol.account.id, name: "Carol", kind: "storyteller" },
      ],
    });

    // chat (#112): Alice's public message, her DM to Bob (removed by Carol),
    // and Bob's reply, which isn't hers to export
    const live = "00000000-0000-4000-8000-000000000001";
    const dm = [alice.account.id, bob.account.id].sort();
    await seedMessage(db.pool, {
      liveSessionId: live,
      thread: "public",
      ordinal: 1,
      channel: "public",
      senderId: alice.account.id,
      senderName: "Alice",
      text: "good morning <b>town</b>",
    });
    await seedMessage(db.pool, {
      liveSessionId: live,
      thread: `dm:${dm[0]}:${dm[1]}`,
      ordinal: 1,
      channel: "neighbour",
      senderId: alice.account.id,
      senderName: "Alice",
      text: "I am the chef",
      sentAt: new Date("2026-01-01T19:05:00Z"),
      removedAt: new Date("2026-01-01T19:06:00Z"),
      removedBy: carol.account.id,
    });
    await seedMessage(db.pool, {
      liveSessionId: live,
      thread: `dm:${dm[0]}:${dm[1]}`,
      ordinal: 2,
      channel: "neighbour",
      senderId: bob.account.id,
      senderName: "Bob",
      text: "BobsPrivateReply",
      sentAt: new Date("2026-01-01T19:07:00Z"),
    });

    exported = await server.api("GET", "/api/me/export", {
      cookie: alice.token,
    });
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });

  it("is a JSON download", () => {
    expect(exported.status).toBe(200);
    expect(exported.headers["content-type"]).toBe(
      "application/json; charset=utf-8",
    );
    expect(exported.headers["content-disposition"]).toBe(
      'attachment; filename="townsquare-account-data.json"',
    );
    expect(exported.headers["cache-control"]).toBe("no-store");
  });

  it("has the account, its sessions and its games (snapshot)", () => {
    const known = new Map([
      [alice.account.id, "<alice id>"],
      [alice.email, "<alice email>"],
    ]);
    expect(normalise(exported.json, known)).toMatchSnapshot();
  });

  it("has the chat messages Alice sent, removed ones included, and nobody else's", () => {
    expect(exported.json.chatMessages).toEqual([
      {
        gameNumber: 1,
        channel: "public",
        name: "Alice",
        kind: "player",
        text: "good morning <b>town</b>",
        phase: { time: "day", number: 1 },
        sentAt: "2026-01-01T19:00:00.000Z",
        removedAt: null,
      },
      {
        gameNumber: 1,
        channel: "neighbour",
        name: "Alice",
        kind: "player",
        text: "I am the chef",
        phase: { time: "day", number: 1 },
        sentAt: "2026-01-01T19:05:00.000Z",
        removedAt: "2026-01-01T19:06:00.000Z",
      },
    ]);
    expect(exported.text).not.toContain("BobsPrivateReply");
    expect(exported.text).not.toContain("dm:");
  });

  it("marks the session that asked, and lists only Alice's sessions", () => {
    const { sessions } = exported.json;
    expect(sessions).toHaveLength(2);
    expect(sessions.filter((s) => s.current)).toHaveLength(1);
    expect(sessions.map((s) => s.userAgent)).toContain("Alice's phone");
  });

  it("contains no secret and no other player's private data", async () => {
    const text = exported.text;
    const { rows } = await db.pool.query(
      `SELECT id, password_hash, notebook_key, notebook_salt FROM accounts`,
    );
    const { rows: sessions } = await db.pool.query(
      "SELECT token_hash FROM auth_sessions",
    );
    const secrets = [
      // passwords, hashes and session tokens, in every encoding we use
      PASSWORD,
      bob.password,
      ...rows.map((r) => r.password_hash),
      ...rows.flatMap((r) => r.password_hash.split("$").slice(-2)),
      alice.token,
      aliceLogin,
      bob.token,
      ...[alice.token, aliceLogin].flatMap((t) => [
        sha256(t).toString("hex"),
        sha256(t).toString("base64"),
      ]),
      ...sessions.flatMap((s) => [
        s.token_hash.toString("hex"),
        s.token_hash.toString("base64"),
      ]),
      "deadbeefcafe0123",
      "3q2+7sr+ASM=",
      "0102030405060708",
      // other accounts
      bob.account.id,
      carol.account.id,
      bob.email,
      carol.email,
      "BobsSecretBrowser",
      // other players' characters, what they were told, alignments, results
      "lleech",
      "vigormortis",
      "mayor",
      "evil",
      "loss",
      // games Alice wasn't in
      "BobAndCarolOnly",
    ];
    for (const secret of secrets) {
      expect(secret.length, secret).toBeGreaterThan(3);
      expect(text, `export contains ${secret}`).not.toContain(secret);
    }
    // and no field that names one
    for (const key of [
      "password",
      "passwordHash",
      "password_hash",
      "token",
      "tokenHash",
      "token_hash",
      "notebookKey",
      "notebook_key",
      "accountId",
      "account_id",
    ]) {
      expect(text).not.toContain(`"${key}"`);
    }
  });

  it("needs a session: 401 without one or with a bad one", async () => {
    expect((await server.api("GET", "/api/me/export")).status).toBe(401);
    expect(
      (await server.api("GET", "/api/me/export", { cookie: "A".repeat(43) }))
        .status,
    ).toBe(401);
  });

  it("is GET only", async () => {
    const res = await server.api("POST", "/api/me/export", {
      cookie: alice.token,
      body: {},
    });
    expect(res.status).toBe(405);
  });

  describe("an account with no history", () => {
    it("exports empty lists", async () => {
      const dan = await register(server, { displayName: "Dan" });
      const res = await server.api("GET", "/api/me/export", {
        cookie: dan.token,
      });
      expect(res.status).toBe(200);
      expect(res.json.games).toEqual([]);
      expect(res.json.account.displayName).toBe("Dan");
      expect(res.json.account.pronouns).toBe("");
      expect(res.json.sessions).toHaveLength(1);
    });
  });
});
