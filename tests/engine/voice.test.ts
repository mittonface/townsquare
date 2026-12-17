import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkInvariants,
  normalizeState,
  view,
  voiceFor,
  voiceIdentity,
} from "../../engine/index.ts";
import type { GameState, MemberId, VoiceView } from "../../engine/index.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";
import { stepArb, type Step } from "./arbitraries/index.ts";
import { MEMBERS } from "./arbitraries/shared.ts";

/**
 * Who hears whom (engine/voice.ts, ADR 0001 sections 6 and 7). `hearers` is
 * the viewer's allow list, the identities their client passes to
 * setTrackSubscriptionPermissions; `hearing` is whom they subscribe to.
 * Storytellers and players are their member ids; spectators are opaque
 * listener ids. The leak test (leaks.test.ts) checks the same lists never
 * name a spectator to a player.
 */

const voice = (s: GameState, id: MemberId): VoiceView => {
  const v = voiceFor(s, id);
  if (!v) throw new Error(`no voice view for ${id}`);
  return v;
};

/** p1 and p2 accept st's invite into a new conversation; returns its id. */
function whisper(s: GameState): [GameState, string] {
  s = must(s, as("st"), { type: "startConversation", with: ["p1", "p2"] });
  const id = Object.keys(s.conversations.byId)[0];
  for (const p of ["p1", "p2"]) {
    const invite = s.conversations.invites.find((i) => i.to === p)!;
    s = must(s, as(p), {
      type: "respondToInvite",
      invite: invite.id,
      accept: true,
    });
  }
  return [s, id];
}

describe("voice: identities", () => {
  it("gives storytellers and players their member id and spectators an opaque listener id", () => {
    const s = seatedGame();
    expect(voiceIdentity(s, "st")).toBe("st");
    expect(voiceIdentity(s, "p1")).toBe("p1");
    expect(s.voiceListeners).toEqual({ spec: "listener:1" });
    expect(voiceIdentity(s, "spec")).toBe("listener:1");
    expect(voiceIdentity(s, "nobody")).toBeNull();
    expect(voiceFor(s, "nobody")).toBeNull();
    expect(voiceFor(s, null)).toBeNull();
    expect(view(s, "nobody").voice).toBeNull();
  });

  it("gives each new spectator a new id, never reused", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "spec2", kind: "spectator", name: "Other" },
    });
    expect(voiceIdentity(s, "spec2")).toBe("listener:2");
    s = must(s, SYSTEM, { type: "removeMember", member: "spec" });
    expect(s.voiceListeners).toEqual({ spec2: "listener:2" });
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "spec", kind: "spectator", name: "Back" },
    });
    expect(voiceIdentity(s, "spec")).toBe("listener:3");
    expect(checkInvariants(s)).toEqual([]);
  });

  it("follows kind changes: a promoted spectator speaks as themself, a storyteller who steps down gets a listener id", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "requestPromotion", member: "spec" });
    s = must(s, as("spec"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    expect(s.members.spec.kind).toBe("storyteller");
    expect(voiceIdentity(s, "spec")).toBe("spec");
    expect(s.voiceListeners).toEqual({});
    expect(voice(s, "spec").canPublish).toBe(true);

    s = must(s, as("st"), { type: "stepDown" });
    expect(s.members.st.kind).toBe("spectator");
    expect(voiceIdentity(s, "st")).toBe("listener:2");
    expect(voice(s, "st")).toEqual({
      identity: "listener:2",
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p2", "p3", "spec"],
    });
    expect(checkInvariants(s)).toEqual([]);
  });

  it("gives spectators of a game saved before voice their listener ids on load", () => {
    const old = structuredClone(seatedGame()) as unknown as Record<
      string,
      unknown
    >;
    delete old.voiceListeners;
    delete old.nextListener;
    const s = normalizeState(old as unknown as GameState);
    expect(s.voiceListeners).toEqual({ spec: "listener:1" });
    expect(s.nextListener).toBe(2);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("voice: who hears whom", () => {
  it("in the town square, everyone hears every storyteller and player, and only speakers' lists hold the spectator", () => {
    const s = seatedGame();
    expect(voice(s, "st")).toEqual({
      identity: "st",
      canPublish: true,
      hearers: ["listener:1", "p1", "p2", "p3"],
      hearing: ["p1", "p2", "p3"],
    });
    expect(voice(s, "p1")).toEqual({
      identity: "p1",
      canPublish: true,
      hearers: ["listener:1", "p2", "p3", "st"],
      hearing: ["p2", "p3", "st"],
    });
    expect(voice(s, "spec")).toEqual({
      identity: "listener:1",
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p2", "p3", "st"],
    });
  });

  it("a private conversation hears only itself; the square loses its members", () => {
    const [s] = whisper(seatedGame());
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
    expect(voice(s, "p1").hearing).toEqual(["p2", "st"]);
    expect(voice(s, "st").hearers).toEqual(["p1", "p2"]);
    // p3 is alone in the square with the spectator
    expect(voice(s, "p3").hearers).toEqual(["listener:1"]);
    expect(voice(s, "p3").hearing).toEqual([]);
    expect(voice(s, "spec").hearing).toEqual(["p3"]);
  });

  it("an invitee hears nothing of the conversation until they accept", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "startConversation", with: ["p2"] });
    // p1 waits in the conversation alone; p2 is still in the square
    expect(voice(s, "p1").hearers).toEqual([]);
    expect(voice(s, "p1").hearing).toEqual([]);
    expect(voice(s, "p2").hearing).toEqual(["p3", "st"]);
    expect(voice(s, "p2").hearers).not.toContain("p1");
  });

  it("a join request grants nothing; approval does", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = must(s, as("p3"), { type: "requestToJoin", conversation: c });
    expect(voice(s, "p1").hearers).not.toContain("p3");
    expect(voice(s, "p3").hearing).toEqual([]);
    s = must(s, as("p1"), {
      type: "respondToJoinRequest",
      request: s.conversations.joinRequests[0].id,
      accept: true,
    });
    expect(voice(s, "p1").hearers).toEqual(["p2", "p3", "st"]);
    expect(voice(s, "p3").hearing).toEqual(["p1", "p2", "st"]);
  });

  it("a spectator who enters a conversation is allowed by its speakers and leaves the square's lists", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = must(s, as("spec"), { type: "enterConversation", conversation: c });
    expect(voice(s, "p1").hearers).toEqual(["listener:1", "p2", "st"]);
    expect(voice(s, "spec").hearing).toEqual(["p1", "p2", "st"]);
    expect(voice(s, "spec").hearers).toEqual([]);
    expect(voice(s, "p3").hearers).toEqual([]);
    s = must(s, as("spec"), { type: "leaveConversation" });
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
    expect(voice(s, "p3").hearers).toEqual(["listener:1"]);
  });

  it("a storyteller enters any conversation without asking, and is heard there", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "startConversation", with: ["p2"] });
    const c = Object.keys(s.conversations.byId)[0];
    s = must(s, as("p2"), {
      type: "respondToInvite",
      invite: s.conversations.invites[0].id,
      accept: true,
    });
    s = must(s, as("st"), { type: "enterConversation", conversation: c });
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
    expect(voice(s, "st").hearing).toEqual(["p1", "p2"]);
  });

  it("at nightfall player-only conversations end and their members are heard in the square again", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "startConversation", with: ["p2"] });
    s = must(s, as("p2"), {
      type: "respondToInvite",
      invite: s.conversations.invites[0].id,
      accept: true,
    });
    expect(voice(s, "p3").hearing).toEqual(["st"]);
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    expect(s.conversations.byId).toEqual({});
    expect(voice(s, "p3").hearing).toEqual(["p1", "p2", "st"]);
  });

  it("storyteller conversations go on at night", () => {
    let [s] = whisper(seatedGame());
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
  });

  it("keeps disconnected members in the lists, so a reconnect needs no change", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, {
      type: "setConnected",
      member: "p2",
      connected: false,
    });
    expect(voice(s, "p1").hearers).toContain("p2");
    expect(voice(s, "p1").hearing).toContain("p2");
  });

  it("a removed member drops out of everyone's lists", () => {
    let s = seatedGame();
    s = must(s, SYSTEM, { type: "removeMember", member: "p2" });
    s = must(s, SYSTEM, { type: "removeMember", member: "spec" });
    expect(voice(s, "p1").hearers).toEqual(["p3", "st"]);
    expect(voice(s, "p1").hearing).toEqual(["p3", "st"]);
  });

  it("the view carries the viewer's own lists only", () => {
    const [s] = whisper(seatedGame());
    for (const id of ["st", "p1", "p2", "p3", "spec"]) {
      expect(view(s, id).voice).toEqual(voiceFor(s, id));
    }
  });
});

