/**
 * Who won, and what each member's part in a finished game was. Pure: the
 * server stores `gameRecord`'s output (the `gameEnded` effect) as history.
 */
import { roleOf } from "./scripts.ts";
import type {
  Alignment,
  GameParticipant,
  GameRecord,
  GameState,
  RoleId,
  Script,
  Side,
} from "./types.ts";

/**
 * A seat's side. An explicit alignment (1 good, 2 evil) wins; the default (0)
 * comes from the character's team: Townsfolk and Outsiders are good, Minions
 * and Demons evil. Travellers (and Fabled, Loric, unknown or no character)
 * must be set, else null.
 */
export function resolveAlignment(
  script: Script,
  roleId: RoleId | null,
  alignment: Alignment,
): Side | null {
  if (alignment === 1) return "good";
  if (alignment === 2) return "evil";
  const team = roleId === null ? undefined : roleOf(script, roleId)?.team;
  if (team === "townsfolk" || team === "outsider") return "good";
  if (team === "minion" || team === "demon") return "evil";
  return null;
}

/** A player wins if their side won; null when their side isn't known. */
export const playerResult = (
  side: Side | null,
  winner: Side,
): "win" | "loss" | null =>
  side === null ? null : side === winner ? "win" : "loss";

/** The history of the game as it stands, with `winner` as its result. */
export function gameRecord(state: GameState, winner: Side): GameRecord {
  const { script, seats, seatsById } = state.public;
  const participants: GameParticipant[] = Object.values(state.members).map(
    (member) => {
      const seat =
        member.kind === "player"
          ? seats.find((id) => seatsById[id].occupant === member.id) ?? null
          : null;
      const entry = seat === null ? undefined : state.grimoire.roles[seat];
      const character = entry?.roleId ?? null;
      const alignment =
        seat === null
          ? null
          : resolveAlignment(script, character, entry?.alignment ?? 0);
      return {
        member: member.id,
        name: member.name,
        kind: member.kind,
        seat,
        seatIndex: seat === null ? null : seats.indexOf(seat),
        character,
        toldCharacter: Object.hasOwn(state.told, member.id)
          ? state.told[member.id].roleId
          : null,
        alignment,
        isDead: seat !== null && seatsById[seat].isDead,
        result: playerResult(alignment, winner),
      };
    },
  );
  return {
    gameNumber: state.gameNumber,
    winner,
    script: structuredClone(script),
    participants,
    votes: structuredClone(state.grimoire.voteHistory),
  };
}
