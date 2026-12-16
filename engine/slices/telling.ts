import {
  command,
  MAX_SEATS,
  reject,
  requireMember,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import { nullable, optional, record } from "../validate.ts";
import { seatOf } from "../state.ts";
import type { MemberId, RoleId, SeatId } from "../types.ts";

/** Telling players what they are. */
export type TellingCommand =
  | {
      type: "sendCharacters";
      overrides?: Record<SeatId, RoleId | null>;
    }
  | { type: "tellPlayer"; member: MemberId; roleId: RoleId | null }
  | { type: "clearTold" };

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
};
