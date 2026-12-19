import {
  alignment,
  command,
  MAX_REMINDERS,
  MAX_SEATS,
  reject,
  storyteller,
  validId,
  validName,
  type Slice,
} from "../core.ts";
import { editionScript, isNpc, isTraveller, parseScript } from "../scripts.ts";
import { forgetInNotebooks } from "./seats.ts";
import type { ScriptRoleInput } from "../scripts.ts";
import type {
  Grimoire,
  MemberId,
  PublicState,
  RoleDefinition,
  RoleId,
  Script,
  Seat,
  SeatId,
} from "../types.ts";
import {
  array,
  boolean,
  custom,
  invalid,
  nullable,
  object,
  record,
  refine,
  string,
  union,
  valid,
  type Validator,
} from "../validate.ts";
import { reminder } from "./grimoire.ts";
import {
  MAX_SCRIPT_ROLES,
  scriptMeta,
  scriptRoles,
  scriptSize,
} from "./script.ts";

/** A whole exported game, as JSON. */
export const MAX_GAME_BYTES = 1024 * 1024;
/** Characters with night progress on one seat. */
export const MAX_NIGHT_PROGRESS = 50;
/** Seat ids as the engine makes them (`s` + nextId), so imports can't collide. */
const SEAT_ID = /^s[1-9][0-9]{0,8}$/;

/** An official edition by id, or a custom script as `loadScript` takes it. */
export type ExportedScript =
  | { editionId: string }
  | { roles: ScriptRoleInput[]; meta: Record<string, unknown> };

/** A seat without what the engine derives (`travellerRole`). */
export type ExportedSeat = Omit<Seat, "travellerRole">;

/** The storyteller's grimoire without the vote history or `revealed`. */
export type ExportedGrimoire = Pick<
  Grimoire,
  "roles" | "reminders" | "bluffs" | "nightProgress"
>;

/**
 * Replaces the script, the Fabled/Loric in play, the seats and the grimoire
 * with exported data (`exportGame`). Members, what players were told,
 * notebooks, requests, the phase, settings and the vote history are kept.
 * An occupant who isn't one of this game's players leaves their seat empty.
 * An occupied seat's pronouns are dropped (#307: they come from accounts).
 * Anything else odd is refused, not repaired.
 */
export type GameCommand = {
  type: "importGame";
  script: ExportedScript;
  npcs: RoleId[];
  seats: ExportedSeat[];
  grimoire: ExportedGrimoire;
};

/** What `importGame` takes: everything but `type`. */
export type ExportedGame = Omit<GameCommand, "type">;

// ------------------------------------------------------------- validators

const seatId = string({ min: 2, max: 10, pattern: SEAT_ID });

const exportedScript = union(
  object({ editionId: validId }),
  // validated exactly as loadScript validates it
  refine(object({ roles: scriptRoles, meta: scriptMeta }), scriptSize),
);

const seat = object({
  id: seatId,
  label: validName,
  pronouns: validName,
  occupant: nullable(validId),
  isDead: boolean,
  ghostVoteUsed: boolean,
  hasTwoVotes: boolean,
  handRaised: boolean,
});

type Bluffs = Grimoire["bluffs"];
const bluffs: Validator<Bluffs> = custom((input) => {
  const list = array(nullable(validId), { max: 3 })(input);
  if (!list.ok) return list;
  if (list.value.length !== 3) return invalid("must have exactly 3 items");
  return valid(list.value as Bluffs);
});

const grimoire = object({
  roles: record(seatId, object({ roleId: validId, alignment }), {
    maxKeys: MAX_SEATS,
  }),
  reminders: record(seatId, array(reminder, { max: MAX_REMINDERS }), {
    maxKeys: MAX_SEATS,
  }),
  bluffs,
  nightProgress: record(
    seatId,
    record(validId, boolean, { maxKeys: MAX_NIGHT_PROGRESS }),
    { maxKeys: MAX_SEATS },
  ),
});

const importGame = refine(
  command("importGame", {
    script: exportedScript,
    // a custom script's Fabled/Loric, plus the Djinn and Bootlegger
    npcs: array(validId, { max: MAX_SCRIPT_ROLES + 2 }),
    seats: array(seat, { max: MAX_SEATS }),
    grimoire,
  }),
  (game) =>
    JSON.stringify(game).length > MAX_GAME_BYTES
      ? `the game must be at most ${MAX_GAME_BYTES} characters as JSON`
      : undefined,
);

// ----------------------------------------------------------------- export

const copy = <T>(value: T): T => structuredClone(value);

/**
 * The game's script, seats and grimoire, exactly as `importGame` takes them.
 * Pure. Takes a `GameState` or a view with the grimoire (a storyteller's);
 * throws without one.
 */
