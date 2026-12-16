import { seatOf } from "./state.ts";
import type {
  Ballots,
  GameState,
  GameView,
  Grimoire,
  MemberId,
  MemberKind,
  Notebook,
  Request,
  ToldInfo,
} from "./types.ts";

const copy = <T>(value: T): T => structuredClone(value);

/**
 * Everything `viewer` may see. Built from whole partitions (see the table in
 * docs/design/game-engine.md) and deep-copied, so a view never shares
 * objects with the state. An unknown viewer gets a spectator's view.
 *
 * This function is the security boundary between players; it is covered by
 * the property-based leak tests in tests/engine/leaks.test.ts.
 */
export function view(state: GameState, viewer: MemberId | null): GameView {
  const me = (viewer && state.members[viewer]) || null;
  const kind: MemberKind = me?.kind ?? "spectator";
  const isST = kind === "storyteller";

  return {
    version: state.version,
    me: me && copy(me),
    // spectators are invisible to everyone except storytellers (and themselves)
    members: Object.values(state.members)
      .filter((m) => isST || m.kind !== "spectator" || m.id === viewer)
      .map(copy),
    public: copy(state.public),
    ballots: ballotsFor(state, viewer, kind),
    grimoire: grimoireFor(state, isST),
    told: toldFor(state, viewer, kind),
    notebook: notebookFor(state, viewer),
    requests: requestsFor(state, viewer, isST),
  };
}

function ballotsFor(
  state: GameState,
  viewer: MemberId | null,
  kind: MemberKind,
): Ballots {
  if (kind === "storyteller" || !state.public.settings.secretVote) {
    return copy(state.ballots);
  }
  // secret vote: a player sees only their own seat's vote
  const mySeat = viewer ? seatOf(state, viewer) : undefined;
  const votes: Ballots["votes"] = {};
  if (mySeat && Object.hasOwn(state.ballots.votes, mySeat)) {
    votes[mySeat] = state.ballots.votes[mySeat];
  }
  return { votes };
}

function grimoireFor(state: GameState, isST: boolean): Grimoire | null {
  if (isST) return copy(state.grimoire);
  if (!state.grimoire.revealed) return null;
  // revealed at the end of the game, but vote history stays storyteller-only
  return { ...copy(state.grimoire), voteHistory: [] };
}

function toldFor(
  state: GameState,
  viewer: MemberId | null,
  kind: MemberKind,
): Record<MemberId, ToldInfo> {
  if (kind === "storyteller") return copy(state.told);
  if (kind === "player" && viewer && Object.hasOwn(state.told, viewer)) {
    return { [viewer]: copy(state.told[viewer]) };
  }
  return {};
}

/** Only ever the viewer's own notebook, whatever their role. */
function notebookFor(
  state: GameState,
  viewer: MemberId | null,
): Notebook | null {
  return viewer && Object.hasOwn(state.notebooks, viewer)
    ? copy(state.notebooks[viewer])
    : null;
}

function requestsFor(
  state: GameState,
  viewer: MemberId | null,
  isST: boolean,
): Request[] {
  return state.requests.filter((r) => isST || r.to === viewer).map(copy);
}
