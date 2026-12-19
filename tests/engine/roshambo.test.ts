import { describe, it, expect } from "vitest";
import { checkInvariants, normalizeState, view } from "../../engine/index.ts";
import type { GameState } from "../../engine/index.ts";
import { roshamboWinner } from "../../engine/slices/roshambo.ts";
import { as, must, refused, run, seatedGame, SYSTEM } from "./fixtures.ts";

const ST = as("st");

/** p1 (s1) against p2 (s2), by day. */
const started = (): GameState =>
  run(seatedGame(), [ST, { type: "startRoshambo", a: "s1", b: "s2" }]);

describe("roshambo (#352)", () => {
  it("decides rounds: rock beats scissors beats paper beats rock", () => {
    expect(roshamboWinner("rock", "scissors")).toBe("a");
    expect(roshamboWinner("scissors", "paper")).toBe("a");
    expect(roshamboWinner("paper", "rock")).toBe("a");
    expect(roshamboWinner("scissors", "rock")).toBe("b");
    expect(roshamboWinner("rock", "paper")).toBe("b");
    expect(roshamboWinner("paper", "scissors")).toBe("b");
    for (const c of ["rock", "paper", "scissors"] as const) {
      expect(roshamboWinner(c, c)).toBeNull();
    }
  });

  it("starts between the players in two seats, with nothing chosen", () => {
    const state = started();
    expect(state.public.roshambo).toEqual({
      id: state.version,
      a: "s1",
      b: "s2",
      players: { a: "p1", b: "p2" },
      chosen: { a: false, b: false },
      round: 1,
      last: null,
      winner: null,
    });
    expect(state.roshamboChoices).toEqual({});
  });

  it("refuses odd starts: same seat, empty seat, unknown seat, night, a nomination", () => {
    const s = seatedGame();
    const start = (a: string, b: string) =>
      refused(s, ST, { type: "startRoshambo", a, b });
    expect(start("s1", "s1")).toMatch(/two different seats/);
    expect(start("s1", "s4")).toMatch(/need a player/); // s4 is empty
    expect(start("s1", "s99")).toMatch(/unknown seat/);
    const night = run(s, [ST, { type: "setPhase", time: "night" }]);
    expect(
      refused(night, ST, { type: "startRoshambo", a: "s1", b: "s2" }),
    ).toMatch(/by day/);
    const nominating = run(s, [
      ST,
      { type: "nominate", nominator: "s1", nominee: "s3" },
    ]);
    expect(
      refused(nominating, ST, { type: "startRoshambo", a: "s1", b: "s2" }),
    ).toMatch(/nomination/);
  });

  it("only the two players choose, once a round (locked on submit)", () => {
    const state = started();
    for (const who of ["p3", "spec", "st", "nobody"]) {
      expect(() =>
        must(state, as(who), { type: "chooseRoshambo", choice: "rock" }),
      ).toThrow();
    }
    expect(() =>
      must(state, SYSTEM, { type: "chooseRoshambo", choice: "rock" }),
    ).toThrow();
    const chosen = must(state, as("p1"), {
      type: "chooseRoshambo",
      choice: "rock",
    });
    expect(chosen.public.roshambo?.chosen).toEqual({ a: true, b: false });
    expect(chosen.roshamboChoices).toEqual({ p1: "rock" });
    expect(
      refused(chosen, as("p1"), { type: "chooseRoshambo", choice: "paper" }),
    ).toMatch(/already chosen/);
  });

  it("reveals both choices together with the second, and records the winner", () => {
    const state = run(
      started(),
      [as("p2"), { type: "chooseRoshambo", choice: "paper" }],
      [as("p1"), { type: "chooseRoshambo", choice: "scissors" }],
    );
    const r = state.public.roshambo!;
    expect(r.last).toEqual({
      round: 1,
      a: "scissors",
      b: "paper",
      winner: "a",
    });
    expect(r.winner).toBe("a");
    expect(state.roshamboChoices).toEqual({});
    // over: no more choices
    expect(
      refused(state, as("p1"), { type: "chooseRoshambo", choice: "rock" }),
    ).toMatch(/over/);
  });

  it("starts a new round on a tie", () => {
    const state = run(
      started(),
      [as("p1"), { type: "chooseRoshambo", choice: "rock" }],
      [as("p2"), { type: "chooseRoshambo", choice: "rock" }],
    );
    const r = state.public.roshambo!;
    expect(r.winner).toBeNull();
    expect(r.round).toBe(2);
    expect(r.chosen).toEqual({ a: false, b: false });
    expect(r.last).toEqual({ round: 1, a: "rock", b: "rock", winner: null });
    const won = run(
      state,
      [as("p1"), { type: "chooseRoshambo", choice: "rock" }],
      [as("p2"), { type: "chooseRoshambo", choice: "paper" }],
    );
    expect(won.public.roshambo?.winner).toBe("b");
    expect(won.public.roshambo?.last?.round).toBe(2);
  });

  it("the storyteller cancels or restarts at any time", () => {
    const chosen = run(started(), [
      as("p1"),
      { type: "chooseRoshambo", choice: "rock" },
    ]);
    const cancelled = run(chosen, [ST, { type: "endRoshambo" }]);
    expect(cancelled.public.roshambo).toBeNull();
    expect(cancelled.roshamboChoices).toEqual({});
    expect(refused(cancelled, ST, { type: "endRoshambo" })).toMatch(
      /no roshambo/,
    );
    const restarted = run(chosen, [
      ST,
      { type: "startRoshambo", a: "s1", b: "s3" },
    ]);
    expect(restarted.public.roshambo).toMatchObject({
      a: "s1",
      b: "s3",
      players: { a: "p1", b: "p3" },
      chosen: { a: false, b: false },
    });
    expect(restarted.roshamboChoices).toEqual({});
  });

  it("decides no death: seats are untouched", () => {
    const before = started();
    const after = run(
      before,
      [as("p1"), { type: "chooseRoshambo", choice: "rock" }],
      [as("p2"), { type: "chooseRoshambo", choice: "paper" }],
    );
    expect(after.public.seatsById).toEqual(before.public.seatsById);
    expect(after.grimoire).toEqual(before.grimoire);
  });

  it("a nomination can't open while one is undecided, and closes a finished one", () => {
    const state = started();
    expect(
      refused(state, ST, { type: "nominate", nominator: "s1", nominee: "s3" }),
    ).toMatch(/roshambo/);
    const won = run(
      state,
      [as("p1"), { type: "chooseRoshambo", choice: "rock" }],
      [as("p2"), { type: "chooseRoshambo", choice: "paper" }],
      [ST, { type: "nominate", nominator: "s1", nominee: "s3" }],
    );
    expect(won.public.roshambo).toBeNull();
  });

  it("a pick vote (#355) and an undecided roshambo refuse each other", () => {
    const state = started();
    expect(
      refused(state, ST, { type: "startPick", kind: "boomdandy" }),
    ).toMatch(/roshambo/);
    const picking = run(seatedGame(), [
      ST,
      { type: "startPick", kind: "boomdandy" },
    ]);
    expect(
      refused(picking, ST, { type: "startRoshambo", a: "s1", b: "s2" }),
    ).toMatch(/pick vote/);
    // a finished roshambo just closes when a pick vote starts
    const won = run(
      state,
      [as("p1"), { type: "chooseRoshambo", choice: "rock" }],
      [as("p2"), { type: "chooseRoshambo", choice: "paper" }],
      [ST, { type: "startPick", kind: "boomdandy" }],
    );
    expect(won.public.roshambo).toBeNull();
    expect(won.public.pick).not.toBeNull();
  });

  it("ends at nightfall, with a new game, or when a player leaves their seat", () => {
    const chosen = run(started(), [
      as("p1"),
      { type: "chooseRoshambo", choice: "rock" },
    ]);
    const ended = (s: GameState) => {
      expect(s.public.roshambo).toBeNull();
      expect(s.roshamboChoices).toEqual({});
    };
    ended(run(chosen, [ST, { type: "setPhase", time: "night" }]));
    ended(run(chosen, [ST, { type: "resetGame" }]));
    ended(run(chosen, [as("p2"), { type: "claimSeat", seat: null }]));
    // (moving seats around the circle keeps each player in their seat)
    const swapped = run(chosen, [ST, { type: "swapSeats", a: "s1", b: "s3" }]);
    expect(swapped.public.roshambo?.chosen).toEqual({ a: true, b: false });
    ended(run(chosen, [SYSTEM, { type: "removeMember", member: "p1" }]));
    // p2 becomes a storyteller (and leaves their seat)
    const asked = run(chosen, [ST, { type: "requestPromotion", member: "p2" }]);
    const request = asked.requests[0].id;
    ended(
      run(asked, [
        as("p2"),
        { type: "respondToPromotion", request, accept: true },
      ]),
    );
  });

  it("each view holds only its own unrevealed choice", () => {
    const state = run(started(), [
      as("p1"),
      { type: "chooseRoshambo", choice: "rock" },
    ]);
    expect(view(state, "p1").roshamboChoice).toBe("rock");
    for (const who of ["p2", "p3", "st", "spec", null]) {
      expect(view(state, who).roshamboChoice).toBeNull();
    }
  });

  it("loads games saved before roshambo", () => {
    const saved = structuredClone(seatedGame()) as unknown as Record<
      string,
      unknown
    >;
    delete saved.roshamboChoices;
    delete (saved.public as Record<string, unknown>).roshambo;
    const state = normalizeState(saved as unknown as GameState);
    expect(state.public.roshambo).toBeNull();
    expect(state.roshamboChoices).toEqual({});
    expect(checkInvariants(state)).toEqual([]);
  });
});
