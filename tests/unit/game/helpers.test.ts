import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import { nightOrder, nightNumbers } from "../../../engine/nightOrder.ts";
import { voteCount, majority } from "../../../engine/votes.ts";
import type { GameState } from "../../../engine/index.ts";
import {
  handLabel,
  isStoryteller,
  memberPronouns,
  myHandRaised,
  mySeat,
  nextHandVote,
  npcsInPlay,
  reminderToken,
  roleById,
  scriptRoles,
  seatHandRaised,
  seatName,
  seatPronouns,
  seatRole,
  townSquareCounts,
  toggleHandCommand,
  townStats,
} from "@/game/helpers";
import {
  viewCanStillVote,
  viewNightNumbers,
  viewNightOrder,
  viewVoteTally,
} from "@/game/viewQueries";
import { as, must, seatedGame, SYSTEM } from "../../helpers/game.ts";

/** seatedGame() with roles: s1 imp, s2 washerwoman (told), s3 a Traveller. */
function game(): GameState {
  let s = seatedGame();
  const st = as("st");
  s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "washerwoman" });
  s = must(s, st, { type: "setAlignment", seat: "s1", alignment: 2 });
  s = must(s, st, { type: "sendCharacters" });
  s = must(s, st, { type: "assignRole", seat: "s3", roleId: "scapegoat" });
  return s;
}

describe("role lookup", () => {
  const custom = () =>
    must(seatedGame(), as("st"), {
      type: "loadScript",
      roles: [
        "imp",
        { id: "my_role", name: "Mine", team: "townsfolk", ability: "x" },
      ],
      meta: { name: "Custom" },
    });

  it("finds official and custom roles", () => {
    const v = view(custom(), "p1");
    expect(roleById(v, "imp")?.name).toBe("Imp");
    expect(roleById(v, "myrole")?.name).toBe("Mine");
    expect(roleById(v, "nope")).toBeUndefined();
    expect(roleById(v, null)).toBeUndefined();
  });

  it("lists the script's roles and the Fabled/Loric in play", () => {
    const v = view(custom(), "p1");
    expect(scriptRoles(v).map((r) => r.id)).toEqual(["myrole", "imp"]);
    // a custom role brings the Bootlegger
    expect(npcsInPlay(v).map((r) => r.id)).toEqual(["bootlegger"]);
  });
});

describe("who am I", () => {
  it("knows storytellers, seats and spectators", () => {
    const s = seatedGame();
    expect(isStoryteller(view(s, "st"))).toBe(true);
    expect(isStoryteller(view(s, "p1"))).toBe(false);
    expect(mySeat(view(s, "p2"))).toBe("s2");
    expect(mySeat(view(s, "st"))).toBeNull();
    expect(mySeat(view(s, "spec"))).toBeNull();
    expect(mySeat(view(s, null))).toBeNull();
  });
});

describe("seatPronouns and memberPronouns (#307)", () => {
  it("shows the occupant's account pronouns, else an empty seat's note", () => {
    let s = must(seatedGame(), SYSTEM, {
      type: "setMemberPronouns",
      member: "p2",
      pronouns: "he/him",
    });
    s = must(s, SYSTEM, {
      type: "setMemberPronouns",
      member: "spec",
      pronouns: "xe/xem",
    });
    s = must(s, as("st"), { type: "setPronouns", seat: "s4", pronouns: "any" });
    const v = view(s, "p1");
    expect(seatPronouns(v, "s1")).toBe("");
    expect(seatPronouns(v, "s2")).toBe("he/him");
    expect(seatPronouns(v, "s4")).toBe("any");
    expect(seatPronouns(v, "missing")).toBe("");
    expect(memberPronouns(v, "p2")).toBe("he/him");
    expect(memberPronouns(v, null)).toBe("");
    // a spectator's aren't in a player's view at all
    expect(memberPronouns(v, "spec")).toBe("");
    expect(memberPronouns(view(s, "st"), "spec")).toBe("xe/xem");
  });
});

