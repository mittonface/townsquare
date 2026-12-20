import fc from "fast-check";
import type {
  Actor,
  Command,
  GameState,
  WakeAnswerInput,
  WakeChipInput,
} from "../../../engine/index.ts";
import type { WakeCommand } from "../../../engine/slices/wakes.ts";
import { as } from "../fixtures.ts";
import { seatArb, type Weighted } from "./shared.ts";

/**
 * Night wakes (#389). Text chips carry the WAKE-<seat or member> marker, so
 * a wake showing up in anyone else's view is easy to spot.
 */
const ROLES = ["imp", "poisoner", "washerwoman", "empath", "nope"];

const chipArb = (marker: string): fc.Arbitrary<WakeChipInput> =>
  fc.oneof(
    fc.record({
      kind: fc.constant("reply" as const),
      reply: fc.constantFrom(
        "gotIt" as const,
        "yes" as const,
        "no" as const,
        "good" as const,
        "evil" as const,
      ),
    }),
    fc.record({
      kind: fc.constant("number" as const),
      value: fc.integer({ min: 0, max: 999 }),
    }),
    fc.record({ kind: fc.constant("seat" as const), seat: seatArb }),
    fc.record({
      kind: fc.constant("character" as const),
      role: fc.constantFrom(...ROLES),
    }),
    fc.constant({ kind: "text" as const, text: `WAKE-${marker}` }),
    fc.record({
      kind: fc.constant("card" as const),
      card: fc.constantFrom(
        "useAbility" as const,
        "thisIsDemon" as const,
        "yourMinions" as const,
        "youAre" as const,
      ),
    }),
  );

const answerArb = (marker: string): fc.Arbitrary<WakeAnswerInput> =>
  fc.oneof(
    fc.record({
      kind: fc.constant("reply" as const),
      reply: fc.constantFrom("gotIt" as const, "yes" as const, "no" as const),
    }),
    fc.record({ kind: fc.constant("seat" as const), seat: seatArb }),
    fc.record({
      kind: fc.constant("character" as const),
      role: fc.constantFrom(...ROLES),
    }),
    fc.constant({ kind: "text" as const, text: `WAKE-ANSWER-${marker}` }),
  );

export const arbitraries: Weighted<WakeCommand>[] = [
  {
    arbitrary: fc
      .uniqueArray(seatArb, { minLength: 1, maxLength: 3 })
      .chain((seats) =>
        fc.record(
          {
            type: fc.constant("sendWake" as const),
            seats: fc.constant(seats),
            message: fc.array(chipArb(seats.join("-")), {
              minLength: 1,
              maxLength: 4,
            }),
            // the Wraith's catch rolls (#354)
            seed: fc.integer({ min: 0, max: 2 ** 32 - 1 }),
          },
          { requiredKeys: ["type", "seats", "message"] },
        ),
      ),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("answerWake" as const),
      id: fc.integer({ min: 1, max: 200 }),
      answer: fc.array(answerArb("random"), { minLength: 1, maxLength: 3 }),
    }),
    weight: 1,
  },
  {
    arbitrary: fc.record({
      type: fc.constant("dismissWake" as const),
      id: fc.integer({ min: 1, max: 200 }),
    }),
    weight: 1,
  },
  { arbitrary: fc.constant({ type: "clearWakes" as const }), weight: 1 },
];

/** A storyteller wakes one or two seated players. */
export const guidedSendStepArb = fc
  .tuple(
    fc.nat(),
    fc.boolean(),
    fc.array(chipArb("guided"), { minLength: 1, maxLength: 4 }),
    fc.integer({ min: 0, max: 2 ** 32 - 1 }),
  )
  .map(
    ([i, two, message, seed]) =>
      (state: GameState): [Actor, Command] | null => {
        const seated = state.public.seats.filter((s) => {
          const occupant = state.public.seatsById[s].occupant;
          return occupant && state.members[occupant]?.kind === "player";
        });
        const st = Object.values(state.members).find(
          (m) => m.kind === "storyteller",
        );
        if (!seated.length || !st) return null;
        const a = seated[i % seated.length];
        const seats =
          two && seated.length > 1 ? [a, seated[(i + 1) % seated.length]] : [a];
        return [as(st.id), { type: "sendWake", seats, message, seed }];
      },
  );

/**
 * A woken player answers their open wake (random ids rarely hit one), or a
 * storyteller dismisses it.
 */
export const guidedAnswerStepArb = fc
  .tuple(
    fc.nat(),
    fc.boolean(),
    fc.array(answerArb("guided"), { minLength: 1, maxLength: 3 }),
  )
  .map(
    ([i, dismiss, answer]) =>
      (state: GameState): [Actor, Command] | null => {
        const open = state.wakes.filter((w) => w.open);
        if (!open.length) return null;
        const wake = open[i % open.length];
        if (dismiss) {
          const st = Object.values(state.members).find(
            (m) => m.kind === "storyteller",
          );
          return st ? [as(st.id), { type: "dismissWake", id: wake.id }] : null;
        }
        return [as(wake.to), { type: "answerWake", id: wake.id, answer }];
      },
  );
