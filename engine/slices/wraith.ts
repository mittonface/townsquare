/**
 * The Wraith (#354): "You may choose to open your eyes at night. You wake
 * when other evil players do." It builds on the night wakes (#389,
 * slices/wakes.ts): while its character rule is on (`wraith`, hidden,
 * engine/characterRules.ts), the Wraith player picks their eyes each night
 * and can switch at any time during it:
 *
 * - **closed**: they see nothing of anyone else's wakes;
 * - **peek**: they see who the storyteller wakes, not what was sent or
 *   answered (`wakeVisibility` "meta");
 * - **open**: they see what was sent too, and the answer if their eyes are
 *   still open when it comes. Each wake watched with open eyes rolls for a
 *   catch (`catchChance`, 7% to start): if caught, the woken player is told
 *   the Wraith saw them wake (`WakeView.wraithSaw`).
 *
 * They see a wake only by their mode when it was sent (its `id`), never
 * one sent earlier: `modes` keeps each Wraith's switches with the versions
 * they happened at, and `wraithModeAt` reads it. So switching changes only
 * what they see of wakes sent from then on, and nothing in anyone else's
 * view (the leak tests check this).
 *
 * Night privacy: `GameState.wraith` is a partition only storytellers' views
 * hold (with the rolls). A Wraith's own view holds only its current mode
 * (`wraithMode`) and what it saw in `wakes`; a caught player only the
 * notice on their own wake. Nobody else's view depends on any of it, so
 * nobody can tell the Wraith is looking.
 *
 * Its adjustable rules (the catch chance, which wakes it sees and which
 * roll for a catch, what each mode shows) are `WRAITH` in engine/wraith.ts.
 *
 * Randomness stays with the host: `sendWake` carries a `seed`, which the
 * server always overwrites with its own (server/hub/protocol.js), and the
 * rolls come from it here, so the engine stays deterministic.
 */
