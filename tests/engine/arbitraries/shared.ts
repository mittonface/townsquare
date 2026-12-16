import fc from "fast-check";

/**
 * Shared pieces for the leak-test command generators. Secret values carry
 * marker strings so a leak is easy to spot:
 *   GRIM-*  grimoire characters     REM-*  grimoire reminders
 *   NOTE-*  a player's notebook     (told roles are copied from GRIM-*)
 */

export const MEMBERS = ["st", "p1", "p2", "p3", "spec", "nobody"];
export const SEATS = ["s1", "s2", "s3", "s4", "s99"];
export const PLAYERS = ["p1", "p2", "p3"];

export const seatArb = fc.constantFrom(...SEATS);
export const memberArb = fc.constantFrom(...MEMBERS);

/** One command generator and how often to pick it, relative to the others. */
export interface Weighted<C> {
  arbitrary: fc.Arbitrary<C>;
  weight: number;
}
