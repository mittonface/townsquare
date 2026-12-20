import fc from "fast-check";
import type { Actor, Command, GameState } from "../../../engine/index.ts";
import type { WraithCommand } from "../../../engine/slices/wraith.ts";
import { as } from "../fixtures.ts";
import { PLAYERS, seatArb, type Weighted } from "./shared.ts";

/**
 * The Wraith (#354). It comes into play through grimoire.ts's assignRole
 * generators; anyone may ask to open their eyes (only the Wraith, at night,
 * is let), and storytellers set the catch chance.
 */
const modeArb = fc.constantFrom(
  "closed" as const,
  "peek" as const,
  "open" as const,
);

export const arbitraries: Weighted<WraithCommand>[] = [
  {
    arbitrary: fc.record({
      type: fc.constant("setWraithMode" as const),
      mode: modeArb,
    }),
    weight: 2,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setWraithCatchChance" as const),
      chance: fc.integer({ min: 0, max: 100 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("setWraithStyle" as const),
      style: fc.constantFrom("screen" as const, "voice" as const),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("pullInWraith" as const),
      conversation: fc.constantFrom("c1", "c5", "c9", "c12"),
      wraith: fc.constantFrom(...PLAYERS),
    }),
    weight: 1,
  },
];

const st = (state: GameState) =>
  Object.values(state.members).find((m) => m.kind === "storyteller");

/**
 * Bring a Wraith into play and the night on: a storyteller makes a seat
 * the Wraith (or another seat good or evil, so catches are rolled for some
 * wakes and not others), raises the catch chance so catches happen, or
 * makes it night.
 */
export const guidedSetupStepArb = fc
  .tuple(fc.nat(3), seatArb, fc.integer({ min: 20, max: 100 }))
  .map(
    ([what, seat, chance]) =>
      (state: GameState): [Actor, Command] | null => {
        const storyteller = st(state);
        if (!storyteller) return null;
        const actor = as(storyteller.id);
        switch (what) {
          case 0:
            return [actor, { type: "assignRole", seat, roleId: "wraith" }];
          case 1:
            return [actor, { type: "assignRole", seat, roleId: "imp" }];
          case 2:
            return [actor, { type: "setWraithCatchChance", chance }];
          default:
            return [actor, { type: "setPhase", time: "night" }];
        }
      },
  );

/** A player in a Wraith's seat opens, half-opens or closes their eyes. */
export const guidedModeStepArb = fc
  .tuple(fc.nat(), modeArb)
  .map(([i, mode]) => (state: GameState): [Actor, Command] | null => {
    const wraiths = state.public.seats
      .filter((seat) => state.grimoire.roles[seat]?.roleId === "wraith")
      .map((seat) => state.public.seatsById[seat].occupant)
      .filter((m): m is string => m !== null);
    if (!wraiths.length) return null;
    return [as(wraiths[i % wraiths.length]), { type: "setWraithMode", mode }];
  });

/** The occupants of the Wraith's seats. */
const wraithsIn = (state: GameState) =>
  state.public.seats
    .filter((seat) => state.grimoire.roles[seat]?.roleId === "wraith")
    .map((seat) => state.public.seatsById[seat].occupant)
    .filter((m): m is string => m !== null);

/**
 * The Wraith in voice (#395): a storyteller sets the voice style (now and
 * then back on screen), starts night chats with players or invites more,
 * and pulls a Wraith into one of them; the Wraith listens in (hidden or
 * obviously) or closes its eyes with `guidedModeStepArb`. Seeds make the
 * catch rolls happen.
 */
export const guidedVoiceStepArb = fc
  .tuple(fc.nat(9), fc.nat(), fc.nat(), fc.nat(2 ** 32 - 1))
  .map(([what, i, j, seed]) => (state: GameState): [Actor, Command] | null => {
    const storyteller = st(state);
    if (!storyteller) return null;
    const actor = as(storyteller.id);
    const players = Object.values(state.members)
      .filter((m) => m.kind === "player")
      .map((m) => m.id);
    const chats = Object.values(state.conversations.byId).filter((c) =>
      c.members.includes(storyteller.id),
    );
    switch (what) {
      case 0:
        return [actor, { type: "setWraithStyle", style: "voice" }];
      case 1:
        return i % 4
          ? [actor, { type: "setWraithStyle", style: "voice" }]
          : [actor, { type: "setWraithStyle", style: "screen" }];
      case 2:
      case 3:
      case 4: {
        if (!players.length) return null;
        const to = players[i % players.length];
        if (chats.length && j % 2) {
          const c = chats[j % chats.length];
          return [
            actor,
            {
              type: "inviteToConversation",
              conversation: c.id,
              with: [to],
              seed,
            },
          ];
        }
        return [actor, { type: "startConversation", with: [to], seed }];
      }
      case 5: {
        // an invited player accepts
        const invite =
          state.conversations.invites[
            i % Math.max(1, state.conversations.invites.length)
          ];
        if (!invite) return null;
        return [
          as(invite.to),
          { type: "respondToInvite", invite: invite.id, accept: true },
        ];
      }
      case 6: {
        const wraiths = wraithsIn(state);
        if (!wraiths.length || !chats.length) return null;
        return [
          actor,
          {
            type: "pullInWraith",
            conversation: chats[j % chats.length].id,
            wraith: wraiths[i % wraiths.length],
          },
        ];
      }
      case 7: {
        // a player leaves their chat (the woken player going back)
        const inChat = players.filter((p) =>
          chats.some((c) => c.members.includes(p)),
        );
        if (!inChat.length) return null;
        return [as(inChat[i % inChat.length]), { type: "leaveConversation" }];
      }
      default: {
        const wraiths = wraithsIn(state);
        if (!wraiths.length) return null;
        const modes = ["peek", "open", "peek", "closed"] as const;
        return [
          as(wraiths[i % wraiths.length]),
          { type: "setWraithMode", mode: modes[j % 4], seed },
        ];
      }
    }
  });
