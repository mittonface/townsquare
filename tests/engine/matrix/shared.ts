import type { Actor } from "../../../engine/index.ts";
import { SYSTEM, as } from "../fixtures.ts";

// p1 sits in s1; p2 and p3 are other seated players; "spec" is a spectator.
export const ACTORS: Record<string, Actor> = {
  system: SYSTEM,
  storyteller: as("st"),
  ownSeatPlayer: as("p1"),
  otherPlayer: as("p2"),
  spectator: as("spec"),
  stranger: as("nobody"),
};

export type ActorName = keyof typeof ACTORS;

export const players: ActorName[] = ["ownSeatPlayer", "otherPlayer"];

/**
 * A slice's rows of the permission matrix: every command in the union `C`
 * with a sample payload (acting on p1's seat s1 where relevant) and exactly
 * who may issue it. The compiler requires a row for every command in `C`.
 */
export type MatrixRows<C extends { type: string }> = {
  [T in C["type"]]: [Extract<C, { type: T }>, ActorName[]];
};
