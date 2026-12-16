// Commands over /v2: applied as the authenticated member (#1), answered with
// a result, followed by a fresh view for everyone, and effects routed only to
// the member concerned.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

let srv;
beforeEach(async () => {
  srv = await startV2Server();
});
afterEach(() => srv.stop());

describe("sender identity (#1)", () => {
  it("refuses a storyteller command from a player", async () => {
    const { a, st } = await seatedGame(srv, "game");
    const before = st.view.version;
    const result = await a.command({ type: "setPhase", time: "night" });
    expect(result).toMatchObject({ ok: false, error: "not allowed: setPhase" });
    // nothing changed, so nobody got a new view
    expect(st.view.version).toBe(before);
  });

  it("ignores any actor the client names", async () => {
    const { a, st } = await seatedGame(srv, "game");
    const result = await a.command({
      type: "setPhase",
      time: "night",
      actor: { kind: "member", id: st.member.id },
    });
    expect(result.ok).toBe(false);
    const spoofed = await a.command({
      type: "addMember",
      member: { id: "x", kind: "storyteller", name: "evil" },
    });
    expect(spoofed).toMatchObject({
      ok: false,
      error: "not allowed: addMember",
    });
  });

  it("refuses a player acting on someone else's seat", async () => {
    const { a, seats } = await seatedGame(srv, "game");
    const result = await a.command({
      type: "raiseHand",
      seat: seats[1],
      raised: true,
    });
    expect(result.ok).toBe(false);
  });
});

describe("applying commands", () => {
  it("answers the sender and sends everyone the new state", async () => {
    const { st, a, b, spec } = await seatedGame(srv, "game");
    const result = await st.command({ type: "setPhase", time: "night" });
    expect(result).toEqual({ t: "result", id: result.id, ok: true });
    const version = st.view.version;
    for (const c of [a, b, spec]) {
      const v = await c.viewAt(version);
      expect(v.public.phase.time).toBe("night");
    }
  });

  it("reports unknown commands and malformed payloads without crashing", async () => {
    const { a } = await seatedGame(srv, "game");
    expect(await a.command({ type: "launchRockets" })).toMatchObject({
      ok: false,
      error: "unknown command launchRockets",
    });
    // a payload that fails validation (name is not a string)
    expect(await a.command({ type: "setMyName", name: 5 })).toMatchObject({
      ok: false,
      error: "invalid setMyName: name: must be a string",
    });
    expect((await a.command({ type: "setMyName", name: "Al" })).ok).toBe(true);
  });

  it("notifies only the player a character was sent to", async () => {
    const { st, a, b, spec, seats } = await seatedGame(srv, "game");
    await st.must({ type: "assignRole", seat: seats[0], roleId: "imp" });
    await st.must({ type: "tellPlayer", member: a.member.id, roleId: "imp" });
    const effect = await a.next((m) => m.t === "effect");
    expect(effect.effect).toEqual({
      type: "notify",
      to: a.member.id,
      reason: "characterSent",
    });
    for (const c of [st, b, spec]) {
      expect(c.raw.some((r) => r.includes('"t":"effect"'))).toBe(false);
    }
  });

  it("sends analytics only to the socket that caused them", async () => {
    const { st, a, b, spec } = await seatedGame(srv, "game");
    await st.must({ type: "setPhase", time: "night" });
    const effect = await st.next((m) => m.t === "effect");
    expect(effect.effect).toMatchObject({
      type: "analytics",
      event: "phase_change",
      params: { time: "night", nightNumber: 1 },
    });
    for (const c of [a, b, spec]) {
      expect(c.raw.some((r) => r.includes('"t":"effect"'))).toBe(false);
    }
  });
});
