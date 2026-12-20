import { describe, expect, it } from "vitest";
import {
  checkInvariants,
  normalizeState,
  view,
  WRAITH,
} from "../../engine/index.ts";
import type { Command, GameState } from "../../engine/index.ts";
import { ruleActive } from "../../engine/characterRules.ts";
import { wakeVisibility } from "../../engine/slices/wakes.ts";
import { as, must, refused, run, seatedGame } from "./fixtures.ts";

/**
 * The Wraith (#354): while its hidden rule is on, the Wraith player picks
 * its eyes each night (closed, peek, open) and sees others' wakes from then
 * on as its eyes were when each happened; with open eyes each wake it
 * watches of a player who isn't evil rolls for a catch, and a caught player
 * is told. The property-based leak tests (leaks.test.ts: checkWakes,
 * checkWraithHidden, "the Wraith's eyes change nobody's view...") cover
 * every command sequence; these are the rules one by one.
 */

const st = as("st");
// seatedGame: Alice s1 (p1), Bob s2 (p2), Cara s3 (p3), Dan s4 (empty).
// Alice (p1) is the Wraith; Bob and Cara are good unless made evil.
const OTHERS = ["p2", "p3", "spec", "nobody"];

const night = (state: GameState) =>
  run(state, [st, { type: "setPhase", time: "night" }]);
const day = (state: GameState) =>
  run(state, [st, { type: "setPhase", time: "day" }]);

/** Alice (p1) the Wraith, at night. */
const wraithGame = () =>
  night(
    run(seatedGame(), [
      st,
      { type: "assignRole", seat: "s1", roleId: "wraith" },
    ]),
  );

const eyes = (state: GameState, mode: "closed" | "peek" | "open") =>
  run(state, [as("p1"), { type: "setWraithMode", mode }]);

const wake = (seats: string[], seed?: number): Command => ({
  type: "sendWake",
  seats,
  message: [
    { kind: "card", card: "youAre" },
    { kind: "text", text: "WAKE-SECRET" },
  ],
  ...(seed === undefined ? {} : { seed }),
});

const answer = (state: GameState, player: string) => {
  const w = state.wakes.filter((x) => x.to === player && x.open).at(-1)!;
  return run(state, [
    as(player),
    {
      type: "answerWake",
      id: w.id,
      answer: [{ kind: "text", text: "WAKE-ANSWER" }],
    },
  ]);
};

/** Everyone's view but the version, which every command bumps. */
const bare = (state: GameState, viewer: string) => ({
  ...view(state, viewer),
  version: 0,
});

/** p1's view of the wakes sent to others. */
const seen = (state: GameState) =>
  view(state, "p1").wakes.filter((w) => w.to !== "p1");

