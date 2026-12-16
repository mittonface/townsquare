import { command, storyteller, type Slice } from "../core.ts";
import { boolean, literal } from "../validate.ts";
import type { Settings } from "../types.ts";

/** Day and night, and game settings. */
export type PhaseCommand =
  | { type: "setPhase"; time: "day" | "night" }
  | { type: "setSetting"; key: keyof Settings; value: boolean };

export const phaseSlice: Slice<PhaseCommand> = {
  setPhase: {
    validate: command("setPhase", { time: literal("day", "night") }),
    allowed: storyteller,
    apply({ draft, command: { time } }) {
      const phase = draft.public.phase;
      if (phase.time === time) return;
      phase.time = time;
      if (time === "night") {
        phase.number += 1;
        draft.grimoire.nightProgress = {};
      }
    },
  },

  setSetting: {
    validate: command("setSetting", {
      key: literal("allowSelfNaming", "secretVote", "twoVotesEnabled"),
      value: boolean,
    }),
    allowed: storyteller,
    apply({ draft, command: { key, value } }) {
      draft.public.settings[key] = value;
    },
  },
};
