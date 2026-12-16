import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { apply, view } from "../../engine/index.ts";
import type {
  Actor,
  Command,
  GameState,
  GameView,
} from "../../engine/index.ts";
import { SYSTEM, as, seatedGame } from "./fixtures.ts";

/**
 * Property-based leak tests: whatever sequence of commands anyone sends
 * (valid or not), no player or spectator view ever contains something it
 * shouldn't. Secret values carry marker strings so a leak is easy to spot:
 *   GRIM-*  grimoire characters     REM-*  grimoire reminders
 *   NOTE-*  a player's notebook     (told roles are copied from GRIM-*)
 */

const MEMBERS = ["st", "p1", "p2", "p3", "spec", "nobody"];
const SEATS = ["s1", "s2", "s3", "s4", "s99"];
const PLAYERS = ["p1", "p2", "p3"];

const seatArb = fc.constantFrom(...SEATS);
const memberArb = fc.constantFrom(...MEMBERS);
// Weighted towards the storyteller so multi-step scenarios (nominate, vote,
// end, reveal) actually happen; everyone else still sends plenty of commands.
const actorArb: fc.Arbitrary<Actor> = fc.oneof(
  { arbitrary: fc.constant(as("st")), weight: 6 },
  { arbitrary: fc.constantFrom(...PLAYERS).map((id) => as(id)), weight: 5 },
  { arbitrary: fc.constant(as("spec")), weight: 1 },
  { arbitrary: fc.constant(as("nobody")), weight: 1 },
  { arbitrary: fc.constant(SYSTEM), weight: 1 },
);

const commandArb: fc.Arbitrary<Command> = fc.oneof(
  {
    arbitrary: fc.record({
      type: fc.constant("assignRole" as const),
      seat: seatArb,
      roleId: seatArb.map((s) => `GRIM-${s}`),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("addReminder" as const),
      seat: seatArb,
      reminder: seatArb.map((s) => ({ roleId: "x", text: `REM-${s}` })),
    }),
    weight: 2,
  },
  { arbitrary: fc.constant({ type: "sendCharacters" as const }), weight: 2 },
  {
    arbitrary: fc.record({
      type: fc.constant("claimSeat" as const),
      seat: fc.option(seatArb, { nil: null }),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setPhase" as const),
      time: fc.constantFrom("day" as const, "night" as const),
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setSetting" as const),
      key: fc.constant("secretVote" as const),
      value: fc.boolean(),
    }),
    weight: 3,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("nominate" as const),
      nominator: seatArb,
      nominee: seatArb,
    }),
    weight: 4,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("vote" as const),
      seat: seatArb,
      value: fc.constantFrom(0 as const, 1 as const),
    }),
    weight: 6,
  },
  { arbitrary: fc.constant({ type: "endNomination" as const }), weight: 3 },
  { arbitrary: fc.constant({ type: "revealGrimoire" as const }), weight: 2 },
  {
    arbitrary: fc.record({
      type: fc.constant("requestPromotion" as const),
      member: memberArb,
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("respondToPromotion" as const),
      request: fc.constantFrom("r5", "r6", "r7", "r8"),
      accept: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("removeStoryteller" as const),
      member: memberArb,
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "stepDown" as const }), weight: 1 },
  {
    arbitrary: fc.record({
      type: fc.constant("setDead" as const),
      seat: seatArb,
      isDead: fc.boolean(),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("removeSeat" as const),
      seat: seatArb,
    }),
    weight: 1,
  },
);

/** The notebook player X saves is tagged NOTE-X. */
const notebookCommand = (id: string): Command => ({
  type: "saveNotebook",
  notebook: { roles: {}, reminders: {}, notes: `NOTE-${id}` },
});

function run(steps: [Actor, Command][]): GameState {
  let state = seatedGame();
  for (const id of PLAYERS) {
    const r = apply(state, as(id), notebookCommand(id));
    if (r.ok) state = r.state;
  }
  for (const [actor, command] of steps) {
    const result = apply(state, actor, command);
    if (result.ok) state = result.state;
  }
  return state;
}

