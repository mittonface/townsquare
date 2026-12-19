import {
  actorId,
  command,
  MAX_SEATS,
  reject,
  requireMember,
  requireSeat,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { nullable, optional, record } from "../validate.ts";
import { memberOf, seatOf } from "../state.ts";
import type { GameState, MemberId, RoleId, SeatId } from "../types.ts";

/** Telling players what they are, and showing one the Grimoire (#353). */
export type TellingCommand =
  | {
      type: "sendCharacters";
      overrides?: Record<SeatId, RoleId | null>;
    }
  | { type: "tellPlayer"; member: MemberId; roleId: RoleId | null }
  | { type: "clearTold" }
  | { type: "showGrimoire"; seat: SeatId }
  | { type: "hideGrimoire"; seat: SeatId }
  | { type: "closeGrimoire" };

/**
 * A shown Grimoire (#353) lasts while its player is a player in the seat it
 * was shown to, and only for the phase it was shown in: it ends at dawn (or
 * at nightfall, if shown by day), when they leave the seat or the game, and
 * when they stop being a player. `apply` runs it after every command.
 */
export function settleShownGrimoires(state: GameState): void {
  const { phase, seatsById } = state.public;
  for (const [member, shown] of Object.entries(state.shownGrimoires)) {
    const stays =
      Object.hasOwn(state.members, member) &&
      state.members[member].kind === "player" &&
      Object.hasOwn(seatsById, shown.seat) &&
      seatsById[shown.seat].occupant === member &&
      shown.phase.time === phase.time &&
      shown.phase.number === phase.number;
    if (!stays) delete state.shownGrimoires[member];
  }
}

export const tellingSlice: Slice<TellingCommand> = {
  // Copies each seated player's character from the grimoire into what that
  // player has been told. Overrides cover characters like the Drunk, whose
  // player is told something else. Never automatic: grimoire edits after this
  // don't reach players until characters are sent again.
  sendCharacters: {
    validate: command("sendCharacters", {
      overrides: optional(
        record(validId, nullable(validId), { maxKeys: MAX_SEATS }),
      ),
    }),
    allowed: storyteller,
    apply({ draft, command: { overrides = {} }, effects }) {
      const params = {
        edition: draft.public.script.edition.id,
        player_count: draft.public.seats.length,
      };
      const sent: RoleId[] = [];
      for (const seat of draft.public.seats) {
        const occupant = draft.public.seatsById[seat].occupant;
        if (!occupant) continue;
        const roleId = Object.hasOwn(overrides, seat)
          ? overrides[seat]
          : draft.grimoire.roles[seat]?.roleId ?? null;
        draft.told[occupant] = { roleId };
        effects.push({ type: "notify", to: occupant, reason: "characterSent" });
        if (roleId) sent.push(roleId);
      }
      effects.push({ type: "analytics", event: "send_roles", params });
      // one event per character handed out, as the old client reported
      for (const role of sent) {
        effects.push({
          type: "analytics",
          event: "send_role",
          params: { ...params, role },
        });
        effects.push({
          type: "analytics",
          event: `send_role_${role}`,
          params,
        });
      }
    },
  },

  // Tells one seated player their character (or nothing, with null).
  tellPlayer: {
    validate: command("tellPlayer", {
      member: validId,
      roleId: nullable(validId),
    }),
    allowed: storyteller,
    apply({ draft, command: { member, roleId }, effects }) {
      requireMember(draft, member);
      if (!seatOf(draft, member)) reject("that member isn't seated");
      draft.told[member] = { roleId };
      effects.push({ type: "notify", to: member, reason: "characterSent" });
    },
  },

  clearTold: {
    validate: command("clearTold", {}),
    allowed: storyteller,
    apply({ draft }) {
      draft.told = {};
    },
  },

  // Shows the Grimoire to the player in `seat` (#353: the Spy, the Widow, or
  // a house rule): a snapshot of the characters, alignments, reminders and
  // Demon bluffs as they are now. Showing it again refreshes the snapshot.
  // Only that player's view changes (view.ts): no other view, storytellers'
  // included, says it's happening, so at night nobody can tell.
  showGrimoire: {
    validate: command("showGrimoire", { seat: validId }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      const member =
        draft.public.seatsById[seat].occupant ??
        reject("nobody is sitting there");
      const { roles, reminders, bluffs } = draft.grimoire;
      draft.shownGrimoires[member] = {
        seat,
        phase: { ...draft.public.phase },
        grimoire: structuredClone({ roles, reminders, bluffs }),
      };
    },
  },

  // Stops showing the Grimoire to the player in `seat`. Nothing happens if
  // it isn't shown: storytellers' views don't say whether it is.
  hideGrimoire: {
    validate: command("hideGrimoire", { seat: validId }),
    allowed: storyteller,
    apply({ draft, command: { seat } }) {
      requireSeat(draft, seat);
      for (const [member, shown] of Object.entries(draft.shownGrimoires)) {
        if (shown.seat === seat) delete draft.shownGrimoires[member];
      }
    },
  },

  // The player closes the Grimoire they were shown (nothing happens if they
  // weren't shown it).
  closeGrimoire: {
    validate: command("closeGrimoire", {}),
    allowed: (state, actor) => memberOf(state, actor)?.kind === "player",
    apply({ draft, actor }) {
      delete draft.shownGrimoires[actorId(actor)];
    },
  },
};
