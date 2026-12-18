import { describe, it, expect } from "vitest";
import { apply, view } from "../../engine/index.ts";
import type { Command, Effect, GameState } from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

const st = as("st");

const nominated = () =>
  must(seatedGame(), st, { type: "nominate", nominator: "s1", nominee: "s2" });

/** Apply and return both state and effects, failing the test on rejection. */
function run(state: GameState, actor: Parameters<typeof apply>[1], c: Command) {
  const r = apply(state, actor, c);
  if (!r.ok) throw new Error(`${c.type}: ${r.error}`);
  return r;
}

const schedule = (afterMs: number): Effect => ({
  type: "voteClock",
  action: "schedule",
  afterMs,
});
const cancel: Effect = { type: "voteClock", action: "cancel" };

describe("voting", () => {
  it("reports a nomination for analytics", () => {
    const r = run(seatedGame(), st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(r.effects).toEqual([
      { type: "analytics", event: "nomination", params: { edition: "tb" } },
    ]);
  });

  it("lets players vote only for their own seat", () => {
    const s = nominated();
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
    expect(apply(s, as("p1"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      false,
    );
  });

  it("refuses a vote once that seat is locked, except from the storyteller", () => {
    const s = structuredClone(nominated());
    // voting order after nominee s2: s3, s4, s1, s2. Lock up to s4.
    s.public.nomination!.lockedUpTo = 3;
    expect(apply(s, as("p3"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      false,
    );
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
    expect(apply(s, st, { type: "vote", seat: "s3", value: 1 }).ok).toBe(true);
  });

  it("allows two votes only for seats that have them", () => {
    const s = nominated();
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 2 }).ok).toBe(
      false,
    );
  });

  describe("the ghost vote rule", () => {
    const dead = (ghostVoteUsed: boolean) => {
      let s = must(seatedGame(), st, {
        type: "setDead",
        seat: "s1",
        isDead: true,
      });
      s = must(s, st, {
        type: "setGhostVoteUsed",
        seat: "s1",
        used: ghostVoteUsed,
      });
      return s;
    };
    const nominate = (s: GameState) =>
      must(s, st, { type: "nominate", nominator: "s3", nominee: "s2" });
    const vote = (s: GameState, value: 0 | 1 = 1) =>
      apply(s, as("p1"), { type: "vote", seat: "s1", value });

    it("lets a dead seat with its ghost vote vote", () => {
      expect(vote(nominate(dead(false))).ok).toBe(true);
    });

    it("refuses a dead seat whose ghost vote is used, hand up or down", () => {
      const s = nominate(dead(true));
      expect(vote(s)).toEqual({
        ok: false,
        error: "this seat has used its ghost vote",
      });
      expect(vote(s, 0).ok).toBe(false);
    });

    it("still lets it vote on an exile", () => {
      const s = must(dead(true), st, {
        type: "assignRole",
        seat: "s2",
        roleId: "bureaucrat",
      });
      expect(vote(nominate(s)).ok).toBe(true);
    });

    it("lets the storyteller set its vote anyway", () => {
      const s = nominate(dead(true));
      expect(apply(s, st, { type: "vote", seat: "s1", value: 1 }).ok).toBe(
        true,
      );
    });
  });
});

describe("the vote clock", () => {
  it("runs start, ticks, finish with no countdown", () => {
    let s = nominated(); // four seats
    let r = run(s, st, { type: "startVote", countdown: false });
    expect(r.effects).toEqual([schedule(1000)]);
    s = r.state;
    expect(s.public.nomination).toMatchObject({
      inProgress: true,
      lockedUpTo: 1,
    });
    // ticks 2, 3, 4 keep going
    for (const locked of [2, 3, 4]) {
      r = run(s, SYSTEM, { type: "tickVote" });
      expect(r.effects).toEqual([schedule(1000)]);
      s = r.state;
      expect(s.public.nomination!.lockedUpTo).toBe(locked);
    }
    // the fifth lock (n + 1) finishes it and schedules nothing
    r = run(s, SYSTEM, { type: "tickVote" });
    expect(r.effects).toEqual([]);
    expect(r.state.public.nomination).toMatchObject({
      inProgress: false,
      lockedUpTo: 5,
    });
  });

  it("starts with a pre-start pause when counting down", () => {
    let r = run(nominated(), st, { type: "startVote", countdown: true });
    expect(r.effects).toEqual([schedule(4000)]);
    expect(r.state.public.nomination).toMatchObject({
      inProgress: true,
      countingDown: true,
      lockedUpTo: 0,
    });
    r = run(r.state, SYSTEM, { type: "tickVote" });
    expect(r.effects).toEqual([schedule(1000)]);
    expect(r.state.public.nomination).toMatchObject({
      countingDown: false,
      lockedUpTo: 1,
    });
  });

  it("refuses to start twice or without a nomination", () => {
    const s = must(nominated(), st, { type: "startVote", countdown: false });
    expect(apply(s, st, { type: "startVote", countdown: false }).ok).toBe(
      false,
    );
    expect(
      apply(seatedGame(), st, { type: "startVote", countdown: false }).ok,
    ).toBe(false);
  });

  it("pauses and resumes, ignoring ticks while paused", () => {
    let s = must(nominated(), st, { type: "startVote", countdown: false });
    let r = run(s, st, { type: "pauseVote" });
    expect(r.effects).toEqual([cancel]);
    s = r.state;
    expect(s.public.nomination!.paused).toBe(true);
    r = run(s, SYSTEM, { type: "tickVote" }); // a late timer firing
    expect(r.state.public.nomination!.lockedUpTo).toBe(1);
    expect(r.effects).toEqual([]);
    expect(apply(s, st, { type: "pauseVote" }).ok).toBe(false);
    r = run(s, st, { type: "resumeVote" });
    expect(r.effects).toEqual([schedule(1000)]);
    expect(r.state.public.nomination!.paused).toBe(false);
    expect(apply(r.state, st, { type: "resumeVote" }).ok).toBe(false);
  });

  it("restarts a paused countdown from the full pause", () => {
    let s = must(nominated(), st, { type: "startVote", countdown: true });
    s = must(s, st, { type: "pauseVote" });
    expect(run(s, st, { type: "resumeVote" }).effects).toEqual([
      schedule(4000),
    ]);
  });

  it("refuses to pause a vote that isn't running", () => {
    expect(apply(nominated(), st, { type: "pauseVote" }).ok).toBe(false);
  });

  it("stops: resets locks and the clock, keeps ballots", () => {
    let s = must(nominated(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" });
    const r = run(s, st, { type: "stopVote" });
    expect(r.effects).toEqual([cancel]);
    expect(r.state.public.nomination).toMatchObject({
      inProgress: false,
      paused: false,
      countingDown: false,
      lockedUpTo: 0,
    });
    expect(r.state.ballots.votes).toEqual({ s1: 1 });
    // ticks after a stop do nothing
    const after = run(r.state, SYSTEM, { type: "tickVote" });
    expect(after.state.public.nomination!.lockedUpTo).toBe(0);
    expect(after.effects).toEqual([]);
  });

  it("ignores ticks with no nomination", () => {
    const r = run(seatedGame(), SYSTEM, { type: "tickVote" });
    expect(r.effects).toEqual([]);
  });

  it("applies a new speed to the next schedule, within 500 to 4000", () => {
    let s = must(nominated(), st, { type: "setVotingSpeed", ms: 500 });
    s = must(s, st, { type: "setVotingSpeed", ms: 4000 });
    s = must(s, st, { type: "setVotingSpeed", ms: 2000 });
    expect(run(s, st, { type: "startVote", countdown: false }).effects).toEqual(
      [schedule(2000)],
    );
    for (const ms of [499, 4001, 1000.5, Number.NaN]) {
      expect(apply(s, st, { type: "setVotingSpeed", ms }).ok).toBe(false);
    }
    expect(
      apply(seatedGame(), st, { type: "setVotingSpeed", ms: 900 }).ok,
    ).toBe(false);
  });

  it("changes speed mid-vote from the next tick", () => {
    let s = must(nominated(), st, { type: "startVote", countdown: false });
    s = must(s, st, { type: "setVotingSpeed", ms: 700 });
    expect(run(s, SYSTEM, { type: "tickVote" }).effects).toEqual([
      schedule(700),
    ]);
  });
});

describe("locking while the clock runs", () => {
  it("locks players out in voting order as ticks arrive", () => {
    let s = nominated(); // order: s3, s4, s1, s2
    s = must(s, st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" }); // lockedUpTo 2: s3 locked
    expect(apply(s, as("p3"), { type: "vote", seat: "s3", value: 1 }).ok).toBe(
      false,
    );
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
  });
});

describe("ending a nomination", () => {
  const finish = (s: GameState) => {
    let g = must(s, st, { type: "startVote", countdown: false });
    for (let i = 0; i < 4; i++) g = must(g, SYSTEM, { type: "tickVote" });
    return g;
  };

  it("records names, counted votes, majority and kind", () => {
    let s = nominated();
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    s = must(s, as("p2"), { type: "vote", seat: "s2", value: 0 });
    s = must(s, SYSTEM, {
      type: "setMemberName",
      member: "p1",
      name: "Alicia",
    });
    s = must(finish(s), st, { type: "endNomination" });
    expect(s.public.nomination).toBeNull();
    expect(s.ballots).toEqual({ votes: {} });
    expect(s.grimoire.voteHistory).toEqual([
      {
        nominator: "s1",
        nominee: "s2",
        nominatorName: "Alicia",
        nomineeName: "Bob",
        nominatorMember: "p1",
        nomineeMember: "p2",
        day: 0,
        votes: { s1: 1, s2: 0, s3: 1 },
        voters: ["Cara", "Alicia"], // voting order: s3, s4, s1, s2
        voterMembers: ["p3", "p1"],
        count: 2,
        majority: 2, // four living seats
        kind: "execution",
        secret: false,
      },
    ]);
  });

  it("records who sat where, so history survives reseating, and the phase number", () => {
    let s = must(nominated(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(finish(s), st, { type: "endNomination", at: 5 });
    s = must(s, st, { type: "setPhase", time: "night" });
    s = must(s, st, { type: "setPhase", time: "day" });
    s = must(s, st, { type: "nominate", nominator: "s2", nominee: "s3" });
    s = must(s, as("p2"), { type: "vote", seat: "s2", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    // p1 leaves their seat after both votes
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    const [first, second] = s.grimoire.voteHistory;
    expect(first).toMatchObject({
      nominatorMember: "p1",
      nomineeMember: "p2",
      voterMembers: ["p1"],
      day: 0,
    });
    expect(second).toMatchObject({
      nominatorMember: "p2",
      nomineeMember: "p3",
      voterMembers: ["p2"],
      day: 1,
    });
  });

  it("records null for a seat nobody sat in", () => {
    let s = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s4",
      nominee: "s2",
    });
    s = must(s, st, { type: "vote", seat: "s4", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    expect(s.grimoire.voteHistory[0]).toMatchObject({
      nominatorMember: null,
      nomineeMember: "p2",
      voterMembers: [null],
    });
  });

  it("halves only the living for an execution, everyone for an exile", () => {
    const base = structuredClone(nominated());
    base.public.seatsById.s3.isDead = true;
    base.public.seatsById.s4.isDead = true;
    base.public.seatsById.s4.isDead = true;
    const end = { type: "endNomination", record: true } as const;
    const execution = must(base, st, end);
    expect(execution.grimoire.voteHistory[0]).toMatchObject({
      kind: "execution",
      majority: 1,
    });
    base.public.seatsById.s2.travellerRole = "bureaucrat";
    const exile = must(base, st, end);
    expect(exile.grimoire.voteHistory[0]).toMatchObject({
      kind: "exile",
      majority: 2,
    });
  });

  it("counts two-vote seats twice and lists the voter twice", () => {
    const base = structuredClone(nominated());
    base.public.seatsById.s1.hasTwoVotes = true;
    let s = must(base, as("p1"), { type: "vote", seat: "s1", value: 2 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    expect(s.grimoire.voteHistory[0]).toMatchObject({
      count: 3,
      voters: ["Cara", "Alice", "Alice"],
    });
  });

  it("counts only locked seats if the storyteller ends it early", () => {
    let s = nominated(); // order: s3, s4, s1, s2
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" }); // lockedUpTo 2: only s3 counts
    const r = run(s, st, { type: "endNomination", record: true });
    expect(r.effects).toEqual([cancel]);
    expect(r.state.grimoire.voteHistory[0]).toMatchObject({
      count: 1,
      votes: { s3: 1 },
    });
  });

  it("marks the record secret and keeps ballots private from other players", () => {
    let s = must(nominated(), st, {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    s = must(s, st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" });
    expect(view(s, "p1").ballots.votes).toEqual({ s1: 1 });
    expect(view(s, "spec").ballots.votes).toEqual({});
    expect(view(s, "st").ballots.votes).toEqual({ s1: 1, s3: 1 });
    s = must(s, st, { type: "endNomination", record: true });
    expect(s.grimoire.voteHistory[0].secret).toBe(true);
    expect(view(s, "p1").grimoire).toBeNull();
  });

  it("records only a vote that ran to the end, unless told otherwise", () => {
    // closed early: nothing recorded (as in the old app)
    let s = must(nominated(), st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" });
    s = must(s, st, { type: "endNomination" });
    expect(s.grimoire.voteHistory).toEqual([]);
    // never started: nothing recorded
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, st, { type: "endNomination" });
    expect(s.grimoire.voteHistory).toEqual([]);
    // ran to the end, but the storyteller cancels it
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(finish(s), st, { type: "endNomination", record: false });
    expect(s.grimoire.voteHistory).toEqual([]);
    // ran to the end: recorded, with the host's timestamp
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(finish(s), st, { type: "endNomination", at: 1_700_000_000_000 });
    expect(s.grimoire.voteHistory).toHaveLength(1);
    expect(s.grimoire.voteHistory[0].at).toBe(1_700_000_000_000);
    // without a timestamp the record has none
    s = must(s, st, { type: "nominate", nominator: "s2", nominee: "s1" });
    s = must(finish(s), st, { type: "endNomination" });
    expect(s.grimoire.voteHistory[1]).not.toHaveProperty("at");
  });

  describe("raising a hand during a nomination is a vote (#291)", () => {
    const hand = (seat: string, raised: boolean) =>
      ({ type: "raiseHand", seat, raised }) as const;

    it("starts every seat's hand down, leaving storytellers' hands alone", () => {
      let s = must(seatedGame(), as("p1"), hand("s1", true));
      s = must(s, st, { type: "raiseStorytellerHand", raised: true });
      s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
      expect(s.public.seatsById.s1.handRaised).toBe(false);
      expect(s.ballots.votes).toEqual({});
      expect(s.public.storytellerHands).toEqual(["st"]);
    });

    it("votes 1 for a hand up and 0 for a hand down, not the public flag", () => {
      let s = must(nominated(), as("p1"), hand("s1", true));
      expect(s.ballots.votes).toEqual({ s1: 1 });
      expect(s.public.seatsById.s1.handRaised).toBe(false);
      s = must(s, as("p1"), hand("s1", false));
      expect(s.ballots.votes).toEqual({ s1: 0 });
    });

    it("counts the hand in the recorded vote", () => {
      let s = must(nominated(), as("p3"), hand("s3", true));
      s = must(s, st, { type: "endNomination", record: true });
      expect(s.grimoire.voteHistory[0].votes).toEqual({ s3: 1 });
      expect(s.grimoire.voteHistory[0].count).toBe(1);
    });

    it("keeps a two-vote seat's 2 when its hand goes up again", () => {
      let s = must(seatedGame(), st, {
        type: "setTwoVotes",
        seat: "s1",
        hasTwoVotes: true,
      });
      s = must(s, st, { type: "nominate", nominator: "s3", nominee: "s2" });
      s = must(s, as("p1"), hand("s1", true));
      expect(s.ballots.votes.s1).toBe(1);
      s = must(s, as("p1"), { type: "vote", seat: "s1", value: 2 });
      s = must(s, as("p1"), hand("s1", true));
      expect(s.ballots.votes.s1).toBe(2);
      s = must(s, as("p1"), hand("s1", false));
      expect(s.ballots.votes.s1).toBe(0);
    });

    it("follows the vote rules: own seat, locks, ghost votes", () => {
      const s = structuredClone(nominated());
      expect(apply(s, as("p1"), hand("s3", true)).ok).toBe(false);
      // voting order after nominee s2: s3, s4, s1, s2. Lock up to s4.
      s.public.nomination!.lockedUpTo = 3;
      expect(apply(s, as("p3"), hand("s3", true))).toEqual({
        ok: false,
        error: "this vote is locked",
      });
      expect(apply(s, st, hand("s3", true)).ok).toBe(true);
      expect(apply(s, as("p1"), hand("s1", true)).ok).toBe(true);

      let dead = must(seatedGame(), st, {
        type: "setDead",
        seat: "s1",
        isDead: true,
      });
      dead = must(dead, st, {
        type: "setGhostVoteUsed",
        seat: "s1",
        used: true,
      });
      dead = must(dead, st, {
        type: "nominate",
        nominator: "s3",
        nominee: "s2",
      });
      expect(apply(dead, as("p1"), hand("s1", true))).toEqual({
        ok: false,
        error: "this seat has used its ghost vote",
      });
    });

    it("is a plain signal again once the nomination ends", () => {
      let s = must(nominated(), as("p1"), hand("s1", true));
      s = must(s, st, { type: "endNomination", record: false });
      expect(s.ballots.votes).toEqual({});
      s = must(s, as("p1"), hand("s1", true));
      expect(s.public.seatsById.s1.handRaised).toBe(true);
      expect(s.ballots.votes).toEqual({});
    });
  });

  it("can end a nomination left open at nightfall", () => {
    let s = must(nominated(), st, { type: "startVote", countdown: false });
    s = must(s, st, { type: "setPhase", time: "night" });
    s = must(s, st, { type: "endNomination" });
    expect(s.public.nomination).toBeNull();
  });
});
