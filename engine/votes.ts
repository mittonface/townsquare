/**
 * Vote maths: voting order, counting and who can still vote. Voting starts
 * with the seat after the nominee and ends with the nominee. `lockedUpTo`
 * counts locked seats in that order: 0 means nothing is locked (every vote
 * counts), 1 means voting has just begun, and `seatCount + 1` means every
 * seat is locked and the vote is finished.
 */
import { ruleActive } from "./characterRules.ts";
import type {
  Block,
  GameData,
  GameState,
  SeatId,
  VoteRecord,
} from "./types.ts";

/** Position of `seatIndex` in voting order (0 = votes first). */
export const votingPosition = (
  seatIndex: number,
  nomineeIndex: number,
  seatCount: number,
): number => (seatIndex - 1 + seatCount - nomineeIndex) % seatCount;

/** Whether a seat's vote is not yet locked in. */
export const canStillVote = (
  seatIndex: number,
  nomineeIndex: number,
  lockedUpTo: number,
  seatCount: number,
): boolean =>
  votingPosition(seatIndex, nomineeIndex, seatCount) >= lockedUpTo - 1;

/** Seats in voting order: the seat after the nominee first, the nominee last. */
export const votingOrder = (seats: SeatId[], nominee: SeatId): SeatId[] => {
  const i = seats.indexOf(nominee);
  return [...seats.slice(i + 1), ...seats.slice(0, i + 1)];
};

/** Seats whose votes count so far: all while nothing is locked, else the locked ones. */
export const countedSeats = (state: Pick<GameData, "public">): SeatId[] => {
  const nomination = state.public.nomination;
  if (!nomination) return [];
  const order = votingOrder(state.public.seats, nomination.nominee);
  return nomination.lockedUpTo
    ? order.slice(0, nomination.lockedUpTo - 1)
    : order;
};

/** Total votes counted so far; a two-vote seat's ballot counts 2. */
export const voteCount = (
  state: Pick<GameData, "public" | "ballots">,
): number =>
  countedSeats(state).reduce((n, s) => n + (state.ballots.votes[s] ?? 0), 0);

/**
 * Whether the Voudon's rules (#350) are on. A public rule (the Voudon is a
 * Traveller), so this needs public state only and a view answers the same.
 */
export const voudonRulesOn = (state: Pick<GameData, "public">): boolean =>
  state.public.characterRules?.voudon === true;

/**
 * Votes needed to pass: half the living (everyone, for an exile) rounded up,
 * and never less than 1 (#350: going on the block always takes a vote, even
 * with nobody left alive). Under the Voudon's rules (#350) an execution
 * needs no majority, just that one vote.
 */
export const majority = (
  state: Pick<GameData, "public">,
  exile: boolean,
): number => {
  if (!exile && voudonRulesOn(state)) return 1;
  const { seats, seatsById } = state.public;
  const voters = seats.filter((s) => exile || !seatsById[s].isDead).length;
  return Math.max(1, Math.ceil(voters / 2));
};

/** Exiles are for Travellers, who are public. */
export const isExile = (
  state: Pick<GameData, "public">,
  nominee: SeatId,
): boolean => state.public.seatsById[nominee]?.travellerRole != null;

// ------------------------------------------------------ the Voudon's rules (#350)

/**
 * Whether the open nomination is voted under the Voudon's rules: the rule
 * is on (engine/characterRules.ts) and it's an execution (exiles are as
 * usual). Public state only (the Voudon is a Traveller), so a view answers
 * the same as the state.
 */
export function voudonVoting(state: Pick<GameData, "public">): boolean {
  const nomination = state.public.nomination;
  return (
    !!nomination && !isExile(state, nomination.nominee) && voudonRulesOn(state)
  );
}

/**
 * Whether `seat` may not vote in the open nomination because of the
 * Voudon's rules: only the Voudon and the dead vote. Nobody, storytellers
 * included, can give such a seat a vote (slices/voting.ts `castVote`), and a
 * ballot it had is dropped when the rules start (`settleRules`).
 */
export function barredByVoudon(
  state: Pick<GameData, "public">,
  seat: SeatId,
): boolean {
  const s = state.public.seatsById[seat];
  return (
    !!s && voudonVoting(state) && !s.isDead && s.travellerRole !== "voudon"
  );
}

// ------------------------------------------------------- votes per seat (#359)

/** The God of Ug (Loric), whose Ug hat makes its wearer vote twice. */
export const GOD_OF_UG = "godofug";

