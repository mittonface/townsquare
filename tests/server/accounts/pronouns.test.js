// @vitest-environment node
// Account pronouns (#307) in live games, on a real Postgres: PATCH /api/me
// shows them at once in every live game the account is in, a join corrects
// a change the game missed, and a spectator's never reach players.
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "../db/helpers.js";
import { register, startAccountsServer } from "./helpers.js";

const cookie = (token) => `__Host-ts_session=${token}`;

describeDb("pronouns in live games (#307)", () => {
  let db;
  let server;
  const api = (...args) => server.api(...args);

  beforeAll(async () => {
    db = await createTestDatabase();
    server = await startAccountsServer(db);
  });
  afterAll(async () => {
    await server?.stop();
    await db?.drop();
  });
  beforeEach(async () => {
    await db.pool.query("DELETE FROM login_throttle");
  });

  const setPronouns = async (token, pronouns) => {
    const res = await api("PATCH", "/api/me", {
      body: { pronouns },
      cookie: token,
    });
    expect(res.status).toBe(200);
    return res.json;
  };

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
  const pronounsOf = (view, id) =>
    view.members.find((m) => m.id === id)?.pronouns;

  describe("joining", () => {
    it("brings the account's pronouns into the game, or none", async () => {
      const st = await register(server, { displayName: "Sam" });
      const pl = await register(server, { displayName: "Pat" });
      await setPronouns(pl.token, "she/her");
      const stc = await join("pronouns1", "storyteller", st.token);
      expect("pronouns" in stc.me).toBe(false);
      const plc = await join("pronouns1", "player", pl.token);
      expect(plc.me.pronouns).toBe("she/her");
      await viewWhere(stc, (v) => pronounsOf(v, pl.account.id) === "she/her");
    });
  });

  it("shows a change at once in every live game, and clears it", async () => {
    const st = await register(server, { displayName: "Sam" });
    const pl = await register(server, { displayName: "Pat" });
    const games = ["pronouns2a", "pronouns2b"];
    const clients = [];
    for (const game of games) {
      clients.push(await join(game, "storyteller", st.token));
      clients.push(await join(game, "player", pl.token));
    }
    await setPronouns(pl.token, "they/them");
    for (const c of clients) {
      await viewWhere(c, (v) => pronounsOf(v, pl.account.id) === "they/them");
    }
    // at night too
    clients[0].send({
      t: "command",
      id: 1,
      command: { type: "setPhase", time: "night" },
    });
    await viewWhere(clients[1], (v) => v.public.phase.time === "night");
    await setPronouns(pl.token, "xe/xem");
    await viewWhere(clients[1], (v) => v.me.pronouns === "xe/xem");
    await setPronouns(pl.token, "");
    for (const c of clients) {
      await viewWhere(c, (v) => pronounsOf(v, pl.account.id) === undefined);
    }
    // a name change alone sends no pronoun change (nothing to correct)
    const res = await api("PATCH", "/api/me", {
      body: { displayName: "Patty" },
      cookie: pl.token,
    });
    expect(res.json.pronouns).toBe("");
    await viewWhere(clients[0], (v) =>
      v.members.some((m) => m.name === "Patty"),
    );
    expect(pronounsOf(clients[0].view, pl.account.id)).toBeUndefined();
  });

  it("corrects pronouns that changed while the player was away", async () => {
    const st = await register(server, { displayName: "Sam" });
    const pl = await register(server, { displayName: "Pat" });
    await setPronouns(pl.token, "he/him");
    const stc = await join("pronouns3", "storyteller", st.token);
    const plc = await join("pronouns3", "player", pl.token);
    await viewWhere(stc, (v) => pronounsOf(v, pl.account.id) === "he/him");
    await plc.close();
    // changed without the hub hearing of it (another server task, say)
    await db.pool.query("UPDATE accounts SET pronouns = $2 WHERE id = $1", [
      pl.account.id,
      "any",
    ]);
    const again = await join("pronouns3", "player", pl.token);
    expect(again.me.pronouns).toBe("any");
    await viewWhere(stc, (v) => pronounsOf(v, pl.account.id) === "any");
  });

  it("never sends a spectator's pronouns to players", async () => {
    const st = await register(server, { displayName: "Sam" });
    const pl = await register(server, { displayName: "Pat" });
    const sp = await register(server, { displayName: "Spec" });
    await setPronouns(sp.token, "SPEC-PRONOUNS-1");
    const stc = await join("pronouns4", "storyteller", st.token);
    const plc = await join("pronouns4", "player", pl.token);
    const wire = [];
    plc.ws.on("message", (data) => wire.push(data.toString()));
    const spc = await join("pronouns4", "spectator", sp.token);
    expect(spc.me.pronouns).toBe("SPEC-PRONOUNS-1");
    await viewWhere(
      stc,
      (v) => pronounsOf(v, sp.account.id) === "SPEC-PRONOUNS-1",
    );
    // the spectator changes them mid-game: storytellers see it, players never
    await setPronouns(sp.token, "SPEC-PRONOUNS-2");
    await viewWhere(
      stc,
      (v) => pronounsOf(v, sp.account.id) === "SPEC-PRONOUNS-2",
    );
    await viewWhere(spc, (v) => v.me.pronouns === "SPEC-PRONOUNS-2");
    // a command after it, so the player has had every broadcast
    stc.send({
      t: "command",
      id: 1,
      command: { type: "addSeats", count: 1 },
    });
    await viewWhere(plc, (v) => v.public.seats.length === 1);
    const all = wire.join("\n");
    expect(all).not.toContain("SPEC-PRONOUNS");
    expect(all).not.toContain(sp.account.id);
  });
});
