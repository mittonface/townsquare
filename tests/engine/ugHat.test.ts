import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  GOD_OF_UG,
  checkInvariants,
  normalizeState,
  seatVoteWeight,
  view,
} from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { as, must, play, refused, run, seatedGame } from "./fixtures.ts";

/**
 * The God of Ug's Ug hat (#359): one public hat, given and passed by the
 * storyteller, whose wearer votes twice. Its second vote is tracked apart
 * from the storyteller's own Voting Twice toggle (`hasTwoVotes`), so that
 * neither clobbers the other: `seatVoteWeight` combines them.
 */

const st = as("st");
const hat = (seat: string | null): Command => ({ type: "setUgHat", seat });

/** seatedGame with the God of Ug in play. */
function ugGame(): GameState {
  return must(seatedGame(), st, { type: "addNpc", roleId: GOD_OF_UG });
}

/** Nomination s3 → s2: voting order s3, s4, s1, s2. */
const nominate = (s: GameState) =>
  must(s, st, { type: "nominate", nominator: "s3", nominee: "s2" });

describe("the Ug hat (#359)", () => {
  it("is worn by nobody at first, and the God of Ug is needed to give it", () => {
    expect(seatedGame().public.ugHat).toBeNull();
    expect(refused(seatedGame(), st, hat("s1"))).toMatch(/God of Ug/);
  });

  it("gives its wearer two votes and turns Voting Twice on", () => {
    const s = run(ugGame(), [st, hat("s1")]);
    expect(s.public.ugHat).toBe("s1");
    expect(seatVoteWeight(s, "s1")).toBe(2);
    expect(seatVoteWeight(s, "s2")).toBe(1);
    expect(s.public.settings.twoVotesEnabled).toBe(true);
    // the hat's vote is its own: the seat's toggle is untouched
    expect(s.public.seatsById.s1.hasTwoVotes).toBe(false);
  });

  it("passes: the new wearer votes twice, the old one once", () => {
    const s = run(ugGame(), [st, hat("s1")], [st, hat("s2")]);
    expect(s.public.ugHat).toBe("s2");
    expect(seatVoteWeight(s, "s1")).toBe(1);
    expect(seatVoteWeight(s, "s2")).toBe(2);
  });

  it("comes off with setUgHat null", () => {
    const s = run(ugGame(), [st, hat("s1")], [st, hat(null)]);
    expect(s.public.ugHat).toBeNull();
    expect(seatVoteWeight(s, "s1")).toBe(1);
  });

  it("is storyteller-only, and needs an existing seat", () => {
    const s = ugGame();
    expect(refused(s, as("p1"), hat("p1"))).toMatch(/not allowed/);
    expect(refused(s, as("p1"), hat(null))).toMatch(/not allowed/);
    expect(refused(s, st, hat("s99"))).toBeTruthy();
  });

  it("is public: everyone's view shows the wearer", () => {
    const s = run(ugGame(), [st, hat("s2")]);
    for (const id of ["st", "p1", "p2", "spec"]) {
      expect(view(s, id).public.ugHat).toBe("s2");
    }
  });

  it("lets its wearer vote 2, and passing it takes a ballot of 2 down to 1", () => {
    let s = run(ugGame(), [st, hat("s1")]);
    s = nominate(s);
    expect(
      refused(s, as("p2"), { type: "vote", seat: "s2", value: 2 }),
    ).toMatch(/one vote/);
    s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
    expect(s.ballots.votes.s1).toBe(2);
    s = run(s, [st, hat("s3")]);
    expect(s.ballots.votes.s1).toBe(1);
    s = run(s, [as("p3"), { type: "vote", seat: "s3", value: 2 }]);
    expect(s.ballots.votes.s3).toBe(2);
  });

  it("counts the wearer's two votes in the recorded tally", () => {
    let s = nominate(run(ugGame(), [st, hat("s1")]));
    s = run(
      s,
      [as("p1"), { type: "vote", seat: "s1", value: 2 }],
      [as("p3"), { type: "vote", seat: "s3", value: 1 }],
      [st, { type: "endNomination", record: true }],
    );
    const record = s.grimoire.voteHistory[0];
    expect(record.count).toBe(3);
    expect(record.voters).toEqual(["Cara", "Alice", "Alice"]);
  });

  it("raising the wearer's hand keeps a 2 vote (#291)", () => {
    let s = nominate(run(ugGame(), [st, hat("s1")]));
    s = run(
      s,
      [as("p1"), { type: "vote", seat: "s1", value: 2 }],
      [as("p1"), { type: "raiseHand", seat: "s1", raised: true }],
    );
    expect(s.ballots.votes.s1).toBe(2);
  });

  describe("with another source of two votes", () => {
    it("passing the hat away keeps a seat's own second vote", () => {
      let s = run(
        ugGame(),
        [st, hat("s1")],
        [st, { type: "setTwoVotes", seat: "s1", hasTwoVotes: true }],
      );
      s = nominate(s);
      s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
      s = run(s, [st, hat("s2")]);
      expect(seatVoteWeight(s, "s1")).toBe(2);
      expect(s.ballots.votes.s1).toBe(2);
      expect(s.public.seatsById.s1.hasTwoVotes).toBe(true);
    });

    it("taking a seat's own second vote away keeps the hat's", () => {
      let s = run(
        ugGame(),
        [st, hat("s1")],
        [st, { type: "setTwoVotes", seat: "s1", hasTwoVotes: true }],
      );
      s = nominate(s);
      s = run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 2 }],
        [st, { type: "setTwoVotes", seat: "s1", hasTwoVotes: false }],
      );
      expect(seatVoteWeight(s, "s1")).toBe(2);
      expect(s.ballots.votes.s1).toBe(2);
    });

    it("turning Voting Twice off clears the toggles but not the hat", () => {
      let s = run(
        ugGame(),
        [st, hat("s1")],
        [st, { type: "setTwoVotes", seat: "s2", hasTwoVotes: true }],
      );
      s = nominate(s);
      s = run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 2 }],
        [as("p2"), { type: "vote", seat: "s2", value: 2 }],
        [st, { type: "setSetting", key: "twoVotesEnabled", value: false }],
      );
      expect(s.public.ugHat).toBe("s1");
      expect(seatVoteWeight(s, "s1")).toBe(2);
      expect(seatVoteWeight(s, "s2")).toBe(1);
      expect(s.ballots.votes).toMatchObject({ s1: 2, s2: 1 });
    });
  });

  describe("comes off by itself", () => {
    it("when the God of Ug is removed, with its second vote", () => {
      let s = nominate(run(ugGame(), [st, hat("s1")]));
      s = run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 2 }],
        [st, { type: "removeNpc", roleId: GOD_OF_UG }],
      );
      expect(s.public.ugHat).toBeNull();
      expect(s.ballots.votes.s1).toBe(1);
    });

    it("when the script changes", () => {
      const s = run(
        ugGame(),
        [st, hat("s1")],
        [st, { type: "setEdition", editionId: "tb" }],
      );
      expect(s.public.ugHat).toBeNull();
    });

    it("when the wearer's seat is removed", () => {
      const s = run(
        ugGame(),
        [st, hat("s4")],
        [st, { type: "removeSeat", seat: "s4" }],
      );
      expect(s.public.ugHat).toBeNull();
    });

    it("but not when the wearer's seat moves or swaps", () => {
      const s = run(
        ugGame(),
        [st, hat("s1")],
        [st, { type: "swapSeats", a: "s1", b: "s2" }],
        [st, { type: "moveSeat", seat: "s1", toIndex: 3 }],
      );
      expect(s.public.ugHat).toBe("s1");
    });

    it("when a new game starts, or the roles are cleared", () => {
      let s = run(ugGame(), [st, hat("s1")], [st, { type: "resetGame" }]);
      expect(s.public.ugHat).toBeNull();
      expect(s.public.npcs).toContain(GOD_OF_UG);
      s = run(s, [st, hat("s1")], [st, { type: "clearRoles" }]);
      expect(s.public.ugHat).toBeNull();
    });
  });

  it("is checked by the invariants", () => {
    const s = structuredClone(ugGame());
    s.public.ugHat = "s99";
    expect(checkInvariants(s).join()).toMatch(/ugHat/);
    const t = structuredClone(seatedGame());
    t.public.ugHat = "s1";
    expect(checkInvariants(t).join()).toMatch(/God of Ug/);
    const u = structuredClone(nominate(ugGame()));
    u.ballots.votes.s1 = 2;
    expect(checkInvariants(u).join()).toMatch(/voted twice/);
    u.public.ugHat = "s1";
    expect(checkInvariants(u)).toEqual([]);
  });

  it("loads into a game saved before it existed", () => {
    const old = structuredClone(ugGame()) as unknown as {
      public: Record<string, unknown>;
    };
    delete old.public.ugHat;
    const s = normalizeState(old as unknown as GameState);
    expect(s.public.ugHat).toBeNull();
    expect(checkInvariants(s)).toEqual([]);
  });

  // -------------------------------------------------------------- property

  const SEATS = ["s1", "s2", "s3", "s4"] as const;
  const OCCUPANT: Record<string, string> = { s1: "p1", s2: "p2", s3: "p3" };
  const seatArb = fc.constantFrom(...SEATS);
  const moveArb: fc.Arbitrary<[Actor, Command]> = fc.oneof(
    {
      arbitrary: fc
        .option(seatArb, { nil: null })
        .map((s) => [st, hat(s)] as [Actor, Command]),
      weight: 3,
    },
    {
      arbitrary: fc
        .tuple(seatArb, fc.boolean())
        .map(
          ([seat, hasTwoVotes]) =>
            [st, { type: "setTwoVotes", seat, hasTwoVotes }] as [
              Actor,
              Command,
            ],
        ),
      weight: 2,
    },
    {
      arbitrary: fc
        .tuple(seatArb, fc.constantFrom<0 | 1 | 2>(0, 1, 2), fc.boolean())
        .map(
          ([seat, value, byStoryteller]) =>
            [
              byStoryteller || !OCCUPANT[seat] ? st : as(OCCUPANT[seat]),
              { type: "vote", seat, value },
            ] as [Actor, Command],
        ),
      weight: 4,
    },
    {
      arbitrary: fc
        .boolean()
        .map(
          (value) =>
            [st, { type: "setSetting", key: "twoVotesEnabled", value }] as [
              Actor,
              Command,
            ],
        ),
      weight: 1,
    },
    {
      arbitrary: fc
        .constantFrom<Command>(
          { type: "addNpc", roleId: GOD_OF_UG },
          { type: "removeNpc", roleId: GOD_OF_UG },
          { type: "nominate", nominator: "s3", nominee: "s2" },
          { type: "endNomination", record: true },
        )
        .map((c) => [st, c] as [Actor, Command]),
      weight: 2,
    },
  );

  it("property: a seat votes twice exactly when its toggle or the hat says so", () => {
    fc.assert(
      fc.property(fc.array(moveArb, { maxLength: 40 }), (moves) => {
        play(ugGame(), moves, (next, prev, [, command]) => {
          for (const seat of SEATS) {
            const s = next.public.seatsById[seat];
            expect(seatVoteWeight(next, seat)).toBe(
              s.hasTwoVotes || next.public.ugHat === seat ? 2 : 1,
            );
            // a seat that kept two votes keeps its ballot of 2
            if (
              command.type !== "vote" &&
              command.type !== "endNomination" &&
              command.type !== "nominate" &&
              prev.ballots.votes[seat] === 2 &&
              seatVoteWeight(next, seat) === 2
            ) {
              expect(next.ballots.votes[seat]).toBe(2);
            }
          }
          expect(
            next.public.ugHat === null || next.public.npcs.includes(GOD_OF_UG),
          ).toBe(true);
        });
      }),
      { numRuns: 300 },
    );
  });
});
