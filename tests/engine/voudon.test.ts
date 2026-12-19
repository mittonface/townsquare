// The Voudon in play (#350): "Only you & the dead can vote. They don't need a
// vote token to do so. A 50% majority isn't required." A character rule
// (engine/characterRules.ts) the Voudon turns on, and the storytellers switch
// from its token; it switches off when the Voudon dies.
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  blockOutcome,
  blockStatus,
  checkTransition,
  todaysBlock,
  view,
} from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { ruleActive } from "../../engine/characterRules.ts";
import { barredByVoudon, majority, voudonVoting } from "../../engine/votes.ts";
import {
  SYSTEM,
  as,
  play,
  refused,
  run,
  seatedGame,
  type Step,
} from "./fixtures.ts";

const st = as("st");

/** seatedGame with p3 (s3) the Voudon. */
function withVoudon(state = seatedGame()): GameState {
  return run(state, [st, { type: "assignRole", seat: "s3", roleId: "voudon" }]);
}

const nominate = (s: GameState, nominator: string, nominee: string) =>
  run(s, [st, { type: "nominate", nominator, nominee }]);

/** Run the clock to the end and record the vote. */
function finish(s: GameState): GameState {
  let g = run(s, [st, { type: "startVote", countdown: false }]);
  for (let i = 0; i < g.public.seats.length; i++) {
    g = run(g, [SYSTEM, { type: "tickVote" }]);
  }
  return run(g, [st, { type: "endNomination" }]);
}

const kill = (s: GameState, seat: string, isDead = true) =>
  run(s, [st, { type: "setDead", seat, isDead }]);

