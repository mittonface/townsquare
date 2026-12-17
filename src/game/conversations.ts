/**
 * Conversations (private voice chats, ADR 0001 section 7) as the UI shows
 * them: pure questions about a GameView. The engine
 * (engine/slices/conversations.ts) enforces the rules; the `can*` helpers
 * here only decide which buttons to offer, and the engine has the last word.
 */
import type {
  Conversation,
  ConversationId,
  ConversationInvite,
  GameView,
  JoinRequest,
  Member,
  MemberId,
} from "../../engine/index.ts";

/** A place: the town square (`id` null) or a private chat. */
export interface Place {
  id: ConversationId | null;
  /** "Town square", or "Private chat 1", "Private chat 2", ... */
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

const memberById = (view: GameView, id: MemberId): Member | undefined =>
  view.members.find((m) => m.id === id);

const isSpeaker = (m: Member) =>
  m.kind === "storyteller" || m.kind === "player";

/** Where the viewer is: a conversation id, or null for the town square. */
export function myLocation(view: GameView): ConversationId | null {
  const me = view.me?.id;
  if (!me) return null;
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

/** The town square and every private chat, with who is where. */
export function places(view: GameView): Place[] {
  const here = myLocation(view);
  const chats = conversationsInOrder(view);
  const inChat = new Set(chats.flatMap((c) => c.members));
  const spectatorsAt = (id: ConversationId | null) =>
    view.members.filter(
      (m) =>
        m.kind === "spectator" &&
        (view.spectatorLocations[m.id] ?? null) === id &&
        // a storyteller sees every spectator; a spectator only their own place
        (view.me?.kind === "storyteller" || m.id === view.me?.id),
    );
  const square: Place = {
    id: null,
    name: TOWN_SQUARE,
    members: bySeat(
      view,
      view.members.filter((m) => isSpeaker(m) && !inChat.has(m.id)),
    ),
    spectators: spectatorsAt(null),
    invited: [],
    isMine: here === null,
  };
  return [
    square,
    ...chats.map((c, index) => ({
      id: c.id,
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
  ];
}

/** The name to show for a place (null: the town square). */
export function placeName(view: GameView, id: ConversationId | null): string {
  return places(view).find((p) => p.id === id)?.name ?? TOWN_SQUARE;
}

/** Invites waiting for the viewer's answer. */
export function myInvites(view: GameView): ConversationInvite[] {
  const me = view.me?.id;
  return me ? view.conversations.invites.filter((i) => i.to === me) : [];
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

/** Players ask to join a chat they aren't in, by day. */
export function canRequestToJoin(view: GameView, c: ConversationId): boolean {
  return view.me?.kind === "player" && !isNight(view) && myLocation(view) !== c;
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
