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
import type {
  Actor,
  Command,
  GameState,
  MemberId,
  VoiceView,
} from "../../engine/index.ts";
import { locationOf } from "../../engine/state.ts";
import { as, must, seatedGame, SYSTEM } from "./fixtures.ts";
import {
  actorArb,
  commandArb,
  stepArb,
  type Step,
} from "./arbitraries/index.ts";
import { guidedStepArb } from "./arbitraries/conversations.ts";
import { MEMBERS, PLAYERS } from "./arbitraries/shared.ts";

/**
 * Who hears whom (engine/voice.ts, ADR 0001 sections 6 and 7). `hearers` is
 * the viewer's allow list, the identities their client passes to
 * setTrackSubscriptionPermissions; `hearing` is whom they subscribe to.
 * Storytellers and players are their member ids; spectators are opaque
 * listener ids, which the host assigns when they join voice, which change
 * with every move, and which never appear or disappear in an update that
 * names someone new or drops someone named. The leak test (leaks.test.ts)
 * checks the same lists never name a spectator to a player.
 */

const voice = (s: GameState, id: MemberId): VoiceView => {
  const v = voiceFor(s, id);
  if (!v) throw new Error(`no voice view for ${id}`);
  return v;
};

const L1 = "listener:aaaaaaaa";
const L2 = "listener:bbbbbbbb";
const L3 = "listener:cccccccc";

/** The host gives `member` the listener id `listener` (they joined voice). */
const listen = (s: GameState, member: string, listener: string) =>
  must(s, SYSTEM, { type: "assignListener", member, listener });

/** Any command that changes nothing about voice or members. */
const nudge = (s: GameState) =>
  must(s, as("st"), { type: "setPhase", time: s.public.phase.time });

/** The host's timer drops the retired listener ids (#161). */
const prune = (s: GameState) => must(s, SYSTEM, { type: "pruneListeners" });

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

/** Every listener id anywhere in the state, owned or retired. */
const listenerIds = (s: GameState) =>
  new Set(s.voiceListeners.map((e) => e.id));

/** The storytellers and players, whom everyone can name. */
const named = (s: GameState) =>
  Object.values(s.members)
    .filter((m) => m.kind !== "spectator")
    .map((m) => m.id)
    .sort()
    .join(",");

