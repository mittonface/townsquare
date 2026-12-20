import fc from "fast-check";
import type { Actor, Command } from "../../../engine/index.ts";
import { SYSTEM, as, type Step } from "../fixtures.ts";
import { PLAYERS, type Weighted } from "./shared.ts";
import * as cameras from "./cameras.ts";
import * as characterRules from "./characterRules.ts";
import * as chat from "./chat.ts";
import * as conversations from "./conversations.ts";
import * as endgame from "./endgame.ts";
import * as game from "./game.ts";
import * as grimoire from "./grimoire.ts";
import * as membership from "./membership.ts";
import * as notebook from "./notebook.ts";
import * as phase from "./phase.ts";
import * as picks from "./picks.ts";
import * as roshambo from "./roshambo.ts";
import * as script from "./script.ts";
import * as seats from "./seats.ts";
import * as storytellers from "./storytellers.ts";
import * as telling from "./telling.ts";
import * as voting from "./voting.ts";
import * as wakes from "./wakes.ts";
import * as wraith from "./wraith.ts";

/**
 * The aggregated command generators, shared by the leak and fuzz tests. A
 * new slice adds its generators here.
 */

// Weighted towards the storyteller so multi-step scenarios (nominate, vote,
// end, reveal) actually happen; everyone else still sends plenty of commands.
export const actorArb: fc.Arbitrary<Actor> = fc.oneof(
  { arbitrary: fc.constant(as("st")), weight: 6 },
  { arbitrary: fc.constantFrom(...PLAYERS).map((id) => as(id)), weight: 5 },
  { arbitrary: fc.constant(as("spec")), weight: 1 },
  { arbitrary: fc.constant(as("nobody")), weight: 1 },
  { arbitrary: fc.constant(SYSTEM), weight: 1 },
);

const weightedCommands: Weighted<Command>[] = [
  ...membership.arbitraries,
  ...seats.arbitraries,
  ...grimoire.arbitraries,
  ...telling.arbitraries,
  ...phase.arbitraries,
  ...picks.arbitraries,
  ...voting.arbitraries,
  ...script.arbitraries,
  ...endgame.arbitraries,
  ...notebook.arbitraries,
  ...storytellers.arbitraries,
  ...game.arbitraries,
  ...conversations.arbitraries,
  ...chat.arbitraries,
  ...cameras.arbitraries,
  ...roshambo.arbitraries,
  ...characterRules.arbitraries,
  ...wakes.arbitraries,
  ...wraith.arbitraries,
];

/** Well-formed commands (allowed or not, sensible or not). */
export const commandArb: fc.Arbitrary<Command> = fc.oneof(...weightedCommands);

/** A command from someone, or a guided step that picks its target from the state. */
export type { Step };

export const stepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: fc.tuple(actorArb, commandArb), weight: 8 },
  { arbitrary: conversations.guidedStepArb, weight: 4 },
  { arbitrary: chat.guidedChatStepArb, weight: 4 },
  { arbitrary: membership.joinStepArb, weight: 1 },
  { arbitrary: characterRules.guidedRuleStepArb, weight: 3 },
);

/**
 * `stepArb` with guided roshambo steps (#352) mixed in: a storyteller starts
 * one between two seated players, and participants choose. Random commands
 * rarely do either, so the roshambo leak tests use this.
 */
export const roshamboStepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 6 },
  { arbitrary: roshambo.guidedStartStepArb, weight: 1 },
  { arbitrary: roshambo.guidedRoshamboStepArb, weight: 3 },
);

/**
 * `stepArb` with guided night wake steps (#389) mixed in: a storyteller
 * wakes seated players, and woken players answer (or a storyteller
 * dismisses). Random ids rarely hit an open wake, so the wake leak tests
 * use this.
 */
export const wakeStepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 6 },
  { arbitrary: wakes.guidedSendStepArb, weight: 2 },
  { arbitrary: wakes.guidedAnswerStepArb, weight: 2 },
);

/**
 * `wakeStepArb` with guided Wraith steps (#354) mixed in: a storyteller
 * brings a Wraith into play at night, the Wraith switches its eyes, and
 * players are woken and answer meanwhile. The Wraith leak tests use this.
 */
export const wraithStepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 4 },
  { arbitrary: wakes.guidedSendStepArb, weight: 3 },
  { arbitrary: wakes.guidedAnswerStepArb, weight: 2 },
  { arbitrary: wraith.guidedSetupStepArb, weight: 2 },
  { arbitrary: wraith.guidedModeStepArb, weight: 3 },
);

/**
 * The Wraith in voice (#395): `stepArb` with the Wraith's setup and
 * storytellers' night chats, invites, pulls and the Wraith listening in.
 */
export const wraithVoiceStepArb: fc.Arbitrary<Step> = fc.oneof(
  { arbitrary: stepArb, weight: 3 },
  { arbitrary: wraith.guidedSetupStepArb, weight: 2 },
  { arbitrary: wraith.guidedVoiceStepArb, weight: 6 },
);
