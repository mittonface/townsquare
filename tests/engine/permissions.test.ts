import { describe, it, expect } from "vitest";
import { isAllowed, permissions, voiceFor } from "../../engine/index.ts";
import type { Command } from "../../engine/index.ts";
import { slices } from "../../engine/slices/index.ts";
import { as, run, seatedGame } from "./fixtures.ts";
import { ACTORS, type ActorName } from "./matrix/shared.ts";
import * as banshee from "./matrix/banshee.ts";
import * as cameras from "./matrix/cameras.ts";
import * as characterRules from "./matrix/characterRules.ts";
import * as chat from "./matrix/chat.ts";
import * as conversations from "./matrix/conversations.ts";
import * as endgame from "./matrix/endgame.ts";
import * as game from "./matrix/game.ts";
import * as grimoire from "./matrix/grimoire.ts";
import * as membership from "./matrix/membership.ts";
import * as notebook from "./matrix/notebook.ts";
import * as phase from "./matrix/phase.ts";
import * as picks from "./matrix/picks.ts";
import * as roshambo from "./matrix/roshambo.ts";
import * as script from "./matrix/script.ts";
import * as seats from "./matrix/seats.ts";
import * as storytellers from "./matrix/storytellers.ts";
import * as telling from "./matrix/telling.ts";
import * as voting from "./matrix/voting.ts";
import * as wakes from "./matrix/wakes.ts";
import * as wraith from "./matrix/wraith.ts";

/**
 * The permission matrix, one file of rows per slice (tests/engine/matrix/).
 * Each row is a command with a sample payload and exactly who may issue it.
 */
const ROWS_BY_SLICE: Record<
  keyof typeof slices,
  Record<string, [Command, ActorName[]]>
> = {
  membership: membership.rows,
  seats: seats.rows,
  grimoire: grimoire.rows,
  telling: telling.rows,
  phase: phase.rows,
  picks: picks.rows,
  voting: voting.rows,
  script: script.rows,
  endgame: endgame.rows,
  notebook: notebook.rows,
  storytellers: storytellers.rows,
  game: game.rows,
  conversations: conversations.rows,
  chat: chat.rows,
  cameras: cameras.rows,
  roshambo: roshambo.rows,
  characterRules: characterRules.rows,
  banshee: banshee.rows,
  wakes: wakes.rows,
  wraith: wraith.rows,
};

const rows = Object.values(ROWS_BY_SLICE).flatMap((r) => Object.entries(r));

const state = run(
  seatedGame(),
  [as("st"), { type: "requestPromotion", member: "p2" }],
  [as("st"), { type: "startConversation", with: ["p1", "p2"] }],
  [as("p2"), { type: "respondToInvite", invite: "i8", accept: true }],
  [as("p3"), { type: "requestToJoin", conversation: "c6" }],
);

describe("permission matrix", () => {
  it("covers every command exactly once, in its own slice", () => {
    const types = rows.map(([type]) => type).sort();
    expect(types).toEqual(Object.keys(permissions).sort()); // no gaps, no repeats
    for (const [name, sliceRows] of Object.entries(ROWS_BY_SLICE)) {
      const slice = slices[name as keyof typeof slices];
      expect(Object.keys(sliceRows).sort()).toEqual(Object.keys(slice).sort());
    }
  });

  it("uses the request id the fixture created", () => {
    expect(state.requests.map((r) => r.id)).toEqual(["r5"]);
    expect(state.conversations.byId.c6.members).toEqual(["st", "p2"]);
    expect(state.conversations.invites.map((i) => [i.id, i.to])).toEqual([
      ["i7", "p1"],
    ]);
    expect(state.conversations.joinRequests.map((r) => r.id)).toEqual(["j9"]);
  });

  for (const [type, [command, allowed]] of rows) {
    for (const name of Object.keys(ACTORS) as ActorName[]) {
      const expected = allowed.includes(name);
      it(`${type}: ${name} is ${expected ? "allowed" : "refused"}`, () => {
        expect(isAllowed(state, ACTORS[name], command)).toBe(expected);
      });
    }
  }
});

/**
 * Voice by role, in the same fixture: st and p2 talk privately (c6), p1's
 * invite is pending and p3 asked to join, so p1, p3 and the spectator are
 * in the town square. Who may hear each actor (`hearers`, their allow list)
 * and whom they hear; by day, cameras are seen by everyone wherever they are. The spectator hasn't joined voice, so has no listener
 * id yet and is in nobody's list.
 */
describe("voice matrix", () => {
  const expected: Record<ActorName, ReturnType<typeof voiceFor>> = {
    system: null,
    storyteller: {
      identity: "st",
      canPublish: true,
      hearers: ["p2"],
      hearing: ["p2"],
      canPublishVideo: true,
      viewers: ["p1", "p2", "p3"],
      seeing: ["p1", "p2", "p3"],
      peek: null,
    },
    ownSeatPlayer: {
      identity: "p1",
      canPublish: true,
      hearers: ["p3"],
      hearing: ["p3"],
      canPublishVideo: true,
      viewers: ["p2", "p3", "st"],
      seeing: ["p2", "p3", "st"],
      peek: null,
    },
    otherPlayer: {
      identity: "p2",
      canPublish: true,
      hearers: ["st"],
      hearing: ["st"],
      canPublishVideo: true,
      viewers: ["p1", "p3", "st"],
      seeing: ["p1", "p3", "st"],
      peek: null,
    },
    spectator: {
      // no listener id until they join voice
      identity: null,
      canPublish: false,
      hearers: [],
      hearing: ["p1", "p3"],
      // by day every camera, wherever they are; never their own
      canPublishVideo: false,
      viewers: [],
      seeing: ["p1", "p2", "p3", "st"],
      peek: null,
    },
    stranger: null,
  };
  for (const name of Object.keys(ACTORS) as ActorName[]) {
    it(`${name}`, () => {
      const actor = ACTORS[name];
      const id = actor.kind === "member" ? actor.id : null;
      expect(voiceFor(state, id)).toEqual(expected[name]);
    });
  }
});
