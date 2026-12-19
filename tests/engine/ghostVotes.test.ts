import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkTransition,
  ghostVotesSpent,
  view,
} from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { SYSTEM, as, must, play, seatedGame, type Step } from "./fixtures.ts";

/**
 * A dead player's ghost vote is spent when they vote (#361): recording an
 * execution vote spends the token of every dead seat whose counted vote was
 * 1 or 2, in the same command.
 */

const st = as("st");

/** s1 dead (ghost vote unused), nomination s3 → s2; voting order s3, s4, s1, s2. */
function deadVoter(): GameState {
  let s = must(seatedGame(), st, { type: "setDead", seat: "s1", isDead: true });
  s = must(s, st, { type: "nominate", nominator: "s3", nominee: "s2" });
  return s;
}

const finish = (s: GameState) => {
  let g = must(s, st, { type: "startVote", countdown: false });
  for (let i = 0; i < 4; i++) g = must(g, SYSTEM, { type: "tickVote" });
  return g;
};

const used = (s: GameState, seat = "s1") =>
  s.public.seatsById[seat].ghostVoteUsed;

describe("spending ghost votes (#361)", () => {
  it("spends a dead seat's ghost vote when a vote it voted in is recorded", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = finish(s);
    expect(used(s)).toBe(false); // nothing spent until it is recorded
    s = must(s, st, { type: "endNomination" });
    expect(used(s)).toBe(true);
    expect(s.grimoire.voteHistory[0].votes.s1).toBe(1);
  });

  it("spends it for a two-vote dead seat voting 2, once", () => {
    const base = structuredClone(deadVoter());
    base.public.seatsById.s1.hasTwoVotes = true;
    let s = must(base, as("p1"), { type: "vote", seat: "s1", value: 2 });
    s = must(finish(s), st, { type: "endNomination" });
    expect(used(s)).toBe(true);
  });

  it("spends it when the storyteller recorded the vote early or set the ballot", () => {
    let s = must(deadVoter(), st, { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "endNomination", record: true });
    expect(used(s)).toBe(true);
  });

  it("spends it for a hand raised as the vote (#291)", () => {
    let s = must(deadVoter(), as("p1"), {
      type: "raiseHand",
      seat: "s1",
      raised: true,
    });
    s = must(finish(s), st, { type: "endNomination" });
    expect(used(s)).toBe(true);
  });

  it("spends nothing for a hand raised then lowered before it locked", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 0 });
    s = must(finish(s), st, { type: "endNomination" });
    expect(used(s)).toBe(false);
  });

  it("spends nothing for a vote that never counted (ended before its seat locked)", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, st, { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" }); // only s3 counts
    s = must(s, st, { type: "endNomination", record: true });
    expect(s.grimoire.voteHistory[0].votes).not.toHaveProperty("s1");
    expect(used(s)).toBe(false);
  });

  it("spends nothing for a nomination closed without being recorded", () => {
    const s = must(deadVoter(), as("p1"), {
      type: "vote",
      seat: "s1",
      value: 1,
    });
    // ran to the end, but cancelled
    let c = must(finish(s), st, { type: "endNomination", record: false });
    expect(c.grimoire.voteHistory).toEqual([]);
    expect(used(c)).toBe(false);
    // closed early, so not recorded by default
    c = must(s, st, { type: "endNomination" });
    expect(used(c)).toBe(false);
  });

  it("spends nothing on an exile: Travellers' exiles don't use vote tokens", () => {
    let s = must(deadVoter(), st, {
      type: "assignRole",
      seat: "s2",
      roleId: "bureaucrat",
    });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    expect(s.grimoire.voteHistory[0].kind).toBe("exile");
    expect(used(s)).toBe(false);
  });

  it("spends nothing for the living, and leaves a spent token spent", () => {
    let s = must(deadVoter(), as("p3"), { type: "vote", seat: "s3", value: 1 });
    s = must(s, st, { type: "setGhostVoteUsed", seat: "s1", used: true });
    s = must(s, st, { type: "vote", seat: "s1", value: 1 }); // storyteller's override
    s = must(finish(s), st, { type: "endNomination" });
    expect(used(s, "s3")).toBe(false);
    expect(used(s)).toBe(true);
  });

  it("then refuses the dead seat's next execution vote, but not an exile", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    const again = must(s, st, {
      type: "nominate",
      nominator: "s3",
      nominee: "s4",
    });
    expect(
      apply(again, as("p1"), { type: "vote", seat: "s1", value: 1 }),
    ).toEqual({ ok: false, error: "this seat has used its ghost vote" });
    let exile = must(s, st, {
      type: "assignRole",
      seat: "s4",
      roleId: "bureaucrat",
    });
    exile = must(exile, st, {
      type: "nominate",
      nominator: "s3",
      nominee: "s4",
    });
    expect(
      apply(exile, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok,
    ).toBe(true);
  });

  it("lets the storyteller restore it by hand", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    s = must(s, st, { type: "setGhostVoteUsed", seat: "s1", used: false });
    expect(used(s)).toBe(false);
    s = must(s, st, { type: "nominate", nominator: "s3", nominee: "s4" });
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
  });

  it("shows every viewer the spent token right after the vote", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(finish(s), st, { type: "endNomination" });
    for (const viewer of ["st", "p1", "p2", "spec"]) {
      expect(view(s, viewer).public.seatsById.s1.ghostVoteUsed).toBe(true);
    }
  });

  it("names the seats it would spend for the open nomination", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    expect(ghostVotesSpent(s)).toEqual(["s1"]);
    expect(ghostVotesSpent(seatedGame())).toEqual([]);
  });

  it("the step check catches an end that didn't spend, or spent wrongly", () => {
    let s = must(deadVoter(), as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = finish(s);
    const end: Command = { type: "endNomination" };
    const next = must(s, st, end);
    expect(checkTransition(s, next, end)).toEqual([]);
    const kept = structuredClone(next);
    kept.public.seatsById.s1.ghostVoteUsed = false;
    expect(checkTransition(s, kept, end)).toEqual([
      "seat s1 voted dead but kept its ghost vote",
    ]);
    const extra = structuredClone(next);
    extra.public.seatsById.s3.ghostVoteUsed = true;
    expect(checkTransition(s, extra, end)).toEqual([
      "seat s3's ghost vote changed without being spent",
    ]);
  });
});

