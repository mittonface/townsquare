import { command, reject, storyteller, type Slice } from "../core.ts";
import {
  CHARACTER_RULE_IDS,
  CHARACTER_RULES,
  ruleActive,
  ruleInPlay,
  settleCharacterRules,
  type CharacterRuleId,
} from "../characterRules.ts";
import { roleOf } from "../scripts.ts";
import type { GameState } from "../types.ts";
import { boolean, literal } from "../validate.ts";
import { settleConversations } from "./conversations.ts";

/**
 * The storytellers' switch for a character rule (engine/characterRules.ts),
 * on that character's token. Only while the character is in play: the rule
 * turns on by itself when the character comes into play.
 */
export type CharacterRuleCommand = {
  type: "setCharacterRule";
  rule: CharacterRuleId;
  on: boolean;
};

/**
 * Bring the character rules in line with the grimoire, then the game in line
 * with the rules that are on. Runs after every command (apply).
 * - Matron: private chats between players end (settleConversations).
 */
export function settleRules(state: GameState): void {
  settleCharacterRules(state);
  if (ruleActive(state, "matron")) settleConversations(state);
}

export const characterRuleSlice: Slice<CharacterRuleCommand> = {
  setCharacterRule: {
    validate: command("setCharacterRule", {
      rule: literal(...CHARACTER_RULE_IDS),
      on: boolean,
    }),
    allowed: storyteller,
    apply({ draft, command: { rule, on } }) {
      if (!ruleInPlay(draft, rule)) {
        const { role } = CHARACTER_RULES[rule];
        reject(
          `the ${roleOf(draft.public.script, role)?.name ?? role} isn't in play`,
        );
      }
      draft.public.characterRules[rule] = on;
    },
  },
};
