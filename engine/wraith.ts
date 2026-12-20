/**
 * The Wraith's settings and small rules (#354), in one place so they're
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
  WraithSwitch,
} from "./types.ts";

/** The Wraith's rules. */
export const WRAITH = {
  /**
   * The catch chance a game starts with, in percent (the reference app's
   * 7%); storytellers change it from the Wraith's token.
   */
  catchChance: 7,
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
};

export const WRAITH_MODES = [
  "closed",
  "peek",
  "open",
] as const satisfies readonly WraithMode[];

/** A fresh Wraith state; a new game keeps the catch chance. */
export const emptyWraith = (
  catchChance: number = WRAITH.catchChance,
): WraithState => ({
  catchChance,
  modes: {},
  rolls: [],
});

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