describe("seatName", () => {
  it("shows the occupant's name, else the label, else nothing", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "addSeat" });
    const v = view(s, "p1");
    expect(seatName(v, "s1")).toBe("Alice");
    expect(seatName(v, "s4")).toBe("Dan");
    expect(seatName(v, "s5")).toBe("");
    expect(seatName(v, "missing")).toBe("");
  });

  it("uses the member's current name", () => {
    const s = must(seatedGame(), SYSTEM, {
      type: "setMemberName",
      member: "p1",
      name: "Alicia",
    });
    expect(seatName(view(s, "p3"), "s1")).toBe("Alicia");
  });
});

describe("seatRole", () => {
  it("shows a storyteller the grimoire", () => {
    const v = view(game(), "st");
    expect(seatRole(v, "s1")).toMatchObject({
      role: { id: "imp" },
      alignment: 2,
    });
    expect(seatRole(v, "s4")).toBeNull();
  });

  it("shows a player their told role and public Travellers only", () => {
    const v = view(game(), "p2");
    expect(seatRole(v, "s2")?.role.id).toBe("washerwoman");
    expect(seatRole(v, "s1")).toBeNull();
    expect(seatRole(v, "s3")?.role.id).toBe("scapegoat");
    // p1 was told imp, but p2 can't see that
    expect(seatRole(view(game(), "p1"), "s1")?.role.id).toBe("imp");
  });

  it("shows everyone the grimoire once revealed", () => {
    const s = must(game(), as("st"), { type: "revealGrimoire" });
    expect(seatRole(view(s, "spec"), "s1")?.role.id).toBe("imp");
  });
});

describe("reminderToken", () => {
  it("maps a character's reminder to its token data", () => {
    const v = view(seatedGame(), "st");
    expect(reminderToken(v, { roleId: "imp", text: "Dead" })).toEqual({
      id: "imp",
      name: "Dead",
      team: "demon",
      edition: "tb",
      image: undefined,
      imageAlt: undefined,
    });
  });

  it("uses the generic icons for Good, Evil and custom notes", () => {
    const v = view(seatedGame(), "st");
    expect(reminderToken(v, { roleId: "custom", text: "Note" })).toEqual({
      id: "custom",
      name: "Note",
      imageAlt: "custom",
    });
    expect(reminderToken(v, { roleId: "evil", text: "Evil" }).imageAlt).toBe(
      "evil",
    );
  });
});

describe("townStats", () => {
  it("counts seats, life, votes and Travellers", () => {
    let s = game();
    s = must(s, as("st"), { type: "setDead", seat: "s1", isDead: true });
    s = must(s, as("st"), { type: "setDead", seat: "s2", isDead: true });
    s = must(s, as("st"), { type: "setGhostVoteUsed", seat: "s2", used: true });
    const stats = townStats(view(s, "st"));
    expect(stats).toMatchObject({
      seats: 4,
      alive: 2,
      votes: 3,
      travellers: 1,
      nonTravellers: 3,
    });
    expect(stats.setup).toBeUndefined(); // fewer than 5
  });

  it("gives the setup table's counts from 5 non-Travellers", () => {
    // 8 seats
    const s = must(seatedGame(), as("st"), { type: "addSeats", count: 4 });
    expect(townStats(view(s, "st")).setup).toEqual({
      townsfolk: 5,
      outsider: 1,
      minion: 1,
      demon: 1,
    });
  });
});

