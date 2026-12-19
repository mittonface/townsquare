/**
 * Conversations (private voice chats, ADR 0001 section 7) and public rooms
 * (#125) as the UI shows them: pure questions about a GameView. The engine
 * (engine/slices/conversations.ts) enforces the rules; the `can*` helpers
 * here only decide which buttons to offer, and the engine has the last word.
 */
import { ruleActive } from "../../engine/characterRules.ts";
import { PUBLIC_ROOMS } from "../../engine/index.ts";
import { memoByView } from "./memo.ts";
import type {
  Conversation,
  ConversationId,
  ConversationInvite,
  GameView,
  JoinRequest,
  Member,
  MemberId,
  PlaceId,
  RoomId,
} from "../../engine/index.ts";

/** A place: the town square (`id` null), a private chat or a public room. */
export type Place = PlaceCommon &
  (
    | { id: null; kind: "square" }
    | { id: PlaceId; kind: "chat" }
    | { id: PlaceId; kind: "room" }
  );

interface PlaceCommon {
  /** "Town square", "Private chat 1", ..., or the room's name ("Tower"). */
  name: string;
  /** Storytellers and players there, in arrival order (the square: seat order). */
  members: Member[];
  /** Spectators listening there: only in a storyteller's (or that spectator's) view. */
  spectators: Member[];
  /** People invited and not there yet (only shown to those the view shows the invite). */
  invited: Member[];
  /** The viewer is here. */
  isMine: boolean;
}

export const TOWN_SQUARE = "Town square";

const isNight = (view: GameView) => view.public.phase.time === "night";

/**
 * Players may talk privately with each other: not at night, nor under the
 * Matron's rule (#349). They can always talk with a storyteller. The engine
 * enforces it too (playersMayTalk in engine/slices/conversations.ts).
 */
export const playersMayTalk = (view: GameView): boolean =>
  !isNight(view) && !ruleActive(view, "matron");

const memberById = (view: GameView, id: MemberId): Member | undefined =>
  view.members.find((m) => m.id === id);

const isSpeaker = (m: Member) =>
  m.kind === "storyteller" || m.kind === "player";

/** Where the viewer is: a chat or room id, or null for the town square. */
export function myLocation(view: GameView): PlaceId | null {
  const me = view.me?.id;
  if (!me) return null;
  if (Object.hasOwn(view.roomOccupants, me)) return view.roomOccupants[me];
  if (Object.hasOwn(view.spectatorLocations, me)) {
    return view.spectatorLocations[me];
  }
  return (
    Object.values(view.conversations.byId).find((c) => c.members.includes(me))
      ?.id ?? null
  );
}

/** Private chats in the order they were started (ids are c<number>). */
export function conversationsInOrder(view: GameView): Conversation[] {
  const n = (id: string) => Number(id.replace(/\D/g, "")) || 0;
  return Object.values(view.conversations.byId).sort(
    (a, b) => n(a.id) - n(b.id),
  );
}

/** Members in seat order, then unseated players, then storytellers. */
function bySeat(view: GameView, members: Member[]): Member[] {
  const seatIndex = (m: Member) => {
    const i = view.public.seats.findIndex(
      (s) => view.public.seatsById[s].occupant === m.id,
    );
    if (i >= 0) return i;
    return m.kind === "storyteller" ? 2000 : 1000;
  };
  return [...members].sort((a, b) => seatIndex(a) - seatIndex(b));
}

/**
 * Where the view places a member: a chat or a room id, or null for the town
 * square. To players, spectators are nowhere (the view leaves them out).
 */
function placeOf(view: GameView, m: Member): PlaceId | null {
  if (Object.hasOwn(view.roomOccupants, m.id)) return view.roomOccupants[m.id];
  if (Object.hasOwn(view.spectatorLocations, m.id)) {
    return view.spectatorLocations[m.id];
  }
  return chatOf(view, m.id);
}

/**
 * Whether the view places `member` away from the town square (#246): in a
 * private chat or a public room, as this viewer may know it. At night a
 * player in a storyteller's chat is, to other players, in the town square
 * (the engine's view hides it, #164), so this is false for them there.
 */
export function isAway(
  view: GameView,
  member: MemberId | null | undefined,
): boolean {
  if (!member) return false;
  const m = memberById(view, member);
  return !!m && placeOf(view, m) !== null;
}

