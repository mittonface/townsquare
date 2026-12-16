/**
 * The night order sheet, computed from the state without changing anything.
 * Ports the old `players/nightOrder` getter and NightOrderModal's sheet
 * (dusk, dawn, Minion and Demon info). Storyteller data: it reads the
 * grimoire.
 */
import { globalNightPosition, type NightMarker } from "./reference/index.ts";
import { otherTravellers, roleOf } from "./scripts.ts";
import type { GameData, RoleId, SeatId } from "./types.ts";

type Night = "firstNight" | "otherNight";

export interface NightOrderEntry {
  id: RoleId | NightMarker;
  kind: "role" | "npc" | "marker";
  /**
   * Sort key: the position in the script's night list (or the role's own
   * night number without one); Fabled/Loric not on the list go right after
   * dusk (+ 1.1), then off-script Travellers (+ 1.2).
   */
  position: number;
  /** Seats with this character (for Minion/Demon info: Minions/the Demon). */
  seats: SeatId[];
}

export interface NightOrder {
  first: NightOrderEntry[];
  other: NightOrderEntry[];
}

/** Minion and Demon info only happen with 7 or more players. */
const INFO_MIN_SEATS = 7;

type NightData = Pick<GameData, "public" | "grimoire">;

function night(state: NightData, key: Night): NightOrderEntry[] {
  const { script, npcs, seats } = state.public;
  const list = script.edition[key];
  const otherList =
    script.edition[key === "firstNight" ? "otherNight" : "firstNight"];
  const listed = (id: string) => (list ? list.indexOf(id) + 1 : 0);
  const dusk = list ? list.indexOf("dusk") + 1 : 0;

  const seatsWith = (test: (roleId: RoleId) => boolean): SeatId[] =>
    seats.filter((seat) => {
      const roleId = state.grimoire?.roles[seat]?.roleId;
      return roleId !== undefined && test(roleId);
    });
  const seatsOf = (id: RoleId) => seatsWith((roleId) => roleId === id);

  const entries: NightOrderEntry[] = [];
  const seen = new Set<string>();
  const add = (entry: NightOrderEntry) => {
    if (entry.position > 0 && !seen.has(entry.id)) {
      seen.add(entry.id);
      entries.push(entry);
    }
  };
  const marker = (id: NightMarker, seats: SeatId[] = []) =>
    add({
      id,
      kind: "marker",
      position: list ? listed(id) : globalNightPosition(key, id),
      seats,
    });

  marker("dusk");
  marker("dawn");
  if (key === "firstNight" && seats.length >= INFO_MIN_SEATS) {
    const team = (t: string) =>
      seatsWith((roleId) => roleOf(script, roleId)?.team === t);
    marker("minioninfo", team("minion"));
    marker("demoninfo", team("demon"));
  }

  // characters on the script; Travellers only when someone has one
  for (const id of script.roles) {
    const role = roleOf(script, id);
    if (!role) continue;
    const inPlay = seatsOf(id);
    if (role.team === "traveller" && !inPlay.length) continue;
    add({
      id,
      kind: "role",
      position: list ? listed(id) : role[key],
      seats: inPlay,
    });
  }

  // characters in play that aren't on the script
  const travellers = new Set(otherTravellers(script).map((r) => r.id));
  for (const seat of seats) {
    const id = state.grimoire?.roles[seat]?.roleId;
    const role = id === undefined ? undefined : roleOf(script, id);
    if (!role || script.roles.includes(role.id) || seen.has(role.id)) continue;
    let position: number;
    if (travellers.has(role.id)) {
      position = role[key] ? (list ? dusk + 0.2 : role[key]) : 0;
    } else if (list) {
      position = listed(role.id);
    } else {
      // only the other night has a list: off-script characters don't act (2001b57)
      position = otherList ? 0 : role[key];
    }
    add({ id: role.id, kind: "role", position, seats: seatsOf(role.id) });
  }

  // Fabled and Loric in play
  for (const id of npcs) {
    const role = roleOf(script, id);
    if (!role) continue;
    const position =
      list && list.includes(id)
        ? listed(id)
        : list && role[key]
          ? dusk + 0.1
          : role[key];
    add({ id, kind: "npc", position, seats: [] });
  }

  return entries.sort((a, b) => a.position - b.position);
}

/**
 * The first-night and other-night sheets: dusk and dawn, Minion and Demon
 * info (7+ players), every character on the script that acts (Travellers
 * only if in play), off-script characters in play, and Fabled/Loric in play.
 * Entries with position 0 don't act and are left out. Pure: changes nothing.
 */
export function nightOrder(state: NightData): NightOrder {
  return {
    first: night(state, "firstNight"),
    other: night(state, "otherNight"),
  };
}

/**
 * Each acting character's number on the grimoire's night order badges:
 * its place among the characters actually in play (seated or Fabled/Loric),
 * so every seat sharing a character gets the same number. A character that
 * doesn't act that night gets 0; one not listed here gets nothing.
 */
export function nightNumbers(
  order: NightOrder,
): Record<RoleId, { first: number; other: number }> {
  const numbers: Record<RoleId, { first: number; other: number }> = {};
  const inPlay = (e: NightOrderEntry) =>
    e.kind === "npc" || (e.kind === "role" && e.seats.length > 0);
  const number = (night: "first" | "other") =>
    order[night].filter(inPlay).forEach((entry, index) => {
      (numbers[entry.id] ??= { first: 0, other: 0 })[night] = index + 1;
    });
  number("first");
  number("other");
  return numbers;
}
