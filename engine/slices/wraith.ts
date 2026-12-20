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
import { ruleActive } from "../characterRules.ts";
import { command, reject, storyteller, type Slice } from "../core.ts";
import { actorKind, seatOf } from "../state.ts";
import type {
  GameState,
  MemberId,
  Wake,
  WakeMeta,
  WakeSight,
  WraithMode,
  WraithSwitch,
} from "../types.ts";
import { integer, literal } from "../validate.ts";
import { WRAITH, WRAITH_MODES, wraithModeAt } from "../wraith.ts";

export { emptyWraith, WRAITH, WRAITH_MODES, wraithModeAt } from "../wraith.ts";

export type WraithCommand =
  /** The Wraith opens, half-opens or closes its eyes. */
  | { type: "setWraithMode"; mode: WraithMode }
  /** Storytellers: the catch chance, in percent. */
  | { type: "setWraithCatchChance"; chance: number };

const switchesOf = (state: GameState, member: MemberId) =>
  Object.hasOwn(state.wraith.modes, member)
    ? state.wraith.modes[member]
    : undefined;

/** A member's mode now. */
export const wraithMode = (state: GameState, member: MemberId): WraithMode =>
  switchesOf(state, member)?.at(-1)?.mode ?? "closed";

/**
 * May `member` open their eyes now: it's night, the Wraith's rule is on,
 * and they're a player in a seat holding the Wraith.
 */
export function wraithMayLook(state: GameState, member: MemberId): boolean {
  if (state.public.phase.time !== "night") return false;
  if (!ruleActive(state, "wraith")) return false;
  if (state.members[member]?.kind !== "player") return false;
  const seat = seatOf(state, member);
  return (
    seat !== undefined &&
    Object.hasOwn(state.grimoire.roles, seat) &&
    state.grimoire.roles[seat].roleId === "wraith"
  );
}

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

/** A small seeded generator (mulberry32): the same seed, the same rolls. */
function rolls(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * 100);
  };
}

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
  const next = seed === undefined ? null : rolls(seed);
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
      (newPhase || !wraithMayLook(state, member))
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
}

export const wraithSlice: Slice<WraithCommand> = {
  // Only the Wraith, at night, while its rule is on. The same mode again
  // changes nothing.
  setWraithMode: {
    validate: command("setWraithMode", { mode: literal(...WRAITH_MODES) }),
    allowed: (state, actor) => actorKind(state, actor) === "player",
    apply({ draft, actor, command: { mode } }) {
      const me =
        actor.kind === "member" && wraithMayLook(draft, actor.id)
          ? actor.id
          : reject("you can't open your eyes now");
      if (wraithMode(draft, me) === mode) return;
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
};
