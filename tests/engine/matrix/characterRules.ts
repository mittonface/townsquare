import type { CharacterRuleCommand } from "../../../engine/slices/characterRules.ts";
import type { MatrixRows } from "./shared.ts";

// Storytellers only (the handler refuses it while no Matron is in play).
export const rows: MatrixRows<CharacterRuleCommand> = {
  setCharacterRule: [
    { type: "setCharacterRule", rule: "matron", on: false },
    ["storyteller"],
  ],
};