/**
 * The town square, every private chat and the five public rooms, with who
 * is where. Answered once per view (#168); don't change the answer.
 */
export const places = memoByView(placesOf);

function placesOf(view: GameView): Place[] {
  const here = myLocation(view);
  const chats = conversationsInOrder(view);
  // a storyteller sees every spectator; a spectator only themselves
  const seesSpectator = (m: Member) =>
    view.me?.kind === "storyteller" || m.id === view.me?.id;
  const speakersAt = (id: PlaceId | null) =>
    view.members.filter((m) => isSpeaker(m) && placeOf(view, m) === id);
  const spectatorsAt = (id: PlaceId | null) =>
    view.members.filter(
      (m) =>
        m.kind === "spectator" && placeOf(view, m) === id && seesSpectator(m),
    );
  const square: Place = {
    id: null,
    kind: "square",
    name: TOWN_SQUARE,
    members: bySeat(view, speakersAt(null)),
    spectators: spectatorsAt(null),
    invited: [],
    isMine: here === null,
  };
  const rooms: Place[] = PUBLIC_ROOMS.map((r) => ({
    id: r.id,
    kind: "room",
    name: r.name,
    members: bySeat(view, speakersAt(r.id)),
    spectators: spectatorsAt(r.id),
    invited: [],
    isMine: here === r.id,
  }));
  return [
    square,
    ...chats.map((c, index) => ({
      id: c.id,
      kind: "chat" as const,
      name: `Private chat ${index + 1}`,
      members: c.members
        .map((id) => memberById(view, id))
        .filter((m): m is Member => !!m),
      spectators: spectatorsAt(c.id),
      invited: view.conversations.invites
        .filter((i) => i.conversation === c.id)
        .map((i) => memberById(view, i.to))
        .filter((m): m is Member => !!m),
      isMine: here === c.id,
    })),
    ...rooms,
  ];
}

/** Anyone in the game walks into a public room by day (they close at night). */
export function canEnterRoom(view: GameView, room: RoomId): boolean {
  return !!view.me && !isNight(view) && myLocation(view) !== room;
}

/** The name to show for a place (null: the town square). */
export function placeName(view: GameView, id: PlaceId | null): string {
  return places(view).find((p) => p.id === id)?.name ?? TOWN_SQUARE;
}

/** Invites waiting for the viewer's answer. */
export function myInvites(view: GameView): ConversationInvite[] {
  const me = view.me?.id;
  return me ? view.conversations.invites.filter((i) => i.to === me) : [];
}

/** A pending voice invite to the viewer, numbered in the order received. */
export interface ChatRequest {
  invite: ConversationInvite;
  /** The inviter's name. */
  name: string;
  /** 1 = the first received of the requests still pending. */
  order: number;
}

/** The viewer's pending voice invites, oldest first (ids are i<number>). */
export function chatRequests(view: GameView): ChatRequest[] {
  const n = (id: string) => Number(id.replace(/\D/g, "")) || 0;
  return [...myInvites(view)]
    .sort((a, b) => n(a.id) - n(b.id))
    .map((invite, i) => ({
      invite,
      name: memberName(view, invite.from),
      order: i + 1,
    }));
}

/** The private chat the viewer is in (null: the square or a public room). */
export function myChat(view: GameView): ConversationId | null {
  return chatOf(view, view.me?.id);
}

/**
 * Who the invite-mode overlay can offer a voice invite to: nobody for
 * spectators, and at night (or under the Matron, #349) players only the
 * storytellers (#132; the engine
 * enforces it too). Answered once per view, as every seat asks (#168);
 * don't change the answer.
 */
export const invitable = memoByView(invitableOf);

function invitableOf(view: GameView): Member[] {
  const kind = view.me?.kind;
  if (kind !== "storyteller" && kind !== "player") return [];
  const candidates = inviteCandidates(view, myChat(view));
  if (kind === "player" && !playersMayTalk(view)) {
    return candidates.filter((m) => m.kind === "storyteller");
  }
  return candidates;
}

/** The command that invites `member` to a private voice chat with the viewer. */
export function voiceInviteCommand(view: GameView, member: MemberId) {
  const conversation = myChat(view);
  return conversation
    ? ({ type: "inviteToConversation", conversation, with: [member] } as const)
    : ({ type: "startConversation", with: [member] } as const);
}