describe("voice: identities", () => {
  it("gives storytellers and players their member id; a spectator none until they join voice", () => {
    let s = seatedGame();
    expect(voiceIdentity(s, "st")).toBe("st");
    expect(voiceIdentity(s, "p1")).toBe("p1");
    expect(voiceIdentity(s, "spec")).toBeNull();
    expect(voice(s, "p1").hearers).toEqual(["p2", "p3", "st"]);
    s = listen(s, "spec", L1);
    expect(voiceIdentity(s, "spec")).toBe(L1);
    expect(voice(s, "p1").hearers).toEqual([L1, "p2", "p3", "st"]);
    expect(voiceIdentity(s, "nobody")).toBeNull();
    expect(voiceFor(s, "nobody")).toBeNull();
    expect(voiceFor(s, null)).toBeNull();
    expect(view(s, "nobody").voice).toBeNull();
    expect(checkInvariants(s)).toEqual([]);
  });

  it("refuses a listener id for a non-spectator, a second one, or one in use", () => {
    let s = listen(seatedGame(), "spec", L1);
    const refused = (member: string, listener: string) =>
      apply(s, SYSTEM, { type: "assignListener", member, listener }).ok;
    expect(refused("p1", L2)).toBe(false);
    expect(refused("spec", L2)).toBe(false);
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "spec2", kind: "spectator", name: "Other" },
    });
    expect(refused("spec2", L1)).toBe(false);
    expect(refused("spec2", L2)).toBe(true);
    expect(
      apply(s, as("st"), {
        type: "assignListener",
        member: "spec2",
        listener: L2,
      }).ok,
    ).toBe(false);
  });

  it("retires a spectator's id when they move; they need a new one, and the old one stays behind owned by nobody", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = listen(s, "spec", L1); // in the square, with p3
    expect(voice(s, "p3").hearers).toEqual([L1]);
    s = must(s, as("spec"), { type: "enterConversation", conversation: c });
    expect(voiceIdentity(s, "spec")).toBeNull();
    expect(s.voiceListeners).toEqual([{ id: L1, member: null, at: null }]);
    // the conversation never sees L1; the square still allows it, for now
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
    expect(voice(s, "p3").hearers).toEqual([L1]);
    // a fresh id for the new place, unrelated to the old one
    s = listen(s, "spec", L2);
    expect(voice(s, "p1").hearers).toEqual([L2, "p2", "st"]);
    // other commands keep it; the host's prune drops it
    s = nudge(s);
    expect(voice(s, "p3").hearers).toEqual([L1]);
    s = prune(s);
    expect(voice(s, "p3").hearers).toEqual([]);
    expect(listenerIds(s)).toEqual(new Set([L2]));
    expect(checkInvariants(s)).toEqual([]);
  });

  it("never reuses an id: the spectator's id after coming back is new", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = listen(s, "spec", L1);
    s = must(s, as("spec"), { type: "enterConversation", conversation: c });
    s = listen(s, "spec", L2);
    s = must(s, as("spec"), { type: "leaveConversation" });
    expect(voiceIdentity(s, "spec")).toBeNull();
    expect(
      apply(s, SYSTEM, {
        type: "assignListener",
        member: "spec",
        listener: L2,
      }).ok,
    ).toBe(false); // still retired in the conversation: in use
    s = listen(s, "spec", L3);
    expect(voiceIdentity(s, "spec")).toBe(L3);
  });

  it("a storyteller who steps down vanishes from the lists, and no listener appears with it", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "requestPromotion", member: "p1" });
    s = must(s, as("p1"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    const before = voice(s, "p2").hearers;
    s = must(s, as("st"), { type: "stepDown" });
    expect(s.members.st.kind).toBe("spectator");
    expect(voiceIdentity(s, "st")).toBeNull();
    expect(voice(s, "p2").hearers).toEqual(before.filter((id) => id !== "st"));
    expect(voice(s, "st")).toMatchObject({
      identity: null,
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p2", "p3"],
    });
  });

  it("a promoted spectator's listener id stays (owned by nobody) in the update that names them, and goes in a later prune", () => {
    let s = listen(seatedGame(), "spec", L1);
    s = must(s, as("st"), { type: "requestPromotion", member: "spec" });
    s = must(s, as("spec"), {
      type: "respondToPromotion",
      request: s.requests[0].id,
      accept: true,
    });
    expect(s.members.spec.kind).toBe("storyteller");
    expect(voiceIdentity(s, "spec")).toBe("spec");
    // named now, and L1 is still there: the two don't change together
    expect(voice(s, "p1").hearers).toEqual([L1, "p2", "p3", "spec", "st"]);
    s = prune(s);
    expect(voice(s, "p1").hearers).toEqual(["p2", "p3", "spec", "st"]);
  });

  it("keeps retired ids through updates that name or drop someone", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = listen(s, "spec", L1);
    s = must(s, as("spec"), { type: "enterConversation", conversation: c });
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "p4", kind: "player", name: "Dee" },
    });
    expect(listenerIds(s).has(L1)).toBe(true);
    s = must(s, SYSTEM, { type: "removeMember", member: "p4" });
    expect(listenerIds(s).has(L1)).toBe(true);
    s = nudge(s);
    expect(listenerIds(s).has(L1)).toBe(true);
    s = prune(s);
    expect(listenerIds(s).has(L1)).toBe(false);
  });

  it("only the host's prune drops retired ids, and it changes nothing else; with none it is refused", () => {
    expect(apply(seatedGame(), SYSTEM, { type: "pruneListeners" }).ok).toBe(
      false,
    );
    let s = listen(seatedGame(), "spec", L1);
    // an owned id is never pruned
    expect(apply(s, SYSTEM, { type: "pruneListeners" }).ok).toBe(false);
    s = must(s, as("spec"), { type: "enterRoom", room: "tower" });
    s = listen(s, "spec", L2);
    const before = s;
    s = prune(s);
    expect(s.voiceListeners).toEqual([{ id: L2, member: "spec", at: "tower" }]);
    expect({ ...s, version: 0, voiceListeners: [] }).toEqual({
      ...before,
      version: 0,
      voiceListeners: [],
    });
    expect(apply(s, as("st"), { type: "pruneListeners" }).ok).toBe(false);
  });

  /**
   * #161: by day a camera's viewers are every listener id, at night only
   * those in the same place. Daybreak used to be a "quiet" update that
   * also dropped retired ids, so p1 saw the spectator's old id vanish just
   * as their new one (heard by p3 in the square) appeared.
   */
  it("a change in who sees cameras never drops a listener id (#161)", () => {
    const [first, c] = whisper(seatedGame());
    let s = first;
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("spec"), { type: "enterConversation", conversation: c });
    s = listen(s, "spec", L1);
    expect(voice(s, "p1").viewers).toContain(L1);
    s = must(s, as("spec"), { type: "leaveConversation" });
    s = listen(s, "spec", L2);
    expect(voice(s, "p1").viewers).toEqual([L1, "p2", "st"]);
    for (const [actor, command] of [
      [as("st"), { type: "setPhase", time: "day" }],
      [as("st"), { type: "setCamerasOff", off: true }],
      [as("st"), { type: "setCamerasOff", off: false }],
      [as("st"), { type: "setCameraBlocked", member: "p1", blocked: true }],
      [as("st"), { type: "setCameraBlocked", member: "p1", blocked: false }],
      [as("st"), { type: "setPhase", time: "night" }],
    ] as [Actor, Command][]) {
      const next = must(s, actor, command);
      expect(listenerIds(next), command.type).toEqual(listenerIds(s));
      s = next;
    }
    s = must(s, as("st"), { type: "setPhase", time: "day" });
    expect(voice(s, "p1").viewers).toEqual([L1, L2, "p2", "p3", "st"]);
    s = prune(s);
    expect(voice(s, "p1").viewers).toEqual([L2, "p2", "p3", "st"]);
  });

  it("drops the old format on load: nobody has an id until they join voice again", () => {
    const old = structuredClone(seatedGame()) as unknown as Record<
      string,
      unknown
    >;
    old.voiceListeners = { spec: "listener:1" };
    old.nextListener = 2;
    const s = normalizeState(old as unknown as GameState);
    expect(s.voiceListeners).toEqual([]);
    expect("nextListener" in s).toBe(false);
    expect(checkInvariants(s)).toEqual([]);
  });
});

