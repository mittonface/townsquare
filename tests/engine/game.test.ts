import { describe, it, expect } from "vitest";
import {
  apply,
  checkInvariants,
  exportGame,
  validateCommand,
  view,
} from "../../engine/index.ts";
import type { Command, ExportedGame, GameState } from "../../engine/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

const st = as("st");
const importGame = (game: ExportedGame): Command => ({
  type: "importGame",
  ...game,
});

/** A game with a bit of everything worth exporting, on a custom script. */
function playedGame(): GameState {
  let s = seatedGame();
  s = must(s, st, {
    type: "loadScript",
    roles: [
      "washerwoman",
      "imp",
      "gunslinger",
      { id: "brewer", name: "Brewer", team: "townsfolk", ability: "Brews." },
      { id: "muse", name: "Muse", team: "fabled", ability: "Inspires." },
    ],
    meta: { name: "Homebrew", author: "Me", firstNight: ["dusk", "imp"] },
  });
  s = must(s, st, { type: "addNpc", roleId: "angel" });
  s = must(s, st, {
    type: "assignRole",
    seat: "s1",
    roleId: "imp",
    alignment: 2,
  });
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "gunslinger" });
  s = must(s, st, { type: "assignRole", seat: "s3", roleId: "brewer" });
  s = must(s, st, {
    type: "addReminder",
    seat: "s3",
    reminder: { roleId: "imp", text: "Dead" },
  });
  s = must(s, st, { type: "setBluff", index: 1, roleId: "washerwoman" });
  s = must(s, st, {
    type: "setNightResponded",
    seat: "s1",
    roleId: "imp",
    responded: true,
  });
  s = must(s, st, { type: "setDead", seat: "s2", isDead: true });
  s = must(s, st, { type: "removeSeat", seat: "s4" });
  s = must(s, st, { type: "addSeat", label: "Eve" }); // s5
  // an empty seat's pronouns travel with the game (#307)
  s = must(s, st, { type: "setPronouns", seat: "s5", pronouns: "she/her" });
  return s;
}

