import { describe, it, expect } from "vitest";
import { isAllowed, permissions } from "../../engine/index.ts";
import type { Command } from "../../engine/index.ts";
import { slices } from "../../engine/slices/index.ts";
import { as, must, seatedGame } from "./fixtures.ts";
import { ACTORS, type ActorName } from "./matrix/shared.ts";
import * as endgame from "./matrix/endgame.ts";
import * as game from "./matrix/game.ts";
import * as grimoire from "./matrix/grimoire.ts";
import * as membership from "./matrix/membership.ts";
import * as notebook from "./matrix/notebook.ts";
import * as phase from "./matrix/phase.ts";
import * as script from "./matrix/script.ts";
import * as seats from "./matrix/seats.ts";
import * as storytellers from "./matrix/storytellers.ts";
import * as telling from "./matrix/telling.ts";
import * as voting from "./matrix/voting.ts";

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
  voting: voting.rows,
  script: script.rows,
  endgame: endgame.rows,
  notebook: notebook.rows,
  storytellers: storytellers.rows,
  game: game.rows,
};

const rows = Object.values(ROWS_BY_SLICE).flatMap((r) => Object.entries(r));

const state = must(seatedGame(), as("st"), {
  type: "requestPromotion",
  member: "p2",
});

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
