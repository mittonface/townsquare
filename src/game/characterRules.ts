/**
 * Character rules in the app (#349; engine/characterRules.ts): what the
 * storyteller's switch on a character's token says, and what players are
 * told while a rule is on. Pure: they never change anything.
 */
import {
  CHARACTER_RULE_IDS,
  CHARACTER_RULES,
  ruleActive,
  rulesOf,
  type CharacterRuleId,
} from "../../engine/characterRules.ts";
import type { GameView, SeatId } from "../../engine/index.ts";

export { ruleActive, type CharacterRuleId };

/** A token menu entry: its label and Font Awesome icon. */
export interface RuleSwitch {
  label: string;
  icon: string;
}

export interface CharacterRuleText {
  /** The switch while the rule is on (it turns it off). */
  turnOff: RuleSwitch;
  /** The switch while the rule is off (it turns it on). */
  turnOn: RuleSwitch;
  /**
   * Players' notice while the rule is on, and their toasts when it turns
   * on and off. Never name the character. Null for a hidden rule (the Organ
   * Grinder's, #356): players never learn it's on, only its effect, which
   * has its own notice (the vote panel's "Today's votes are secret").
   */
  notice: string | null;
  turnedOn: string | null;
  turnedOff: string | null;
}

export const CHARACTER_RULE_TEXT: Record<CharacterRuleId, CharacterRuleText> = {
  matron: {
    turnOff: { label: "Allow private chats", icon: "comments" },
    turnOn: { label: "Block private chats", icon: "comment-slash" },
    notice:
      "Private chats between players are off. You can still talk privately with the storyteller.",
    turnedOn:
      "Private chats between players are off: player-only chats ended. You can still talk privately with the storyteller.",
    turnedOff: "Private chats between players are allowed again.",
  },
  organGrinder: {
    turnOff: { label: "Stop secret votes", icon: "eye" },
    turnOn: { label: "Make votes secret", icon: "eye-slash" },
    notice: null,
    turnedOn: null,
    turnedOff: null,
  },
};

/** The rule a seat's token switches, as the storyteller sees it. */
export interface SeatRule {
  rule: CharacterRuleId;
  on: boolean;
}

/**
 * The character rule the storyteller can switch from this seat's token:
 * the seat holds that rule's character, and it's in play. Null for anyone
 * else (only storytellers see the grimoire).
 */
export function seatCharacterRule(
  view: GameView,
  seat: SeatId,
): SeatRule | null {
  const roleId = view.grimoire?.roles[seat]?.roleId;
  if (!roleId || view.me?.kind !== "storyteller") return null;
  for (const rule of CHARACTER_RULE_IDS) {
    // a hidden rule's entry is in the grimoire (#356)
    const rules = rulesOf(view, rule) ?? {};
    if (CHARACTER_RULES[rule].role === roleId && Object.hasOwn(rules, rule)) {
      return { rule, on: rules[rule] === true };
    }
  }
  return null;
}

/**
 * The public rules on now, for players' notices. Never a hidden rule (#356):
 * nobody is told about it, not even a storyteller in a notice meant for all.
 */
export const activeRules = (view: GameView): CharacterRuleId[] =>
  CHARACTER_RULE_IDS.filter(
    (rule) => !CHARACTER_RULES[rule].hidden && ruleActive(view, rule),
  );