describe("exportGame and importGame", () => {
  it("round-trips a game: export, import elsewhere, export again", () => {
    const original = playedGame();
    const exported = exportGame(original);
    // a fresh game with the same members
    let target = seatedGame();
    target = must(target, st, { type: "setEdition", editionId: "bmr" });
    const imported = must(target, st, importGame(exported));
    expect(checkInvariants(imported)).toEqual([]);
    expect(exportGame(imported)).toEqual(exported);
    expect(imported.public.script).toEqual(original.public.script);
    expect(imported.public.npcs).toEqual(original.public.npcs);
    expect(imported.public.seats).toEqual(original.public.seats);
    expect(imported.public.seatsById).toEqual(original.public.seatsById);
    expect({ ...imported.grimoire, voteHistory: [] }).toEqual({
      ...original.grimoire,
      voteHistory: [],
    });
  });

  it("exports an official edition by id", () => {
    const exported = exportGame(seatedGame());
    expect(exported.script).toEqual({ editionId: "tb" });
    const s = must(seatedGame(), st, importGame(exported));
    expect(s.public.script).toEqual(seatedGame().public.script);
  });

  it("exports from a storyteller's view, but not a player's", () => {
    const s = playedGame();
    expect(exportGame(view(s, "st"))).toEqual(exportGame(s));
    expect(() => exportGame(view(s, "p1"))).toThrow(/grimoire/);
  });

  it("produces exactly what importGame's validator accepts", () => {
    const command = importGame(exportGame(playedGame()));
    // JSON, as it would travel
    const sent = JSON.parse(JSON.stringify(command));
    expect(validateCommand(sent)).toEqual({ ok: true, value: command });
  });

  it("keeps members, what they were told, notebooks and requests", () => {
    let s = seatedGame();
    s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
    s = must(s, st, { type: "sendCharacters" });
    s = must(s, as("p1"), {
      type: "saveNotebook",
      notebook: { roles: {}, reminders: {}, notes: "mine" },
    });
    s = must(s, st, { type: "requestPromotion", member: "p2" });
    const after = must(s, st, importGame(exportGame(playedGame())));
    expect(after.members).toEqual(s.members);
    expect(after.told).toEqual(s.told);
    expect(after.notebooks).toEqual(s.notebooks);
    expect(after.requests).toEqual(s.requests);
  });

  it("forgets notebook guesses about seats that are gone or now someone else's (#162)", () => {
    let s = seatedGame(); // p1..p3 in s1..s3, s4 empty
    const guesses = { s1: "imp", s2: "washerwoman", s3: "chef", s4: "monk" };
    s = must(s, as("p1"), {
      type: "saveNotebook",
      notebook: {
        roles: guesses,
        reminders: { s2: [{ roleId: "imp", text: "?" }] },
        notes: "mine",
        alignments: { s2: 2, s3: 1 },
      },
    });
    const exported = exportGame(seatedGame());
    // the imported s2 is p3's, s3 is empty, s4 isn't there at all
    exported.seats = exported.seats
      .filter((seat) => seat.id !== "s4")
      .map((seat) =>
        seat.id === "s2"
          ? { ...seat, occupant: "p3" }
          : seat.id === "s3"
            ? { ...seat, occupant: null }
            : seat,
      );
    const after = must(s, st, importGame(exported));
    expect(after.notebooks.p1).toEqual({
      roles: { s1: "imp" },
      reminders: {},
      notes: "mine",
      alignments: {},
    });
    expect(checkInvariants(after)).toEqual([]);
  });

  it("seats only this game's players; anyone else's seat is imported empty", () => {
    const exported = exportGame(playedGame());
    exported.seats[0].occupant = "stranger"; // not a member here
    exported.seats[1].occupant = "st"; // a storyteller can't sit
    exported.seats[2].occupant = "spec";
    const s = must(seatedGame(), st, importGame(exported));
    expect(s.public.seats.map((id) => s.public.seatsById[id].occupant)).toEqual(
      [null, null, null, null],
    );
    expect(checkInvariants(s)).toEqual([]);
  });

  it("keeps an empty seat's pronouns, never an occupied one's (#307)", () => {
    const exported = exportGame(playedGame());
    // as an older export would carry them: typed for whoever sat there
    exported.seats[0].pronouns = "he/him"; // p1's seat
    exported.seats[1].occupant = "stranger";
    exported.seats[1].pronouns = "xe/xem";
    const s = must(seatedGame(), st, importGame(exported));
    const { seatsById } = s.public;
    expect(seatsById.s1.occupant).toBe("p1");
    expect(seatsById.s1.pronouns).toBe("");
    expect(seatsById.s2.occupant).toBeNull();
    expect(seatsById.s2.pronouns).toBe("");
    expect(seatsById.s5.pronouns).toBe("she/her");
    expect(checkInvariants(s)).toEqual([]);
  });

  it("recomputes public Travellers, and never imports them", () => {
    const exported = exportGame(playedGame());
    const s = must(seatedGame(), st, importGame(exported));
    expect(s.public.seatsById.s2.travellerRole).toBe("gunslinger");
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
    const forged = { ...exported.seats[0], travellerRole: "imp" };
    const result = apply(seatedGame(), st, {
      ...importGame(exported),
      seats: [forged, ...exported.seats.slice(1)],
    } as Command);
    expect(result.ok).toBe(false);
  });

  it("hides the grimoire again and clears the vote", () => {
    let s = seatedGame();
    s = must(s, st, { type: "revealGrimoire" });
    s = must(s, st, { type: "markSeat", seat: "s1" });
    s = must(s, st, importGame(exportGame(playedGame())));
    expect(s.grimoire.revealed).toBe(false);
    expect(view(s, "p1").grimoire).toBeNull();
    expect(s.public.markedSeat).toBeNull();
  });

  it("keeps new seat ids clear of imported ones", () => {
    const exported = exportGame(seatedGame());
    exported.seats[0].id = "s40";
    let s = must(createEmpty(), st, importGame(exported));
    s = must(s, st, { type: "addSeat" });
    expect(s.public.seats.at(-1)).toBe("s41");
    expect(checkInvariants(s)).toEqual([]);
  });

  it("refuses anything odd rather than repairing it", () => {
    const good = exportGame(playedGame());
    const variants: [string, (g: ExportedGame) => void][] = [
      ["unknown edition", (g) => (g.script = { editionId: "nope" })],
      [
        "no valid characters",
        (g) => (g.script = { roles: [{ id: "x" }], meta: {} }),
      ],
      ["not a Fabled or Loric", (g) => (g.npcs = ["imp"])],
      ["listed twice", (g) => (g.npcs = ["angel", "angel"])],
      ["listed twice", (g) => (g.seats = [g.seats[0], g.seats[0]])],
      ["seated twice", (g) => (g.seats[1].occupant = g.seats[0].occupant)],
      [
        "unknown seat",
        (g) => (g.grimoire.roles.s9 = { roleId: "imp", alignment: 0 }),
      ],
      ["unknown seat", (g) => (g.grimoire.reminders.s9 = [])],
      ["unknown seat", (g) => (g.grimoire.nightProgress.s9 = {})],
    ];
    for (const [error, change] of variants) {
      const game = structuredClone(good);
      change(game);
      const result = apply(seatedGame(), st, importGame(game));
      expect(result.ok, error).toBe(false);
      expect(!result.ok && result.error).toContain(error);
    }
  });

  it("refuses an import during a vote", () => {
    const s = must(seatedGame(), st, {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(apply(s, st, importGame(exportGame(s))).ok).toBe(false);
  });
});

function createEmpty(): GameState {
  let s = seatedGame();
  for (const seat of [...s.public.seats]) {
    s = must(s, st, { type: "removeSeat", seat, unseat: true });
  }
  return must(s, SYSTEM, {
    type: "addMember",
    member: { id: "p9", kind: "player", name: "Nine" },
  });
}
