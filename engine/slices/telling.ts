import { storyteller, type Slice } from "../core.ts";
import type { RoleId, SeatId } from "../types.ts";

/** Telling players what they are. */
export type TellingCommand = {
  type: "sendCharacters";
  overrides?: Record<SeatId, RoleId | null>;
};

export const tellingSlice: Slice<TellingCommand> = {
  // Copies each seated player's character from the grimoire into what that
  // player has been told. Overrides cover characters like the Drunk, whose
  // player is told something else. Never automatic: grimoire edits after this
  // don't reach players until characters are sent again.
  sendCharacters: {
    allowed: storyteller,
    apply({ draft, command: { overrides = {} }, effects }) {
      for (const seat of draft.public.seats) {
        const occupant = draft.public.seatsById[seat].occupant;
        if (!occupant) continue;
        const roleId =
          seat in overrides
            ? overrides[seat]
            : draft.grimoire.roles[seat]?.roleId ?? null;
        draft.told[occupant] = { roleId };
        effects.push({ type: "notify", to: occupant, reason: "characterSent" });
      }
      effects.push({
        type: "analytics",
        event: "send_roles",
        params: { player_count: draft.public.seats.length },
      });
    },
  },
};
