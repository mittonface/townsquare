import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkInvariants,
  mayPublishCamera,
  voiceFor,
  voiceIdentity,
} from "../../engine/index.ts";
import type {
  Actor,
  Command,
  GameState,
  MemberId,
  VoiceView,
} from "../../engine/index.ts";
import { locationOf } from "../../engine/state.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";
import { stepArb, type Step } from "./arbitraries/index.ts";
import { guidedStepArb } from "./arbitraries/conversations.ts";

/**
 * Cameras (#129, engine/voice.ts): `canPublishVideo` (the server grants
 * LiveKit's camera source exactly then), `viewers` (the camera's allow
 * list) and `seeing` (whose cameras to subscribe to).
 *
 * By day everyone sees every camera that is on, wherever they are. At
 * night nobody does, except the people in one private conversation with a
 * storyteller, who see each other. Spectators never publish. Storytellers
 * can turn every camera off, or one player's.
 */

const L1 = "listener:aaaaaaaa";
const L2 = "listener:bbbbbbbb";

const voice = (s: GameState, id: MemberId): VoiceView => {
  const v = voiceFor(s, id);
  if (!v) throw new Error(`no voice view for ${id}`);
  return v;
};

const video = (s: GameState, id: MemberId) => {
  const { canPublishVideo, viewers, seeing } = voice(s, id);
  return { canPublishVideo, viewers, seeing };
};

const NONE = { canPublishVideo: false, viewers: [], seeing: [] };

const run = (s: GameState, ...steps: [Actor, Command][]) =>
  steps.reduce((state, [actor, command]) => must(state, actor, command), s);

const listen = (s: GameState, member: string, listener: string) =>
  must(s, SYSTEM, { type: "assignListener", member, listener });

const phase = (time: "day" | "night"): [Actor, Command] => [
  as("st"),
  { type: "setPhase", time },
];

/** `from` starts a conversation with `to`, who all accept. Returns its id. */
function talk(s: GameState, from: string, to: string[]): [GameState, string] {
  s = must(s, as(from), { type: "startConversation", with: to });
  const id = locationOf(s, from)!;
  for (const p of to) {
    const invite = s.conversations.invites.find(
      (i) => i.to === p && i.conversation === id,
    )!;
    s = must(s, as(p), {
      type: "respondToInvite",
      invite: invite.id,
      accept: true,
    });
  }
  return [s, id];
}

describe("cameras by day", () => {
  it("everyone sees every camera, wherever they are; spectators watch and never publish", () => {
    let [s] = talk(seatedGame(), "p1", ["p2"]);
    s = listen(s, "spec", L1); // in the town square
    s = run(s, [as("st"), { type: "enterRoom", room: "tower" }]);
    // p1 and p2 whisper, st is in a room, p3 is in the square: all see all
    expect(video(s, "p1")).toEqual({
      canPublishVideo: true,
      viewers: [L1, "p2", "p3", "st"],
      seeing: ["p2", "p3", "st"],
    });
    expect(video(s, "p3")).toEqual({
      canPublishVideo: true,
      viewers: [L1, "p1", "p2", "st"],
      seeing: ["p1", "p2", "st"],
    });
    expect(video(s, "st")).toEqual({
      canPublishVideo: true,
      viewers: [L1, "p1", "p2", "p3"],
      seeing: ["p1", "p2", "p3"],
    });
    expect(video(s, "spec")).toEqual({
      canPublishVideo: false,
      viewers: [],
      seeing: ["p1", "p2", "p3", "st"],
    });
    expect(checkInvariants(s)).toEqual([]);
  });

  it("a spectator listening in a private chat still watches everyone, and everyone allows them", () => {
    const [start, c] = talk(seatedGame(), "p1", ["p2"]);
    let s = run(start, [
      as("spec"),
      { type: "enterConversation", conversation: c },
    ]);
    s = listen(s, "spec", L1);
    // p3 in the square can't hear the spectator's place, but allows its camera
    expect(voice(s, "p3").hearers).not.toContain(L1);
    expect(voice(s, "p3").viewers).toContain(L1);
    expect(voice(s, "spec").seeing).toEqual(["p1", "p2", "p3", "st"]);
  });
});

