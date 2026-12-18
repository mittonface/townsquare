import { describe, it, expect } from "vitest";
import { apply, checkInvariants, view } from "../../engine/index.ts";
import type { Actor, Command, GameState } from "../../engine/index.ts";
import { locationOf } from "../../engine/state.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

/**
 * Conversations (ADR 0001, "Conversation rules"). The fixture: storyteller
 * "st", players p1..p3, spectator "spec"; ids start at 5, so the first
 * conversation is c5 and its invites follow.
 */

const run = (state: GameState, ...steps: [Actor, Command][]) =>
  steps.reduce((s, [actor, command]) => must(s, actor, command), state);

const refused = (state: GameState, actor: Actor, command: Command) => {
  const result = apply(state, actor, command);
  expect(result.ok, `${command.type} should be refused`).toBe(false);
};

const start = (who: string, ...others: string[]): [Actor, Command] => [
  as(who),
  { type: "startConversation", with: others },
];
const respond = (
  who: string,
  invite: string,
  accept = true,
): [Actor, Command] => [as(who), { type: "respondToInvite", invite, accept }];
const ask = (who: string, conversation: string): [Actor, Command] => [
  as(who),
  { type: "requestToJoin", conversation },
];
const approve = (
  who: string,
  request: string,
  accept = true,
): [Actor, Command] => [
  as(who),
  { type: "respondToJoinRequest", request, accept },
];
const enter = (who: string, conversation: string): [Actor, Command] => [
  as(who),
  { type: "enterConversation", conversation },
];
const leave = (who: string): [Actor, Command] => [
  as(who),
  { type: "leaveConversation" },
];
const phase = (time: "day" | "night"): [Actor, Command] => [
  as("st"),
  { type: "setPhase", time },
];

const where = (state: GameState, member: string) => locationOf(state, member);
const membersOf = (state: GameState, id: string) =>
  state.conversations.byId[id]?.members;

/** p1 and p2 talking in c5 (p1 started it). */
const p1AndP2 = () => run(seatedGame(), start("p1", "p2"), respond("p2", "i6"));

