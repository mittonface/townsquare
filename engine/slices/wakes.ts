/**
 * Night wakes (#389): the storyteller gives players night information on
 * screen, as a message of chips (quick replies, numbers, players,
 * characters, short text and info cards), and each player answers with the
 * same kind of pieces. It runs alongside voice; it replaces nothing.
 *
 * Privacy is absolute: a wake lives in `GameState.wakes`, which only the
 * storytellers' views hold whole. A player's view holds only the wakes sent
 * to them (`view.ts`), so sending, answering, dismissing and clearing
 * change no other player's or spectator's view at all: the server, which
 * sends only changed views, sends them nothing (the leak tests check this).
 *
 * One `sendWake` wakes one or more seats' players with the same message;
 * each recipient gets their own wake (they share its `id`, the version it
 * was sent at), so nobody learns who else was woken. A new wake replaces
 * the recipient's open one. A wake stays open until its player answers
 * (`answerWake`; "Got it" is an answer), a storyteller dismisses it
 * (`dismissWake`), or its player leaves the seat, the game or the player
 * role (`settleWakes`, which `apply` runs after every command). Answered and
 * closed wakes stay in the storytellers' night log until `clearWakes` or a
 * new game (`resetGame`); the newest `MAX_WAKES` are kept.
 */
import {
  command,
  MAX_ID,
  MAX_NAME,
  MAX_SEATS,
  reject,
  requireSeat,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { roleOf } from "../scripts.ts";
import { actorKind, seatDisplayName } from "../state.ts";
import type {
  GameState,
  MemberId,
  SeatId,
  Wake,
  WakeAnswerInput,
  WakeChip,
  WakeChipInput,
  WakeSight,
} from "../types.ts";
import {
  array,
  integer,
  literal,
  object,
  optional,
  refine,
  string,
  union,
  type Validator,
} from "../validate.ts";
import { chatLength, cleanChatText } from "./chat.ts";
import { rollForWraiths, wraithSees } from "./wraith.ts";

/** Chips in one message or answer. */
export const MAX_WAKE_CHIPS = 12;
/** A custom text chip, in characters (code points) once cleaned. */
export const MAX_WAKE_TEXT = 200;
/** The largest number chip. */
export const MAX_WAKE_NUMBER = 999;
/** Wakes kept in the night log, oldest dropped first. */
export const MAX_WAKES = 200;

/** Quick replies the storyteller can send. */
export const WAKE_REPLIES = ["gotIt", "yes", "no", "good", "evil"] as const;
/** Quick replies a player can answer with. */
export const WAKE_ANSWER_REPLIES = ["gotIt", "yes", "no"] as const;
/** The info cards, in the order the storyteller's panel shows them. */
export const WAKE_CARDS = [
  "useAbility",
  "makeChoice",
  "notInPlay",
  "thisIsDemon",
  "yourMinions",
  "youAre",
  "thisPlayerIs",
  "selectedYou",
] as const;

export type WakeCommand =
  /**
   * Wake the players in `seats` with `message`. `seed` is for the Wraith's
   * catch rolls (#354): the server always replaces it with its own.
   */
  | {
      type: "sendWake";
      seats: SeatId[];
      message: WakeChipInput[];
      seed?: number;
    }
  /** The recipient answers their open wake `id`; it closes. */
  | { type: "answerWake"; id: number; answer: WakeAnswerInput[] }
  /** Close every open wake `id` without an answer. */
  | { type: "dismissWake"; id: number }
  /** Empty the night log, open wakes included. */
  | { type: "clearWakes" };

/** What a client may send before cleaning: room for padding and surrogates. */
const MAX_RAW_TEXT = MAX_WAKE_TEXT * 4;

const wakeText = refine(string({ max: MAX_RAW_TEXT }), (text) => {
  const clean = cleanChatText(text);
  if (!clean) return "can't be empty";
  if (chatLength(clean) > MAX_WAKE_TEXT) {
    return `must be at most ${MAX_WAKE_TEXT} characters`;
  }
  return undefined;
});

const seatChip = object({ kind: literal("seat"), seat: validId });
const characterChip = object({ kind: literal("character"), role: validId });
const textChip = object({ kind: literal("text"), text: wakeText });

const chipInput: Validator<WakeChipInput> = union(
  object({ kind: literal("reply"), reply: literal(...WAKE_REPLIES) }),
  object({
    kind: literal("number"),
    value: integer({ min: 0, max: MAX_WAKE_NUMBER }),
  }),
  seatChip,
  characterChip,
  textChip,
  object({ kind: literal("card"), card: literal(...WAKE_CARDS) }),
);

const answerInput: Validator<WakeAnswerInput> = union(
  object({ kind: literal("reply"), reply: literal(...WAKE_ANSWER_REPLIES) }),
  seatChip,
  characterChip,
  textChip,
);

const chips = <T>(chip: Validator<T>) =>
  refine(array(chip, { max: MAX_WAKE_CHIPS }), (list) =>
    list.length ? undefined : "must have at least one chip",
  );

const wakeId = integer({ min: 1, max: Number.MAX_SAFE_INTEGER });

/**
 * A chip as stored: seats and characters checked against the game, a seat
 * named as it is now (so a later move doesn't change what was said), text
 * cleaned. Rejects a seat or character that doesn't exist.
 */
function storedChip(state: GameState, chip: WakeChipInput): WakeChip {
  switch (chip.kind) {
    case "seat":
      requireSeat(state, chip.seat);
      return {
        kind: "seat",
        seat: chip.seat,
        name: seatDisplayName(state, chip.seat).slice(0, MAX_NAME),
      };
    case "character":
      if (!roleOf(state.public.script, chip.role)) {
        reject(`unknown character ${chip.role}`);
      }
      return { kind: "character", role: chip.role };
    case "text":
      return { kind: "text", text: cleanChatText(chip.text) };
    default:
      return { ...chip };
  }
}

/**
 * How much of a wake a viewer may see (#389, `WakeSight`): "full" or
 * "none", or a Wraith's part. The one place that decides it; `view.ts`
 * builds every view's wakes from it. Storytellers and the woken player see
 * it all. Another player sees it only as a Wraith (#354, `wraithSees`):
 * who was woken if peeking when it was sent, what too with open eyes, and
 * of its answer or close what their eyes saw then. It is decided per wake,
 * by when it happened: `id` is the version it was sent at, `closedAt` the
 * version it was answered or closed at. Nobody else sees anything.
 */
export function wakeVisibility(
  state: GameState,
  viewer: MemberId | null,
  wake: Wake,
): WakeSight {
  if (viewer === null || !Object.hasOwn(state.members, viewer)) return "none";
  const kind = state.members[viewer].kind;
  if (kind === "storyteller") return "full";
  if (kind !== "player") return "none";
  if (wake.to === viewer) return "full";
  return wraithSees(state, viewer, wake);
}

/** Close a wake at `version` (the version the closing command makes). */
const close = (wake: Wake, version: number) => {
  wake.open = false;
  wake.closedAt = version;
};

/** The occupant of `seat` if they are a player, else null. */
const playerIn = (state: GameState, seat: SeatId) => {
  const occupant = state.public.seatsById[seat].occupant;
  return occupant !== null && state.members[occupant]?.kind === "player"
    ? occupant
    : null;
};

/**
 * Close every open wake whose player is no longer a player in the seat it
 * was sent to: they left it, lost it, left the game or stopped being a
 * player. The night log keeps it. `apply` runs it after every command.
 */
export function settleWakes(state: GameState): void {
  for (const wake of state.wakes) {
    if (!wake.open) continue;
    const { seatsById } = state.public;
    const stays =
      Object.hasOwn(seatsById, wake.seat) &&
      seatsById[wake.seat].occupant === wake.to &&
      Object.hasOwn(state.members, wake.to) &&
      state.members[wake.to].kind === "player";
    if (!stays) close(wake, state.version); // apply has bumped it already
  }
}

export const wakeSlice: Slice<WakeCommand> = {
  // One message to one or more seats' players; each gets their own copy.
  sendWake: {
    validate: command("sendWake", {
      seats: refine(array(validId, { max: MAX_SEATS }), (seats) => {
        if (!seats.length) return "must name at least one seat";
        if (new Set(seats).size !== seats.length) return "names a seat twice";
        return undefined;
      }),
      message: chips(chipInput),
      seed: optional(integer({ min: 0, max: 2 ** 32 - 1 })),
    }),
    allowed: storyteller,
    apply({ draft, command: { seats, message, seed } }) {
      const recipients = seats.map((seat) => {
        requireSeat(draft, seat);
        const player =
          playerIn(draft, seat) ?? reject("that seat has no player");
        return { seat, player };
      });
      const stored = message.map((chip) => storedChip(draft, chip));
      const id = draft.version + 1;
      const phase = { ...draft.public.phase };
      const sent: Wake[] = [];
      for (const { seat, player } of recipients) {
        // a new wake replaces the player's open one
        for (const wake of draft.wakes) {
          if (wake.open && wake.to === player) close(wake, id);
        }
        const wake: Wake = {
          id,
          to: player,
          seat,
          phase: { ...phase },
          open: true,
          closedAt: null,
          content: { message: structuredClone(stored), answer: null },
        };
        draft.wakes.push(wake);
        sent.push(wake);
      }
      // a Wraith watching with open eyes may be caught (#354)
      rollForWraiths(draft, sent, seed);
      if (draft.wakes.length > MAX_WAKES) {
        draft.wakes.splice(0, draft.wakes.length - MAX_WAKES);
      }
    },
  },

  // Only the player it was sent to, while it is open.
  answerWake: {
    validate: command("answerWake", { id: wakeId, answer: chips(answerInput) }),
    allowed: (state, actor) => actorKind(state, actor) === "player",
    apply({ draft, actor, command: { id, answer } }) {
      const me = actor.kind === "member" ? actor.id : null;
      const wake: Wake =
        draft.wakes.find((w) => w.id === id && w.to === me && w.open) ??
        reject("there is nothing to answer");
      wake.content.answer = answer.map((chip) => storedChip(draft, chip));
      close(wake, draft.version + 1);
    },
  },

  dismissWake: {
    validate: command("dismissWake", { id: wakeId }),
    allowed: storyteller,
    apply({ draft, command: { id } }) {
      const open = draft.wakes.filter((w) => w.id === id && w.open);
      if (!open.length) reject("that wake isn't open");
      for (const wake of open) close(wake, draft.version + 1);
    },
  },

  clearWakes: {
    validate: command("clearWakes", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.wakes = [];
    },
  },
};

/** Every well-formed stored chip, for the invariants. */
export function validStoredChip(chip: unknown, answer: boolean): boolean {
  if (!chip || typeof chip !== "object") return false;
  const c = chip as Record<string, unknown>;
  const keys = Object.keys(c).sort().join();
  const isId = (v: unknown) =>
    typeof v === "string" && v.length >= 1 && v.length <= MAX_ID;
  switch (c.kind) {
    case "reply":
      return (
        keys === "kind,reply" &&
        (answer ? WAKE_ANSWER_REPLIES : WAKE_REPLIES).includes(c.reply as never)
      );
    case "number":
      return (
        !answer &&
        keys === "kind,value" &&
        Number.isInteger(c.value) &&
        (c.value as number) >= 0 &&
        (c.value as number) <= MAX_WAKE_NUMBER
      );
    case "seat":
      return (
        keys === "kind,name,seat" &&
        isId(c.seat) &&
        typeof c.name === "string" &&
        c.name.length <= MAX_NAME
      );
    case "character":
      return keys === "kind,role" && isId(c.role);
    case "text":
      return (
        keys === "kind,text" &&
        typeof c.text === "string" &&
        c.text.length > 0 &&
        c.text === cleanChatText(c.text) &&
        chatLength(c.text) <= MAX_WAKE_TEXT
      );
    case "card":
      return (
        !answer && keys === "card,kind" && WAKE_CARDS.includes(c.card as never)
      );
    default:
      return false;
  }
}
