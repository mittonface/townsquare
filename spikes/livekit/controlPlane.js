// The spike's voice control plane (ADR 0001 section 6, #38). PROTOTYPE, kept
// here for the spike scripts; the server's voice module is server/voice/ and
// the allow lists come from engine/voice.ts. Originally from
// the LiveKit spike (spikes/livekit/RESULTS.md): not wired into the server yet.
//
// One LiveKit room per session. ADR 0001 planned tokens with
// canSubscribe: false and the server subscribing listeners with
// RoomService.UpdateSubscriptions. The spike showed LiveKit refuses every
// subscription, the server's included, for a participant without
// canSubscribe (spikes/livekit/RESULTS.md, Q1). So this prototype follows
// the spike's recommendation instead:
//
// - Tokens have canSubscribe: true.
// - Privacy is enforced by the *publisher's* track permissions: the control
//   plane tells each client who may hear it (allowLists()), and the client
//   calls setTrackSubscriptionPermissions(false, those identities). The SFU
//   refuses any other subscriber, modified client or not.
// - Clients connect with autoSubscribe: true, so the allow lists alone
//   decide who hears whom (p50 171 ms per move in the spike).
// - applySubscriptions() (UpdateSubscriptions) is optional. Driving honest
//   clients' subscriptions from the server (autoSubscribe: false) also
//   works, but the publisher's permission change is asynchronous, so the
//   server's subscribe sometimes lands first and LiveKit retries it ~200 ms
//   later (p95 401 ms vs 177 ms). Its use is as a backstop: unsubscribing a
//   listener at once while a slow publisher's client catches up.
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
 * The grant for each kind of member. Subscribing is allowed (LiveKit needs
 * it even for server-made subscriptions); publishers' track permissions
 * decide who can actually hear whom. Nobody can send data or change their
 * own metadata: the control plane owns both. Spectators can't publish and are
 * hidden from everyone else.
 *
 * @param {VoiceKind} kind
 * @param {string} room
 */
function grantFor(kind, room) {
  const base = {
    room,
    roomJoin: true,
    canSubscribe: true,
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
 * Invert "who hears whom" into what each publisher's client must allow:
 * speaker -> the identities allowed to subscribe to its tracks (sorted).
 * Everyone in `hearing` gets a list, empty if nobody may hear them, so a
 * client can always be told to deny everyone else.
 * @param {Map<string, Iterable<string>> | Record<string, Iterable<string>>} hearing
 *   listener -> speakers
 * @returns {Map<string, string[]>}
 */
function allowLists(hearing) {
  const entries =
    hearing instanceof Map ? [...hearing] : Object.entries(hearing);
  const lists = new Map();
  const listFor = (id) => {
    if (!lists.has(id)) lists.set(id, new Set());
    return lists.get(id);
  };
  for (const [listener, speakers] of entries) {
    listFor(listener);
    for (const speaker of speakers) {
      if (speaker !== listener) listFor(speaker).add(listener);
    }
  }
  return new Map([...lists].map(([id, set]) => [id, [...set].sort()]));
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
   * LiveKit only completes a subscription when the listener's token has
   * canSubscribe and the publisher allows the listener; until then it keeps
   * the subscription pending and retries (about 200 ms later in the spike).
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
  allowLists,
  createVoice,
  diffSubscriptions,
  grantFor,
  hearingFromConversations,
};