describe("restoreGhostVotes (the Ferryman, #357)", () => {
  /** s1 and s2 dead and spent; s3 alive. */
  function spent(): GameState {
    let s = seatedGame();
    for (const seat of ["s1", "s2"]) {
      s = must(s, st, { type: "setDead", seat, isDead: true });
      s = must(s, st, { type: "setGhostVoteUsed", seat, used: true });
    }
    return s;
  }

  it("restores every dead seat's vote token at once", () => {
    const s = must(spent(), st, { type: "restoreGhostVotes", announce: false });
    expect(used(s, "s1")).toBe(false);
    expect(used(s, "s2")).toBe(false);
    expect(s.public.ghostVotesRestored).toBeNull();
  });

  it("leaves the living alone, and works again and again", () => {
    const s = spent();
    s.public.seatsById.s3.ghostVoteUsed = true; // can't happen, but untouched
    const cmd: Command = { type: "restoreGhostVotes", announce: false };
    const next = must(s, st, cmd);
    expect(used(next, "s3")).toBe(true);
    expect(checkTransition(s, next, cmd)).toEqual([]);
    const again = must(next, st, cmd);
    expect(again.public.seatsById).toEqual(next.public.seatsById);
  });

  it("announces to everyone only when asked, as news each time", () => {
    let s = must(spent(), st, { type: "restoreGhostVotes", announce: true });
    const first = s.public.ghostVotesRestored;
    expect(first).toEqual({ version: s.version });
    for (const viewer of ["st", "p1", "p2", "spec"]) {
      expect(view(s, viewer).public.ghostVotesRestored).toEqual(first);
    }
    s = must(s, st, { type: "restoreGhostVotes", announce: true });
    expect(s.public.ghostVotesRestored?.version).toBeGreaterThan(
      first!.version,
    );
  });

  it("is the storyteller's alone", () => {
    for (const who of ["p1", "p3", "spec"]) {
      expect(
        apply(spent(), as(who), { type: "restoreGhostVotes", announce: true })
          .ok,
      ).toBe(false);
    }
  });

  it("lets a restored dead seat vote again", () => {
    let s = must(spent(), st, { type: "restoreGhostVotes", announce: false });
    s = must(s, st, { type: "nominate", nominator: "s3", nominee: "s4" });
    expect(apply(s, as("p1"), { type: "vote", seat: "s1", value: 1 }).ok).toBe(
      true,
    );
  });

  it("the step check catches a dead seat left spent, or a living one changed", () => {
    const s = spent();
    const cmd: Command = { type: "restoreGhostVotes", announce: false };
    const next = must(s, st, cmd);
    const left = structuredClone(next);
    left.public.seatsById.s2.ghostVoteUsed = true;
    expect(checkTransition(s, left, cmd)).toHaveLength(1);
    const living = structuredClone(next);
    living.public.seatsById.s3.ghostVoteUsed = true;
    expect(checkTransition(s, living, cmd)).toHaveLength(1);
  });
});