describe("cameras at night", () => {
  /**
   * Night: st, p1 and p2 talk (a storyteller conversation), spec listens
   * there as L1, spec2 is in the town square as L2 with p3.
   */
  function night(): [GameState, string] {
    const withSpec2 = must(seatedGame(), SYSTEM, {
      type: "addMember",
      member: { id: "spec2", kind: "spectator", name: "Other" },
    });
    const [talking, c] = talk(withSpec2, "st", ["p1", "p2"]);
    let s = run(talking, [
      as("spec"),
      { type: "enterConversation", conversation: c },
    ]);
    s = listen(s, "spec", L1);
    s = listen(s, "spec2", L2);
    s = run(s, phase("night"));
    return [s, c];
  }

  it("only the members of a storyteller conversation see each other; the spectator there watches", () => {
    const [s] = night();
    expect(video(s, "st")).toEqual({
      canPublishVideo: true,
      viewers: [L1, "p1", "p2"],
      seeing: ["p1", "p2"],
    });
    expect(video(s, "p1")).toEqual({
      canPublishVideo: true,
      viewers: [L1, "p2", "st"],
      seeing: ["p2", "st"],
    });
    expect(video(s, "spec")).toEqual({
      canPublishVideo: false,
      viewers: [],
      seeing: ["p1", "p2", "st"],
    });
    // the town square: nothing at all, either way
    expect(video(s, "p3")).toEqual(NONE);
    expect(video(s, "spec2")).toEqual(NONE);
    for (const id of ["st", "p1", "p2"]) {
      expect(voice(s, id).viewers).not.toContain("p3");
      expect(voice(s, id).viewers).not.toContain(L2);
    }
    expect(checkInvariants(s)).toEqual([]);
  });

  it("player-only chats end at nightfall, and nobody in the square is seen", () => {
    let [s] = talk(seatedGame(), "p1", ["p2"]);
    s = run(s, phase("night"));
    for (const id of ["st", "p1", "p2", "p3", "spec"]) {
      expect(video(s, id), id).toEqual(NONE);
      expect(mayPublishCamera(s, id), id).toBe(false);
    }
  });

  it("a storyteller waiting alone for an invitee may publish, seen by nobody yet", () => {
    let s = run(seatedGame(), phase("night"));
    s = run(s, [as("st"), { type: "startConversation", with: ["p1"] }]);
    expect(video(s, "st")).toEqual({
      canPublishVideo: true,
      viewers: [],
      seeing: [],
    });
    expect(video(s, "p1")).toEqual(NONE);
    const invite = s.conversations.invites[0];
    s = run(s, [
      as("p1"),
      { type: "respondToInvite", invite: invite.id, accept: true },
    ]);
    expect(video(s, "p1").seeing).toEqual(["st"]);
    expect(video(s, "st").viewers).toEqual(["p1"]);
  });

  it("leaving the storyteller conversation at night stops the camera; daybreak brings everyone back", () => {
    let [s] = night();
    s = run(s, [as("p2"), { type: "leaveConversation" }]);
    expect(video(s, "p2")).toEqual(NONE);
    expect(video(s, "p1").seeing).toEqual(["st"]);
    s = run(s, phase("day"));
    expect(video(s, "p3").seeing).toEqual(["p1", "p2", "st"]);
    expect(video(s, "p2").canPublishVideo).toBe(true);
  });

  it("a storyteller in the town square at night has no camera either", () => {
    const s = run(seatedGame(), phase("night"));
    expect(video(s, "st")).toEqual(NONE);
  });
});

