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
      const record = { state: state(), expiresAt: null, version: 1 };
      await store.set("game", record);
      expect(await store.get("game")).toEqual(record);
    });

    it("returns undefined for an unknown session", async () => {
      expect(await store.get("nope")).toBeUndefined();
    });

    it("returns copies, not the stored object", async () => {
      await store.set("game", { state: state(), expiresAt: null, version: 1 });
      const loaded = await store.get("game");
      loaded.state.public.phase.time = "night";
      expect((await store.get("game")).state.public.phase.time).toBe("day");
    });

    it("replaces a session with a newer version", async () => {
      await store.set("game", { state: state(), expiresAt: null, version: 1 });
      const next = { state: state("night"), expiresAt: null, version: 5 };
      await store.set("game", next);
      expect(await store.get("game")).toEqual(next);
    });

    it("rejects a stale write and keeps the newer state", async () => {
      const newer = { state: state("night"), expiresAt: null, version: 4 };
      await store.set("game", newer);
      for (const version of [3, 4]) {
        await expect(
          store.set("game", { state: state("day"), expiresAt: null, version }),
        ).rejects.toBeInstanceOf(VersionConflictError);
      }
      await expect(
        store.set("game", { state: state(), expiresAt: null, version: 1 }),
      ).rejects.toMatchObject({ code: "version_conflict", session: "game" });
      expect(await store.get("game")).toEqual(newer);
    });

    it("refuses a record without a positive integer version", async () => {
      for (const version of [undefined, 0, -1, 1.5]) {
        await expect(
          store.set("game", { state: state(), expiresAt: null, version }),
        ).rejects.toThrow(/version/);
      }
      expect(await store.get("game")).toBeUndefined();
    });

    it("keeps sessions apart", async () => {
      await store.set("one", {
        state: state("day"),
        expiresAt: null,
        version: 7,
      });
      await store.set("two", {
        state: state("night"),
        expiresAt: null,
        version: 1,
      });
      expect((await store.get("one")).state.public.phase.time).toBe("day");
      expect((await store.get("two")).state.public.phase.time).toBe("night");
    });

    it("deletes a session", async () => {
      await store.set("game", { state: state(), expiresAt: null, version: 2 });
      await store.delete("game");
      expect(await store.get("game")).toBeUndefined();
      // and a new one can start over at version 1
      await store.set("game", { state: state(), expiresAt: null, version: 1 });
      expect((await store.get("game")).version).toBe(1);
      await store.delete("missing"); // not an error
    });

    it("expires a session at expiresAt", async () => {
      const expiresAt = clock.t + 10 * MINUTE;
      await store.set("game", { state: state(), expiresAt, version: 1 });
      clock.t = expiresAt - 1;
      expect((await store.get("game")).expiresAt).toBe(expiresAt);
      clock.t = expiresAt;
      expect(await store.get("game")).toBeUndefined();
    });

    it("lets a new session replace an expired one whatever its version", async () => {
      await store.set("game", {
        state: state("night"),
        expiresAt: clock.t + MINUTE,
        version: 9,
      });
      clock.t += 2 * MINUTE;
      const fresh = { state: state("day"), expiresAt: null, version: 1 };
      await store.set("game", fresh);
      expect(await store.get("game")).toEqual(fresh);
    });

    it("lists sessions that haven't expired, by id", async () => {
      expect(await store.list()).toEqual([]);
      await store.set("bravo", { state: state(), expiresAt: null, version: 3 });
      await store.set("alpha", {
        state: state(),
        expiresAt: clock.t + 5 * MINUTE,
        version: 1,
      });
      await store.set("gone", {
        state: state(),
        expiresAt: clock.t + MINUTE,
        version: 1,
      });
      clock.t += 2 * MINUTE;
      expect(await store.list()).toEqual([
        { id: "alpha", version: 1, expiresAt: clock.t + 3 * MINUTE },
        { id: "bravo", version: 3, expiresAt: null },
      ]);
    });

    it("deletes expired sessions in a sweep", async () => {
      await store.set("live", { state: state(), expiresAt: null, version: 1 });
      await store.set("later", {
        state: state(),
        expiresAt: clock.t + 10 * MINUTE,
        version: 1,
      });
      await store.set("old1", {
        state: state(),
        expiresAt: clock.t + MINUTE,
        version: 1,
      });
      await store.set("old2", {
        state: state(),
        expiresAt: clock.t + 2 * MINUTE,
        version: 4,
      });
      clock.t += 5 * MINUTE;
      expect(await store.deleteExpired()).toBe(2);
      expect(await store.deleteExpired()).toBe(0);
      expect((await store.list()).map((s) => s.id)).toEqual(["later", "live"]);
    });

    it("clears expiry when a session is written with expiresAt null", async () => {
      await store.set("game", {
        state: state(),
        expiresAt: clock.t + MINUTE,
        version: 1,
      });
      await store.set("game", { state: state(), expiresAt: null, version: 2 });
      clock.t += 60 * MINUTE;
      expect((await store.get("game")).expiresAt).toBeNull();
    });
  });
}

contract("memory", async (now) => createMemoryStore({ now }));

describeDb("Postgres", () => {
  let db;
  beforeAll(async () => {
    db = await createTestDatabase();
  });
  afterAll(async () => {
    await db?.drop();
  });

  contract("Postgres", async (now) => {
    await db.pool.query("TRUNCATE live_sessions");
    return createPostgresStore(db.pool, { now });
  });

  it("stores the state as JSONB with its version", async () => {
    await db.pool.query("TRUNCATE live_sessions");
    const store = createPostgresStore(db.pool);
    await store.set("game", { state: state(), expiresAt: null, version: 2 });
    const { rows } = await db.pool.query(
      `SELECT jsonb_typeof(state) AS type, state #>> '{public,phase,time}' AS time,
              version, expires_at FROM live_sessions WHERE name = 'game'`,
    );
    expect(rows).toEqual([
      { type: "object", time: "day", version: 2, expires_at: null },
    ]);
  });

  it("gives a session that replaces an expired one a new id", async () => {
    await db.pool.query("TRUNCATE live_sessions");
    let t = Date.now();
    const store = createPostgresStore(db.pool, { now: () => t });
    await store.set("game", { state: state(), expiresAt: t + 1, version: 5 });
    const before = await db.pool.query("SELECT id FROM live_sessions");
    await store.set("game", { state: state(), expiresAt: null, version: 6 });
    const same = await db.pool.query("SELECT id FROM live_sessions");
    expect(same.rows[0].id).toBe(before.rows[0].id);
    await store.set("game", { state: state(), expiresAt: t + 1, version: 7 });
    t += 10;
    await store.set("game", { state: state(), expiresAt: null, version: 1 });
    const after = await db.pool.query("SELECT id FROM live_sessions");
    expect(after.rows[0].id).not.toBe(before.rows[0].id);
  });
});
