// @vitest-environment node
// Live sessions close by themselves when nobody at all has been connected
// for SESSION_TTL (10 minutes by default, #145). The server's clock is
// injected and each check is run by hand (server.sweepSessions()), so no
// test waits for real minutes.
import {
  afterAll,
  afterEach,
  beforeAll,
  describe,
  expect,
  it,
  vi,
} from "vitest";
import { createRequire } from "node:module";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { testAccounts } from "../helpers.js";
import { startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createMemoryStore } = require("../../../server/sessions.js");
const { createVoice } = require("../../../server/voice/index.js");

const SECOND = 1000;
const MINUTE = 60 * SECOND;
const TTL = 10 * MINUTE; // the default
const GRACE = 2 * MINUTE; // the default startup grace

/** Resolve once `check()` is truthy (the server handles a close async). */
async function until(check, what = "condition") {
  for (let i = 0; i < 200; i++) {
    const value = await check();
    if (value) return value;
    await new Promise((r) => setTimeout(r, 10));
  }
  throw new Error(`timed out waiting for ${what}`);
}

/** The error and close code a join gets. */
async function refusedJoin(srv, session, as, account) {
  const client = await srv.connect(session, account);
  client.send({ t: "join", as });
  const error = await client.next((m) => m.t !== "pong");
  const closed = await client.closed;
  return { error, code: closed.code };
}

const T0 = Date.UTC(2026, 11, 17, 19, 0);

function setup() {
  const clock = { t: T0 };
  const store = createMemoryStore({ now: () => clock.t });
  const accounts = testAccounts();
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
  /** The stored session once nobody is connected (emptySince is set). */
  const empty = (id = "game") =>
    until(async () => {
      const record = await store.get(id);
      return record?.emptySince != null && record;
    }, `${id} to be empty`);
  return { clock, store, accounts, servers, start, stop, empty };
}