describe("storyteller camera switches", () => {
  it("turning every camera off stops them all, storytellers' too, and on again restores them", () => {
    let s = run(seatedGame(), [as("st"), { type: "setCamerasOff", off: true }]);
    expect(s.public.cameras.off).toBe(true);
    for (const id of ["st", "p1", "p2", "p3", "spec"]) {
      expect(video(s, id), id).toEqual(NONE);
    }
    s = run(s, [as("st"), { type: "setCamerasOff", off: false }]);
    expect(video(s, "p1").seeing).toEqual(["p2", "p3", "st"]);
  });

  it("turning one player's camera off: nobody sees it, they still see everyone", () => {
    let s = run(seatedGame(), [
      as("st"),
      { type: "setCameraBlocked", member: "p1", blocked: true },
    ]);
    expect(s.public.cameras.blocked).toEqual(["p1"]);
    expect(video(s, "p1")).toEqual({
      canPublishVideo: false,
      viewers: [],
      seeing: ["p2", "p3", "st"],
    });
    for (const id of ["st", "p2", "p3", "spec"]) {
      expect(voice(s, id).seeing, id).not.toContain("p1");
    }
    s = run(s, [
      as("st"),
      { type: "setCameraBlocked", member: "p1", blocked: false },
    ]);
    expect(video(s, "p1").canPublishVideo).toBe(true);
    expect(video(s, "p2").seeing).toContain("p1");
  });

  it("only players can be switched off, only once, and only storytellers switch", () => {
    const s = seatedGame();
    const tryIt = (actor: string, member: string, blocked = true) =>
      apply(s, as(actor), { type: "setCameraBlocked", member, blocked }).ok;
    expect(tryIt("st", "st")).toBe(false);
    expect(tryIt("st", "spec")).toBe(false);
    expect(tryIt("st", "nobody")).toBe(false);
    expect(tryIt("st", "p1", false)).toBe(false); // wasn't off
    expect(tryIt("p2", "p1")).toBe(false);
    expect(apply(s, as("p1"), { type: "setCamerasOff", off: true }).ok).toBe(
      false,
    );
    const blocked = run(s, [
      as("st"),
      { type: "setCameraBlocked", member: "p1", blocked: true },
    ]);
    expect(
      apply(blocked, as("st"), {
        type: "setCameraBlocked",
        member: "p1",
        blocked: true,
      }).ok,
    ).toBe(false);
  });

  it("a switched-off player who leaves the game or is promoted drops off the list", () => {
    let s = run(
      seatedGame(),
      [as("st"), { type: "setCameraBlocked", member: "p1", blocked: true }],
      [as("st"), { type: "setCameraBlocked", member: "p2", blocked: true }],
      [SYSTEM, { type: "removeMember", member: "p1" }],
    );
    expect(s.public.cameras.blocked).toEqual(["p2"]);
    s = run(s, [as("st"), { type: "requestPromotion", member: "p2" }]);
    const request = s.requests.find((r) => r.to === "p2")!;
    s = run(s, [
      as("p2"),
      { type: "respondToPromotion", request: request.id, accept: true },
    ]);
    expect(s.public.cameras.blocked).toEqual([]);
    expect(video(s, "p2").canPublishVideo).toBe(true);
    expect(checkInvariants(s)).toEqual([]);
  });
});

/** Every spectator without a listener id joins voice. */
let counter = 0;
const joinVoice = fc.constant((s: GameState): [Actor, Command] | null => {
  const who = Object.values(s.members).find(
    (m) => m.kind === "spectator" && voiceIdentity(s, m.id) === null,
  );
  return who
    ? [
        SYSTEM,
        {
          type: "assignListener",
          member: who.id,
          listener: `listener:VID-${String(counter++).padStart(6, "0")}`,
        },
      ]
    : null;
});

const steps: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 4 },
  { arbitrary: guidedStepArb, weight: 2 },
  { arbitrary: joinVoice, weight: 1 },
);

function play(start: GameState, list: Step[]): GameState {
  let state = start;
  for (const step of list) {
    const resolved = typeof step === "function" ? step(state) : step;
    if (!resolved) continue;
    const result = apply(state, resolved[0], resolved[1]);
    if (!result.ok) continue;
    state = result.state;
  }
  expect(checkInvariants(state)).toEqual([]);
  return state;
}

/** A night with a storyteller conversation going, for the random search to start from. */
function nightStart(): GameState {
  let [s] = talk(seatedGame(), "st", ["p1", "p2"]);
  s = run(s, phase("night"));
  return s;
}

describe("cameras: properties", () => {
  it("the lists agree: I see you exactly when your camera allows me, and at night only within a storyteller conversation", () => {
    fc.assert(
      fc.property(
        fc.boolean(),
        fc.array(steps, { maxLength: 30, size: "max" }),
        (fromNight, list) => {
          const s = play(fromNight ? nightStart() : seatedGame(), list);
          const ids = Object.keys(s.members);
          const isNight = s.public.phase.time === "night";
          for (const a of ids) {
            const va = voice(s, a);
            expect(va.canPublishVideo).toBe(mayPublishCamera(s, a));
            for (const b of ids) {
              if (a === b) continue;
              const vb = voice(s, b);
              if (va.seeing.includes(b)) {
                expect(vb.canPublishVideo, `${a} sees ${b}`).toBe(true);
              }
              // a sees b <=> b's camera allows a (a spectator who hasn't
              // joined voice has no identity to allow yet)
              const aId = voiceIdentity(s, a);
              if (aId !== null) {
                expect(va.seeing.includes(b), `${a} / ${b}`).toBe(
                  vb.viewers.includes(aId),
                );
              }
              if (isNight && va.seeing.includes(b)) {
                const at = locationOf(s, a);
                expect(at).not.toBeNull();
                expect(locationOf(s, b)).toBe(at);
                const c = s.conversations.byId[at!];
                expect(
                  c.members.some((m) => s.members[m].kind === "storyteller"),
                ).toBe(true);
              }
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });
});
