/**
 * Voice (ADR 0001 sections 6 and 7, #38): who hears whom, from conversations.
 *
 * There is one LiveKit room per session. Privacy is enforced by each
 * *speaker's* track permissions: every client is told who may hear it (its
 * allow list, `hearers`) and calls `setTrackSubscriptionPermissions` with
 * exactly those identities; the SFU refuses everyone else. Each client is
 * also told whom it should be hearing (`hearing`), and subscribes to those
 * tracks only.
 *
 * Identities in the room:
 * - storytellers and players: their member id, which every view already
 *   holds;
 * - spectators: an opaque listener id (`listener:<random>`, chosen by the
 *   host) that names nobody. Speakers must allow it for spectators to
 *   listen, so a player's client can see that an unnamed listener is in
 *   their conversation (accepted in ADR 0001 section 7), never who.
 *
 * Listener ids must not be linkable to a named member (ADR 0001 section 7):
 * - A spectator has none until they join voice (`assignListener`, which
 *   the host issues when they ask for a token), so becoming a spectator
 *   never makes one appear.
 * - Every move gives them a new one: the old id is retired where it was,
 *   and they ask for a new one, so an id can't be followed between places.
 * - A retired id (moved, removed, or no longer a spectator) stays where it
 *   was, owned by nobody, until the host sends `pruneListeners` (a system
 *   command on a timer, #161), which drops every retired id and changes
 *   nothing else. So ids only ever appear in one update and vanish in
 *   another: a promoted spectator's id never vanishes in the update that
 *   names them, a moved spectator's old id never vanishes in the update
 *   that gives them a new one, and no change in who may see a camera
 *   (phase, camera settings) can line a vanishing id up with an appearing
 *   one in observers' lists.
 *
 * Cameras (#129) aren't scoped like microphones:
 * - By day everyone in the game may see every camera that is on, wherever
 *   they are: `viewers` is every storyteller and player and every listener
 *   id (owned or retired, so ids still only appear or vanish as described
 *   above), and `seeing` is every other camera allowed.
 * - At night all video stops, except that the members of a private
 *   conversation with a storyteller see each other (and the spectators
 *   listening there watch). Nobody else may publish a camera at all, so the
 *   server takes the camera out of their LiveKit grant.
 * - Spectators never publish one; the storytellers can turn cameras off for
 *   everyone or for one player (engine/slices/cameras.ts).
 *
 * Pure, like the rest of the engine.
 */
import { locationOf } from "./state.ts";
import type { GameState, MemberId, PlaceId, VoiceView } from "./types.ts";

/** Not a valid member id (engine/core.ts ID_PATTERN), so never one. */
export const LISTENER_PREFIX = "listener:";

/** A well-formed listener id: the prefix and 8 to 64 id characters. */
export const LISTENER_PATTERN = /^listener:[A-Za-z0-9_-]{8,64}$/;

/**
 * Keep listener ids in step with the command just applied to `draft`: ids
 * of members who moved, left or stopped being spectators are retired (owner
 * null, kept where they were). Never drops an id: only `pruneListeners`
 * does (`pruneRetired`), in an update of its own. Mutates `draft`; `apply`
 * runs it after every command.
 */
export function syncListeners(draft: GameState): void {
  draft.voiceListeners = draft.voiceListeners.map((entry) => {
    const member = entry.member;
    if (member === null) return entry;
    const stillHere =
      Object.hasOwn(draft.members, member) &&
      draft.members[member].kind === "spectator" &&
      locationOf(draft, member) === entry.at;
    return stillHere ? entry : { ...entry, member: null };
  });
}

/**
 * Drop every retired listener id (`pruneListeners`). False if there were
 * none, so the host's timer changes nothing then.
 */
export function pruneRetired(draft: GameState): boolean {
  const kept = draft.voiceListeners.filter((e) => e.member !== null);
  if (kept.length === draft.voiceListeners.length) return false;
  draft.voiceListeners = kept;
  return true;
}

const entryOf = (state: GameState, member: MemberId) =>
  state.voiceListeners.find((e) => e.member === member);

/**
 * A member's identity in the session's voice room: their member id, or a
 * spectator's listener id (null until they join voice, and again after
 * each move). Null for someone who isn't a member.
 */
export function voiceIdentity(
  state: GameState,
  member: MemberId,
): string | null {
  if (!Object.hasOwn(state.members, member)) return null;
  if (state.members[member].kind !== "spectator") return member;
  return entryOf(state, member)?.id ?? null;
}

const isNight = (state: GameState) => state.public.phase.time === "night";

/**
 * Is `member` (a speaker, or a spectator listening) in a private
 * conversation with a storyteller in it?
 */
