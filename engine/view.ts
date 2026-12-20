import { mayReadThread } from "./slices/chat.ts";
import { wakeVisibility } from "./slices/wakes.ts";
import {
  peekedChats,
  wraithCaught,
  wraithMayLook,
  wraithMode,
} from "./slices/wraith.ts";
import { seatOf } from "./state.ts";
import { voiceFor } from "./voice.ts";
import { blockHidden, todaysBlock, votesSecret } from "./votes.ts";
import type {
  Ballots,
  Block,
  ChatThread,
  ChatThreadId,
  ConversationId,
  Conversations,
  GameState,
  GameView,
  Member,
  Grimoire,
  GrimoireSnapshot,
  MemberId,
  MemberKind,
  Notebook,
  PublicState,
  Request,
  RoomId,
  ToldInfo,
  WakeView,
} from "./types.ts";

/** How a view takes a part of the state: a deep copy, or the part itself. */
type Copy = <T>(value: T) => T;
const deepCopy: Copy = (value) => structuredClone(value);
const share: Copy = (value) => value;

/**
 * Everything `viewer` may see. Built from whole partitions (see the table in
 * docs/design/game-engine.md) and deep-copied, so a view never shares
 * objects with the state. An unknown viewer gets a spectator's view.
 *
 * This function is the security boundary between players; it is covered by
 * the property-based leak tests in tests/engine/leaks.test.ts.
 */
export function view(state: GameState, viewer: MemberId | null): GameView {
  return buildView(state, viewer, deepCopy);
}

/**
 * The same view as `view()`, field for field, but sharing objects with the
 * state instead of copying them (#158): copying was most of the cost of a
 * server broadcast, which only serialises each view at once. Never mutate
 * it or keep it past the state's next change; a client keeps `view()`'s.
 */
export function viewToSend(
  state: GameState,
  viewer: MemberId | null,
): GameView {
  return buildView(state, viewer, share);
}

function buildView(
  state: GameState,
  viewer: MemberId | null,
  copy: Copy,
): GameView {
  const me =
    viewer !== null && Object.hasOwn(state.members, viewer)
      ? state.members[viewer]
      : null;
  const kind: MemberKind = me?.kind ?? "spectator";
  const isST = kind === "storyteller";
  // at night a player doesn't see who the storytellers talk to (#164),
  // except a Wraith listening in on the chats it hears (#395), whose voice
  // lists are still a player's like any other (their own allow list must
  // look like everyone's), its hidden connection aside (`voice.peek`)
  const seen = kind === "player" ? asSeenAtNight(state, viewer!) : state;
  const heard = kind === "player" ? asSeenAtNight(state, viewer!, true) : state;

  return {
    version: state.version,
    gameNumber: state.gameNumber,
    me: me && copy(me),
    // spectators are invisible to everyone except storytellers (and themselves)
    members: Object.values(state.members)
      .filter((m) => isST || m.kind !== "spectator" || m.id === viewer)
      .map((x) => copy(x)),
    public: publicFor(state, viewer, isST, copy),
    ballots: ballotsFor(state, viewer, kind, copy),
    grimoire: grimoireFor(state, isST, copy),
    shownGrimoire: shownGrimoireFor(state, viewer, kind, copy),
    told: toldFor(state, viewer, kind, copy),
    notebook: notebookFor(state, viewer, copy),
    requests: requestsFor(state, viewer, isST, copy),
    conversations: conversationsFor(heard, viewer, isST, copy),
    spectatorLocations: spectatorLocationsFor(state, viewer, isST, copy),
    roomOccupants: roomOccupantsFor(state, viewer, isST),
    // who may hear the viewer and whom they hear; spectators only as opaque
    // listener ids
    voice: voiceFor(seen, viewer, state),
    // whole threads, only those the viewer may read: no ids or counts of others
    chat: chatFor(state, me, copy),
    block: blockFor(state, isST),
    // only ever your own unrevealed choice (#352), whoever you are
    roshamboChoice:
      viewer !== null && Object.hasOwn(state.roshamboChoices, viewer)
        ? state.roshamboChoices[viewer]
        : null,
    // night wakes (#389): the night log for storytellers, a player's own
    // wakes for them, nothing for anyone else
    wakes: wakesFor(state, viewer, isST, copy),
    // the Wraith (#354): its state for storytellers; a Wraith its own eyes
    wraith: isST ? copy(state.wraith) : null,
    wraithMode:
      kind === "player" && wraithMayLook(state, viewer!)
        ? wraithMode(state, viewer!)
        : null,
    wraithStyle:
      kind === "player" && wraithMayLook(state, viewer!)
        ? state.wraith.style
        : null,
  };
}