// ------------------------------------------------------------------ property

const SEATS = ["s1", "s2", "s3", "s4"] as const;
const OCCUPANT: Record<string, string> = { s1: "p1", s2: "p2", s3: "p3" };
const seatArb = fc.constantFrom(...SEATS);

/** Who sends a vote for `seat`: its occupant, or the storyteller. */
const voterArb = (seat: string) =>
  OCCUPANT[seat]
    ? fc.constantFrom<Actor>(as(OCCUPANT[seat]), as(OCCUPANT[seat]), st)
    : fc.constant<Actor>(st);

type Move = [Actor, Command];

/** The storyteller's marks between nominations: deaths, tokens, Travellers. */
const setupArb: fc.Arbitrary<Move> = fc.oneof(
  {
    weight: 4,
    arbitrary: fc
      .record({ seat: seatArb, isDead: fc.constantFrom(true, true, false) })
      .map(({ seat, isDead }): Move => [st, { type: "setDead", seat, isDead }]),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({ seat: seatArb, used: fc.boolean() })
      .map(
        ({ seat, used }): Move => [
          st,
          { type: "setGhostVoteUsed", seat, used },
        ],
      ),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({ seat: seatArb, hasTwoVotes: fc.boolean() })
      .map(
        ({ seat, hasTwoVotes }): Move => [
          st,
          { type: "setTwoVotes", seat, hasTwoVotes },
        ],
      ),
  },
  {
    weight: 1,
    arbitrary: fc
      .record({
        seat: seatArb,
        roleId: fc.constantFrom("bureaucrat", "imp", null),
      })
      .map(
        ({ seat, roleId }): Move => [st, { type: "assignRole", seat, roleId }],
      ),
  },
);

/** During a nomination: ballots, hands, the clock, and the odd mark. */
const duringArb: fc.Arbitrary<Move> = fc.oneof(
  {
    weight: 8,
    arbitrary: seatArb.chain((seat) =>
      fc
        .tuple(voterArb(seat), fc.constantFrom<0 | 1 | 2>(0, 1, 1, 2))
        .map(([actor, value]): Move => [actor, { type: "vote", seat, value }]),
    ),
  },
  {
    weight: 3,
    arbitrary: seatArb.chain((seat) =>
      fc
        .tuple(voterArb(seat), fc.boolean())
        .map(
          ([actor, raised]): Move => [
            actor,
            { type: "raiseHand", seat, raised },
          ],
        ),
    ),
  },
  {
    weight: 1,
    arbitrary: fc
      .boolean()
      .map((countdown): Move => [st, { type: "startVote", countdown }]),
  },
  { weight: 4, arbitrary: fc.constant<Move>([SYSTEM, { type: "tickVote" }]) },
  { weight: 1, arbitrary: fc.constant<Move>([st, { type: "stopVote" }]) },
  { weight: 1, arbitrary: setupArb },
);

