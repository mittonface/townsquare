// Voice control plane for LiveKit (ADR 0001 section 6, #38). PROTOTYPE from
// the LiveKit spike (spikes/livekit/RESULTS.md): not wired into the server yet.
//
// One LiveKit room per session. Every token is minted with
// canSubscribe: false, so no client can choose what it hears; the server
// subscribes each listener to exactly the audio tracks it should hear with
// RoomService.UpdateSubscriptions (room admin).
//
// Subscriptions are tracked per participant *sid* and track *sid*, not per
// identity: a reconnect creates a new participant sid with no subscriptions
// and republishes with new track sids, so it shows up as "nothing applied
// yet" and the next applySubscriptions() subscribes it again.
const {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  TrackType,
} = require("livekit-server-sdk");

/** @typedef {"player" | "storyteller" | "spectator"} VoiceKind */

/** Token lifetime. The token only matters when (re)joining the room. */
const TOKEN_TTL = "6h";

/**
 * The grant for each kind of member. Nobody can subscribe on their own, and
 * nobody can send data or change their own metadata: the control plane owns
 * both. Spectators can't publish and are hidden from everyone else.
 *
 * @param {VoiceKind} kind
 * @param {string} room
 */
function grantFor(kind, room) {
  const base = {
    room,
    roomJoin: true,
    canSubscribe: false,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  };
  switch (kind) {
    case "player":
    case "storyteller":
      return {
        ...base,
        canPublish: true,
        canPublishSources: [TrackSource.MICROPHONE],
      };
    case "spectator":
      return { ...base, canPublish: false, hidden: true };
    default:
      throw new Error(`unknown voice kind: ${kind}`);
  }
}

/**
 * Which audio track sids each present participant publishes.
 * @param {Array<{identity: string, sid: string, tracks?: Array<{sid: string, type: number}>}>} participants
 * @returns {Map<string, string[]>} identity -> audio track sids
 */
function audioTracksByIdentity(participants) {
  const tracks = new Map();
  for (const p of participants) {
    tracks.set(
      p.identity,
      (p.tracks ?? [])
        .filter((t) => t.type === TrackType.AUDIO)
        .map((t) => t.sid),
    );
  }
  return tracks;
}

/**
 * The UpdateSubscriptions calls that take the room from `applied` to
 * `desired`. Pure: no I/O, no mutation.
 *
 * - `desired` maps listener identity -> speaker identities they should hear.
 *   Missing listeners hear nobody. A listener never hears themself.
 * - `applied` maps listener participant sid -> track sids the server has
 *   subscribed them to.
 * - Listeners or speakers that aren't in the room are skipped; tracks that no
 *   longer exist are forgotten without a call.
 *
 * @param {Array<{identity: string, sid: string, tracks?: Array<{sid: string, type: number}>}>} participants
 * @param {Map<string, Iterable<string>> | Record<string, Iterable<string>>} desired
 * @param {Map<string, Set<string>>} applied
 * @returns {{calls: Array<{identity: string, sid: string, trackSids: string[], subscribe: boolean}>,
 *   next: Map<string, Set<string>>}} the calls, and the applied state after them
 */
function diffSubscriptions(participants, desired, applied) {
  const want =
    desired instanceof Map ? desired : new Map(Object.entries(desired));
  const tracks = audioTracksByIdentity(participants);
  const calls = [];
  const next = new Map();
  for (const listener of participants) {
    const target = new Set();
    for (const speaker of want.get(listener.identity) ?? []) {
      if (speaker === listener.identity) continue;
      for (const sid of tracks.get(speaker) ?? []) target.add(sid);
    }
    const live = new Set(
      [...(applied.get(listener.sid) ?? [])].filter((sid) =>
        [...tracks.values()].some((list) => list.includes(sid)),
      ),
    );
    const add = [...target].filter((sid) => !live.has(sid)).sort();
    const remove = [...live].filter((sid) => !target.has(sid)).sort();
    if (add.length)
      calls.push({
        identity: listener.identity,
        sid: listener.sid,
        trackSids: add,
        subscribe: true,
      });
    if (remove.length)
      calls.push({
        identity: listener.identity,
        sid: listener.sid,
        trackSids: remove,
        subscribe: false,
      });
    if (target.size) next.set(listener.sid, target);
  }
  return { calls, next };
}

