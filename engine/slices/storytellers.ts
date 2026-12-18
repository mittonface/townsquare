import {
  actorId,
  command,
  reject,
  requireMember,
  storyteller,
  system,
  vacate,
  validId,
  type Slice,
} from "../core.ts";
import { boolean } from "../validate.ts";
import type {
  Actor,
  GameState,
  Member,
  MemberId,
  PublicState,
  RequestId,
  StorytellerNotice,
} from "../types.ts";
import { moveTo, settleConversations } from "./conversations.ts";

/**
 * Co-storytellers: promotion by request, removal and stepping down, and
 * claiming the role when no storyteller is left (ADR 0001 section 3).
 *
 * Claims: the engine has no clock. The host starts a grace timer when no
 * storyteller is connected and, if none has come back when it fires, sends
 * `openStorytellerClaims` as `system`; a storyteller reconnecting makes it
 * send `closeStorytellerClaims`. While claims are open, the first player or
 * spectator to send `claimStoryteller` becomes a storyteller (a player leaves
 * their seat) and everyone is told who.
 */
export type StorytellerCommand =
  | { type: "requestPromotion"; member: MemberId }
  | { type: "respondToPromotion"; request: RequestId; accept: boolean }
  | { type: "removeStoryteller"; member: MemberId }
  | { type: "stepDown" }
  | { type: "openStorytellerClaims" }
  | { type: "closeStorytellerClaims" }
  | { type: "claimStoryteller" }
  // the sender's own hand (#277); a seat's is `raiseHand`
  | { type: "raiseStorytellerHand"; raised: boolean };

/**
 * Whether the storyteller role can be claimed now: the host opened claims and
 * no storyteller is connected (one who reconnected closes them at once, even
 * before the host says so). Takes a state's or a view's parts, so the UI can
 * ask too: every view lists the storytellers.
 */
export function storytellerClaimsOpen(
  pub: Pick<PublicState, "claimsOpen">,
  members: Iterable<Member>,
): boolean {
  if (pub.claimsOpen !== true) return false;
  for (const m of members) {
    if (m.kind === "storyteller" && m.connected) return false;
  }
  return true;
}

/**
 * Keep `public.storytellerHands` to current storytellers (#277): someone who
 * stepped down, was removed as one or left the game has their hand lowered,
 * so a spectator is never named there. Runs after every command (apply).
 */
export function settleStorytellerHands(state: GameState): void {
  const hands = state.public.storytellerHands;
  const keep = hands.filter(
    (id) =>
      Object.hasOwn(state.members, id) &&
      state.members[id].kind === "storyteller",
  );
  if (keep.length !== hands.length) state.public.storytellerHands = keep;
}

/**
 * Keep `public.storytellerNotice` to a current storyteller: one who stepped
 * down, was removed as one or left the game is no longer announced, so the
 * notice never names a player or spectator, not even someone who rejoins
 * under the same id. Runs after every command (apply).
 */
export function settleStorytellerNotice(state: GameState): void {
  const notice = state.public.storytellerNotice;
  if (!notice) return;
  const still =
    Object.hasOwn(state.members, notice.member) &&
    state.members[notice.member].kind === "storyteller";
  if (!still) state.public.storytellerNotice = null;
}

const claimsOpen = (state: GameState) =>
  storytellerClaimsOpen(state.public, Object.values(state.members));

const hasConnectedStoryteller = (state: GameState) =>
  Object.values(state.members).some(
    (m) => m.kind === "storyteller" && m.connected,
  );

/** A player or spectator in this game (not a storyteller, not a stranger). */
const playerOrSpectator = (state: GameState, actor: Actor): boolean =>
  actor.kind === "member" &&
  Object.hasOwn(state.members, actor.id) &&
  state.members[actor.id].kind !== "storyteller";

/**
 * Make `member` a storyteller: they leave their seat and their requests go.
 * They stay where they are talking: a player stays in their conversation, a
 * spectator listening in one is now listed (seen) there.
 */
