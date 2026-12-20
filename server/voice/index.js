// Voice (ADR 0001 section 6, #38): LiveKit access tokens for the members of
// a live session, and removing someone from the voice room.
//
// One LiveKit room per session, named after it. Privacy is enforced by each
// speaker's own track permissions (the allow list in their view, from
// engine/voice.ts): LiveKit refuses any subscriber a speaker didn't allow.
// The server only decides who gets into the room and what they may do there:
//
// - storytellers and players: publish their microphone, and their camera
//   while engine/voice.ts says they may (mayPublishCamera, #129): the
//   camera source is granted or taken away as the game changes
//   (setCameraAllowed), which also ends a camera already published;
// - spectators: hidden from everyone else in the room, can't publish, and
//   join under an opaque listener id, never their account.
//
// Everyone may subscribe (LiveKit refuses every subscription, even the
// server's, without canSubscribe: spikes/livekit/RESULTS.md, Q1). Nobody
// may send data or change their own metadata.
//
// Voice is optional: without LIVEKIT_URL, LIVEKIT_API_KEY and
// LIVEKIT_API_SECRET the server mints nothing and clients hide voice.
const {
  AccessToken,
  RoomServiceClient,
  TrackSource,
  WebhookReceiver,
} = require("livekit-server-sdk");

/**
 * Token lifetime. A token only matters for (re)joining: LiveKit hands a
 * connected client refresh tokens of its own (10 minutes each), so a short
 * TTL can't revoke anyone: removeParticipant() does that
 * (server/hub/voiceEnforcer.js calls it on role changes, sign-out and
 * disconnects). Short anyway, so a token that leaks is soon useless for
 * joining.
 */
const TOKEN_TTL_SECONDS = 5 * 60;

/**
 * The voice settings from the environment, or null when voice is off.
 * LIVEKIT_URL is the ws(s):// address browsers connect to; the server's
 * API calls go to the same host over http(s). Setting only some of the
 * three variables is a mistake, so it throws.
 *
 * @param {Record<string, string | undefined>} env
 * @returns {{url: string, apiKey: string, apiSecret: string} | null}
 */
function voiceConfig(env) {
  const url = env.LIVEKIT_URL || "";
  const apiKey = env.LIVEKIT_API_KEY || "";
  const apiSecret = env.LIVEKIT_API_SECRET || "";
  const set = [url, apiKey, apiSecret].filter(Boolean).length;
  if (set === 0) return null;
  if (set < 3) {
    throw new Error(
      "LIVEKIT_URL, LIVEKIT_API_KEY and LIVEKIT_API_SECRET must be set together (or none, for no voice)",
    );
  }
  if (!/^wss?:\/\//i.test(url)) {
    throw new Error(`LIVEKIT_URL must be a ws:// or wss:// URL, got "${url}"`);
  }
  return { url, apiKey, apiSecret };
}

/** "wss://lk.example.com" -> "https://lk.example.com", for the API. */
const apiUrl = (url) => url.replace(/^ws/i, "http");

/** What a speaker may publish: the microphone, and the camera if allowed. */
const sourcesFor = (canPublishVideo) =>
  canPublishVideo
    ? [TrackSource.MICROPHONE, TrackSource.CAMERA]
    : [TrackSource.MICROPHONE];

/**
 * The grant for a member of `room`.
 * @param {{room: string, canPublish: boolean, canPublishVideo?: boolean}} options
 */
function grantFor({ room, canPublish, canPublishVideo = false }) {
  const base = {
    room,
    roomJoin: true,
    canSubscribe: true,
    canPublishData: false,
    canUpdateOwnMetadata: false,
  };
  return canPublish
    ? {
        ...base,
        canPublish: true,
        canPublishSources: sourcesFor(canPublishVideo),
      }
    : { ...base, canPublish: false, hidden: true };
}

/**
 * A speaker's whole permission in the room, for updateParticipant: LiveKit
 * replaces the permission, so every field is given, the same as the token's
 * grant (grantFor).
 */
const speakerPermission = (canPublishVideo) => ({
  canSubscribe: true,
  canPublish: true,
  canPublishData: false,
  canUpdateMetadata: false,
  hidden: false,
  canPublishSources: sourcesFor(canPublishVideo),
});

