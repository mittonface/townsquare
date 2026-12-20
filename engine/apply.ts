import { Rejected, type Handler } from "./core.ts";
import { settleBanshees } from "./slices/banshee.ts";
import { isAllowed } from "./permissions.ts";
import { settleCameras } from "./slices/cameras.ts";
import { settleRules } from "./slices/characterRules.ts";
import { settleChat, settleWhispers } from "./slices/chat.ts";
import { settleReveals } from "./slices/endgame.ts";
import { settleUgHat } from "./slices/seats.ts";
import { registry } from "./slices/index.ts";
import { settleShownGrimoires } from "./slices/telling.ts";
import { settleSecretGhostVotes } from "./slices/voting.ts";
import { settlePick } from "./slices/picks.ts";
import { settleRoshambo } from "./slices/roshambo.ts";
import { settleWakes } from "./slices/wakes.ts";
import { settleWraith } from "./slices/wraith.ts";
import {
  settleStorytellerHands,
  settleStorytellerNotice,
} from "./slices/storytellers.ts";
import { locations } from "./state.ts";
import { syncListeners } from "./voice.ts";
import type {
  Actor,
  ApplyResult,
  Command,
  CommandType,
  Effect,
  GameState,
} from "./types.ts";
import { isObject, type Result, type Validator } from "./validate.ts";

export { MAX_SEATS } from "./core.ts";

const isCommandType = (type: unknown): type is CommandType =>
  typeof type === "string" && Object.hasOwn(registry, type);

const clip = (s: string) => (s.length > 32 ? `${s.slice(0, 32)}...` : s);

/**
 * Check an untrusted command against its type's validator. The result holds
 * a fresh copy with only the checked fields.
 */
export function validateCommand(input: unknown): Result<Command> {
  const type = isObject(input) ? input.type : undefined;
  if (!isCommandType(type)) {
    const name = typeof type === "string" ? clip(type) : typeof type;
    const error = `unknown command ${name}`;
    return { ok: false, error, path: "type", reason: error };
  }
  const validator = registry[type].validate as Validator<Command>;
  const result = validator(input);
  if (result.ok) return result;
  const error = `invalid ${type}: ${result.error}`;
  return { ...result, error };
}

/**
 * Apply a command on behalf of an actor. Pure: never mutates `state`, never
 * reads the clock, and the same inputs always give the same result.
 *
 * The command may come from an untrusted client: it is validated first
 * (unknown type, then payload), then checked against the permission rules,
 * and only then handed to its handler (engine/slices/).
 */
export function apply(
  state: GameState,
  actor: Actor,
  input: unknown,
): ApplyResult {
  const validated = validateCommand(input);
  if (!validated.ok) return { ok: false, error: validated.error };
  const command = validated.value;
  if (!isAllowed(state, actor, command)) {
    return { ok: false, error: `not allowed: ${command.type}` };
  }
  const handler = registry[command.type].apply as Handler<Command>;
  const draft = structuredClone(state);
  const effects: Effect[] = [];
  try {
    handler({ draft, actor, command, effects });
  } catch (e) {
    if (e instanceof Rejected) return { ok: false, error: e.message };
    // Anything else is a bug: validated input should never make a handler
    // throw (tests/engine/fuzz.test.ts). Hosts catch it as a last resort.
    throw e;
  }
  draft.version += 1;
  // character rules follow the grimoire (#349), and the game the rules that
  // are on: first, as the Matron's can end conversations, moving people
  settleRules(draft, state);
  // listener ids of spectators who moved or left are retired (engine/voice.ts)
  syncListeners(draft);
  // chat never names someone who left the game, or a spectator to players:
  // only a change of who is a member, or of their kind, can change that, so
  // every message isn't walked on every command (#158)
  if (membershipChanged(state, draft)) settleChat(draft);
  // whispers (#333) name only seats that exist
  settleWhispers(draft);
  // a camera switch names only current players
  settleCameras(draft);
  // and a raised hand only current storytellers' (#277)
  settleStorytellerHands(draft);
  // and the storyteller notice only a current storyteller
  settleStorytellerNotice(draft);
  // the pick vote (#355) names only seats that exist, ends at nightfall
  settlePick(draft);
  // revealed characters follow the grimoire (#242)
  settleReveals(draft);
  // a Grimoire shown to a player (#353) ends at dawn or when they leave the seat
  settleShownGrimoires(draft);
  // a roshambo ends by night, in a nomination, or without its players (#352)
  settleRoshambo(draft);
  // a night wake (#389) stays open only while its player is in that seat
  settleWakes(draft);
  // the Wraith's eyes close by day and when it may no longer look (#354)
  settleWraith(draft, state);
  // the Ug hat needs the God of Ug and its wearer's seat (#359)
  settleUgHat(draft);
  // a Banshee killed by the Demon (#351) names only seats that exist
  settleBanshees(draft);
  // a vote token a secret vote spent stays hidden only while spent (#356)
  settleSecretGhostVotes(draft);
  // whatever the command, the voice layer hears when anyone moves
  const where = locations(draft);
  if (JSON.stringify(where) !== JSON.stringify(locations(state))) {
    effects.push({ type: "conversationsChanged", locations: where });
  }
  return { ok: true, state: draft, effects };
}

/** Did a member join, leave or change kind between `before` and `after`? */
function membershipChanged(before: GameState, after: GameState): boolean {
  const ids = Object.keys(after.members);
  if (ids.length !== Object.keys(before.members).length) return true;
  return ids.some(
    (id) =>
      !Object.hasOwn(before.members, id) ||
      before.members[id].kind !== after.members[id].kind,
  );
}