describe("townSquareCounts (#243)", () => {
  it("counts players and the living without Travellers", () => {
    let s = game(); // 4 seats, s3 a Traveller
    s = must(s, as("st"), { type: "setDead", seat: "s1", isDead: true });
    s = must(s, as("st"), { type: "setDead", seat: "s3", isDead: true });
    const counts = townSquareCounts(view(s, "st"));
    expect(counts).toEqual({ players: 3, alive: 2, setup: undefined });
  });

  it("gives the setup table's numbers from 5 players", () => {
    // 8 seats: 5 Townsfolk, 1 Outsider, 1 Minion, 1 Demon
    const s = must(seatedGame(), as("st"), { type: "addSeats", count: 4 });
    expect(townSquareCounts(view(s, "p1"))).toEqual({
      players: 8,
      alive: 8,
      setup: { townsfolk: 5, outsider: 1, minion: 1, demon: 1 },
    });
  });

  it("uses the 15-player setup above 15, and counts every player", () => {
    const s = must(seatedGame(), as("st"), { type: "addSeats", count: 14 });
    const counts = townSquareCounts(view(s, "st"));
    expect(counts.players).toBe(18);
    expect(counts.setup).toEqual({
      townsfolk: 9,
      outsider: 2,
      minion: 3,
      demon: 1,
    });
  });
});

describe("night order from a view", () => {
  it("matches the engine's night order for storytellers", () => {
    const s = game();
    const order = viewNightOrder(view(s, "st"));
    expect(order).toEqual(nightOrder(s));
    expect(viewNightNumbers(view(s, "st"))).toEqual(
      nightNumbers(nightOrder(s)),
    );
  });

  it("gives players the script's sheet without seats until the grimoire is revealed", () => {
    const order = viewNightOrder(view(game(), "p1"));
    const all = [...order.first, ...order.other];
    expect(all.every((e) => e.seats.length === 0)).toBe(true);
    expect(order.first.map((e) => e.id)).toContain("washerwoman");
    expect(all.map((e) => e.id)).not.toContain("scapegoat"); // a Traveller
    expect(order.other.map((e) => e.id)).toContain("imp");
    expect(viewNightNumbers(view(game(), "p1"))).toEqual({});
    const revealed = must(game(), as("st"), { type: "revealGrimoire" });
    expect(viewNightOrder(view(revealed, "p1"))).toEqual(nightOrder(revealed));
  });
});

describe("vote tally from a view", () => {
  const voting = () => {
    let s = seatedGame();
    const st = as("st");
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    return s;
  };

  it("is null without a nomination", () => {
    expect(viewVoteTally(view(seatedGame(), "st"))).toBeNull();
    expect(viewCanStillVote(view(seatedGame(), "st"), "s1")).toBe(false);
  });

  it("matches the engine's count", () => {
    const s = voting();
    expect(viewVoteTally(view(s, "p1"))).toEqual({
      count: voteCount(s),
      majority: majority(s, false),
      isExile: false,
      counted: ["s3", "s4", "s1", "s2"],
    });
    expect(voteCount(s)).toBe(2);
  });

  it("counts only the viewer's own ballot in a secret vote", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setSetting",
      key: "secretVote",
      value: true,
    });
    s = must(s, as("st"), { type: "nominate", nominator: "s1", nominee: "s2" });
    s = must(s, as("p1"), { type: "vote", seat: "s1", value: 1 });
    s = must(s, as("p3"), { type: "vote", seat: "s3", value: 1 });
    expect(viewVoteTally(view(s, "p1"))?.count).toBe(1);
    expect(viewVoteTally(view(s, "st"))?.count).toBe(2);
  });

  it("knows which seats are locked", () => {
    let s = voting();
    s = must(s, as("st"), { type: "startVote", countdown: false });
    s = must(s, SYSTEM, { type: "tickVote" });
    s = must(s, SYSTEM, { type: "tickVote" });
    // voting order s3, s4, s1, s2; lockedUpTo 3 locks s3 and s4
    const v = view(s, "st");
    expect(viewCanStillVote(v, "s3")).toBe(false);
    expect(viewCanStillVote(v, "s1")).toBe(true);
    expect(viewVoteTally(v)?.counted).toEqual(["s3", "s4"]);
  });
});

