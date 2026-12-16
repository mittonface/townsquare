// Co-storytellers on the server: the grace timer that opens the storyteller
// role to claims when no storyteller is left (ADR 0001 section 3), with an
// injected clock so nothing waits for real minutes.
import { afterEach, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

const GRACE = 5 * 60 * 1000;

/** A stand-in for setTimeout/clearTimeout: timers fire only when told to. */
function fakeTimers() {
  const pending = new Set();
  return {
    pending,
    setTimeout(fn, ms) {
      const timer = { fn, ms };
      pending.add(timer);
      return timer;
    },
    clearTimeout(timer) {
      pending.delete(timer);
    },
    /** Fire every pending timer. */
    fire() {
      const due = [...pending];
      pending.clear();
      for (const t of due) t.fn();
    },
  };
}

const servers = [];
async function start() {
  const timers = fakeTimers();
  const srv = await startV2Server({ storytellerGrace: GRACE, timers });
  servers.push(srv);
  return { srv, timers };
}
afterEach(async () => {
  await Promise.all(servers.splice(0).map((s) => s.stop()));
});

const connected = (view, id) => view.members.find((m) => m.id === id).connected;

/** A seated game whose storyteller has disconnected; claims not yet open. */
async function storytellerGone() {
  const { srv, timers } = await start();
  const game = await seatedGame(srv, "game");
  expect(timers.pending.size).toBe(0);
  await game.st.close();
  await game.a.viewWhere((v) => !connected(v, game.st.member.id));
  return { srv, timers, ...game };
}

describe("no storyteller left", () => {
  it("starts the grace timer when the last storyteller disconnects", async () => {
    const { timers, a } = await storytellerGone();
    expect([...timers.pending].map((t) => t.ms)).toEqual([GRACE]);
    expect(a.view.public.claimsOpen).toBe(false);
  });

  it("cancels it when a storyteller reconnects", async () => {
    const { srv, timers, st } = await storytellerGone();
    await srv.join("game", "storyteller", { account: st.member });
    expect(timers.pending.size).toBe(0);
  });

  it("waits for every storyteller: one still connected means no timer", async () => {
    const { srv, timers } = await start();
    const { st, spec } = await seatedGame(srv, "game");
    const view = await st.must({
      type: "requestPromotion",
      member: spec.member.id,
    });
    await spec.viewAt(view.version);
    await spec.must({
      type: "respondToPromotion",
      request: spec.view.requests[0].id,
      accept: true,
    });
    await st.close();
    await spec.viewWhere((v) => !connected(v, st.member.id));
    expect(timers.pending.size).toBe(0);
  });

  it("opens claims after the grace period; the first claim wins", async () => {
    const { timers, a, b, seats } = await storytellerGone();
    timers.fire();
    await b.viewWhere((v) => v.public.claimsOpen === true);

    const claimed = await a.must({ type: "claimStoryteller" });
    expect(claimed.me.kind).toBe("storyteller");
    expect(claimed.grimoire).not.toBeNull(); // the whole grimoire, by design
    expect(claimed.public.seatsById[seats[0]].occupant).toBeNull();

    // everyone is told who claimed it
    const seen = await b.viewWhere((v) => v.public.storytellerNotice !== null);
    expect(seen.public.storytellerNotice).toMatchObject({
      kind: "claimed",
      member: a.member.id,
      name: "Alice",
    });
    expect(seen.grimoire).toBeNull();

    const second = await b.command({ type: "claimStoryteller" });
    expect(second.ok).toBe(false);
  });

  it("refuses claims before the grace period ends", async () => {
    const { a } = await storytellerGone();
    const result = await a.command({ type: "claimStoryteller" });
    expect(result.ok).toBe(false);
  });

  it("closes claims when a storyteller comes back", async () => {
    const { srv, timers, st, a } = await storytellerGone();
    timers.fire();
    await a.viewWhere((v) => v.public.claimsOpen === true);
    await srv.join("game", "storyteller", { account: st.member });
    await a.viewWhere((v) => v.public.claimsOpen === false);
    expect((await a.command({ type: "claimStoryteller" })).ok).toBe(false);
  });

  it("starts the timer again when the claimer leaves", async () => {
    const { timers, a, b } = await storytellerGone();
    timers.fire();
    await a.viewWhere((v) => v.public.claimsOpen === true);
    await a.must({ type: "claimStoryteller" });
    expect(timers.pending.size).toBe(0);
    await a.close();
    await b.viewWhere((v) => !connected(v, a.member.id));
    expect(timers.pending.size).toBe(1);
  });
});
