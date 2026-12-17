// The SessionStore contract (server/sessions.js), run against both stores:
// in memory, and Postgres when TEST_DATABASE_URL is set.
import { createRequire } from "node:module";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "./db/helpers.js";

const require = createRequire(import.meta.url);
const {
  createMemoryStore,
  VersionConflictError,
} = require("../../server/sessions.js");
const { createPostgresStore } = require("../../server/db/sessions.js");

const MINUTE = 60 * 1000;

/** An engine-like state: nested objects, arrays, unicode, nulls. */
function state(phase = "day", extra = {}) {
  return {
    version: 3,
    members: { a: { id: "a", name: "Zoë ☾", kind: "storyteller" } },
    public: { phase: { time: phase, number: 2 }, seats: [{ id: "s1" }] },
    grimoire: { roles: {}, voteHistory: [] },
    nothing: null,
    ...extra,
  };
}

function contract(name, setup) {
  describe(`${name} SessionStore contract`, () => {
    let clock;
    let store;
    beforeEach(async () => {
      clock = { t: Date.UTC(2026, 11, 16, 12) };
      store = await setup(() => clock.t);
    });

    it("loads what it saved", async () => {
      const record = { state: state(), emptySince: null, version: 1 };
      await store.set("game", record);
      expect(await store.get("game")).toEqual(record);
    });

    it("returns undefined for an unknown session", async () => {
      expect(await store.get("nope")).toBeUndefined();
    });

    it("returns copies, not the stored object", async () => {
      await store.set("game", { state: state(), emptySince: null, version: 1 });
      const loaded = await store.get("game");
      loaded.state.public.phase.time = "night";
      expect((await store.get("game")).state.public.phase.time).toBe("day");
    });

    it("replaces a session with a newer version", async () => {
      await store.set("game", { state: state(), emptySince: null, version: 1 });
      const next = { state: state("night"), emptySince: null, version: 5 };
      await store.set("game", next);
      expect(await store.get("game")).toEqual(next);
    });

    it("rejects a stale write and keeps the newer state", async () => {
      const newer = { state: state("night"), emptySince: null, version: 4 };
      await store.set("game", newer);
      for (const version of [3, 4]) {
        await expect(
          store.set("game", { state: state("day"), emptySince: null, version }),
        ).rejects.toBeInstanceOf(VersionConflictError);
      }
      await expect(
        store.set("game", { state: state(), emptySince: null, version: 1 }),
      ).rejects.toMatchObject({ code: "version_conflict", session: "game" });
      expect(await store.get("game")).toEqual(newer);
    });

    it("refuses a record without a positive integer version", async () => {
      for (const version of [undefined, 0, -1, 1.5]) {
        await expect(
          store.set("game", { state: state(), emptySince: null, version }),
        ).rejects.toThrow(/version/);
      }
      expect(await store.get("game")).toBeUndefined();
    });

    it("keeps sessions apart", async () => {
      await store.set("one", {
        state: state("day"),
        emptySince: null,
        version: 7,
      });
      await store.set("two", {
        state: state("night"),
        emptySince: null,
        version: 1,
      });
      expect((await store.get("one")).state.public.phase.time).toBe("day");
      expect((await store.get("two")).state.public.phase.time).toBe("night");
    });

    it("deletes a session", async () => {
      await store.set("game", { state: state(), emptySince: null, version: 2 });
      await store.delete("game");
      expect(await store.get("game")).toBeUndefined();
      // and a new one can start over at version 1
      await store.set("game", { state: state(), emptySince: null, version: 1 });
      expect((await store.get("game")).version).toBe(1);
      await store.delete("missing"); // not an error
    });

    it("keeps a session whatever its emptySince: the hub closes it", async () => {
      const record = { state: state(), emptySince: clock.t, version: 1 };
      await store.set("game", record);
      clock.t += 365 * 24 * 60 * MINUTE;
      expect(await store.get("game")).toEqual(record);
      expect(await store.list()).toEqual([
        { id: "game", version: 1, emptySince: record.emptySince },
      ]);
    });

    it("lists every session, by id", async () => {
      expect(await store.list()).toEqual([]);
      await store.set("bravo", {
        state: state(),
        emptySince: null,
        version: 3,
      });
      await store.set("alpha", {
        state: state(),
        emptySince: clock.t - 5 * MINUTE,
        version: 1,
      });
      expect(await store.list()).toEqual([
        { id: "alpha", version: 1, emptySince: clock.t - 5 * MINUTE },
        { id: "bravo", version: 3, emptySince: null },
      ]);
    });

    it("clears emptySince when a session is written with null", async () => {
      await store.set("game", {
        state: state(),
        emptySince: clock.t,
        version: 1,
      });
      await store.set("game", { state: state(), emptySince: null, version: 2 });
      expect((await store.get("game")).emptySince).toBeNull();
    });

    it("ends a session: removed, and its name remembered as ended", async () => {
      await store.set("game", {
        state: state(),
        emptySince: clock.t,
        version: 4,
      });
      await store.set("other", {
        state: state(),
        emptySince: null,
        version: 1,
      });
      expect(await store.endedAt("game")).toBeUndefined();
      expect(await store.end("game", { version: 4, at: clock.t })).toBe(true);
      expect(await store.get("game")).toBeUndefined();
      expect(await store.endedAt("game")).toBe(clock.t);
      expect((await store.list()).map((s) => s.id)).toEqual(["other"]);
      expect(await store.endedAt("other")).toBeUndefined();
    });

    it("doesn't end a session written since the version it was given", async () => {
      await store.set("game", {
        state: state(),
        emptySince: clock.t,
        version: 5,
      });
      expect(await store.end("game", { version: 4, at: clock.t })).toBe(false);
      expect((await store.get("game")).version).toBe(5);
      expect(await store.endedAt("game")).toBeUndefined();
      // nor one that isn't stored
      expect(await store.end("missing", { version: 9, at: clock.t })).toBe(
        false,
      );
      expect(await store.endedAt("missing")).toBeUndefined();
    });

    it("forgets ended names older than a time, so they can be used again", async () => {
      for (const [id, at] of [
        ["old", clock.t - 10 * MINUTE],
        ["new", clock.t],
      ]) {
        await store.set(id, { state: state(), emptySince: at, version: 1 });
        await store.end(id, { version: 1, at });
      }
      expect(await store.forgetEnded(clock.t - MINUTE)).toBe(1);
      expect(await store.forgetEnded(clock.t - MINUTE)).toBe(0);
      expect(await store.endedAt("old")).toBeUndefined();
      expect(await store.endedAt("new")).toBe(clock.t);
      // a forgotten name starts afresh
      await store.set("old", { state: state(), emptySince: null, version: 1 });
      expect((await store.get("old")).version).toBe(1);
    });
  });
}