describe("voice: who hears whom", () => {
  it("in the town square, everyone hears every storyteller and player, and speakers allow the listener", () => {
    const s = listen(seatedGame(), "spec", L1);
    expect(voice(s, "st")).toMatchObject({
      identity: "st",
      canPublish: true,
      hearers: [L1, "p1", "p2", "p3"],
      hearing: ["p1", "p2", "p3"],
    });
    expect(voice(s, "spec")).toMatchObject({
      identity: L1,
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p2", "p3", "st"],
    });
  });

  it("a private conversation hears only itself; the square loses its members", () => {
    let [s] = whisper(seatedGame());
    s = listen(s, "spec", L1);
    expect(voice(s, "p1").hearers).toEqual(["p2", "st"]);
    expect(voice(s, "p1").hearing).toEqual(["p2", "st"]);
    expect(voice(s, "p3").hearers).toEqual([L1]);
    expect(voice(s, "p3").hearing).toEqual([]);
    expect(voice(s, "spec").hearing).toEqual(["p3"]);
  });

  it("an invitee hears nothing of the conversation until they accept", () => {
    let s = seatedGame();
    s = must(s, as("p1"), { type: "startConversation", with: ["p2"] });
    expect(voice(s, "p1").hearers).toEqual([]);
    expect(voice(s, "p2").hearing).toEqual(["p3", "st"]);
    expect(voice(s, "p2").hearers).not.toContain("p1");
  });

  it("a join request grants nothing; approval does", () => {
    const [first, c] = whisper(seatedGame());
    let s = must(first, as("p3"), { type: "requestToJoin", conversation: c });
    expect(voice(s, "p1").hearers).not.toContain("p3");
    s = must(s, as("p1"), {
      type: "respondToJoinRequest",
      request: s.conversations.joinRequests[0].id,
      accept: true,
    });
    expect(voice(s, "p1").hearers).toEqual(["p2", "p3", "st"]);
    expect(voice(s, "p3").hearing).toEqual(["p1", "p2", "st"]);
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
    expect(voice(s, "p3").hearing).toEqual(["p1", "p2", "st"]);
  });

  it("keeps disconnected members in the lists, so a reconnect needs no change", () => {
    const s = must(seatedGame(), SYSTEM, {
      type: "setConnected",
      member: "p2",
      connected: false,
    });
    expect(voice(s, "p1").hearers).toContain("p2");
    expect(voice(s, "p1").hearing).toContain("p2");
  });

  it("the view carries the viewer's own lists only", () => {
    let [s] = whisper(seatedGame());
    s = listen(s, "spec", L1);
    for (const id of ["st", "p1", "p2", "p3", "spec"]) {
      expect(view(s, id).voice).toEqual(voiceFor(s, id));
    }
  });
});