describe("the Voudon's rules (#350)", () => {
  it("turn on when a Voudon is in play, for everyone to see", () => {
    const state = withVoudon();
    expect(state.public.characterRules).toEqual({ voudon: true });
    for (const viewer of ["st", "p1", "spec", null]) {
      expect(ruleActive(view(state, viewer), "voudon")).toBe(true);
    }
  });

  it("let only the Voudon and the dead vote on an execution", () => {
    const s = nominate(kill(withVoudon(), "s2"), "s1", "s1");
    // p1 is alive and not the Voudon: no vote, by vote or by hand, from anyone
    expect(refused(s, as("p1"), { type: "vote", seat: "s1", value: 1 })).toBe(
      "only the Voudon and the dead vote",
    );
    refused(s, as("p1"), { type: "raiseHand", seat: "s1", raised: true });
    refused(s, st, { type: "vote", seat: "s1", value: 1 });
    refused(s, st, { type: "vote", seat: "s4", value: 1 });
    // a hand down is harmless
    run(s, [as("p1"), { type: "vote", seat: "s1", value: 0 }]);
    // the dead and the Voudon vote
    run(
      s,
      [as("p2"), { type: "vote", seat: "s2", value: 1 }],
      [as("p3"), { type: "raiseHand", seat: "s3", raised: true }],
    );
    expect(barredByVoudon(view(s, "p1"), "s1")).toBe(true);
    expect(barredByVoudon(view(s, "p1"), "s2")).toBe(false);
    expect(barredByVoudon(view(s, "p1"), "s3")).toBe(false);
  });

  it("let the dead vote without spending their ghost votes, even a spent one", () => {
    let s = kill(withVoudon(), "s1");
    s = run(s, [st, { type: "setGhostVoteUsed", seat: "s1", used: true }]);
    s = kill(s, "s2");
    s = nominate(s, "s3", "s4");
    s = run(
      s,
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p2"), { type: "vote", seat: "s2", value: 1 }],
    );
    s = finish(s);
    expect(s.public.seatsById.s1.ghostVoteUsed).toBe(true); // as it was
    expect(s.public.seatsById.s2.ghostVoteUsed).toBe(false);
    expect(s.grimoire.voteHistory[0].count).toBe(2);
  });

  it("need no majority: the most votes goes on the block, a tie takes everyone off", () => {
    let s = kill(withVoudon(), "s1");
    expect(majority(s, false)).toBe(1);
    s = nominate(s, "s1", "s2");
    s = finish(run(s, [as("p3"), { type: "vote", seat: "s3", value: 1 }]));
    expect(s.grimoire.voteHistory[0].majority).toBe(1);
    expect(todaysBlock(s).onBlock?.seat).toBe("s2");
    expect(blockStatus(s)).toMatchObject({ toTie: 1, toBlock: 2 });
    // a tie at 1
    s = nominate(s, "s2", "s4");
    s = finish(run(s, [as("p1"), { type: "vote", seat: "s1", value: 1 }]));
    expect(todaysBlock(s)).toMatchObject({ onBlock: null, tied: true });
    // 2 beats it
    s = nominate(s, "s2", "s1");
    s = finish(
      run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 1 }],
        [as("p3"), { type: "vote", seat: "s3", value: 1 }],
      ),
    );
    expect(todaysBlock(s).onBlock).toMatchObject({ seat: "s1", votes: 2 });
  });

  it("need at least one vote to go on the block", () => {
    let s = nominate(withVoudon(), "s1", "s2");
    expect(blockStatus(s)).toMatchObject({ toTie: null, toBlock: 1 });
    s = finish(s);
    expect(s.grimoire.voteHistory[0].count).toBe(0);
    expect(todaysBlock(s)).toMatchObject({ onBlock: null, tied: false });
  });

  it("leave exiles alone: everyone votes, by the usual majority", () => {
    // s3 is the Voudon, a Traveller: nominating it is an exile
    let s = nominate(withVoudon(), "s1", "s3");
    expect(voudonVoting(s)).toBe(false);
    s = run(
      s,
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p2"), { type: "raiseHand", seat: "s2", raised: true }],
    );
    s = finish(s);
    expect(s.grimoire.voteHistory[0]).toMatchObject({
      kind: "exile",
      count: 2,
      majority: 2,
    });
  });

  it("drop the votes of the living when they start mid-vote", () => {
    let s = nominate(seatedGame(), "s1", "s2");
    s = run(
      s,
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [st, { type: "assignRole", seat: "s3", roleId: "voudon" }],
    );
    expect(s.ballots.votes.s1).toBe(0);
    // and of a voter brought back to life
    s = kill(s, "s2");
    s = run(s, [as("p2"), { type: "vote", seat: "s2", value: 1 }]);
    s = kill(s, "s2", false);
    expect(s.ballots.votes.s2).toBe(0);
  });

  it("are switched off and on again by a storyteller, and players vote as usual while off", () => {
    const state = withVoudon();
    refused(state, as("p3"), {
      type: "setCharacterRule",
      rule: "voudon",
      on: false,
    });
    let off = run(state, [
      st,
      { type: "setCharacterRule", rule: "voudon", on: false },
    ]);
    expect(off.public.characterRules).toEqual({ voudon: false });
    expect(majority(off, false)).toBe(2);
    off = nominate(off, "s1", "s2");
    run(off, [as("p1"), { type: "vote", seat: "s1", value: 1 }]);
    const on = run(state, [
      st,
      { type: "setCharacterRule", rule: "voudon", on: true },
    ]);
    expect(ruleActive(on, "voudon")).toBe(true);
  });

  it("switch off when the Voudon dies, and a storyteller can switch them back on", () => {
    const dead = kill(withVoudon(), "s3");
    expect(dead.public.characterRules).toEqual({ voudon: false });
    // other deaths and commands leave the storyteller's switch alone
    const back = run(
      dead,
      [st, { type: "setCharacterRule", rule: "voudon", on: true }],
      [st, { type: "setDead", seat: "s1", isDead: true }],
    );
    expect(ruleActive(back, "voudon")).toBe(true);
    // brought back to life, the Voudon's rules are on again
    const off = run(dead, [st, { type: "setDead", seat: "s3", isDead: false }]);
    expect(ruleActive(off, "voudon")).toBe(true);
    // a Voudon that comes into play dead starts with them off
    const late = run(
      seatedGame(),
      [st, { type: "setDead", seat: "s4", isDead: true }],
      [st, { type: "assignRole", seat: "s4", roleId: "voudon" }],
    );
    expect(late.public.characterRules).toEqual({ voudon: false });
  });

  it("end when the Voudon leaves play", () => {
    const state = withVoudon();
    for (const command of [
      { type: "assignRole", seat: "s3", roleId: "chef" },
      { type: "clearRoles" },
      { type: "resetGame" },
    ] as Command[]) {
      expect(run(state, [st, command]).public.characterRules).toEqual({});
    }
  });

  it("the step check catches rules that outlive the Voudon", () => {
    const state = withVoudon();
    const cmd: Command = { type: "setDead", seat: "s3", isDead: true };
    const bad = structuredClone(state);
    bad.public.seatsById.s3.isDead = true;
    expect(checkTransition(state, bad, cmd)).toEqual([
      "the Voudon's rules outlived the Voudon",
    ]);
  });

  it("keep a secret vote's block from players", () => {
    let s = run(withVoudon(), [
      st,
      { type: "setSetting", key: "secretVote", value: true },
    ]);
    s = kill(s, "s1");
    s = nominate(s, "s2", "s4");
    s = finish(run(s, [as("p1"), { type: "vote", seat: "s1", value: 1 }]));
    expect(view(s, "p2").block).toBeNull();
    expect(view(s, "st").block?.onBlock?.seat).toBe("s4");
  });

  it("let a Banshee killed by the Demon vote twice, spending nothing (#351)", () => {
    let s = run(
      withVoudon(),
      [st, { type: "assignRole", seat: "s1", roleId: "banshee" }],
      [st, { type: "setBansheeKilled", seat: "s1", killed: true }],
    );
    s = nominate(s, "s2", "s4");
    s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
    s = finish(s);
    expect(s.grimoire.voteHistory[0].count).toBe(2);
    expect(s.public.seatsById.s1.ghostVoteUsed).toBe(false);
    expect(todaysBlock(s).onBlock?.seat).toBe("s4");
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

/** The storyteller's marks: deaths, tokens, the Voudon and its switch. */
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
    weight: 2,
    arbitrary: fc
      .record({
        seat: seatArb,
        roleId: fc.constantFrom("voudon", "imp", null),
      })
      .map(
        ({ seat, roleId }): Move => [st, { type: "assignRole", seat, roleId }],
      ),
  },
  {
    weight: 2,
    arbitrary: fc
      .boolean()
      .map(
        (on): Move => [st, { type: "setCharacterRule", rule: "voudon", on }],
      ),
  },
  {
    weight: 1,
    arbitrary: fc
      .boolean()
      .map(
        (value): Move => [st, { type: "setSetting", key: "secretVote", value }],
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
  { weight: 5, arbitrary: fc.constant<Move>([SYSTEM, { type: "tickVote" }]) },
  { weight: 1, arbitrary: setupArb },
);

/** One nomination: marks, the nomination, its vote, and how it ends. */
const roundArb: fc.Arbitrary<Move[]> = fc
  .tuple(
    fc.array(setupArb, { maxLength: 4 }),
    fc.record({ nominator: seatArb, nominee: seatArb }),
    fc.array(duringArb, { maxLength: 16 }),
    fc.constantFrom<boolean | undefined>(true, true, false, undefined),
    fc.constantFrom(false, false, false, false, false, true),
  )
  .map(([setup, { nominator, nominee }, during, record, dawn]): Move[] => [
    ...setup,
    [st, { type: "nominate", nominator, nominee }],
    ...during,
    [
      st,
      record === undefined
        ? { type: "endNomination" }
        : { type: "endNomination", record },
    ],
    // now and then a new day
    ...(dawn
      ? ([
          [st, { type: "setPhase", time: "night" }],
          [st, { type: "setPhase", time: "day" }],
        ] as Move[])
      : []),
  ]);

/** The model's record of an execution vote: its count, and what it needed. */
interface Tally {
  nominee: string;
  count: number;
  needed: number;
}

/**
 * The model's block, worked out here and not from engine/votes.ts: the
 * most votes among the executions that reached what they needed (1 under
 * the Voudon's rules, else half the living), and nobody on a tie.
 */
function modelBlock(tallies: Tally[]): { seat: string | null; tied: boolean } {
  let best: Tally | null = null;
  let tied = false;
  for (const t of tallies) {
    if (t.count < t.needed) continue;
    if (!best || t.count > best.count) {
      best = t;
      tied = false;
    } else if (t.count === best.count) tied = true;
  }
  return { seat: tied ? null : best?.nominee ?? null, tied };
}

describe("the Voudon's rules over random vote sequences (#350)", () => {
  it("only the Voudon and the dead vote, the dead spend nothing, and the most votes takes the block", () => {
    const stats = { voudonRecords: 0, blocked: 0, ties: 0, normal: 0 };
    fc.assert(
      fc.property(
        fc.array(roundArb, { minLength: 1, maxLength: 12 }),
        (rounds) => {
          const steps: Step[] = rounds.flat();
          let tallies: Tally[] = [];
          let day = -1;
          // the Voudon in the empty seat s4 to start with
          const start = run(seatedGame(), [
            st,
            { type: "assignRole", seat: "s4", roleId: "voudon" },
          ]);
          play(start, steps, (next, prev, [actor, command]) => {
            if (next.public.phase.number !== day) {
              day = next.public.phase.number;
              tallies = [];
            }
            const rules = ruleActive(next, "voudon");
            const nomination = next.public.nomination;
            const exile =
              !!nomination &&
              next.public.seatsById[nomination.nominee].travellerRole != null;
            // only the Voudon and the dead hold a vote under its rules
            if (nomination && rules && !exile) {
              for (const [seat, value] of Object.entries(next.ballots.votes)) {
                if (!value) continue;
                const s = next.public.seatsById[seat];
                expect(s.isDead || s.travellerRole === "voudon").toBe(true);
              }
            }
            if (
              (command.type === "vote" || command.type === "raiseHand") &&
              actor.kind === "member" &&
              prev.public.nomination
            ) {
              const s = prev.public.seatsById[command.seat];
              const voted =
                command.type === "vote" ? command.value > 0 : command.raised;
              const p = prev.public.nomination;
              const ex = prev.public.seatsById[p.nominee].travellerRole != null;
              if (voted && ruleActive(prev, "voudon") && !ex) {
                expect(s.isDead || s.travellerRole === "voudon").toBe(true);
              }
            }
            if (command.type !== "endNomination") return;
            const before = prev.public.nomination!;
            const prevExile =
              prev.public.seatsById[before.nominee].travellerRole != null;
            const recorded =
              next.grimoire.voteHistory.length >
              prev.grimoire.voteHistory.length;
            const voudon = ruleActive(prev, "voudon") && !prevExile;
            // the dead never spend a ghost vote under the Voudon's rules
            if (voudon) {
              for (const seat of SEATS) {
                expect(next.public.seatsById[seat].ghostVoteUsed).toBe(
                  prev.public.seatsById[seat].ghostVoteUsed,
                );
              }
            }
            if (!recorded || prevExile) return;
            const record = next.grimoire.voteHistory.at(-1)!;
            const living = SEATS.filter(
              (seat) => !prev.public.seatsById[seat].isDead,
            ).length;
            const needed = voudon ? 1 : Math.max(1, Math.ceil(living / 2));
            expect(record.majority).toBe(needed);
            // what the panel said this count would do
            const said = blockOutcome(blockStatus(prev), record.count, false);
            const was = modelBlock(tallies);
            tallies.push({
              nominee: before.nominee,
              count: record.count,
              needed,
            });
            const now = modelBlock(tallies);
            const block = todaysBlock(next);
            expect(block.onBlock?.seat ?? null).toBe(now.seat);
            expect(block.tied).toBe(now.tied);
            if (said === "block") expect(now.seat).toBe(before.nominee);
            if (said === "tie") expect(now).toEqual({ seat: null, tied: true });
            if (said === "none") expect(now).toEqual(was);
            if (voudon) {
              stats.voudonRecords++;
              if (said === "block") stats.blocked++;
              if (said === "tie") stats.ties++;
            } else stats.normal++;
          });
        },
      ),
      { numRuns: 600 },
    );
    // the search reaches the interesting cases
    expect(stats.voudonRecords).toBeGreaterThan(100);
    expect(stats.blocked).toBeGreaterThan(40);
    expect(stats.ties).toBeGreaterThan(5);
    expect(stats.normal).toBeGreaterThan(100);
  }, 60_000);
});
