/**
 * Character rules in the app (#349; engine/characterRules.ts): what the
 * storyteller's switch on a character's token says, and what players are
 * told while a rule is on. Pure: they never change anything.
 */
import {
  CHARACTER_RULE_IDS,
  CHARACTER_RULES,
  ruleActive,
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
  /** Players' notice while the rule is on. Doesn't name the character. */
  notice: string;
  /** Players' toasts when it turns on and off. */
  turnedOn: string;
  turnedOff: string;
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
  const rules = view.public.characterRules;
  for (const rule of CHARACTER_RULE_IDS) {
    if (CHARACTER_RULES[rule].role === roleId && Object.hasOwn(rules, rule)) {
      return { rule, on: rules[rule] === true };
    }
  }
  return null;
}

/** The rules on now, for players' notices. */
export const activeRules = (view: GameView): CharacterRuleId[] =>
  CHARACTER_RULE_IDS.filter((rule) => ruleActive(view, rule));