/** Everything in a view except the parts this viewer may legitimately hold. */
const outsideOwnPartitions = (v: GameView) =>
  JSON.stringify({ ...v, told: {}, notebook: null, grimoire: null });

function checkView(state: GameState, viewer: string) {
  const v = view(state, viewer);
  const member = state.members[viewer];
  const kind = member?.kind ?? "spectator";
  if (kind === "storyteller") return; // storytellers may see everything but notebooks

  // the grimoire only after it's revealed, and never the vote history
  if (state.grimoire.revealed) {
    expect(v.grimoire?.voteHistory).toEqual([]);
  } else {
    expect(v.grimoire).toBeNull();
  }
  // grimoire markers appear nowhere else (told roles are checked below)
  expect(outsideOwnPartitions(v)).not.toMatch(/GRIM-|REM-/);

  // only your own told info, and only if you're a player
  const toldKeys = Object.keys(v.told);
  expect(toldKeys.every((k) => k === viewer)).toBe(true);
  if (kind !== "player") expect(toldKeys).toEqual([]);

  // only your own notebook; nobody else's notes anywhere in the view
  expect(v.notebook).toEqual(state.notebooks[viewer] ?? null);
  const json = JSON.stringify(v);
  for (const other of PLAYERS.filter((p) => p !== viewer)) {
    expect(json).not.toContain(`NOTE-${other}`);
  }

  // spectators are invisible, except to themselves
  expect(
    v.members.filter((m) => m.kind === "spectator" && m.id !== viewer),
  ).toEqual([]);

  // requests only if addressed to you
  expect(v.requests.every((r) => r.to === viewer)).toBe(true);

  // a secret vote shows only your own seat's vote
  if (state.public.settings.secretVote) {
    const mySeat = state.public.seats.find(
      (s) => state.public.seatsById[s].occupant === viewer,
    );
    expect(Object.keys(v.ballots.votes).every((s) => s === mySeat)).toBe(true);
  }
}

describe("views never leak", () => {
  // Scenarios the random search must not depend on finding by chance.
  it("keeps vote history out of a revealed grimoire", () => {
    const state = run([
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("st"), { type: "endNomination" }],
      [as("st"), { type: "revealGrimoire" }],
    ]);
    expect(state.grimoire.voteHistory).toHaveLength(1);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("shows a player only their own ballot in a secret vote", () => {
    const state = run([
      [as("st"), { type: "setSetting", key: "secretVote", value: true }],
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p3"), { type: "vote", seat: "s3", value: 1 }],
    ]);
    expect(Object.keys(view(state, "p1").ballots.votes)).toEqual(["s1"]);
    expect(view(state, "spec").ballots.votes).toEqual({});
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("for any command sequence, every non-storyteller view respects its partitions", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(actorArb, commandArb), { maxLength: 40 }),
        (steps) => {
          const state = run(steps);
          for (const viewer of MEMBERS) checkView(state, viewer);
        },
      ),
      { numRuns: 500 },
    );
  });

  it("storytellers never see players' notebooks", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(actorArb, commandArb), { maxLength: 40 }),
        (steps) => {
          const state = run(steps);
          for (const st of Object.values(state.members).filter(
            (m) => m.kind === "storyteller",
          )) {
            const v = view(state, st.id);
            expect(JSON.stringify(v)).not.toMatch(/NOTE-p\d/);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("views are copies: changing one never changes the state", () => {
    const state = run([
      [as("st"), { type: "assignRole", seat: "s1", roleId: "imp" }],
    ]);
    const before = structuredClone(state);
    const v = view(state, "st");
    v.grimoire!.roles.s1.roleId = "changed";
    v.public.seatsById.s1.name = "changed";
    v.members[0].name = "changed";
    expect(state).toEqual(before);
  });

  it("apply never mutates its input", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(actorArb, commandArb), { maxLength: 20 }),
        (steps) => {
          let state = seatedGame();
          for (const [actor, command] of steps) {
            const before = structuredClone(state);
            const result = apply(state, actor, command);
            expect(state).toEqual(before);
            if (result.ok) state = result.state;
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
