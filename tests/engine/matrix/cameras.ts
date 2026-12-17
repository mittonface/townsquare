import type { CameraCommand } from "../../../engine/slices/cameras.ts";
import type { MatrixRows } from "./shared.ts";

export const rows: MatrixRows<CameraCommand> = {
  setCamerasOff: [{ type: "setCamerasOff", off: true }, ["storyteller"]],
  setCameraBlocked: [
    { type: "setCameraBlocked", member: "p1", blocked: true },
    ["storyteller"],
  ],
};
