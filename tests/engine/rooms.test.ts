import { describe, it, expect } from "vitest";
import { apply, checkInvariants, view, voiceFor } from "../../engine/index.ts";
import type {
  Actor,
  Command,
  GameState,
  GameView,
  RoomId,
} from "../../engine/index.ts";
import { PUBLIC_ROOMS } from "../../engine/slices/conversations.ts";
import { locationOf } from "../../engine/state.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

/**
 * Public rooms (#125): five fixed places anyone walks into by day. The
 * fixture: storyteller "st", players p1..p3, spectator "spec"; the first
 * conversation is c5.
 */

const run = (state: GameState, ...steps: [Actor, Command][]) =>
  steps.reduce((s, [actor, command]) => must(s, actor, command), state);

const refused = (state: GameState, actor: Actor, command: Command) => {
  const result = apply(state, actor, command);
  expect(result.ok, `${command.type} should be refused`).toBe(false);
  return result.ok ? "" : result.error;
};

const room = (who: string, id: RoomId): [Actor, Command] => [
  as(who),
  { type: "enterRoom", room: id },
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

/** A view without its version: what changes for a viewer when nothing they may see did. */
const seen = (state: GameState, viewer: string): Omit<GameView, "version"> => {
  // eslint-disable-next-line @typescript-eslint/no-unused-vars
  const { version, ...rest } = view(state, viewer);
  return rest;
};

describe("public rooms", () => {
  it("are always the same five", () => {
    expect(PUBLIC_ROOMS.map((r) => r.name)).toEqual([
      "Potion Shop",
      "Tower",
      "Cathedral",
      "Campfire",
      "Riverside",
    ]);
  });

  it("anyone walks in by day, no invite; one place each", () => {
    const s = run(
      seatedGame(),
      room("p1", "tower"),
      room("p2", "tower"),
      room("p3", "campfire"),
      room("spec", "tower"),
      room("st", "riverside"),
    );
    expect(s.roomOccupants).toEqual({
      p1: "tower",
      p2: "tower",
      p3: "campfire",
      spec: "tower",
      st: "riverside",
    });
    expect(where(s, "p1")).toBe("tower");
    // to another room, then back to the town square
    const moved = run(s, room("p1", "cathedral"), leave("p3"));
    expect(where(moved, "p1")).toBe("cathedral");
    expect(where(moved, "p3")).toBeNull();
    expect(moved.roomOccupants).not.toHaveProperty("p3");
    expect(checkInvariants(moved)).toEqual([]);
  });

  it("refuses what makes no sense", () => {
    const s = run(seatedGame(), room("p1", "tower"));
    expect(refused(s, as("p1"), { type: "enterRoom", room: "tower" })).toMatch(
      /already there/,
    );
    refused(s, as("p1"), {
      type: "enterRoom",
      room: "dungeon",
    } as unknown as Command);
    refused(s, as("nobody"), { type: "enterRoom", room: "tower" });
    refused(s, SYSTEM, { type: "enterRoom", room: "tower" });
    refused(seatedGame(), as("p1"), { type: "leaveConversation" });
  });

  it("leaving a private conversation for a room may end it", () => {
    let s = run(
      seatedGame(),
      [as("p1"), { type: "startConversation", with: ["p2"] }],
      [as("p2"), { type: "respondToInvite", invite: "i6", accept: true }],
    );
    expect(s.conversations.byId.c5.members).toEqual(["p1", "p2"]);
    s = run(s, room("p1", "tower"));
    expect(s.conversations.byId).toEqual({});
    expect(where(s, "p1")).toBe("tower");
    expect(where(s, "p2")).toBeNull();
  });

  it("a private conversation started (or an invite accepted) from a room takes you out of it", () => {
    let s = run(seatedGame(), room("p1", "tower"), room("p2", "campfire"), [
      as("p1"),
      { type: "startConversation", with: ["p2"] },
    ]);
    expect(where(s, "p1")).toBe("c5");
    expect(where(s, "p2")).toBe("campfire");
    s = run(s, [
      as("p2"),
      { type: "respondToInvite", invite: "i6", accept: true },
    ]);
    expect(where(s, "p2")).toBe("c5");
    expect(s.roomOccupants).toEqual({});
  });

  it("close at nightfall: everyone in them goes back to the town square", () => {
    let s = run(
      seatedGame(),
      room("p1", "tower"),
      room("spec", "tower"),
      [as("st"), { type: "startConversation", with: ["p2"] }],
      [as("p2"), { type: "respondToInvite", invite: "i6", accept: true }],
      room("p3", "riverside"),
    );
    s = run(s, phase("night"));
    expect(s.roomOccupants).toEqual({});
    expect(where(s, "p1")).toBeNull();
    expect(where(s, "spec")).toBeNull();
    // the storyteller's conversation goes on
    expect(where(s, "p2")).toBe("c5");
    // and they stay shut until day
    for (const who of ["st", "p1", "p3", "spec"]) {
      refused(s, as(who), { type: "enterRoom", room: "tower" });
    }
    s = run(s, phase("day"), room("p1", "tower"));
    expect(where(s, "p1")).toBe("tower");
  });

  it("someone who leaves the game leaves their room", () => {
    const s = run(seatedGame(), room("p1", "tower"), room("spec", "tower"), [
      SYSTEM,
      { type: "removeMember", member: "spec" },
    ]);
    expect(s.roomOccupants).toEqual({ p1: "tower" });
  });

  it("the conversationsChanged effect says who is in which room", () => {
    const s = run(seatedGame(), room("p1", "tower"));
    const result = apply(s, as("spec"), { type: "enterRoom", room: "tower" });
    if (!result.ok) throw new Error(result.error);
    expect(
      result.effects.find((e) => e.type === "conversationsChanged"),
    ).toEqual({
      type: "conversationsChanged",
      locations: { st: null, p1: "tower", p2: null, p3: null, spec: "tower" },
    });
  });
});

describe("who sees whom in a room", () => {
  const busy = () =>
    run(
      seatedGame(),
      room("p1", "tower"),
      room("spec", "tower"),
      room("st", "tower"),
    );

  it("everyone sees the players; only storytellers see spectators and storytellers there", () => {
    const s = busy();
    expect(view(s, "st").roomOccupants).toEqual({
      p1: "tower",
      spec: "tower",
      st: "tower",
    });
    for (const viewer of ["p1", "p2", "p3", "nobody"]) {
      expect(view(s, viewer).roomOccupants, viewer).toEqual({ p1: "tower" });
    }
    // a spectator sees themselves (and never the storyteller)
    expect(view(s, "spec").roomOccupants).toEqual({
      p1: "tower",
      spec: "tower",
    });
  });

  it("a storyteller or spectator in a room looks, to players and spectators, exactly like one in the town square", () => {
    const square = seatedGame();
    for (const who of ["st", "spec"]) {
      for (const r of PUBLIC_ROOMS) {
        const inRoom = run(square, room(who, r.id));
        for (const viewer of ["p1", "p2", "p3", "spec", "nobody"]) {
          if (viewer === who) continue;
          expect(seen(inRoom, viewer), `${who} in ${r.id}, ${viewer}`).toEqual(
            seen(square, viewer),
          );
        }
      }
    }
  });

  it("...even with players in the room, and the storyteller moving between rooms", () => {
    const base = run(seatedGame(), room("p1", "tower"), room("p2", "campfire"));
    const places: (RoomId | null)[] = [null, "tower", "campfire", "riverside"];
    const states = places.map((p) =>
      p === null
        ? run(base, room("st", "cathedral"), leave("st"))
        : run(base, room("st", p)),
    );
    for (const viewer of ["p1", "p2", "p3", "spec"]) {
      const [first, ...rest] = states.map((s) => seen(s, viewer));
      for (const other of rest) expect(other, viewer).toEqual(first);
    }
  });
});

describe("voice in a room", () => {
  // p1 and p2 in the Tower with the storyteller and the spectator; p3 in
  // the town square
  const tower = () =>
    run(
      seatedGame(),
      room("p1", "tower"),
      room("p2", "tower"),
      room("spec", "tower"),
      room("st", "tower"),
    );

  it("players in a room hear each other, not the town square", () => {
    const s = tower();
    expect(voiceFor(s, "p1")).toEqual({
      identity: "p1",
      canPublish: true,
      // every storyteller may listen in on a room, wherever they are
      hearers: ["p2", "st"],
      hearing: ["p2"],
    });
    expect(voiceFor(s, "p3")).toEqual({
      identity: "p3",
      canPublish: true,
      // to p3 the storyteller is in the square
      hearers: ["st"],
      hearing: ["st"],
    });
  });

  it("a storyteller hears the room, and is heard only in the town square", () => {
    expect(voiceFor(tower(), "st")).toEqual({
      identity: "st",
      canPublish: true,
      hearers: ["p3"],
      hearing: ["p1", "p2"],
    });
  });

  it("a spectator in a room hears its players and can't publish", () => {
    let s = tower();
    expect(voiceFor(s, "spec")).toEqual({
      identity: null,
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p2"],
    });
    // joined voice: the players there allow its listener id
    s = run(s, [
      SYSTEM,
      { type: "assignListener", member: "spec", listener: "listener:abcdefgh" },
    ]);
    expect(voiceFor(s, "spec")?.identity).toBe("listener:abcdefgh");
    expect(voiceFor(s, "p1")?.hearers).toEqual([
      "listener:abcdefgh",
      "p2",
      "st",
    ]);
    expect(voiceFor(s, "p3")?.hearers).toEqual(["st"]);
    expect(voiceFor(s, "st")?.hearers).toEqual(["p3"]);
    // moving retires the id where it was
    s = run(s, room("spec", "campfire"));
    expect(voiceFor(s, "spec")?.identity).toBeNull();
    expect(s.voiceListeners).toEqual([
      { id: "listener:abcdefgh", member: null, at: "tower" },
    ]);
  });

  it("a player's allow list in a room is the same wherever the storyteller is", () => {
    const base = run(seatedGame(), room("p1", "tower"), room("p2", "tower"));
    const lists = [
      base,
      run(base, room("st", "tower")),
      run(base, room("st", "riverside")),
      run(base, [as("st"), { type: "startConversation", with: ["p3"] }]),
    ].map((s) => voiceFor(s, "p1"));
    for (const list of lists) expect(list).toEqual(lists[0]);
  });
});

describe("changing kind in a room", () => {
  it("a spectator promoted in a room is seen there; a player who becomes a storyteller is hidden", () => {
    let s = run(seatedGame(), room("spec", "tower"), room("p1", "tower"), [
      as("st"),
      { type: "requestPromotion", member: "spec" },
    ]);
    s = run(s, [
      as("spec"),
      { type: "respondToPromotion", request: "r5", accept: true },
    ]);
    expect(s.members.spec.kind).toBe("storyteller");
    expect(where(s, "spec")).toBe("tower");
    // a storyteller now: still hidden from players
    expect(view(s, "p2").roomOccupants).toEqual({ p1: "tower" });
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("room invariants", () => {
  const problems = (change: (s: GameState) => void) => {
    const s = structuredClone(run(seatedGame(), room("p1", "tower")));
    change(s);
    return checkInvariants(s).join("; ");
  };

  it("hold for real states", () => {
    expect(problems(() => {})).toBe("");
  });

  it("catch a broken state", () => {
    const cases: [(s: GameState) => void, RegExp][] = [
      [
        (s) => {
          s.roomOccupants.ghost = "tower";
        },
        /ghost is in room tower but not in the game/,
      ],
      [
        (s) => {
          (s.roomOccupants as Record<string, string>).p2 = "dungeon";
        },
        /unknown room dungeon/,
      ],
      [
        (s) => {
          s.public.phase.time = "night";
        },
        /p1 is in room tower at night/,
      ],
      [
        (s) => {
          s.conversations.byId.c9 = {
            id: "c9",
            members: ["p1", "p2"],
            createdBy: null,
          };
        },
        /p1 is in a room and a conversation/,
      ],
    ];
    for (const [change, message] of cases) {
      expect(problems(change)).toMatch(message);
    }
  });
});
