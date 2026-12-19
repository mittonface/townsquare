import { command, storyteller, type Slice } from "../core.ts";
import { boolean, integer, literal } from "../validate.ts";
import type { Settings } from "../types.ts";
import { settleConversations } from "./conversations.ts";
import { dropSecondVote } from "./seats.ts";

/** The shortest and longest timer a storyteller may set (#245). */
export const MIN_TIMER_MS = 1_000;
export const MAX_TIMER_MS = 60 * 60_000;
/** The latest accepted `at` (ms since the epoch, about the year 2286): a sanity bound. */
export const MAX_TIME_MS = 10_000_000_000_000;

/** Day and night, game settings, and the storytellers' countdown timer. */
export type PhaseCommand =
  | { type: "setPhase"; time: "day" | "night" }
  | { type: "setSetting"; key: keyof Settings; value: boolean }
  | { type: "setTimer"; durationMs: number; at: number }
  | { type: "clearTimer" };

export const phaseSlice: Slice<PhaseCommand> = {
  // Nightfall takes the nominee off the block and ends conversations without
  // a storyteller (their members return to the town square), along with join
  // requests and players' invites. Each change emits a
  // `phase_change` analytics effect; the host adds durations from its clock.
  setPhase: {
    validate: command("setPhase", { time: literal("day", "night") }),
    allowed: storyteller,
    apply({ draft, effects, command: { time } }) {
      const phase = draft.public.phase;
      if (phase.time === time) return;
      phase.time = time;
      // the day's secretly spent vote tokens show to everyone now (#356)
      draft.grimoire.secretGhostVotes = [];
      if (time === "night") {
        phase.number += 1;
        draft.grimoire.nightProgress = {};
        draft.public.markedSeat = null;
        settleConversations(draft);
      }
      effects.push({
        type: "analytics",
        event: "phase_change",
        params: {
          time,
          nightNumber: phase.number,
          playerCount: draft.public.seats.length,
          edition: draft.public.script.edition.id,
        },
      });
    },
  },

  // Turning two votes off takes the second vote from every seat. Secret votes
  // are reported for analytics, as the old client did.
  setSetting: {
    validate: command("setSetting", {
      key: literal("secretVote", "twoVotesEnabled"),
      value: boolean,
    }),
    allowed: storyteller,
    apply({ draft, effects, command: { key, value } }) {
      draft.public.settings[key] = value;
      const event =
        key === "secretVote"
          ? `vote_watching_${value ? "disabled" : "enabled"}`
          : null;
      if (event) {
        effects.push({
          type: "analytics",
          event,
          params: { edition: draft.public.script.edition.id },
        });
      }
      if (key === "twoVotesEnabled" && !value) {
        for (const seat of Object.values(draft.public.seatsById)) {
          seat.hasTwoVotes = false;
          dropSecondVote(draft, seat.id);
        }
      }
    },
  },

  // A countdown everyone sees (#245). The engine has no clock: `at` is when
  // it starts, in ms since the epoch. The server overwrites whatever a client
  // sent with its own clock (server/hub/protocol.js), so every client counts
  // down to the same `endsAt` from its offset to the server's clock. A new
  // timer replaces the running one.
  setTimer: {
    validate: command("setTimer", {
      durationMs: integer({ min: MIN_TIMER_MS, max: MAX_TIMER_MS }),
      at: integer({ min: 0, max: MAX_TIME_MS }),
    }),
    allowed: storyteller,
    apply({ draft, command: { durationMs, at } }) {
      draft.public.timer = {
        startedAt: at,
        durationMs,
        endsAt: at + durationMs,
      };
    },
  },

  // Cancels the countdown. Clients stop showing an expired one on their own,
  // so nothing needs to clear it at zero.
  clearTimer: {
    validate: command("clearTimer", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.public.timer = null;
    },
  },
};
