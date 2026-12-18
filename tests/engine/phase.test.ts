import { describe, it, expect } from "vitest";
import { apply, normalizeState, view } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

const st = as("st");

describe("phase", () => {
  it("counts nights and resets night progress", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("st"), { type: "setPhase", time: "day" });
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    expect(s.public.phase).toEqual({ time: "night", number: 2 });
  });

  it("takes the nominee off the block at nightfall, not at dawn", () => {
    let s = must(seatedGame(), st, { type: "markSeat", seat: "s2" });
    s = must(s, st, { type: "setPhase", time: "night" });
    expect(s.public.markedSeat).toBeNull();
    s = must(s, st, { type: "markSeat", seat: "s2" });
    s = must(s, st, { type: "setPhase", time: "day" });
    expect(s.public.markedSeat).toBe("s2");
  });

  it("reports each phase change for analytics, without reading the clock", () => {
    const night = apply(seatedGame(), st, { type: "setPhase", time: "night" });
    expect(night.ok && night.effects).toEqual([
      {
        type: "analytics",
        event: "phase_change",
        params: {
          time: "night",
          nightNumber: 1,
          playerCount: 4,
          edition: "tb",
        },
      },
    ]);
    if (!night.ok) return;
    const day = apply(night.state, st, { type: "setPhase", time: "day" });
    expect(day.ok && day.effects[0]).toMatchObject({
      params: { time: "day", nightNumber: 1 },
    });
    // no change, no event
    const same = apply(night.state, st, { type: "setPhase", time: "night" });
    expect(same.ok && same.effects).toEqual([]);
  });

  it("reports vote watching for analytics", () => {
    const events = (key: "secretVote" | "twoVotesEnabled", value: boolean) => {
      const r = apply(seatedGame(), st, { type: "setSetting", key, value });
      return r.ok
        ? r.effects.map((e) => e.type === "analytics" && e.event)
        : null;
    };
    // a secret vote is one nobody can watch
    expect(events("secretVote", true)).toEqual(["vote_watching_disabled"]);
    expect(events("secretVote", false)).toEqual(["vote_watching_enabled"]);
    expect(events("twoVotesEnabled", true)).toEqual([]);
  });

  it("turning two votes off takes every seat's second vote", () => {
    let s = must(seatedGame(), st, {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: true,
    });
    s = must(s, st, { type: "setTwoVotes", seat: "s1", hasTwoVotes: true });
    s = must(s, st, { type: "setTwoVotes", seat: "s3", hasTwoVotes: true });
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 2 });
    s = must(s, st, {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: false,
    });
    expect(
      Object.values(s.public.seatsById).map((seat) => seat.hasTwoVotes),
    ).toEqual([false, false, false, false]);
    // a ballot of 2 can't outlive the second vote
    expect(s.ballots.votes.s1).toBe(1);
    // turning it on again gives nobody a second vote
    s = must(s, st, {
      type: "setSetting",
      key: "twoVotesEnabled",
      value: true,
    });
    expect(s.public.seatsById.s1.hasTwoVotes).toBe(false);
  });
});

describe("timer (#245)", () => {
  const set = { type: "setTimer", durationMs: 90_000, at: 1_000_000 } as const;

  it("stores when it ends, on the host's clock, for everyone to see", () => {
    const s = must(seatedGame(), st, set);
    const timer = {
      startedAt: 1_000_000,
      durationMs: 90_000,
      endsAt: 1_090_000,
    };
    expect(s.public.timer).toEqual(timer);
    for (const viewer of ["st", "p1", "spec", null]) {
      expect(view(s, viewer).public.timer).toEqual(timer);
    }
  });

  it("replaces a running timer, and is cancelled", () => {
    let s = must(seatedGame(), st, set);
    s = must(s, st, { type: "setTimer", durationMs: 5_000, at: 2_000_000 });
    expect(s.public.timer?.endsAt).toBe(2_005_000);
    s = must(s, st, { type: "clearTimer" });
    expect(s.public.timer).toBeNull();
  });

  it("is the storytellers' only", () => {
    const s = seatedGame();
    expect(apply(s, as("p1"), set).ok).toBe(false);
    expect(apply(s, as("spec"), set).ok).toBe(false);
    const running = must(s, st, set);
    expect(apply(running, as("p1"), { type: "clearTimer" }).ok).toBe(false);
  });

  it("is gone in a new game", () => {
    let s = must(seatedGame(), st, set);
    s = must(s, st, { type: "resetGame" });
    expect(s.public.timer).toBeNull();
  });

  it("is null in games saved before timers", () => {
    const saved = structuredClone(seatedGame());
    delete (saved.public as Partial<typeof saved.public>).timer;
    expect(normalizeState(saved).public.timer).toBeNull();
  });
});
