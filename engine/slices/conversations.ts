import {
  actorId,
  command,
  reject,
  validId,
  storyteller,
  type Rule,
  type Slice,
} from "../core.ts";
import { ruleActive } from "../characterRules.ts";
import {
  actorKind,
  anyStoryteller,
  isNight,
  isStorytellerMember,
  kindOf,
  locationOf,
  memberOf,
} from "../state.ts";
import { array, boolean, integer, literal, optional } from "../validate.ts";
import { checkChats } from "../wraithChats.ts";
import type {
  Conversation,
  ConversationId,
  GameState,
  MemberId,
  PlaceId,
  RequestId,
  RoomId,
} from "../types.ts";

/**
 * Who is talking with whom (ADR 0001, "Conversation rules"). Everyone is in
 * exactly one place: the town square, one private conversation, or one
 * public room.
 *
 * Public rooms (#125) are fixed places anyone walks into by day, no invite
 * needed. Storytellers and players there are seen by everyone and talk
 * there, as in any place. Spectators there listen only, and are hidden from
 * everyone but storytellers (view.ts), as in private conversations. At
 * nightfall the rooms close and everyone in them goes back to the town
 * square.
 */
/**
 * `seed` (start and invite) is for the Wraith's catch rolls (#395,
 * engine/wraithChats.ts): the server always replaces it with its own.
 */
export type ConversationCommand =
  | { type: "startConversation"; with: MemberId[]; seed?: number }
  | {
      type: "inviteToConversation";
      conversation: ConversationId;
      with: MemberId[];
      seed?: number;
    }
  | { type: "respondToInvite"; invite: RequestId; accept: boolean }
  | { type: "requestToJoin"; conversation: ConversationId }
  | { type: "respondToJoinRequest"; request: RequestId; accept: boolean }
  | { type: "enterConversation"; conversation: ConversationId }
  | { type: "enterRoom"; room: RoomId }
  | { type: "leaveConversation" }
  | { type: "recallToTownSquare" };

/** The public rooms, always these five, in the order the UI lists them. */
export const PUBLIC_ROOMS: readonly { id: RoomId; name: string }[] = [
  { id: "potion-shop", name: "Potion Shop" },
  { id: "tower", name: "Tower" },
  { id: "cathedral", name: "Cathedral" },
  { id: "campfire", name: "Campfire" },
  { id: "riverside", name: "Riverside" },
];

const ROOM_IDS = PUBLIC_ROOMS.map((r) => r.id);

/** A public room's id (not a private conversation's). */
export const isRoom = (id: PlaceId | null): id is RoomId =>
  id !== null && (ROOM_IDS as string[]).includes(id);

const seedField = optional(integer({ min: 0, max: 2 ** 32 - 1 }));

/**
 * A storyteller's invites at night tell the storytellers what to do about a
 * Wraith listening in (#395): a check per invited player.
 */
function checkInvites(
  draft: GameState,
  actor: MemberId,
  invites: readonly { conversation: ConversationId; to: MemberId }[],
  seed: number | undefined,
): void {
  if (kindOf(draft, actor) !== "storyteller") return;
  checkChats(draft, invites, seed);
}

/** People one `startConversation` can invite. */
export const MAX_INVITEES = 20;

/** Storytellers and players: the people conversations list and can hear. */
const isSpeaker = (state: GameState, id: MemberId) => {
  const kind = kindOf(state, id);
  return kind === "storyteller" || kind === "player";
};

const requireConversation = (
  state: GameState,
  id: ConversationId,
): Conversation =>
  Object.hasOwn(state.conversations.byId, id)
    ? state.conversations.byId[id]
    : reject(`unknown conversation ${id}`);

/**
 * Move a member to a conversation or a public room (null: the town square),
 * leaving wherever they were. Call `settleConversations` afterwards.
 */
