// Who's on the block (#297): engine/votes.ts `dayBlocks`, `blockStatus` and
// `blockOutcome`, from the vote history and the living count.
import { describe, it, expect } from "vitest";
import {
  blockNeeds,
  blockOutcome,
  blockStatus,
  dayBlocks,
  secretVoteToday,
  todaysBlock,
  view,
} from "../../engine/index.ts";
import type { GameState, VoteRecord } from "../../engine/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";

const st = as("st");

/** A recorded execution on day 1 with `count` votes and majority 4 (7 or 8 alive). */
function record(
  nominee: string,
  count: number,
  extra: Partial<VoteRecord> = {},
): VoteRecord {
  return {
    nominator: "s1",
    nominee,
    nominatorName: "Alice",
    nomineeName: nominee.toUpperCase(),
    nominatorMember: null,
    nomineeMember: null,
    day: 1,
    votes: {},
    voters: [],
    voterMembers: [],
    count,
    majority: 4,
    kind: "execution",
    secret: false,
    ...extra,
  };
}

/** seatedGame's 4 seats (s1..s4, nobody dead: threshold 2), on day 1, with `history`. */
function withHistory(history: VoteRecord[], day = 1): GameState {
  const s = structuredClone(seatedGame());
  s.public.phase = { time: "day", number: day };
  s.grimoire.voteHistory = history;
  return s;
}

describe("dayBlocks", () => {
  it("puts the first nominee to reach the majority on the block", () => {
    expect(dayBlocks([record("a", 4)]).get(1)).toEqual({
      index: 0,
      highest: 4,
      tied: false,
    });
  });

  it("ignores a nomination short of its majority", () => {
    expect(dayBlocks([record("a", 3)]).get(1)).toEqual({
      index: null,
      highest: null,
      tied: false,
    });
    // ...even after one that reached it
    expect(dayBlocks([record("a", 4), record("b", 3)]).get(1)?.index).toBe(0);
  });

  it("takes everyone off the block on a tie, and puts the next higher on", () => {
    const tie = [record("a", 5), record("b", 5)];
    expect(dayBlocks(tie).get(1)).toEqual({
      index: null,
      highest: 5,
      tied: true,
    });
    // a lower count after a tie changes nothing
    expect(dayBlocks([...tie, record("c", 4)]).get(1)?.tied).toBe(true);
    expect(dayBlocks([...tie, record("c", 6)]).get(1)).toEqual({
      index: 2,
      highest: 6,
      tied: false,
    });
  });

  it("needs strictly more votes to replace the nominee on the block", () => {
    expect(dayBlocks([record("a", 5), record("b", 6)]).get(1)?.index).toBe(1);
    expect(dayBlocks([record("a", 6), record("b", 5)]).get(1)?.index).toBe(0);
  });

  it("ignores exiles", () => {
    const exile = record("t", 8, { kind: "exile", majority: 5 });
    expect(dayBlocks([exile]).get(1)).toBeUndefined();
    expect(dayBlocks([record("a", 4), exile]).get(1)?.index).toBe(0);
  });

  it("keeps each day apart", () => {
    const days = dayBlocks([record("a", 5), record("b", 4, { day: 2 })]);
    expect(days.get(1)?.index).toBe(0);
    expect(days.get(2)?.index).toBe(1);
  });

  it("leaves out records saved before the day was recorded", () => {
    const old = record("a", 5) as Partial<VoteRecord>;
    delete old.day;
    expect([...dayBlocks([old as VoteRecord]).keys()]).toEqual([]);
  });
});