export function exportGame(game: {
  public: PublicState;
  grimoire: Grimoire | null;
}): ExportedGame {
  const { public: pub, grimoire } = game;
  if (!grimoire) throw new Error("exporting a game needs the grimoire");
  return {
    script: exportScript(pub.script),
    npcs: [...pub.npcs],
    seats: pub.seats.map((id) => {
      const seat: Partial<Seat> = copy(pub.seatsById[id]);
      delete seat.travellerRole;
      return seat as ExportedSeat;
    }),
    grimoire: copy({
      roles: grimoire.roles,
      reminders: grimoire.reminders,
      bluffs: grimoire.bluffs,
      nightProgress: grimoire.nightProgress,
    }),
  };
}

function exportScript(script: Script): ExportedScript {
  const { id, ...meta } = script.edition;
  if (id !== "custom") return { editionId: id };
  // a custom role's definition is a valid script entry as it stands
  const entry = (role: RoleDefinition): ScriptRoleInput => ({
    ...(copy(role) as object),
    id: role.id,
  });
  const custom = new Map(script.customRoles.map((r) => [r.id, r]));
  const roles: ScriptRoleInput[] = script.roles.map((roleId) =>
    custom.has(roleId) ? entry(custom.get(roleId)!) : roleId,
  );
  // custom Fabled/Loric aren't in `roles`
  for (const role of script.customRoles) {
    if (!script.roles.includes(role.id)) roles.push(entry(role));
  }
  return { roles, meta: copy(meta) };
}

// ----------------------------------------------------------------- import

const scriptFrom = (input: ExportedScript): Script =>
  "editionId" in input
    ? editionScript(input.editionId) ??
      reject(`unknown edition ${input.editionId}`)
    : parseScript(input.roles, input.meta)?.script ??
      reject("the script has no valid characters");

const unique = <T>(list: T[]) => new Set(list).size === list.length;

export const gameSlice: Slice<GameCommand> = {
  importGame: {
    validate: importGame,
    allowed: storyteller,
    apply({ draft, command }) {
      if (draft.public.nomination) reject("can't import a game during a vote");
      const script = scriptFrom(command.script);

      const { npcs } = command;
      if (!unique(npcs)) reject("a Fabled or Loric is listed twice");
      for (const id of npcs) {
        if (!isNpc(script, id)) reject(`${id} is not a Fabled or Loric`);
      }

      const order = command.seats.map((s) => s.id);
      if (!unique(order)) reject("a seat is listed twice");
      const isSeat = (id: string) => order.includes(id);
      const occupants = command.seats.flatMap((s) =>
        s.occupant === null ? [] : [s.occupant],
      );
      if (!unique(occupants)) reject("a member is seated twice");

      const g = command.grimoire;
      for (const part of [g.roles, g.reminders, g.nightProgress]) {
        for (const id of Object.keys(part)) {
          if (!isSeat(id)) reject(`the grimoire has unknown seat ${id}`);
        }
      }

      const isPlayer = (member: MemberId) =>
        Object.hasOwn(draft.members, member) &&
        draft.members[member].kind === "player";
      const roleOfSeat = (id: SeatId): RoleId | null =>
        Object.hasOwn(g.roles, id) ? g.roles[id].roleId : null;

      const seatsById: Record<SeatId, Seat> = {};
      for (const s of command.seats) {
        const roleId = roleOfSeat(s.id);
        seatsById[s.id] = {
          ...s,
          occupant:
            s.occupant !== null && isPlayer(s.occupant) ? s.occupant : null,
          // pronouns come from accounts (#307): an occupied seat's typed
          // pronouns aren't kept, only an empty seat's
          pronouns: s.occupant === null ? s.pronouns : "",
          travellerRole: isTraveller(script, roleId) ? roleId : null,
        };
      }

      // players' guesses about seats that are gone, or now someone else's
      // (#162): an imported seat id needn't mean the seat it meant here
      for (const id of draft.public.seats) {
        const now = Object.hasOwn(seatsById, id) ? seatsById[id] : null;
        if (now?.occupant !== draft.public.seatsById[id].occupant) {
          forgetInNotebooks(draft, id);
        }
      }

      draft.public.script = script;
      draft.public.npcs = [...npcs];
      draft.public.seats = order;
      draft.public.seatsById = seatsById;
      draft.public.markedSeat = null;
      draft.public.ugHat = null; // an export doesn't carry the Ug hat (#359)
      // nor a Banshee killed by the Demon (#351)
      draft.public.bansheeKilled = [];
      draft.public.bansheeAnnounced = null;
      draft.ballots = { votes: {} };
      draft.grimoire.roles = g.roles;
      draft.grimoire.reminders = g.reminders;
      draft.grimoire.bluffs = g.bluffs;
      draft.grimoire.nightProgress = g.nightProgress;
      // its seats' vote tokens show as imported, to everyone (#356)
      draft.grimoire.secretGhostVotes = [];
      // an imported grimoire is never public until revealed again
      draft.grimoire.revealed = false;
      // nor still shown to anyone as it was before (#353)
      draft.shownGrimoires = {};
      draft.public.revealedRoles = {};

      // new seats must not reuse an imported seat's id
      for (const id of order) {
        draft.nextId = Math.max(draft.nextId, Number(id.slice(1)) + 1);
      }
    },
  },
};
