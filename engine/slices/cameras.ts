import { command, reject, storyteller, validId, type Slice } from "../core.ts";
import { boolean } from "../validate.ts";
import type { GameState, MemberId } from "../types.ts";

/**
 * The storytellers' camera switches (#129): every camera in the game off, or
 * one player's. Only switches: who may publish a camera and who sees it is
 * worked out in engine/voice.ts (`canPublishVideo`, `viewers`, `seeing`), and
 * the server enforces it with each member's LiveKit grant, so a modified
 * client can't keep its camera on.
 */
export type CameraCommand =
  | { type: "setCamerasOff"; off: boolean }
  | { type: "setCameraBlocked"; member: MemberId; blocked: boolean };

/**
 * Keep `public.cameras.blocked` to current players: someone who left the game
 * or stopped being a player drops off it. Runs after every command (apply).
 */
export function settleCameras(state: GameState): void {
  const cameras = state.public.cameras;
  const keep = cameras.blocked.filter(
    (id) =>
      Object.hasOwn(state.members, id) && state.members[id].kind === "player",
  );
  if (keep.length !== cameras.blocked.length) cameras.blocked = keep;
}

export const cameraSlice: Slice<CameraCommand> = {
  // Every camera, storytellers' included, until a storyteller turns them on
  // again. The per-player switches are kept meanwhile.
  setCamerasOff: {
    validate: command("setCamerasOff", { off: boolean }),
    allowed: storyteller,
    apply({ draft, command: { off } }) {
      draft.public.cameras.off = off;
    },
  },

  // One player's camera; storytellers and spectators can't be switched.
  setCameraBlocked: {
    validate: command("setCameraBlocked", {
      member: validId,
      blocked: boolean,
    }),
    allowed: storyteller,
    apply({ draft, command: { member, blocked } }) {
      const cameras = draft.public.cameras;
      const listed = cameras.blocked.includes(member);
      if (!blocked) {
        if (!listed) reject("their camera isn't off");
        cameras.blocked = cameras.blocked.filter((id) => id !== member);
        return;
      }
      if (
        !Object.hasOwn(draft.members, member) ||
        draft.members[member].kind !== "player"
      ) {
        reject("only a player's camera can be turned off");
      }
      if (listed) reject("their camera is already off");
      cameras.blocked.push(member);
    },
  },
};