/**
 * The state as a player may know it (#164, ADR 0001 section 7): at night,
 * a private conversation they aren't in shows only the storytellers in it
 * ("the storyteller is busy"), or nothing if it has none (a player waiting
 * for a storyteller, #132). The players in it are, as far as this viewer can
 * tell, in the town square: in the conversation list and in their voice
 * lists alike, so no field of the view says who the storytellers are
 * talking to. By day, or in their own conversation, nothing changes.
 *
 * Only `conversations.byId` differs, so a hidden player's microphone stays
 * private: the player is in the viewer's lists (`hearing`, `hearers`), but
 * their own allow list, from the real state, doesn't include the viewer.
 */
function asSeenAtNight(
  state: GameState,
  viewer: MemberId,
  listening = false,
): GameState {
  if (state.public.phase.time !== "night") return state;
  const isST = (id: MemberId) =>
    Object.hasOwn(state.members, id) &&
    state.members[id].kind === "storyteller";
  // `listening`: a Wraith listening in (#395) knows who is in the chats it
  // hears
  const heard = new Set(
    listening ? peekedChats(state, viewer).map((c) => c.id) : [],
  );
  const byId: Conversations["byId"] = {};
  for (const c of Object.values(state.conversations.byId)) {
    if (c.members.includes(viewer) || heard.has(c.id)) {
      byId[c.id] = c;
      continue;
    }
    const members = c.members.filter(isST);
    if (!members.length) continue;
    const createdBy =
      c.createdBy !== null && members.includes(c.createdBy)
        ? c.createdBy
        : null;
    byId[c.id] = { id: c.id, members, createdBy };
  }
  return { ...state, conversations: { ...state.conversations, byId } };
}

/**
 * Every conversation and who is in it (never spectators: they're never
 * listed); invites only to you or to your conversation, join requests only
 * your own or to your conversation.
 */
function conversationsFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
  copy: Copy,
): Conversations {
  const { byId, invites, joinRequests } = state.conversations;
  const mine = (id: ConversationId) =>
    viewer !== null &&
    Object.hasOwn(byId, id) &&
    byId[id].members.includes(viewer);
  return {
    byId: copy(byId),
    invites: invites
      .filter((i) => isST || i.to === viewer || mine(i.conversation))
      .map((x) => copy(x)),
    joinRequests: joinRequests
      .filter((r) => isST || r.from === viewer || mine(r.conversation))
      .map((x) => copy(x)),
  };
}

/** Storytellers see every spectator's location; a spectator only their own. */
function spectatorLocationsFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
  copy: Copy,
): Record<MemberId, ConversationId> {
  if (isST) return copy(state.spectatorLocations);
  if (viewer && Object.hasOwn(state.spectatorLocations, viewer)) {
    return { [viewer]: state.spectatorLocations[viewer] };
  }
  return {};
}

/**
 * Who is in which public room: storytellers see everyone; anyone else sees
 * the storytellers and players there and themselves, never another
 * spectator.
 */
function roomOccupantsFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
): Record<MemberId, RoomId> {
  const out: Record<MemberId, RoomId> = {};
  for (const [member, room] of Object.entries(state.roomOccupants)) {
    if (
      isST ||
      member === viewer ||
      (Object.hasOwn(state.members, member) &&
        state.members[member].kind !== "spectator")
    ) {
      out[member] = room;
    }
  }
  return out;
}

/**
 * The public state as `viewer` sees it. Storytellers see it as it is.
 * While votes are secret (`votesSecret`: the Secret Vote setting or the
 * Organ Grinder's hidden rule, #356), anyone else sees the setting on and
 * no marked seat, so the Organ Grinder's secret votes look exactly like
 * the setting's. And a vote token a secret vote spent today
 * (`grimoire.secretGhostVotes`) shows unspent to them until nightfall,
 * except to the player in that seat, who knows they voted.
 *
 * Copies only what it changes: with `share`, the rest is the state's own.
 */
function publicFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
  copy: Copy,
): PublicState {
  const pub = copy(state.public);
  if (isST) return pub;
  const secret = votesSecret(state);
  const mySeat = viewer ? seatOf(state, viewer) : undefined;
  const unspent = state.grimoire.secretGhostVotes.filter((s) => s !== mySeat);
  if (!secret && !unspent.length) return pub;
  let seatsById = pub.seatsById;
  if (unspent.length) {
    seatsById = { ...seatsById };
    for (const seat of unspent) {
      seatsById[seat] = { ...seatsById[seat], ghostVoteUsed: false };
    }
  }
  return secret
    ? {
        ...pub,
        seatsById,
        markedSeat: null,
        settings: { ...pub.settings, secretVote: true },
      }
    : { ...pub, seatsById };
}

function ballotsFor(
  state: GameState,
  viewer: MemberId | null,
  kind: MemberKind,
  copy: Copy,
): Ballots {
  if (kind === "storyteller" || !votesSecret(state)) {
    return copy(state.ballots);
  }
  // secret vote: a player sees only their own seat's vote
  const mySeat = viewer ? seatOf(state, viewer) : undefined;
  const votes: Ballots["votes"] = {};
  if (mySeat && Object.hasOwn(state.ballots.votes, mySeat)) {
    votes[mySeat] = state.ballots.votes[mySeat];
  }
  return { votes };
}