// ------------------------------------------------------------- properties

/**
 * Steps that reach voice: the usual random commands and guided
 * conversation steps, plus spectators joining voice (as the host does when
 * they ask for a token) and role changes to and from spectator.
 */
let counter = 0;
type Resolved = [Actor, Command] | null;
const voiceSteps: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 4 },
  { arbitrary: guidedStepArb, weight: 2 },
  {
    // every spectator without an id joins voice
    arbitrary: fc.constant((s: GameState): Resolved => {
      const who = Object.values(s.members).find(
        (m) => m.kind === "spectator" && voiceIdentity(s, m.id) === null,
      );
      return who
        ? [
            SYSTEM,
            {
              type: "assignListener",
              member: who.id,
              listener: `listener:GEN-${String(counter++).padStart(6, "0")}`,
            },
          ]
        : null;
    }),
    weight: 3,
  },
  {
    arbitrary: fc.constantFrom<Step>(
      [as("st"), { type: "requestPromotion", member: "spec" }],
      [as("st"), { type: "requestPromotion", member: "p1" }],
      [as("st"), { type: "stepDown" }],
      [as("p1"), { type: "stepDown" }],
      [as("st"), { type: "removeStoryteller", member: "p1" }],
      [as("p1"), { type: "removeStoryteller", member: "st" }],
      (s: GameState): Resolved => {
        const r = s.requests[0];
        return r
          ? [
              as(r.to),
              { type: "respondToPromotion", request: r.id, accept: true },
            ]
          : null;
      },
      [
        SYSTEM,
        {
          type: "addMember",
          member: { id: "spec2", kind: "spectator", name: "Late" },
        },
      ],
    ),
    weight: 3,
  },
  {
    // what widens or narrows who sees a camera (#161): the scope of the
    // camera lists changes without anyone moving
    arbitrary: fc.constantFrom<Step>(
      [as("st"), { type: "setPhase", time: "day" }],
      [as("st"), { type: "setPhase", time: "night" }],
      [as("st"), { type: "setCamerasOff", off: true }],
      [as("st"), { type: "setCamerasOff", off: false }],
      [as("st"), { type: "setCameraBlocked", member: "p1", blocked: true }],
      [as("st"), { type: "setCameraBlocked", member: "p1", blocked: false }],
      [as("spec"), { type: "leaveConversation" }],
      [SYSTEM, { type: "pruneListeners" }],
      (s: GameState): Resolved => {
        const c = Object.keys(s.conversations.byId)[0];
        return c
          ? [as("spec"), { type: "enterConversation", conversation: c }]
          : null;
      },
    ),
    weight: 3,
  },
  { arbitrary: fc.tuple(actorArb, commandArb), weight: 1 },
);