import {
  actorId,
  command,
  reject,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { actorKind, anyStoryteller, isNight } from "../state.ts";
import type {
  GameState,
  MemberId,
  Wake,
  WakeMeta,
  WakeSight,
  WraithMode,
  WraithStyle,
  WraithSwitch,
} from "../types.ts";
import { integer, literal, optional } from "../validate.ts";
import {
  WRAITH,
  WRAITH_MODES,
  WRAITH_STYLES,
  seededRolls,
  wraithModeAt,
} from "../wraith.ts";
import {
  chatPairs,
  chatPlayers,
  checkChats,
  wraithListening,
  wraithMayLook,
} from "../wraithChats.ts";
import { moveTo, settleConversations } from "./conversations.ts";

export {
  emptyWraith,
  PEEK_IDENTITY,
  WRAITH,
  WRAITH_MODES,
  WRAITH_STYLES,
  wraithModeAt,
} from "../wraith.ts";
export {
  mayPeek,
  peekedChats,
  wraithListening,
  wraithMayLook,
} from "../wraithChats.ts";

export type WraithCommand =
  /**
   * The Wraith opens, half-opens or closes its eyes. In the voice style
   * (#395) "peek" listens in hidden and "open" openly (obvious); `seed` is
   * for the catch rolls of chats already going on, and the server always
   * replaces it with its own.
   */
  | { type: "setWraithMode"; mode: WraithMode; seed?: number }
  /** Storytellers: the catch chance, in percent. */
  | { type: "setWraithCatchChance"; chance: number }
  /** Storytellers: on screen (#354) or in voice (#395). */
  | { type: "setWraithStyle"; style: WraithStyle }
  /**
   * Storytellers (#395): pull the Wraith into a night chat, where it is
   * seen and heard until the players there now have left.
   */
  | { type: "pullInWraith"; conversation: string; wraith: MemberId };

const switchesOf = (state: GameState, member: MemberId) =>
  Object.hasOwn(state.wraith.modes, member)
    ? state.wraith.modes[member]
    : undefined;

/**
 * A member's mode now: on screen their last switch, in voice (#395) how
 * they listen in ("peek" hidden, "open" obvious).
 */
export const wraithMode = (state: GameState, member: MemberId): WraithMode =>
  state.wraith.style === "voice"
    ? wraithListening(state, member) ?? "closed"
    : switchesOf(state, member)?.at(-1)?.mode ?? "closed";

/**
 * What a player who isn't the wake's own sees of it as a Wraith (#354), by
 * their eyes at each moment (`WRAITH.sees`): nothing unless their eyes
 * weren't closed when it was sent (`id`); then who (a peek) or what too
 * (open), and of its close (`closedAt`) as much as their eyes saw then,
 * the answer only if they saw the message too. So a Wraith's view changes
 * only while its eyes aren't closed. `wakeVisibility` (slices/wakes.ts)
 * asks this.
 */
export function wraithSees(
  state: GameState,
  viewer: MemberId,
  wake: Wake,
): WakeSight {
  const switches = switchesOf(state, viewer);
  if (!switches || !WRAITH.watches(wake, viewer)) return "none";
  const sent = WRAITH.sees[wraithModeAt(switches, wake.id)];
  if (sent === "none") return "none";
  const closed =
    wake.closedAt === null
      ? "none"
      : WRAITH.sees[wraithModeAt(switches, wake.closedAt)];
  return {
    sent,
    closed: closed === "full" && sent !== "full" ? "meta" : closed,
  };
}

/** Was the wake (`id`, `to`) caught by a Wraith (#354)? */
export const wraithCaught = (
  state: GameState,
  wake: Pick<WakeMeta, "id" | "to">,
): boolean =>
  state.wraith.rolls.some(
    (r) => r.id === wake.id && r.to === wake.to && r.caught,
  );

/**
 * The catch rolls for `sent`, wakes `sendWake` just added: one per wake
 * and Wraith watching with open eyes (`WRAITH.watches`, `WRAITH.catches`),
 * from `seed` (none: nobody is caught, e.g. a test without one).
 */
export function rollForWraiths(
  draft: GameState,
  sent: Wake[],
  seed: number | undefined,
): void {
  if (draft.wraith.style !== "screen") return;
  const next = seed === undefined ? null : seededRolls(seed);
  for (const wraith of Object.keys(draft.wraith.modes)) {
    if (wraithMode(draft, wraith) !== "open") continue;
    if (!wraithMayLook(draft, wraith)) continue;
    for (const wake of sent) {
      if (!WRAITH.watches(wake, wraith) || !WRAITH.catches(draft, wake)) {
        continue;
      }
      const chance = draft.wraith.catchChance;
      const roll = next ? next() : 99;
      draft.wraith.rolls.push({
        id: wake.id,
        to: wake.to,
        wraith,
        roll,
        chance,
        caught: next !== null && roll < chance,
      });
    }
  }
}

/**
 * Keep the Wraith state in step with the game. Runs after every command
 * (apply), after the wakes settle.
 * - Eyes close at every change of phase (a mode is per night), and when
 *   the member may no longer look (`wraithMayLook`: day, the rule off, no
 *   longer the Wraith or a player in its seat).
 * - A switch nothing happened under is forgotten, so the list stays as
 *   short as the wake log: only the switches that decide what a Wraith saw
 *   of a wake still in the log (its `id` or `closedAt`) are kept, and the
 *   last (the mode now). Members who left are forgotten.
 * - Rolls are kept only for wakes still in the log.
 */
export function settleWraith(state: GameState, before: GameState): void {
  const { modes } = state.wraith;
  const was = before.public.phase;
  const now = state.public.phase;
  const newPhase = was.time !== now.time || was.number !== now.number;
  const events = state.wakes.flatMap((w) =>
    w.closedAt === null ? [w.id] : [w.id, w.closedAt],
  );
  for (const member of Object.keys(modes)) {
    if (!Object.hasOwn(state.members, member)) {
      delete modes[member];
      continue;
    }
    const list = modes[member];
    if (
      list.at(-1)!.mode !== "closed" &&
      (newPhase ||
        !wraithMayLook(state, member) ||
        state.wraith.style !== "screen")
    ) {
      list.push({ at: state.version, mode: "closed" });
    }
    const kept: WraithSwitch[] = [];
    list.forEach((s, i) => {
      const end = i + 1 < list.length ? list[i + 1].at : Infinity;
      const used = end === Infinity || events.some((v) => v >= s.at && v < end);
      if (!used) return;
      const previous = kept.at(-1)?.mode ?? "closed";
      if (s.mode !== previous) kept.push(s);
    });
    if (kept.length) modes[member] = kept;
    else delete modes[member];
  }
  const { rolls: all } = state.wraith;
  if (all.length) {
    const live = new Set(state.wakes.map((w) => `${w.id}:${w.to}`));
    const keep = all.filter((r) => live.has(`${r.id}:${r.to}`));
    if (keep.length !== all.length) state.wraith.rolls = keep;
  }
  settleWraithChats(state, newPhase);
}

/**
 * The voice style (#395) in step with the game, after every command:
 * - a Wraith stops listening at every change of phase (eyes are per
 *   night), when it may no longer look, and in the screen style;
 * - checks are kept only for players still in, or invited to, a night
 *   chat with a storyteller, whatever the Wraith's eyes do since (so
 *   closing and opening them never rolls again for the same player);
 * - a Wraith pulled into a chat goes back to the town square once none of
 *   the players it was pulled in with is in it or invited to it, and is
 *   just a member like any other (the record forgotten) by day, outside the
 *   voice style or once it left the chat itself.
 */
function settleWraithChats(state: GameState, newPhase: boolean): void {
  const w = state.wraith;
  const voice = w.style === "voice";
  for (const member of Object.keys(w.listening)) {
    if (newPhase || !voice || !wraithMayLook(state, member)) {
      delete w.listening[member];
    }
  }
  const talk = state.conversations.byId;
  for (const [wraith, pull] of Object.entries(w.pulled)) {
    const c = Object.hasOwn(talk, pull.conversation)
      ? talk[pull.conversation]
      : null;
    if (!voice || !isNight(state) || !c || !c.members.includes(wraith)) {
      delete w.pulled[wraith];
      continue;
    }
    const players = chatPlayers(state, c);
    if (pull.with.some((m) => players.includes(m))) continue;
    delete w.pulled[wraith];
    moveTo(state, wraith, null);
    settleConversations(state);
  }
  if (w.checks.length) {
    const keep = w.checks.filter((k) => {
      if (!voice || !isNight(state)) return false;
      if (!Object.hasOwn(state.members, k.wraith)) return false;
      if (!Object.hasOwn(talk, k.conversation)) return false;
      const c = talk[k.conversation];
      return (
        anyStoryteller(state, c.members) && chatPlayers(state, c).includes(k.to)
      );
    });
    if (keep.length !== w.checks.length) w.checks = keep;
  }
}

export const wraithSlice: Slice<WraithCommand> = {
  // Only the Wraith, at night, while its rule is on. The same mode again
  // changes nothing.
  setWraithMode: {
    validate: command("setWraithMode", {
      mode: literal(...WRAITH_MODES),
      seed: optional(integer({ min: 0, max: 2 ** 32 - 1 })),
    }),
    allowed: (state, actor) => actorKind(state, actor) === "player",
    apply({ draft, actor, command: { mode, seed } }) {
      const me =
        actor.kind === "member" && wraithMayLook(draft, actor.id)
          ? actor.id
          : reject("you can't open your eyes now");
      if (wraithMode(draft, me) === mode) return;
      if (draft.wraith.style === "voice") {
        // in voice (#395): listening in, hidden or openly; the players
        // already in night chats are checked as if invited now
        if (mode === "closed") delete draft.wraith.listening[me];
        else draft.wraith.listening[me] = mode;
        if (mode !== "closed") checkChats(draft, chatPairs(draft), seed);
        return;
      }
      const list = (draft.wraith.modes[me] ??= []);
      list.push({ at: draft.version + 1, mode });
    },
  },

  setWraithCatchChance: {
    validate: command("setWraithCatchChance", {
      chance: integer({ min: 0, max: 100 }),
    }),
    allowed: storyteller,
    apply({ draft, command: { chance } }) {
      draft.wraith.catchChance = chance;
    },
  },

  // Any time. A switch closes every Wraith's eyes and forgets the chats'
  // checks and pulls (the Wraith stays wherever it is); the wakes it saw on
  // screen stay seen.
  setWraithStyle: {
    validate: command("setWraithStyle", { style: literal(...WRAITH_STYLES) }),
    allowed: storyteller,
    apply({ draft, command: { style } }) {
      if (draft.wraith.style === style) reject(`already ${style}`);
      draft.wraith.style = style;
      draft.wraith.listening = {};
      draft.wraith.checks = [];
      draft.wraith.pulled = {};
    },
  },

  // A storyteller pulls a Wraith (eyes open or not: it wakes with evil
  // players anyway) into a night chat with a storyteller and another
  // player. It's moved there, a member like any other, and goes back when
  // the players there now (or invited) have all left (settleWraithChats).
  pullInWraith: {
    validate: command("pullInWraith", {
      conversation: validId,
      wraith: validId,
    }),
    allowed: storyteller,
    apply({ draft, actor, command: { conversation, wraith } }) {
      actorId(actor);
      if (draft.wraith.style !== "voice") reject("the Wraith isn't in voice");
      if (!wraithMayLook(draft, wraith)) reject("not a Wraith who may look");
      const c = Object.hasOwn(draft.conversations.byId, conversation)
        ? draft.conversations.byId[conversation]
        : reject(`unknown conversation ${conversation}`);
      if (c.members.includes(wraith)) reject("the Wraith is already there");
      if (!anyStoryteller(draft, c.members)) {
        reject("not a chat with a storyteller");
      }
      const players = chatPlayers(draft, c).filter((m) => m !== wraith);
      if (!players.length) reject("no player to pull the Wraith in with");
      moveTo(draft, wraith, conversation);
      draft.wraith.pulled[wraith] = { conversation, with: players };
      settleConversations(draft);
    },
  },
};
