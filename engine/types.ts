/**
 * Game engine types. See docs/design/game-engine.md.
 *
 * The state is split into partitions with fixed audiences (see view.ts).
 * Everything here is plain JSON: no Maps, Dates or class instances, so state
 * can be persisted, sent over the network and deep-compared in tests.
 */

import type { Avatar } from "./avatars.ts";
import type { CharacterRules } from "./characterRules.ts";
import type { BansheeCommand } from "./slices/banshee.ts";
import type { CameraCommand } from "./slices/cameras.ts";
import type { CharacterRuleCommand } from "./slices/characterRules.ts";
import type { ChatCommand } from "./slices/chat.ts";
import type { ConversationCommand } from "./slices/conversations.ts";
import type { EndgameCommand } from "./slices/endgame.ts";
import type { GameCommand } from "./slices/game.ts";
import type { GrimoireCommand } from "./slices/grimoire.ts";
import type { MembershipCommand } from "./slices/membership.ts";
import type { NotebookCommand } from "./slices/notebook.ts";
import type { PhaseCommand } from "./slices/phase.ts";
import type { PickCommand } from "./slices/picks.ts";
import type { RoshamboCommand } from "./slices/roshambo.ts";
import type { ScriptCommand } from "./slices/script.ts";
import type { SeatCommand } from "./slices/seats.ts";
import type { StorytellerCommand } from "./slices/storytellers.ts";
import type { TellingCommand } from "./slices/telling.ts";
import type { VotingCommand } from "./slices/voting.ts";
import type { WakeCommand } from "./slices/wakes.ts";
import type { WraithCommand } from "./slices/wraith.ts";

export type SeatId = string;
export type MemberId = string;
export type RoleId = string;
export type RequestId = string;
export type ConversationId = string;
/**
 * A public room (engine/slices/conversations.ts, PUBLIC_ROOMS): a fixed
 * place anyone may walk into by day, no invite needed.
 */
export type RoomId =
  | "potion-shop"
  | "tower"
  | "cathedral"
  | "campfire"
  | "riverside";
/** Somewhere other than the town square: a private conversation or a public room. */
export type PlaceId = ConversationId | RoomId;

export type MemberKind = "storyteller" | "player" | "spectator";