describe("hands (#291)", () => {
  const st = as("st");
  const nominated = (secret: boolean) => {
    let s = seatedGame();
    s = must(s, st, { type: "setSetting", key: "secretVote", value: secret });
    s = must(s, as("p3"), { type: "raiseHand", seat: "s3", raised: true });
    s = must(s, st, { type: "nominate", nominator: "s1", nominee: "s2" });
    return must(s, as("p1"), { type: "raiseHand", seat: "s1", raised: true });
  };

  it("are the public signal outside a nomination", () => {
    const s = must(seatedGame(), as("p1"), {
      type: "raiseHand",
      seat: "s1",
      raised: true,
    });
    expect(seatHandRaised(view(s, "p2"), "s1")).toBe(true);
    expect(myHandRaised(view(s, "p1"))).toBe(true);
    expect(toggleHandCommand(view(s, "p1"), true)).toEqual({
      type: "raiseHand",
      seat: "s1",
      raised: false,
    });
  });

  it("are the ballots during a nomination, as each viewer sees them", () => {
    const s = nominated(false);
    for (const viewer of ["st", "p1", "p2", "spec"]) {
      expect(seatHandRaised(view(s, viewer), "s1")).toBe(true);
      // raised before the nomination: lowered, not a vote
      expect(seatHandRaised(view(s, viewer), "s3")).toBe(false);
    }
    expect(myHandRaised(view(s, "p1"))).toBe(true);
    expect(toggleHandCommand(view(s, "p1"), true)).toEqual({
      type: "raiseHand",
      seat: "s1",
      raised: false,
    });
    const down = must(s, as("p1"), {
      type: "raiseHand",
      seat: "s1",
      raised: false,
    });
    expect(seatHandRaised(view(down, "p2"), "s1")).toBe(false);
  });

  it("show a secret vote only to the storytellers and the voter", () => {
    const s = nominated(true);
    expect(seatHandRaised(view(s, "st"), "s1")).toBe(true);
    expect(myHandRaised(view(s, "p1"))).toBe(true);
    expect(seatHandRaised(view(s, "p2"), "s1")).toBe(false);
    expect(seatHandRaised(view(s, "spec"), "s1")).toBe(false);
  });
});

describe("hands with two votes (#351)", () => {
  const st = as("st");
  /** p1 (s1) votes twice; nomination s3 -> s2. */
  const twoVotes = () => {
    let s = must(seatedGame(), st, {
      type: "setBansheeKilled",
      seat: "s1",
      killed: true,
      announce: false,
    });
    s = must(s, st, { type: "nominate", nominator: "s3", nominee: "s2" });
    return s;
  };
  const step = (s: GameState) => {
    const command = toggleHandCommand(view(s, "p1"), false);
    expect(command?.type).toBe("vote");
    return must(s, as("p1"), command!);
  };

  it("step through 0, 1, 2 and back to 0, labelled with what comes next", () => {
    let s = twoVotes();
    expect(nextHandVote(view(s, "p1"))).toBe(1);
    expect(handLabel(view(s, "p1"))).toBe("Raise Hand (1 vote)");
    s = step(s);
    expect(s.ballots.votes.s1).toBe(1);
    expect(handLabel(view(s, "p1"))).toBe("Raise Hand (2 votes)");
    s = step(s);
    expect(s.ballots.votes.s1).toBe(2);
    expect(handLabel(view(s, "p1"))).toBe("Lower Hand");
    s = step(s);
    expect(s.ballots.votes.s1).toBe(0);
  });

  it("leave a seat with one vote raising and lowering its hand (#291)", () => {
    const s = twoVotes();
    expect(nextHandVote(view(s, "p2"))).toBeNull();
    expect(handLabel(view(s, "p2"))).toBe("Raise Hand");
    expect(toggleHandCommand(view(s, "p2"), false)).toEqual({
      type: "raiseHand",
      seat: "s2",
      raised: true,
    });
  });

  it("raise the hand outside a nomination, two votes or not", () => {
    const s = must(seatedGame(), st, {
      type: "setBansheeKilled",
      seat: "s1",
      killed: true,
    });
    expect(nextHandVote(view(s, "p1"))).toBeNull();
    expect(handLabel(view(s, "p1"))).toBe("Raise Hand");
    expect(toggleHandCommand(view(s, "p1"), false)?.type).toBe("raiseHand");
  });
});
