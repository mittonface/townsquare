import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  BANSHEE,
  checkInvariants,
  ghostVoteExempt,
  normalizeState,
  seatVoteWeight,
  spendsGhostVote,
  view,
} from "../../engine/index.ts";
import type { Command, GameState } from "../../engine/index.ts";
import { stepArb, type Step } from "./arbitraries/index.ts";
import {
  SYSTEM,
  as,
  must,
  play,
  refused,
  run,
  seatedGame,
} from "./fixtures.ts";

/**
 * The Banshee (#351): once the storyteller says the Demon killed the
 * Banshee (`setBansheeKilled`), the seat votes twice and votes while dead
 * without ever spending a ghost vote. Nothing about a Banshee is public
 * before that.
 */

const st = as("st");
const killed = (seat: string, announce = true): Command => ({
  type: "setBansheeKilled",
  seat,
  killed: true,
  announce,
});
const undo = (seat: string): Command => ({
  type: "setBansheeKilled",
  seat,
  killed: false,
});

/** Nomination s3 → s2: voting order s3, s4, s1, s2. */
const nominate = (s: GameState, nominee = "s2") =>
  must(s, st, { type: "nominate", nominator: "s3", nominee });

/** Every vote locked, then closed and recorded. */
const finish = (s: GameState) => {
  let g = must(s, st, { type: "startVote", countdown: false });
  for (let i = 0; i < 5; i++) g = must(g, SYSTEM, { type: "tickVote" });
  return run(g, [st, { type: "endNomination" }]);
};

/** seatedGame with s1's character the Banshee (storyteller-only). */
const bansheeGame = () =>
  run(seatedGame(), [st, { type: "assignRole", seat: "s1", roleId: BANSHEE }]);

