import type { Rule } from "./core.ts";
import { registry } from "./slices/index.ts";
import type {
  Actor,
  Command,
  CommandOf,
  CommandType,
  GameState,
} from "./types.ts";

type Permissions = { [T in CommandType]: Rule<CommandOf<T>> };

/**
 * Who may issue each command, collected from each slice's `allowed` rule
 * (engine/slices/). `apply` refuses anything this table doesn't allow.
 * Checked exhaustively by tests/engine/permissions.test.ts.
 */
export const permissions = Object.fromEntries(
  Object.entries(registry).map(([type, spec]) => [type, spec.allowed]),
) as Permissions;

export function isAllowed(
  state: GameState,
  actor: Actor,
  command: Command,
): boolean {
  const rule = permissions[command.type] as Rule<Command>;
  return rule(state, actor, command);
}
