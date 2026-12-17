import type { GameState } from "./types.ts";
import { syncListeners } from "./voice.ts";

type Loose = Record<string, unknown>;
const isObject = (v: unknown): v is Loose =>
  !!v && typeof v === "object" && !Array.isArray(v);

/**
 * Bring a saved state up to the current shape: fields added to `GameState`
 * since it was saved get their `createGame()` defaults, so a game stored
 * before an engine change still loads. Returns a copy; anything already
 * present is kept as it is. Hosts call it on every state they load (the
 * server's session store, the offline grimoire's localStorage).
 */
export function normalizeState(saved: GameState): GameState {
  const state = structuredClone(saved) as unknown as Loose;
  state.gameNumber ??= 1;
  state.told ??= {};
  state.notebooks ??= {};
  state.requests ??= [];
  // conversations (step 4 of #60): nobody is in one yet
  const talk = isObject(state.conversations) ? state.conversations : {};
  state.conversations = {
    byId: isObject(talk.byId) ? talk.byId : {},
    invites: Array.isArray(talk.invites) ? talk.invites : [],
    joinRequests: Array.isArray(talk.joinRequests) ? talk.joinRequests : [],
  };
  if (!isObject(state.spectatorLocations)) state.spectatorLocations = {};
  // voice (#38): spectators saved before it get their listener ids now
  if (!isObject(state.voiceListeners)) state.voiceListeners = {};
  if (typeof state.nextListener !== "number") state.nextListener = 1;
  const pub = state.public;
  if (isObject(pub)) {
    pub.result ??= null;
    pub.claimsOpen ??= false; // co-storytellers
    pub.storytellerNotice ??= null;
    if (isObject(pub.seatsById)) {
      for (const seat of Object.values(pub.seatsById)) {
        if (isObject(seat)) seat.label ??= "";
      }
    }
  }
  syncListeners(state as unknown as GameState);
  return state as unknown as GameState;
}