describe("the Banshee killed by the Demon (#351)", () => {
  it("in one command: dead, two votes, Voting Twice on, announced", () => {
    const s = run(bansheeGame(), [st, killed("s1")]);
    expect(s.public.bansheeKilled).toEqual(["s1"]);
    expect(s.public.seatsById.s1.isDead).toBe(true);
    expect(s.public.settings.twoVotesEnabled).toBe(true);
    expect(seatVoteWeight(s, "s1")).toBe(2);
    expect(seatVoteWeight(s, "s2")).toBe(1);
    // its own source: the storyteller's toggle is untouched
    expect(s.public.seatsById.s1.hasTwoVotes).toBe(false);
    expect(s.public.bansheeAnnounced).toEqual({ version: s.version });
  });

  it("announces only when asked", () => {
    const s = run(bansheeGame(), [st, killed("s1", false)]);
    expect(s.public.bansheeKilled).toEqual(["s1"]);
    expect(s.public.bansheeAnnounced).toBeNull();
    const t = run(bansheeGame(), [
      st,
      { type: "setBansheeKilled", seat: "s1", killed: true },
    ]);
    expect(t.public.bansheeAnnounced).toBeNull();
  });

  it("is storyteller-only and needs an existing seat", () => {
    const s = bansheeGame();
    for (const id of ["p1", "p2", "spec"]) {
      expect(refused(s, as(id), killed("s1"))).toMatch(/not allowed/);
      expect(refused(s, as(id), undo("s1"))).toMatch(/not allowed/);
    }
    expect(refused(s, st, killed("s99"))).toBeTruthy();
  });

  it("gives back a ghost vote spent before", () => {
    let s = run(
      bansheeGame(),
      [st, { type: "setDead", seat: "s1", isDead: true }],
      [st, { type: "setGhostVoteUsed", seat: "s1", used: true }],
    );
    s = run(s, [st, killed("s1")]);
    expect(s.public.seatsById.s1.ghostVoteUsed).toBe(false);
  });

  it("is public: everyone sees it, and the announcement", () => {
    const s = run(bansheeGame(), [st, killed("s1")]);
    for (const id of ["st", "p1", "p2", "spec", "nobody"]) {
      const v = view(s, id);
      expect(v.public.bansheeKilled).toEqual(["s1"]);
      expect(v.public.bansheeAnnounced).toEqual(s.public.bansheeAnnounced);
      // the view answers like the state
      expect(seatVoteWeight(v, "s1")).toBe(2);
      expect(ghostVoteExempt(v, "s1")).toBe(true);
    }
  });

  describe("voting while dead", () => {
    it("votes twice on every nomination and never spends its ghost vote", () => {
      let s = run(bansheeGame(), [st, killed("s1")]);
      for (const nominee of ["s2", "s4", "s2"]) {
        s = nominate(s, nominee);
        s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
        s = finish(s);
        const record = s.grimoire.voteHistory.at(-1)!;
        expect(record.votes.s1).toBe(2);
        expect(record.count).toBe(2);
        expect(s.public.seatsById.s1.ghostVoteUsed).toBe(false);
      }
      expect(spendsGhostVote(s, "s1")).toBe(false);
    });

    it("refuses the storyteller marking its ghost vote used", () => {
      const s = run(bansheeGame(), [st, killed("s1")]);
      expect(
        refused(s, st, { type: "setGhostVoteUsed", seat: "s1", used: true }),
      ).toMatch(/never spends/);
      // giving one back is harmless
      run(s, [st, { type: "setGhostVoteUsed", seat: "s1", used: false }]);
    });

    it("casts 2 by raising the hand after voting 2 (#291)", () => {
      let s = nominate(run(bansheeGame(), [st, killed("s1")]));
      s = run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 2 }],
        [as("p1"), { type: "raiseHand", seat: "s1", raised: true }],
      );
      expect(s.ballots.votes.s1).toBe(2);
    });

    it("an ordinary dead seat still spends its ghost vote alongside", () => {
      let s = run(
        bansheeGame(),
        [st, killed("s1")],
        [st, { type: "setDead", seat: "s4", isDead: true }],
      );
      s = nominate(s);
      s = run(
        s,
        [as("p1"), { type: "vote", seat: "s1", value: 2 }],
        [st, { type: "vote", seat: "s4", value: 1 }],
      );
      s = finish(s);
      expect(s.public.seatsById.s1.ghostVoteUsed).toBe(false);
      expect(s.public.seatsById.s4.ghostVoteUsed).toBe(true);
    });
  });

  it("keeps its second vote when Voting Twice is turned off", () => {
    const s = run(
      bansheeGame(),
      [st, killed("s1")],
      [st, { type: "setSetting", key: "twoVotesEnabled", value: false }],
    );
    expect(seatVoteWeight(s, "s1")).toBe(2);
  });

  describe("undo", () => {
    it("takes the second vote, the exemption and the announcement away", () => {
      let s = run(bansheeGame(), [st, killed("s1")]);
      s = nominate(s);
      s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
      s = run(s, [st, undo("s1")]);
      expect(s.public.bansheeKilled).toEqual([]);
      expect(s.public.bansheeAnnounced).toBeNull();
      expect(seatVoteWeight(s, "s1")).toBe(1);
      expect(s.ballots.votes.s1).toBe(1);
      // still dead, and Voting Twice stays on
      expect(s.public.seatsById.s1.isDead).toBe(true);
      expect(s.public.settings.twoVotesEnabled).toBe(true);
      // now the vote spends the ghost vote
      s = finish(s);
      expect(s.public.seatsById.s1.ghostVoteUsed).toBe(true);
    });

    it("keeps a ballot of 2 when the seat has its own second vote", () => {
      let s = run(
        bansheeGame(),
        [st, killed("s1")],
        [st, { type: "setTwoVotes", seat: "s1", hasTwoVotes: true }],
      );
      s = nominate(s);
      s = run(s, [as("p1"), { type: "vote", seat: "s1", value: 2 }]);
      s = run(s, [st, undo("s1")]);
      expect(s.ballots.votes.s1).toBe(2);
    });

    it("of one Banshee keeps another's announcement", () => {
      const s = run(
        bansheeGame(),
        [st, killed("s1")],
        [st, killed("s2", false)],
        [st, undo("s2")],
      );
      expect(s.public.bansheeKilled).toEqual(["s1"]);
      expect(s.public.bansheeAnnounced).not.toBeNull();
    });
  });

  it("goes with the seat, a new game, cleared roles and an import", () => {
    let s = run(
      bansheeGame(),
      [st, killed("s4")],
      [st, { type: "removeSeat", seat: "s4" }],
    );
    expect(s.public.bansheeKilled).toEqual([]);
    expect(s.public.bansheeAnnounced).toBeNull();
    for (const type of ["resetGame", "clearRoles"] as const) {
      s = run(bansheeGame(), [st, killed("s1")], [st, { type }]);
      expect(s.public.bansheeKilled).toEqual([]);
      expect(s.public.bansheeAnnounced).toBeNull();
    }
  });

  it("is empty in a game saved before it existed", () => {
    const old = structuredClone(seatedGame()) as Partial<GameState> & GameState;
    const pub = old.public as unknown as Record<string, unknown>;
    delete pub.bansheeKilled;
    delete pub.bansheeAnnounced;
    const s = normalizeState(old);
    expect(s.public.bansheeKilled).toEqual([]);
    expect(s.public.bansheeAnnounced).toBeNull();
    expect(checkInvariants(s)).toEqual([]);
  });

  it("invariants: no spent ghost vote, a seat that exists, once", () => {
    const s = run(bansheeGame(), [st, killed("s1")]);
    const spent = structuredClone(s);
    spent.public.seatsById.s1.ghostVoteUsed = true;
    expect(checkInvariants(spent).join()).toMatch(/spent a ghost vote/);
    const gone = structuredClone(s);
    gone.public.bansheeKilled = ["s99"];
    expect(checkInvariants(gone).join()).toMatch(/isn't a seat/);
    const twice = structuredClone(s);
    twice.public.bansheeKilled = ["s1", "s1"];
    expect(checkInvariants(twice).join()).toMatch(/twice/);
    const stray = structuredClone(bansheeGame());
    stray.public.bansheeAnnounced = { version: 1 };
    expect(checkInvariants(stray).join()).toMatch(/bansheeAnnounced/);
  });
});

