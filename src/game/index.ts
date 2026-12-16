/**
 * The app's side of the game engine: the client components send commands
 * through, and helpers for reading a GameView.
 * See docs/design/ui-engine-migration.md.
 */
export type { GameClient, RemoteGameClient, SendResult } from "./client.ts";
export {
  LocalGameClient,
  LOCAL_STORYTELLER,
  STORAGE_KEY,
  type LocalGameClientOptions,
  type StorageLike,
} from "./localClient.ts";
export { createGamePlugin, sendOrToast, useGame } from "./plugin.ts";
export * from "./helpers.ts";
export * from "./viewQueries.ts";
export {
  useSession,
  type Session,
  type SessionRole,
  type SessionState,
} from "./session.ts";
export * from "./voting.ts";
export * from "./gameState.ts";