/**
 * Turn conversations into "who hears whom": everyone hears everyone else in
 * the same conversation (ADR 0001 location model).
 * @param {Record<string, string[]>} conversations conversation -> identities
 * @returns {Map<string, Set<string>>} listener -> speakers
 */
function hearingFromConversations(conversations) {
  const hearing = new Map();
  for (const members of Object.values(conversations)) {
    for (const listener of members) {
      hearing.set(listener, new Set(members.filter((m) => m !== listener)));
    }
  }
  return hearing;
}

/**
 * @param {object} options
 * @param {string} options.url LiveKit server URL (http(s) for the API)
 * @param {string} options.apiKey
 * @param {string} options.apiSecret
 * @param {Pick<RoomServiceClient, "listParticipants" | "updateSubscriptions">} [options.roomService]
 *   injected in tests
 */
function createVoice({ url, apiKey, apiSecret, roomService }) {
  const rooms = roomService ?? new RoomServiceClient(url, apiKey, apiSecret);
  /** room -> listener sid -> subscribed track sids */
  const appliedByRoom = new Map();

  /**
   * @param {{room: string, identity: string, name?: string, kind: VoiceKind}} member
   * @returns {Promise<string>} the JWT
   */
  async function mintToken({ room, identity, name, kind }) {
    const token = new AccessToken(apiKey, apiSecret, {
      identity,
      name,
      ttl: TOKEN_TTL,
    });
    token.addGrant(grantFor(kind, room));
    return token.toJwt();
  }

  /**
   * Make the room's subscriptions match `desired` (listener identity ->
   * speaker identities). Reads the room's participants and tracks, then
   * sends only the changes. Calls run in parallel; if one fails, the
   * applied state keeps what is known to have succeeded and the error is
   * thrown, so the next call retries the rest.
   *
   * @param {string} room
   * @param {Map<string, Iterable<string>> | Record<string, Iterable<string>>} desired
   * @returns {Promise<Array<{identity: string, trackSids: string[], subscribe: boolean}>>} the calls made
   */
  async function applySubscriptions(room, desired) {
    const participants = await rooms.listParticipants(room);
    const applied = appliedByRoom.get(room) ?? new Map();
    const { calls, next } = diffSubscriptions(participants, desired, applied);
    const results = await Promise.allSettled(
      calls.map((c) =>
        rooms.updateSubscriptions(room, c.identity, c.trackSids, c.subscribe),
      ),
    );
    const failed = results.findIndex((r) => r.status === "rejected");
    if (failed === -1) {
      appliedByRoom.set(room, next);
    } else {
      // Keep the old state for listeners whose call failed; take the new
      // state for the rest. Their next diff resends the failed change.
      const failedSids = new Set(
        calls
          .filter((_, i) => results[i].status === "rejected")
          .map((c) => c.sid),
      );
      const merged = new Map(next);
      for (const sid of failedSids) {
        if (applied.has(sid)) merged.set(sid, applied.get(sid));
        else merged.delete(sid);
      }
      appliedByRoom.set(room, merged);
      throw results[failed].reason;
    }
    return calls.map(({ identity, trackSids, subscribe }) => ({
      identity,
      trackSids,
      subscribe,
    }));
  }

  /** Forget a room (when its session ends). */
  function forgetRoom(room) {
    appliedByRoom.delete(room);
  }

  return { mintToken, applySubscriptions, forgetRoom, roomService: rooms };
}

module.exports = {
  createVoice,
  diffSubscriptions,
  grantFor,
  hearingFromConversations,
};
