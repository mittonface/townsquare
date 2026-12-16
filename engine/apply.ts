import { Rejected, type Handler } from "./core.ts";
import { isAllowed } from "./permissions.ts";
import { registry } from "./slices/index.ts";
import type {
  Actor,
  ApplyResult,
  Command,
  Effect,
  GameState,
} from "./types.ts";

export { MAX_SEATS } from "./slices/seats.ts";

/**
 * Apply a command on behalf of an actor. Pure: never mutates `state`, never
 * reads the clock, and the same inputs always give the same result.
 * Handlers live in the slices (engine/slices/).
 */
export function apply(
  state: GameState,
  actor: Actor,
  command: Command,
): ApplyResult {
  const handler = registry[command.type]?.apply as Handler<Command> | undefined;
  if (!handler) return { ok: false, error: `unknown command ${command.type}` };
  if (!isAllowed(state, actor, command)) {
    return { ok: false, error: `not allowed: ${command.type}` };
  }
  const draft = structuredClone(state);
  const effects: Effect[] = [];
  try {
    handler({ draft, actor, command, effects });
  } catch (e) {
    if (e instanceof Rejected) return { ok: false, error: e.message };
    throw e;
  }
  draft.version += 1;
  return { ok: true, state: draft, effects };
}
