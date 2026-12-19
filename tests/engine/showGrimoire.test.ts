import { describe, it, expect } from "vitest";
import {
  apply,
  checkInvariants,
  normalizeState,
  view,
  viewToSend,
} from "../../engine/index.ts";
import type { GameState, GameView } from "../../engine/index.ts";
import { as, must, refused, run, seatedGame, SYSTEM } from "./fixtures.ts";

/**
 * Showing the Grimoire to one player (#353): the Spy, the Widow, or a house
 * rule. The property-based leak tests (leaks.test.ts, checkShownGrimoire)
 * cover every reachable state; these are the cases by hand.
 */

const VIEWERS = ["st", "st2", "p1", "p2", "p3", "spec", "nobody"];

/**
 * A night game: st and a co-storyteller st2, the Spy in s1 (p1), the Imp in
 * s2, a reminder, bluffs, a vote from the day before, night checkmarks,
 * chat, notebooks and told characters: everything storyteller-only that
 * the shown Grimoire must leave out.
 */
function spyAtNight(): GameState {
  let s = seatedGame();
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "st2", kind: "storyteller", name: "Co" },
  });
  s = run(
    s,
    [as("st"), { type: "assignRole", seat: "s1", roleId: "spy" }],
    [as("st"), { type: "assignRole", seat: "s2", roleId: "imp" }],
    [as("st"), { type: "assignRole", seat: "s3", roleId: "chef" }],
    [
      as("st"),
      {
        type: "addReminder",
        seat: "s3",
        reminder: { roleId: "poisoner", text: "Poisoned" },
      },
    ],
    [as("st"), { type: "setBluff", index: 0, roleId: "monk" }],
    [as("st"), { type: "setBluff", index: 2, roleId: "mayor" }],
    [as("st"), { type: "sendCharacters" }],
    // a nomination and vote by day, for the vote history
    [as("st"), { type: "nominate", nominator: "s2", nominee: "s3" }],
    [as("p1"), { type: "vote", seat: "s1", value: 1 }],
    [as("st"), { type: "startVote", countdown: false }],
    [SYSTEM, { type: "tickVote" }],
    [SYSTEM, { type: "tickVote" }],
    [SYSTEM, { type: "tickVote" }],
    [SYSTEM, { type: "tickVote" }],
    [as("st"), { type: "endNomination" }],
    [
      as("p2"),
      {
        type: "saveNotebook",
        notebook: { roles: {}, reminders: {}, notes: "NOTE-p2" },
      },
    ],
    [
      as("p1"),
      {
        type: "saveNotebook",
        notebook: { roles: {}, reminders: {}, notes: "NOTE-p1" },
      },
    ],
    [
      as("p2"),
      { type: "sendMessage", channel: "storyteller", text: "CHAT-ST-p2" },
    ],
    [
      as("st"),
      {
        type: "sendMessage",
        channel: "storyteller",
        to: "p1",
        text: "CHAT-ST-p1",
      },
    ],
    [as("st"), { type: "setPhase", time: "night" }],
    [
      as("st"),
      { type: "setNightResponded", seat: "s2", roleId: "imp", responded: true },
    ],
  );
  expect(s.grimoire.voteHistory.length).toBe(1);
  return s;
}

const show = (s: GameState, seat = "s1") =>
  run(s, [as("st"), { type: "showGrimoire", seat }]);

/** A view without its version, which every accepted command bumps. */
const bare = (v: GameView) => ({ ...v, version: 0 });

