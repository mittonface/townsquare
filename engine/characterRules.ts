/**
 * Character rules (#349): a character in play turns a game rule on by
 * default, and the storytellers can switch it off (and on again) from that
 * character's token. The rule ends when the character leaves play (its seat
 * is removed, it gets another character, or a new game starts). A rule with
 * `endsOnDeath` also switches off when its character dies (an exiled
 * Traveller is dead too), but stays listed: the storytellers can switch it
 * back on from the dead character's token, and a revival switches it on.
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
  /**
   * The rule switches off when its character dies (its ability stops), and
   * on again if it comes back to life. Storytellers can still switch it.
   */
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
   * until the day ends. A Minion, so hidden. Switches off when the Organ
   * Grinder dies (its ability stops), as the Voudon's does (#350).
   */
  organGrinder: { role: "organgrinder", endsOnDeath: true, hidden: true },
  /**
   * Voudon (#350): "Only you & the dead can vote. They don't need a vote
   * token to do so. A 50% majority isn't required." Execution votes only
   * (engine/votes.ts: `voudonVoting`, `majority`, `spendsGhostVote`; the
   * ballots in slices/characterRules.ts `settleRules`): exiles are as usual.
   * Switches off with the Voudon's death (maintainer decision). A
   * Traveller, so public: players are told.
   */
  voudon: { role: "voudon", endsOnDeath: true, hidden: false },
  /**
   * Wraith (#354): "You may choose to open your eyes at night. You wake
   * when other evil players do." While on, the Wraith picks its eyes each
   * night: closed, peeking (who is woken) or open (what they're shown and
   * answer, at the risk of being caught): engine/slices/wraith.ts. A Minion,
   * so hidden. Switches off when the Wraith dies (its ability stops).
   */
  wraith: { role: "wraith", endsOnDeath: true, hidden: true },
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

/** The seats holding the rule's character. */
const holders = (state: GameState, rule: CharacterRuleId) =>
  state.public.seats.filter(
    (seat) =>
      Object.hasOwn(state.grimoire.roles, seat) &&
      state.grimoire.roles[seat].roleId === CHARACTER_RULES[rule].role,
  );

/** Is the rule's character in play (dead or alive)? */
export const ruleInPlay = (state: GameState, rule: CharacterRuleId): boolean =>
  holders(state, rule).length > 0;

/**
 * Would the rule be on by default: its character is in play and, for a rule
 * that ends on death, one of them is alive.
 */
function ruleOnByDefault(state: GameState, rule: CharacterRuleId): boolean {
  const seats = holders(state, rule);
  if (!CHARACTER_RULES[rule].endsOnDeath) return seats.length > 0;
  return seats.some((seat) => !state.public.seatsById[seat].isDead);
}

/**
 * A rule whose character came into play turns on (off, for an `endsOnDeath`
 * rule whose character is dead); one whose character left play is
 * forgotten (so it turns on again if the character comes back). An
 * `endsOnDeath` rule switches off when its last living character dies and on
 * when one lives again, from `before` to `state`; otherwise a storyteller's
 * switch holds as long as the character stays in play.
 */
export function settleCharacterRules(
  state: GameState,
  before: GameState,
): void {
  for (const id of CHARACTER_RULE_IDS) {
    const rules = rulesOf(state, id)!;
    const now = ruleOnByDefault(state, id);
    if (!ruleInPlay(state, id)) delete rules[id];
    else if (!Object.hasOwn(rules, id)) rules[id] = now;
    else if (
      CHARACTER_RULES[id].endsOnDeath &&
      ruleInPlay(before, id) &&
      ruleOnByDefault(before, id) !== now
    ) {
      rules[id] = now;
    }
  }
}
