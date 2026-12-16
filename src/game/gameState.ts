/**
 * Game state export and import (the "Game State JSON" modal), through the
 * engine's `exportGame` and `importGame`. The JSON is the engine's own
 * format (script, Fabled/Loric, seats and grimoire), not the old Vuex one.
 */
import { exportGame, type GameView } from "../../engine/index.ts";
import type { GameClient, SendResult } from "./client.ts";

/**
 * The game as the JSON the modal shows. Only a storyteller's view has a
 * grimoire to export; anyone else gets an empty string.
 */
export function gameToJson(view: GameView): string {
  return view.grimoire ? JSON.stringify(exportGame(view)) : "";
}

/**
 * Replace the game's script, seats and grimoire with the exported game
 * `json` describes: one `importGame` command, so it works in a live session
 * too. Resolves with the engine's reason if the text isn't a valid game.
 */
export async function importGameJson(
  client: GameClient,
  json: string,
): Promise<SendResult> {
  let data: unknown;
  try {
    data = JSON.parse(json);
  } catch {
    return { ok: false, error: "that isn't valid JSON" };
  }
  if (data === null || typeof data !== "object" || Array.isArray(data)) {
    return { ok: false, error: "the game state must be an object" };
  }
  return client.send({ type: "importGame", ...data } as Parameters<
    GameClient["send"]
  >[0]);
}
