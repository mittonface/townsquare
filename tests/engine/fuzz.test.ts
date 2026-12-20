import { describe, it, expect } from "vitest";
import fc from "fast-check";
import { apply, checkInvariants, checkTransition } from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { registry } from "../../engine/slices/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";
import { actorArb, commandArb } from "./arbitraries/index.ts";
import { MEMBERS, SEATS } from "./arbitraries/shared.ts";

/**
 * Fuzzing: commands as a hostile client could send them (any JSON, real
 * command names with junk fields, valid commands with one field broken,
 * huge strings, prototype keys) from anyone, at realistic games. `apply`
 * must never throw, and every state it accepts must satisfy
 * engine/invariants.ts.
 */

const COMMAND_TYPES = Object.keys(registry);
const PROTO_KEYS = ["__proto__", "constructor", "prototype", "toString"];
const FIELDS = [
  "winner",
  "member",
  "seat",
  "name",
  "label",
  "pronouns",
  "count",
  "index",
  "toIndex",
  "value",
  "key",
  "roleId",
  "roles",
  "reminder",
  "order",
  "overrides",
  "notebook",
  "meta",
  "a",
  "b",
  "nominator",
  "nominee",
  "ms",
  "countdown",
  "time",
  "alignment",
  "request",
  "accept",
  "editionId",
  "connected",
  "isDead",
  "raised",
  "used",
  "hasTwoVotes",
  "responded",
  "at",
  "record",
  "script",
  "npcs",
  "seats",
  "grimoire",
  "with",
  "invite",
  "conversation",
];
const HUGE = "x".repeat(200_000);

/** An object with an own `__proto__` key, as JSON.parse makes them. */
const withProto = (value: object, payload: unknown = { polluted: true }) => {
  const json = JSON.stringify(value);
  const rest = json.length > 2 ? `,${json.slice(1)}` : "}";
  return JSON.parse(`{"__proto__":${JSON.stringify(payload)}${rest}`);
};

/** Values a hostile client might put in any field. */
const junkArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: fc.jsonValue({ maxDepth: 3 }), weight: 4 },
  { arbitrary: fc.constantFrom(...SEATS, ...MEMBERS, "imp", "r5"), weight: 3 },
  {
    arbitrary: fc.constantFrom(
      0,
      1,
      2,
      3,
      -1,
      19,
      20,
      21,
      1.5,
      2 ** 53,
      -0,
      NaN,
      Infinity,
      null,
      undefined,
      true,
      "",
      " ",
      "1",
      HUGE,
      "x".repeat(41),
      "x".repeat(2001),
      ...PROTO_KEYS,
    ),
    weight: 4,
  },
  {
    arbitrary: fc.constantFrom(
      withProto({}),
      withProto({ s1: "imp" }, "imp"),
      withProto({ roleId: "imp", text: "x" }),
      [withProto({ id: "imp" })],
      { roles: {}, reminders: {}, notes: HUGE },
      Array(300).fill("imp"),
      Object.fromEntries(
        Array.from({ length: 30 }, (_, i) => [`s${i}`, "imp"]),
      ),
    ),
    weight: 2,
  },
);

/** A real command name or not, with random fields. */
const randomCommandArb = fc
  .record({
    type: fc.oneof(
      fc.constantFrom(...COMMAND_TYPES, ...PROTO_KEYS),
      fc.string(),
      junkArb,
    ),
    fields: fc.dictionary(
      fc.oneof(fc.constantFrom(...FIELDS, ...PROTO_KEYS), fc.string()),
      junkArb,
      { maxKeys: 4 },
    ),
  })
  .map(({ type, fields }) => ({ ...fields, type }));

/** A well-formed command with one field replaced, added or removed. */
const brokenCommandArb = fc
  .tuple(commandArb, fc.constantFrom(...FIELDS, "type", "extra"), junkArb)
  .chain(([command, extra, junk]) => {
    const keys = Object.keys(command);
    return fc.constantFrom("replace", "add", "drop").map((how) => {
      const copy: Record<string, unknown> = { ...command };
      const key = keys[(extra.length + keys.length) % keys.length];
      if (how === "replace") copy[key === "type" ? keys[1] ?? key : key] = junk;
      if (how === "add") copy[extra] = junk;
      if (how === "drop") delete copy[keys[keys.length - 1]];
      return copy;
    });
  });

const hostileArb: fc.Arbitrary<unknown> = fc.oneof(
  { arbitrary: commandArb, weight: 8 }, // keeps the game moving
  { arbitrary: brokenCommandArb, weight: 6 },
  { arbitrary: randomCommandArb, weight: 4 },
  { arbitrary: fc.jsonValue({ maxDepth: 4 }), weight: 1 },
  {
    arbitrary: fc
      .oneof(commandArb, brokenCommandArb)
      .map((c) => withProto(c, { isDead: true, occupant: "p1" })),
    weight: 1,
  },
);