export function moveTo(
  state: GameState,
  member: MemberId,
  to: PlaceId | null,
): void {
  for (const c of Object.values(state.conversations.byId)) {
    c.members = c.members.filter((m) => m !== member);
  }
  delete state.spectatorLocations[member];
  delete state.roomOccupants[member];
  if (to === null) return;
  if (isRoom(to)) {
    state.roomOccupants[member] = to;
  } else if (kindOf(state, member) === "spectator") {
    state.spectatorLocations[member] = to;
  } else {
    state.conversations.byId[to].members.push(member);
  }
}

/**
 * May players talk privately with each other? Not at night, nor while the
 * Matron's rule is on (#349: "Players may not leave their seats to talk in
 * private"). Either way they can always talk with a storyteller.
 */
export const playersMayTalk = (state: GameState): boolean =>
  !isNight(state) && !ruleActive(state, "matron");

/**
 * A conversation may go on while anyone is in it: someone left alone stays
 * until they leave (#188). At night (or under the Matron, #349) only with a
 * storyteller in it, or one player waiting for a storyteller they invited
 * (#132).
 */
function canContinue(state: GameState, c: Conversation): boolean {
  const invites = state.conversations.invites.filter(
    (i) => i.conversation === c.id,
  );
  const waiting = c.members.length === 1 && invites.length > 0;
  if (c.members.length === 0) return false;
  if (playersMayTalk(state)) return true;
  return (
    anyStoryteller(state, c.members) ||
    (waiting &&
      anyStoryteller(
        state,
        invites.map((i) => i.to),
      ))
  );
}

/**
 * Bring conversations back in line with the rules after anything that could
 * break them: someone moving, leaving the game or changing kind, or nightfall.
 * - members who left the game go; storytellers or players who became
 *   spectators return to the town square; spectators who became storytellers
 *   join the conversation they were listening to, now visibly
 * - invites and join requests that no longer apply are dropped, including,
 *   at night or under the Matron (#349), every join request and every
 *   invite between two players
 * - conversations that can't continue end, and everyone in them (spectators
 *   included) returns to the town square
 * - members who left the game leave their public room; at night the rooms
 *   close and everyone in them returns to the town square
 */
export function settleConversations(state: GameState): void {
  const talk = state.conversations;
  for (const member of Object.keys(state.roomOccupants)) {
    if (isNight(state) || !kindOf(state, member)) {
      delete state.roomOccupants[member];
    }
  }
  for (const c of Object.values(talk.byId)) {
    c.members = c.members.filter((m) => isSpeaker(state, m));
    if (c.createdBy !== null && !isSpeaker(state, c.createdBy)) {
      c.createdBy = null;
    }
  }
  for (const [member, at] of Object.entries(state.spectatorLocations)) {
    const kind = kindOf(state, member);
    if (kind === "spectator" && Object.hasOwn(talk.byId, at)) continue;
    delete state.spectatorLocations[member];
    if (kind && kind !== "spectator" && Object.hasOwn(talk.byId, at)) {
      moveTo(state, member, at);
    }
  }

  const live = (id: ConversationId) => Object.hasOwn(talk.byId, id);
  const isIn = (id: ConversationId, member: MemberId) =>
    talk.byId[id].members.includes(member);
  const limited = !playersMayTalk(state);
  talk.invites = talk.invites.filter(
    (i) =>
      live(i.conversation) &&
      isSpeaker(state, i.from) &&
      isSpeaker(state, i.to) &&
      !isIn(i.conversation, i.to) &&
      (!limited || anyStoryteller(state, [i.from, i.to])),
  );
  talk.joinRequests = talk.joinRequests.filter(
    (r) =>
      !limited &&
      live(r.conversation) &&
      kindOf(state, r.from) === "player" &&
      !isIn(r.conversation, r.from),
  );

  for (const c of Object.values(talk.byId)) {
    if (!canContinue(state, c)) endConversation(state, c.id);
  }
}

function endConversation(state: GameState, id: ConversationId): void {
  const talk = state.conversations;
  delete talk.byId[id];
  talk.invites = talk.invites.filter((i) => i.conversation !== id);
  talk.joinRequests = talk.joinRequests.filter((r) => r.conversation !== id);
  for (const [member, at] of Object.entries(state.spectatorLocations)) {
    if (at === id) delete state.spectatorLocations[member];
  }
}