describe("closing a session nobody is connected to", () => {
  let t;
  beforeAll(() => {
    t = setup();
  });
  afterEach(async () => {
    await Promise.all(t.servers.splice(0).map((s) => s.stop()));
  });

  it("stays open for 9:59 empty and closes at 10:00", async () => {
    t.clock.t = T0;
    const srv = await t.start();
    const st = await srv.join("game", "storyteller");
    await st.must({ type: "setPhase", time: "night" });
    t.clock.t = T0 + 3 * MINUTE; // past the startup grace
    await st.close();
    const { emptySince } = await t.empty();
    expect(emptySince).toBe(T0 + 3 * MINUTE);

    t.clock.t = emptySince + TTL - 1;
    await srv.server.sweepSessions();
    expect(await t.store.get("game")).toBeDefined();
    expect(await t.store.endedAt("game")).toBeUndefined();

    t.clock.t = emptySince + TTL;
    await srv.server.sweepSessions();
    expect(await t.store.get("game")).toBeUndefined();
    expect(await t.store.endedAt("game")).toBe(emptySince + TTL);

    // its id no longer works, for anyone: no new game under the name either
    for (const as of ["player", "spectator", "storyteller"]) {
      expect(await refusedJoin(srv, "game", as)).toEqual({
        error: {
          t: "error",
          code: "session_ended",
          message: "This session has ended.",
        },
        code: 4007,
      });
    }
    // the storyteller who ran it can't resume it
    expect(
      (await refusedJoin(srv, "game", "storyteller", st.member)).error.code,
    ).toBe("session_ended");
  });

  it("starts the 10 minutes again when anyone reconnects", async () => {
    await t.store.delete("again");
    t.clock.t = T0 + 3 * MINUTE;
    const srv = await t.start();
    // started at T0 + 3: the grace ends at T0 + 5
    const st = await srv.join("again", "storyteller");
    const spec = await srv.join("again", "spectator");
    await st.close();
    await spec.close();
    const first = (await t.empty("again")).emptySince;

    // a spectator is someone too
    t.clock.t = first + 9 * MINUTE;
    const back = await srv.join("again", "spectator", { account: spec.member });
    t.clock.t = first + 10 * MINUTE;
    await srv.server.sweepSessions();
    expect(await t.store.get("again")).toBeDefined();
    t.clock.t = first + 10 * MINUTE + 10 * SECOND;
    await back.close();
    const second = await until(async () => {
      const record = await t.store.get("again");
      return record.emptySince > first && record.emptySince;
    }, "a new emptySince");
    expect(second).toBe(first + 10 * MINUTE + 10 * SECOND);

    t.clock.t = second + TTL - 1;
    await srv.server.sweepSessions();
    expect(await t.store.get("again")).toBeDefined();
    t.clock.t = second + TTL;
    await srv.server.sweepSessions();
    expect(await t.store.get("again")).toBeUndefined();
  });

  it("doesn't close while a socket is open, even one that hasn't joined", async () => {
    t.clock.t = T0 + 3 * MINUTE;
    const srv = await t.start();
    const st = await srv.join("lurk", "storyteller");
    await st.close();
    const { emptySince } = await t.empty("lurk");
    const lurker = await srv.connect("lurk");
    t.clock.t = emptySince + 2 * TTL;
    await srv.server.sweepSessions();
    expect(await t.store.get("lurk")).toBeDefined();

    // they leave: 10 more minutes from then
    await lurker.close();
    await until(
      async () => (await t.store.get("lurk")).emptySince === t.clock.t,
      "the lurker's leaving to count",
    );
    t.clock.t += TTL - 1;
    await srv.server.sweepSessions();
    expect(await t.store.get("lurk")).toBeDefined();
    t.clock.t += 1;
    await srv.server.sweepSessions();
    expect(await t.store.get("lurk")).toBeUndefined();
  });

  it("keeps the session open across a restart in the middle of the 10 minutes", async () => {
    t.clock.t = T0;
    const first = await t.start();
    const st = await first.join("mid", "storyteller");
    await st.must({ type: "setPhase", time: "night" });
    t.clock.t = T0 + 3 * MINUTE;
    await t.stop(first); // the server's shutdown closes every socket
    const { emptySince } = await t.empty("mid");
    expect(emptySince).toBe(T0 + 3 * MINUTE);

    // back up 5 minutes into the window
    t.clock.t = emptySince + 5 * MINUTE;
    const second = await t.start();
    t.clock.t = emptySince + TTL - 1;
    await second.server.sweepSessions();
    expect(await t.store.get("mid")).toBeDefined();
    // the storyteller comes back in time, and the game is intact
    const back = await second.join("mid", "storyteller", {
      account: st.member,
    });
    expect(back.view.public.phase.time).toBe("night");
    t.clock.t = emptySince + 2 * TTL;
    await second.server.sweepSessions();
    expect(await t.store.get("mid")).toBeDefined();

    // nobody comes back after the next restart: it closes at its deadline,
    // without anyone loading it
    await t.stop(second);
    const { emptySince: left } = await t.empty("mid");
    t.clock.t = left + 4 * MINUTE;
    const third = await t.start();
    t.clock.t = left + TTL - 1;
    await third.server.sweepSessions();
    expect(await t.store.get("mid")).toBeDefined();
    t.clock.t = left + TTL;
    await third.server.sweepSessions();
    expect(await t.store.get("mid")).toBeUndefined();
    expect(await t.store.endedAt("mid")).toBe(left + TTL);
  });

  it("never closes in the startup grace, however long the server was down", async () => {
    t.clock.t = T0;
    const first = await t.start();
    const st = await first.join("down", "storyteller");
    await t.stop(first);
    const { emptySince } = await t.empty("down");

    // down for half an hour: long past the 10 minutes
    const restart = emptySince + 30 * MINUTE;
    t.clock.t = restart;
    const second = await t.start();
    t.clock.t = restart + GRACE - 1;
    await second.server.sweepSessions();
    expect(await t.store.get("down")).toBeDefined();
    // a client reconnecting in the grace keeps it
    const back = await second.join("down", "storyteller", {
      account: st.member,
    });
    expect(back.me.kind).toBe("storyteller");
    t.clock.t = restart + GRACE;
    await second.server.sweepSessions();
    expect(await t.store.get("down")).toBeDefined();

    // without one, it closes as soon as the grace is over
    await t.stop(second);
    await t.empty("down");
    const again = t.clock.t + 30 * MINUTE;
    t.clock.t = again;
    const third = await t.start();
    t.clock.t = again + GRACE - 1;
    await third.server.sweepSessions();
    expect(await t.store.get("down")).toBeDefined();
    t.clock.t = again + GRACE;
    await third.server.sweepSessions();
    expect(await t.store.get("down")).toBeUndefined();
  });

  it("counts a session stored while someone was connected from the server's start", async () => {
    // a server that stopped without closing its sockets (a crash) leaves
    // emptySince null
    t.clock.t = T0;
    const first = await t.start();
    await first.join("crash", "storyteller");
    await t.stop(first);
    const record = await t.empty("crash");
    await t.store.set("crash", {
      ...record,
      emptySince: null,
      version: record.version + 1,
    });

    const restart = T0 + 60 * MINUTE;
    t.clock.t = restart;
    const second = await t.start();
    t.clock.t = restart + TTL - 1;
    await second.server.sweepSessions();
    expect(await t.store.get("crash")).toBeDefined();
    t.clock.t = restart + TTL;
    await second.server.sweepSessions();
    expect(await t.store.get("crash")).toBeUndefined();
  });

  it("reads the 10 minutes from SESSION_TTL", async () => {
    t.clock.t = T0 + 3 * MINUTE;
    const srv = await t.start({ sessionTtl: MINUTE });
    const st = await srv.join("short", "storyteller");
    t.clock.t += GRACE;
    await st.close();
    const { emptySince } = await t.empty("short");
    t.clock.t = emptySince + MINUTE;
    await srv.server.sweepSessions();
    expect(await t.store.get("short")).toBeUndefined();
  });

  it("lets a closed session's name be used again once it is forgotten", async () => {
    // the hourly sweep forgets names ended over endedSessionMemory ago
    t.clock.t = T0 + 3 * MINUTE;
    const srv = await t.start({ sweepInterval: 20 });
    const st = await srv.join("reuse", "storyteller");
    await st.close();
    const { emptySince } = await t.empty("reuse");
    t.clock.t = emptySince + TTL;
    await srv.server.sweepSessions();
    expect(await t.store.endedAt("reuse")).toBeDefined();
    t.clock.t += 7 * 24 * 60 * MINUTE + 1;
    await until(
      async () => (await t.store.endedAt("reuse")) === undefined,
      "the name to be forgotten",
    );
    const fresh = await srv.join("reuse", "storyteller");
    expect(fresh.view.public.phase.time).toBe("day");
  });
});

