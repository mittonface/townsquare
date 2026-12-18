// Joining a /v2 session: creating it, who joins (the socket's account), and
// storyteller binding (#3).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { createRequire } from "node:module";
import WebSocket from "ws";
import { startV2Server } from "./helpers";

const require = createRequire(import.meta.url);
const { PROTOCOL_VERSION } = require("../../../engine/protocol.ts");

let srv;
beforeEach(async () => {
  srv = await startV2Server();
});
afterEach(() => srv.stop());

/**
 * Send a join on a fresh socket, as `account` (a new one by default);
 * resolves with the client and its reply.
 */
async function joinRaw(session, as, account) {
  const client = await srv.connect(session, account);
  client.send({ t: "join", as });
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
    const { reply } = await joinRaw("Game2", "storyteller");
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
    const { client, reply } = await joinRaw("empty", "player");
    expect(reply).toMatchObject({ t: "error", code: "no_session" });
    expect((await client.closed).code).toBe(4004);
  });

  it("joins as the socket's account, with its display name", async () => {
    const account = srv.accounts.create("Dana");
    const { reply } = await joinRaw("game1", "storyteller", account);
    expect(reply.me).toEqual({
      id: account.id,
      kind: "storyteller",
      name: "Dana",
      connected: true,
    });
  });

  it("can't be told to join as someone else", async () => {
    const st = await srv.join("game1", "storyteller", { name: "Sam" });
    const mallory = await srv.connect("game1");
    // the old credential, naming the storyteller: refused, not honoured
    mallory.send({
      t: "join",
      member: { id: st.member.id, secret: "x", name: "Sam" },
      as: "storyteller",
    });
    expect(await mallory.next()).toMatchObject({ code: "bad_message" });
    mallory.send({ t: "join", as: "player", id: st.member.id });
    expect(await mallory.next()).toMatchObject({ code: "bad_message" });
    // a plain join makes Mallory a new member: her own account
    mallory.send({ t: "join", as: "player" });
    const welcome = await mallory.next((m) => m.t === "welcome");
    expect(welcome.me.id).toBe(mallory.member.id);
    expect(welcome.me.id).not.toBe(st.member.id);
    const view = await st.viewWhere((v) => v.members.length === 2);
    expect(view.members.find((m) => m.id === st.member.id)).toMatchObject({
      kind: "storyteller",
      name: "Sam",
    });
  });

  it("trims a long display name to the engine's 40 UTF-16 units", async () => {
    const name = "\u{1F600}".repeat(25); // 25 characters, 50 UTF-16 units
    const p = await srv.join("game1", "storyteller", { name });
    expect(p.me.name).toBe("\u{1F600}".repeat(20));
  });

  it("answers malformed messages, early commands, pings and double joins", async () => {
    const client = await srv.connect("game1");
    client.send("not json");
    expect(await client.next()).toMatchObject({ code: "bad_message" });
    client.send({ t: "join", as: "host" });
    expect(await client.next()).toMatchObject({ code: "bad_message" });
    client.send({
      t: "command",
      id: 1,
      command: { type: "setPhase", time: "night" },
    });
    expect(await client.next()).toMatchObject({ code: "not_joined" });
    client.send({ t: "ping" });
    expect(await client.next()).toMatchObject({ t: "pong" });

    const st = await srv.join("game1", "storyteller");
    st.send({ t: "join", as: "storyteller" });
    expect(await st.next((m) => m.t === "error")).toMatchObject({
      code: "already_joined",
    });
    expect(st.ws.readyState).toBe(WebSocket.OPEN);
  });
});

describe("storyteller binding (#3)", () => {
  it("rejects a second storyteller", async () => {
    await srv.join("game1", "storyteller");
    const { client, reply } = await joinRaw("game1", "storyteller");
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
      account: st.member,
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
      account: p.member,
    });
    expect(promoted.me.kind).toBe("storyteller");
    expect(promoted.view.grimoire).not.toBeNull();
  });
});
