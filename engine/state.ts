import type {
  Actor,
  Ballots,
  GameState,
  Grimoire,
  Member,
  MemberId,
  MemberKind,
  PlaceId,
  RoleId,
  Seat,
  SeatId,
} from "./types.ts";
import { editionScript, isTraveller } from "./scripts.ts";
import { emptyWraith } from "./wraith.ts";

/** A grimoire with nothing in it: no characters, reminders or history. */
export const emptyGrimoire = (): Grimoire => ({
  roles: {},
  reminders: {},
  bluffs: [null, null, null],
  nightProgress: {},
  voteHistory: [],
  revealed: false,
  characterRules: {},
  secretGhostVotes: [],
});

export const emptyBallots = (): Ballots => ({ votes: {} });

/**
 * A new, empty game. `editionId` defaults to Trouble Brewing. `sandbox`
 * (#248): a game for testing with bots; only the host decides, at creation.
 */
export function createGame(
  editionId = "tb",
  { sandbox = false }: { sandbox?: boolean } = {},
): GameState {
  const script = editionScript(editionId);
  if (!script) throw new Error(`unknown edition ${editionId}`);
  return {
    version: 0,
    nextId: 1,
    gameNumber: 1,
    members: {},
    public: {
      script,
      seats: [],
      seatsById: {},
      npcs: [],
      phase: { time: "day", number: 0 },
      nomination: null,
      markedSeat: null,
      ugHat: null,
      bansheeKilled: [],
      bansheeAnnounced: null,
      result: null,
      revealedRoles: {},
      timer: null,
      pick: null,
      picksRun: [],
      claimsOpen: false,
      storytellerNotice: null,
      ghostVotesRestored: null,
      whispers: [],
      settings: {
        secretVote: false,
        twoVotesEnabled: false,
      },
      characterRules: {},
      cameras: { off: false, blocked: [] },
      storytellerHands: [],
      sandbox,
      roshambo: null,
    },
    ballots: emptyBallots(),
    grimoire: emptyGrimoire(),
    told: {},
    shownGrimoires: {},
    notebooks: {},
    requests: [],
    conversations: { byId: {}, invites: [], joinRequests: [] },
    spectatorLocations: {},
    roomOccupants: {},
    voiceListeners: [],
    chat: {},
    roshamboChoices: {},
    wakes: [],
    wraith: emptyWraith(),
  };
}

export function newSeat(id: SeatId): Seat {
  return {
    id,
    label: "",
    pronouns: "",
    occupant: null,
    isDead: false,
    ghostVoteUsed: false,
    hasTwoVotes: false,
    handRaised: false,
    travellerRole: null,
  };
}

// ------------------------------------------------------------------ queries

export const memberOf = (state: GameState, actor: Actor): Member | undefined =>
  actor.kind === "member" && Object.hasOwn(state.members, actor.id)
    ? state.members[actor.id]
    : undefined;

export const isStoryteller = (state: GameState, actor: Actor): boolean =>
  memberOf(state, actor)?.kind === "storyteller";

/** The kind of the member behind `actor`; undefined for system or a stranger. */
export const actorKind = (
  state: GameState,
  actor: Actor,
): MemberKind | undefined => memberOf(state, actor)?.kind;

/** Member `id`'s kind; undefined if they aren't a member. */
export const kindOf = (
  state: GameState,
  id: MemberId,
): MemberKind | undefined =>
  Object.hasOwn(state.members, id) ? state.members[id].kind : undefined;

/** Is member `id` (not an actor) a storyteller? */
export const isStorytellerMember = (state: GameState, id: MemberId): boolean =>
  kindOf(state, id) === "storyteller";

/** Is any of `members` a storyteller (a conversation "with a storyteller")? */
export const anyStoryteller = (
  state: GameState,
  members: readonly MemberId[],
): boolean => members.some((id) => isStorytellerMember(state, id));

export const isNight = (state: GameState): boolean =>
  state.public.phase.time === "night";

/** A seat's public Traveller: its character, if the script says it's one. */
export const travellerRoleFor = (
  state: GameState,
  roleId: RoleId | null,
): RoleId | null => (isTraveller(state.public.script, roleId) ? roleId : null);

/**
 * Clear every seat's game marks (character's Traveller, death, ghost vote,
 * second vote, raised hand, the Ug hat, a Banshee killed by the Demon) for
 * a new game or cleared roles. Seating stays.
 */
export function resetSeatTokens(state: GameState): void {
  state.public.ugHat = null;
  state.public.bansheeKilled = [];
  state.public.bansheeAnnounced = null;
  for (const seat of Object.values(state.public.seatsById)) {
    seat.travellerRole = null;
    seat.isDead = false;
    seat.ghostVoteUsed = false;
    seat.hasTwoVotes = false;
    seat.handRaised = false;
  }
}

export const isSystem = (actor: Actor): boolean => actor.kind === "system";

export const storytellers = (state: GameState): Member[] =>
  Object.values(state.members).filter((m) => m.kind === "storyteller");

/** The seat a member occupies, if any. */
export const seatOf = (
  state: GameState,
  member: MemberId,
): SeatId | undefined =>
  state.public.seats.find(
    (id) => state.public.seatsById[id].occupant === member,
  );

/** True if the actor is the member sitting in `seat`. */
export const occupies = (
  state: GameState,
  actor: Actor,
  seat: SeatId,
): boolean =>
  actor.kind === "member" &&
  state.public.seatsById[seat]?.occupant === actor.id;

export const seatExists = (state: GameState, seat: SeatId): boolean =>
  Object.hasOwn(state.public.seatsById, seat);

/**
 * What to show for a seat: the occupant's member name, else the storyteller's
 * label, else "" (the UI shows a placeholder for an empty seat).
 */
export function seatDisplayName(state: GameState, seat: SeatId): string {
  if (!Object.hasOwn(state.public.seatsById, seat)) return "";
  const s = state.public.seatsById[seat];
  const occupant =
    s.occupant !== null && Object.hasOwn(state.members, s.occupant)
      ? state.members[s.occupant]
      : null;
  return occupant?.name || s.label || "";
}

/**
 * The pronouns to show for a seat (#307): an occupied seat shows its
 * occupant's account pronouns ("" for none), an empty one the storyteller's
 * note (`setPronouns`).
 */
export function seatPronouns(state: GameState, seat: SeatId): string {
  if (!Object.hasOwn(state.public.seatsById, seat)) return "";
  const s = state.public.seatsById[seat];
  if (s.occupant === null) return s.pronouns;
  return Object.hasOwn(state.members, s.occupant)
    ? state.members[s.occupant].pronouns ?? ""
    : "";
}

/**
 * Where a member is: a public room, a private conversation, or null for the
 * town square.
 */
export function locationOf(state: GameState, member: MemberId): PlaceId | null {
  if (Object.hasOwn(state.roomOccupants, member)) {
    return state.roomOccupants[member];
  }
  if (Object.hasOwn(state.spectatorLocations, member)) {
    return state.spectatorLocations[member];
  }
  const found = Object.values(state.conversations.byId).find((c) =>
    c.members.includes(member),
  );
  return found?.id ?? null;
}

/** Where every member is: a place id, or null for the town square. */
export const locations = (state: GameState): Record<MemberId, PlaceId | null> =>
  Object.fromEntries(
    Object.keys(state.members).map((id) => [id, locationOf(state, id)]),
  );
