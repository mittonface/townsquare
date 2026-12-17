// Voting over /v2: secret ballots stay private on the wire, and the vote
// clock runs on the server (tickVote as `system`).
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

let srv;
beforeEach(async () => {
  srv = await startV2Server();
});
afterEach(() => srv.stop());

describe("secret votes", () => {
  it("each player receives only their own ballot", async () => {
    const { st, a, b, spec, seats } = await seatedGame(srv, "votes");
    await st.must({ type: "setSetting", key: "secretVote", value: true });
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    await a.must({ type: "vote", seat: seats[0], value: 1 });
    const last = await b.must({ type: "vote", seat: seats[1], value: 1 });

    const views = await Promise.all(
      [st, a, b, spec].map((c) => c.viewAt(last.version)),
    );
    const [stView, aView, bView, specView] = views;
    expect(stView.ballots.votes).toEqual({ [seats[0]]: 1, [seats[1]]: 1 });
    expect(aView.ballots.votes).toEqual({ [seats[0]]: 1 });
    expect(bView.ballots.votes).toEqual({ [seats[1]]: 1 });
    expect(specView.ballots.votes).toEqual({});
    // never in any frame either, not just the latest view
    for (const frame of a.raw) {
      const msg = JSON.parse(frame);
      if (msg.t === "view") {
        expect(msg.view.ballots.votes).not.toHaveProperty(seats[1]);
      }
    }
  });

  it("a player can't vote for another seat", async () => {
    const { st, a, seats } = await seatedGame(srv, "votes");
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    const result = await a.command({ type: "vote", seat: seats[1], value: 1 });
    expect(result.ok).toBe(false);
  });
});

describe("the server-side vote clock", () => {
  it("locks every seat and finishes the vote with nobody sending ticks", async () => {
    await srv.stop();
    const timers = manualTimers();
    srv = await startV2Server({ timers });
    const { st, a, b, seats } = await seatedGame(srv, "clock");
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    await st.must({ type: "setVotingSpeed", ms: 500 });
    // the vote starts with the seat after the nominee: seats[0] first
    await a.must({ type: "vote", seat: seats[0], value: 1 });
    await st.must({ type: "startVote", countdown: false });

    // seat 1 is locked at once, then one tick per 500 ms
    timers.fire(500);
    timers.fire(500);
    const finished = await b.viewWhere(
      (v) => v.public.nomination?.lockedUpTo === 3,
    );
    expect(finished.public.nomination.inProgress).toBe(false);
    // a locked seat can't change its vote any more
    expect(
      (await b.command({ type: "vote", seat: seats[1], value: 1 })).ok,
    ).toBe(false);

    const ended = await st.must({ type: "endNomination" });
    expect(ended.grimoire.voteHistory).toHaveLength(1);
    expect(ended.grimoire.voteHistory[0].count).toBe(1);
  });

  it("stops ticking when the storyteller pauses", async () => {
    // the clock is the server's injected timers (#156): no real waiting
    await srv.stop();
    const timers = manualTimers();
    srv = await startV2Server({ timers });
    const { st, seats } = await seatedGame(srv, "clock");
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    await st.must({ type: "setVotingSpeed", ms: 500 });
    await st.must({ type: "startVote", countdown: false });
    expect(timers.waiting(500)).toBe(1);
    const paused = await st.must({ type: "pauseVote" });
    expect(timers.waiting(500)).toBe(0);
    expect(st.view.version).toBe(paused.version);
    expect(st.view.public.nomination.lockedUpTo).toBe(1);
  });

  it("ticks on the server's injected clock", async () => {
    await srv.stop();
    const timers = manualTimers();
    srv = await startV2Server({ timers });
    const { st, b, seats } = await seatedGame(srv, "clock");
    await st.must({ type: "nominate", nominator: seats[0], nominee: seats[1] });
    await st.must({ type: "setVotingSpeed", ms: 500 });
    await st.must({ type: "startVote", countdown: false });
    expect(st.view.public.nomination.lockedUpTo).toBe(1);
    expect(timers.waiting(500)).toBe(1);
    timers.fire(500);
    await b.viewWhere((v) => v.public.nomination?.lockedUpTo === 2);
    timers.fire(500);
    const done = await b.viewWhere(
      (v) => v.public.nomination?.lockedUpTo === 3,
    );
    expect(done.public.nomination.inProgress).toBe(false);
    expect(timers.waiting(500)).toBe(0);
  });
});

/** A timers stand-in whose callbacks the test fires by hand. */
function manualTimers() {
  const pending = new Map();
  let next = 1;
  return {
    setTimeout(fn, ms) {
      const id = next++;
      pending.set(id, { fn, ms });
      return id;
    },
    clearTimeout(id) {
      pending.delete(id);
    },
    /** How many callbacks wait `ms`. */
    waiting(ms) {
      return [...pending.values()].filter((t) => t.ms === ms).length;
    },
    /** Run (and forget) every pending callback that waits `ms`. */
    fire(ms) {
      for (const [id, t] of [...pending]) {
        if (t.ms !== ms) continue;
        pending.delete(id);
        t.fn();
      }
    },
  };
}
