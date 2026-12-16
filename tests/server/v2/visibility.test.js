// Each socket receives only its own member's view: checked over the wire on
// every frame a client received, with marker values as in the engine leak
// tests (tests/engine/leaks.test.ts).
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

let srv;
let game;

beforeAll(async () => {
  srv = await startV2Server();
  game = await seatedGame(srv, "leaks");
  const { st, a, b, spec, seats } = game;
  await st.must({ type: "assignRole", seat: seats[0], roleId: "GRIM-a" });
  await st.must({ type: "assignRole", seat: seats[1], roleId: "GRIM-b" });
  await st.must({
    type: "addReminder",
    seat: seats[1],
    reminder: { roleId: "custom", text: "REM-b" },
  });
  await st.must({ type: "setBluff", index: 0, roleId: "GRIM-bluff" });
  await st.must({
    type: "sendCharacters",
    overrides: { [seats[0]]: "TOLD-a", [seats[1]]: "TOLD-b" },
  });
  await a.must({
    type: "saveNotebook",
    notebook: { roles: {}, reminders: {}, notes: "NOTE-a" },
  });
  const last = await b.must({
    type: "saveNotebook",
    notebook: { roles: {}, reminders: {}, notes: "NOTE-b" },
  });
  await Promise.all([st, a, b, spec].map((c) => c.viewAt(last.version)));
});
afterAll(() => srv.stop());

const wire = (client) => client.raw.join("\n");

describe("what each client receives", () => {
  it("player a: own told role and notebook, nothing secret of anyone else", () => {
    const { a, spec } = game;
    const all = wire(a);
    expect(all).toContain("TOLD-a");
    expect(all).toContain("NOTE-a");
    for (const secret of [
      "GRIM-",
      "REM-",
      "TOLD-b",
      "NOTE-b",
      "SPEC-NAME",
      spec.member.id,
    ]) {
      expect(all).not.toContain(secret);
    }
    expect(a.view.grimoire).toBeNull();
    expect(Object.keys(a.view.told)).toEqual([a.member.id]);
  });

  it("player b: the same, the other way round", () => {
    const all = wire(game.b);
    expect(all).toContain("TOLD-b");
    for (const secret of ["GRIM-", "REM-", "TOLD-a", "NOTE-a", "SPEC-NAME"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("spectator: no grimoire, told roles or notebooks", () => {
    const all = wire(game.spec);
    for (const secret of ["GRIM-", "REM-", "TOLD-", "NOTE-"]) {
      expect(all).not.toContain(secret);
    }
  });

  it("storyteller: the grimoire, all told roles and spectators, but no notebooks", () => {
    const all = wire(game.st);
    for (const shown of ["GRIM-a", "REM-b", "TOLD-a", "TOLD-b", "SPEC-NAME"]) {
      expect(all).toContain(shown);
    }
    expect(all).not.toContain("NOTE-");
  });

  it("everyone sees the grimoire once it is revealed", async () => {
    const { st, a } = game;
    const v = await st.must({ type: "revealGrimoire" });
    const revealed = await a.viewAt(v.version);
    expect(revealed.grimoire.roles).toMatchObject({
      [game.seats[1]]: { roleId: "GRIM-b" },
    });
    // still never someone else's notebook
    expect(wire(a)).not.toContain("NOTE-b");
  });
});