/** Run steps the way the leak test does, keeping only accepted commands. */
function run(steps: Step[]): GameState {
  let state = seatedGame();
  for (const step of steps) {
    const resolved = typeof step === "function" ? step(state) : step;
    if (!resolved) continue;
    const result = apply(state, resolved[0], resolved[1]);
    if (result.ok) state = result.state;
  }
  return state;
}

describe("voice: properties", () => {
  it("for any command sequence, allow lists and hearing lists agree and follow locations", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          const s = run(steps);
          const members = Object.keys(s.members);
          const where = (id: string) =>
            Object.hasOwn(s.spectatorLocations, id)
              ? s.spectatorLocations[id]
              : Object.values(s.conversations.byId).find((c) =>
                  c.members.includes(id),
                )?.id ?? null;
          for (const a of members) {
            const va = voice(s, a);
            const aSpeaks = s.members[a].kind !== "spectator";
            expect(va.canPublish).toBe(aSpeaks);
            expect(va.hearing).not.toContain(a);
            expect(va.hearers).not.toContain(va.identity);
            for (const b of members) {
              if (a === b) continue;
              const vb = voice(s, b);
              const together = where(a) === where(b);
              // b may hear a exactly when a speaks and they're together...
              expect(va.hearers.includes(vb.identity)).toBe(
                aSpeaks && together,
              );
              // ...and b subscribes to a exactly then
              expect(vb.hearing.includes(a)).toBe(aSpeaks && together);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  it("every member viewer gets lists; nobody else does", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 30 }), (steps) => {
        const s = run(steps);
        for (const id of MEMBERS) {
          expect(voiceFor(s, id) === null).toBe(!Object.hasOwn(s.members, id));
        }
      }),
      { numRuns: 100 },
    );
  });
});
