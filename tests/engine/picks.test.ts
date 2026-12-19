import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkInvariants,
  normalizeState,
  PICK_SECONDS,
  PICK_TICK_MS,
  pickTally,
  view,
} from "../../engine/index.ts";
import type { Effect, GameState, PickVote } from "../../engine/index.ts";
import { SYSTEM, as, must, refused, run, seatedGame } from "./fixtures.ts";

const ST = as("st");
const schedule: Effect = {
  type: "pickClock",
  action: "schedule",
  afterMs: PICK_TICK_MS,
};
const cancel: Effect = { type: "pickClock", action: "cancel" };

const tick = (s: GameState, times = 1) => {
  for (let i = 0; i < times; i++) s = run(s, [SYSTEM, { type: "tickPick" }]);
  return s;
};

/** s1..s3 seated (p1..p3), s4 empty; s4 dead so the Boomdandy skips it. */
function boomdandyGame() {
  let s = seatedGame();
  s = run(s, [ST, { type: "setDead", seat: "s4", isDead: true }]);
  return run(s, [ST, { type: "startPick", kind: "boomdandy" }]);
}

const fiddlerGame = () =>
  run(seatedGame(), [
    ST,
    { type: "startPick", kind: "fiddler", contenders: ["s3", "s1"] },
  ]);

describe("starting a pick vote", () => {
  it("Boomdandy: every living seat is a candidate, counting down from 10", () => {
    const s = boomdandyGame();
    expect(s.public.pick).toEqual({
      kind: "boomdandy",
      candidates: ["s1", "s2", "s3"],
      picks: {},
      remaining: PICK_SECONDS,
    });
    expect(s.public.picksRun).toEqual(["boomdandy"]);
  });

  it("schedules the first tick", () => {
    const r = apply(seatedGame(), ST, { type: "startPick", kind: "boomdandy" });
    expect(r.ok && r.effects).toEqual([schedule]);
  });

  it("Fiddler: only the two contenders, in seating order", () => {
    const s = fiddlerGame();
    expect(s.public.pick?.candidates).toEqual(["s1", "s3"]);
    expect(s.public.picksRun).toEqual(["fiddler"]);
  });

  it("Fiddler needs two different existing contenders", () => {
    const s = seatedGame();
    const start = (contenders?: string[]) =>
      refused(s, ST, { type: "startPick", kind: "fiddler", contenders });
    expect(start()).toBe("choose two contenders");
    expect(start(["s1"])).toBe("choose two contenders");
    expect(start(["s1", "s1"])).toBe("choose two different contenders");
    expect(start(["s1", "s99"])).toBe("unknown seat s99");
  });

  it("the Boomdandy takes no contenders and needs someone alive", () => {
    let s = seatedGame();
    expect(
      refused(s, ST, {
        type: "startPick",
        kind: "boomdandy",
        contenders: ["s1", "s2"],
      }),
    ).toBe("the Boomdandy has no contenders");
    for (const seat of s.public.seats) {
      s = must(s, ST, { type: "setDead", seat, isDead: true });
    }
    expect(refused(s, ST, { type: "startPick", kind: "boomdandy" })).toBe(
      "nobody is alive to point at",
    );
  });

  it("is refused at night and during a nomination", () => {
    const night = must(seatedGame(), ST, { type: "setPhase", time: "night" });
    expect(refused(night, ST, { type: "startPick", kind: "boomdandy" })).toBe(
      "a pick vote is a day event",
    );
    const nominated = must(seatedGame(), ST, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(
      refused(nominated, ST, { type: "startPick", kind: "boomdandy" }),
    ).toBe("end the nomination first");
  });

  it("a nomination is refused while a pick vote is open, even locked", () => {
    let s = boomdandyGame();
    const nominate = { type: "nominate", nominator: "s1", nominee: "s2" };
    expect(refused(s, ST, nominate as never)).toBe("close the pick vote first");
    s = tick(s, PICK_SECONDS);
    expect(refused(s, ST, nominate as never)).toBe("close the pick vote first");
    s = run(s, [ST, { type: "endPick" }]);
    expect(must(s, ST, nominate as never).public.nomination).not.toBeNull();
  });

  it("restarting clears the picks and starts the countdown over", () => {
    let s = boomdandyGame();
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: "s2" }]);
    s = tick(s, 4);
    s = run(s, [ST, { type: "startPick", kind: "boomdandy" }]);
    expect(s.public.pick?.picks).toEqual({});
    expect(s.public.pick?.remaining).toBe(PICK_SECONDS);
    expect(s.public.picksRun).toEqual(["boomdandy"]);
  });
});

