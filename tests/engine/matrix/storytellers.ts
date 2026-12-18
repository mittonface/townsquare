import type { StorytellerCommand } from "../../../engine/slices/storytellers.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<StorytellerCommand> = {
  requestPromotion: [
    { type: "requestPromotion", member: "p2" },
    ["storyteller"],
  ],
  // the fixture in permissions.test.ts adds request "r5" addressed to p2
  respondToPromotion: [
    { type: "respondToPromotion", request: "r5", accept: true },
    ["otherPlayer"],
  ],
  removeStoryteller: [
    { type: "removeStoryteller", member: "st" },
    ["storyteller"],
  ],
  stepDown: [{ type: "stepDown" }, ["storyteller"]],
  // the host's grace timer; whether claims are open is checked when applied
  openStorytellerClaims: [{ type: "openStorytellerClaims" }, ["system"]],
  closeStorytellerClaims: [{ type: "closeStorytellerClaims" }, ["system"]],
  // anyone in the game who isn't a storyteller (and only while claims are
  // open: see tests/engine/storytellers.test.ts)
  claimStoryteller: [
    { type: "claimStoryteller" },
    ["ownSeatPlayer", "otherPlayer", "spectator"],
  ],
  // the storyteller's own hand (#277); a seat's hand is raiseHand
  raiseStorytellerHand: [
    { type: "raiseStorytellerHand", raised: true },
    ["storyteller"],
  ],
};
