/**
 * The Wraith's settings and small rules (#354, #395), in one place so they're
 * easy to change; the commands, the rolls and what a Wraith sees are in
 * slices/wraith.ts. No imports from the state helpers, so engine/state.ts
 * can start a game with `emptyWraith()`.
 */
import { resolveAlignment } from "./result.ts";
import type {
  GameState,
  MemberId,
  WakeMeta,
  WraithMode,
  WraithState,
  WraithStyle,
  WraithSwitch,
} from "./types.ts";

/** The Wraith's rules. */
export const WRAITH = {
  /**
   * The catch chance a game starts with, in percent (the reference app's
   * 7%); storytellers change it from the Wraith's token.
   */
  catchChance: 7,
  /**
   * How a game starts (#395): on screen, watching the night wakes (#354).
   * Storytellers switch to "voice" (listening in on their night chats)
   * from the Wraith's token.
   */
  style: "screen" as WraithStyle,
  /** What the Wraith sees of a wake, by its mode when the wake was sent. */
  sees: {
    closed: "none",
    peek: "meta",
    open: "full",
  } as const satisfies Record<WraithMode, "none" | "meta" | "full">,
  /**
   * Which wakes the Wraith can see at all: other players' at night (its own
   * is its own anyway; by day its eyes are closed). Good and evil players'
   * alike: it wakes with the evil players anyway, so what it's for is the
   * good players' wakes, but an evil player's (the Poisoner's choice, say)
   * is in front of open eyes too.
   */
  watches: (wake: WakeMeta, wraith: MemberId): boolean =>
    wake.to !== wraith && wake.phase.time === "night",
  /**
   * Which wakes watched with open eyes roll for a catch: any player's who
   * isn't evil (by the grimoire when it was sent). Evil players wake with
   * the Wraith anyway, so catching it would tell them nothing.
   */
  catches: (state: GameState, wake: WakeMeta): boolean => {
    const role = Object.hasOwn(state.grimoire.roles, wake.seat)
      ? state.grimoire.roles[wake.seat]
      : null;
    const side = resolveAlignment(
      state.public.script,
      role?.roleId ?? null,
      role?.alignment ?? 0,
    );
    return side !== "evil";
  },
  /**
   * Voice style (#395): does inviting `member` into a night chat roll for
   * a catch? Any player who isn't evil (by the grimoire now). An evil
   * player's chat always has the Wraith pulled in, so no roll.
   */
  chatRolls: (state: GameState, member: MemberId): boolean => {
    const seat = state.public.seats.find(
      (id) => state.public.seatsById[id].occupant === member,
    );
    const role =
      seat !== undefined && Object.hasOwn(state.grimoire.roles, seat)
        ? state.grimoire.roles[seat]
        : null;
    return (
      resolveAlignment(
        state.public.script,
        role?.roleId ?? null,
        role?.alignment ?? 0,
      ) !== "evil"
    );
  },
};

export const WRAITH_STYLES = [
  "screen",
  "voice",
] as const satisfies readonly WraithStyle[];

/**
 * The voice room identity of a Wraith listening in on night chats (#395):
 * a hidden, listen-only participant. Every speaker in a night chat with a
 * storyteller and a player allows it, whether or not a Wraith is in play
 * (engine/voice.ts), so allowing it tells nobody anything; only the server
 * decides who may join as it (server/hub/protocol.js). Neither a member
 * id (engine/core.ts ID_PATTERN) nor a spectator's listener id (another
 * prefix): it names nobody, and never comes or goes with anyone.
 */
export const PEEK_IDENTITY = "peek:night";

export const WRAITH_MODES = [
  "closed",
  "peek",
  "open",
] as const satisfies readonly WraithMode[];

/** A fresh Wraith state; a new game keeps the catch chance. */
export const emptyWraith = (
  catchChance: number = WRAITH.catchChance,
  style: WraithStyle = WRAITH.style,
): WraithState => ({
  catchChance,
  style,
  modes: {},
  rolls: [],
  listening: {},
  checks: [],
  pulled: {},
});

/**
 * A small seeded generator (mulberry32) of rolls from 0 to 99: the same
 * seed, the same rolls. The engine stays deterministic; the server picks
 * the seed.
 */
export function seededRolls(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return Math.floor((((t ^ (t >>> 14)) >>> 0) / 2 ** 32) * 100);
  };
}

/** A Wraith's mode at `version`: closed before its first switch. */
export function wraithModeAt(
  switches: readonly WraithSwitch[] | undefined,
  version: number,
): WraithMode {
  let mode: WraithMode = "closed";
  for (const s of switches ?? []) {
    if (s.at > version) break;
    mode = s.mode;
  }
  return mode;
}