describe("picking", () => {
  it("a player picks for their own seat, changes it, and takes it back", () => {
    let s = boomdandyGame();
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: "s2" }]);
    s = run(s, [as("p2"), { type: "pick", seat: "s2", target: "s2" }]);
    expect(s.public.pick?.picks).toEqual({ s1: "s2", s2: "s2" });
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: "s3" }]);
    expect(s.public.pick?.picks).toEqual({ s1: "s3", s2: "s2" });
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: null }]);
    expect(s.public.pick?.picks).toEqual({ s2: "s2" });
  });

  it("dead players pick too", () => {
    let s = seatedGame();
    s = run(
      s,
      [ST, { type: "setDead", seat: "s3", isDead: true }],
      [ST, { type: "startPick", kind: "boomdandy" }],
      [as("p3"), { type: "pick", seat: "s3", target: "s1" }],
    );
    expect(s.public.pick?.picks).toEqual({ s3: "s1" });
  });

  it("only candidates can be picked", () => {
    const s = boomdandyGame(); // s4 is dead
    expect(
      refused(s, as("p1"), { type: "pick", seat: "s1", target: "s4" }),
    ).toBe("that seat can't be picked");
    const f = fiddlerGame(); // s1 and s3
    expect(
      refused(f, as("p1"), { type: "pick", seat: "s1", target: "s2" }),
    ).toBe("that seat can't be picked");
    // the contenders pick too
    expect(
      must(f, as("p3"), { type: "pick", seat: "s3", target: "s3" }).public.pick
        ?.picks,
    ).toEqual({ s3: "s3" });
  });

  it("nobody picks for another seat; storytellers and spectators don't pick", () => {
    const s = boomdandyGame();
    for (const actor of [as("p2"), ST, as("spec")]) {
      expect(
        refused(s, actor, { type: "pick", seat: "s1", target: "s2" }),
      ).toBe("not allowed: pick");
    }
  });

  it("is refused with no pick vote open", () => {
    expect(
      refused(seatedGame(), as("p1"), {
        type: "pick",
        seat: "s1",
        target: "s2",
      }),
    ).toBe("there is no pick vote");
  });
});

describe("the countdown", () => {
  it("counts 10 down to 1, then locks at 0 and stops ticking", () => {
    let s = boomdandyGame();
    for (let n = PICK_SECONDS - 1; n >= 1; n--) {
      const r = apply(s, SYSTEM, { type: "tickPick" });
      expect(r.ok && r.effects).toEqual([schedule]);
      if (!r.ok) throw new Error(r.error);
      s = r.state;
      expect(s.public.pick?.remaining).toBe(n);
    }
    const last = apply(s, SYSTEM, { type: "tickPick" });
    if (!last.ok) throw new Error(last.error);
    expect(last.effects).toEqual([]);
    expect(last.state.public.pick?.remaining).toBe(0);
  });

  it("locks the picks at the end", () => {
    let s = boomdandyGame();
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: "s2" }]);
    s = tick(s, PICK_SECONDS);
    expect(
      refused(s, as("p1"), { type: "pick", seat: "s1", target: "s3" }),
    ).toBe("the picks are locked");
    expect(
      refused(s, as("p2"), { type: "pick", seat: "s2", target: "s3" }),
    ).toBe("the picks are locked");
    expect(s.public.pick?.picks).toEqual({ s1: "s2" });
  });

  it("a late tick is ignored: none open, or already locked", () => {
    const none = seatedGame();
    expect(must(none, SYSTEM, { type: "tickPick" }).public).toEqual(
      none.public,
    );
    const locked = tick(boomdandyGame(), PICK_SECONDS);
    expect(must(locked, SYSTEM, { type: "tickPick" }).public).toEqual(
      locked.public,
    );
  });

  it("only the system ticks", () => {
    expect(refused(boomdandyGame(), ST, { type: "tickPick" })).toBe(
      "not allowed: tickPick",
    );
  });
});

describe("ending it", () => {
  it("endPick cancels or closes it and the clock; nothing else changes", () => {
    const s = boomdandyGame();
    const r = apply(s, ST, { type: "endPick" });
    if (!r.ok) throw new Error(r.error);
    expect(r.effects).toEqual([cancel]);
    expect(r.state.public.pick).toBeNull();
    // the app never kills: every seat is as it was
    expect(r.state.public.seatsById).toEqual(s.public.seatsById);
    expect(r.state.public.result).toBeNull();
    // used stays, for the Fiddler's token
    expect(r.state.public.picksRun).toEqual(["boomdandy"]);
    expect(refused(r.state, ST, { type: "endPick" })).toBe(
      "there is no pick vote",
    );
  });

  it("nightfall ends it", () => {
    const s = run(boomdandyGame(), [ST, { type: "setPhase", time: "night" }]);
    expect(s.public.pick).toBeNull();
  });

  it("resetGame ends it, cancels the clock, and forgets what was used", () => {
    const r = apply(fiddlerGame(), ST, { type: "resetGame" });
    if (!r.ok) throw new Error(r.error);
    expect(r.effects).toContainEqual(cancel);
    expect(r.state.public.pick).toBeNull();
    expect(r.state.public.picksRun).toEqual([]);
  });

  it("a removed candidate or picker drops out; an emptied seat picks nobody", () => {
    let s = boomdandyGame();
    s = run(
      s,
      [as("p1"), { type: "pick", seat: "s1", target: "s3" }],
      [as("p2"), { type: "pick", seat: "s2", target: "s3" }],
      [as("p3"), { type: "pick", seat: "s3", target: "s1" }],
      [ST, { type: "removeSeat", seat: "s3", unseat: true }],
    );
    expect(s.public.pick?.candidates).toEqual(["s1", "s2"]);
    expect(s.public.pick?.picks).toEqual({});
    s = run(
      s,
      [as("p1"), { type: "pick", seat: "s1", target: "s2" }],
      [as("p1"), { type: "claimSeat", seat: null }],
    );
    expect(s.public.pick?.picks).toEqual({});
  });

  it("removing a Fiddler contender's seat ends it", () => {
    const s = run(fiddlerGame(), [
      ST,
      { type: "removeSeat", seat: "s3", unseat: true },
    ]);
    expect(s.public.pick).toBeNull();
  });

  it("clearing every seat ends it", () => {
    const s = run(boomdandyGame(), [ST, { type: "clearSeats" }]);
    expect(s.public.pick).toBeNull();
  });
});

