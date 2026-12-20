/**
 * The registry: every slice merged into one table of rules and handlers.
 * `permissions.ts` and `apply.ts` read from it. Add commands to a slice file,
 * not here; a new area of the game is the only reason to edit this file.
 */
import type { CommandSpec } from "../core.ts";
import type { CommandOf, CommandType } from "../types.ts";
import { bansheeSlice } from "./banshee.ts";
import { cameraSlice } from "./cameras.ts";
import { characterRuleSlice } from "./characterRules.ts";
import { chatSlice } from "./chat.ts";
import { conversationSlice } from "./conversations.ts";
import { endgameSlice } from "./endgame.ts";
import { gameSlice } from "./game.ts";
import { grimoireSlice } from "./grimoire.ts";
import { membershipSlice } from "./membership.ts";
import { notebookSlice } from "./notebook.ts";
import { phaseSlice } from "./phase.ts";
import { pickSlice } from "./picks.ts";
import { roshamboSlice } from "./roshambo.ts";
import { scriptSlice } from "./script.ts";
import { seatSlice } from "./seats.ts";
import { storytellerSlice } from "./storytellers.ts";
import { tellingSlice } from "./telling.ts";
import { votingSlice } from "./voting.ts";
import { wakeSlice } from "./wakes.ts";
import { wraithSlice } from "./wraith.ts";

/** Each slice by name. A command belongs to exactly one slice. */
export const slices = {
  membership: membershipSlice,
  seats: seatSlice,
  grimoire: grimoireSlice,
  telling: tellingSlice,
  phase: phaseSlice,
  picks: pickSlice,
  voting: votingSlice,
  script: scriptSlice,
  endgame: endgameSlice,
  notebook: notebookSlice,
  storytellers: storytellerSlice,
  game: gameSlice,
  conversations: conversationSlice,
  chat: chatSlice,
  cameras: cameraSlice,
  roshambo: roshamboSlice,
  characterRules: characterRuleSlice,
  banshee: bansheeSlice,
  wakes: wakeSlice,
  wraith: wraithSlice,
};

/** A rule and a handler for every command. The compiler checks it's complete. */
export const registry: { [T in CommandType]: CommandSpec<CommandOf<T>> } = {
  ...membershipSlice,
  ...seatSlice,
  ...grimoireSlice,
  ...tellingSlice,
  ...phaseSlice,
  ...pickSlice,
  ...votingSlice,
  ...scriptSlice,
  ...endgameSlice,
  ...notebookSlice,
  ...storytellerSlice,
  ...gameSlice,
  ...conversationSlice,
  ...chatSlice,
  ...cameraSlice,
  ...roshamboSlice,
  ...characterRuleSlice,
  ...bansheeSlice,
  ...wakeSlice,
  ...wraithSlice,
};
