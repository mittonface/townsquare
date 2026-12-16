// Joining a /v2 session: creating it, identity checks, and storyteller
// binding (#3). The old relay keeps working on the same server.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import WebSocket from "ws";
import { makeMember, startV2Server } from "./helpers";
import { ALLOWED_ORIGIN } from "../helpers";

const require = createRequire(import.meta.url);
const { PROTOCOL_VERSION } = require("../../../engine/protocol.ts");

let srv;
beforeEach(async () => {
  srv = await startV2Server();
});
afterEach(() => srv.stop());

/** Send a join on a fresh socket; resolves with the client and its reply. */
async function joinRaw(session, as, member) {
  const client = await srv.connect(session);
  client.send({ t: "join", member: { ...member, name: "x" }, as });
  const reply = await client.next();
  return { client, reply };
}

describe("joining", () => {
  it("the first storyteller creates the session and gets the grimoire", async () => {
    const st = await srv.join("game1", "storyteller", { name: "Sam" });
    expect(st.me).toEqual({
      id: st.member.id,
      kind: "storyteller",
      name: "Sam",
      connected: true,
    });
    expect(st.view.me.kind).toBe("storyteller");
    expect(st.view.grimoire).not.toBeNull();
    expect(st.view.members).toHaveLength(1);
  });

  it("welcomes with the protocol version and the session name", async () => {
    const { reply } = await joinRaw("Game2", "storyteller", await makeMember());
    expect(reply).toMatchObject({
      t: "welcome",
      protocol: PROTOCOL_VERSION,
      session: "game2",
    });
  });

  it("lets players and spectators join an existing session", async () => {
    const st = await srv.join("game1", "storyteller");
    const p = await srv.join("game1", "player", { name: "Pat" });
    const s = await srv.join("game1", "spectator", { name: "Sue" });
    expect(p.me.kind).toBe("player");
    expect(s.me.kind).toBe("spectator");
    expect(p.view.grimoire).toBeNull();
    const stView = await st.viewWhere((v) => v.members.length === 3);
    expect(stView.members.map((m) => m.kind).sort()).toEqual([
      "player",
      "spectator",
      "storyteller",
    ]);
  });

  it("refuses players before a storyteller has created the session", async () => {
    const { client, reply } = await joinRaw(
      "empty",
      "player",
      await makeMember(),
    );
    expect(reply).toMatchObject({ t: "error", code: "no_session" });
    expect((await client.closed).code).toBe(4004);
  });

  it("refuses a secret that doesn't match the id", async () => {
    const member = await makeMember();
    const other = await makeMember();
    const { client, reply } = await joinRaw("game1", "storyteller", {
      id: member.id,
      secret: other.secret,
    });
    expect(reply).toMatchObject({ t: "error", code: "auth_failed" });
    expect((await client.closed).code).toBe(4002);
  });

  it("answers malformed messages, early commands, pings and double joins", async () => {
    const client = await srv.connect("game1");
    client.send("not json");
    expect(await client.next()).toMatchObject({ code: "bad_message" });
    client.send({
      t: "join",
      member: { id: "host", secret: "x" },
      as: "player",
    });
    expect(await client.next()).toMatchObject({ code: "bad_message" });
    client.send({
      t: "command",
      id: 1,
      command: { type: "setPhase", time: "night" },
    });
    expect(await client.next()).toMatchObject({ code: "not_joined" });
    client.send({ t: "ping" });
    expect(await client.next()).toEqual({ t: "pong" });

    const st = await srv.join("game1", "storyteller");
    st.send({
      t: "join",
      member: { ...st.member, name: "again" },
      as: "storyteller",
    });
    expect(await st.next((m) => m.t === "error")).toMatchObject({
      code: "already_joined",
    });
    expect(st.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("storyteller binding (#3)", () => {
  it("rejects a second storyteller", async () => {
    await srv.join("game1", "storyteller");
    const { client, reply } = await joinRaw(
      "game1",
      "storyteller",
      await makeMember(),
    );
    expect(reply).toMatchObject({ t: "error", code: "not_storyteller" });
    expect((await client.closed).code).toBe(4005);
  });

  it("rejects a player who rejoins as storyteller", async () => {
    await srv.join("game1", "storyteller");
    const p = await srv.join("game1", "player");
    await p.close();
    const { reply } = await joinRaw("game1", "storyteller", p.member);
    expect(reply).toMatchObject({ code: "not_storyteller" });
  });

  it("lets the bound storyteller back in", async () => {
    const st = await srv.join("game1", "storyteller");
    await st.close();
    const again = await srv.join("game1", "storyteller", {
      member: st.member,
    });
    expect(again.me.kind).toBe("storyteller");
  });

  it("accepts a promoted member as a storyteller", async () => {
    const st = await srv.join("game1", "storyteller");
    const p = await srv.join("game1", "player");
    await st.must({ type: "requestPromotion", member: p.member.id });
    const offer = await p.next((m) => m.t === "effect");
    expect(offer.effect).toEqual({
      type: "notify",
      to: p.member.id,
      reason: "promotion",
    });
    const pView = await p.viewWhere((v) => v.requests.length === 1);
    await p.must({
      type: "respondToPromotion",
      request: pView.requests[0].id,
      accept: true,
    });
    await p.close();
    const promoted = await srv.join("game1", "storyteller", {
      member: p.member,
    });
    expect(promoted.me.kind).toBe("storyteller");
    expect(promoted.view.grimoire).not.toBeNull();
  });
});

describe("alongside the relay", () => {
  it("still relays /<channel>/<playerId> on the same server", async () => {
    const open = (path) =>
      new Promise((resolve, reject) => {
        const ws = new WebSocket(`ws://127.0.0.1:${srv.port}${path}`, {
          origin: ALLOWED_ORIGIN,
        });
        ws.once("open", () => resolve(ws));
        ws.once("error", reject);
      });
    const host = await open("/chan/host");
    const player = await open("/chan/player1");
    const received = new Promise((r) =>
      player.once("message", (d) => r(JSON.parse(d.toString()))),
    );
    host.send(JSON.stringify(["gs", { hello: 1 }]));
    expect(await received).toEqual(["gs", { hello: 1 }]);
    host.terminate();
    player.terminate();
  });
});