/** Every state along the way (accepted commands only). */
function states(steps: Step[]): GameState[] {
  let state = seatedGame();
  const out = [state];
  for (const step of steps) {
    const resolved = typeof step === "function" ? step(state) : step;
    if (!resolved) continue;
    const result = apply(state, resolved[0], resolved[1]);
    if (!result.ok) continue;
    state = result.state;
    expect(checkInvariants(state), resolved[1].type).toEqual([]);
    out.push(state);
  }
  return out;
}

/**
 * Every listener id anywhere in a viewer's view (their microphone's
 * `hearers`, their camera's `viewers`, and anything else that might ever
 * carry one), but not their own identity.
 */
const seenListeners = new WeakMap<GameState, Map<string, string[]>>();
const listenersIn = (s: GameState, viewer: string) => {
  // each state is compared with the one before and the one after: build
  // each view once
  let cache = seenListeners.get(s);
  if (!cache) seenListeners.set(s, (cache = new Map()));
  const hit = cache.get(viewer);
  if (hit) return hit;
  const own = voiceIdentity(s, viewer);
  const found = JSON.stringify(view(s, viewer)).match(
    /listener:[A-Za-z0-9_-]+/g,
  );
  const ids = [...new Set(found ?? [])].filter((id) => id !== own).sort();
  cache.set(viewer, ids);
  return ids;
};

