import fc from "fast-check";

/**
 * Shared pieces for the leak-test command generators. Secret values carry
 * marker strings so a leak is easy to spot:
 *   GRIM-*  grimoire characters     REM-*  grimoire reminders
 *   NOTE-*  a player's notebook     (told roles are copied from GRIM-*)
 */

// "nobody" and "spec2" aren't members until an addMember step adds them
export const MEMBERS = ["st", "p1", "p2", "p3", "spec", "nobody", "spec2"];
export const SEATS = ["s1", "s2", "s3", "s4", "s99"];
export const PLAYERS = ["p1", "p2", "p3"];

export const seatArb = fc.constantFrom(...SEATS);
export const memberArb = fc.constantFrom(...MEMBERS);

/** One command generator and how often to pick it, relative to the others. */
export interface Weighted<C> {
  arbitrary: fc.Arbitrary<C>;
  weight: number;
}

/**
 * Each member's avatar key (#150): a marker, so a spectator's avatar showing
 * up in a player's view is easy to spot. 32 hex digits, as uploads have.
 */
export const AVATAR_KEYS: Record<string, string> = Object.fromEntries(
  MEMBERS.map((id, i) => [id, `a${i}`.padEnd(32, "0")]),
);

/** A member's own avatar (its marker key). */
export const avatarOf = (member: string) => ({
  src: `/avatars/${AVATAR_KEYS[member]}.webp`,
  still: `/avatars/${AVATAR_KEYS[member]}-still.webp`,
});

/**
 * A member's own pronouns (#307): a marker, so a spectator's pronouns
 * showing up in a player's view is easy to spot.
 */
export const pronounsOf = (member: string) => `PRONOUNS-${member}-END`;
