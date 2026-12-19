/**
 * The Banshee (#351): "If the Demon kills you, all players learn this. From
 * now on, you may nominate twice per day and vote twice per nomination."
 *
 * The storyteller says so from the Banshee's token (`setBansheeKilled`).
 * From then on the seat is in `public.bansheeKilled`: it votes twice
 * (`seatVoteWeight`) and votes while dead without ever spending a ghost
 * vote (`ghostVoteExempt`, `spendsGhostVote`). Nominating twice needs
 * nothing: storytellers start nominations, with no per-player limit.
 *
 * Privacy: the Banshee is a hidden Townsfolk. Nothing public is derived
 * from a seat's character: only this command, which the ability says
 * everyone learns, makes anything public. It doesn't check the grimoire
 * either, so a refusal can't tell anyone what a seat is.
 */
import {
  command,
  requireSeat,
  storyteller,
  validId,
  type Slice,
} from "../core.ts";
import type { GameState, SeatId } from "../types.ts";
import { boolean, optional } from "../validate.ts";
import { seatExists } from "../state.ts";
import { dropSecondVote } from "./seats.ts";

export type BansheeCommand =
  // `killed`: the seat's Banshee was killed by the Demon, or (false) undo it.
  // `announce` (killing only) tells everyone (public.bansheeAnnounced).
  {
    type: "setBansheeKilled";
    seat: SeatId;
    killed: boolean;
    announce?: boolean;
  };

/**
 * `public.bansheeKilled` names only seats that exist, once each. Run after
 * every command (engine/apply.ts).
 */
export function settleBanshees(draft: GameState): void {
  const list = draft.public.bansheeKilled;
  if (list.every((seat) => seatExists(draft, seat))) return;
  draft.public.bansheeKilled = list.filter((seat) => seatExists(draft, seat));
  if (!draft.public.bansheeKilled.length) {
    draft.public.bansheeAnnounced = null;
  }
}

export const bansheeSlice: Slice<BansheeCommand> = {
  // In one go: the seat is dead, Voting Twice is on (for the storyteller's
  // two-vote tools), the seat votes twice and its ghost vote is unspent for
  // good. Undoing takes the second vote and the exemption away (a ballot of
  // 2 drops to 1, unless the seat votes twice for another reason) and the
  // announcement with it; the death and Voting Twice stay as they are.
  setBansheeKilled: {
    validate: command("setBansheeKilled", {
      seat: validId,
      killed: boolean,
      announce: optional(boolean),
    }),
    allowed: storyteller,
    apply({ draft, command: { seat, killed, announce } }) {
      requireSeat(draft, seat);
      const pub = draft.public;
      const others = pub.bansheeKilled.filter((s) => s !== seat);
      if (killed) {
        pub.bansheeKilled = [...others, seat];
        pub.settings.twoVotesEnabled = true;
        pub.seatsById[seat].isDead = true;
        pub.seatsById[seat].ghostVoteUsed = false;
        if (announce) pub.bansheeAnnounced = { version: draft.version + 1 };
        return;
      }
      pub.bansheeKilled = others;
      dropSecondVote(draft, seat);
      if (!others.length) pub.bansheeAnnounced = null;
    },
  },
};
