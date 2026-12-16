import { inject, type App, type InjectionKey } from "vue";
import type { Command } from "../../engine/index.ts";
import { dialog } from "../utils/dialog.js";
import type { GameClient } from "./client.ts";

export const GAME_KEY: InjectionKey<GameClient> = Symbol("game");

/**
 * Vue plugin: provides the game client to every component (`useGame()`, or
 * `this.$game` in the Options API).
 */
export function createGamePlugin(client: GameClient) {
  return {
    install(app: App) {
      app.provide(GAME_KEY, client);
      app.config.globalProperties.$game = client;
    },
  };
}

/** The game client provided by `createGamePlugin`. Call it in `setup()`. */
export function useGame(): GameClient {
  const client = inject(GAME_KEY, null);
  if (!client) throw new Error("useGame() needs the game plugin installed");
  return client;
}

/**
 * Send a command and show an error toast if the engine rejects it.
 * Resolves to true if it was applied.
 */
export async function sendOrToast(
  client: GameClient,
  command: Command,
  toast: (
    message: string,
    options: { type: "error" },
  ) => unknown = dialog.toast,
): Promise<boolean> {
  const result = await client.send(command);
  if (!result.ok) toast(result.error, { type: "error" });
  return result.ok;
}

declare module "vue" {
  interface ComponentCustomProperties {
    $game: GameClient;
  }
}
