/**
 * Character rules (#349): a character in play turns a game rule on by
 * default, and the storytellers can switch it off (and on again) from that
 * character's token. The rule ends when the character leaves play (its seat
 * is removed, it gets another character, or a new game starts) and, for
 * rules with `endsOnDeath`, when it dies.
 *
 * Each rule has an entry while its character is in play: `true` (on) or
 * `false` (a storyteller switched it off). No entry: the character isn't in
 * play. `settleCharacterRules` keeps the entries in step with the grimoire
 * after every command (engine/apply.ts), and `setCharacterRule`
 * (engine/slices/characterRules.ts) is the storytellers' switch.
 *
 * Where the entry lives depends on the rule (`rulesOf`):
 * - a public rule (`hidden: false`) is in `public.characterRules`, so it
 *   tells everyone the character is in play: fine for a Traveller (public
 *   anyway), whose rule players are told about;
 * - a hidden rule (`hidden: true`: players mustn't learn the character is
 *   in play) is in `grimoire.characterRules`, storytellers only. Players
 *   see only its effect, which must look exactly like something the
 *   storytellers can do without the character: the Organ Grinder's secret
 *   votes look like the Secret Vote setting (`votesSecret`,
 *   engine/votes.ts). Its entry is never public, on or off, so no player
 *   view differs while the rule is off.
 *
 * To add a rule: an entry in `CHARACTER_RULES`, then make whatever it
 * changes consult `ruleActive`.
 */
import type { GameState, Grimoire, PublicState, RoleId } from "./types.ts";

export interface CharacterRule {
  /** The character whose presence turns the rule on. */
  role: RoleId;
  /** A dead character stops counting as in play (its ability stops). */
  endsOnDeath: boolean;
  /**
   * Players mustn't learn the character is in play: the rule's entry is in
   * the grimoire, never in public state (see above).
   */
  hidden: boolean;
}

export const CHARACTER_RULES = {
  /**
   * Matron (#349): "Players may not leave their seats to talk in private."
   * No private chats between players (engine/slices/conversations.ts). Stays
   * on while the Matron is dead (an exiled Traveller is dead too);
   * storytellers switch it off when they want.
   */
  matron: { role: "matron", endsOnDeath: false, hidden: false },
  /**
   * Organ Grinder (#356): "All players keep their eyes closed when voting
   * and the vote tally is secret." While on, votes are fully secret to
   * players exactly as with the Secret Vote setting (`votesSecret`,
   * engine/votes.ts; engine/view.ts): nobody else's ballot, no block or
   * thresholds, no marked seat, and dead seats' spent vote tokens hidden
   * until the day ends. A Minion, so hidden. Ends when the Organ Grinder
   * dies (its ability stops), as the Voudon's does (#350).
   */
  organGrinder: { role: "organgrinder", endsOnDeath: true, hidden: true },
} as const satisfies Record<string, CharacterRule>;

export type CharacterRuleId = keyof typeof CHARACTER_RULES;

export const CHARACTER_RULE_IDS = Object.keys(
  CHARACTER_RULES,
) as CharacterRuleId[];

/** The rules whose character is in play, and whether each is on. */
export type CharacterRules = Partial<Record<CharacterRuleId, boolean>>;

/** What the rule readers take: the state, or any view. */
export interface RulesData {
  public: Pick<PublicState, "characterRules">;
  grimoire: Pick<Grimoire, "characterRules"> | null;
}

/**
 * The map holding a rule's entry: public, or the grimoire's for a hidden
 * rule (null in a view without the grimoire, i.e. a player's).
 */
export function rulesOf(
  data: RulesData,
  rule: CharacterRuleId,
): CharacterRules | null {
  return CHARACTER_RULES[rule].hidden
    ? data.grimoire?.characterRules ?? null
    : data.public.characterRules;
}

/**
 * Is the rule on? Works on the state and on any view; a hidden rule reads
 * as off in a view without the grimoire (a player's): use its effect there.
 */
export const ruleActive = (data: RulesData, rule: CharacterRuleId): boolean =>
  rulesOf(data, rule)?.[rule] === true;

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
  for (const id of CHARACTER_RULE_IDS) {
    const rules = rulesOf(state, id)!;
    if (!ruleInPlay(state, id)) delete rules[id];
    else if (!Object.hasOwn(rules, id)) rules[id] = true;
  }
}
