import type { GameCommand } from "../../../engine/slices/game.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<GameCommand> = {
  importGame: [
    {
      type: "importGame",
      script: { editionId: "tb" },
      npcs: [],
      seats: [],
      grimoire: {
        roles: {},
        reminders: {},
        bluffs: [null, null, null],
        nightProgress: {},
      },
    },
    ["storyteller"],
  ],
};
