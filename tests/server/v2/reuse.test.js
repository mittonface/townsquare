// @vitest-environment node
// Hosting a name whose session has ended (#281): the storyteller's Host
// (`join` with `host`) starts a fresh game under it; any other join still
// says it ended; a live name is never taken over. Then the races between
// server tasks sharing the store: two hosts at once, a host and a sweep, a
// late write of the old game, a restart's grace. Clocks are injected and
// sweeps run by hand, so no test waits for real minutes.
import { afterAll, afterEach, beforeAll, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { silentLogger, testAccounts } from "../helpers.js";
import { startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createHub } = require("../../../server/v2.js");
const { createMemoryStore } = require("../../../server/sessions.js");

const MINUTE = 60 * 1000;
const TTL = 10 * MINUTE; // the default
const GRACE = 2 * MINUTE; // the default startup grace
const T0 = Date.UTC(2026, 11, 18, 19, 0);

/** Resolve once `check()` is truthy (the server handles a close async). */
async function until(check, what = "condition") {
  for (let i = 0; i < 200; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** A promise with its resolve exposed. */
function deferred() {
  let resolve;
  const promise = new Promise((r) => (resolve = r));
  return { promise, resolve };
}

/** Send a join; resolves to its first answer (a welcome or an error). */
async function answer(srv, session, as, { account, host, sandbox } = {}) {
  const client = await srv.connect(session, account);
  client.send({
    t: "join",
    as,
    ...(host ? { host: true } : {}),
    ...(sandbox ? { sandbox: true } : {}),
  });
  const reply = await client.next((m) => m.t !== "pong");
  return { reply, client };
}

/** A join that must be refused: its error and close codes. */
async function refused(srv, session, as, options) {
  const { reply, client } = await answer(srv, session, as, options);
  const { code } = await client.closed;
  return { error: reply.code, code };
}

describe("hosting a name whose session has ended", () => {
  const clock = { t: T0 };
  let store;
  let accounts;
  const servers = [];
  async function start(options = {}) {
    const srv = await startV2Server({
      store,
      accounts,
      now: () => clock.t,
      ...options,
    });
    servers.push(srv);
    return srv;
  }
  async function stop(srv) {
    servers.splice(servers.indexOf(srv), 1);
    await srv.stop();
  }
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });
  beforeAll(() => {
    store = createMemoryStore({ now: () => clock.t });
    accounts = testAccounts();
  });

  /** The stored session once nobody is connected (emptySince is set). */
  const empty = (id) =>
    until(async () => {
      const record = await store.get(id);
      return record?.emptySince != null && record;
    }, `${id} to be empty`);

  /**
   * Host `id` on `srv`, play a little, leave, and let it close: an ended
   * name. Resolves to the storyteller and the ended session's key.
   */
  async function endedGame(srv, id, { account, sandbox } = {}) {
    const st = await srv.join(id, "storyteller", {
      account,
      host: true,
      sandbox,
    });
    await st.must({ type: "addSeats", count: 3 });
    await st.must({ type: "setPhase", time: "night" });
    await st.close();
    const { emptySince, key } = await empty(id);
    clock.t = Math.max(clock.t, emptySince + TTL);
    await srv.server.sweepSessions();
    expect(await store.get(id)).toBeUndefined();
    expect(await store.endedAt(id)).toBe(clock.t);
    return { st, key };
  }

  it("starts a fresh game: nothing of the old one, and the name no longer ended", async () => {
    clock.t = T0;
    const srv = await start();
    const old = accounts.create("Old");
    const { key } = await endedGame(srv, "again", { account: old });

    // a stale link or a reload: still "this session has ended", for anyone
    // (the old storyteller too, without Host)
    for (const as of ["player", "spectator", "storyteller"]) {
      expect(await refused(srv, "again", as)).toEqual({
        error: "session_ended",
        code: 4007,
      });
    }
    expect(
      await refused(srv, "again", "storyteller", { account: old }),
    ).toEqual({ error: "session_ended", code: 4007 });
    // Host is only for storytellers: a player's is a malformed join
    const { reply } = await answer(srv, "again", "player", { host: true });
    expect(reply).toMatchObject({ t: "error", code: "bad_message" });
    expect(await store.endedAt("again")).toBeDefined();

    // Host: a new game under the name
    const st = await srv.join("again", "storyteller", {
      name: "New",
      host: true,
    });
    expect(st.me.kind).toBe("storyteller");
    expect(st.view.public.seats).toEqual([]);
    expect(st.view.public.phase.time).toBe("day");
    expect(st.view.members.map((m) => m.id)).toEqual([st.member.id]);
    expect(await store.endedAt("again")).toBeUndefined();
    const stored = await store.get("again");
    expect(stored.key).not.toBe(key);
    expect(stored.state.public.seats).toEqual([]);

    // and the name works for everyone again
    const player = await srv.join("again", "player", { name: "P" });
    expect(player.view.members).toHaveLength(2);
    // it's live: the old storyteller can't take it back
    expect(
      await refused(srv, "again", "storyteller", { account: old, host: true }),
    ).toEqual({ error: "not_storyteller", code: 4005 });
  });

  it("lets the storyteller who ran it host it again", async () => {
    clock.t = T0;
    const srv = await start();
    const st = accounts.create("Same");
    await endedGame(srv, "mine", { account: st });
    const back = await srv.join("mine", "storyteller", {
      account: st,
      host: true,
    });
    expect(back.view.public.seats).toEqual([]);
    expect(back.me.kind).toBe("storyteller");
  });

  it("never takes over a live name", async () => {
    clock.t = T0;
    const srv = await start();
    const st = await srv.join("live", "storyteller", { host: true });
    await st.must({ type: "addSeats", count: 2 });
    const before = await store.get("live");

    expect(
      await refused(srv, "live", "storyteller", { host: true, name: "Thief" }),
    ).toEqual({ error: "not_storyteller", code: 4005 });
    // its own storyteller's Host (another tab) resumes the same game
    const tab = await srv.join("live", "storyteller", {
      account: st.member,
      host: true,
    });
    expect(tab.view.public.seats).toHaveLength(2);
    await srv.server.idle();
    expect((await store.get("live")).key).toBe(before.key);
  });

  it("can't take a stored name in a restart's startup grace, however overdue", async () => {
    clock.t = T0;
    const first = await start();
    const st = await first.join("grace", "storyteller", { host: true });
    await st.must({ type: "addSeats", count: 2 });
    await stop(first);
    const { emptySince, key } = await empty("grace");

    // back long after the 10 minutes: nobody has reconnected yet
    clock.t = emptySince + 3 * TTL;
    const second = await start();
    await second.server.sweepSessions();
    expect(
      await refused(second, "grace", "storyteller", {
        host: true,
        name: "Other",
      }),
    ).toEqual({ error: "not_storyteller", code: 4005 });
    expect((await store.get("grace")).key).toBe(key);
    expect(await store.endedAt("grace")).toBeUndefined();

    // the refused socket counted as someone connected: its close starts
    // the 10 minutes again (as any socket's does)
    await until(
      async () => (await store.get("grace")).emptySince === clock.t,
      "the refused socket's close",
    );

    // once the grace and the 10 minutes are over it closes, and then the
    // name can be hosted
    clock.t += GRACE + TTL;
    await second.server.sweepSessions();
    expect(await store.endedAt("grace")).toBeDefined();
    const fresh = await second.join("grace", "storyteller", {
      name: "Other",
      host: true,
    });
    expect(fresh.view.public.seats).toEqual([]);
  });

  it("follows the sandbox allow-list for sandbox games", async () => {
    clock.t = T0;
    const owner = accounts.create("Owner");
    const srv = await start({ sandboxAccounts: [owner.id] });
    await endedGame(srv, "sbx", { account: owner, sandbox: true });

    // not allow-listed: refused, and the name stays ended
    expect(
      await refused(srv, "sbx", "storyteller", { host: true, sandbox: true }),
    ).toEqual({ error: "sandbox_not_allowed", code: 4009 });
    expect(await store.endedAt("sbx")).toBeDefined();

    // allow-listed: a fresh sandbox game
    const st = await srv.join("sbx", "storyteller", {
      account: owner,
      host: true,
      sandbox: true,
    });
    expect(st.view.public.sandbox).toBe(true);
    expect(st.view.public.seats).toEqual([]);

    // and a sandbox name that ended can be hosted as a plain game
    await st.close();
    await empty("sbx");
    clock.t += TTL;
    await srv.server.sweepSessions();
    expect(await store.endedAt("sbx")).toBeDefined();
    const plain = await srv.join("sbx", "storyteller", { host: true });
    expect(plain.view.public.sandbox).toBe(false);
  });
});

describe("hosting an ended name: races between server tasks", () => {
  let clock;
  let store;
  const hubs = [];
  let n = 0;

  /** A server task's hub on the shared store (or a wrapper of it). */
  function hub({ store: own = store, warnings = [] } = {}) {
    const h = createHub({
      store: own,
      sessionTtl: TTL,
      startupGrace: 0,
      now: () => clock.t,
      logger: {
        ...silentLogger,
        warn: (msg, fields) => warnings.push({ msg, ...fields }),
      },
      count: { outgoing() {}, applied() {}, rejected() {} },
    });
    hubs.push(h);
    return h;
  }
  afterEach(() => {
    for (const h of hubs.splice(0)) h.close();
  });
  function setup() {
    clock = { t: T0 };
    store = createMemoryStore({ now: () => clock.t });
  }

  function fakeSocket() {
    const ws = {
      readyState: 1,
      sent: [],
      send(text) {
        ws.sent.push(JSON.parse(text));
      },
      close(code) {
        ws.closedWith ??= code;
        ws.readyState = 3;
      },
    };
    return ws;
  }

  function connect(h, session, account) {
    const ws = fakeSocket();
    h.connection(ws, session, {
      account: { id: account, displayName: account },
      sessionKey: `key-${n++}`,
    });
    return ws;
  }

  /** Send a join; resolves once handled, to the socket. */
  async function join(h, session, as, account, { host } = {}) {
    const ws = connect(h, session, account);
    await h.message(
      ws,
      JSON.stringify({ t: "join", as, ...(host ? { host: true } : {}) }),
    );
    return ws;
  }

  function leave(h, ws) {
    ws.readyState = 3;
    h.disconnect(ws);
  }

  function command(h, ws, cmd) {
    const id = n++;
    h.message(ws, JSON.stringify({ t: "command", id, command: cmd }));
    return ws.sent.find((m) => m.t === "result" && m.id === id);
  }

  /** A name that ended: its session stored, then ended. */
  async function endedName(id) {
    const key = await store.create(id, {
      state: {},
      emptySince: clock.t,
      version: 3,
    });
    await store.end(id, { version: 3, at: clock.t, key });
    return key;
  }

  it("two tasks hosting an ended name at once: one game, the other refused", async () => {
    setup();
    await endedName("race");
    const a = hub();
    const b = hub();
    const alice = connect(a, "race", "alice");
    const bob = connect(b, "race", "bob");
    const host = JSON.stringify({ t: "join", as: "storyteller", host: true });
    await Promise.all([a.message(alice, host), b.message(bob, host)]);

    const answers = [alice.sent[0], bob.sent[0]];
    expect(answers.filter((m) => m.t === "welcome")).toHaveLength(1);
    expect(answers.filter((m) => m.code === "not_storyteller")).toHaveLength(1);
    const winner = alice.sent[0].t === "welcome" ? "alice" : "bob";
    await Promise.all(hubs.map((h) => h.flush()));
    const stored = await store.get("race");
    expect(Object.keys(stored.state.members)).toEqual([winner]);
    expect(await store.endedAt("race")).toBeUndefined();
  });

  it("two hosts at once on one task: one game, the other refused", async () => {
    setup();
    await endedName("pair");
    const a = hub();
    const [one, two] = await Promise.all([
      join(a, "pair", "storyteller", "alice", { host: true }),
      join(a, "pair", "storyteller", "bob", { host: true }),
    ]);
    expect(one.sent[0]).toMatchObject({ t: "welcome" });
    expect(two.sent[0]).toMatchObject({ code: "not_storyteller" });
    expect(a.size).toBe(1);
  });

  it("a sweep that listed the old game doesn't close the one hosted since", async () => {
    setup();
    const a = hub();
    // task b's sweep is slow to end what it listed
    const listed = deferred();
    const held = deferred();
    const slow = {
      ...store,
      async end(id, options) {
        listed.resolve();
        await held.promise;
        return store.end(id, options);
      },
    };
    const warnings = [];
    const b = hub({ store: slow, warnings });

    const st = await join(a, "swept", "storyteller", "old", { host: true });
    leave(a, st);
    await a.flush();
    const { key: old } = await store.get("swept");
    clock.t += TTL;
    // b lists it, due, and is about to end it
    const sweepB = b.sweepSessions();
    await listed.promise;
    // meanwhile a closes it, and someone hosts the name again
    await a.sweepSessions();
    expect(await store.endedAt("swept")).toBe(clock.t);
    const fresh = await join(a, "swept", "storyteller", "new", { host: true });
    expect(fresh.sent[0]).toMatchObject({ t: "welcome" });
    await a.flush();

    // b's end goes ahead: it must not close the new game
    held.resolve();
    await sweepB;
    const stored = await store.get("swept");
    expect(stored.key).not.toBe(old);
    expect(Object.keys(stored.state.members)).toEqual(["new"]);
    expect(await store.endedAt("swept")).toBeUndefined();
    expect(warnings.map((w) => w.msg)).toContain(
      "session not closed: written elsewhere",
    );
    // and it carries on
    expect(command(a, fresh, { type: "addSeats", count: 2 })).toMatchObject({
      ok: true,
    });
    await a.flush();
    expect((await store.get("swept")).state.public.seats).toHaveLength(2);
  });

  it("hosting while this task is closing the old game waits, then starts afresh", async () => {
    setup();
    const held = deferred();
    const slow = {
      ...store,
      async end(id, options) {
        await held.promise;
        return store.end(id, options);
      },
    };
    const a = hub({ store: slow });
    const st = await join(a, "closing", "storyteller", "old", { host: true });
    command(a, st, { type: "addSeats", count: 3 });
    leave(a, st);
    await a.flush();
    clock.t += TTL;
    const sweep = a.sweepSessions();
    const hosting = join(a, "closing", "storyteller", "new", { host: true });
    held.resolve();
    const [fresh] = await Promise.all([hosting, sweep]);
    expect(fresh.sent[0]).toMatchObject({ t: "welcome" });
    const view = fresh.sent.findLast((m) => m.t === "view").view;
    expect(view.public.seats).toEqual([]);
    expect(await store.endedAt("closing")).toBeUndefined();
  });

  it("a late write of the old game, from another task, doesn't replace the new one", async () => {
    setup();
    const warnings = [];
    const a = hub({ warnings });
    const b = hub();
    // a holds the game, its storyteller connected
    const st = await join(a, "late", "storyteller", "old", { host: true });
    await a.flush();
    const { key, version } = await store.get("late");
    // it ends elsewhere (as another task would), and is hosted again on b
    await store.end("late", { version, at: clock.t, key });
    const fresh = await join(b, "late", "storyteller", "new", { host: true });
    expect(fresh.sent[0]).toMatchObject({ t: "welcome" });
    await b.flush();

    // a's next write is refused, and not forced over the new game
    expect(command(a, st, { type: "addSeats", count: 4 })).toMatchObject({
      ok: true,
    });
    await a.flush();
    await new Promise((r) => setImmediate(r));
    await a.flush();
    const stored = await store.get("late");
    expect(Object.keys(stored.state.members)).toEqual(["new"]);
    expect(stored.state.public.seats).toEqual([]);
    expect(warnings.map((w) => w.msg)).toContain(
      "session ended elsewhere: hosted again",
    );
    // the name is the new game's: a's clients are told theirs has ended
    expect(st.sent.at(-1)).toMatchObject({ code: "session_ended" });
    expect(st.closedWith).toBe(4007);
    expect(a.size).toBe(0);
  });

  describe("a deploy's overlap (old and new task sharing the store)", () => {
    it("the old task's sweep doesn't end a game just hosted on the new one", async () => {
      setup();
      // the old task has been up longer than the TTL and its grace
      const old = hub();
      clock.t += TTL + 3 * MINUTE;
      const warnings = [];
      const next = hub({ warnings });
      const st = await join(next, "game", "storyteller", "alice", {
        host: true,
      });
      expect(st.sent[0]).toMatchObject({ t: "welcome" });
      await next.flush();
      // stored as connected to: someone is, on the new task
      expect((await store.get("game")).emptySince).toBeNull();

      await old.sweepSessions();
      expect(await store.endedAt("game")).toBeUndefined();
      expect(command(next, st, { type: "addSeats", count: 5 })).toMatchObject({
        ok: true,
      });
      await next.flush();
      expect((await store.get("game")).state.public.seats).toHaveLength(5);
      expect(warnings).toEqual([]);
    });

    it("still ends a game stored as connected to that nobody has written for the TTL", async () => {
      // a server that died with its clients connected, long ago
      setup();
      const key = await store.create("stale", {
        state: {},
        emptySince: null,
        version: 1,
      });
      const old = hub();
      clock.t += TTL - 1;
      await old.sweepSessions();
      expect(await store.endedAt("stale")).toBeUndefined();
      clock.t += 1;
      await old.sweepSessions();
      expect(await store.endedAt("stale")).toBe(clock.t);
      expect(await store.get("stale")).toBeUndefined();
      expect(key).toEqual(expect.any(String));
    });

    it("a game ended under the task holding it is stored again, with its clients kept", async () => {
      setup();
      const warnings = [];
      const a = hub({ warnings });
      const st = await join(a, "kept", "storyteller", "alice", { host: true });
      await a.flush();
      const { key, version } = await store.get("kept");
      // another task (an old version, say) ends it under a's clients
      await store.end("kept", { version, at: clock.t, key });

      // a's next write finds it gone: it stores the game again
      expect(command(a, st, { type: "addSeats", count: 3 })).toMatchObject({
        ok: true,
      });
      await until(() => store.get("kept"), "the game to be stored again");
      await a.flush();
      const stored = await store.get("kept");
      expect(stored.key).not.toBe(key);
      expect(stored.state.public.seats).toHaveLength(3);
      expect(Object.keys(stored.state.members)).toEqual(["alice"]);
      expect(await store.endedAt("kept")).toBeUndefined();
      expect(warnings.map((w) => w.msg)).toContain(
        "session ended elsewhere: stored again",
      );
      // and it carries on under the new key, players joining it too
      expect(command(a, st, { type: "addSeats", count: 1 })).toMatchObject({
        ok: true,
      });
      const bob = await join(a, "kept", "player", "bob");
      expect(bob.sent[0]).toMatchObject({ t: "welcome" });
      await a.flush();
      const after = await store.get("kept");
      expect(after.key).toBe(stored.key);
      expect(after.state.public.seats).toHaveLength(4);
      expect(Object.keys(after.state.members).sort()).toEqual(["alice", "bob"]);
      expect(st.closedWith).toBeUndefined();
    });
  });
});

describeDb("hosting an ended name on Postgres", () => {
  let db;
  const clock = { t: T0 };
  const accounts = testAccounts();
  const servers = [];
  async function start() {
    const srv = await startV2Server({
      databaseUrl: db.url,
      accounts,
      now: () => clock.t,
    });
    servers.push(srv);
    return srv;
  }
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterEach(async () => {
    await Promise.all(servers.splice(0).map((s) => s.stop()));
  });
  afterAll(async () => {
    await db?.drop();
  });
  const rows = async (sql, params) => (await db.pool.query(sql, params)).rows;

  /** Host `id`, finish a game, leave, and let it close. Resolves to its row id. */
  async function endedGame(srv, id) {
    const st = await srv.join(id, "storyteller", { host: true });
    const player = await srv.join(id, "player");
    await st.must({ type: "endGame", winner: "good" });
    const [{ liveId }] = await until(
      () =>
        rows(
          `SELECT s.id AS "liveId" FROM live_sessions s JOIN games g
              ON g.live_session_id = s.id WHERE s.name = $1`,
          [id],
        ).then((r) => r.length && r),
      "the game in history",
    );
    await st.close();
    await player.close();
    const [{ empty }] = await until(
      () =>
        rows(
          `SELECT empty_since AS empty FROM live_sessions
            WHERE name = $1 AND empty_since IS NOT NULL`,
          [id],
        ).then((r) => r.length && r),
      "the session to be empty",
    );
    clock.t = Math.max(clock.t, empty.getTime() + TTL);
    await srv.server.sweepSessions();
    expect(
      await rows("SELECT live_session_id FROM ended_sessions WHERE name = $1", [
        id,
      ]),
    ).toEqual([{ live_session_id: liveId }]);
    return liveId;
  }

  it("starts a new live session, and the old game's history keeps the old id", async () => {
    clock.t = T0;
    const srv = await start();
    const old = await endedGame(srv, "hist");

    const st = await srv.join("hist", "storyteller", { host: true });
    expect(st.view.public.seats).toEqual([]);
    const player = await srv.join("hist", "player");
    expect(player.me.kind).toBe("player");
    await srv.server.idle();

    const [live] = await rows(
      "SELECT id, version FROM live_sessions WHERE name = 'hist'",
    );
    expect(live.id).not.toBe(old);
    expect(
      await rows("SELECT * FROM ended_sessions WHERE name = 'hist'"),
    ).toEqual([]);
    expect(
      await rows("SELECT live_session_id, winner FROM games ORDER BY ended_at"),
    ).toEqual([{ live_session_id: old, winner: "good" }]);

    // the new game's history is its own
    await st.must({ type: "endGame", winner: "evil" });
    await until(
      () =>
        rows("SELECT 1 FROM games WHERE live_session_id = $1", [live.id]).then(
          (r) => r.length,
        ),
      "the new game in history",
    );
    expect(
      await rows(
        "SELECT game_number, winner FROM games WHERE live_session_id = $1",
        [old],
      ),
    ).toEqual([{ game_number: 1, winner: "good" }]);
  });

  it("a task still holding the old game records its history under the old id", async () => {
    clock.t = T0;
    const a = await start();
    const b = await start();
    const oldSt = await a.join("leak", "storyteller", { host: true });
    await a.server.idle();
    const [{ id: oldKey }] = await rows(
      "SELECT id FROM live_sessions WHERE name = 'leak'",
    );
    // ended elsewhere (another task's sweep) while a still holds it, and
    // hosted again on b
    await rows(
      `WITH gone AS (DELETE FROM live_sessions WHERE name = 'leak'
                     RETURNING name, id)
       INSERT INTO ended_sessions (name, live_session_id, ended_at)
       SELECT name, id, now() FROM gone`,
    );
    const newSt = await b.join("leak", "storyteller", { host: true });
    await b.server.idle();
    const [{ id: newKey }] = await rows(
      "SELECT id FROM live_sessions WHERE name = 'leak'",
    );
    expect(newKey).not.toBe(oldKey);

    // both finish a game, and say something first
    for (const [srv, st] of [
      [a, oldSt],
      [b, newSt],
    ]) {
      await st.must({ type: "sendMessage", channel: "public", text: "gg" });
      await st.must({
        type: "endGame",
        winner: st === oldSt ? "evil" : "good",
      });
      await srv.server.idle();
    }
    expect(
      await rows(
        `SELECT live_session_id, game_number, winner FROM games
          WHERE live_session_id IN ($1, $2) ORDER BY winner`,
        [oldKey, newKey],
      ),
    ).toEqual([
      { live_session_id: oldKey, game_number: 1, winner: "evil" },
      { live_session_id: newKey, game_number: 1, winner: "good" },
    ]);
    expect(
      await rows(
        `SELECT live_session_id, ordinal FROM game_messages
          WHERE live_session_id IN ($1, $2) ORDER BY live_session_id`,
        [oldKey, newKey],
      ),
    ).toEqual(
      [
        { live_session_id: oldKey, ordinal: 1 },
        { live_session_id: newKey, ordinal: 1 },
      ].sort((x, y) => (x.live_session_id < y.live_session_id ? -1 : 1)),
    );
    // the name is the new game's: a's storyteller is told theirs has ended
    expect((await oldSt.closed).code).toBe(4007);
    expect(
      await rows("SELECT id FROM live_sessions WHERE name = 'leak'"),
    ).toEqual([{ id: newKey }]);
  });

  it("two server tasks hosting it at once make one game", async () => {
    clock.t = T0;
    const one = await start();
    const two = await start();
    await endedGame(one, "twice");
    const [a, b] = await Promise.all([
      answer(one, "twice", "storyteller", { host: true }),
      answer(two, "twice", "storyteller", { host: true }),
    ]);
    const replies = [a.reply, b.reply];
    expect(replies.filter((m) => m.t === "welcome")).toHaveLength(1);
    expect(replies.filter((m) => m.code === "not_storyteller")).toHaveLength(1);
    expect(
      await rows(
        "SELECT count(*)::int AS n FROM live_sessions WHERE name = $1",
        ["twice"],
      ),
    ).toEqual([{ n: 1 }]);
    expect(
      await rows("SELECT * FROM ended_sessions WHERE name = 'twice'"),
    ).toEqual([]);
  });
});