describe("blockStatus", () => {
  it("with no votes today, needs the majority of the living", () => {
    // 4 alive: 2
    expect(blockStatus(withHistory([]))).toEqual({
      onBlock: null,
      highest: null,
      tied: false,
      threshold: 2,
      toTie: null,
      toBlock: 2,
    });
  });

  it("rounds half the living up, counting only the living", () => {
    let s = must(seatedGame(), st, { type: "addSeat" });
    expect(blockStatus(s).threshold).toBe(3); // 5 alive
    s = must(s, st, { type: "setDead", seat: "s1", isDead: true });
    expect(blockStatus(s).threshold).toBe(2); // 4 alive
    s = must(s, st, { type: "setDead", seat: "s2", isDead: true });
    expect(blockStatus(s).threshold).toBe(2); // 3 alive
  });

  it("names who is on the block, and what ties and beats them", () => {
    const status = blockStatus(withHistory([record("s2", 3, { majority: 2 })]));
    expect(status).toMatchObject({
      onBlock: { seat: "s2", name: "S2", votes: 3 },
      highest: 3,
      tied: false,
      toTie: 3,
      toBlock: 4,
    });
  });

  it("reports a tie with nobody on the block", () => {
    const s = withHistory([
      record("s2", 3, { majority: 2 }),
      record("s3", 3, { majority: 2 }),
    ]);
    expect(blockStatus(s)).toMatchObject({
      onBlock: null,
      highest: 3,
      tied: true,
      toTie: 3,
      toBlock: 4,
    });
  });

  it("starts each day with nobody on the block", () => {
    const s = withHistory([record("s2", 3, { majority: 2 })], 2);
    expect(blockStatus(s)).toMatchObject({ onBlock: null, toBlock: 2 });
  });

  it("follows the records the engine writes, day by day", () => {
    let s = seatedGame();
    const nominate = (nominee: string, yes: string[]) => {
      s = must(s, st, { type: "nominate", nominator: "s1", nominee });
      for (const seat of yes) s = must(s, st, { type: "vote", seat, value: 1 });
      s = must(s, st, { type: "endNomination", record: true });
    };
    s = must(s, st, { type: "setPhase", time: "night" });
    s = must(s, st, { type: "setPhase", time: "day" });
    nominate("s2", ["s1", "s2"]);
    expect(blockStatus(s).onBlock).toMatchObject({ seat: "s2", votes: 2 });
    nominate("s3", ["s1", "s2"]);
    expect(blockStatus(s)).toMatchObject({ onBlock: null, tied: true });
    nominate("s4", ["s1", "s2", "s3"]);
    expect(blockStatus(s).onBlock).toMatchObject({ seat: "s4", votes: 3 });
    // a new day
    s = must(s, st, { type: "setPhase", time: "night" });
    expect(blockStatus(s)).toMatchObject({ onBlock: null, highest: null });
    s = must(s, st, { type: "setPhase", time: "day" });
    expect(blockStatus(s).onBlock).toBeNull();
  });

  it("reaches players as the view's block, as they have no vote history", () => {
    const s = withHistory([record("s2", 3, { majority: 2 })]);
    const player = view(s, "p1");
    expect(player.grimoire).toBeNull();
    expect(player.block).toEqual(todaysBlock(s));
    expect(blockNeeds(player, player.block!)).toEqual(blockStatus(s));
  });

  it("is hidden from players after a secret execution vote today, not an exile", () => {
    const secret = record("s2", 3, { majority: 2, secret: true });
    const exile = { ...secret, kind: "exile" as const };
    expect(secretVoteToday(withHistory([exile]))).toBe(false);
    expect(secretVoteToday(withHistory([secret], 2))).toBe(false);
    const s = withHistory([secret]);
    expect(secretVoteToday(s)).toBe(true);
    expect(view(s, "p1").block).toBeNull();
    expect(view(s, "st").block).toEqual(todaysBlock(s));
  });
});

describe("blockOutcome", () => {
  const status = (history: VoteRecord[]) => blockStatus(withHistory(history));

  it("goes on the block from the threshold up, with nobody on it", () => {
    expect(blockOutcome(status([]), 1, false)).toBe("none");
    expect(blockOutcome(status([]), 2, false)).toBe("block");
  });

  it("ties, beats or falls short of the nominee on the block", () => {
    const s = status([record("s2", 3, { majority: 2 })]);
    expect(blockOutcome(s, 2, false)).toBe("none");
    expect(blockOutcome(s, 3, false)).toBe("tie");
    expect(blockOutcome(s, 4, false)).toBe("block");
  });

  it("never moves the block for an exile", () => {
    expect(blockOutcome(status([]), 4, true)).toBe("exile");
  });
});