/**
 * How many votes `seat` has: 2 or 1. Every rule giving a seat a second vote
 * adds its source here, tracked on its own so that taking one source away
 * never clobbers another:
 *
 * - `hasTwoVotes`: the storyteller's own Voting Twice toggle (setTwoVotes),
 *   cleared for every seat when `settings.twoVotesEnabled` is turned off;
 * - the Ug hat (`public.ugHat`, #359): its wearer votes twice while wearing
 *   it, whatever `twoVotesEnabled` says (giving the hat turns it on, for the
 *   storyteller's convenience; turning it off leaves the hat's vote alone);
 * - a Banshee killed by the Demon (`public.bansheeKilled`, #351), likewise
 *   apart from `twoVotesEnabled`.
 *
 * `castVote` (a ballot of 2 needs 2 here), the invariants and the clients'
 * vote buttons all read this, never `hasTwoVotes` alone. Public state only,
 * so a view answers the same as the state.
 */
export function seatVoteWeight(
  state: Pick<GameData, "public">,
  seat: SeatId,
): 1 | 2 {
  const s = state.public.seatsById[seat];
  if (!s) return 1;
  return s.hasTwoVotes ||
    state.public.ugHat === seat ||
    isBansheeKilled(state, seat)
    ? 2
    : 1;
}

// --------------------------------------------------------------- the Banshee (#351)

/** The Banshee (experimental Townsfolk). */
export const BANSHEE = "banshee";

/**
 * Whether the storyteller said `seat`'s Banshee was killed by the Demon
 * (#351): public state, set only by `setBansheeKilled`, never derived from
 * the grimoire, so a view answers the same as the state.
 */
export const isBansheeKilled = (
  state: Pick<GameData, "public">,
  seat: SeatId,
): boolean => (state.public.bansheeKilled ?? []).includes(seat);

/**
 * Whether `seat` votes while dead without vote tokens: it never spends a
 * ghost vote, and can vote on every nomination. A Banshee killed by the
 * Demon (#351). Public state only, so clients can tell too.
 */
export const ghostVoteExempt = (
  state: Pick<GameData, "public">,
  seat: SeatId,
): boolean => isBansheeKilled(state, seat);

// ------------------------------------------------------------ ghost votes (#361)

/**
 * Whether `seat` votes with a ghost vote: dead, and not exempt from vote
 * tokens. Such a seat spends its token when a recorded execution vote counts
 * its hand (`ghostVotesSpent`), and can't vote again once it's spent
 * (`cannotVote` in slices/voting.ts) except on an exile.
 *
 * The exemption hook: rules that let the dead vote without spending a
 * token add their case here: a Banshee killed by the Demon (#351,
 * `ghostVoteExempt`, public) and the Voudon's rules (#350: while they're on,
 * the dead vote freely). It takes the whole state, grimoire included,
 * because an exemption can hang on a hidden character; so it is the
 * engine's call alone, never a view's.
 */
export function spendsGhostVote(state: GameState, seat: SeatId): boolean {
  const s = state.public.seatsById[seat];
  return !!s?.isDead && !ghostVoteExempt(state, seat) && !voudonRulesOn(state);
}

/**
 * The seats whose ghost vote the open nomination spends if it is recorded
 * now: those voting 1 or 2 among the counted seats (the same ballots the
 * record keeps) that vote with a ghost vote and haven't spent it yet. None
 * for an exile: Travellers' exiles don't use vote tokens.
 */
export function ghostVotesSpent(state: GameState): SeatId[] {
  const nomination = state.public.nomination;
  if (!nomination || isExile(state, nomination.nominee)) return [];
  return countedSeats(state).filter(
    (seat) =>
      (state.ballots.votes[seat] ?? 0) > 0 &&
      !state.public.seatsById[seat].ghostVoteUsed &&
      spendsGhostVote(state, seat),
  );
}

// ------------------------------------------------------------- the block (#297)

/**
 * Who a day's nominations put on the block, by the standard execution rules:
 * a nominee goes on the block with at least the majority of their vote (half
 * the living, rounded up: `VoteRecord.majority`, taken when the vote ended;
 * 1 under the Voudon's rules, #350, so the most votes wins) and strictly
 * more votes than anyone else that day. Tying the highest count
 * takes everyone off the block. A nomination short of its majority changes
 * nothing, and exiles (Travellers) never count.
 */
export interface DayBlock {
  /** Index in the records of the nomination now on the block, or null. */
  index: number | null;
  /** The highest count that reached its majority that day, or null. */
  highest: number | null;
  /** Whether that highest count is tied, leaving nobody on the block. */
  tied: boolean;
}

