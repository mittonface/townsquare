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
 *   was, owned by nobody, until an update in which no named member appears
 *   or disappears and no listener id is added. So a promoted spectator's
 *   id never vanishes in the update that names them, and a moved
 *   spectator's old id never vanishes in the update that gives them a new
 *   one. An update either adds ids or drops them, never both.
 *
 * Pure, like the rest of the engine.
 */
import { isRoom } from "./slices/conversations.ts";
import { locationOf } from "./state.ts";
import type {
  GameState,
  MemberId,
  PlaceId,
  VoiceListener,
  VoiceView,
} from "./types.ts";

/** Not a valid member id (engine/core.ts ID_PATTERN), so never one. */
export const LISTENER_PREFIX = "listener:";

/** A well-formed listener id: the prefix and 8 to 64 id characters. */
export const LISTENER_PATTERN = /^listener:[A-Za-z0-9_-]{8,64}$/;

/** Storytellers and players: the members everyone can name. */
const named = (state: GameState) =>
  Object.values(state.members)
    .filter((m) => m.kind !== "spectator")
    .map((m) => m.id)
    .sort()
    .join(",");

/**
 * Keep listener ids in step with the command just applied to `draft`
 * (`before` is the state it was applied to). Ids of members who moved, left
 * or stopped being spectators are retired (owner null, kept where they
 * were). Retired ids from earlier updates are dropped, but only in a
 * *quiet* update: one that names nobody new, drops nobody named and adds no
 * listener id. Otherwise an id vanishing could be matched with what
 * appeared in the same update: a named member, or the new id a spectator
 * got after moving (seen by an observer in the other place). Mutates
 * `draft`; `apply` runs it after every command.
 */
export function syncListeners(draft: GameState, before: GameState): void {
  const had = new Set(before.voiceListeners.map((e) => e.id));
  const added = draft.voiceListeners.some((e) => !had.has(e.id));
  const quiet = !added && named(draft) === named(before);
  const kept: VoiceListener[] = [];
  for (const entry of draft.voiceListeners) {
    // retired before this command: gone once nothing named changes
    if (entry.member === null) {
      if (!quiet) kept.push(entry);
      continue;
    }
    const member = entry.member;
    const stillHere =
      Object.hasOwn(draft.members, member) &&
      draft.members[member].kind === "spectator" &&
      locationOf(draft, member) === entry.at;
    kept.push(stillHere ? entry : { ...entry, member: null });
  }
  draft.voiceListeners = kept;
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

/**
 * Where everyone but storytellers sees `member` (null: the town square): a
 * storyteller in a public room is, to them, in the town square.
 */
export function seenAt(state: GameState, member: MemberId): PlaceId | null {
  const at = locationOf(state, member);
  return isRoom(at) && state.members[member]?.kind === "storyteller"
    ? null
    : at;
}

/**
 * What `viewer`'s voice client needs: its identity (null for a spectator
 * who must ask for one), whether it may speak, who may hear it and whom it
 * should hear. Spectators are heard by nobody. Otherwise everyone in the
 * same place (the town square, a private conversation or a public room)
 * hears every storyteller and player there, and is heard by the listener
 * ids there. Null for a viewer who isn't a member.
 *
 * Public rooms (#125) hide the spectators and storytellers in them from
 * players, so the lists must not give them away either:
 * - A storyteller in a room hears its players but isn't heard there: they
 *   are heard in the town square, where everyone else still sees them. So
 *   the square's lists are the same whether they are in the square or in
 *   any room.
 * - Players in a room allow every storyteller, wherever they are, so their
 *   allow list never says whether one is listening.
 *
 * A player's lists name only people their view already lists, plus the
 * listener ids in the same place.
 */
export function voiceFor(
  state: GameState,
  viewer: MemberId | null,
): VoiceView | null {
  if (viewer === null || !Object.hasOwn(state.members, viewer)) return null;
  const me = state.members[viewer];
  const here = locationOf(state, viewer);
  // a storyteller listening in on a public room
  const lurking = me.kind === "storyteller" && isRoom(here);
  const others = Object.values(state.members).filter(
    (m) => m.id !== viewer && m.kind !== "spectator",
  );
  const ids = (list: { id: MemberId }[]) => list.map((m) => m.id);
  const hearing = ids(
    others.filter((m) =>
      lurking ? locationOf(state, m.id) === here : seenAt(state, m.id) === here,
    ),
  ).sort();

  const canPublish = me.kind !== "spectator";
  const identity = voiceIdentity(state, viewer);
  if (!canPublish) return { identity, canPublish, hearers: [], hearing };
  // where the others hear the viewer
  const heardAt = lurking ? null : here;
  const hearers = new Set([
    ...ids(others.filter((m) => seenAt(state, m.id) === heardAt)),
    ...state.voiceListeners.filter((e) => e.at === heardAt).map((e) => e.id),
    ...(isRoom(heardAt)
      ? ids(others.filter((m) => m.kind === "storyteller"))
      : []),
  ]);
  if (identity) hearers.delete(identity);
  return { identity, canPublish, hearers: [...hearers].sort(), hearing };
}