/** Realistic starting points: a seated game, mid-game, and mid-vote. */
function startingStates(): GameState[] {
  const st = as("st");
  const seated = seatedGame();
  let mid = must(seated, st, { type: "assignRole", seat: "s1", roleId: "imp" });
  mid = must(mid, st, { type: "assignRole", seat: "s2", roleId: "beggar" });
  mid = must(mid, st, {
    type: "addReminder",
    seat: "s1",
    reminder: { roleId: "imp", text: "Dead" },
  });
  mid = must(mid, st, { type: "sendCharacters" });
  mid = must(mid, st, { type: "setPhase", time: "night" });
  mid = must(mid, as("p1"), {
    type: "saveNotebook",
    notebook: { roles: { s2: "imp" }, reminders: {}, notes: "hmm" },
  });
  mid = must(mid, st, { type: "requestPromotion", member: "p2" });
  let vote = must(mid, st, { type: "setPhase", time: "day" });
  vote = must(vote, st, { type: "setTwoVotes", seat: "s3", hasTwoVotes: true });
  vote = must(vote, st, { type: "nominate", nominator: "s1", nominee: "s2" });
  vote = must(vote, as("p1"), { type: "vote", seat: "s1", value: 1 });
  // by day: p1 and p2 talking with p3 invited and the spectator listening,
  // the storyteller waiting for p3 in another; then night falls on them
  let talk = must(seated, as("p1"), {
    type: "startConversation",
    with: ["p2", "p3"],
  });
  talk = must(talk, as("p2"), {
    type: "respondToInvite",
    invite: "i6",
    accept: true,
  });
  talk = must(talk, as("spec"), {
    type: "enterConversation",
    conversation: "c5",
  });
  talk = must(talk, st, { type: "startConversation", with: ["p3"] });
  const night = must(talk, st, { type: "setPhase", time: "night" });
  return [seated, mid, vote, talk, night];
}

const STATES = startingStates();
const prototypeNames = () => Object.getOwnPropertyNames(Object.prototype);

/** How the commands fared, to check the fuzzing reaches the handlers. */
const stats = { applied: 0, invalid: 0, refused: 0 };

function runHostile(start: GameState, steps: [Actor, unknown][]) {
  let state = start;
  for (const [actor, command] of steps) {
    let result;
    try {
      result = apply(state, actor, command as Command);
    } catch (e) {
      throw new Error(
        `apply threw ${String(e)} for ${JSON.stringify(command)?.slice(0, 300)}`,
        { cause: e },
      );
    }
    if (!result.ok) {
      expect(typeof result.error).toBe("string");
      if (/^(invalid|unknown command) /.test(result.error)) stats.invalid++;
      else stats.refused++;
      continue;
    }
    stats.applied++;
    const problems = [
      ...checkInvariants(result.state),
      ...checkTransition(state, result.state, command as Command, actor),
    ];
    state = result.state;
    if (problems.length) {
      throw new Error(
        `${problems.join("; ")} after ${JSON.stringify(command)?.slice(0, 300)}`,
      );
    }
  }
}

describe("fuzzing apply with hostile commands", () => {
  it("the starting states are sound", () => {
    for (const state of STATES) expect(checkInvariants(state)).toEqual([]);
    expect(STATES[2].public.nomination).not.toBeNull();
  });

  it("never throws, and every accepted state satisfies the invariants", () => {
    const before = prototypeNames();
    fc.assert(
      fc.property(
        fc.constantFrom(...STATES),
        fc.array(fc.tuple(actorArb, hostileArb), {
          maxLength: 30,
          size: "max",
        }),
        (start, steps) => {
          runHostile(start, steps);
          // nothing reached Object.prototype or Object
          expect(prototypeNames()).toEqual(before);
          expect(Object.hasOwn(Object, "occupant")).toBe(false);
        },
      ),
      { numRuns: 1000 },
    );
    // a healthy mix: plenty refused by validation, plenty reaching handlers
    expect(stats.applied).toBeGreaterThan(500);
    expect(stats.invalid).toBeGreaterThan(2000);
    expect(stats.refused).toBeGreaterThan(1000);
  });

  it("finds a broken vote value", () => {
    // the shape the sabotage check relies on: a storyteller voting junk
    // mid-vote is refused by validation
    for (const value of ["x", 3, null, -1]) {
      const result = apply(STATES[2], as("st"), {
        type: "vote",
        seat: "s2",
        value,
      } as never);
      expect(result.ok).toBe(false);
    }
  });
});