describe("voice: properties", () => {
  it("for any command sequence, allow lists and hearing lists agree and follow locations", () => {
    fc.assert(
      fc.property(
        fc.array(voiceSteps, { maxLength: 40, size: "max" }),
        (steps) => {
          const s = states(steps).at(-1)!;
          const members = Object.keys(s.members);
          for (const a of members) {
            const va = voice(s, a);
            const aSpeaks = s.members[a].kind !== "spectator";
            expect(va.canPublish).toBe(aSpeaks);
            expect(va.hearing).not.toContain(a);
            for (const b of members) {
              if (a === b) continue;
              const vb = voice(s, b);
              const together = locationOf(s, a) === locationOf(s, b);
              // b may hear a exactly when a speaks, b has an identity, and
              // they're together (town square, private chat or public
              // room); b subscribes to a exactly when a speaks and they're
              // together
              expect(
                vb.identity !== null && va.hearers.includes(vb.identity),
              ).toBe(aSpeaks && together && vb.identity !== null);
              expect(vb.hearing.includes(a)).toBe(aSpeaks && together);
            }
          }
        },
      ),
      { numRuns: 300 },
    );
  });

  /**
   * The de-anonymisation guard, over sequences of views: a listener id
   * never appears or disappears, anywhere or in any player's allow list
   * (when that player stayed put), in an update in which a named member
   * appears or disappears. So a role change to or from spectator can't be
   * matched to a listener id by watching the lists change together.
   */
  it("listener ids never change in the same update as the named members", () => {
    let roleChanges = 0;
    fc.assert(
      fc.property(
        fc.array(voiceSteps, { maxLength: 50, size: "max" }),
        (steps) => {
          const seq = states(steps);
          for (let i = 1; i < seq.length; i++) {
            const [prev, next] = [seq[i - 1], seq[i]];
            if (named(prev) === named(next)) continue;
            roleChanges++;
            expect([...listenerIds(next)].sort()).toEqual(
              [...listenerIds(prev)].sort(),
            );
            for (const viewer of [...PLAYERS, "st"]) {
              if (!Object.hasOwn(next.members, viewer)) continue;
              if (!Object.hasOwn(prev.members, viewer)) continue;
              if (next.members[viewer].kind !== prev.members[viewer].kind)
                continue;
              if (locationOf(prev, viewer) !== locationOf(next, viewer))
                continue;
              expect(listenersIn(next, viewer)).toEqual(
                listenersIn(prev, viewer),
              );
            }
          }
        },
      ),
      { numRuns: 400 },
    );
    expect(roleChanges).toBeGreaterThan(100);
  }, 30_000);

  /**
   * Colluding observers: players (and the storyteller) in different places
   * pool what their allow lists show. If one sees a listener id vanish in
   * the same update in which another sees one appear, they can link the
   * two: the spectator who left one place is the one who arrived in the
   * other. So no update may both drop and add listener ids, in the state
   * or in the views of any observers who stayed put: their microphone's
   * allow list and their camera's (#161), whose scope changes with the
   * phase and the camera settings without anyone moving.
   */
  it("colluding observers never see one listener id vanish as another appears", () => {
    // updates that add an id while a retired one is waiting: the case
    // that must not also drop it
    let pressure = 0;
    fc.assert(
      fc.property(
        fc.array(voiceSteps, { maxLength: 60, size: "max" }),
        (steps) => {
          const seq = states(steps);
          for (let i = 1; i < seq.length; i++) {
            const [prev, next] = [seq[i - 1], seq[i]];
            const before = listenerIds(prev);
            const after = listenerIds(next);
            const dropped = [...before].filter((id) => !after.has(id));
            const added = [...after].filter((id) => !before.has(id));
            expect(dropped.length && added.length).toBeFalsy();
            const vanished = new Set<string>();
            const appeared = new Set<string>();
            for (const viewer of [...PLAYERS, "st"]) {
              if (!Object.hasOwn(next.members, viewer)) continue;
              if (!Object.hasOwn(prev.members, viewer)) continue;
              if (next.members[viewer].kind !== prev.members[viewer].kind) {
                continue;
              }
              if (locationOf(prev, viewer) !== locationOf(next, viewer)) {
                continue;
              }
              const was = new Set(listenersIn(prev, viewer));
              const now = new Set(listenersIn(next, viewer));
              for (const id of was) if (!now.has(id)) vanished.add(id);
              for (const id of now) if (!was.has(id)) appeared.add(id);
            }
            expect(
              vanished.size && appeared.size,
              `${[...vanished]} vanished as ${[...appeared]} appeared`,
            ).toBeFalsy();
            if (added.length && prev.voiceListeners.some((e) => !e.member)) {
              pressure++;
            }
          }
        },
      ),
      { numRuns: 400 },
    );
    expect(pressure).toBeGreaterThan(10);
  }, 30_000); // a view per observer per step: several seconds on CI with coverage

  it("a spectator's listener id never follows them to another place", () => {
    fc.assert(
      fc.property(
        fc.array(voiceSteps, { maxLength: 50, size: "max" }),
        (steps) => {
          const seq = states(steps);
          for (let i = 1; i < seq.length; i++) {
            const [prev, next] = [seq[i - 1], seq[i]];
            for (const e of next.voiceListeners) {
              const old = prev.voiceListeners.find((p) => p.id === e.id);
              if (old) expect(e.at).toBe(old.at);
            }
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  it("the random search does join voice, move listeners and change roles", () => {
    const seen = { assigned: 0, retired: 0, promotedListener: 0 };
    for (const steps of fc.sample(
      fc.array(voiceSteps, { maxLength: 50, size: "max" }),
      { numRuns: 200, seed: 7 },
    )) {
      const seq = states(steps);
      if (seq.some((s) => s.voiceListeners.some((e) => e.member)))
        seen.assigned++;
      if (seq.some((s) => s.voiceListeners.some((e) => e.member === null))) {
        seen.retired++;
      }
      if (seq.some((s) => s.members.spec?.kind === "storyteller")) {
        seen.promotedListener++;
      }
    }
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(10);
  });

  it("every member viewer gets lists; nobody else does", () => {
    fc.assert(
      fc.property(fc.array(stepArb, { maxLength: 30 }), (steps) => {
        const s = states(steps).at(-1)!;
        for (const id of MEMBERS) {
          expect(voiceFor(s, id) === null).toBe(!Object.hasOwn(s.members, id));
        }
      }),
      { numRuns: 100 },
    );
  });
});