describe("closing a session with voice", () => {
  let t;
  let rooms;
  let srv;
  beforeAll(async () => {
    t = setup();
    rooms = {
      deleteRoom: vi.fn(async () => {}),
      removeParticipant: vi.fn(async () => {}),
      updateParticipant: vi.fn(async () => ({})),
      listRooms: vi.fn(async () => []),
      listParticipants: vi.fn(async () => []),
    };
    const voice = {
      url: "ws://livekit.test:7880",
      apiKey: "devkey",
      apiSecret: "a-secret-that-is-long-enough-for-hs256",
    };
    srv = await t.start({
      voice,
      voiceClient: createVoice({ ...voice, roomService: rooms }),
    });
  });
  afterAll(() => srv.stop());

  it("deletes its LiveKit room, and only when it closes", async () => {
    t.clock.t = T0 + 3 * MINUTE;
    const st = await srv.join("voiced", "storyteller");
    await st.close();
    const { emptySince } = await t.empty("voiced");
    t.clock.t = emptySince + TTL - 1;
    await srv.server.sweepSessions();
    expect(rooms.deleteRoom).not.toHaveBeenCalled();
    t.clock.t = emptySince + TTL;
    await srv.server.sweepSessions();
    await until(() => rooms.deleteRoom.mock.calls.length, "deleteRoom");
    expect(rooms.deleteRoom).toHaveBeenCalledWith("voiced");
    expect(rooms.deleteRoom).toHaveBeenCalledTimes(1);
  });
});

describeDb("closing a session on Postgres", () => {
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

  it("closes after a restart and keeps the game history", async () => {
    clock.t = T0;
    const first = await start();
    const st = await first.join("hist", "storyteller");
    await first.join("hist", "player");
    await st.must({ type: "endGame", winner: "good" });
    const [{ id }] = await until(
      () =>
        rows(
          `SELECT s.id FROM live_sessions s JOIN games g
              ON g.live_session_id = s.id WHERE s.name = 'hist'`,
        ).then((r) => r.length && r),
      "the game in history",
    );
    // the next game is under way when everyone leaves
    await st.must({ type: "resetGame" });
    clock.t = T0 + MINUTE;
    await first.stop();
    servers.splice(servers.indexOf(first), 1);
    const [stored] = await rows(
      "SELECT empty_since FROM live_sessions WHERE name = 'hist'",
    );
    expect(stored.empty_since.getTime()).toBe(T0 + MINUTE);

    clock.t = T0 + 5 * MINUTE;
    const second = await start();
    clock.t = T0 + MINUTE + TTL - 1;
    await second.server.sweepSessions();
    expect(
      await rows("SELECT 1 FROM live_sessions WHERE name = 'hist'"),
    ).toHaveLength(1);
    clock.t = T0 + MINUTE + TTL;
    await second.server.sweepSessions();

    expect(
      await rows("SELECT 1 FROM live_sessions WHERE name = 'hist'"),
    ).toEqual([]);
    expect(
      await rows("SELECT live_session_id, ended_at FROM ended_sessions"),
    ).toEqual([{ live_session_id: id, ended_at: new Date(T0 + MINUTE + TTL) }]);
    // the finished game stays; the one in progress records no result
    const games = await rows(
      "SELECT game_number, winner FROM games WHERE live_session_id = $1",
      [id],
    );
    expect(games).toEqual([{ game_number: 1, winner: "good" }]);

    // and its id no longer works, after another restart too
    const third = await start();
    expect((await refusedJoin(third, "hist", "player")).error.code).toBe(
      "session_ended",
    );
    expect(
      (await refusedJoin(third, "hist", "storyteller", st.member)).code,
    ).toBe(4007);
  });
});