/**
 * Who is on the block today (#297): computed for each view from the vote
 * history, which players never see, so they get the totals and nothing
 * else (no ballots, voters or earlier days). Computed rather than stored, so
 * it can't drift from the history (cleared, imported, a new day). Players
 * never see a secret vote's total, so after a secret vote today they don't
 * see the block either; nor at all while votes are secret (#356), so the
 * vote panel shows no thresholds (`blockHidden`, engine/votes.ts).
 */
function blockFor(state: GameState, isST: boolean): Block | null {
  if (!isST && blockHidden(state)) return null;
  return todaysBlock(state);
}

function grimoireFor(
  state: GameState,
  isST: boolean,
  copy: Copy,
): Grimoire | null {
  if (isST) return copy(state.grimoire);
  if (!state.grimoire.revealed) return null;
  // revealed at the end of the game, but vote history stays storyteller-only
  return {
    ...copy(state.grimoire),
    voteHistory: [],
    characterRules: {},
    secretGhostVotes: [],
  };
}

/**
 * The Grimoire a storyteller is showing the viewer (#353): only a player's
 * own, and only the snapshot (characters, alignments, reminders, bluffs),
 * never when or in which seat it was shown. Everyone else gets null,
 * storytellers included, so no other view changes while it's shown.
 */
function shownGrimoireFor(
  state: GameState,
  viewer: MemberId | null,
  kind: MemberKind,
  copy: Copy,
): GrimoireSnapshot | null {
  if (kind !== "player" || viewer === null) return null;
  if (!Object.hasOwn(state.shownGrimoires, viewer)) return null;
  const { roles, reminders, bluffs } = state.shownGrimoires[viewer].grimoire;
  return {
    roles: copy(roles),
    reminders: copy(reminders),
    bluffs: copy(bluffs),
  };
}

/**
 * Night wakes (#389), in log order, each as `wakeVisibility` allows:
 * storytellers see them all (the night log), a player those sent to them
 * and, as a Wraith (#354), what it saw of others, anyone else none. So a
 * wake, its answer, its dismissal and clearing the log change no other
 * player's or spectator's view: nobody can tell anyone was woken. A wake
 * the Wraith was caught watching says so (`wraithSaw`) to its own player
 * and storytellers only.
 */
function wakesFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
  copy: Copy,
): WakeView[] {
  const out: WakeView[] = [];
  for (const wake of state.wakes) {
    const seen = wakeVisibility(state, viewer, wake);
    if (seen === "none") continue;
    const { content, ...meta } = wake;
    let shown: WakeView;
    if (seen === "full") {
      shown = { ...copy(meta), content: copy(content) };
    } else {
      // a Wraith (#354): as its eyes saw it, sent and closed
      const { sent, closed } = seen;
      shown = {
        ...copy(meta),
        ...(closed === "none" ? { open: true, closedAt: null } : {}),
        content:
          sent === "full"
            ? {
                message: copy(content.message),
                answer: closed === "full" ? copy(content.answer) : null,
              }
            : null,
      };
    }
    if ((isST || wake.to === viewer) && wraithCaught(state, wake)) {
      shown.wraithSaw = true;
    }
    out.push(shown);
  }
  return out;
}

function toldFor(
  state: GameState,
  viewer: MemberId | null,
  kind: MemberKind,
  copy: Copy,
): Record<MemberId, ToldInfo> {
  if (kind === "storyteller") return copy(state.told);
  if (kind === "player" && viewer && Object.hasOwn(state.told, viewer)) {
    return { [viewer]: copy(state.told[viewer]) };
  }
  return {};
}

/** Only ever the viewer's own notebook, whatever their role. */
function notebookFor(
  state: GameState,
  viewer: MemberId | null,
  copy: Copy,
): Notebook | null {
  return viewer && Object.hasOwn(state.notebooks, viewer)
    ? copy(state.notebooks[viewer])
    : null;
}

/**
 * The chat threads `viewer` may read (engine/slices/chat.ts), whole. Others
 * are left out entirely: their ids, messages and counts never reach the view.
 */
function chatFor(
  state: GameState,
  viewer: Member | null,
  copy: Copy,
): Record<ChatThreadId, ChatThread> {
  const out: Record<ChatThreadId, ChatThread> = {};
  for (const [id, thread] of Object.entries(state.chat)) {
    if (mayReadThread(state.members, viewer, thread)) out[id] = copy(thread);
  }
  return out;
}

function requestsFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
  copy: Copy,
): Request[] {
  return state.requests
    .filter((r) => isST || r.to === viewer)
    .map((x) => copy(x));
}
