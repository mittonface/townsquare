/**
 * Game engine types. See docs/design/game-engine.md.
 *
 * The state is split into partitions with fixed audiences (see view.ts).
 * Everything here is plain JSON: no Maps, Dates or class instances, so state
 * can be persisted, sent over the network and deep-compared in tests.
 */

export type SeatId = string;
export type MemberId = string;
export type RoleId = string;
export type RequestId = string;

export type MemberKind = "storyteller" | "player" | "spectator";

export interface Member {
  id: MemberId;
  kind: MemberKind;
  name: string;
  connected: boolean;
}

/** Who is issuing a command. `system` is the host (timers, connections). */
export type Actor = { kind: "system" } | { kind: "member"; id: MemberId };

export type Alignment = 0 | 1 | 2; // default, good, evil (today's alignmentIndex)

export interface Reminder {
  roleId: RoleId; // the character the reminder belongs to, or "custom"
  text: string;
}

export interface Seat {
  id: SeatId;
  name: string;
  pronouns: string;
  occupant: MemberId | null;
  isDead: boolean;
  ghostVoteUsed: boolean; // today: isVoteless
  hasTwoVotes: boolean;
  handRaised: boolean;
  travellerRole: RoleId | null; // Travellers are public
}

export interface Nomination {
  nominator: SeatId;
  nominee: SeatId;
  inProgress: boolean;
  lockedUpTo: number; // today: lockedVote; 0 = nothing locked yet
  speedMs: number;
}

export interface Settings {
  allowSelfNaming: boolean;
  secretVote: boolean; // today: !isVoteWatchingAllowed (Organ Grinder)
  twoVotesEnabled: boolean;
}

/** Everyone can see this. Matches what today's `gs` message sends. */
export interface PublicState {
  script: { editionId: string };
  seats: SeatId[]; // seating order
  seatsById: Record<SeatId, Seat>;
  npcs: RoleId[]; // Fabled and Loric in play
  phase: { time: "day" | "night"; number: number };
  nomination: Nomination | null;
  markedSeat: SeatId | null; // on the block
  settings: Settings;
}

/** Votes for the current nomination; visibility depends on secretVote. */
export interface Ballots {
  votes: Record<SeatId, 0 | 1 | 2>;
}

export interface VoteRecord {
  nominator: SeatId;
  nominee: SeatId;
  votes: Record<SeatId, 0 | 1 | 2>;
  secret: boolean;
}

/** Storytellers only, until revealed at the end of the game. */
export interface Grimoire {
  roles: Record<SeatId, { roleId: RoleId; alignment: Alignment }>;
  reminders: Record<SeatId, Reminder[]>;
  bluffs: [RoleId | null, RoleId | null, RoleId | null];
  nightProgress: Record<SeatId, Record<RoleId, boolean>>; // today: hasResponded
  voteHistory: VoteRecord[];
  revealed: boolean;
}

/** What a player has been told. Visible to that player and storytellers. */
export interface ToldInfo {
  roleId: RoleId | null;
}

/**
 * A player's own grimoire. Only that player ever sees it, not even
 * storytellers. On the server it is opaque ciphertext; locally it is plain.
 */
export type Notebook =
  | { encrypted: string }
  | {
      roles: Record<SeatId, RoleId>;
      reminders: Record<SeatId, Reminder[]>;
      notes: string;
    };

export interface PromotionRequest {
  id: RequestId;
  kind: "promotion";
  from: MemberId; // the storyteller asking
  to: MemberId; // the player or spectator asked
}

export type Request = PromotionRequest;

export interface GameState {
  version: number; // +1 per applied command
  nextId: number; // deterministic ids for seats and requests
  members: Record<MemberId, Member>;
  public: PublicState;
  ballots: Ballots;
  grimoire: Grimoire;
  told: Record<MemberId, ToldInfo>;
  notebooks: Record<MemberId, Notebook>;
  requests: Request[];
}

/** What one viewer is allowed to see. Built from whole partitions. */
export interface GameView {
  version: number;
  me: Member | null;
  members: Member[];
  public: PublicState;
  ballots: Ballots;
  grimoire: Grimoire | null;
  told: Record<MemberId, ToldInfo>;
  notebook: Notebook | null;
  requests: Request[];
}

// ---------------------------------------------------------------- commands

export type Command =
  // membership (issued by the host when people connect)
  | { type: "addMember"; member: Omit<Member, "connected"> }
  | { type: "setConnected"; member: MemberId; connected: boolean }
  // seats
  | { type: "addSeat"; name: string }
  | { type: "removeSeat"; seat: SeatId }
  | { type: "renameSeat"; seat: SeatId; name: string }
  | { type: "claimSeat"; seat: SeatId | null }
  | { type: "setDead"; seat: SeatId; isDead: boolean }
  | { type: "raiseHand"; seat: SeatId; raised: boolean }
  // grimoire
  | { type: "assignRole"; seat: SeatId; roleId: RoleId | null }
  | { type: "addReminder"; seat: SeatId; reminder: Reminder }
  | { type: "removeReminder"; seat: SeatId; index: number }
  // telling players what they are
  | { type: "sendCharacters"; overrides?: Record<SeatId, RoleId | null> }
  // phase and settings
  | { type: "setPhase"; time: "day" | "night" }
  | { type: "setSetting"; key: keyof Settings; value: boolean }
  // voting
  | { type: "nominate"; nominator: SeatId; nominee: SeatId }
  | { type: "vote"; seat: SeatId; value: 0 | 1 | 2 }
  | { type: "endNomination" }
  // end of game
  | { type: "revealGrimoire" }
  // a player's own grimoire
  | { type: "saveNotebook"; notebook: Notebook }
  // storytellers
  | { type: "requestPromotion"; member: MemberId }
  | { type: "respondToPromotion"; request: RequestId; accept: boolean }
  | { type: "removeStoryteller"; member: MemberId }
  | { type: "stepDown" };

export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

// ---------------------------------------------------------------- effects

/** Side effects for the host (browser or server) to perform. */
export type Effect =
  | { type: "notify"; to: MemberId; reason: "characterSent" | "promotion" }
  | { type: "analytics"; event: string; params: Record<string, unknown> };

export type ApplyResult =
  | { ok: true; state: GameState; effects: Effect[] }
  | { ok: false; error: string };