describe("the Banshee stays hidden until the storyteller uses it (#351)", () => {
  /**
   * Commands that may show a character to players on purpose (sending
   * characters tells the Banshee's player their own).
   */
  const SHOWS = new Set([
    "sendCharacters",
    "revealSeat",
    "revealGrimoire",
    "showGrimoire",
    "setBansheeKilled",
  ]);
  const quiet = (step: Step) =>
    typeof step === "function" || !SHOWS.has(step[1].type);

  const withRole = (roleId: string) =>
    run(seatedGame(), [st, { type: "assignRole", seat: "s1", roleId }]);

  it("no player or spectator view differs for a Banshee in play", () => {
    for (const id of ["p1", "p2", "spec", "nobody"]) {
      expect(view(withRole(BANSHEE), id)).toEqual(view(withRole("chef"), id));
    }
  });

  it("for any command sequence, no view but a storyteller's tells a Banshee from another character", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 30, size: "max" }),
        (steps) => {
          const quietSteps = steps.filter(quiet);
          const views = (roleId: string) => {
            const out: unknown[] = [];
            play(withRole(roleId), quietSteps, (next) => {
              for (const id of ["p1", "p2", "p3", "spec", "nobody"]) {
                // (a player promoted to storyteller sees the grimoire)
                if (next.members[id]?.kind === "storyteller") continue;
                out.push(view(next, id));
              }
            });
            return out;
          };
          expect(views(BANSHEE)).toEqual(views("chef"));
        },
      ),
      { numRuns: 150 },
    );
  }, 60_000);

  it("for any command sequence, bansheeKilled changes only by a storyteller's setBansheeKilled, or with its seat", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          play(withRole(BANSHEE), steps, (next, prev, [actor, command]) => {
            const before = prev.public.bansheeKilled;
            const after = next.public.bansheeKilled;
            const added = after.filter((s) => !before.includes(s));
            if (added.length) {
              expect(command.type).toBe("setBansheeKilled");
              const by = actor.kind === "member" ? actor.id : "";
              expect(prev.members[by]?.kind).toBe("storyteller");
            }
          });
        },
      ),
      { numRuns: 150 },
    );
  }, 60_000);
});