describe("visibility", () => {
  it("is public: every viewer sees the same pick vote", () => {
    let s = boomdandyGame();
    s = run(s, [as("p1"), { type: "pick", seat: "s1", target: "s2" }]);
    for (const viewer of ["st", "p1", "p2", "spec", "nobody"]) {
      expect(view(s, viewer).public.pick).toEqual(s.public.pick);
    }
  });
});

describe("saved games", () => {
  it("a game saved before pick votes loads with none", () => {
    const old = structuredClone(seatedGame()) as unknown as {
      public: Record<string, unknown>;
    };
    delete old.public.pick;
    delete old.public.picksRun;
    const s = normalizeState(old as unknown as GameState);
    expect(s.public.pick).toBeNull();
    expect(s.public.picksRun).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("pickTally", () => {
  const vote = (candidates: string[], picks: Record<string, string>) =>
    ({ kind: "boomdandy", candidates, picks, remaining: 0 }) as PickVote;

  it("counts, finds the most picked, and spots a tie", () => {
    expect(
      pickTally(vote(["a", "b", "c"], { x: "a", y: "a", z: "b" })),
    ).toEqual({
      counts: { a: 2, b: 1, c: 0 },
      highest: 2,
      top: ["a"],
      tied: false,
    });
    expect(pickTally(vote(["a", "b"], { x: "a", y: "b" }))).toMatchObject({
      highest: 1,
      top: ["a", "b"],
      tied: true,
    });
  });

  it("nobody picked: nobody on top, no tie", () => {
    expect(pickTally(vote(["a", "b"], {}))).toEqual({
      counts: { a: 0, b: 0 },
      highest: 0,
      top: [],
      tied: false,
    });
  });

  it("property: counts sum to the picks, and top is exactly the maximum", () => {
    const candidates = ["a", "b", "c", "d"];
    fc.assert(
      fc.property(
        fc.dictionary(
          fc.constantFrom("p1", "p2", "p3", "p4", "p5", "p6", "p7"),
          fc.constantFrom(...candidates),
        ),
        (picks) => {
          const t = pickTally(vote(candidates, picks));
          const total = Object.values(t.counts).reduce((a, b) => a + b, 0);
          expect(total).toBe(Object.keys(picks).length);
          const max = Math.max(...Object.values(t.counts));
          expect(t.highest).toBe(max);
          expect(t.top).toEqual(
            max === 0 ? [] : candidates.filter((c) => t.counts[c] === max),
          );
          expect(t.tied).toBe(t.top.length > 1);
        },
      ),
    );
  });

  it("property: any steps keep the pick vote sound, and locked picks never change", () => {
    const players = ["p1", "p2", "p3"];
    const step = fc.oneof(
      fc.record({
        who: fc.constantFrom(...players),
        target: fc.option(fc.constantFrom("s1", "s2", "s3", "s4"), {
          nil: null,
        }),
      }),
      fc.constant("tick" as const),
      fc.constant("restart" as const),
    );
    fc.assert(
      fc.property(fc.array(step, { maxLength: 40 }), (steps) => {
        let s = boomdandyGame();
        for (const st of steps) {
          const before = s.public.pick as PickVote;
          const r =
            st === "tick"
              ? apply(s, SYSTEM, { type: "tickPick" })
              : st === "restart"
                ? apply(s, ST, { type: "startPick", kind: "boomdandy" })
                : apply(s, as(st.who), {
                    type: "pick",
                    seat: `s${st.who.slice(1)}`,
                    target: st.target,
                  });
          if (!r.ok) {
            if (st !== "tick" && st !== "restart" && before.remaining === 0) {
              expect(r.error).toBe("the picks are locked");
            }
            continue;
          }
          s = r.state;
          expect(checkInvariants(s)).toEqual([]);
          const after = s.public.pick as PickVote;
          if (before.remaining === 0 && st !== "restart") {
            expect(after).toEqual(before);
          }
          expect(after.remaining).toBeGreaterThanOrEqual(0);
          expect(after.remaining).toBeLessThanOrEqual(PICK_SECONDS);
        }
      }),
    );
  });
});