export interface Member {
  id: MemberId;
  kind: MemberKind;
  name: string;
  connected: boolean;
  /**
   * The account's avatar (#150, engine/avatars.ts), set by the host; absent
   * when the account has none. Seen by whoever may see the member, so a
   * spectator's never reaches players.
   */
  avatar?: Avatar;
  /**
   * The account's pronouns (#307), set by the host: trimmed free text of 1
   * to MAX_NAME characters; absent when the account has none. Like the
   * avatar, seen by whoever may see the member, so a spectator's never
   * reaches players.
   */
  pronouns?: string;
  /**
   * A puppet player the host drives for testing (#248): only in sandbox
   * games (`public.sandbox`), added by the host, never by a command anyone
   * sends. Absent for everyone else.
   */
  bot?: true;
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
  /** Optional storyteller note for seats not claimed by a member; empty by default. */
  label: string;
  pronouns: string;
  occupant: MemberId | null;
  isDead: boolean;
  ghostVoteUsed: boolean; // today: isVoteless
  hasTwoVotes: boolean;
  /**
   * A raised hand outside a nomination. Always false while one is open:
   * then a hand is the seat's ballot (#291), which secret votes hide.
   */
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

/**
 * The storytellers' camera switches (#129), enforced by the server through
 * each member's LiveKit grant (engine/voice.ts, `canPublishVideo`).
 */
export interface CameraSettings {
  /** Every camera in the game is off. */
  off: boolean;
  /** Players whose camera a storyteller turned off; always current players. */
  blocked: MemberId[];
}

export interface Settings {
  secretVote: boolean; // today: !isVoteWatchingAllowed (Organ Grinder)
  twoVotesEnabled: boolean;
}

// ------------------------------------------------------- characters, scripts

export type Team =
  | "townsfolk"
  | "outsider"
  | "minion"
  | "demon"
  | "traveller"
  | "fabled"
  | "loric";

/** A jinx between the role that lists it and `id`. */
export interface Jinx {
  id: RoleId;
  reason: string;
}

/** A character's special UI behaviour (script tool format), kept as-is. */
export type RoleSpecial = Record<string, unknown>;

/**
 * A character definition: official (engine/reference/roles.json) or from a
 * custom script (`isCustom: true`). Night numbers are global night sheet
 * positions; 0 means the character doesn't act that night.
 */
export interface RoleDefinition {
  id: RoleId; // always in clean() form
  name: string;
  team: Team;
  edition: string; // official edition id, "fabled", "loric", "carousel" or "custom"
  ability: string;
  flavor?: string;
  firstNight: number;
  otherNight: number;
  firstNightReminder?: string;
  otherNightReminder?: string;
  reminders: string[];
  remindersGlobal?: string[];
  setup: boolean;
  special?: RoleSpecial[];
  // custom roles only
  isCustom?: true;
  image?: string | string[]; // custom artwork URL(s)
  imageAlt?: string; // generic icon by team, when there's no official art
  jinxes?: Jinx[];
}

/** The `_meta` entry of a custom script (script tool format), cleaned. */
export interface ScriptMeta {
  name?: string;
  author?: string;
  logo?: string;
  background?: string;
  almanac?: string;
  hideTitle?: boolean;
  firstNight?: string[]; // night order: role ids and night markers, clean()ed
  otherNight?: string[];
  bootlegger?: string[]; // homebrew rules; adds the Bootlegger
}

/** An official edition (engine/reference/editions.json) or a custom script's meta. */
export interface EditionMeta extends ScriptMeta {
  id: string; // official edition id, or "custom"
  description?: string;
  level?: string;
  isOfficial?: boolean;
  roles?: RoleId[]; // official editions only; use Script.roles
}

/** The script in play. Public: everyone needs it to read the grimoire. */
export interface Script {
  edition: EditionMeta;
  roles: RoleId[]; // characters on the script, without Fabled/Loric, sorted by team
  customRoles: RoleDefinition[]; // definitions of the non-official ids, including custom Fabled/Loric
}

/** Everyone can see this. Matches what today's `gs` message sends. */
export interface PublicState {
  script: Script;
  seats: SeatId[]; // seating order
  seatsById: Record<SeatId, Seat>;
  npcs: RoleId[]; // Fabled and Loric in play
  phase: { time: "day" | "night"; number: number };
  nomination: Nomination | null;
  markedSeat: SeatId | null; // on the block
  /**
   * The God of Ug's one Ug hat (#359): the seat wearing it, or null. Public
   * by design; its wearer votes twice (`seatVoteWeight`, engine/votes.ts).
   * Only while the God of Ug is in play (`npcs`), and only on a seat that
   * exists: settleUgHat (slices/seats.ts) takes it off otherwise.
   */
  ugHat: SeatId | null;
  /**
   * The seats whose Banshee the Demon killed (#351), in the order the
   * storyteller said so (setBansheeKilled): each votes twice and never
   * spends a ghost vote (`seatVoteWeight`, `ghostVoteExempt` in votes.ts).
   * Public because the ability tells everyone; nothing about a Banshee is
   * public before the storyteller uses it, so this is never derived from
   * the grimoire. Only seats that exist (settleBanshees).
   */
  bansheeKilled: SeatId[];
  /**
   * The storyteller last announced that the Banshee was killed by the Demon
   * (#351); `version` is the state version it happened at, to tell
   * announcements apart. Null when not announced, or undone.
   */
  bansheeAnnounced: { version: number } | null;
  settings: Settings;
  /**
   * Rules a character in play turns on (#349, engine/characterRules.ts): an
   * entry per rule whose character is in play, true while it's on.
   */
  characterRules: CharacterRules;
  /** Storyteller camera switches (engine/slices/cameras.ts, #129). */
  cameras: CameraSettings;
  /**
   * The storytellers with their hand raised (#277), in the order they
   * raised it: a signal on their camera tile, never a vote. Each raises and
   * lowers only their own; `lowerHands` lowers them all, and someone who
   * stops being a storyteller drops off (settleStorytellerHands).
   */
  storytellerHands: MemberId[];
  result: GameResult | null; // set by endGame; everyone learns who won
  /** The storytellers' countdown (#245), or null when none is set. */
  timer: Timer | null;
  /**
   * A pick-a-player vote with a countdown (#355, #358), or null when none
   * is open: public and live, like pointing at the table
   * (engine/slices/picks.ts). Never open with a nomination, nor at night.
   */
  pick: PickVote | null;
  /** The kinds of pick vote started this game (the Fiddler shows "used"). */
  picksRun: PickKind[];
  /**
   * The characters revealed to everyone at the end of the game (#242): the
   * grimoire's entry for each seat a storyteller revealed (revealSeat), or
   * for every seat once the whole grimoire is (revealGrimoire). Kept equal
   * to the grimoire by settleReveals (engine/slices/endgame.ts).
   */
  revealedRoles: Record<SeatId, RevealedRole>;
  /**
   * The host opened the storyteller role to claims (no storyteller connected
   * for the grace period). See engine/slices/storytellers.ts. Missing in
   * games saved before claims existed.
   */
  claimsOpen?: boolean;
  /**
   * The storyteller last announced giving back the dead's vote tokens (the
   * Ferryman, #357); `version` is the state version it happened at, to tell
   * announcements apart.
   */
  ghostVotesRestored?: { version: number } | null;
  /** Who last became a storyteller, for everyone to see. */
  storytellerNotice?: StorytellerNotice | null;
  /**
   * The newest neighbour messages, as everyone may see them (#333): which
   * seat wrote to which, and roughly how much. Never the text, its length,
   * the thread or anything about other channels. See engine/slices/chat.ts.
   */
  whispers: Whisper[];
  /**
   * A sandbox game (#248): set by the host when the game is created, for an
   * allow-listed account to test with puppet players (bots), and never
   * changed afterwards. Normal games are never sandboxes. The host keeps
   * sandbox games out of history.
   */
  sandbox: boolean;
  /**
   * The roshambo under way (#352, engine/slices/roshambo.ts), or null. Who
   * has chosen, never what: choices stay in `GameState.roshamboChoices`
   * until both are in.
   */
  roshambo: Roshambo | null;
}

export type RoshamboChoice = "rock" | "paper" | "scissors";
/** Seat `a` (the Psychopath's, when started from their token) or `b`. */
export type RoshamboSide = "a" | "b";

/** A revealed round: both choices and who won it (null: a tie). */
export interface RoshamboRound {
  round: number;
  a: RoshamboChoice;
  b: RoshamboChoice;
  winner: RoshamboSide | null;
}

/** Rock-paper-scissors between the players in two seats (#352). */
export interface Roshambo {
  /** The state version it started at: tells a restart apart. */
  id: number;
  a: SeatId;
  b: SeatId;
  /** The players in the seats when it started; it ends if either changes. */
  players: { a: MemberId; b: MemberId };
  /** Who has locked in a choice this round (never what). */
  chosen: { a: boolean; b: boolean };
  /** The round being played (1, then +1 per tie); the last one once won. */
  round: number;
  /** The newest revealed round, or null before the first reveal. */
  last: RoshamboRound | null;
  /** Who won, once someone has; the storyteller decides what happens next. */
  winner: RoshamboSide | null;
}

/**
 * Which pick vote (#355, #358): the Boomdandy's pointing (any living seat
 * can be picked; the most picked dies) or the Fiddler's (one of two
 * contenders; the most picked wins). Only the wording differs.
 */
export type PickKind = "boomdandy" | "fiddler";

/**
 * A pick vote (engine/slices/picks.ts): every seated player picks one of the
 * `candidates` and may change it until the countdown ends. Everyone sees
 * every pick, as everyone sees who points at whom at the table.
 */
export interface PickVote {
  kind: PickKind;
  /** The seats that may be picked, in seating order. */
  candidates: SeatId[];
  /** Each picker's seat to the seat it picks; a seat not here picks nobody. */
  picks: Record<SeatId, SeatId>;
  /** The countdown: 10 down to 1, then 0, when the picks lock. */
  remaining: number;
}

/** A seat's character as revealed to everyone (#242). */
export interface RevealedRole {
  roleId: RoleId;
  alignment: Alignment;
}

/** How big a neighbour message was, in buckets (`whisperSize` in chat.ts). */
export type WhisperSize = "small" | "medium" | "large";

/**
 * A neighbour message, as everyone sees it (#333): clients fly an envelope
 * from one seat to the other. Seats, not members, and nothing else.
 */
export interface Whisper {
  /** The state version the message was sent at: tells whispers apart and orders them. */
  id: number;
  from: SeatId;
  to: SeatId;
  size: WhisperSize;
}

/** Someone became a storyteller: promoted, or claiming the role. */
export interface StorytellerNotice {
  kind: "promoted" | "claimed";
  member: MemberId;
  name: string; // their name when it happened
  version: number; // the state version it happened at, to tell notices apart
}

/**
 * A countdown everyone sees (#245), set and cancelled by storytellers. Times
 * are the server's clock, in ms since the epoch; clients count down to
 * `endsAt` from their offset to that clock, so everyone agrees.
 */
export interface Timer {
  startedAt: number;
  durationMs: number;
  endsAt: number; // startedAt + durationMs
}

export type Side = "good" | "evil";

/** How the game ended. */
export interface GameResult {
  winner: Side;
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
  /** Who sat in the seats when the nomination ended (null: nobody), so history survives reseating. */
  nominatorMember: MemberId | null;
  nomineeMember: MemberId | null;
  day: number; // the phase number the nomination was made in
  votes: Record<SeatId, 0 | 1 | 2>; // counted seats only
  voters: string[]; // names of those who voted, once per vote
  voterMembers: (MemberId | null)[]; // the members behind `voters`, same order
  count: number;
  majority: number;
  kind: "execution" | "exile";
  secret: boolean;
  at?: number; // when it ended (ms since the epoch), if the host said
}

/** Storytellers only, until revealed at the end of the game. */
export interface Grimoire {
  roles: Record<SeatId, { roleId: RoleId; alignment: Alignment }>;
  reminders: Record<SeatId, Reminder[]>;
  bluffs: [RoleId | null, RoleId | null, RoleId | null];
  nightProgress: Record<SeatId, Record<RoleId, boolean>>; // today: hasResponded
  voteHistory: VoteRecord[];
  revealed: boolean;
  /**
   * Hidden character rules (#356, engine/characterRules.ts): an entry per
   * hidden rule whose character is in play, true while it's on. Never in a
   * player's view, not even a revealed grimoire's.
   */
  characterRules: CharacterRules;
  /**
   * Dead seats whose vote token a secret vote spent today (#356, #361):
   * players and spectators see those tokens unspent (but each their own)
   * until night falls, so a secret vote doesn't show who voted. Kept to
   * seats whose token is still spent (settleSecretGhostVotes). Never in a
   * player's view.
   */
  secretGhostVotes: SeatId[];
}

/**
 * The Grimoire as a storyteller showed it to one player (#353, the Spy and
 * the Widow): a snapshot of what the physical Grimoire holds, the seats'
 * characters with their alignments, the reminder tokens and the Demon
 * bluffs, taken when shown. Never the vote history or the night sheet's
 * checkmarks, and nothing else storyteller-only.
 */
export interface GrimoireSnapshot {
  roles: Grimoire["roles"];
  reminders: Grimoire["reminders"];
  bluffs: Grimoire["bluffs"];
}

/**
 * A Grimoire shown to the player in `seat` (engine/slices/telling.ts). It
 * ends when a storyteller hides it, the player closes it, the phase changes
 * (dawn) or the player leaves the seat (settleShownGrimoires).
 */
export interface ShownGrimoire {
  seat: SeatId;
  /** The phase it was shown in. */
  phase: { time: "day" | "night"; number: number };
  grimoire: GrimoireSnapshot;
}

// ------------------------------------------------------------ night wakes

/** A quick reply chip (#389): Got it, Yes, No, Good, Evil. */
export type WakeReply = "gotIt" | "yes" | "no" | "good" | "evil";
/** An info card chip (#389), in the storyteller's panel's order. */
export type WakeCard =
  | "useAbility"
  | "makeChoice"
  | "notInPlay"
  | "thisIsDemon"
  | "yourMinions"
  | "youAre"
  | "thisPlayerIs"
  | "selectedYou";

/** A chip as a storyteller sends it (engine/slices/wakes.ts). */
export type WakeChipInput =
  | { kind: "reply"; reply: WakeReply }
  | { kind: "number"; value: number }
  | { kind: "seat"; seat: SeatId }
  | { kind: "character"; role: RoleId }
  | { kind: "text"; text: string }
  | { kind: "card"; card: WakeCard };

/** A chip as a player answers with it: Got it, Yes, No, a player, a character, text. */
export type WakeAnswerInput =
  | { kind: "reply"; reply: "gotIt" | "yes" | "no" }
  | { kind: "seat"; seat: SeatId }
  | { kind: "character"; role: RoleId }
  | { kind: "text"; text: string };

/**
 * A chip as stored: a seat carries its name when sent (the occupant's, else
 * its label), so a later move doesn't change what was said; text is cleaned.
 */
export type WakeChip =
  | Exclude<WakeChipInput, { kind: "seat" }>
  | { kind: "seat"; seat: SeatId; name: string };

/**
 * A wake's metadata (#389): who was woken, where, when, and whether they
 * still have to answer. Kept apart from its content so a view can hold one
 * without the other (`wakeVisibility` in engine/slices/wakes.ts).
 */
export interface WakeMeta {
  /** The version it was sent at; players woken together share it. */
  id: number;
  /** The player it was sent to. */
  to: MemberId;
  /** Their seat when it was sent; it closes if they leave it. */
  seat: SeatId;
  /** The phase it was sent in. */
  phase: { time: "day" | "night"; number: number };
  /** Shown to the player, waiting for an answer. */
  open: boolean;
  /**
   * The version it was answered or closed at (dismissed, replaced, its
   * player gone); null while open. With `id`, when it happened, so who may
   * see it can depend on that (`wakeVisibility`).
   */
  closedAt: number | null;
}

/** What a wake said, and what its player answered (#389). */
export interface WakeContent {
  message: WakeChip[];
  /** The player's answer, once they answered. */
  answer: WakeChip[] | null;
}

/**
 * One player woken by a storyteller (#389, engine/slices/wakes.ts): an
 * entry in the game's ordered wake log.
 */
export interface Wake extends WakeMeta {
  content: WakeContent;
}

/**
 * A wake as a view holds it: its metadata, and its content only when the
 * viewer may see that too (`wakeVisibility`: "full"); null for "meta".
 */
export interface WakeView extends WakeMeta {
  content: WakeContent | null;
  /**
   * The Wraith saw this wake with its eyes open, and was caught (#354): in
   * the woken player's view (they're told) and storytellers', never anyone
   * else's (not the Wraith's). Absent otherwise.
   */
  wraithSaw?: true;
}

/**
 * How much of a wake a viewer sees (`wakeVisibility`, engine/slices/wakes.ts):
 * nothing, all of it, or for a Wraith (#354) what its eyes let it see at
 * each moment: when it was sent (`sent`: "meta", who; "full", what too) and
 * when it was answered or closed (`closed`: "none", not seen, so it still
 * looks open to them; "meta", that it closed; "full", the answer too).
 */
export type WakeSight =
  | "none"
  | "full"
  | { sent: "meta" | "full"; closed: "none" | "meta" | "full" };

// ------------------------------------------------------------ the Wraith

/**
 * The Wraith's eyes at night (#354): closed (sees nothing), peeking (sees
 * who was woken) or open (sees what they were shown and answered).
 */
export type WraithMode = "closed" | "peek" | "open";

/** A Wraith's switch to `mode`, at the version that made it. */
export interface WraithSwitch {
  at: number;
  mode: WraithMode;
}

/** One catch roll (#354): the Wraith watched a wake with its eyes open. */
export interface WraithRoll {
  /** The wake (its `id` and `to`). */
  id: number;
  to: MemberId;
  /** The Wraith who watched. */
  wraith: MemberId;
  /** 0 to 99; caught when below the catch chance. */
  roll: number;
  /** The catch chance it was rolled against, in percent. */
  chance: number;
  caught: boolean;
}

/**
 * How the Wraith plays in this game, the storytellers' choice (#395):
 * "screen" watches the on-screen night wakes (#354); "voice" listens in on
 * the storytellers' private night chats (engine/wraithChats.ts).
 */
export type WraithStyle = "screen" | "voice";

/**
 * A Wraith listening in on night chats (#395): hidden ("peek"), or openly
 * ("open": the Wraith chose to be obvious, no catch roll).
 */
export type WraithListening = "peek" | "open";

/**
 * What the storytellers are told when they invite a player into a night
 * chat a Wraith listens in on (#395): an evil player (no roll: the Wraith is
 * always pulled in), an obvious Wraith (no roll either), or a good player's
 * catch roll. `pullIn`: the app suggests pulling the Wraith in. The
 * storytellers decide; nothing happens by itself.
 */
export interface WraithCheck {
  conversation: ConversationId;
  /** The player invited. */
  to: MemberId;
  /** The Wraith listening. */
  wraith: MemberId;
  why: "evil" | "obvious" | "roll";
  /** 0 to 99 for a roll (caught below the chance); else null. */
  roll: number | null;
  /** The chance a roll was against, in percent; else null. */
  chance: number | null;
  pullIn: boolean;
}

/**
 * A Wraith a storyteller pulled into a night chat (#395): it is a member
 * there, seen and heard, until none of `with` (the players it was pulled
 * in with) is in it or invited to it, and then goes back to the town
 * square, listening hidden again.
 */
export interface WraithPull {
  conversation: ConversationId;
  with: MemberId[];
}

/**
 * The Wraith's hidden state (#354, engine/slices/wraith.ts): storytellers
 * only. A Wraith's view holds only its own current mode (`wraithMode`), a
 * caught player's only the notice on their wake.
 */
export interface WraithState {
  /** Percent (0 to 100) that a wake watched with open eyes is caught. */
  catchChance: number;
  /** Screen (wakes, #354) or voice (night chats, #395). */
  style: WraithStyle;
  /**
   * Voice style (#395): each Wraith listening in on the storytellers' night
   * chats, and how. Absent: eyes closed. Cleared at every change of phase.
   */
  listening: Record<MemberId, WraithListening>;
  /** Voice style: what the storytellers were told per invite, this night. */
  checks: WraithCheck[];
  /** Voice style: each Wraith pulled into a night chat, and with whom. */
  pulled: Record<MemberId, WraithPull>;
  /**
   * Each Wraith player's mode switches, oldest first: what they saw of a
   * wake depends on their mode when it happened (`wraithModeAt`).
   */
  modes: Record<MemberId, WraithSwitch[]>;
  /** The catch rolls, oldest first, for wakes still in the log. */
  rolls: WraithRoll[];
}

/** What a player has been told. Visible to that player and storytellers. */
export interface ToldInfo {
  roleId: RoleId | null;
}

/**
 * A player's own grimoire. Only that player ever sees it, not even
 * storytellers: `view` is what keeps it private.
 */
export interface Notebook {
  roles: Record<SeatId, RoleId>;
  reminders: Record<SeatId, Reminder[]>;
  notes: string;
  alignments?: Record<SeatId, Alignment>; // the player's guesses
  bluffs?: RoleId[]; // their "other characters" slots
}

export interface PromotionRequest {
  id: RequestId;
  kind: "promotion";
  from: MemberId; // the storyteller asking
  to: MemberId; // the player or spectator asked
}

export type Request = PromotionRequest;

// ------------------------------------------------------------ conversations

/**
 * A private conversation. Everyone not in one is in the town square. Only
 * storytellers and players are listed, never spectators: their locations are
 * in `GameState.spectatorLocations`.
 */
export interface Conversation {
  id: ConversationId;
  members: MemberId[]; // storytellers and players, in arrival order
  createdBy: MemberId | null; // null once they left the game or became a spectator
}

/** `from` asks `to` into a conversation; `to` moves only if they accept. */
export interface ConversationInvite {
  id: RequestId;
  conversation: ConversationId;
  from: MemberId;
  to: MemberId;
}

/** A player asks to join a conversation; any one of its members can approve. */
export interface JoinRequest {
  id: RequestId;
  conversation: ConversationId;
  from: MemberId;
}

/**
 * Who is talking with whom. Everyone sees every conversation and its members;
 * invites and join requests only if they concern them (see view.ts). Never
 * holds a spectator.
 */
export interface Conversations {
  byId: Record<ConversationId, Conversation>;
  invites: ConversationInvite[];
  joinRequests: JoinRequest[];
}

// ---------------------------------------------------------------- text chat

/**
 * Text chat channels (#112, engine/slices/chat.ts):
 * - `public`: everyone reads; players and storytellers post.
 * - `neighbour`: two players in adjacent seats, and every storyteller.
 * - `storyteller`: one player and every storyteller (one thread per player).
 * - `spectators`: spectators and storytellers; players never see it.
 */
export type ChatChannel = "public" | "neighbour" | "storyteller" | "spectators";

/**
 * `public`, `spectators`, `st:<player>` or `dm:<a>:<b>` (the two players'
 * ids, sorted). Derived from who is in the thread, never from a counter, so
 * an id reveals nothing about threads the viewer can't read.
 */
export type ChatThreadId = string;

export interface ChatMessage {
  /** Its number in its thread (1, 2, ...): per thread, so it counts nothing else. */
  n: number;
  /**
   * Who sent it; null once players can no longer see them: they left the
   * game, were removed, or (outside the spectator room) became a spectator.
   * The cases look alike, so players never learn who became a spectator.
   */
  from: MemberId | null;
  /** Their name when they sent it; kept when `from` becomes null. */
  name: string;
  /** What they were when they sent it. */
  kind: MemberKind;
  /** Plain text, trimmed, 1 to MAX_CHAT_TEXT characters; "" once removed. */
  text: string;
  /** A storyteller removed it: a tombstone, the text is gone. */
  removed: boolean;
  /** The phase it was sent in. */
  phase: { time: "day" | "night"; number: number };
}

export interface ChatThread {
  id: ChatThreadId;
  channel: ChatChannel;
  /** `neighbour`: the two players (sorted); `storyteller`: the player; else []. */
  players: MemberId[];
  /** The next message's `n`. */
  next: number;
  /** The newest MAX_THREAD_MESSAGES, oldest first. */
  messages: ChatMessage[];
}

export interface GameState {
  version: number; // +1 per applied command
  nextId: number; // deterministic ids for seats and requests
  gameNumber: number; // 1 for the first game; resetGame starts the next
  members: Record<MemberId, Member>;
  public: PublicState;
  ballots: Ballots;
  grimoire: Grimoire;
  told: Record<MemberId, ToldInfo>;
  /**
   * The Grimoire shown to one player (#353), by that player. Only that
   * player's view holds it, and only the snapshot: every other view,
   * storytellers' included, is the same as if nothing were shown, so nobody
   * can tell it's happening (view.ts).
   */
  shownGrimoires: Record<MemberId, ShownGrimoire>;
  notebooks: Record<MemberId, Notebook>;
  requests: Request[];
  conversations: Conversations;
  /** Spectators in a private conversation (absent: the town square). Storytellers only. */
  spectatorLocations: Record<MemberId, ConversationId>;
  /**
   * Who is in which public room (absent: the town square or a private
   * conversation), whatever their kind. Only storytellers see the
   * spectators here (view.ts).
   */
  roomOccupants: Record<MemberId, RoomId>;
  /**
   * Spectators' opaque identities in the voice room (engine/voice.ts), and
   * retired ones. Never sent to anyone: views hold only the voice lists
   * derived from it.
   */
  voiceListeners: VoiceListener[];
  /** Text chat threads by id. A view holds only those its viewer may read. */
  chat: Record<ChatThreadId, ChatThread>;
  /**
   * Unrevealed roshambo choices (#352) by participant. Nobody's view holds
   * one but the chooser's own, storytellers' included; both move to
   * `public.roshambo.last` together.
   */
  roshamboChoices: Record<MemberId, RoshamboChoice>;
  /**
   * Night wakes (#389), oldest first: the storytellers' night log. Only
   * storytellers' views hold it whole; a player's holds only the wakes sent
   * to them, so nobody else can tell anyone was woken.
   */
  wakes: Wake[];
  /**
   * The Wraith (#354): its modes and catch rolls. Storytellers only; a
   * Wraith sees its own mode, a caught player that they were seen.
   */
  wraith: WraithState;
}

/**
 * A listener id in the voice room: whose it is (null once retired) and the
 * place whose speakers allow it (null: the town square).
 */
export interface VoiceListener {
  id: string;
  member: MemberId | null;
  at: PlaceId | null;
}

/**
 * A viewer's voice instructions (engine/voice.ts). Identities are member
 * ids, except spectators', which are opaque listener ids.
 */
export interface VoiceView {
  /**
   * The viewer's identity in the session's voice room; null for a
   * spectator who hasn't one yet (the server assigns it with their token).
   */
  identity: string | null;
  /** False for spectators: they listen only. */
  canPublish: boolean;
  /** Who may subscribe to the viewer's microphone (their allow list). */
  hearers: string[];
  /** Whose microphones the viewer should subscribe to. */
  hearing: string[];
  /**
   * The viewer may publish their camera now (#129): never a spectator, and
   * not while the storytellers turned cameras off (for everyone or for
   * them), nor at night outside a storyteller conversation. The server
   * grants the camera source in LiveKit exactly when this is true.
   */
  canPublishVideo: boolean;
  /** Who may subscribe to the viewer's camera (empty unless canPublishVideo). */
  viewers: string[];
  /** Whose cameras the viewer should subscribe to. */
  seeing: string[];
  /**
   * A Wraith listening in on night chats (#395): a second, hidden and
   * listen-only connection to the room as `identity` (PEEK_IDENTITY), whose
   * microphones and cameras it takes. Null for everyone else.
   */
  peek?: PeekView | null;
}

/** The Wraith's hidden connection (#395): see `VoiceView.peek`. */
export interface PeekView {
  identity: string;
  /** Whose microphones it should subscribe to. */
  hearing: string[];
  /** Whose cameras it should subscribe to. */
  seeing: string[];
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
  /**
   * The Grimoire a storyteller is showing this player (#353), as it was when
   * shown; null for everyone else, always (storytellers included).
   */
  shownGrimoire: GrimoireSnapshot | null;
  notebook: Notebook | null;
  requests: Request[];
  conversations: Conversations;
  spectatorLocations: Record<MemberId, ConversationId>;
  /**
   * Who is in which public room: everyone for a storyteller; for anyone
   * else the storytellers and players there, and the viewer themselves.
   */
  roomOccupants: Record<MemberId, RoomId>;
  /** Null for a viewer who isn't a member. */
  voice: VoiceView | null;
  /** Only the chat threads this viewer may read (see chatFor in view.ts). */
  chat: Record<ChatThreadId, ChatThread>;
  /** The game's number (1, then +1 per resetGame): public, e.g. to key unread state. */
  gameNumber: number;
  /**
   * Who is on the block today (#297), derived from the vote history for each
   * view (blockFor in view.ts): totals only, never ballots or the history.
   * Null for a player or spectator when a vote today was secret.
   */
  block: Block | null;
  /**
   * The viewer's own unrevealed roshambo choice (#352), or null. Never
   * anyone else's, whoever the viewer is.
   */
  roshamboChoice: RoshamboChoice | null;
  /**
   * Night wakes (#389), oldest first, as `wakeVisibility` allows: every one
   * for a storyteller (the night log), only those sent to them for a
   * player, none for anyone else.
   */
  wakes: WakeView[];
  /**
   * The Wraith (#354): its whole state for storytellers, null for anyone
   * else.
   */
  wraith: WraithState | null;
  /**
   * The viewer's own eyes, while they're a Wraith who may open them (at
   * night, the rule on); null for everyone else.
   */
  wraithMode: WraithMode | null;
  /**
   * How the viewer plays as a Wraith (#395), while `wraithMode` isn't
   * null; null for everyone else.
   */
  wraithStyle: WraithStyle | null;
}

/** Today's block: see `dayBlocks` in votes.ts. */
export interface Block {
  /** Who is on the block, with their count, or nobody. */
  onBlock: { seat: SeatId; name: string; votes: number } | null;
  /** The highest count today that reached its majority, or null. */
  highest: number | null;
  /** Whether `highest` is tied: nobody is on the block. */
  tied: boolean;
}

/**
 * What the read-only helpers (vote maths, night order) read: a `GameState`
 * or any `GameView`, so the UI can pass its view directly. The grimoire is
 * null in a player's view; the helpers then see no characters.
 */
export interface GameData {
  readonly public: PublicState;
  readonly ballots: Ballots;
  readonly grimoire: Grimoire | null;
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
  | PickCommand
  | VotingCommand
  | ScriptCommand
  | EndgameCommand
  | NotebookCommand
  | StorytellerCommand
  | GameCommand
  | ConversationCommand
  | ChatCommand
  | CameraCommand
  | RoshamboCommand
  | CharacterRuleCommand
  | BansheeCommand
  | WakeCommand
  | WraithCommand;

export type CommandType = Command["type"];
export type CommandOf<T extends CommandType> = Extract<Command, { type: T }>;

// ---------------------------------------------------------------- effects

/** Side effects for the host (browser or server) to perform. */
export type Effect =
  | {
      type: "notify";
      to: MemberId;
      reason: "characterSent" | "promotion" | "recall";
    }
  | { type: "voteClock"; action: "schedule"; afterMs: number } // then send tickVote
  | { type: "voteClock"; action: "cancel" }
  // the pick vote's countdown (#355): one single-shot timer, then send tickPick
  | { type: "pickClock"; action: "schedule"; afterMs: number }
  | { type: "pickClock"; action: "cancel" }
  | { type: "analytics"; event: string; params: Record<string, unknown> }
  // someone became a storyteller (promotion or claim); public
  | ({ type: "storytellerChanged" } & Omit<StorytellerNotice, "version">)
  // endGame's record for the server to store: what history needs, and secret
  // (characters), so hosts never forward it to clients
  | ({ type: "gameEnded" } & GameRecord)
  // someone moved (or joined or left the game): where everyone now is, null
  // meaning the town square, for the voice layer to recompute who hears whom.
  // It holds spectators' locations, so hosts never forward it to clients
  | {
      type: "conversationsChanged";
      locations: Record<MemberId, PlaceId | null>;
    }
  // a chat message was sent, for the server's history ("track everything,
  // don't surface"). It may name spectators and private threads, so hosts
  // never forward it to clients
  | ({
      type: "chatMessage";
      gameNumber: number;
      thread: ChatThreadId;
      channel: ChatChannel;
      players: MemberId[];
    } & Omit<ChatMessage, "removed">)
  // a storyteller removed a message: history marks it (never forwarded)
  | {
      type: "chatMessageRemoved";
      gameNumber: number;
      thread: ChatThreadId;
      n: number;
      by: MemberId;
    };

/** One member's part in a finished game. */
export interface GameParticipant {
  member: MemberId;
  name: string; // their display name at the end
  kind: MemberKind;
  seat: SeatId | null; // players only, while they hold a seat
  seatIndex: number | null; // position in the seating order
  character: RoleId | null; // what the grimoire says they were
  toldCharacter: RoleId | null; // what they were told they were
  alignment: Side | null; // resolved (see engine/result.ts); null if unknown
  isDead: boolean;
  result: "win" | "loss" | null; // null for storytellers, spectators, unknown
}

/** Everything the server needs to write a finished game to history. */
export interface GameRecord {
  gameNumber: number;
  winner: Side;
  script: Script;
  participants: GameParticipant[];
  votes: VoteRecord[];
}

export type ApplyResult =
  | { ok: true; state: GameState; effects: Effect[] }
  | { ok: false; error: string };
