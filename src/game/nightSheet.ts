/**
 * The night order sheet's rows, for the night order modal and the FIRST
 * NIGHT / OTHER NIGHTS panels (#148): the engine's night order with the
 * markers' wording, each row's characters' seats, and (storytellers) who
 * has been woken.
 */
import type { GameView } from "../../engine/index.ts";
import { roleById, scriptRoles, seatName } from "./helpers.ts";
import { viewNightOrder } from "./viewQueries.ts";

/** What the engine's night order leaves to the sheet: the markers' wording. */
export const NIGHT_MARKERS: Record<
  string,
  {
    name: string;
    team?: string;
    firstNightReminder?: string;
    otherNightReminder?: string;
  }
> = {
  dusk: {
    name: "Dusk",
    firstNightReminder: "Start the Night Phase.",
    otherNightReminder: "Start the Night Phase.",
  },
  dawn: {
    name: "Dawn",
    firstNightReminder: "Wait a few seconds. End the Night Phase.",
    otherNightReminder: "Wait for a few seconds. End the Night Phase.",
  },
  minioninfo: {
    name: "Minion info",
    team: "minion",
    firstNightReminder:
      "If there are 7 or more players, wake all Minions: Show the *THIS IS THE DEMON* token. Point to the Demon. Show the *THESE ARE YOUR MINIONS* token. Point to the other Minions.",
  },
  demoninfo: {
    name: "Demon info & bluffs",
    team: "demon",
    firstNightReminder:
      "If there are 7 or more players, wake the Demon: Show the *THESE ARE YOUR MINIONS* token. Point to all Minions. Show the *THESE CHARACTERS ARE NOT IN PLAY* token. Show 3 not-in-play good character tokens.",
  },
};

export interface NightSheetRow {
  id: string;
  name: string;
  team: string | undefined;
  /** The character (for its icon); undefined for a marker. */
  image: ReturnType<typeof roleById>;
  reminder: string | undefined;
  players: { seat: string; name: string; isDead: boolean }[];
  /** Per seat: the storyteller ticked them off tonight. */
  responded: Record<string, boolean>;
}

export interface NightSheet {
  /** How many characters the script has (0: nothing to show). */
  roles: number;
  first: NightSheetRow[];
  other: NightSheetRow[];
}

export function nightSheet(view: GameView): NightSheet {
  const order = viewNightOrder(view);
  const progress = view.grimoire?.nightProgress ?? {};
  const row = (
    entry: { id: string; seats: string[] },
    night: "firstNight" | "otherNight",
  ): NightSheetRow | null => {
    const marker = NIGHT_MARKERS[entry.id];
    const role = marker ? undefined : roleById(view, entry.id);
    const info = (marker ?? role) as
      | (Record<string, unknown> & { name: string; team?: string })
      | undefined;
    if (!info) return null;
    return {
      id: entry.id,
      name: info.name,
      team: info.team,
      image: role,
      reminder: info[`${night}Reminder`] as string | undefined,
      players: entry.seats.map((seat) => ({
        seat,
        name: seatName(view, seat),
        isDead: !!view.public.seatsById[seat]?.isDead,
      })),
      responded: Object.fromEntries(
        entry.seats.map((seat) => [
          seat,
          !!(progress as Record<string, Record<string, boolean>>)[seat]?.[
            entry.id
          ],
        ]),
      ),
    };
  };
  const rows = (
    entries: readonly { id: string; seats: string[] }[],
    night: "firstNight" | "otherNight",
  ) =>
    entries
      .map((entry) => row(entry, night))
      .filter((r): r is NightSheetRow => r !== null);
  return {
    roles: scriptRoles(view).length,
    first: rows(order.first, "firstNight"),
    other: rows(order.other, "otherNight"),
  };
}