describe("starting a conversation", () => {
  it("moves the starter at once; the invitee only when they accept", () => {
    let s = run(seatedGame(), start("p1", "p2"));
    expect(s.conversations.byId.c5).toEqual({
      id: "c5",
      members: ["p1"],
      createdBy: "p1",
    });
    expect(s.conversations.invites).toEqual([
      { id: "i6", conversation: "c5", from: "p1", to: "p2" },
    ]);
    expect(where(s, "p1")).toBe("c5");
    expect(where(s, "p2")).toBeNull(); // still in the town square
    s = run(s, respond("p2", "i6"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
    expect(s.conversations.invites).toEqual([]);
  });

  it("keeps the starter in it when the only invitee declines (#188)", () => {
    let s = run(seatedGame(), start("p1", "p2"), respond("p2", "i6", false));
    expect(membersOf(s, "c5")).toEqual(["p1"]);
    expect(where(s, "p1")).toBe("c5");
    s = run(s, leave("p1"));
    expect(s.conversations.byId).toEqual({});
  });

  it("goes on while any invitee could still accept", () => {
    let s = run(seatedGame(), start("p1", "p2", "p3"));
    s = run(s, respond("p2", "i6", false));
    expect(membersOf(s, "c5")).toEqual(["p1"]);
    s = run(s, respond("p3", "i7"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p3"]);
  });

  it("lets anyone start one by day: players and storytellers, dead or alive", () => {
    let s = must(seatedGame(), as("st"), {
      type: "setDead",
      seat: "s3",
      isDead: true,
    });
    s = run(s, start("p3", "p1"), respond("p1", "i6"));
    expect(membersOf(s, "c5")).toEqual(["p3", "p1"]);
    s = run(s, start("st", "p2"), respond("p2", "i8"));
    expect(membersOf(s, "c7")).toEqual(["st", "p2"]);
  });

  it("can't invite yourself, nobody, a stranger or a spectator", () => {
    const s = seatedGame();
    refused(s, ...start("p1"));
    refused(s, ...start("p1", "p1"));
    refused(s, ...start("p1", "nobody"));
    refused(s, ...start("p1", "spec"));
    refused(s, ...start("p1", "p2", "spec"));
  });

  it("invites each person once", () => {
    const s = run(seatedGame(), start("p1", "p2", "p2"));
    expect(s.conversations.invites.map((i) => i.to)).toEqual(["p2"]);
  });

  it("leaves your current conversation; whoever is left stays in it (#188)", () => {
    let s = p1AndP2();
    s = run(s, start("p1", "p3"));
    expect(membersOf(s, "c5")).toEqual(["p2"]);
    expect(where(s, "p1")).toBe("c7");
  });

  it("spectators can't start one, be invited or ask to join", () => {
    const s = p1AndP2();
    refused(s, ...start("spec", "p1"));
    refused(s, ...ask("spec", "c5"));
  });

  it("only the invitee can answer an invite", () => {
    const s = run(seatedGame(), start("p1", "p2"));
    refused(s, ...respond("p3", "i6"));
    refused(s, ...respond("st", "i6"));
    refused(s, ...respond("p2", "i99"));
  });
});

describe("inviting more people", () => {
  const more = (
    who: string,
    conversation: string,
    ...others: string[]
  ): [Actor, Command] => [
    as(who),
    { type: "inviteToConversation", conversation, with: others },
  ];

  it("any member invites someone else, who moves only when they accept", () => {
    // p2 didn't start it, and still can
    let s = run(p1AndP2(), more("p2", "c5", "p3"));
    expect(s.conversations.invites).toEqual([
      { id: "i7", conversation: "c5", from: "p2", to: "p3" },
    ]);
    expect(where(s, "p3")).toBeNull();
    s = run(s, respond("p3", "i7"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2", "p3"]);
  });

  it("a storyteller in the conversation invites, day or night", () => {
    let s = run(seatedGame(), start("st", "p1"), respond("p1", "i6"));
    s = run(s, phase("night"), more("st", "c5", "p2"));
    expect(s.conversations.invites.map((i) => [i.from, i.to])).toEqual([
      ["st", "p2"],
    ]);
    s = run(s, respond("p2", "i7"));
    expect(membersOf(s, "c5")).toEqual(["st", "p1", "p2"]);
  });

  it("only members of the conversation; players not at night", () => {
    const s = p1AndP2();
    refused(s, ...more("p3", "c5", "st")); // not a member
    refused(s, ...more("st", "c5", "p3")); // nor the storyteller outside it
    refused(s, ...more("spec", "c5", "p3"));
    const withSt = run(s, enter("st", "c5"), phase("night"));
    refused(withSt, ...more("p1", "c5", "p3")); // a player, at night
    expect(apply(withSt, as("st"), more("st", "c5", "p3")[1]).ok).toBe(true);
  });

  it("refuses invites that make no sense", () => {
    const s = run(p1AndP2(), more("p1", "c5", "p3"));
    refused(s, ...more("p1", "c5")); // nobody
    refused(s, ...more("p1", "c5", "p1")); // yourself
    refused(s, ...more("p1", "c5", "p2")); // already there
    refused(s, ...more("p2", "c5", "p3")); // already invited
    refused(s, ...more("p1", "c5", "spec")); // spectators just listen
    refused(s, ...more("p1", "c5", "nobody"));
    refused(s, ...more("p1", "c99", "st"));
  });

  it("a player can't tell a spectator from nobody by inviting them", () => {
    const s = p1AndP2();
    const error = (command: Command) => {
      const result = apply(s, as("p1"), command);
      expect(result.ok).toBe(false);
      return result.ok ? "" : result.error;
    };
    for (const kind of ["inviteToConversation", "startConversation"] as const) {
      const invite = (id: string): Command =>
        kind === "startConversation"
          ? { type: kind, with: [id] }
          : { type: kind, conversation: "c5", with: [id] };
      expect(error(invite("spec"))).toBe(error(invite("nobody")));
      expect(error(invite("spec"))).not.toMatch(/spec/);
    }
  });

  it("shows the invite to the invitee and the conversation, nobody else", () => {
    const s = run(p1AndP2(), more("p1", "c5", "p3"));
    const invites = (viewer: string) =>
      view(s, viewer).conversations.invites.map((i) => i.to);
    expect(invites("p1")).toEqual(["p3"]);
    expect(invites("p2")).toEqual(["p3"]);
    expect(invites("p3")).toEqual(["p3"]);
    expect(invites("st")).toEqual(["p3"]); // storytellers see everything
    expect(invites("spec")).toEqual([]);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("joining", () => {
  it("needs a join request that any one current member approves", () => {
    let s = run(p1AndP2(), ask("p3", "c5"));
    expect(s.conversations.joinRequests).toEqual([
      { id: "j7", conversation: "c5", from: "p3" },
    ]);
    expect(where(s, "p3")).toBeNull();
    refused(s, ...approve("p3", "j7")); // not a member
    refused(s, ...approve("st", "j7")); // nor the storyteller, unless there
    s = run(s, approve("p2", "j7")); // p2 didn't start it, and still can
    expect(membersOf(s, "c5")).toEqual(["p1", "p2", "p3"]);
    expect(s.conversations.joinRequests).toEqual([]);
  });

  it("a declined request just lapses", () => {
    const s = run(p1AndP2(), ask("p3", "c5"), approve("p1", "j7", false));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
    expect(s.conversations.joinRequests).toEqual([]);
  });

  it("refuses requests that make no sense", () => {
    const s = run(p1AndP2(), ask("p3", "c5"));
    refused(s, ...ask("p3", "c5")); // already asked
    refused(s, ...ask("p1", "c5")); // already there
    refused(s, ...ask("p3", "c99")); // no such conversation
    refused(s, ...ask("st", "c5")); // storytellers just enter
    const invited = run(seatedGame(), start("p1", "p2"));
    refused(invited, ...ask("p2", "c5")); // accept the invite instead
  });
});

describe("storytellers", () => {
  it("enter any conversation without asking, and are listed there", () => {
    const s = run(p1AndP2(), enter("st", "c5"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2", "st"]);
    expect(view(s, "p1").conversations.byId.c5.members).toContain("st");
    refused(s, ...enter("st", "c5")); // already there
    refused(s, ...enter("st", "c99"));
    refused(s, ...enter("p3", "c5")); // players ask
  });

  it("can start conversations at night, with players or other storytellers", () => {
    let s = must(seatedGame(), SYSTEM, {
      type: "addMember",
      member: { id: "st2", kind: "storyteller", name: "Second" },
    });
    s = run(s, phase("night"), start("st", "p1", "st2"));
    s = run(s, respond("p1", "i6"), respond("st2", "i7"));
    expect(membersOf(s, "c5")).toEqual(["st", "p1", "st2"]);
  });
});

describe("night", () => {
  it("players can't start conversations with players or ask to join", () => {
    const s = run(seatedGame(), start("st", "p1"), respond("p1", "i6"));
    const night = run(s, phase("night"));
    refused(night, ...start("p2", "p3"));
    refused(night, ...start("p2", "st", "p3"));
    refused(night, ...ask("p2", "c5"));
  });

  // #132: players can always talk privately to a storyteller
  it("a player invites a storyteller at night and waits; accepting starts the chat, declining ends it", () => {
    const night = run(seatedGame(), phase("night"));
    let s = run(night, start("p2", "st")); // c5, i6 to st
    expect(where(s, "p2")).toBe("c5");
    expect(s.conversations.invites).toEqual([
      { id: "i6", conversation: "c5", from: "p2", to: "st" },
    ]);
    expect(checkInvariants(s)).toEqual([]);
    const accepted = run(s, respond("st", "i6"));
    expect(membersOf(accepted, "c5")).toEqual(["p2", "st"]);
    s = run(s, respond("st", "i6", false));
    expect(s.conversations.byId).toEqual({});
    expect(where(s, "p2")).toBeNull();
  });

  it("at night a player in a chat may invite a storyteller, not a player", () => {
    let s = run(
      seatedGame(),
      [
        SYSTEM,
        {
          type: "addMember",
          member: { id: "st2", kind: "storyteller", name: "Two" },
        },
      ],
      phase("night"),
      start("st", "p1"),
    );
    const c = where(s, "st")!;
    s = run(s, respond("p1", s.conversations.invites[0].id));
    refused(s, as("p1"), {
      type: "inviteToConversation",
      conversation: c,
      with: ["p2"],
    });
    s = run(s, [
      as("p1"),
      { type: "inviteToConversation", conversation: c, with: ["st2"] },
    ]);
    expect(s.conversations.invites.map((i) => i.to)).toEqual(["st2"]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("at nightfall a player waiting for a storyteller keeps waiting; one waiting for a player doesn't", () => {
    let s = run(
      seatedGame(),
      start("p1", "st"), // c5, i6 to st
      start("p2", "p3"), // c7, i8 to p3
    );
    s = run(s, phase("night"));
    expect(Object.keys(s.conversations.byId)).toEqual(["c5"]);
    expect(where(s, "p1")).toBe("c5");
    expect(where(s, "p2")).toBeNull();
    expect(s.conversations.invites.map((i) => i.id)).toEqual(["i6"]);
  });

  it("two players with a storyteller invited still part at nightfall", () => {
    let s = run(
      seatedGame(),
      start("p1", "p2"),
      respond("p2", "i6"), // c5: p1, p2
      [
        as("p1"),
        { type: "inviteToConversation", conversation: "c5", with: ["st"] },
      ],
    );
    s = run(s, phase("night"));
    expect(s.conversations.byId).toEqual({});
  });

  it("nightfall ends player-only conversations; ones with a storyteller go on", () => {
    let s = run(
      seatedGame(),
      start("p1", "p2"),
      respond("p2", "i6"), // c5: p1, p2
      start("st", "p3"),
      respond("p3", "i8"), // c7: st, p3
      enter("spec", "c5"),
    );
    s = run(s, phase("night"));
    expect(Object.keys(s.conversations.byId)).toEqual(["c7"]);
    for (const m of ["p1", "p2", "spec"]) expect(where(s, m)).toBeNull();
    expect(membersOf(s, "c7")).toEqual(["st", "p3"]);
  });

  it("nightfall drops join requests and players' invites, not the storyteller's", () => {
    let s = run(
      seatedGame(),
      start("st", "p1", "p2"), // c5, i6 to p1, i7 to p2
      respond("p1", "i6"),
      ask("p3", "c5"), // j8
      start("p2", "p3"), // p2 waits in c9 for p3 (i10)
    );
    expect(s.conversations.joinRequests).toHaveLength(1);
    s = run(s, phase("night"));
    expect(s.conversations.joinRequests).toEqual([]);
    expect(s.conversations.byId.c9).toBeUndefined();
    expect(where(s, "p2")).toBeNull();
    // p2's invite went with c9; the storyteller's to p2 stands
    expect(s.conversations.invites.map((i) => i.id)).toEqual(["i7"]);
    expect(membersOf(s, "c5")).toEqual(["st", "p1"]);
  });

  it("keeps a storyteller's pending invite into the night", () => {
    const s = run(seatedGame(), start("st", "p1", "p2"), respond("p1", "i6"));
    const night = run(s, phase("night"));
    expect(night.conversations.invites.map((i) => i.id)).toEqual(["i7"]);
    const joined = run(night, respond("p2", "i7"));
    expect(membersOf(joined, "c5")).toEqual(["st", "p1", "p2"]);
  });

  it("a conversation the storyteller leaves at night ends", () => {
    let s = run(
      seatedGame(),
      phase("night"),
      start("st", "p1", "p2"),
      respond("p1", "i6"),
      respond("p2", "i7"),
    );
    s = run(s, leave("st"));
    expect(s.conversations.byId).toEqual({});
    expect(where(s, "p1")).toBeNull();
  });

  it("by day the same conversation goes on without the storyteller", () => {
    const s = run(
      seatedGame(),
      start("st", "p1", "p2"),
      respond("p1", "i6"),
      respond("p2", "i7"),
      leave("st"),
    );
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
  });
});

describe("leaving", () => {
  it("returns you to the town square; the last one left stays until they leave too (#188)", () => {
    let s = run(p1AndP2(), ask("p3", "c5"), enter("spec", "c5"));
    refused(s, ...leave("p3")); // already in the town square
    s = run(s, leave("p2"));
    expect(where(s, "p2")).toBeNull();
    // p1 stays, alone; p3 can still be let in
    expect(membersOf(s, "c5")).toEqual(["p1"]);
    expect(s.conversations.joinRequests).toHaveLength(1);
    s = run(s, leave("p1"));
    expect(s.conversations.byId).toEqual({});
    expect(s.conversations.joinRequests).toEqual([]);
    expect(where(s, "spec")).toBeNull(); // spectators don't keep it going
  });

  it("someone left alone can invite people back (#188)", () => {
    let s = run(p1AndP2(), leave("p2"));
    s = must(s, as("p1"), {
      type: "inviteToConversation",
      conversation: "c5",
      with: ["p2"],
    });
    s = run(s, respond("p2", s.conversations.invites[0].id));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
  });

  it("at nightfall a player left alone goes back to the square", () => {
    const s = run(p1AndP2(), leave("p2"), phase("night"));
    expect(s.conversations.byId).toEqual({});
    expect(where(s, "p1")).toBeNull();
  });
});

describe("spectators", () => {
  it("enter any conversation without asking, day or night, and are never listed", () => {
    let s = run(p1AndP2(), enter("spec", "c5"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
    expect(s.spectatorLocations).toEqual({ spec: "c5" });
    expect(where(s, "spec")).toBe("c5");
    s = run(s, start("st", "p3"), respond("p3", "i8"), phase("night"));
    s = run(s, enter("spec", "c7"));
    expect(where(s, "spec")).toBe("c7");
    s = run(s, leave("spec"));
    expect(where(s, "spec")).toBeNull();
  });

  it("are shown to storytellers with their location, and to nobody else", () => {
    const s = run(p1AndP2(), enter("spec", "c5"));
    expect(view(s, "st").spectatorLocations).toEqual({ spec: "c5" });
    expect(view(s, "spec").spectatorLocations).toEqual({ spec: "c5" });
    for (const p of ["p1", "p2", "p3"]) {
      const v = view(s, p);
      expect(v.spectatorLocations).toEqual({});
      expect(JSON.stringify(v)).not.toContain('"spec"');
    }
  });
});

describe("what each viewer sees", () => {
  it("everyone sees every conversation; invites and join requests only if they concern them", () => {
    const s = run(
      seatedGame(),
      start("p1", "p2", "p3"), // c5 with invites i6 (p2), i7 (p3)
      respond("p2", "i6"),
      start("st", "p3"), // c8, invite i9 to p3
    );
    const v = (who: string) => view(s, who).conversations;
    for (const who of ["p1", "p2", "p3", "spec", "st"]) {
      expect(Object.keys(v(who).byId).sort()).toEqual(["c5", "c8"]);
    }
    // p1 and p2 see the invite to their conversation; p3 both of theirs
    expect(v("p1").invites.map((i) => i.id)).toEqual(["i7"]);
    expect(v("p3").invites.map((i) => i.id)).toEqual(["i7", "i9"]);
    expect(v("spec").invites).toEqual([]);
    expect(v("st").invites.map((i) => i.id)).toEqual(["i7", "i9"]);
  });

  it("shows a join request to the one asking and the conversation's members", () => {
    const s = run(p1AndP2(), ask("p3", "c5"));
    const ids = (who: string) =>
      view(s, who).conversations.joinRequests.map((r) => r.id);
    expect(ids("p1")).toEqual(["j7"]);
    expect(ids("p2")).toEqual(["j7"]);
    expect(ids("p3")).toEqual(["j7"]);
    expect(ids("st")).toEqual(["j7"]);
    expect(ids("spec")).toEqual([]);
  });
});

/**
 * #164 (ADR 0001 section 7): at night players don't see who the
 * storytellers are talking to. A conversation they aren't in shows only its
 * storytellers ("the storyteller is busy"); the players in it, and players
 * waiting for a storyteller, look as if they were in the town square.
 */
describe("what players see at night", () => {
  /** st talking with p1 at night (c5); p2 and p3 in the square. */
  const stWithP1 = () =>
    run(seatedGame(), phase("night"), start("st", "p1"), respond("p1", "i6"));

  /** A view without its version, to compare views across commands. */
  const seen = (s: GameState, who: string) => ({ ...view(s, who), version: 0 });

  it("shows a storyteller's conversation to other players with only its storytellers in it", () => {
    const s = stWithP1();
    expect(membersOf(s, "c5")).toEqual(["st", "p1"]);
    for (const who of ["p2", "p3"]) {
      const v = view(s, who);
      expect(v.conversations.byId).toEqual({
        c5: { id: "c5", members: ["st"], createdBy: "st" },
      });
      // p1 is where they'd be in the square: in the lists, st isn't
      expect(v.voice?.hearing).toEqual(
        ["p1", "p2", "p3"].filter((p) => p !== who),
      );
      expect(v.voice?.hearers).toEqual(v.voice?.hearing);
      expect(JSON.stringify(v.conversations)).not.toContain("p1");
    }
    // those in it, storytellers and spectators see it all
    for (const who of ["p1", "st", "spec"]) {
      expect(view(s, who).conversations.byId.c5.members).toEqual(["st", "p1"]);
    }
    expect(view(s, "p1").voice?.hearing).toEqual(["st"]);
  });

  it("a player's moves in and out of a storyteller's conversation change nothing others see", () => {
    let s = run(seatedGame(), phase("night"), start("st", "p1", "p3"));
    const before = seen(s, "p2");
    s = run(s, respond("p1", "i6"));
    expect(seen(s, "p2")).toEqual(before);
    s = run(s, respond("p3", "i7", false));
    expect(seen(s, "p2")).toEqual(before);
    // st, left alone, stays (#188): still "busy", so p2 can't tell that
    // anyone left
    s = run(s, leave("p1"));
    expect(membersOf(s, "c5")).toEqual(["st"]);
    expect(seen(s, "p2")).toEqual(before);
    // only the storyteller's own move shows: back in the square
    s = run(s, leave("st"));
    expect(view(s, "p2").conversations.byId).toEqual({});
    expect(view(s, "p2").voice?.hearing).toContain("st");
  });

  it("hides a player waiting for a storyteller (#132), and who invited them", () => {
    let s = run(seatedGame(), phase("night"));
    const before = seen(s, "p2");
    s = run(s, start("p1", "st")); // c5, p1 waits; invite i6 to st
    expect(where(s, "p1")).toBe("c5");
    expect(seen(s, "p2")).toEqual(before);
    expect(view(s, "p1").conversations.byId.c5.members).toEqual(["p1"]);
    expect(view(s, "st").conversations.invites.map((i) => i.id)).toEqual([
      "i6",
    ]);
    // the storyteller accepts: busy, with nobody named
    s = run(s, respond("st", "i6"));
    expect(view(s, "p2").conversations.byId).toEqual({
      c5: { id: "c5", members: ["st"], createdBy: null },
    });
  });

  it("an invitee sees the invite, not who is already there", () => {
    const s = run(stWithP1(), [
      as("st"),
      { type: "inviteToConversation", conversation: "c5", with: ["p2"] },
    ]);
    const v = view(s, "p2").conversations;
    expect(v.invites.map((i) => i.to)).toEqual(["p2"]);
    expect(v.byId.c5.members).toEqual(["st"]);
    // once in, they see everyone
    const accepted = run(s, respond("p2", v.invites[0].id));
    expect(view(accepted, "p2").conversations.byId.c5.members).toEqual([
      "st",
      "p1",
      "p2",
    ]);
  });

  it("by day every conversation shows everyone in it again", () => {
    const s = run(stWithP1(), phase("day"));
    expect(view(s, "p2").conversations.byId.c5.members).toEqual(["st", "p1"]);
  });
});

describe("membership changes keep conversations consistent", () => {
  it("removing a member takes them out, ends what is left empty, and forgets them", () => {
    let s = run(
      p1AndP2(),
      ask("p3", "c5"),
      start("st", "p1"), // st waits in c8 with an invite to p1
    );
    s = must(s, SYSTEM, { type: "removeMember", member: "p1" });
    // whoever is left stays (#188): p2 in c5, with p3's request; st in c8
    expect(membersOf(s, "c5")).toEqual(["p2"]);
    expect(membersOf(s, "c8")).toEqual(["st"]);
    expect(s.conversations.invites).toEqual([]);
    expect(s.conversations.joinRequests.map((r) => r.from)).toEqual(["p3"]);
    s = must(s, SYSTEM, { type: "removeMember", member: "p2" });
    expect(s.conversations.byId.c5).toBeUndefined();
    expect(s.conversations.joinRequests).toEqual([]);
  });

  it("forgets who started a conversation once they're gone", () => {
    let s = run(
      seatedGame(),
      start("p1", "p2", "p3"),
      respond("p2", "i6"),
      respond("p3", "i7"),
    );
    s = must(s, SYSTEM, { type: "removeMember", member: "p1" });
    expect(s.conversations.byId.c5).toEqual({
      id: "c5",
      members: ["p2", "p3"],
      createdBy: null,
    });
  });

  it("removing a spectator forgets their location", () => {
    let s = run(p1AndP2(), enter("spec", "c5"));
    s = must(s, SYSTEM, { type: "removeMember", member: "spec" });
    expect(s.spectatorLocations).toEqual({});
  });

  it("a storyteller who steps down returns to the town square, unlisted", () => {
    let s = run(
      seatedGame(),
      start("st", "p1", "p2"),
      respond("p1", "i6"),
      respond("p2", "i7"),
    );
    s = must(s, as("st"), { type: "stepDown" });
    expect(s.conversations.byId.c5).toEqual({
      id: "c5",
      members: ["p1", "p2"],
      createdBy: null, // the creator is now a spectator: never shown to players
    });
    expect(where(s, "st")).toBeNull();
  });

  it("at night, losing its storyteller ends a conversation", () => {
    let s = must(seatedGame(), SYSTEM, {
      type: "addMember",
      member: { id: "st2", kind: "storyteller", name: "Second" },
    });
    s = run(
      s,
      phase("night"),
      start("st2", "p1", "p2"),
      respond("p1", "i6"),
      respond("p2", "i7"),
    );
    s = must(s, as("st"), { type: "removeStoryteller", member: "st2" });
    expect(s.conversations.byId).toEqual({});
  });

  it("their invites lapse when they become a spectator", () => {
    let s = must(seatedGame(), SYSTEM, {
      type: "addMember",
      member: { id: "st2", kind: "storyteller", name: "Second" },
    });
    s = run(s, start("p1", "p2"), respond("p2", "i6"), start("st2", "p3"));
    s = must(s, as("st"), { type: "removeStoryteller", member: "st2" });
    expect(s.conversations.invites).toEqual([]);
    expect(Object.keys(s.conversations.byId)).toEqual(["c5"]);
  });

  it("a spectator promoted while listening is now seen there", () => {
    let s = run(p1AndP2(), enter("spec", "c5"));
    s = must(s, as("st"), { type: "requestPromotion", member: "spec" });
    s = must(s, as("spec"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    expect(membersOf(s, "c5")).toEqual(["p1", "p2", "spec"]);
    expect(s.spectatorLocations).toEqual({});
  });

  it("a promoted player keeps their place", () => {
    let s = run(p1AndP2(), start("st", "p3"));
    s = must(s, as("st"), { type: "requestPromotion", member: "p2" });
    s = must(s, as("p2"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
  });

  it("leaving a seat changes nothing: conversations are between members", () => {
    let s = p1AndP2();
    s = must(s, as("p1"), { type: "claimSeat", seat: null });
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
  });
});

describe("the conversationsChanged effect", () => {
  const effectsOf = (state: GameState, [actor, command]: [Actor, Command]) => {
    const result = apply(state, actor, command);
    if (!result.ok) throw new Error(result.error);
    return result.effects.filter((e) => e.type === "conversationsChanged");
  };

  it("says where everyone is, spectators included, whenever anyone moves", () => {
    const s = p1AndP2();
    expect(effectsOf(s, enter("spec", "c5"))).toEqual([
      {
        type: "conversationsChanged",
        locations: {
          st: null,
          p1: "c5",
          p2: "c5",
          p3: null,
          spec: "c5",
        },
      },
    ]);
    expect(effectsOf(s, leave("p1"))).toHaveLength(1);
    expect(effectsOf(s, phase("night"))).toHaveLength(1); // c5 ends
    expect(
      effectsOf(s, [SYSTEM, { type: "removeMember", member: "p3" }]),
    ).toHaveLength(1);
  });

  it("isn't emitted when nobody moved", () => {
    const s = p1AndP2();
    expect(effectsOf(s, ask("p3", "c5"))).toEqual([]);
    expect(effectsOf(s, start("st", "p3")).length).toBe(1); // st moved
    expect(
      effectsOf(run(s, ask("p3", "c5")), approve("p1", "j7", false)),
    ).toEqual([]);
    expect(
      effectsOf(s, [
        as("st"),
        { type: "setSetting", key: "secretVote", value: true },
      ]),
    ).toEqual([]);
  });
});

describe("conversation invariants", () => {
  const problems = (change: (s: GameState) => void) => {
    const s = structuredClone(run(p1AndP2(), ask("p3", "c5")));
    change(s);
    return checkInvariants(s).join("; ");
  };
  const invite = (to: string) => ({
    id: "i1",
    conversation: "c5",
    from: "p1",
    to,
  });

  it("hold for real states", () => {
    expect(problems(() => {})).toBe("");
  });

  it("catch a broken state", () => {
    const cases: [(s: GameState) => void, RegExp][] = [
      [
        (s) => s.conversations.byId.c5.members.push("spec"),
        /spec in conversation c5 isn't a storyteller or player/,
      ],
      [
        (s) => {
          s.conversations.byId.c9 = {
            id: "c9",
            members: ["p1", "p3"],
            createdBy: null,
          };
        },
        /p1 is in two conversations/,
      ],
      [
        (s) => {
          s.conversations.byId.c5.members = [];
        },
        /conversation c5 is empty/,
      ],
      [
        (s) => {
          s.public.phase.time = "night";
        },
        /no storyteller at night/,
      ],
      [
        (s) => {
          s.spectatorLocations.p3 = "c5";
        },
        /p3 has a spectator location/,
      ],
      [
        (s) => {
          s.spectatorLocations.spec = "c99";
        },
        /missing conversation c99/,
      ],
      [
        (s) => s.conversations.invites.push(invite("spec")),
        /invite i1 to spec/,
      ],
      [(s) => s.conversations.invites.push(invite("p2")), /already there/],
      [
        (s) => {
          s.conversations.byId.c5.createdBy = "spec";
        },
        /created by spec/,
      ],
      [
        (s) =>
          s.conversations.joinRequests.push({
            id: "j7",
            conversation: "c5",
            from: "p1",
          }),
        /duplicate request id j7/,
      ],
    ];
    for (const [change, message] of cases) {
      expect(problems(change)).toMatch(message);
    }
  });
});

describe("claiming the storyteller role", () => {
  /** The storyteller is gone and claims are open. */
  const open = (state: GameState) =>
    run(
      state,
      [SYSTEM, { type: "setConnected", member: "st", connected: false }],
      [SYSTEM, { type: "openStorytellerClaims" }],
    );
  const claim = (who: string): [Actor, Command] => [
    as(who),
    { type: "claimStoryteller" },
  ];

  it("a player who claims leaves their seat but stays in their conversation", () => {
    const s = run(open(p1AndP2()), claim("p1"));
    expect(s.members.p1.kind).toBe("storyteller");
    expect(s.public.seatsById.s1.occupant).toBeNull();
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
    expect(checkInvariants(s)).toEqual([]);
  });

  it("a spectator listening in who claims is now listed there, and seen", () => {
    const s = run(open(run(p1AndP2(), enter("spec", "c5"))), claim("spec"));
    expect(membersOf(s, "c5")).toEqual(["p1", "p2", "spec"]);
    expect(s.spectatorLocations).toEqual({});
    expect(view(s, "p2").conversations.byId.c5.members).toContain("spec");
  });

  it("a claimer's conversation survives nightfall: it has a storyteller now", () => {
    let s = run(open(p1AndP2()), claim("p2"));
    s = must(s, as("p2"), { type: "setPhase", time: "night" });
    expect(membersOf(s, "c5")).toEqual(["p1", "p2"]);
  });

  it("removing the old storyteller at night ends their conversation", () => {
    let s = run(seatedGame(), start("st", "p3"), respond("p3", "i6"));
    s = run(open(s), claim("spec"), [
      as("spec"),
      { type: "setPhase", time: "night" },
    ]);
    expect(membersOf(s, "c5")).toEqual(["st", "p3"]);
    s = must(s, as("spec"), { type: "removeStoryteller", member: "st" });
    expect(s.conversations.byId).toEqual({});
    expect(where(s, "p3")).toBeNull();
    expect(s.public.storytellerNotice?.member).toBe("spec");
  });

  it("a claimer who steps down returns to the town square and is forgotten", () => {
    let s = run(open(p1AndP2()), claim("p1"));
    s = must(s, as("p1"), { type: "stepDown" });
    expect(s.public.storytellerNotice).toBeNull();
    expect(membersOf(s, "c5")).toEqual(["p2"]); // p2 stays (#188)
    expect(where(s, "p1")).toBeNull();
    for (const p of ["p2", "p3"]) {
      expect(JSON.stringify(view(s, p))).not.toContain('"p1"');
    }
  });
});

describe("recall to town square (#244)", () => {
  const recall = (who = "st"): [Actor, Command] => [
    as(who),
    { type: "recallToTownSquare" },
  ];

  it("asks everyone away to come back: chats, rooms and listening spectators", () => {
    const state = run(p1AndP2(), enter("spec", "c5"), [
      as("p3"),
      { type: "enterRoom", room: "tower" },
    ]);
    const result = apply(state, ...recall());
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.effects).toEqual([
      { type: "notify", to: "p1", reason: "recall" },
      { type: "notify", to: "p2", reason: "recall" },
      { type: "notify", to: "p3", reason: "recall" },
      { type: "notify", to: "spec", reason: "recall" },
    ]);
    // nobody is moved: nothing changes but the version
    expect({ ...result.state, version: 0 }).toEqual({ ...state, version: 0 });
    expect(where(result.state, "p1")).toBe("c5");
  });

  it("leaves out the storyteller who recalls, and everyone in the square", () => {
    const state = run(seatedGame(), start("st", "p1"), respond("p1", "i6"));
    const result = apply(state, ...recall());
    expect(result.ok && result.effects).toEqual([
      { type: "notify", to: "p1", reason: "recall" },
    ]);
  });

  it("is refused when everyone is already in the town square", () => {
    const result = apply(seatedGame(), ...recall());
    expect(result).toMatchObject({
      ok: false,
      error: "everyone is already in the town square",
    });
  });

  it("is the storyteller's only", () => {
    const state = p1AndP2();
    for (const who of ["p1", "p2", "p3", "spec"]) {
      refused(state, ...recall(who));
    }
  });
});
