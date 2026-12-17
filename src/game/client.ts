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
  /** "local": not a live game (the placeholder, or a test harness). "remote": a live game on the server. */
  readonly mode: "local" | "remote";
  /** Stop timers and connections. The client can't be used afterwards. */
  dispose(): void;
}