/**
 * The block at the end of each day the records cover, by day number
 * (`VoteRecord.day`, the phase number: night N and the day after it share N,
 * so each night starts a day with nobody on the block). Records saved
 * before `day` was recorded (#67) have none and are left out: they are from
 * earlier days than any recorded now.
 */
export function dayBlocks(
  records: readonly VoteRecord[],
): Map<number, DayBlock> {
  const days = new Map<number, DayBlock>();
  records.forEach((r, i) => {
    if (!Number.isInteger(r.day) || r.kind === "exile") return;
    const day = days.get(r.day) ?? { index: null, highest: null, tied: false };
    days.set(r.day, day);
    // at least 1 vote, even in a record from before that was the rule
    if (r.count < Math.max(1, r.majority)) return;
    if (day.highest === null || r.count > day.highest) {
      Object.assign(day, { index: i, highest: r.count, tied: false });
    } else if (r.count === day.highest) {
      Object.assign(day, { index: null, tied: true });
    }
  });
  return days;
}

/**
 * Today's block from the vote history (`grimoire.voteHistory`). Takes a
 * `GameState`, or a storyteller's `GameView`; anyone else's view has no
 * history and carries the answer as `GameView.block` instead.
 */
export function todaysBlock(
  state: Pick<GameData, "public" | "grimoire">,
): Block {
  const records = state.grimoire?.voteHistory ?? [];
  const today = dayBlocks(records).get(state.public.phase.number);
  const record = today?.index != null ? records[today.index] : null;
  return {
    onBlock: record && {
      seat: record.nominee,
      name: record.nomineeName,
      votes: record.count,
    },
    highest: today?.highest ?? null,
    tied: today?.tied ?? false,
  };
}

/**
 * Whether there was a secret vote today that could move the block (an
 * execution: exiles never do). Players never see a secret vote's total, so
 * they don't see the block either.
 */
export function secretVoteToday(
  state: Pick<GameData, "public" | "grimoire">,
): boolean {
  const day = state.public.phase.number;
  return (state.grimoire?.voteHistory ?? []).some(
    (r) => r.day === day && r.secret && r.kind === "execution",
  );
}

// ---------------------------------------------------- secret votes (#356)

/**
 * Whether votes are secret now: the storytellers' Secret Vote setting, or
 * the Organ Grinder's rule (#356, engine/characterRules.ts), which is
 * hidden. Players see the two alike: a player's view carries this as its
 * `settings.secretVote` (engine/view.ts), and its grimoire is null, so this
 * answers the same on the state, a storyteller's view and a player's.
 *
 * While votes are secret, players and spectators see their own ballot only,
 * no block or thresholds (`blockHidden`), no marked seat, and no vote token
 * a secret vote spent today but their own (`Grimoire.secretGhostVotes`).
 */
export const votesSecret = (data: Pick<GameData, "public" | "grimoire">) =>
  data.public.settings.secretVote || ruleActive(data, "organGrinder");

/**
 * Whether players and spectators are kept from today's block (and so from
 * the thresholds the vote panel derives from it): while votes are secret,
 * all day, and after a secret execution vote today (its total is secret).
 */
export const blockHidden = (data: Pick<GameData, "public" | "grimoire">) =>
  votesSecret(data) || secretVoteToday(data);

/** Today's block, and what the next execution nomination needs. */
export interface BlockStatus extends Block {
  /** Half the living now, rounded up (1 under the Voudon's rules, #350). */
  threshold: number;
  /** Votes that tie the highest (taking everyone off the block), or null. */
  toTie: number | null;
  /** Votes that put a nominee on the block now. */
  toBlock: number;
}

/** What a nominee needs against `block`, with the living count now. */
export function blockNeeds(
  state: Pick<GameData, "public">,
  block: Block,
): BlockStatus {
  const { highest } = block;
  const threshold = majority(state, false);
  return {
    ...block,
    threshold,
    // a tie needs the majority too; the living only grow by a rare revival
    toTie: highest !== null && highest >= threshold ? highest : null,
    toBlock: Math.max(threshold, (highest ?? 0) + 1),
  };
}

/** Today's block and what a nominee needs, from the vote history. */
export const blockStatus = (
  state: Pick<GameData, "public" | "grimoire">,
): BlockStatus => blockNeeds(state, todaysBlock(state));

/** What a nomination's count would do to the block if it were recorded. */
export type BlockOutcome = "block" | "tie" | "none" | "exile";

export function blockOutcome(
  status: BlockStatus,
  count: number,
  exile: boolean,
): BlockOutcome {
  if (exile) return "exile";
  if (count >= status.toBlock) return "block";
  if (count === status.toTie) return "tie";
  return "none";
}
