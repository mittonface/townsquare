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
 * - spectators: an opaque listener id (`listener:<n>`) that names nobody.
 *   Speakers must allow it for spectators to listen, so a player's client
 *   can see that an unnamed listener is in their conversation (accepted in
 *   ADR 0001 section 7), never who.
 *
 * Pure, like the rest of the engine.
 */
import { locationOf } from "./state.ts";
import type { GameState, MemberId, VoiceView } from "./types.ts";

/** Not a valid member id (engine/core.ts ID_PATTERN), so never one. */
export const LISTENER_PREFIX = "listener:";

/**
 * Give every spectator a listener id, and drop the ids of members who are no
 * longer spectators (or gone). A member who becomes a spectator again gets a
 * new id. Mutates `draft`; `apply` runs it after every command.
 */
export function syncListeners(draft: GameState): void {
  const ids = draft.voiceListeners;
  for (const member of Object.keys(ids)) {
    if (
      !Object.hasOwn(draft.members, member) ||
      draft.members[member].kind !== "spectator"
    ) {
      delete ids[member];
    }
  }
  for (const member of Object.values(draft.members)) {
    if (member.kind === "spectator" && !Object.hasOwn(ids, member.id)) {
      ids[member.id] = `${LISTENER_PREFIX}${draft.nextListener++}`;
    }
  }
}

/**
 * A member's identity in the session's voice room: their member id, or a
 * spectator's opaque listener id. Null for someone who isn't a member.
 */
export function voiceIdentity(
  state: GameState,
  member: MemberId,
): string | null {
  if (!Object.hasOwn(state.members, member)) return null;
  if (state.members[member].kind !== "spectator") return member;
  return Object.hasOwn(state.voiceListeners, member)
    ? state.voiceListeners[member]
    : null;
}

/**
 * What `viewer`'s voice client needs: its identity, whether it may speak,
 * who may hear it and whom it should hear. Everyone in the same place (the
 * town square, or the same private conversation) hears every storyteller
 * and player there; spectators are heard by nobody. Null for a viewer who
 * isn't a member.
 *
 * A player's lists name only storytellers and players (whom their view
 * already lists) and the listener ids of spectators in the same place.
 */
export function voiceFor(
  state: GameState,
  viewer: MemberId | null,
): VoiceView | null {
  if (viewer === null) return null;
  const identity = voiceIdentity(state, viewer);
  if (identity === null) return null;
  const me = state.members[viewer];
  const here = locationOf(state, viewer);
  const together = Object.values(state.members).filter(
    (m) => m.id !== viewer && locationOf(state, m.id) === here,
  );
  const canPublish = me.kind !== "spectator";
  const hearers = canPublish
    ? together
        .map((m) => voiceIdentity(state, m.id))
        .filter((id): id is string => id !== null)
        .sort()
    : [];
  const hearing = together
    .filter((m) => m.kind !== "spectator")
    .map((m) => m.id)
    .sort();
  return { identity, canPublish, hearers, hearing };
}
