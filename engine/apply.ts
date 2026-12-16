import { isAllowed } from "./permissions.ts";
import { isStoryteller, newSeat, seatExists, seatOf } from "./state.ts";
import type {
  Actor,
  ApplyResult,
  Command,
  CommandOf,
  CommandType,
  Effect,
  GameState,
  MemberId,
  SeatId,
} from "./types.ts";
import { canStillVote } from "./votes.ts";

export const MAX_SEATS = 20;

class Rejected extends Error {}
const reject = (message: string): never => {
  throw new Rejected(message);
};

interface Context<T extends CommandType> {
  draft: GameState; // a private copy; handlers mutate it freely
  actor: Actor;
  command: CommandOf<T>;
  effects: Effect[];
}

type Handler<T extends CommandType> = (ctx: Context<T>) => void;

const requireSeat = (state: GameState, seat: SeatId): void => {
  if (!seatExists(state, seat)) reject(`unknown seat ${seat}`);
};

const requireMember = (state: GameState, member: MemberId): void => {
  if (!(member in state.members)) reject(`unknown member ${member}`);
};

const actorId = (actor: Actor): MemberId =>
  actor.kind === "member" ? actor.id : reject("a member is required");

/** Leave whatever seat the member occupies (the seat itself stays). */
const vacate = (state: GameState, member: MemberId): void => {
  const seat = seatOf(state, member);
  if (seat) state.public.seatsById[seat].occupant = null;
};

