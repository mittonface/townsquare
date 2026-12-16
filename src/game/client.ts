/**
 * How the app talks to a game: components render `view` and call `send`.
 * See docs/design/ui-engine-migration.md.
 */
import type { Ref } from "vue";
import type { Command, GameView, MemberId } from "../../engine/index.ts";

export type SendResult = { ok: true } | { ok: false; error: string };

export interface GameClient {
  /** What this viewer may see. Replaced (never mutated) after every change, and frozen. */
  readonly view: Readonly<Ref<GameView>>;
  /** The member this client acts as, or null before a remote client has joined. */
  readonly me: Readonly<Ref<MemberId | null>>;
  /**
   * Ask the engine to apply a command as `me`. Resolves once the command is
   * applied (and `view` updated) or rejected. Never throws.
   */
  send(command: Command): Promise<SendResult>;
  /** "local": the offline grimoire in this browser. "remote": a live game on the server. */
  readonly mode: "local" | "remote";
  /** Stop timers and connections. The client can't be used afterwards. */
  dispose(): void;
}

/**
 * Placeholder for the live-game client (step 2 of #60): it will send
 * commands over the new server protocol and receive views. It has no
 * implementation yet; this type only reserves the shape components rely on.
 */
export interface RemoteGameClient extends GameClient {
  readonly mode: "remote";
}
