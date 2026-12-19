import type { BansheeCommand } from "../../../engine/slices/banshee.ts";
import type { MatrixRows } from "./shared.ts";

// Only storytellers say a Banshee was killed by the Demon (#351), or undo it.
export const rows: MatrixRows<BansheeCommand> = {
  setBansheeKilled: [
    { type: "setBansheeKilled", seat: "s1", killed: true, announce: true },
    ["storyteller"],
  ],
};
