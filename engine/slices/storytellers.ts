import {
  actorId,
  command,
  reject,
  requireMember,
  storyteller,
  vacate,
  validId,
  type Slice,
} from "../core.ts";
import { boolean } from "../validate.ts";
import type { GameState, MemberId, RequestId } from "../types.ts";
import { settleConversations } from "./conversations.ts";

/**
 * A storyteller who becomes a spectator: their promotion requests lapse (a
 * spectator is never shown to players) and they return to the town square.
 */
function demote(state: GameState, member: MemberId): void {
  state.members[member].kind = "spectator";
  state.requests = state.requests.filter((r) => r.from !== member);
  settleConversations(state);
}

/** Co-storytellers: promotion by request, removal and stepping down. */
export type StorytellerCommand =
  | { type: "requestPromotion"; member: MemberId }
  | { type: "respondToPromotion"; request: RequestId; accept: boolean }
  | { type: "removeStoryteller"; member: MemberId }
  | { type: "stepDown" };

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
    apply({ draft, command: { request, accept } }) {
      const found = draft.requests.find((r) => r.id === request);
      if (!found) reject("no such request");
      draft.requests = draft.requests.filter((r) => r.id !== request);
      if (!accept) return;
      const member = found!.to;
      vacate(draft, member); // a promoted player leaves their seat
      draft.members[member].kind = "storyteller";
      settleConversations(draft); // a spectator listening in is now seen there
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
};
