/**
 * Reports the engine's `analytics` effects. The engine can't read the clock,
 * so `phase_change` is turned into the day and night lengths the old client
 * reported: `day_end` at nightfall and `night_end` at dawn, each with the
 * `duration` in seconds of the phase that just ended, measured on this
 * client's clock. The first change only starts the clock (its phase's start
 * is unknown). Every other event is passed on as it is.
 *
 * Only storytellers change the phase, and effects reach only the client that
 * caused them (locally, or from the server to the sender), so each phase is
 * reported once.
 */
import type { Effect } from "../../engine/index.ts";
import { track as defaultTrack } from "../utils/analytics.ts";

export type AnalyticsEffect = Extract<Effect, { type: "analytics" }>;
export type Track = (event: string, params: Record<string, unknown>) => void;

export interface AnalyticsOptions {
  /** Reports an event. Defaults to Google Analytics (`utils/analytics.js`). */
  track?: Track;
  /** Milliseconds now. Defaults to Date.now. */
  now?: () => number;
}

/** A reporter for one client: it remembers when the current phase started. */
export function createAnalytics(
  options: AnalyticsOptions = {},
): (effect: AnalyticsEffect) => void {
  const track = options.track ?? defaultTrack;
  const now = options.now ?? (() => Date.now());
  let phase: { time: unknown; startedAt: number } | null = null;

  return ({ event, params }) => {
    if (event !== "phase_change") return track(event, params);
    const { time, ...rest } = params;
    const at = now();
    if (phase && phase.time !== time) {
      track(phase.time === "night" ? "night_end" : "day_end", {
        duration: Math.floor((at - phase.startedAt) / 1000),
        ...rest,
      });
    }
    phase = { time, startedAt: at };
  };
}
