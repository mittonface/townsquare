// A session survives a server restart when sessions are kept in Postgres
// (createServer({ databaseUrl }), ADR 0002 phase 1).
import { afterAll, afterEach, beforeAll, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { testAccounts } from "../helpers.js";
import { seatedGame, startV2Server } from "./helpers";

describeDb("restarting on Postgres", () => {
  let db;
  const servers = [];
  // the same accounts on both servers, as with one accounts database
  const accounts = testAccounts();
  async function start(options) {
    const srv = await startV2Server({
      databaseUrl: db.url,
      accounts,
      ...options,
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

  it("resumes a session on a new server with its state intact", async () => {
    const first = await start();
    const { st, a, b, seats } = await seatedGame(first, "game");
    await st.must({ type: "tellPlayer", member: a.member.id, roleId: "imp" });
    const before = await st.must({ type: "setPhase", time: "night" });
    await first.stop();
    servers.splice(servers.indexOf(first), 1);

    // the stored row: every member marked disconnected, empty since the stop
    const { rows } = await db.pool.query(
      `SELECT version, empty_since, state FROM live_sessions WHERE name = 'game'`,
    );
    expect(rows).toHaveLength(1);
    expect(rows[0].empty_since).toBeInstanceOf(Date);
    expect(
      Object.values(rows[0].state.members).every((m) => !m.connected),
    ).toBe(true);

    const second = await start();
    const st2 = await second.join("game", "storyteller", {
      account: st.member,
    });
    expect(st2.me.id).toBe(st.member.id);
    expect(st2.view.public.phase.time).toBe("night");
    expect(st2.view.version).toBeGreaterThan(before.version);
    expect(st2.view.public.seatsById[seats[0]].occupant).toBe(a.member.id);
    expect(st2.view.public.seatsById[seats[1]].occupant).toBe(b.member.id);

    const a2 = await second.join("game", "player", { account: a.member });
    expect(a2.me).toMatchObject({ id: a.member.id, name: "Alice" });
    expect(a2.view.told).toEqual({ [a.member.id]: { roleId: "imp" } });

    // and play continues
    const after = await st2.must({ type: "setPhase", time: "day" });
    await a2.viewAt(after.version);
    expect(a2.view.public.phase.time).toBe("day");

    // the stored version kept growing across the restart
    await second.stop();
    servers.splice(servers.indexOf(second), 1);
    const again = await db.pool.query(
      `SELECT version, state #>> '{public,phase,time}' AS time
         FROM live_sessions WHERE name = 'game'`,
    );
    expect(again.rows[0].time).toBe("day");
    expect(again.rows[0].version).toBeGreaterThan(rows[0].version);
  });

  it("loads a session saved before conversations existed", async () => {
    const first = await start();
    const { st, a, b } = await seatedGame(first, "old");
    await first.stop();
    servers.splice(servers.indexOf(first), 1);
    // as an older engine stored it
    await db.pool.query(
      `UPDATE live_sessions
          SET state = state - 'conversations' - 'spectatorLocations'
        WHERE name = 'old'`,
    );

    const second = await start();
    const st2 = await second.join("old", "storyteller", { account: st.member });
    expect(st2.view.conversations.byId).toEqual({});
    const a2 = await second.join("old", "player", { account: a.member });
    const v = await a2.must({ type: "startConversation", with: [b.member.id] });
    expect(Object.values(v.conversations.byId)[0].members).toEqual([
      a.member.id,
    ]);
  });

  it("starts on an already migrated database", async () => {
    // the template is migrated; starting applies nothing and still works
    const srv = await start();
    const st = await srv.join("fresh", "storyteller");
    expect(st.view.public.phase).toBeDefined();
    const { rows } = await db.pool.query(
      "SELECT count(*)::int AS n FROM schema_migrations",
    );
    expect(rows[0].n).toBeGreaterThan(0);
  });
});
