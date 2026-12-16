import { describe, it, expect } from "vitest";
import {
  canStillVote,
  countedSeats,
  isExile,
  majority,
  voteCount,
  votingOrder,
} from "../../engine/votes.ts";
import { createGame } from "../../engine/state.ts";
import { view } from "../../engine/index.ts";
import type { GameState } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

/** A game with `n` seats s0..s(n-1) and a nomination of `nominee`. */
function game(
  n: number,
  nominee: number,
  lockedUpTo: number,
  votes: Record<string, 0 | 1 | 2> = {},
): GameState {
  const s = createGame();
  for (let i = 0; i < n; i++) {
    const id = `s${i}`;
    s.public.seats.push(id);
    s.public.seatsById[id] = {
      id,
      label: "",
      pronouns: "",
      occupant: null,
      isDead: false,
      ghostVoteUsed: false,
      hasTwoVotes: false,
      handRaised: false,
      travellerRole: null,
    };
  }
  s.public.nomination = {
    nominator: "s0",
    nominee: `s${nominee}`,
    inProgress: false,
    countingDown: false,
    paused: false,
    lockedUpTo,
    speedMs: 1000,
  };
  s.ballots.votes = votes;
  return s;
}

describe("votingOrder", () => {
  const seats = (n: number) => Array.from({ length: n }, (_, i) => `s${i}`);

  it("starts after the nominee and ends with the nominee", () => {
    expect(votingOrder(seats(5), "s2")).toEqual(["s3", "s4", "s0", "s1", "s2"]);
  });

  it("wraps when the nominee is the first seat", () => {
    expect(votingOrder(seats(4), "s0")).toEqual(["s1", "s2", "s3", "s0"]);
  });

  it("puts the nominee last when they sit in the last seat", () => {
    expect(votingOrder(seats(4), "s3")).toEqual(["s0", "s1", "s2", "s3"]);
  });
});

describe("voteCount", () => {
  const all = { s0: 1, s1: 1, s2: 1, s3: 1, s4: 1 } as const;

  it("counts every vote when nothing is locked", () => {
    expect(voteCount(game(5, 1, 0, { s0: 1, s1: 1, s3: 1, s4: 1 }))).toBe(4);
  });

  it("counts nothing while lockedUpTo is 1", () => {
    expect(voteCount(game(5, 1, 1, { ...all }))).toBe(0);
  });

  it("counts seats in order from after the nominee, wrapping around", () => {
    // order: s2, s3, s4, s0, s1
    const votes = { s0: 0, s1: 1, s2: 1, s3: 1, s4: 1 } as const;
    expect(voteCount(game(5, 1, 4, { ...votes }))).toBe(3); // s2, s3, s4
    expect(voteCount(game(5, 1, 5, { ...votes }))).toBe(3); // plus s0 (0)
    expect(countedSeats(game(5, 1, 4))).toEqual(["s2", "s3", "s4"]);
  });

  it("treats missing votes as 0", () => {
    expect(voteCount(game(5, 1, 0))).toBe(0);
    expect(voteCount(game(4, 1, 0, { s0: 1, s3: 1 }))).toBe(2);
  });

  it("sums two-vote seats at their value", () => {
    expect(voteCount(game(5, 1, 0, { s0: 2, s1: 1, s2: 2 }))).toBe(5);
  });

  it("counts everything once lockedUpTo exceeds the seat count", () => {
    expect(voteCount(game(5, 1, 6, { ...all }))).toBe(5);
  });

  it("is 0 with no nomination", () => {
    const s = game(3, 0, 0);
    s.public.nomination = null;
    expect(voteCount(s)).toBe(0);
  });
});

describe("canStillVote", () => {
  const can = (seat: number, locked: number) =>
    canStillVote(seat, 1, locked, 5);

  it("lets every seat vote while lockedUpTo is 0 or 1", () => {
    for (const locked of [0, 1]) {
      for (let seat = 0; seat < 5; seat++) expect(can(seat, locked)).toBe(true);
    }
  });

  it("locks seats from the one after the nominee onwards", () => {
    // order: 2,3,4,0,1 ; lockedUpTo 3 locks seats 2 and 3
    expect([2, 3].map((s) => can(s, 3))).toEqual([false, false]);
    expect([4, 0, 1].map((s) => can(s, 3))).toEqual([true, true, true]);
  });

  it("wraps around the end of the circle", () => {
    expect([2, 3, 4, 0].map((s) => can(s, 5))).toEqual([
      false,
      false,
      false,
      false,
    ]);
    expect(can(1, 5)).toBe(true);
  });

  it("locks everyone once the vote is finished", () => {
    for (let seat = 0; seat < 5; seat++) expect(can(seat, 6)).toBe(false);
  });

  it("works for a nominee in seat 0", () => {
    expect(canStillVote(1, 0, 2, 3)).toBe(false);
    expect(canStillVote(0, 0, 3, 3)).toBe(true);
  });
});

describe("majority and exile", () => {
  it("halves the living for an execution, rounding up", () => {
    const s = game(5, 0, 0);
    expect(majority(s, false)).toBe(3);
    s.public.seatsById.s1.isDead = true;
    expect(majority(s, false)).toBe(2);
  });

  it("halves everyone for an exile", () => {
    const s = game(5, 0, 0);
    s.public.seatsById.s1.isDead = true;
    s.public.seatsById.s2.isDead = true;
    expect(majority(s, true)).toBe(3);
  });

  it("treats a public traveller nominee as an exile", () => {
    const s = game(3, 0, 0);
    expect(isExile(s, "s0")).toBe(false);
    s.public.seatsById.s0.travellerRole = "thief";
    expect(isExile(s, "s0")).toBe(true);
  });
});

describe("vote maths from a view", () => {
  it("gives a storyteller's view the same answers as the state", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    const v = view(s, "st");
    expect(voteCount(v)).toBe(voteCount(s));
    expect(countedSeats(v)).toEqual(countedSeats(s));
    expect(majority(v, false)).toBe(majority(s, false));
    expect(isExile(v, "s2")).toBe(false);
  });
});
