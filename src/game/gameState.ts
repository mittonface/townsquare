/**
 * Game state export and import (the "Game State JSON" modal).
 *
 * The document keeps the shape the old modal wrote, so old exports still
 * load: `{ bluffs, edition, roles, npcs, players }`.
 *
 * Export is built from a GameView. Import has no engine command (GAP:
 * importGame): it replays engine commands on a copy of the local game, so the
 * engine validates everything, then swaps the result in with
 * `LocalGameClient.replaceState`. Live games can't import yet.
 */
import {
  apply,
  type Actor,
  type Alignment,
  type Command,
  type GameState,
  type GameView,
  type RoleDefinition,
  type RoleId,
} from "../../engine/index.ts";
import { roleOf } from "../../engine/scripts.ts";
import type { GameClient, SendResult } from "./client.ts";
import { npcsInPlay, roleById, seatName, seatRole } from "./helpers.ts";
import { LocalGameClient } from "./localClient.ts";

const isObject = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === "object" && !Array.isArray(value);

/** A character as the export lists it: official ones by id, custom ones in full. */
const exportRole = (role: RoleDefinition): Record<string, unknown> => {
  if (!role.isCustom) return { id: role.id };
  const rest: Record<string, unknown> = { ...role };
  delete rest.isCustom;
  return rest;
};

/** The game as the JSON the modal shows. Storytellers get everything they can see. */
export function exportGame(view: GameView): string {
  const { script, seats, seatsById } = view.public;
  const isOfficial = script.edition.id !== "custom";
  return JSON.stringify({
    bluffs: (view.grimoire?.bluffs ?? [null, null, null]).map((id) => id ?? ""),
    edition: isOfficial ? { id: script.edition.id } : script.edition,
    roles: isOfficial
      ? ""
      : script.roles
          .map((id) => roleById(view, id))
          .filter((r): r is RoleDefinition => r !== undefined)
          .map(exportRole),
    npcs: npcsInPlay(view).map(exportRole),
    players: seats.map((id) => {
      const seat = seatsById[id];
      const sr = seatRole(view, id);
      return {
        name: seatName(view, id),
        role: sr?.role.id ?? "",
        alignmentIndex: sr?.alignment ?? 0,
        reminders: (view.grimoire?.reminders[id] ?? []).map((r) => ({
          role: r.roleId,
          name: r.text,
        })),
        isDead: seat.isDead,
        isVoteless: seat.ghostVoteUsed,
        hasTwoVotes: seat.hasTwoVotes,
        handRaised: seat.handRaised,
        pronouns: seat.pronouns,
      };
    }),
  });
}

/**
 * The state `data` (parsed export JSON) describes, built on a copy of
 * `current` by replaying engine commands as `me`. Throws an Error with the
 * reason when the data is unusable.
 */
export function importedState(
  current: GameState,
  me: string,
  data: unknown,
): GameState {
  if (!isObject(data)) throw new Error("the game state must be an object");
  const actor: Actor = { kind: "member", id: me };
  let state = current;
  const run = (command: Command) => {
    const result = apply(state, actor, command);
    if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
    state = result.state;
  };
  /** For details a bad entry may get wrong: skip it rather than refuse everything. */
  const tryRun = (command: Command) => {
    const result = apply(state, actor, command);
    if (result.ok) state = result.state;
  };

  const { bluffs, edition, roles, npcs, players } = data;
  const history = current.grimoire.voteHistory;
  run({ type: "clearSeats" });
  run({ type: "clearRoles" });

  const npcInputs = Array.isArray(npcs) ? npcs : [];
  const npcId = (n: unknown): string | undefined =>
    typeof n === "string" ? n : isObject(n) ? String(n.id ?? "") : undefined;
  if (Array.isArray(roles) && roles.length) {
    const meta: Record<string, unknown> = isObject(edition)
      ? { ...edition }
      : {};
    delete meta.id;
    // custom Fabled and Loric are defined in `npcs`; loadScript needs them
    run({ type: "loadScript", roles: [...roles, ...npcInputs], meta });
  } else if (isObject(edition) && typeof edition.id === "string") {
    run({ type: "setEdition", editionId: edition.id });
  }
  for (const n of npcInputs) {
    const id = npcId(n);
    if (id && !state.public.npcs.includes(id)) {
      run({ type: "addNpc", roleId: id });
    }
  }

  const known = (id: unknown): id is RoleId =>
    typeof id === "string" && !!roleOf(state.public.script, id);
  if (Array.isArray(bluffs)) {
    for (const index of [0, 1, 2] as const) {
      const id = bluffs[index];
      run({ type: "setBluff", index, roleId: known(id) ? id : null });
    }
  }

  const list = Array.isArray(players) ? players.filter(isObject) : [];
  if (list.length) {
    run({ type: "addSeats", count: list.length });
    list.forEach((p, i) => {
      const seat = state.public.seats[i];
      if (typeof p.name === "string" && p.name) {
        run({ type: "setSeatLabel", seat, label: p.name });
      }
      if (known(p.role)) {
        run({ type: "assignRole", seat, roleId: p.role });
        if (p.alignmentIndex === 1 || p.alignmentIndex === 2) {
          run({
            type: "setAlignment",
            seat,
            alignment: p.alignmentIndex as Alignment,
          });
        }
      }
      for (const r of Array.isArray(p.reminders) ? p.reminders : []) {
        if (!isObject(r)) continue;
        const roleId = r.role ?? r.roleId;
        const text = r.name ?? r.text;
        if (typeof roleId === "string" && typeof text === "string") {
          tryRun({ type: "addReminder", seat, reminder: { roleId, text } });
        }
      }
      if (p.isDead === true) run({ type: "setDead", seat, isDead: true });
      if (p.isVoteless === true) {
        run({ type: "setGhostVoteUsed", seat, used: true });
      }
      if (p.hasTwoVotes === true) {
        run({ type: "setTwoVotes", seat, hasTwoVotes: true });
      }
      if (p.handRaised === true) {
        run({ type: "raiseHand", seat, raised: true });
      }
      if (typeof p.pronouns === "string" && p.pronouns) {
        run({ type: "setPronouns", seat, pronouns: p.pronouns });
      }
    });
  }

  // the history of the nominations isn't part of the export: keep it
  return {
    ...state,
    grimoire: { ...state.grimoire, voteHistory: history },
  };
}

/**
 * Replace the local game with the one `json` describes.
 * GAP: importGame. Local only; a live game reports an error.
 */
export function importGame(client: GameClient, json: string): SendResult {
  if (!(client instanceof LocalGameClient)) {
    return { ok: false, error: "importing isn't possible in a live game yet" };
  }
  try {
    const state = importedState(
      client.state,
      client.me.value!,
      JSON.parse(json),
    );
    return client.replaceState(state);
  } catch (e) {
    return { ok: false, error: e instanceof Error ? e.message : String(e) };
  }
}