describe("showing the Grimoire to one player (#353)", () => {
  it("shows the Spy a snapshot of the characters, alignments, reminders and bluffs", () => {
    let s = spyAtNight();
    s = run(s, [as("st"), { type: "setAlignment", seat: "s3", alignment: 2 }]);
    const shown = show(s);
    expect(view(shown, "p1").shownGrimoire).toEqual({
      roles: {
        s1: { roleId: "spy", alignment: 0 },
        s2: { roleId: "imp", alignment: 0 },
        s3: { roleId: "chef", alignment: 2 },
      },
      reminders: { s3: [{ roleId: "poisoner", text: "Poisoned" }] },
      bluffs: ["monk", null, "mayor"],
    });
    // the player still has no grimoire of their own: just the snapshot
    expect(view(shown, "p1").grimoire).toBeNull();
  });

  it("leaves out everything storyteller-only that isn't in the physical Grimoire", () => {
    const shown = show(spyAtNight());
    const v = view(shown, "p1");
    expect(Object.keys(v.shownGrimoire!).sort()).toEqual([
      "bluffs",
      "reminders",
      "roles",
    ]);
    const json = JSON.stringify(v);
    // no vote history, night checkmarks, other players' notebooks, chat
    // threads or told characters
    expect(json).not.toContain("voteHistory");
    expect(json).not.toContain("nightProgress");
    expect(json).not.toContain("NOTE-p2");
    expect(json).not.toContain("CHAT-ST-p2");
    expect(Object.keys(v.told)).toEqual(["p1"]);
    expect(Object.keys(v.chat).sort()).toEqual(["st:p1"]);
    // ...nor when or where it was shown
    expect(json).not.toMatch(
      /"phase":\{"time":"night","number":1\},"grimoire"/,
    );
  });

  it("changes no other view at all, storytellers' and spectators' included", () => {
    const before = spyAtNight();
    const after = show(before);
    for (const viewer of VIEWERS.filter((id) => id !== "p1")) {
      expect(bare(view(after, viewer)), viewer).toEqual(
        bare(view(before, viewer)),
      );
      expect(view(after, viewer).shownGrimoire).toBeNull();
      // what the server sends (#158) is the same view
      expect(JSON.stringify(viewToSend(after, viewer))).toBe(
        JSON.stringify(view(after, viewer)),
      );
    }
    // the Spy's view changes in that field only
    expect({ ...bare(view(after, "p1")), shownGrimoire: null }).toEqual(
      bare(view(before, "p1")),
    );
  });

  it("stays undetectable while the Spy is in a private conversation with the storyteller", () => {
    let s = spyAtNight();
    s = run(s, [as("st"), { type: "startConversation", with: ["p1"] }]);
    const invite = s.conversations.invites[0].id;
    s = run(s, [as("p1"), { type: "respondToInvite", invite, accept: true }]);
    const after = show(s);
    for (const viewer of ["p2", "p3", "spec", "st2"]) {
      expect(bare(view(after, viewer)), viewer).toEqual(bare(view(s, viewer)));
    }
  });

  it("is a snapshot: later changes don't reach it until shown again", () => {
    let s = show(spyAtNight());
    s = run(
      s,
      [as("st"), { type: "assignRole", seat: "s3", roleId: "empath" }],
      [as("st"), { type: "setBluff", index: 1, roleId: "slayer" }],
    );
    expect(view(s, "p1").shownGrimoire!.roles.s3.roleId).toBe("chef");
    expect(view(s, "p1").shownGrimoire!.bluffs).toEqual([
      "monk",
      null,
      "mayor",
    ]);
    s = show(s);
    expect(view(s, "p1").shownGrimoire!.roles.s3.roleId).toBe("empath");
    expect(view(s, "p1").shownGrimoire!.bluffs).toEqual([
      "monk",
      "slayer",
      "mayor",
    ]);
  });

  it("can be shown to two players at once, each seeing only their own", () => {
    let s = show(spyAtNight());
    s = run(s, [as("st"), { type: "assignRole", seat: "s3", roleId: "widow" }]);
    s = show(s, "s3");
    expect(view(s, "p1").shownGrimoire!.roles.s3.roleId).toBe("chef");
    expect(view(s, "p3").shownGrimoire!.roles.s3.roleId).toBe("widow");
    expect(view(s, "p2").shownGrimoire).toBeNull();
  });

  it("works for any occupied seat, whatever its character (house rules)", () => {
    const s = show(spyAtNight(), "s3");
    expect(view(s, "p3").shownGrimoire).not.toBeNull();
  });

  it("refuses an empty or unknown seat, and anyone but a storyteller", () => {
    const s = spyAtNight();
    expect(refused(s, as("st"), { type: "showGrimoire", seat: "s4" })).toMatch(
      /nobody/,
    );
    refused(s, as("st"), { type: "showGrimoire", seat: "s99" });
    for (const actor of [
      as("p1"),
      as("p2"),
      as("spec"),
      as("nobody"),
      SYSTEM,
    ]) {
      refused(s, actor, { type: "showGrimoire", seat: "s1" });
      refused(s, actor, { type: "hideGrimoire", seat: "s1" });
    }
    refused(s, as("spec"), { type: "closeGrimoire" });
    refused(s, as("st"), { type: "closeGrimoire" });
  });

  it("ends when a storyteller hides it (a co-storyteller too)", () => {
    for (const st of ["st", "st2"]) {
      const s = run(show(spyAtNight()), [
        as(st),
        { type: "hideGrimoire", seat: "s1" },
      ]);
      expect(view(s, "p1").shownGrimoire).toBeNull();
      expect(s.shownGrimoires).toEqual({});
    }
    // hiding a seat that isn't shown anything does nothing
    const s = spyAtNight();
    const r = apply(s, as("st"), { type: "hideGrimoire", seat: "s2" });
    expect(r.ok && r.state.shownGrimoires).toEqual({});
  });

  it("ends when the player closes it, and only theirs", () => {
    let s = show(show(spyAtNight()), "s3");
    s = run(s, [as("p2"), { type: "closeGrimoire" }]);
    expect(view(s, "p1").shownGrimoire).not.toBeNull();
    s = run(s, [as("p1"), { type: "closeGrimoire" }]);
    expect(view(s, "p1").shownGrimoire).toBeNull();
    expect(view(s, "p3").shownGrimoire).not.toBeNull();
  });

  it("ends at dawn", () => {
    const s = run(show(spyAtNight()), [
      as("st"),
      { type: "setPhase", time: "day" },
    ]);
    expect(s.shownGrimoires).toEqual({});
  });

  it("shown by day, ends at nightfall", () => {
    let s = spyAtNight();
    s = run(s, [as("st"), { type: "setPhase", time: "day" }]);
    s = show(s);
    s = run(s, [as("st"), { type: "setPhase", time: "night" }]);
    expect(s.shownGrimoires).toEqual({});
  });

  it("ends when the player leaves the seat, however they leave it", () => {
    const cases: [string, Parameters<typeof run>[1]][] = [
      ["stands up", [as("p1"), { type: "claimSeat", seat: null }]],
      ["moves to an empty seat", [as("p1"), { type: "claimSeat", seat: "s4" }]],
      ["is unseated", [as("st"), { type: "unseat", seat: "s1" }]],
      [
        "has their seat removed",
        [as("st"), { type: "removeSeat", seat: "s1", unseat: true }],
      ],
      ["leaves the game", [SYSTEM, { type: "removeMember", member: "p1" }]],
      ["all seats are cleared", [as("st"), { type: "clearSeats" }]],
    ];
    for (const [what, step] of cases) {
      const s = run(show(spyAtNight()), step);
      expect(s.shownGrimoires, what).toEqual({});
    }
  });

  it("ends when the player becomes a storyteller", () => {
    let s = show(spyAtNight());
    s = run(s, [as("st"), { type: "requestPromotion", member: "p1" }]);
    const request = s.requests[0].id;
    s = run(s, [
      as("p1"),
      { type: "respondToPromotion", request, accept: true },
    ]);
    expect(s.shownGrimoires).toEqual({});
    expect(view(s, "p1").shownGrimoire).toBeNull();
  });

  it("ends with a new game or an imported one", () => {
    expect(
      run(show(spyAtNight()), [as("st"), { type: "resetGame" }]).shownGrimoires,
    ).toEqual({});
    const s = show(spyAtNight());
    const r = apply(s, as("st"), {
      type: "importGame",
      script: { editionId: "tb" },
      npcs: [],
      seats: s.public.seats.map((id) => {
        const { travellerRole: _, ...seat } = s.public.seatsById[id];
        void _;
        return seat;
      }),
      grimoire: {
        roles: {},
        reminders: {},
        bluffs: [null, null, null],
        nightProgress: {},
      },
    });
    expect(r.ok && r.state.shownGrimoires).toEqual({});
  });

  it("keeps the invariants and loads saved games from before it existed", () => {
    const s = show(spyAtNight());
    expect(checkInvariants(s)).toEqual([]);
    const old = structuredClone(s) as Partial<GameState>;
    delete old.shownGrimoires;
    const loaded = normalizeState(old as GameState);
    expect(loaded.shownGrimoires).toEqual({});
    expect(checkInvariants(loaded)).toEqual([]);
    // a snapshot holding anything else breaks them
    const bad = structuredClone(s);
    (
      bad.shownGrimoires.p1.grimoire as unknown as Record<string, unknown>
    ).voteHistory = [];
    expect(checkInvariants(bad).join()).toMatch(/holds something else/);
  });
});
