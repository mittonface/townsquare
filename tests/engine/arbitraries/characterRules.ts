import fc from "fast-check";
import type { CharacterRuleCommand } from "../../../engine/slices/characterRules.ts";
import type { GameState } from "../../../engine/index.ts";
import { as, type Step } from "../fixtures.ts";
import type { Weighted } from "./shared.ts";

// The Matron (#349) comes into play through grimoire.ts's assignRole generator.
export const arbitraries: Weighted<CharacterRuleCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setCharacterRule" as const),
      rule: fc.constant("matron" as const),
      on: fc.boolean(),
    }),
    weight: 1,
  },
];

/** A storyteller flips the Matron's rule, when a Matron is in play. */
export const guidedRuleStepArb: fc.Arbitrary<Step> = fc.constant(
  (state: GameState): [ReturnType<typeof as>, CharacterRuleCommand] | null => {
    const on = state.public.characterRules.matron;
    if (on === undefined) return null;
    return [as("st"), { type: "setCharacterRule", rule: "matron", on: !on }];
  },
);