/** One nomination: marks, the nomination, its vote, and how it ends. */
const roundArb: fc.Arbitrary<Move[]> = fc
  .tuple(
    fc.array(setupArb, { maxLength: 4 }),
    fc.record({ nominator: seatArb, nominee: seatArb }),
    fc.array(duringArb, { maxLength: 16 }),
    fc.constantFrom<boolean | undefined>(true, true, false, undefined),
  )
  .map(([setup, { nominator, nominee }, during, record]): Move[] => [
    ...setup,
    [st, { type: "nominate", nominator, nominee }],
    ...during,
    [
      st,
      record === undefined
        ? { type: "endNomination" }
        : { type: "endNomination", record },
    ],
  ]);

/**
 * The model, worked out here from the state before the end and not from the
 * engine's votes.ts: the seats whose votes the end counts, by voting order.
 */
function counted(state: GameState): string[] {
  const nomination = state.public.nomination!;
  const { seats } = state.public;
  const i = seats.indexOf(nomination.nominee);
  const order = [...seats.slice(i + 1), ...seats.slice(0, i + 1)];
  return nomination.lockedUpTo === 0
    ? order
    : order.slice(0, nomination.lockedUpTo - 1);
}

const isExileOf = (state: GameState, nominee: string) =>
  state.public.seatsById[nominee].travellerRole != null;

describe("ghost votes over random vote sequences (#361)", () => {
  it("only a recorded execution spends, and it spends every dead counted vote", () => {
    const stats = { spent: 0, exiles: 0, unrecorded: 0, lowered: 0 };
    fc.assert(
      fc.property(
        fc.array(roundArb, { minLength: 1, maxLength: 8 }),
        (rounds) => {
          // each seat's token as the model says it should be
          const model: Record<string, boolean> = {};
          for (const seat of SEATS) model[seat] = false;
          const steps: Step[] = rounds.flat();
          play(seatedGame(), steps, (next, prev, [actor, command]) => {
            if (command.type === "setGhostVoteUsed") {
              model[command.seat] = command.used;
            }
            if (command.type === "endNomination") {
              const recorded =
                next.grimoire.voteHistory.length >
                prev.grimoire.voteHistory.length;
              const exile = isExileOf(prev, prev.public.nomination!.nominee);
              if (!recorded) stats.unrecorded++;
              if (recorded && exile) stats.exiles++;
              for (const seat of counted(prev)) {
                const vote = prev.ballots.votes[seat] ?? 0;
                if (vote === 0 && seat in prev.ballots.votes) stats.lowered++;
                const dead = prev.public.seatsById[seat].isDead;
                if (recorded && !exile && vote > 0 && dead) {
                  if (!model[seat]) stats.spent++;
                  model[seat] = true;
                }
              }
            }
            if (
              command.type === "vote" &&
              actor.kind === "member" &&
              actor.id !== "st"
            ) {
              // a player never votes on an execution with a spent ghost vote
              const seat = prev.public.seatsById[command.seat];
              const exile = isExileOf(prev, prev.public.nomination!.nominee);
              expect(seat.isDead && seat.ghostVoteUsed && !exile).toBe(false);
            }
            for (const seat of SEATS) {
              expect(next.public.seatsById[seat].ghostVoteUsed, seat).toBe(
                model[seat],
              );
            }
          });
        },
      ),
      { numRuns: 300 },
    );
    // the search reaches the interesting cases
    expect(stats.spent).toBeGreaterThan(50);
    expect(stats.exiles).toBeGreaterThan(5);
    expect(stats.unrecorded).toBeGreaterThan(20);
    expect(stats.lowered).toBeGreaterThan(20);
  });
});
