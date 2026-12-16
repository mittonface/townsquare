import { storyteller, type Slice } from "../core.ts";

/** The end of the game. */
export type EndgameCommand = { type: "revealGrimoire" };

export const endgameSlice: Slice<EndgameCommand> = {
  revealGrimoire: {
    allowed: storyteller,
    apply({ draft }) {
      draft.grimoire.revealed = true;
    },
  },
};
