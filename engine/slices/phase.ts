import { command, storyteller, type Slice } from "../core.ts";
import { boolean, literal } from "../validate.ts";
import type { Settings } from "../types.ts";
import { settleConversations } from "./conversations.ts";
import { dropSecondVote } from "./seats.ts";

/** Day and night, and game settings. */
export type PhaseCommand =
  | { type: "setPhase"; time: "day" | "night" }
  | { type: "setSetting"; key: keyof Settings; value: boolean };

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
};
