import { describe, expect, it } from "vitest";
import {
  apply,
  checkInvariants,
  normalizeState,
  view,
} from "../../engine/index.ts";
import type { Command, GameState } from "../../engine/index.ts";
import { MAX_WAKES, wakeVisibility } from "../../engine/slices/wakes.ts";
import { as, must, refused, run, seatedGame, SYSTEM } from "./fixtures.ts";

/**
 * Night wakes (#389): the storyteller wakes players with a message of chips,
 * and each answers. Only the storytellers and the woken player ever see a
 * wake. The property-based leak tests (leaks.test.ts, checkWakes and "a wake
 * changes nobody's view but...") cover every command sequence; these are
 * the rules one by one.
 */

const night = () =>
  must(seatedGame(), as("st"), { type: "setPhase", time: "night" });

const demonInfo: Command = {
  type: "sendWake",
  seats: ["s1"],
  message: [
    { kind: "card", card: "thisIsDemon" },
    { kind: "seat", seat: "s2" },
  ],
};

/** Everyone's view but the version, which every command bumps. */
const bare = (state: GameState, viewer: string) => ({
  ...view(state, viewer),
  version: 0,
});

describe("night wakes (#389)", () => {
  it("wakes a player with the message, naming seats as they are", () => {
    const s = run(night(), [as("st"), demonInfo]);
    expect(s.wakes).toEqual([
      {
        id: s.version,
        to: "p1",
        seat: "s1",
        phase: { time: "night", number: 1 },
        open: true,
        closedAt: null,
        content: {
          message: [
            { kind: "card", card: "thisIsDemon" },
            { kind: "seat", seat: "s2", name: "Bob" },
          ],
          answer: null,
        },
      },
    ]);
    expect(view(s, "p1").wakes).toEqual(s.wakes);
    expect(view(s, "st").wakes).toEqual(s.wakes);
  });

  it("changes nothing in anyone else's view, by day or night", () => {
    for (const time of ["day", "night"] as const) {
      const base = must(seatedGame(), as("st"), { type: "setPhase", time });
      const sent = run(base, [as("st"), demonInfo]);
      const answered = run(sent, [
        as("p1"),
        {
          type: "answerWake",
          id: sent.wakes[0].id,
          answer: [
            { kind: "reply", reply: "yes" },
            { kind: "text", text: "WAKE-secret" },
          ],
        },
      ]);
      const resent = run(answered, [as("st"), demonInfo]);
      const dismissed = run(resent, [
        as("st"),
        { type: "dismissWake", id: resent.wakes[1].id },
      ]);
      const cleared = run(dismissed, [as("st"), { type: "clearWakes" }]);
      for (const viewer of ["p2", "p3", "spec", "nobody"]) {
        for (const after of [sent, answered, resent, dismissed, cleared]) {
          expect(bare(after, viewer), `${time}: ${viewer}`).toEqual(
            bare(base, viewer),
          );
          expect(JSON.stringify(view(after, viewer))).not.toContain("WAKE-");
        }
      }
      // the player sees their own wake and answer; storytellers the log
      expect(view(answered, "p1").wakes[0].content?.answer).toEqual([
        { kind: "reply", reply: "yes" },
        { kind: "text", text: "WAKE-secret" },
      ]);
      expect(view(answered, "st").wakes).toEqual(answered.wakes);
    }
  });

  it("wakes several players together, each seeing only their own", () => {
    const s = run(night(), [
      as("st"),
      {
        type: "sendWake",
        seats: ["s1", "s2"],
        message: [{ kind: "card", card: "yourMinions" }],
      },
    ]);
    expect(s.wakes.map((w) => [w.to, w.seat, w.id])).toEqual([
      ["p1", "s1", s.version],
      ["p2", "s2", s.version],
    ]);
    expect(view(s, "p1").wakes.map((w) => w.to)).toEqual(["p1"]);
    expect(view(s, "p2").wakes.map((w) => w.to)).toEqual(["p2"]);
    expect(view(s, "p3").wakes).toEqual([]);
    // p1 answering changes nothing for p2
    const answered = run(s, [
      as("p1"),
      {
        type: "answerWake",
        id: s.version,
        answer: [{ kind: "reply", reply: "gotIt" }],
      },
    ]);
    expect(bare(answered, "p2")).toEqual(bare(s, "p2"));
    expect(answered.wakes.map((w) => w.open)).toEqual([false, true]);
  });

  it("refuses seats without a player, unknown seats and characters, and players", () => {
    const s = night();
    const msg = [{ kind: "number" as const, value: 2 }];
    expect(
      refused(s, as("st"), { type: "sendWake", seats: ["s4"], message: msg }),
    ).toMatch(/no player/);
    expect(
      refused(s, as("st"), { type: "sendWake", seats: ["s9"], message: msg }),
    ).toMatch(/unknown seat/);
    expect(
      refused(s, as("st"), {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "seat", seat: "s9" }],
      }),
    ).toMatch(/unknown seat/);
    expect(
      refused(s, as("st"), {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "character", role: "nobody-at-all" }],
      }),
    ).toMatch(/unknown character/);
    expect(refused(s, as("p1"), demonInfo)).toMatch(/not allowed/);
    expect(refused(s, as("spec"), demonInfo)).toMatch(/not allowed/);
    expect(refused(s, SYSTEM, demonInfo)).toMatch(/not allowed/);
  });

  it("accepts characters off the script and a custom script's own", () => {
    const s = run(night(), [
      as("st"),
      {
        type: "sendWake",
        seats: ["s1"],
        message: [
          { kind: "card", card: "notInPlay" },
          { kind: "character", role: "vortox" },
          { kind: "character", role: "washerwoman" },
        ],
      },
    ]);
    expect(s.wakes[0].content.message).toHaveLength(3);
  });

  it("cleans text, and refuses text that is empty once cleaned", () => {
    const s = run(night(), [
      as("st"),
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "text", text: "  two​\r\nwords‮ " }],
      },
    ]);
    expect(s.wakes[0].content.message).toEqual([
      { kind: "text", text: "two\nwords" },
    ]);
    const r = apply(s, as("st"), {
      type: "sendWake",
      seats: ["s1"],
      message: [{ kind: "text", text: "​ ⁠" }],
    });
    expect(r.ok).toBe(false);
  });

  it("lets only the woken player answer, once", () => {
    const s = run(night(), [as("st"), demonInfo]);
    const id = s.wakes[0].id;
    const answer: Command = {
      type: "answerWake",
      id,
      answer: [{ kind: "seat", seat: "s3" }],
    };
    expect(refused(s, as("p2"), answer)).toMatch(/nothing to answer/);
    expect(refused(s, as("st"), answer)).toMatch(/not allowed/);
    expect(refused(s, as("p1"), { ...answer, id: id + 1 } as Command)).toMatch(
      /nothing to answer/,
    );
    const done = run(s, [as("p1"), answer]);
    expect(done.wakes[0]).toMatchObject({
      open: false,
      closedAt: done.version,
      content: { answer: [{ kind: "seat", seat: "s3", name: "Cara" }] },
    });
    expect(refused(done, as("p1"), answer)).toMatch(/nothing to answer/);
  });

  it("refuses an answer naming a seat or character that doesn't exist", () => {
    const s = run(night(), [as("st"), demonInfo]);
    const id = s.wakes[0].id;
    expect(
      refused(s, as("p1"), {
        type: "answerWake",
        id,
        answer: [{ kind: "seat", seat: "s9" }],
      }),
    ).toMatch(/unknown seat/);
    expect(
      refused(s, as("p1"), {
        type: "answerWake",
        id,
        answer: [{ kind: "character", role: "zzz" }],
      }),
    ).toMatch(/unknown character/);
  });

  it("a new wake replaces the player's open one", () => {
    const s = run(night(), [as("st"), demonInfo], [as("st"), demonInfo]);
    expect(s.wakes.map((w) => w.open)).toEqual([false, true]);
    expect(
      refused(s, as("p1"), {
        type: "answerWake",
        id: s.wakes[0].id,
        answer: [{ kind: "reply", reply: "gotIt" }],
      }),
    ).toMatch(/nothing to answer/);
  });

  it("dismisses every open wake sent together, and refuses a closed one", () => {
    const s = run(night(), [
      as("st"),
      {
        type: "sendWake",
        seats: ["s1", "s2"],
        message: [{ kind: "card", card: "makeChoice" }],
      },
    ]);
    const id = s.wakes[0].id;
    const done = run(s, [as("st"), { type: "dismissWake", id }]);
    expect(done.wakes.map((w) => [w.open, w.content.answer])).toEqual([
      [false, null],
      [false, null],
    ]);
    expect(refused(done, as("st"), { type: "dismissWake", id })).toMatch(
      /isn't open/,
    );
  });

  it("closes a wake when its player leaves the seat, the game or the player role", () => {
    const sent = () => run(night(), [as("st"), demonInfo]);
    const cases: [string, [ReturnType<typeof as>, Command]][] = [
      ["unseat", [as("st"), { type: "unseat", seat: "s1" }]],
      [
        "seat removed",
        [as("st"), { type: "removeSeat", seat: "s1", unseat: true }],
      ],
      ["left", [SYSTEM, { type: "removeMember", member: "p1" }]],
    ];
    for (const [what, step] of cases) {
      const s = run(sent(), step);
      expect(
        view(s, "p1").wakes.filter((w) => w.open),
        what,
      ).toEqual([]);
      expect(s.wakes[0].open, what).toBe(false);
      // the log keeps it
      expect(s.wakes, what).toHaveLength(1);
    }
    // promoted to storyteller: it closes (they now see the whole log)
    const asked = run(sent(), [
      as("st"),
      { type: "requestPromotion", member: "p1" },
    ]);
    const promoted = run(asked, [
      as("p1"),
      {
        type: "respondToPromotion",
        request: asked.requests[0].id,
        accept: true,
      },
    ]);
    expect(promoted.wakes[0].open).toBe(false);
    // and it stays open across a change of phase
    const dawn = run(sent(), [as("st"), { type: "setPhase", time: "day" }]);
    expect(dawn.wakes[0].open).toBe(true);
  });

  it("only storytellers clear the log; a new game empties it", () => {
    const s = run(night(), [as("st"), demonInfo]);
    expect(refused(s, as("p1"), { type: "clearWakes" })).toMatch(/not allowed/);
    expect(run(s, [as("st"), { type: "clearWakes" }]).wakes).toEqual([]);
    expect(run(s, [as("st"), { type: "resetGame" }]).wakes).toEqual([]);
  });

  it(`keeps the newest ${MAX_WAKES} wakes`, () => {
    let s = night();
    for (let i = 0; i < MAX_WAKES + 5; i++) s = must(s, as("st"), demonInfo);
    expect(s.wakes).toHaveLength(MAX_WAKES);
    expect(s.wakes.at(-1)!.open).toBe(true);
    expect(s.wakes.filter((w) => w.open)).toHaveLength(1);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("decides who sees a wake in one place: wakeVisibility", () => {
    const s = run(night(), [as("st"), demonInfo]);
    const wake = s.wakes[0];
    expect(wakeVisibility(s, "st", wake)).toBe("full");
    expect(wakeVisibility(s, "p1", wake)).toBe("full");
    for (const viewer of ["p2", "p3", "spec", "nobody", null]) {
      expect(wakeVisibility(s, viewer, wake)).toBe("none");
    }
  });

  it("loads a game saved before wakes with an empty log", () => {
    const old = structuredClone(night()) as Partial<GameState>;
    delete old.wakes;
    const loaded = normalizeState(old as GameState);
    expect(loaded.wakes).toEqual([]);
    expect(checkInvariants(loaded)).toEqual([]);
  });

  it("the invariants catch a malformed wake", () => {
    const s = run(night(), [as("st"), demonInfo]);
    const bad = (change: (w: GameState["wakes"][number]) => void) => {
      const copy = structuredClone(s);
      change(copy.wakes[0]);
      return checkInvariants(copy);
    };
    expect(
      bad((w) => (w.content.answer = [{ kind: "reply", reply: "yes" }])),
    ).toEqual([expect.stringMatching(/answered but open/)]);
    expect(bad((w) => (w.to = "p2"))).not.toEqual([]);
    expect(
      bad(
        (w) => (w.content.message = [{ kind: "card", card: "nope" as never }]),
      ),
    ).not.toEqual([]);
    expect(bad((w) => (w.id = s.version + 1))).not.toEqual([]);
    expect(bad((w) => (w.content.message = []))).not.toEqual([]);
  });
});
