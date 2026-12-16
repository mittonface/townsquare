// Presence, reconnecting, session expiry and the SessionStore seam.
import { afterEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import { testAccounts } from "../helpers.js";
import { delay, seatedGame, startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { createMemoryStore } = require("../../../server/sessions.js");

const servers = [];
async function start(options) {
  const srv = await startV2Server(options);
  servers.push(srv);
  return srv;
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const connected = (view, id) => view.members.find((m) => m.id === id).connected;

describe("disconnecting and reconnecting", () => {
  it("keeps a disconnected member and their seat", async () => {
    const srv = await start();
    const { st, a, seats } = await seatedGame(srv, "game");
    await a.close();
    const v = await st.viewWhere((view) => !connected(view, a.member.id));
    expect(v.public.seatsById[seats[0]].occupant).toBe(a.member.id);
  });

  it("resumes the same member and their view", async () => {
    const srv = await start();
    const { st, a, seats } = await seatedGame(srv, "game");
    await st.must({ type: "tellPlayer", member: a.member.id, roleId: "imp" });
    await a.close();
    await st.viewWhere((view) => !connected(view, a.member.id));

    const again = await srv.join("game", "player", { account: a.member });
    expect(again.me).toEqual({
      id: a.member.id,
      kind: "player",
      name: "Alice",
      connected: true,
    });
    expect(again.view.told).toEqual({ [a.member.id]: { roleId: "imp" } });
    expect(again.view.public.seatsById[seats[0]].occupant).toBe(a.member.id);
    await st.viewWhere((view) => connected(view, a.member.id));
  });

  it("keeps a member connected while another of their sockets is open", async () => {
    const srv = await start();
    const { st, a } = await seatedGame(srv, "game");
    const second = await srv.join("game", "player", { account: a.member });
    const version = st.view.version;
    await a.close();
    await second.must({
      type: "raiseHand",
      seat: second.view.public.seats[0],
      raised: true,
    });
    const v = await st.viewAt(version + 1);
    expect(connected(v, a.member.id)).toBe(true);
  });
});

describe("session expiry", () => {
  it("deletes a session after the TTL with nobody connected", async () => {
    const srv = await start({ sessionTtl: 100 });
    const st = await srv.join("game", "storyteller");
    await st.must({ type: "setPhase", time: "night" });
    await st.close();
    await delay(250);

    const late = await srv.connect("game");
    late.send({ t: "join", as: "player" });
    expect(await late.next()).toMatchObject({ code: "no_session" });

    // a new storyteller can start the name again, with a new game
    const fresh = await srv.join("game", "storyteller");
    expect(fresh.view.public.phase.time).toBe("day");
  });

  it("keeps a session someone rejoins within the TTL", async () => {
    const srv = await start({ sessionTtl: 200 });
    const st = await srv.join("game", "storyteller");
    await st.must({ type: "setPhase", time: "night" });
    await st.close();
    await delay(50);
    const back = await srv.join("game", "storyteller", { account: st.member });
    await delay(300);
    expect(back.ws.readyState).toBe(back.ws.OPEN);
    expect(back.view.public.phase.time).toBe("night");
    const p = await srv.join("game", "player");
    expect(p.me.kind).toBe("player");
  });
});

describe("the session store", () => {
  it("writes every change through and reloads after a restart", async () => {
    const store = createMemoryStore();
    // one set of accounts for both servers
    const accounts = testAccounts();
    const first = await start({ store, accounts });
    const st = await srv1Setup(first);
    await first.stop();
    servers.splice(servers.indexOf(first), 1);

    const record = await store.get("game");
    expect(record.state.public.phase.time).toBe("night");

    const second = await start({ store, accounts });
    const back = await second.join("game", "storyteller", {
      account: st.member,
    });
    expect(back.view.public.phase.time).toBe("night");
    expect(back.view.version).toBeGreaterThanOrEqual(record.state.version);
    // members from before the restart are marked disconnected until they return
    expect(back.view.members.find((m) => m.kind === "player").connected).toBe(
      false,
    );
  });
});

async function srv1Setup(srv) {
  const st = await srv.join("game", "storyteller");
  await srv.join("game", "player");
  await st.must({ type: "setPhase", time: "night" });
  return st;
}
