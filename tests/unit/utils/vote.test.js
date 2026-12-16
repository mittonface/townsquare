import { describe, it, expect } from "vitest";
import {
  seatOrderFromNominee,
  countVotes,
  canSeatStillVote,
} from "@/utils/vote";

describe("seatOrderFromNominee", () => {
  it("starts after the nominee and ends with the nominee", () => {
    expect(seatOrderFromNominee(2, 5)).toEqual([3, 4, 0, 1, 2]);
  });

  it("wraps when the nominee is the first seat", () => {
    expect(seatOrderFromNominee(0, 4)).toEqual([1, 2, 3, 0]);
  });

  it("puts the nominee last when they sit in the last seat", () => {
    expect(seatOrderFromNominee(3, 4)).toEqual([0, 1, 2, 3]);
  });
});

describe("countVotes", () => {
  const base = { nomineeIndex: 1, playerCount: 5 };

  it("counts every vote when lockedVote is 0", () => {
    expect(countVotes({ ...base, votes: [1, 1, 0, 1, 1], lockedVote: 0 })).toBe(
      4,
    );
  });

  it("counts nothing while lockedVote is 1", () => {
    expect(countVotes({ ...base, votes: [1, 1, 1, 1, 1], lockedVote: 1 })).toBe(
      0,
    );
  });

  it("counts seats in order starting after the nominee, wrapping around", () => {
    // order: 2,3,4,0,1 ; lockedVote 4 counts the first three seats: 2,3,4
    const votes = [1, 1, 1, 0, 1];
    expect(countVotes({ ...base, votes, lockedVote: 4 })).toBe(2);
    // lockedVote 5 also includes seat 0
    expect(countVotes({ ...base, votes, lockedVote: 5 })).toBe(3);
  });

  it("treats missing votes as 0", () => {
    expect(countVotes({ ...base, votes: [], lockedVote: 0 })).toBe(0);
    expect(
      countVotes({
        ...base,
        votes: [1, undefined, undefined, 1],
        lockedVote: 0,
      }),
    ).toBe(2);
  });

  it("sums two-vote players at their value", () => {
    expect(countVotes({ ...base, votes: [2, 1, 2, 0, 0], lockedVote: 0 })).toBe(
      5,
    );
  });

  it("counts everything once lockedVote exceeds the player count", () => {
    expect(countVotes({ ...base, votes: [1, 1, 1, 1, 1], lockedVote: 6 })).toBe(
      5,
    );
  });
});

describe("canSeatStillVote", () => {
  const base = { nomineeIndex: 1, playerCount: 5 };

  it("lets every seat vote while lockedVote is 0 or 1", () => {
    for (const lockedVote of [0, 1]) {
      for (let seatIndex = 0; seatIndex < 5; seatIndex++) {
        expect(canSeatStillVote({ ...base, seatIndex, lockedVote })).toBe(true);
      }
    }
  });

  it("locks seats from the one after the nominee onwards", () => {
    // order: 2,3,4,0,1 ; lockedVote 3 locks seats 2 and 3
    const can = (seatIndex) =>
      canSeatStillVote({ ...base, seatIndex, lockedVote: 3 });
    expect([2, 3].map(can)).toEqual([false, false]);
    expect([4, 0, 1].map(can)).toEqual([true, true, true]);
  });

  it("wraps around the end of the circle", () => {
    // order: 2,3,4,0,1 ; lockedVote 5 locks 2,3,4,0 and leaves the nominee
    const can = (seatIndex) =>
      canSeatStillVote({ ...base, seatIndex, lockedVote: 5 });
    expect([2, 3, 4, 0].map(can)).toEqual([false, false, false, false]);
    expect(can(1)).toBe(true);
  });

  it("works for a nominee in seat 0", () => {
    const opts = { nomineeIndex: 0, playerCount: 3 };
    expect(canSeatStillVote({ ...opts, seatIndex: 1, lockedVote: 2 })).toBe(
      false,
    );
    expect(canSeatStillVote({ ...opts, seatIndex: 0, lockedVote: 3 })).toBe(
      true,
    );
  });
});
