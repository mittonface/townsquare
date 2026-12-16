import { storyteller, type Slice } from "../core.ts";
import type { Settings } from "../types.ts";

/** Day and night, and game settings. */
export type PhaseCommand =
  | { type: "setPhase"; time: "day" | "night" }
  | { type: "setSetting"; key: keyof Settings; value: boolean };

export const phaseSlice: Slice<PhaseCommand> = {
  setPhase: {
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
    allowed: storyteller,
    apply({ draft, command: { key, value } }) {
      draft.public.settings[key] = value;
    },
  },
};