/**
 * Storytellers any time; players by day, and at night (or under the Matron,
 * #349) only to invite storytellers (#132: players can always talk to a
 * storyteller).
 */
const canStart: Rule<{ with: MemberId[] }> = (state, actor, command) => {
  const kind = actorKind(state, actor);
  if (kind === "storyteller") return true;
  if (kind !== "player") return false;
  return (
    playersMayTalk(state) ||
    command.with.every((id) => isStorytellerMember(state, id))
  );
};

export const conversationSlice: Slice<ConversationCommand> = {
  // The starter moves into the new conversation at once and waits there;
  // each person invited moves only when they accept. Spectators can't be
  // invited (they're listen-only and invisible to players).
  startConversation: {
    validate: command("startConversation", {
      with: array(validId, { max: MAX_INVITEES }),
      seed: seedField,
    }),
    allowed: canStart,
    apply({ draft, actor, command }) {
      const me = actorId(actor);
      const invitees = [...new Set(command.with)];
      if (invitees.length === 0) reject("invite someone");
      for (const id of invitees) {
        if (id === me) reject("you can't invite yourself");
        if (!isSpeaker(draft, id)) reject("can't invite them");
      }
      const id = `c${draft.nextId++}`;
      draft.conversations.byId[id] = { id, members: [], createdBy: me };
      moveTo(draft, me, id);
      for (const to of invitees) {
        draft.conversations.invites.push({
          id: `i${draft.nextId++}`,
          conversation: id,
          from: me,
          to,
        });
      }
      settleConversations(draft);
      checkInvites(
        draft,
        me,
        invitees.map((to) => ({ conversation: id, to })),
        command.seed,
      );
    },
  },

  // Anyone in a conversation invites more people into it: storytellers any
  // time, players by day (at night only storytellers' invites, and players'
  // invites to a storyteller, stand).
  inviteToConversation: {
    validate: command("inviteToConversation", {
      conversation: validId,
      with: array(validId, { max: MAX_INVITEES }),
      seed: seedField,
    }),
    allowed: (state, actor, command) =>
      canStart(state, actor, command) &&
      actor.kind === "member" &&
      Object.hasOwn(state.conversations.byId, command.conversation) &&
      state.conversations.byId[command.conversation].members.includes(actor.id),
    apply({ draft, actor, command }) {
      const me = actorId(actor);
      const c = requireConversation(draft, command.conversation);
      const talk = draft.conversations;
      const invitees = [...new Set(command.with)];
      if (invitees.length === 0) reject("invite someone");
      for (const id of invitees) {
        if (id === me) reject("you can't invite yourself");
        if (!isSpeaker(draft, id)) reject("can't invite them");
        if (c.members.includes(id)) reject("they're already there");
        if (talk.invites.some((i) => i.conversation === c.id && i.to === id)) {
          reject("already invited");
        }
      }
      for (const to of invitees) {
        talk.invites.push({
          id: `i${draft.nextId++}`,
          conversation: c.id,
          from: me,
          to,
        });
      }
      settleConversations(draft);
      checkInvites(
        draft,
        me,
        invitees.map((to) => ({ conversation: c.id, to })),
        command.seed,
      );
    },
  },

  respondToInvite: {
    validate: command("respondToInvite", { invite: validId, accept: boolean }),
    allowed: (state, actor, { invite }) =>
      actor.kind === "member" &&
      state.conversations.invites.some(
        (i) => i.id === invite && i.to === actor.id,
      ),
    apply({ draft, command: { invite, accept } }) {
      const talk = draft.conversations;
      const found =
        talk.invites.find((i) => i.id === invite) ?? reject("no such invite");
      talk.invites = talk.invites.filter((i) => i.id !== invite);
      if (accept) moveTo(draft, found.to, found.conversation);
      settleConversations(draft);
    },
  },

  // Players only, by day (not under the Matron, #349): storytellers and spectators enter without asking.
  requestToJoin: {
    validate: command("requestToJoin", { conversation: validId }),
    allowed: (state, actor) =>
      actorKind(state, actor) === "player" && playersMayTalk(state),
    apply({ draft, actor, command: { conversation } }) {
      const me = actorId(actor);
      const c = requireConversation(draft, conversation);
      const talk = draft.conversations;
      if (c.members.includes(me)) reject("already there");
      if (talk.invites.some((i) => i.conversation === c.id && i.to === me)) {
        reject("you're invited: accept the invite");
      }
      if (
        talk.joinRequests.some((r) => r.conversation === c.id && r.from === me)
      ) {
        reject("already asked");
      }
      talk.joinRequests.push({
        id: `j${draft.nextId++}`,
        conversation: c.id,
        from: me,
      });
    },
  },

  // Any one current member decides.
  respondToJoinRequest: {
    validate: command("respondToJoinRequest", {
      request: validId,
      accept: boolean,
    }),
    allowed: (state, actor, { request }) => {
      if (actor.kind !== "member") return false;
      const found = state.conversations.joinRequests.find(
        (r) => r.id === request,
      );
      return (
        !!found &&
        Object.hasOwn(state.conversations.byId, found.conversation) &&
        state.conversations.byId[found.conversation].members.includes(actor.id)
      );
    },
    apply({ draft, command: { request, accept } }) {
      const talk = draft.conversations;
      const found =
        talk.joinRequests.find((r) => r.id === request) ??
        reject("no such request");
      talk.joinRequests = talk.joinRequests.filter((r) => r.id !== request);
      if (accept) moveTo(draft, found.from, found.conversation);
      settleConversations(draft);
    },
  },

  // Storytellers (visibly) and spectators (invisibly), any time, no request.
  enterConversation: {
    validate: command("enterConversation", { conversation: validId }),
    allowed: (state, actor) => {
      const kind = actorKind(state, actor);
      return kind === "storyteller" || kind === "spectator";
    },
    apply({ draft, actor, command: { conversation } }) {
      const me = actorId(actor);
      requireConversation(draft, conversation);
      if (locationOf(draft, me) === conversation) reject("already there");
      moveTo(draft, me, conversation);
      settleConversations(draft);
    },
  },

  // Anyone, by day, no invite (the rooms close at night). Spectators go
  // unseen by players and listen only.
  enterRoom: {
    validate: command("enterRoom", { room: literal(...ROOM_IDS) }),
    allowed: (state, actor) =>
      memberOf(state, actor) !== undefined && !isNight(state),
    apply({ draft, actor, command: { room } }) {
      const me = actorId(actor);
      if (locationOf(draft, me) === room) reject("already there");
      moveTo(draft, me, room);
      settleConversations(draft);
    },
  },

  // Back to the town square, from a private conversation or a public room.
  leaveConversation: {
    validate: command("leaveConversation", {}),
    allowed: (state, actor) => memberOf(state, actor) !== undefined,
    apply({ draft, actor }) {
      const me = actorId(actor);
      if (locationOf(draft, me) === null) reject("already in the town square");
      moveTo(draft, me, null);
      settleConversations(draft);
    },
  },

  // Recall to Town Square (#244): everyone away from the square (in a
  // private chat or a public room, spectators listening there included) is
  // asked to come back, with a sound and a message. Nobody is moved. Each
  // gets a `notify` of their own, which hosts deliver to that member only:
  // nobody learns who else was asked, so nothing tells a player who is in a
  // chat with the storyteller at night.
  recallToTownSquare: {
    validate: command("recallToTownSquare", {}),
    allowed: storyteller,
    apply({ draft, actor, effects }) {
      const me = actorId(actor);
      const away = Object.keys(draft.members).filter(
        (id) => id !== me && locationOf(draft, id) !== null,
      );
      if (!away.length) reject("everyone is already in the town square");
      for (const to of away)
        effects.push({ type: "notify", to, reason: "recall" });
    },
  },
};
