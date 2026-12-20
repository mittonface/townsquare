import type { WraithCommand } from "../../../engine/slices/wraith.ts";
import { players, type MatrixRows } from "./shared.ts";

// Players may ask (the handler then refuses anyone who isn't the Wraith
// now, so the refusal looks the same for every other player).
export const rows: MatrixRows<WraithCommand> = {
  setWraithMode: [{ type: "setWraithMode", mode: "peek" }, players],
  setWraithCatchChance: [
    { type: "setWraithCatchChance", chance: 10 },
    ["storyteller"],
  ],
  setWraithStyle: [{ type: "setWraithStyle", style: "voice" }, ["storyteller"]],
  // storytellers only; the handler then refuses unless a Wraith may look
  pullInWraith: [
    { type: "pullInWraith", conversation: "c6", wraith: "p1" },
    ["storyteller"],
  ],
};
