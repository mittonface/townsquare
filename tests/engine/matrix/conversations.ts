import type { ConversationCommand } from "../../../engine/slices/conversations.ts";
import type { MatrixRows } from "./shared.ts";

// The fixture in permissions.test.ts (by day): st started conversation "c6"
// with p1 and p2; p2 accepted, p1's invite "i7" is pending, and p3 asked to
// join ("j9").
export const rows: MatrixRows<ConversationCommand> = {
  startConversation: [
    { type: "startConversation", with: ["p3"] },
    ["storyteller", "ownSeatPlayer", "otherPlayer"],
  ],
  // a member of the conversation (p2 is; p1 is only invited)
  inviteToConversation: [
    { type: "inviteToConversation", conversation: "c6", with: ["p3"] },
    ["storyteller", "otherPlayer"],
  ],
  respondToInvite: [
    { type: "respondToInvite", invite: "i7", accept: true },
    ["ownSeatPlayer"],
  ],
  requestToJoin: [
    { type: "requestToJoin", conversation: "c6" },
    ["ownSeatPlayer", "otherPlayer"],
  ],
  // any one current member
  respondToJoinRequest: [
    { type: "respondToJoinRequest", request: "j9", accept: true },
    ["storyteller", "otherPlayer"],
  ],
  enterConversation: [
    { type: "enterConversation", conversation: "c6" },
    ["storyteller", "spectator"],
  ],
  // anyone in the game, by day
  enterRoom: [
    { type: "enterRoom", room: "tower" },
    ["storyteller", "ownSeatPlayer", "otherPlayer", "spectator"],
  ],
  leaveConversation: [
    { type: "leaveConversation" },
    ["storyteller", "ownSeatPlayer", "otherPlayer", "spectator"],
  ],
  // storytellers only (#244); p2 is away in c6
  recallToTownSquare: [{ type: "recallToTownSquare" }, ["storyteller"]],
};
