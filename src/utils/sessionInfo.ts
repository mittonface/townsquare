// What the session-info panel (#312) and the status block show about the
// live game: the connection, and the people in it. Only what the viewer's
// own view already holds: players' views never list spectators (engine
// view.ts), so neither does this.
import type { GameView, MemberKind } from "../../engine/types.ts";
import type { SessionState } from "../game/session.ts";

export interface ConnectionStatus {
  status: "offline" | "connected" | "reconnecting" | "connecting";
  text: string;
}

/** The live connection in a few words, with the ping when known. */
export function connectionStatus(
  live: Pick<SessionState, "sessionId" | "connected" | "reconnecting" | "ping">,
): ConnectionStatus {
  if (!live.sessionId) return { status: "offline", text: "Not connected" };
  if (live.connected) {
    return {
      status: "connected",
      text: live.ping ? `Connected (${live.ping}ms)` : "Connected",
    };
  }
  return live.reconnecting
    ? { status: "reconnecting", text: "Reconnecting…" }
    : { status: "connecting", text: "Connecting…" };
}

export interface SessionPerson {
  id: string;
  name: string;
  kind: MemberKind;
  /** 1-based seat number, for a seated player. */
  seat: number | null;
  /** Connected to the live game (the viewer always is). */
  connected: boolean;
  me: boolean;
}

export interface SessionPeople {
  storytellers: SessionPerson[];
  /** In seat order, unseated players last. */
  players: SessionPerson[];
  /** Only ever in a storyteller's view (or a spectator's own). */
  spectators: SessionPerson[];
}

/** Everyone in the viewer's view of the game, grouped by role. */
export function sessionPeople(view: GameView): SessionPeople {
  const seatOf = new Map<string, number>();
  view.public.seats.forEach((id, index) => {
    const occupant = view.public.seatsById[id]?.occupant;
    if (occupant) seatOf.set(occupant, index + 1);
  });
  const meId = view.me?.id ?? null;
  const people = view.members.map(
    (m): SessionPerson => ({
      id: m.id,
      name: m.name,
      kind: m.kind,
      seat: seatOf.get(m.id) ?? null,
      connected: m.connected || m.id === meId,
      me: m.id === meId,
    }),
  );
  const of = (kind: MemberKind) => people.filter((p) => p.kind === kind);
  const bySeat = (p: SessionPerson) => p.seat ?? Number.MAX_SAFE_INTEGER;
  return {
    storytellers: of("storyteller"),
    players: of("player").sort((a, b) => bySeat(a) - bySeat(b)),
    spectators: of("spectator"),
  };
}

/** Everyone connected to the live game, the viewer included. */
export function connectedCount(view: GameView): number {
  const meId = view.me?.id;
  return view.members.filter((m) => m.connected || m.id === meId).length;
}

/** Copy `text` to the clipboard; false when the browser refuses. */
export async function copyText(text: string): Promise<boolean> {
  try {
    await navigator.clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
