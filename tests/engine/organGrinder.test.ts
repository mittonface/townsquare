import { describe, expect, it } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkInvariants,
  view,
  votesSecret,
} from "../../engine/index.ts";
import type {
  Actor,
  Command,
  GameState,
  GameView,
} from "../../engine/index.ts";
import { ruleActive } from "../../engine/characterRules.ts";
import { as, must, refused, run, SYSTEM, seatedGame } from "./fixtures.ts";

/**
 * The Organ Grinder (#356): a hidden character rule. While it's on, votes
 * are secret to players exactly as with the Secret Vote setting: their own
 * ballot only, no block or thresholds, no marked seat, and a vote token a
 * secret vote spent shown only at nightfall. Its state is the grimoire's
 * alone, so no player or spectator can tell the Organ Grinder is in play.
 */

const st = as("st");
// seatedGame: Alice s1 (p1), Bob s2 (p2), Cara s3 (p3), Dan s4 (empty)
const OTHERS = ["p1", "p2", "p3", "spec", "nobody"];

/** seatedGame with `roleId` in Dan's seat, s4. */
const withRole = (roleId: string, state = seatedGame()) =>
  run(state, [st, { type: "assignRole", seat: "s4", roleId }]);

const withGrinder = () => withRole("organgrinder");

/** A recorded nomination of `nominee` with `yes` voting 1. */
const recorded = (state: GameState, nominee: string, yes: string[]) => {
  let s = must(state, st, { type: "nominate", nominator: "s1", nominee });
  for (const seat of yes) s = must(s, st, { type: "vote", seat, value: 1 });
  return must(s, st, { type: "endNomination", record: true });
};