describe("the Wraith (#354)", () => {
  it("brings in a hidden rule with the Wraith, switched from its token", () => {
    const s = wraithGame();
    expect(s.grimoire.characterRules).toEqual({ wraith: true });
    expect(s.public.characterRules).toEqual({});
    expect(ruleActive(view(s, "st"), "wraith")).toBe(true);
    for (const viewer of ["p1", ...OTHERS]) {
      expect(ruleActive(view(s, viewer), "wraith")).toBe(false);
      expect(view(s, viewer).wraith).toBeNull();
    }
    const off = run(s, [
      st,
      { type: "setCharacterRule", rule: "wraith", on: false },
    ]);
    expect(view(off, "p1").wraithMode).toBeNull();
    expect(
      refused(off, as("p1"), { type: "setWraithMode", mode: "peek" }),
    ).toMatch(/open your eyes/);
  });

  it("lets only the Wraith open its eyes, only at night while its rule is on", () => {
    const s = wraithGame();
    expect(view(s, "p1").wraithMode).toBe("closed");
    for (const viewer of OTHERS) expect(view(s, viewer).wraithMode).toBeNull();
    // other players get the same refusal, whoever is the Wraith
    for (const p of ["p2", "p3"]) {
      expect(
        refused(s, as(p), { type: "setWraithMode", mode: "open" }),
      ).toMatch(/open your eyes/);
    }
    expect(
      refused(day(s), as("p1"), { type: "setWraithMode", mode: "open" }),
    ).toMatch(/open your eyes/);
    expect(view(day(s), "p1").wraithMode).toBeNull();
    expect(view(eyes(s, "open"), "p1").wraithMode).toBe("open");
  });

  it("stops when the Wraith dies, as its ability does", () => {
    const s = eyes(wraithGame(), "open");
    const dead = run(s, [st, { type: "setDead", seat: "s1", isDead: true }]);
    expect(dead.grimoire.characterRules.wraith).toBe(false);
    expect(view(dead, "p1").wraithMode).toBeNull();
    const sent = run(dead, [st, wake(["s2"], 1)]);
    expect(seen(sent)).toEqual([]);
  });

  it("sees nothing with its eyes closed", () => {
    const s = run(wraithGame(), [st, wake(["s2", "s3"])]);
    expect(seen(s)).toEqual([]);
  });

  it("peeking, sees who was woken from then on, not what", () => {
    const before = run(wraithGame(), [st, wake(["s2"])]);
    const s = run(eyes(before, "peek"), [st, wake(["s3"])]);
    const got = seen(s);
    expect(got).toHaveLength(1);
    expect(got[0]).toMatchObject({ to: "p3", seat: "s3", content: null });
    expect(JSON.stringify(view(s, "p1"))).not.toMatch(/WAKE-SECRET/);
    expect(wakeVisibility(s, "p1", s.wakes[1])).toEqual({
      sent: "meta",
      closed: "none",
    });
  });

  it("with open eyes, sees what was sent, and the answer if still looking", () => {
    let s = run(eyes(wraithGame(), "open"), [st, wake(["s2", "s3"])]);
    expect(seen(s).map((w) => w.content?.message.length)).toEqual([2, 2]);
    s = answer(s, "p2");
    expect(seen(s)[0].content?.answer).toEqual([
      { kind: "text", text: "WAKE-ANSWER" },
    ]);
    // eyes closed before Cara answers: her wake still looks open to them
    s = eyes(s, "closed");
    const was = bare(s, "p1");
    s = answer(s, "p3");
    expect(bare(s, "p1")).toEqual(was);
    expect(seen(s)[1]).toMatchObject({ open: true, closedAt: null });
    expect(seen(s)[1].content?.answer).toBeNull();
  });

  it("peeking when it was sent, sees an answer close but not what it said", () => {
    let s = run(eyes(wraithGame(), "peek"), [st, wake(["s2"])]);
    s = eyes(s, "open");
    s = answer(s, "p2");
    expect(seen(s)[0]).toMatchObject({ open: false, content: null });
  });

  it("never sees a wake sent before its eyes opened, nor its own as anyone else's", () => {
    let s = run(wraithGame(), [st, wake(["s2"])]);
    s = eyes(s, "open");
    expect(seen(s)).toEqual([]);
    s = run(s, [st, wake(["s1"])]);
    const mine = view(s, "p1").wakes.filter((w) => w.to === "p1");
    expect(mine).toHaveLength(1);
    expect(mine[0].wraithSaw).toBeUndefined();
  });

  it("sees no wake by day, and its eyes close at every change of phase", () => {
    let s = eyes(wraithGame(), "open");
    s = day(s);
    expect(s.wraith.modes.p1?.at(-1)?.mode ?? "closed").toBe("closed");
    s = run(s, [st, wake(["s2"], 1)]);
    expect(seen(s)).toEqual([]);
    s = night(s);
    expect(view(s, "p1").wraithMode).toBe("closed");
    s = run(s, [st, wake(["s2"], 1)]);
    expect(seen(s)).toEqual([]);
  });

  it("changes nobody else's view when its eyes change", () => {
    let s = run(wraithGame(), [st, wake(["s2"])]);
    for (const mode of ["peek", "open", "closed", "open"] as const) {
      const next = eyes(s, mode);
      for (const viewer of OTHERS) {
        expect(bare(next, viewer), `${mode}: ${viewer}`).toEqual(
          bare(s, viewer),
        );
      }
      s = next;
    }
  });

  it("rolls for a catch per wake watched with open eyes, telling only the woken player", () => {
    let s = run(wraithGame(), [
      st,
      { type: "setWraithCatchChance", chance: 100 },
    ]);
    const closed = run(s, [st, wake(["s2", "s3"], 42)]);
    s = eyes(s, "open");
    const sent = run(s, [st, wake(["s2", "s3"], 42)]);
    // one roll each, both caught at 100%
    expect(sent.wraith.rolls).toHaveLength(2);
    expect(sent.wraith.rolls.every((r) => r.caught && r.chance === 100)).toBe(
      true,
    );
    for (const p of ["p2", "p3"]) {
      const own = view(sent, p).wakes;
      expect(own).toHaveLength(1);
      expect(own[0].wraithSaw).toBe(true);
      // and nothing else differs from a wake nobody watched
      const unwatched = view(closed, p);
      expect({ ...view(sent, p), version: 0, wakes: [] }).toEqual({
        ...unwatched,
        version: 0,
        wakes: [],
      });
      expect({ ...own[0], wraithSaw: undefined, id: 0 }).toEqual({
        ...unwatched.wakes[0],
        wraithSaw: undefined,
        id: 0,
      });
    }
    // the Wraith isn't told it was caught
    expect(seen(sent).some((w) => w.wraithSaw)).toBe(false);
    // the storytellers see the rolls and the catch
    expect(view(sent, "st").wraith?.rolls).toEqual(sent.wraith.rolls);
    expect(view(sent, "st").wakes.every((w) => w.wraithSaw)).toBe(true);
    expect(view(sent, "spec").wakes).toEqual([]);
  });

  it("is never caught at 0%, nor by an evil player, nor peeking", () => {
    let s = run(wraithGame(), [
      st,
      { type: "assignRole", seat: "s3", roleId: "imp" },
    ]);
    s = run(s, [st, { type: "setWraithCatchChance", chance: 100 }]);
    const peeked = run(eyes(s, "peek"), [st, wake(["s2"], 7)]);
    expect(peeked.wraith.rolls).toEqual([]);
    s = eyes(s, "open");
    const evil = run(s, [st, wake(["s3"], 7)]);
    expect(evil.wraith.rolls).toEqual([]);
    expect(seen(evil)[0].content).not.toBeNull();
    const zero = run(
      s,
      [st, { type: "setWraithCatchChance", chance: 0 }],
      [st, wake(["s2"], 7)],
    );
    expect(zero.wraith.rolls).toHaveLength(1);
    expect(zero.wraith.rolls[0].caught).toBe(false);
    expect(view(zero, "p2").wakes[0].wraithSaw).toBeUndefined();
  });

  it("rolls the same from the same seed, and catches about as often as the chance", () => {
    let s = eyes(wraithGame(), "open");
    expect(s.wraith.catchChance).toBe(WRAITH.catchChance);
    let caught = 0;
    const N = 400;
    for (let seed = 0; seed < N; seed++) {
      const a = run(s, [st, wake(["s2"], seed * 7919)]);
      const b = run(s, [st, wake(["s2"], seed * 7919)]);
      expect(a.wraith.rolls).toEqual(b.wraith.rolls);
      if (a.wraith.rolls[0].caught) caught++;
    }
    // 7% of 400 is 28
    expect(caught).toBeGreaterThan(10);
    expect(caught).toBeLessThan(50);
    s = run(s, [st, wake(["s2"])]);
    // no seed (a host that didn't stamp one): rolled, never caught
    expect(s.wraith.rolls[0].caught).toBe(false);
  });

  it("keeps the catch chance for a new game and forgets the rest", () => {
    let s = run(eyes(wraithGame(), "open"), [
      st,
      { type: "setWraithCatchChance", chance: 25 },
    ]);
    s = run(s, [st, wake(["s2"], 3)]);
    s = run(s, [st, { type: "resetGame" }]);
    expect(s.wraith).toEqual({ catchChance: 25, modes: {}, rolls: [] });
  });

  it("forgets switches nothing happened under, and rolls of cleared wakes", () => {
    let s = wraithGame();
    for (let i = 0; i < 30; i++) s = eyes(s, i % 2 ? "open" : "peek");
    expect(s.wraith.modes.p1).toHaveLength(1);
    s = run(s, [st, wake(["s2"], 1)]);
    s = eyes(s, "closed");
    s = eyes(s, "open");
    expect(s.wraith.modes.p1.map((x) => x.mode)).toEqual(["open"]);
    s = run(s, [st, { type: "clearWakes" }]);
    expect(s.wraith.rolls).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("loads a game saved before the Wraith", () => {
    const old = structuredClone(seatedGame()) as Partial<GameState>;
    delete old.wraith;
    const loaded = normalizeState(old as GameState);
    expect(loaded.wraith).toEqual({
      catchChance: WRAITH.catchChance,
      modes: {},
      rolls: [],
    });
    expect(checkInvariants(loaded)).toEqual([]);
    must(loaded, st, { type: "setWraithCatchChance", chance: 9 });
  });
});