const handlers: { [T in CommandType]: Handler<T> } = {
  addMember({ draft, command: { member } }) {
    if (member.id in draft.members) reject("member already exists");
    draft.members[member.id] = { ...member, connected: true };
  },

  setConnected({ draft, command: { member, connected } }) {
    requireMember(draft, member);
    draft.members[member].connected = connected;
  },

  addSeat({ draft, command: { name } }) {
    if (draft.public.seats.length >= MAX_SEATS) reject("too many seats");
    const id = `s${draft.nextId++}`;
    draft.public.seats.push(id);
    draft.public.seatsById[id] = newSeat(id, name);
  },

  removeSeat({ draft, command: { seat } }) {
    requireSeat(draft, seat);
    if (draft.public.nomination) reject("can't remove seats during a vote");
    draft.public.seats = draft.public.seats.filter((id) => id !== seat);
    delete draft.public.seatsById[seat];
    delete draft.grimoire.roles[seat];
    delete draft.grimoire.reminders[seat];
    delete draft.grimoire.nightProgress[seat];
    if (draft.public.markedSeat === seat) draft.public.markedSeat = null;
  },

  renameSeat({ draft, command: { seat, name } }) {
    requireSeat(draft, seat);
    draft.public.seatsById[seat].name = name.trim().slice(0, 40);
  },

  claimSeat({ draft, actor, command: { seat } }) {
    const me = actorId(actor);
    if (seat === null) return vacate(draft, me);
    requireSeat(draft, seat);
    const occupant = draft.public.seatsById[seat].occupant;
    if (occupant && occupant !== me) reject("seat is taken");
    vacate(draft, me);
    draft.public.seatsById[seat].occupant = me;
  },

  setDead({ draft, command: { seat, isDead } }) {
    requireSeat(draft, seat);
    draft.public.seatsById[seat].isDead = isDead;
  },

  raiseHand({ draft, command: { seat, raised } }) {
    requireSeat(draft, seat);
    draft.public.seatsById[seat].handRaised = raised;
  },

  assignRole({ draft, command: { seat, roleId } }) {
    requireSeat(draft, seat);
    // TODO(engine step 1, item 3): with reference data in the engine,
    // Travellers also update the public `travellerRole`.
    if (roleId === null) delete draft.grimoire.roles[seat];
    else draft.grimoire.roles[seat] = { roleId, alignment: 0 };
  },

  addReminder({ draft, command: { seat, reminder } }) {
    requireSeat(draft, seat);
    (draft.grimoire.reminders[seat] ??= []).push(reminder);
  },

  removeReminder({ draft, command: { seat, index } }) {
    requireSeat(draft, seat);
    const reminders = draft.grimoire.reminders[seat] ?? [];
    if (!(index >= 0 && index < reminders.length)) reject("no such reminder");
    reminders.splice(index, 1);
  },

  // Copies each seated player's character from the grimoire into what that
  // player has been told. Overrides cover characters like the Drunk, whose
  // player is told something else. Never automatic: grimoire edits after this
  // don't reach players until characters are sent again.
  sendCharacters({ draft, command: { overrides = {} }, effects }) {
    for (const seat of draft.public.seats) {
      const occupant = draft.public.seatsById[seat].occupant;
      if (!occupant) continue;
      const roleId =
        seat in overrides
          ? overrides[seat]
          : draft.grimoire.roles[seat]?.roleId ?? null;
      draft.told[occupant] = { roleId };
      effects.push({ type: "notify", to: occupant, reason: "characterSent" });
    }
    effects.push({
      type: "analytics",
      event: "send_roles",
      params: { player_count: draft.public.seats.length },
    });
  },

  setPhase({ draft, command: { time } }) {
    const phase = draft.public.phase;
    if (phase.time === time) return;
    phase.time = time;
    if (time === "night") {
      phase.number += 1;
      draft.grimoire.nightProgress = {};
    }
  },

  setSetting({ draft, command: { key, value } }) {
    draft.public.settings[key] = value;
  },

  nominate({ draft, command: { nominator, nominee } }) {
    requireSeat(draft, nominator);
    requireSeat(draft, nominee);
    if (draft.public.nomination) reject("a nomination is already open");
    draft.public.nomination = {
      nominator,
      nominee,
      inProgress: false,
      lockedUpTo: 0,
      speedMs: 1000,
    };
    draft.ballots = { votes: {} };
  },

  vote({ draft, actor, command: { seat, value } }) {
    requireSeat(draft, seat);
    const nomination = draft.public.nomination;
    if (!nomination) reject("there is no nomination");
    const { seats } = draft.public;
    if (value === 2 && !draft.public.seatsById[seat].hasTwoVotes) {
      reject("this seat has one vote");
    }
    if (
      !isStoryteller(draft, actor) &&
      !canStillVote(
        seats.indexOf(seat),
        seats.indexOf(nomination!.nominee),
        nomination!.lockedUpTo,
        seats.length,
      )
    ) {
      reject("this vote is locked");
    }
    draft.ballots.votes[seat] = value;
  },

  endNomination({ draft }) {
    const nomination = draft.public.nomination;
    if (!nomination) reject("there is no nomination");
    draft.grimoire.voteHistory.push({
      nominator: nomination!.nominator,
      nominee: nomination!.nominee,
      votes: draft.ballots.votes,
      secret: draft.public.settings.secretVote,
    });
    draft.public.nomination = null;
    draft.ballots = { votes: {} };
  },

  revealGrimoire({ draft }) {
    draft.grimoire.revealed = true;
  },

  saveNotebook({ draft, actor, command: { notebook } }) {
    draft.notebooks[actorId(actor)] = notebook;
  },

  requestPromotion({ draft, actor, command: { member }, effects }) {
    requireMember(draft, member);
    if (draft.members[member].kind === "storyteller") {
      reject("already a storyteller");
    }
    if (draft.requests.some((r) => r.to === member)) {
      reject("already asked");
    }
    draft.requests.push({
      id: `r${draft.nextId++}`,
      kind: "promotion",
      from: actorId(actor),
      to: member,
    });
    effects.push({ type: "notify", to: member, reason: "promotion" });
  },

  respondToPromotion({ draft, command: { request, accept } }) {
    const found = draft.requests.find((r) => r.id === request);
    if (!found) reject("no such request");
    draft.requests = draft.requests.filter((r) => r.id !== request);
    if (!accept) return;
    const member = found!.to;
    vacate(draft, member); // a promoted player leaves their seat
    draft.members[member].kind = "storyteller";
  },

  removeStoryteller({ draft, actor, command: { member } }) {
    requireMember(draft, member);
    if (draft.members[member].kind !== "storyteller") {
      reject("not a storyteller");
    }
    if (actor.kind === "member" && member === actor.id) {
      reject("use stepDown to stop being a storyteller");
    }
    draft.members[member].kind = "spectator";
  },

  stepDown({ draft, actor }) {
    draft.members[actorId(actor)].kind = "spectator";
  },
};

/**
 * Apply a command on behalf of an actor. Pure: never mutates `state`, never
 * reads the clock, and the same inputs always give the same result.
 */
export function apply(
  state: GameState,
  actor: Actor,
  command: Command,
): ApplyResult {
  const handler = handlers[command.type] as Handler<CommandType> | undefined;
  if (!handler) return { ok: false, error: `unknown command ${command.type}` };
  if (!isAllowed(state, actor, command)) {
    return { ok: false, error: `not allowed: ${command.type}` };
  }
  const draft = structuredClone(state);
  const effects: Effect[] = [];
  try {
    handler({ draft, actor, command, effects });
  } catch (e) {
    if (e instanceof Rejected) return { ok: false, error: e.message };
    throw e;
  }
  draft.version += 1;
  return { ok: true, state: draft, effects };
}