/** Join requests to the viewer's chat, waiting for a member to answer. */
export function requestsToMyChat(view: GameView): JoinRequest[] {
  const here = myLocation(view);
  const me = view.me?.id;
  if (!here || !me || view.me?.kind === "spectator") return [];
  return view.conversations.joinRequests.filter(
    (r) => r.conversation === here && r.from !== me,
  );
}

/** The viewer's own pending request to join `conversation`, if any. */
export function myJoinRequest(
  view: GameView,
  conversation: ConversationId,
): JoinRequest | undefined {
  const me = view.me?.id;
  return view.conversations.joinRequests.find(
    (r) => r.conversation === conversation && r.from === me,
  );
}

/** Storytellers any time; players by day. */
export function canStartChat(view: GameView): boolean {
  const kind = view.me?.kind;
  return kind === "storyteller" || (kind === "player" && !isNight(view));
}

/** Members of the viewer's chat invite more people (players by day). */
export function canInviteMore(view: GameView): boolean {
  return myLocation(view) !== null && canStartChat(view) && isListed(view);
}

const isListed = (view: GameView) => !!view.me && view.me.kind !== "spectator";

/** Players ask to join a chat they aren't in, by day (not under the Matron, #349). */
export function canRequestToJoin(view: GameView, c: ConversationId): boolean {
  return (
    view.me?.kind === "player" && playersMayTalk(view) && myLocation(view) !== c
  );
}

/** Storytellers (seen) and spectators (unseen) enter any chat freely. */
export function canEnter(view: GameView, c: ConversationId): boolean {
  const kind = view.me?.kind;
  return (
    (kind === "storyteller" || kind === "spectator") && myLocation(view) !== c
  );
}

/**
 * People the viewer could invite: storytellers and players in seat order,
 * not the viewer, not already in `conversation` (or invited to it).
 */
export function inviteCandidates(
  view: GameView,
  conversation: ConversationId | null = null,
): Member[] {
  const me = view.me?.id;
  const c = conversation ? view.conversations.byId[conversation] : undefined;
  const invited = new Set(
    view.conversations.invites
      .filter((i) => i.conversation === conversation)
      .map((i) => i.to),
  );
  return bySeat(
    view,
    view.members.filter(
      (m) =>
        isSpeaker(m) &&
        m.id !== me &&
        !c?.members.includes(m.id) &&
        !invited.has(m.id),
    ),
  );
}

/** The private chat each listed member is in (players never see spectators). */
export function chatOf(
  view: GameView,
  member: MemberId | null | undefined,
): ConversationId | null {
  if (!member) return null;
  return (
    Object.values(view.conversations.byId).find((c) =>
      c.members.includes(member),
    )?.id ?? null
  );
}

/** "Alice", "Alice and Bob", "Alice, Bob and Cara". */
export function nameList(names: string[]): string {
  if (names.length <= 1) return names.join("");
  return `${names.slice(0, -1).join(", ")} and ${names.at(-1)}`;
}

/** A member's name, or a fallback for someone who left. */
export function memberName(view: GameView, id: MemberId): string {
  return memberById(view, id)?.name || "Someone";
}

/**
 * Private chats in `before` that nightfall (`before` by day, `after` by
 * night) ended: player-only chats. Says whether the viewer was in one.
 */
export function endedAtNightfall(
  before: GameView,
  after: GameView,
): { ended: number; mine: boolean } | null {
  if (isNight(before) || !isNight(after)) return null;
  const gone = Object.values(before.conversations.byId).filter(
    (c) => !Object.hasOwn(after.conversations.byId, c.id),
  );
  if (!gone.length) return null;
  const was = myLocation(before);
  return { ended: gone.length, mine: gone.some((c) => c.id === was) };
}

/** Nightfall (`before` by day, `after` by night) closed the room the viewer was in. */
export function roomClosedAtNightfall(
  before: GameView,
  after: GameView,
): boolean {
  if (isNight(before) || !isNight(after)) return false;
  const me = before.me?.id;
  return !!me && Object.hasOwn(before.roomOccupants, me);
}

/** The VOICE tab (#125, #148): conversations need two people who can talk. */
export const voiceTabAvailable = (view: GameView): boolean =>
  !!view.me && view.members.filter((m) => m.kind !== "spectator").length >= 2;
