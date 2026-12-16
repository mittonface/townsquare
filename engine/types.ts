/**
 * Game engine types. See docs/design/game-engine.md.
 *
 * The state is split into partitions with fixed audiences (see view.ts).
 * Everything here is plain JSON: no Maps, Dates or class instances, so state
 * can be persisted, sent over the network and deep-compared in tests.
 */

import type { EndgameCommand } from "./slices/endgame.ts";
import type { GrimoireCommand } from "./slices/grimoire.ts";
import type { MembershipCommand } from "./slices/membership.ts";
import type { NotebookCommand } from "./slices/notebook.ts";
import type { PhaseCommand } from "./slices/phase.ts";
import type { ScriptCommand } from "./slices/script.ts";
import type { SeatCommand } from "./slices/seats.ts";
import type { StorytellerCommand } from "./slices/storytellers.ts";
import type { TellingCommand } from "./slices/telling.ts";
import type { VotingCommand } from "./slices/voting.ts";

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
  inProgress: boolean; // the vote clock is running, paused or counting down
  countingDown: boolean; // the pre-start pause before locking begins
  paused: boolean;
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
  nominatorName: string; // names as they were when the nomination ended
  nomineeName: string;
  votes: Record<SeatId, 0 | 1 | 2>; // counted seats only
  voters: string[]; // names of those who voted, once per vote
  count: number;
  majority: number;
  kind: "execution" | "exile";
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

/**
 * Every command, composed from the slices in engine/slices/. Each slice file
 * owns its own union; add commands there, not here.
 */
export type Command =
  | MembershipCommand
  | SeatCommand
  | GrimoireCommand
  | TellingCommand
  | PhaseCommand
  | VotingCommand
  | ScriptCommand
  | EndgameCommand
  | NotebookCommand
  | StorytellerCommand;

export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

// ---------------------------------------------------------------- effects

/** Side effects for the host (browser or server) to perform. */
export type Effect =
  | { type: "notify"; to: MemberId; reason: "characterSent" | "promotion" }
  | { type: "voteClock"; action: "schedule"; afterMs: number } // then send tickVote
  | { type: "voteClock"; action: "cancel" }
  | { type: "analytics"; event: string; params: Record<string, unknown> };

export type ApplyResult =
  | { ok: true; state: GameState; effects: Effect[] }
  | { ok: false; error: string };
