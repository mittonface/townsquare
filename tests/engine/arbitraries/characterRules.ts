import fc from "fast-check";
import type { CharacterRuleCommand } from "../../../engine/slices/characterRules.ts";
import {
  CHARACTER_RULE_IDS,
  rulesOf,
  type CharacterRuleId,
} from "../../../engine/characterRules.ts";
import type { GameState } from "../../../engine/index.ts";
import { as, type Step } from "../fixtures.ts";
import type { Weighted } from "./shared.ts";

// The Matron (#349), the Organ Grinder (#356) and the Voudon (#350) come
// into play through grimoire.ts's assignRole generators.
export const arbitraries: Weighted<CharacterRuleCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setCharacterRule" as const),
      rule: fc.constantFrom(...CHARACTER_RULE_IDS),
      on: fc.boolean(),
    }),
    weight: 1,
  },
];

/** A storyteller flips a rule whose character is in play, if any is. */
export const guidedRuleStepArb: fc.Arbitrary<Step> = fc
  .constantFrom(...CHARACTER_RULE_IDS)
  .map(
    (rule: CharacterRuleId) =>
      (
        state: GameState,
      ): [ReturnType<typeof as>, CharacterRuleCommand] | null => {
        const on = rulesOf(state, rule)![rule];
        if (on === undefined) return null;
        return [as("st"), { type: "setCharacterRule", rule, on: !on }];
      },
  );