describe("the Organ Grinder's rule (#356)", () => {
  it("turns on when the Organ Grinder is in play, in the grimoire only", () => {
    const state = withGrinder();
    expect(state.grimoire.characterRules).toEqual({ organGrinder: true });
    expect(state.public.characterRules).toEqual({});
    expect(ruleActive(state, "organGrinder")).toBe(true);
    expect(votesSecret(state)).toBe(true);
    // the manual setting is untouched
    expect(state.public.settings.secretVote).toBe(false);
    // the storyteller sees the rule; nobody else does, only its effect
    const stView = view(state, "st");
    expect(ruleActive(stView, "organGrinder")).toBe(true);
    expect(stView.public.settings.secretVote).toBe(false);
    for (const viewer of OTHERS) {
      const v = view(state, viewer);
      expect(ruleActive(v, "organGrinder")).toBe(false);
      expect(v.public.settings.secretVote).toBe(true);
      expect(votesSecret(v)).toBe(true);
      expect(JSON.stringify(v)).not.toMatch(/organ/i);
    }
  });

  it("is the storytellers' to switch, while the Organ Grinder is in play", () => {
    const state = withGrinder();
    for (const who of ["p1", "spec"]) {
      refused(state, as(who), {
        type: "setCharacterRule",
        rule: "organGrinder",
        on: false,
      });
    }
    const off = run(state, [
      st,
      { type: "setCharacterRule", rule: "organGrinder", on: false },
    ]);
    expect(off.grimoire.characterRules).toEqual({ organGrinder: false });
    expect(votesSecret(off)).toBe(false);
    // off, it returns to the storytellers' own setting
    const manual = run(off, [
      st,
      { type: "setSetting", key: "secretVote", value: true },
    ]);
    expect(votesSecret(manual)).toBe(true);
    expect(
      refused(seatedGame(), st, {
        type: "setCharacterRule",
        rule: "organGrinder",
        on: true,
      }),
    ).toMatch(/Organ Grinder isn't in play/);
  });

  it("switches off when the Organ Grinder dies (a storyteller can switch it back on), ends when it leaves play, and starts again on return", () => {
    const state = withGrinder();
    const dead = run(state, [
      st,
      { type: "setDead", seat: "s4", isDead: true },
    ]);
    // off, but still listed (hidden): the switch stays on the dead token (#350)
    expect(dead.grimoire.characterRules).toEqual({ organGrinder: false });
    expect(dead.public.characterRules).toEqual({});
    expect(votesSecret(dead)).toBe(false);
    const back = run(dead, [
      st,
      { type: "setCharacterRule", rule: "organGrinder", on: true },
    ]);
    expect(votesSecret(back)).toBe(true);
    const revived = run(dead, [
      st,
      { type: "setDead", seat: "s4", isDead: false },
    ]);
    expect(revived.grimoire.characterRules).toEqual({ organGrinder: true });
    const other = run(state, [
      st,
      { type: "assignRole", seat: "s4", roleId: "poisoner" },
    ]);
    expect(other.grimoire.characterRules).toEqual({});
    const reset = run(state, [st, { type: "resetGame" }]);
    expect(reset.grimoire.characterRules).toEqual({});
  });

  it("hides the marked seat and the block from players all day, not from storytellers", () => {
    // an open vote earlier today put Bob on the block
    let state = recorded(seatedGame(), "s2", ["s1", "s2", "s3"]);
    state = must(state, st, { type: "markSeat", seat: "s2" });
    expect(view(state, "p1").block?.onBlock?.seat).toBe("s2");
    expect(view(state, "p1").public.markedSeat).toBe("s2");
    // then the Organ Grinder comes into play: nothing more for players
    state = withRole("organgrinder", state);
    for (const viewer of OTHERS) {
      const v = view(state, viewer);
      expect(v.block).toBeNull();
      expect(v.public.markedSeat).toBeNull();
    }
    const stView = view(state, "st");
    expect(stView.block?.onBlock?.seat).toBe("s2");
    expect(stView.public.markedSeat).toBe("s2");
    // switched off, players see them again (no secret vote today)
    const off = must(state, st, {
      type: "setCharacterRule",
      rule: "organGrinder",
      on: false,
    });
    expect(view(off, "p1").block?.onBlock?.seat).toBe("s2");
    expect(view(off, "p1").public.markedSeat).toBe("s2");
  });

  it("shows a player only their own ballot, and records the vote as secret", () => {
    let state = withGrinder();
    state = must(state, st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    state = must(state, as("p1"), { type: "vote", seat: "s1", value: 1 });
    state = must(state, as("p3"), { type: "vote", seat: "s3", value: 1 });
    expect(view(state, "p1").ballots.votes).toEqual({ s1: 1 });
    expect(view(state, "p2").ballots.votes).toEqual({});
    expect(view(state, "spec").ballots.votes).toEqual({});
    expect(view(state, "st").ballots.votes).toEqual({ s1: 1, s3: 1 });
    state = must(state, st, { type: "endNomination", record: true });
    expect(state.grimoire.voteHistory[0].secret).toBe(true);
    // the Organ Grinder dies: the vote today was still secret
    state = must(state, st, { type: "setDead", seat: "s4", isDead: true });
    expect(votesSecret(state)).toBe(false);
    expect(view(state, "p1").block).toBeNull();
  });

  it("hides a vote token it spent from everyone but its player until nightfall", () => {
    let state = withGrinder();
    state = must(state, st, { type: "setDead", seat: "s1", isDead: true });
    state = recorded(state, "s2", ["s1"]);
    expect(state.public.seatsById.s1.ghostVoteUsed).toBe(true);
    expect(view(state, "p1").public.seatsById.s1.ghostVoteUsed).toBe(true);
    expect(view(state, "st").public.seatsById.s1.ghostVoteUsed).toBe(true);
    for (const viewer of ["p2", "p3", "spec", "nobody"]) {
      expect(view(state, viewer).public.seatsById.s1.ghostVoteUsed).toBe(false);
    }
    // still hidden once the rule is switched off: that vote was secret
    state = must(state, st, {
      type: "setCharacterRule",
      rule: "organGrinder",
      on: false,
    });
    expect(view(state, "p2").public.seatsById.s1.ghostVoteUsed).toBe(false);
    state = must(state, st, { type: "setPhase", time: "night" });
    expect(view(state, "p2").public.seatsById.s1.ghostVoteUsed).toBe(true);
  });

  it("keeps an exile's ballots secret too", () => {
    let state = withGrinder();
    state = must(state, st, {
      type: "assignRole",
      seat: "s3",
      roleId: "beggar",
    });
    state = must(state, st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s3",
    });
    state = must(state, as("p2"), { type: "vote", seat: "s2", value: 1 });
    expect(view(state, "p1").ballots.votes).toEqual({});
  });
});

// ------------------------------------------------- indistinguishable views

/** Seats other than the Organ Grinder's (s4), so it stays alive. */
const SEATS = ["s1", "s2", "s3"] as const;
const anySeat = fc.constantFrom("s1", "s2", "s3", "s4");

type Step = [Actor, Command];
const w = (arbitrary: fc.Arbitrary<Step>, weight: number) => ({
  arbitrary,
  weight,
});

/** Voting and its marks, by whoever may send them. */
const stepArb: fc.Arbitrary<Step> = fc.oneof(
  w(
    fc
      .tuple(anySeat, anySeat)
      .map(
        ([nominator, nominee]): Step => [
          st,
          { type: "nominate", nominator, nominee },
        ],
      ),
    3,
  ),
  // a ballot, by its seat's player (the storyteller for Dan's empty seat)
  w(
    fc
      .tuple(fc.integer({ min: 0, max: 3 }), fc.constantFrom(0, 1, 1, 2))
      .map(
        ([i, value]): Step => [
          i === 3 ? st : as(`p${i + 1}`),
          { type: "vote", seat: `s${i + 1}`, value: value as 0 | 1 | 2 },
        ],
      ),
    8,
  ),
  w(fc.constant<Step>([st, { type: "startVote", countdown: false }]), 1),
  w(fc.constant<Step>([SYSTEM, { type: "tickVote" }]), 2),
  w(
    fc.option(fc.boolean(), { nil: undefined, freq: 3 }).map(
      (record): Step => [
        st,
        {
          type: "endNomination",
          ...(record === undefined ? {} : { record }),
        },
      ],
    ),
    1,
  ),
  w(fc.constant<Step>([st, { type: "endNomination", record: true }]), 2),
  w(
    fc
      .option(anySeat, { nil: null })
      .map((seat): Step => [st, { type: "markSeat", seat }]),
    1,
  ),
  w(
    fc
      .tuple(fc.constantFrom(...SEATS), fc.boolean())
      .map(([seat, isDead]): Step => [st, { type: "setDead", seat, isDead }]),
    2,
  ),
  w(
    fc
      .tuple(fc.constantFrom(...SEATS), fc.boolean())
      .map(
        ([seat, used]): Step => [st, { type: "setGhostVoteUsed", seat, used }],
      ),
    1,
  ),
  w(
    fc
      .tuple(fc.integer({ min: 1, max: 3 }), fc.boolean())
      .map(
        ([i, raised]): Step => [
          as(`p${i}`),
          { type: "raiseHand", seat: `s${i}`, raised },
        ],
      ),
    1,
  ),
  w(
    fc.constantFrom<Step>(
      [st, { type: "setPhase", time: "night" }],
      [st, { type: "setPhase", time: "day" }],
      [st, { type: "restoreGhostVotes", announce: false }],
    ),
    1,
  ),
);

/** Apply the same steps to both games: accepted or refused alike. */
function compareAlong(
  a: GameState,
  b: GameState,
  steps: [Actor, Command][],
  same: (a: GameState, b: GameState) => void,
) {
  same(a, b);
  for (const [actor, command] of steps) {
    const ra = apply(a, actor, command);
    const rb = apply(b, actor, command);
    expect(ra.ok, command.type).toBe(rb.ok);
    if (!ra.ok || !rb.ok) continue;
    a = ra.state;
    b = rb.state;
    expect(checkInvariants(a)).toEqual([]);
    expect(checkInvariants(b)).toEqual([]);
    same(a, b);
  }
}

const sameForOthers = (a: GameState, b: GameState) => {
  for (const viewer of OTHERS) {
    const va: GameView = view(a, viewer);
    expect(va, `view of ${viewer}`).toEqual(view(b, viewer));
  }
};

describe("the Organ Grinder's rule is invisible to players (#356)", () => {
  it("switched off, no player or spectator view differs from a game without an Organ Grinder", () => {
    const grinder = run(withGrinder(), [
      st,
      { type: "setCharacterRule", rule: "organGrinder", on: false },
    ]);
    // the same number of commands: a storyteller setting left as it was
    const poisoner = run(withRole("poisoner"), [
      st,
      { type: "setSetting", key: "secretVote", value: false },
    ]);
    fc.assert(
      fc.property(
        fc.array(stepArb, { minLength: 10, maxLength: 40 }),
        (steps) => compareAlong(grinder, poisoner, steps, sameForOthers),
      ),
      { numRuns: 150 },
    );
  }, 60_000);

  it("switched on, a player's view is the same as with the Secret Vote setting", () => {
    const grinder = run(withGrinder(), [
      st,
      { type: "setSetting", key: "secretVote", value: false },
    ]);
    const secretVote = run(withRole("poisoner"), [
      st,
      { type: "setSetting", key: "secretVote", value: true },
    ]);
    fc.assert(
      fc.property(
        fc.array(stepArb, { minLength: 10, maxLength: 40 }),
        (steps) => compareAlong(grinder, secretVote, steps, sameForOthers),
      ),
      { numRuns: 150 },
    );
  }, 60_000);

  it("the search reaches secret votes recorded, spent tokens and marks", () => {
    const seen = { recorded: 0, spentHidden: 0, marked: 0, blocked: 0 };
    const samples = fc.sample(
      fc.array(stepArb, { minLength: 10, maxLength: 40 }),
      {
        numRuns: 150,
        seed: 7,
      },
    );
    for (const steps of samples) {
      let state = withGrinder();
      const reached = new Set<keyof typeof seen>();
      for (const [actor, command] of steps) {
        const r = apply(state, actor, command);
        if (!r.ok) continue;
        state = r.state;
        if (state.grimoire.voteHistory.some((v) => v.secret)) {
          reached.add("recorded");
        }
        if (state.grimoire.secretGhostVotes.length) reached.add("spentHidden");
        if (state.public.markedSeat) reached.add("marked");
        if (view(state, "st").block?.onBlock) reached.add("blocked");
      }
      for (const what of reached) seen[what]++;
    }
    for (const [what, count] of Object.entries(seen)) {
      expect(count, what).toBeGreaterThan(5);
    }
  });
});