contract("memory", async () => createMemoryStore());

describeDb("Postgres", () => {
  let db;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  contract("Postgres", async (now) => {
    await db.pool.query("TRUNCATE live_sessions, ended_sessions");
    return createPostgresStore(db.pool, { now });
  });

  it("stores the state as JSONB with its version", async () => {
    await db.pool.query("TRUNCATE live_sessions");
    const store = createPostgresStore(db.pool);
    await store.set("game", { state: state(), emptySince: null, version: 2 });
    const { rows } = await db.pool.query(
      `SELECT jsonb_typeof(state) AS type, state #>> '{public,phase,time}' AS time,
              version, empty_since FROM live_sessions WHERE name = 'game'`,
    );
    expect(rows).toEqual([
      { type: "object", time: "day", version: 2, empty_since: null },
    ]);
  });

  it("gives a session started again under a forgotten name a new id", async () => {
    await db.pool.query("TRUNCATE live_sessions, ended_sessions");
    const t = Date.now();
    const store = createPostgresStore(db.pool, { now: () => t });
    await store.set("game", { state: state(), emptySince: t, version: 5 });
    const before = await db.pool.query("SELECT id FROM live_sessions");
    await store.end("game", { version: 5, at: t });
    const ended = await db.pool.query(
      "SELECT live_session_id FROM ended_sessions WHERE name = 'game'",
    );
    expect(ended.rows[0].live_session_id).toBe(before.rows[0].id);
    await store.forgetEnded(t + 1);
    await store.set("game", { state: state(), emptySince: null, version: 1 });
    const after = await db.pool.query("SELECT id FROM live_sessions");
    expect(after.rows[0].id).not.toBe(before.rows[0].id);
  });
});
