// Commands over /v2: applied as the authenticated member (#1), answered with
// a result, followed by a fresh view for everyone, and effects routed only to
// the member concerned.
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { drain, seatedGame, startV2Server } from "./helpers";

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
    expect(await a.command({ type: "setSeatLabel", seat: 5 })).toMatchObject({
      ok: false,
      error: "invalid setSeatLabel: seat: must be a string",
    });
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
});

describe("the timer (#245)", () => {
  it("starts on the server's clock, whatever the storyteller's says", async () => {
    await srv.stop();
    let clock = 5_000_000;
    srv = await startV2Server({ now: () => clock });
    const { st, a } = await seatedGame(srv, "game");
    await st.must({ type: "setTimer", durationMs: 60_000, at: 1 });
    const v = await a.viewAt(st.view.version);
    expect(v.public.timer).toEqual({
      startedAt: 5_000_000,
      durationMs: 60_000,
      endsAt: 5_060_000,
    });
    // pongs carry the same clock, for the clients' offsets
    clock = 5_000_123;
    a.send({ t: "ping" });
    expect(await a.next((m) => m.t === "pong")).toEqual({
      t: "pong",
      now: 5_000_123,
    });
  });
});

describe("the Wraith's catch rolls (#354)", () => {
  it("come from the server's seed, never the storyteller's", async () => {
    const { st, a, b, seats } = await seatedGame(srv, "game");
    await st.must({ type: "assignRole", seat: seats[0], roleId: "wraith" });
    await st.must({ type: "setPhase", time: "night" });
    await st.must({ type: "setWraithCatchChance", chance: 50 });
    await a.must({ type: "setWraithMode", mode: "open" });
    const rolls = new Set();
    for (let i = 0; i < 6; i++) {
      // the same seed every time: the engine would roll the same from it
      await st.must({
        type: "sendWake",
        seats: [seats[1]],
        message: [{ kind: "reply", reply: "gotIt" }],
        seed: 12345,
      });
      const v = await st.viewAt(st.view.version);
      rolls.add(v.wraith.rolls.at(-1).roll);
    }
    expect(rolls.size).toBeGreaterThan(1);
    // only the storyteller's view holds them
    const bv = await b.viewAt(st.view.version);
    expect(bv.wraith).toBeNull();
  });
});

describe("the Wraith's privacy over the wire (#354)", () => {
  it("sends nobody but the Wraith and storytellers a frame when it switches its eyes or is caught watching", async () => {
    const { st, a, b, spec, seats } = await seatedGame(srv, "game");
    // Cara, a third seated player, is woken; Bob is a bystander
    const c = await srv.join("game", "player", { name: "Cara" });
    const seatC = (await st.must({ type: "addSeats", count: 1 })).public
      .seats[2];
    await c.must({ type: "claimSeat", seat: seatC });
    await st.must({ type: "assignRole", seat: seats[0], roleId: "wraith" });
    await st.must({ type: "setPhase", time: "night" });
    await st.must({ type: "setWraithCatchChance", chance: 100 });
    const settled = st.view.version;
    await Promise.all([a, b, c, spec].map((x) => x.viewAt(settled)));
    await drain();
    const mark = (x) => x.raw.length;
    const bystanders = { b, spec };
    const before = Object.fromEntries(
      Object.entries(bystanders).map(([k, x]) => [k, mark(x)]),
    );
    const cBefore = mark(c);

    // the Wraith peeks, opens its eyes, and closes them again
    for (const mode of ["peek", "open", "closed", "open"]) {
      await a.must({ type: "setWraithMode", mode });
    }
    await st.viewAt(a.view.version);
    await drain();
    // nothing at all, not even a version bump, to anyone else
    for (const [k, x] of Object.entries(bystanders)) {
      expect(x.raw.length, k).toBe(before[k]);
    }
    expect(c.raw.length).toBe(cBefore);

    // Cara is woken and caught: she gets her wake (with the catch) and
    // Alice what she saw; Bob and the spectator nothing
    await st.must({
      type: "sendWake",
      seats: [seatC],
      message: [{ kind: "reply", reply: "gotIt" }],
    });
    const v = await c.viewAt(st.view.version);
    expect(v.wakes[0].wraithSaw).toBe(true);
    const av = await a.viewAt(st.view.version);
    expect(av.wakes[0].wraithSaw).toBeUndefined();
    await drain();
    for (const [k, x] of Object.entries(bystanders)) {
      expect(x.raw.length, k).toBe(before[k]);
    }
    for (const x of [b, spec]) {
      expect(x.raw.join("")).not.toContain("wraithSaw");
      expect(x.raw.join("")).not.toContain('"rolls"');
    }
  });
});