/** Is `source` (a webhook's or ParticipantInfo's TrackSource) the camera? */
const isCamera = (source) =>
  source === TrackSource.CAMERA || source === "CAMERA";

/**
 * @param {object} options
 * @param {string} options.url the ws(s):// URL clients connect to
 * @param {string} options.apiKey
 * @param {string} options.apiSecret
 * @param {Pick<RoomServiceClient, "removeParticipant" | "listParticipants" | "listRooms" | "updateParticipant" | "deleteRoom">} [options.roomService]
 *   injected in tests
 * @param {number} [options.ttlSeconds]
 */
function createVoice({
  url,
  apiKey,
  apiSecret,
  roomService,
  ttlSeconds = TOKEN_TTL_SECONDS,
}) {
  const rooms =
    roomService ?? new RoomServiceClient(apiUrl(url), apiKey, apiSecret);
  const webhooks = new WebhookReceiver(apiKey, apiSecret);
  const notFound = (error) =>
    error?.status === 404 || error?.code === "not_found";

  return {
    /** Where clients connect. */
    url,

    /**
     * A token to join `room` as `identity`. No display name: clients name
     * speakers from their own view, and listeners have none.
     * @param {{room: string, identity: string, canPublish: boolean, canPublishVideo?: boolean}} member
     * @returns {Promise<string>} the JWT
     */
    mintToken({ room, identity, canPublish, canPublishVideo = false }) {
      const token = new AccessToken(apiKey, apiSecret, {
        identity,
        ttl: ttlSeconds,
      });
      token.addGrant(grantFor({ room, canPublish, canPublishVideo }));
      return token.toJwt();
    },

    /**
     * Grant or take away a speaker's camera (#129). Taking it away makes
     * LiveKit unpublish a camera they already publish, and refuse it until
     * it's granted again; their microphone is untouched. Resolves false if
     * they aren't in the room.
     * @param {string} room
     * @param {string} identity a storyteller's or player's
     * @param {boolean} allowed
     */
    async setCameraAllowed(room, identity, allowed) {
      try {
        await rooms.updateParticipant(room, identity, {
          permission: speakerPermission(allowed),
        });
        return true;
      } catch (error) {
        if (notFound(error)) return false;
        throw error;
      }
    },

    /**
     * Disconnect `identity` from `room`, e.g. when they leave the game or
     * their role changes (their client rejoins with a new token). Resolves
     * false if they weren't connected.
     */
    async removeParticipant(room, identity) {
      try {
        await rooms.removeParticipant(room, identity);
        return true;
      } catch (error) {
        // not in the room (or the room doesn't exist): nothing to do
        if (notFound(error)) return false;
        throw error;
      }
    },

    /**
     * Delete `room`, disconnecting everyone still in it: its session
     * closed (#145). Resolves false if it didn't exist.
     */
    async deleteRoom(room) {
      try {
        await rooms.deleteRoom(room);
        return true;
      } catch (error) {
        if (notFound(error)) return false;
        throw error;
      }
    },

    /** The names of the rooms that exist now. */
    async listRooms() {
      return (await rooms.listRooms()).map((r) => r.name);
    },

    /**
     * Who is in `room` now, hidden participants included: whether each may
     * publish a camera, and whether they do.
     */
    async listParticipants(room) {
      try {
        return (await rooms.listParticipants(room)).map((p) => ({
          identity: p.identity,
          cameraAllowed: (p.permission?.canPublishSources ?? []).some(isCamera),
          camera: (p.tracks ?? []).some((t) => isCamera(t.source)),
        }));
      } catch (error) {
        if (notFound(error)) return [];
        throw error;
      }
    },

    /**
     * A webhook from LiveKit, checked against our API key and secret (the
     * Authorization header signs the body's hash). Rejects anything not
     * signed by our LiveKit.
     * @param {string} body the raw request body
     * @param {string | undefined} authorization the Authorization header
     */
    receiveWebhook(body, authorization) {
      if (!authorization) {
        return Promise.reject(new Error("unsigned webhook"));
      }
      return webhooks.receive(body, authorization);
    },
  };
}

module.exports = {
  TOKEN_TTL_SECONDS,
  apiUrl,
  createVoice,
  grantFor,
  isCamera,
  voiceConfig,
};