function inStorytellerConversation(
  state: GameState,
  member: MemberId,
): boolean {
  const here = locationOf(state, member);
  if (here === null || !Object.hasOwn(state.conversations.byId, here)) {
    return false;
  }
  return state.conversations.byId[here].members.some(
    (m) =>
      Object.hasOwn(state.members, m) &&
      state.members[m].kind === "storyteller",
  );
}

/**
 * May `member` publish their camera now? Storytellers and players only,
 * while cameras are on for the game and for them, and at night only inside a
 * conversation with a storyteller. The server grants LiveKit's camera source
 * exactly when this holds (server/v2.js), so nobody else can be seen.
 */
export function mayPublishCamera(state: GameState, member: MemberId): boolean {
  if (!Object.hasOwn(state.members, member)) return false;
  if (state.members[member].kind === "spectator") return false;
  const { off, blocked } = state.public.cameras;
  if (off || blocked.includes(member)) return false;
  return !isNight(state) || inStorytellerConversation(state, member);
}

/**
 * Per-member facts voiceFor asks of every member for every viewer: where
 * they are, whether they're with a storyteller, whether they may publish a
 * camera. Worked out once per state (#158), not once per member per viewer,
 * which made a broadcast's views quadratic. Only for finished states: a
 * view's (the engine never changes a state once it has been viewed; apply
 * works on a copy).
 */
interface Facts {
  place(member: MemberId): PlaceId | null;
  camera(member: MemberId): boolean;
  /**
   * Do `a` and `b` see each other's cameras (if on)? By day, everyone
   * does; at night, only two people in the same storyteller conversation.
   */
  shareVideo(a: MemberId, b: MemberId): boolean;
}

const factsByState = new WeakMap<GameState, Facts>();

function factsOf(state: GameState): Facts {
  const known = factsByState.get(state);
  if (known) return known;
  const places = new Map<MemberId, PlaceId | null>();
  const withStoryteller = new Map<MemberId, boolean>();
  const cameras = new Map<MemberId, boolean>();
  const remember = <T>(map: Map<MemberId, T>, member: MemberId, f: () => T) => {
    if (!map.has(member)) map.set(member, f());
    return map.get(member) as T;
  };
  const place = (member: MemberId) =>
    remember(places, member, () => locationOf(state, member));
  const storytellerConversation = (member: MemberId) =>
    remember(withStoryteller, member, () =>
      inStorytellerConversation(state, member),
    );
  const night = isNight(state);
  const facts: Facts = {
    place,
    camera: (member) =>
      remember(cameras, member, () => mayPublishCamera(state, member)),
    shareVideo: (a, b) =>
      !night || (storytellerConversation(a) && place(a) === place(b)),
  };
  factsByState.set(state, facts);
  return facts;
}

/**
 * What `viewer`'s voice client needs: its identity (null for a spectator
 * who must ask for one), whether it may speak, who may hear it and whom it
 * should hear. Everyone in the same place (the town square, a private
 * conversation or a public room) hears every storyteller and player there,
 * and is heard by the listener ids there; spectators are heard by nobody.
 * Null for a viewer who isn't a member. The same for the camera: whether it
 * may publish one, who may watch it and whose cameras it watches.
 *
 * A player's lists name only people their view already lists, plus listener
 * ids: in `hearers` those in the same place, in `viewers` (by day) any.
 */
export function voiceFor(
  state: GameState,
  viewer: MemberId | null,
): VoiceView | null {
  if (viewer === null || !Object.hasOwn(state.members, viewer)) return null;
  const me = state.members[viewer];
  const facts = factsOf(state);
  const here = facts.place(viewer);
  const speakers = Object.values(state.members)
    .filter(
      (m) =>
        m.id !== viewer && m.kind !== "spectator" && facts.place(m.id) === here,
    )
    .map((m) => m.id);
  const canPublish = me.kind !== "spectator";
  const identity = voiceIdentity(state, viewer);
  const listeners = state.voiceListeners
    .filter((e) => e.at === here && e.id !== identity)
    .map((e) => e.id);
  // cameras (#129): not scoped by place by day, only the storyteller
  // conversation at night
  const canPublishVideo = facts.camera(viewer);
  const night = isNight(state);
  const viewers = canPublishVideo
    ? [
        ...Object.values(state.members)
          .filter(
            (m) =>
              m.id !== viewer &&
              m.kind !== "spectator" &&
              facts.shareVideo(viewer, m.id),
          )
          .map((m) => m.id),
        ...state.voiceListeners
          .filter((e) => !night || e.at === here)
          .map((e) => e.id),
      ].sort()
    : [];
  const seeing = Object.values(state.members)
    .filter(
      (m) =>
        m.id !== viewer && facts.camera(m.id) && facts.shareVideo(viewer, m.id),
    )
    .map((m) => m.id)
    .sort();
  return {
    identity,
    canPublish,
    hearers: canPublish ? [...speakers, ...listeners].sort() : [],
    hearing: [...speakers].sort(),
    canPublishVideo,
    viewers,
    seeing,
  };
}
