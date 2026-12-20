import type { GameState } from "./types.ts";
import { emptyWraith } from "./wraith.ts";
import { isObject } from "./validate.ts";

type Loose = Record<string, unknown>;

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
  // the Grimoire shown to a player (#353): nobody is looking at it
  if (!isObject(state.shownGrimoires)) state.shownGrimoires = {};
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
  // public rooms (#125): nobody is in one yet
  if (!isObject(state.roomOccupants)) state.roomOccupants = {};
  // voice (#38): nobody has a listener id yet (or the old format: start over)
  if (!Array.isArray(state.voiceListeners)) state.voiceListeners = [];
  delete state.nextListener;
  // text chat (#112): no messages yet
  if (!isObject(state.chat)) state.chat = {};
  // roshambo (#352): none under way
  if (!isObject(state.roshamboChoices)) state.roshamboChoices = {};
  // night wakes (#389): nobody woken yet
  if (!Array.isArray(state.wakes)) state.wakes = [];
  // the Wraith (#354): eyes closed, the catch chance a game starts with
  if (!isObject(state.wraith)) state.wraith = emptyWraith();
  else {
    // the Wraith in voice (#395): a game saved before it plays on screen
    const fresh = emptyWraith() as unknown as Loose;
    const wraith = state.wraith as Loose;
    for (const key of ["style", "listening", "checks", "pulled"]) {
      if (!Object.hasOwn(wraith, key)) wraith[key] = fresh[key];
    }
  }
  const grimoire = state.grimoire;
  if (isObject(grimoire)) {
    // hidden character rules (#356): settleCharacterRules fills them in on
    // the next command; no secret vote has spent a token yet
    if (!isObject(grimoire.characterRules)) grimoire.characterRules = {};
    if (!Array.isArray(grimoire.secretGhostVotes)) {
      grimoire.secretGhostVotes = [];
    }
  }
  const pub = state.public;
  if (isObject(pub)) {
    pub.result ??= null;
    // roles revealed one by one (#242): none yet, unless the whole grimoire
    // was (settleReveals fills it in on the next command)
    if (!isObject(pub.revealedRoles)) pub.revealedRoles = {};
    pub.timer ??= null; // #245
    pub.pick ??= null; // #355
    if (!Array.isArray(pub.picksRun)) pub.picksRun = [];
    pub.ugHat ??= null; // the God of Ug's hat (#359): nobody wears it
    // the Banshee (#351): none killed by the Demon yet
    if (!Array.isArray(pub.bansheeKilled)) pub.bansheeKilled = [];
    pub.bansheeAnnounced ??= null;
    pub.claimsOpen ??= false; // co-storytellers
    pub.storytellerNotice ??= null;
    pub.ghostVotesRestored ??= null; // #357
    // neighbour envelopes (#333): none yet
    if (!Array.isArray(pub.whispers)) pub.whispers = [];
    pub.roshambo ??= null; // #352
    pub.sandbox ??= false; // bot sandbox (#248): saved games are normal ones
    // camera switches (#129): cameras on, nobody's turned off
    if (!isObject(pub.cameras)) pub.cameras = { off: false, blocked: [] };
    // character rules (#349): settleCharacterRules fills them in on the next command
    if (!isObject(pub.characterRules)) pub.characterRules = {};
    // storytellers' hands (#277): all down
    if (!Array.isArray(pub.storytellerHands)) pub.storytellerHands = [];
    if (isObject(pub.seatsById)) {
      for (const seat of Object.values(pub.seatsById)) {
        if (!isObject(seat)) continue;
        seat.label ??= "";
        // pronouns come from accounts now (#307): what was typed for an
        // occupied seat is dropped, so it can't come back for whoever sits
        // there next
        if (seat.occupant != null) seat.pronouns = "";
      }
    }
  }
  return state as unknown as GameState;
}