function becomeStoryteller(
  draft: GameState,
  member: MemberId,
  kind: StorytellerNotice["kind"],
) {
  vacate(draft, member); // a promoted player leaves their seat
  draft.members[member].kind = "storyteller";
  draft.requests = draft.requests.filter((r) => r.to !== member);
  draft.public.claimsOpen = false;
  draft.public.storytellerNotice = {
    kind,
    member,
    name: draft.members[member].name,
    version: draft.version + 1, // the version this command produces
  };
  settleConversations(draft);
}

/**
 * A storyteller who becomes a spectator: no longer announced (apply runs
 * settleStorytellerNotice), their promotion
 * requests lapse (a spectator is never shown to players) and they return to
 * the town square, which may end their conversation.
 */
function demote(draft: GameState, member: MemberId) {
  draft.members[member].kind = "spectator";
  draft.requests = draft.requests.filter((r) => r.from !== member);
  // from a public room too (#162), where they'd otherwise stay, now hidden
  moveTo(draft, member, null);
  settleConversations(draft);
}

export const storytellerSlice: Slice<StorytellerCommand> = {
  requestPromotion: {
    validate: command("requestPromotion", { member: validId }),
    allowed: storyteller,
    apply({ draft, actor, command: { member }, effects }) {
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
  },

  respondToPromotion: {
    validate: command("respondToPromotion", {
      request: validId,
      accept: boolean,
    }),
    allowed: (state, actor, { request }) =>
      state.requests.some(
        (r) => r.id === request && actor.kind === "member" && r.to === actor.id,
      ),
    apply({ draft, command: { request, accept }, effects }) {
      const found = draft.requests.find((r) => r.id === request);
      if (!found) reject("no such request");
      draft.requests = draft.requests.filter((r) => r.id !== request);
      if (!accept) return;
      const member = found!.to;
      becomeStoryteller(draft, member, "promoted");
      effects.push({
        type: "storytellerChanged",
        kind: "promoted",
        member,
        name: draft.members[member].name,
      });
    },
  },

  removeStoryteller: {
    validate: command("removeStoryteller", { member: validId }),
    allowed: storyteller,
    apply({ draft, actor, command: { member } }) {
      requireMember(draft, member);
      if (draft.members[member].kind !== "storyteller") {
        reject("not a storyteller");
      }
      if (actor.kind === "member" && member === actor.id) {
        reject("use stepDown to stop being a storyteller");
      }
      demote(draft, member);
    },
  },

  stepDown: {
    validate: command("stepDown", {}),
    allowed: storyteller,
    apply({ draft, actor }) {
      demote(draft, actorId(actor));
    },
  },

  // the host's grace timer ran out with no storyteller connected
  openStorytellerClaims: {
    validate: command("openStorytellerClaims", {}),
    allowed: system,
    apply({ draft }) {
      if (hasConnectedStoryteller(draft)) reject("a storyteller is connected");
      if (draft.public.claimsOpen) reject("claims are already open");
      draft.public.claimsOpen = true;
    },
  },

  // a storyteller came back
  closeStorytellerClaims: {
    validate: command("closeStorytellerClaims", {}),
    allowed: system,
    apply({ draft }) {
      if (!draft.public.claimsOpen) reject("claims aren't open");
      draft.public.claimsOpen = false;
    },
  },

  claimStoryteller: {
    validate: command("claimStoryteller", {}),
    allowed: playerOrSpectator,
    apply({ draft, actor, effects }) {
      if (!claimsOpen(draft)) {
        reject("the storyteller role can't be claimed now");
      }
      const member = actorId(actor);
      becomeStoryteller(draft, member, "claimed");
      effects.push({
        type: "storytellerChanged",
        kind: "claimed",
        member,
        name: draft.members[member].name,
      });
    },
  },

  // A signal on the storyteller's tile, seen by everyone (#277); never a
  // vote. Only their own: no storyteller raises another's.
  raiseStorytellerHand: {
    validate: command("raiseStorytellerHand", { raised: boolean }),
    allowed: storyteller,
    apply({ draft, actor, command: { raised } }) {
      const me = actorId(actor);
      const hands = draft.public.storytellerHands;
      const up = hands.includes(me);
      if (raised && !up) hands.push(me);
      if (!raised && up) {
        draft.public.storytellerHands = hands.filter((id) => id !== me);
      }
    },
  },
};
