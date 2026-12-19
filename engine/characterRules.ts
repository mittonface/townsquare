/**
 * Character rules (#349): a character in play turns a game rule on by
 * default, and the storytellers can switch it off (and on again) from that
 * character's token. The rule ends when the character leaves play (its seat
 * is removed, it gets another character, or a new game starts) and, for
 * rules with `endsOnDeath`, when it dies.
 *
 * `public.characterRules` holds one entry per rule whose character is in
 * play: `true` (on) or `false` (a storyteller switched it off). No entry: the
 * character isn't in play. `settleCharacterRules` keeps it in step with the
 * grimoire after every command (engine/apply.ts), and `setCharacterRule`
 * (engine/slices/characterRules.ts) is the storytellers' switch.
 *
 * The map is public, so it tells everyone the character is in play: fine
 * for a Traveller (public anyway); for anyone else it's the ability's own
 * visible effect. To add a rule: an entry in `CHARACTER_RULES`, then make
 * whatever it changes consult `ruleActive`.
 */
import type { GameState, PublicState, RoleId } from "./types.ts";

export interface CharacterRule {
  /** The character whose presence turns the rule on. */
  role: RoleId;
  /** A dead character stops counting as in play (its ability stops). */
  endsOnDeath: boolean;
}

export const CHARACTER_RULES = {
  /**
   * Matron (#349): "Players may not leave their seats to talk in private."
   * No private chats between players (engine/slices/conversations.ts). Stays
   * on while the Matron is dead (an exiled Traveller is dead too);
   * storytellers switch it off when they want.
   */
  matron: { role: "matron", endsOnDeath: false },
} as const satisfies Record<string, CharacterRule>;

export type CharacterRuleId = keyof typeof CHARACTER_RULES;

export const CHARACTER_RULE_IDS = Object.keys(
  CHARACTER_RULES,
) as CharacterRuleId[];

/** The rules whose character is in play, and whether each is on. */
export type CharacterRules = Partial<Record<CharacterRuleId, boolean>>;

/** Is the rule on? Works on the state and on any view (it's public). */
export const ruleActive = (
  data: { public: Pick<PublicState, "characterRules"> },
  rule: CharacterRuleId,
): boolean => data.public.characterRules?.[rule] === true;

/** Is the rule's character in play (and alive, if the rule ends on death)? */
export function ruleInPlay(state: GameState, rule: CharacterRuleId): boolean {
  const { role, endsOnDeath } = CHARACTER_RULES[rule];
  return state.public.seats.some(
    (seat) =>
      Object.hasOwn(state.grimoire.roles, seat) &&
      state.grimoire.roles[seat].roleId === role &&
      !(endsOnDeath && state.public.seatsById[seat].isDead),
  );
}

/**
 * A rule whose character came into play turns on; one whose character left
 * play is forgotten (so it turns on again if the character comes back). A
 * storyteller's switch holds as long as the character stays in play.
 */
export function settleCharacterRules(state: GameState): void {
  const rules = state.public.characterRules;
  for (const id of CHARACTER_RULE_IDS) {
    if (!ruleInPlay(state, id)) delete rules[id];
    else if (!Object.hasOwn(rules, id)) rules[id] = true;
  }
}
