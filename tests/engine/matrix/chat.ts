import type { ChatCommand } from "../../../engine/slices/chat.ts";
import type { MatrixRows } from "./shared.ts";

// Who may post depends on the channel; tests/engine/chat.test.ts has the
// full matrix per channel. The public chat: players and storytellers, never
// spectators.
export const rows: MatrixRows<ChatCommand> = {
  sendMessage: [
    { type: "sendMessage", channel: "public", text: "hello" },
    ["storyteller", "ownSeatPlayer", "otherPlayer"],
  ],
  deleteMessage: [
    { type: "deleteMessage", thread: "public", n: 1 },
    ["storyteller"],
  ],
};
