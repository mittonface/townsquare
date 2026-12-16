import { isStoryteller, isSystem, memberOf, occupies } from "./state.ts";
import type {
  Actor,
  Command,
  CommandOf,
  CommandType,
  GameState,
} from "./types.ts";

type Rule<T extends CommandType> = (
  state: GameState,
  actor: Actor,
  command: CommandOf<T>,
) => boolean;

// shared rules that only depend on who is acting
const storyteller = (state: GameState, actor: Actor): boolean =>
  isStoryteller(state, actor);

const system = (_state: GameState, actor: Actor): boolean => isSystem(actor);

/**
 * Who may issue each command. This is the single place permissions are
 * decided; `apply` refuses anything this table doesn't allow.
 * Checked exhaustively by tests/engine/permissions.test.ts.
 */
export const permissions: { [T in CommandType]: Rule<T> } = {
  addMember: system,
  setConnected: system,

  addSeat: storyteller,
  removeSeat: storyteller,
  renameSeat: (state, actor, { seat }) =>
    isStoryteller(state, actor) ||
    (state.public.settings.allowSelfNaming && occupies(state, actor, seat)),
  // players choose their own seat (or leave it with seat: null)
  claimSeat: (state, actor) => memberOf(state, actor)?.kind === "player",
  setDead: storyteller,
  raiseHand: (state, actor, { seat }) =>
    isStoryteller(state, actor) || occupies(state, actor, seat),

  assignRole: storyteller,
  addReminder: storyteller,
  removeReminder: storyteller,
  sendCharacters: storyteller,

  setPhase: storyteller,
  setSetting: storyteller,

  nominate: storyteller,
  // a player votes for their own seat; storytellers can set any seat
  vote: (state, actor, { seat }) =>
    isStoryteller(state, actor) || occupies(state, actor, seat),
  endNomination: storyteller,

  revealGrimoire: storyteller,

  saveNotebook: (state, actor) => memberOf(state, actor)?.kind === "player",

  requestPromotion: storyteller,
  respondToPromotion: (state, actor, { request }) =>
    state.requests.some(
      (r) => r.id === request && actor.kind === "member" && r.to === actor.id,
    ),
  removeStoryteller: storyteller,
  stepDown: storyteller,
};

export function isAllowed(
  state: GameState,
  actor: Actor,
  command: Command,
): boolean {
  const rule = permissions[command.type] as Rule<CommandType>;
  return rule(state, actor, command);
}
