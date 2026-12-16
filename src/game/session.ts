/**
 * Live-session lifecycle: hosting, joining and leaving a game on the server
 * (the /v2 protocol, see engine/protocol.ts and server/README.md).
 *
 * CONTRACT ONLY. This stub fixes the API that the menu and app components
 * call. The implementation (RemoteGameClient, reconnects, switching the
 * provided GameClient between local and remote) is being built separately;
 * see docs/design/ui-engine-migration.md and #60.
 */
import { readonly, ref, type Ref } from "vue";

export type SessionRole = "storyteller" | "player" | "spectator";

export interface SessionState {
  /** "local": the offline grimoire. "remote": connected (or connecting) to a live game. */
  mode: "local" | "remote";
  /** The session id while remote, else null. */
  sessionId: string | null;
  role: SessionRole | null;
  /** True once the server has welcomed us and sent the first view. */
  connected: boolean;
  /** True while trying to get back after a dropped connection. */
  reconnecting: boolean;
  /** Round-trip time to the server in ms, when known. */
  ping: number | null;
  /** The last fatal error (e.g. "not_storyteller"), cleared on the next host or join. */
  error: string | null;
}

export interface Session {
  readonly state: Readonly<Ref<SessionState>>;
  /** Host a new live game as storyteller, uploading the local grimoire. */
  host(sessionId: string): Promise<void>;
  /** Join an existing live game as a player (or spectator). */
  join(
    sessionId: string,
    as?: Exclude<SessionRole, "storyteller">,
  ): Promise<void>;
  /** Leave the live game and return to the local grimoire. */
  leave(): Promise<void>;
  /** The link players open to join (e.g. "https://…/#abc123"), or null when local. */
  shareUrl(): string | null;
}

const state = ref<SessionState>({
  mode: "local",
  sessionId: null,
  role: null,
  connected: false,
  reconnecting: false,
  ping: null,
  error: null,
});

const notImplemented = (what: string) =>
  Promise.reject(new Error(`live sessions are not implemented yet: ${what}`));

/** The app's live session. Stub until the remote client lands. */
export function useSession(): Session {
  return {
    state: readonly(state) as Readonly<Ref<SessionState>>,
    host: () => notImplemented("host"),
    join: () => notImplemented("join"),
    leave: async () => {},
    shareUrl: () => null,
  };
}
