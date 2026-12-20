import { describe, expect, it } from "vitest";
import { view } from "../../../engine/index.ts";
import type { GameState } from "../../../engine/index.ts";
import {
  alignmentFor,
  availableReminders,
  canChangeSeatAlignment,
  canChooseSeatRole,
  canShowGrimoire,
  canStartNomination,
  SEES_GRIMOIRE,
  shownGrimoire,
  EMPTY_SEAT_NAME,
  hasTokenMenu,
  tokenClick,
  tokenMenuItems,
  emptyNotebook,
  grimoireBluffs,
  lastEmptySeat,
  myNotebook,
  nextAlignment,
  notebookWithReminder,
  notebookWithRole,
  notebookWithoutReminder,
  seatDisplayName,
  seatReminders,
  seatToken,
} from "@/game/townSquare";
import { as, must, seatedGame } from "../../helpers/game.ts";

/** seatedGame() with s1 imp + a reminder, s2 told washerwoman, a bluff, and p1's notes. */
function game(): GameState {
  let s = seatedGame();
  const st = as("st");
  s = must(s, st, { type: "assignRole", seat: "s1", roleId: "imp" });
  s = must(s, st, { type: "assignRole", seat: "s2", roleId: "washerwoman" });
  s = must(s, st, {
    type: "addReminder",
    seat: "s1",
    reminder: { roleId: "imp", text: "Dead" },
  });
  s = must(s, st, { type: "setBluff", index: 0, roleId: "chef" });
  s = must(s, st, { type: "sendCharacters" });
  s = must(s, as("p1"), {
    type: "saveNotebook",
    notebook: {
      roles: { s3: "monk", s2: "empath" },
      reminders: { s3: [{ roleId: "monk", text: "Protected" }] },
      notes: "",
    },
  });
  return s;
}

describe("town square helpers", () => {
  it("names seats with a placeholder for empty unlabelled ones", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "addSeat" });
    const v = view(s, "st");
    expect(seatDisplayName(v, "s1")).toBe("Alice");
    expect(seatDisplayName(v, "s4")).toBe("Dan");
    expect(seatDisplayName(v, v.public.seats[4])).toBe(EMPTY_SEAT_NAME);
  });

  it("shows the storyteller the grimoire and a player their told role and notes", () => {
    const st = view(game(), "st");
    expect(seatToken(st, "s1").role?.id).toBe("imp");
    expect(seatToken(st, "s3").role).toBeNull();
    expect(seatReminders(st, "s1")).toEqual([{ roleId: "imp", text: "Dead" }]);
    expect(grimoireBluffs(st)?.map((r) => r?.id ?? null)).toEqual([
      "chef",
      null,
      null,
    ]);

    const p1 = view(game(), "p1");
    expect(seatToken(p1, "s1")).toEqual({
      role: expect.objectContaining({ id: "imp" }),
      alignment: 0,
      fromNotebook: false,
    }); // told
    expect(seatToken(p1, "s3").role?.id).toBe("monk");
    expect(seatToken(p1, "s3").fromNotebook).toBe(true);
    expect(seatReminders(p1, "s1")).toEqual([]);
    expect(seatReminders(p1, "s3")).toEqual([
      { roleId: "monk", text: "Protected" },
    ]);
    expect(grimoireBluffs(p1)).toBeNull();
    expect(canChooseSeatRole(p1, "s1")).toBe(false);
    expect(canChooseSeatRole(p1, "s3")).toBe(true);
    expect(canChooseSeatRole(st, "s1")).toBe(true);
  });

  it("gives players an empty notebook to start and nobody else one", () => {
    expect(myNotebook(view(seatedGame(), "p2"))).toEqual(emptyNotebook());
    expect(myNotebook(view(seatedGame(), "st"))).toBeNull();
    expect(myNotebook(view(seatedGame(), "spec"))).toBeNull();
    const notebook = { roles: {}, reminders: {}, notes: "xyz" };
    const s = must(seatedGame(), as("p2"), { type: "saveNotebook", notebook });
    expect(myNotebook(view(s, "p2"))).toEqual(notebook);
  });

  it("edits notebooks without touching the original", () => {
    const nb = emptyNotebook();
    const a = notebookWithRole(nb, "s1", "imp");
    expect(a.roles).toEqual({ s1: "imp" });
    expect(notebookWithRole(a, "s1", null).roles).toEqual({});
    const b = notebookWithReminder(a, "s1", { roleId: "imp", text: "x" });
    const c = notebookWithReminder(b, "s1", { roleId: "custom", text: "y" });
    expect(notebookWithoutReminder(c, "s1", 0).reminders.s1).toEqual([
      { roleId: "custom", text: "y" },
    ]);
    expect(nb).toEqual(emptyNotebook());
  });

  it("offers reminders for characters in play, globals, NPCs and generics", () => {
    let s = game();
    s = must(s, as("st"), { type: "addNpc", roleId: "angel" });
    const st = availableReminders(view(s, "st"));
    const has = (list: typeof st, roleId: string) =>
      list.some((r) => r.roleId === roleId);
    expect(has(st, "imp")).toBe(true);
    expect(has(st, "chef")).toBe(false); // the chef has no reminders
    expect(has(st, "monk")).toBe(false);
    expect(has(st, "angel")).toBe(true);
    expect(st.slice(-3).map((r) => r.roleId)).toEqual([
      "good",
      "evil",
      "custom",
    ]);
    // a player's reminders follow what they see, notes included
    const p1 = availableReminders(view(s, "p1"));
    expect(has(p1, "monk")).toBe(true);
    expect(has(p1, "washerwoman")).toBe(false);
    expect(
      has(availableReminders(view(s, "p1"), ["poisoner"]), "poisoner"),
    ).toBe(true);
  });

  it("works out alignments like the old modal and menu", () => {
    expect(alignmentFor("Regular", "townsfolk")).toBe(0);
    expect(alignmentFor("Evil", "townsfolk")).toBe(1);
    expect(alignmentFor("Evil", "demon")).toBe(0);
    expect(alignmentFor("Evil", "traveller")).toBe(2);
    expect(alignmentFor("Good", "minion")).toBe(1);
    expect(alignmentFor("Good", "townsfolk")).toBe(0);
    expect(nextAlignment(0, "townsfolk")).toBe(1);
    expect(nextAlignment(1, "townsfolk")).toBe(0);
    expect(nextAlignment(1, "traveller")).toBe(2);
    expect(nextAlignment(2, "traveller")).toBe(0);
  });
});

describe("lastEmptySeat", () => {
  const st = as("st");

  it("picks the seat the engine's removeEmptySeat removes", () => {
    let s = must(seatedGame(), st, { type: "addSeats", count: 2 }); // s5, s6
    s = must(s, st, { type: "assignRole", seat: "s6", roleId: "imp" });
    expect(lastEmptySeat(view(s, "st"))).toBe("s5");
    s = must(s, st, { type: "removeEmptySeat" });
    expect(s.public.seats).toEqual(["s1", "s2", "s3", "s4", "s6"]);
    expect(lastEmptySeat(view(s, "st"))).toBe("s4");
    s = must(s, st, {
      type: "addReminder",
      seat: "s4",
      reminder: { roleId: "custom", text: "x" },
    });
    expect(lastEmptySeat(view(s, "st"))).toBeNull();
  });
});

describe("the token menu (#290)", () => {
  it("offers the storyteller every item, Nominate Self on occupied seats", () => {
    const st = view(game(), "st");
    expect(tokenMenuItems(st, "s1")).toEqual({
      character: true,
      alignment: true,
      nominateSelf: true,
      showGrimoire: false,
      boomdandyVote: false,
      roshambo: false,
      ugHat: null,
      characterRule: false,
      banshee: null,
      wake: true,
    });
    // no character in the grimoire: nothing to change the alignment of
    expect(tokenMenuItems(st, "s3")).toEqual({
      character: true,
      alignment: false,
      nominateSelf: true,
      showGrimoire: false,
      boomdandyVote: false,
      roshambo: false,
      ugHat: null,
      characterRule: false,
      banshee: null,
      wake: true,
    });
    // an empty seat can't nominate
    expect(tokenMenuItems(st, "s4").nominateSelf).toBe(false);
    // nor be woken (#389): nobody to wake
    expect(tokenMenuItems(st, "s4").wake).toBe(false);
    expect(hasTokenMenu(st, "s4")).toBe(true);
  });

  it("offers Show Grimoire on the Spy's and the Widow's occupied seats, to the storyteller (#353)", () => {
    let s = game();
    s = must(s, as("st"), { type: "assignRole", seat: "s1", roleId: "spy" });
    s = must(s, as("st"), { type: "assignRole", seat: "s2", roleId: "widow" });
    s = must(s, as("st"), { type: "assignRole", seat: "s4", roleId: "spy" });
    const st = view(s, "st");
    expect(SEES_GRIMOIRE).toEqual(["spy", "widow"]);
    expect(canShowGrimoire(st, "s1")).toBe(true);
    expect(canShowGrimoire(st, "s2")).toBe(true);
    expect(tokenMenuItems(st, "s1").showGrimoire).toBe(true);
    expect(canShowGrimoire(st, "s3")).toBe(false); // no character
    expect(canShowGrimoire(st, "s4")).toBe(false); // nobody sits there
    expect(canShowGrimoire(view(s, "p1"), "s1")).toBe(false);
  });

  it("lays out the Grimoire a player is shown, seat by seat (#353)", () => {
    let s = must(game(), as("st"), {
      type: "setDead",
      seat: "s2",
      isDead: true,
    });
    expect(shownGrimoire(view(s, "p1"))).toBeNull();
    s = must(s, as("st"), { type: "showGrimoire", seat: "s1" });
    const shown = shownGrimoire(view(s, "p1"))!;
    expect(
      shown.seats.map((x) => [x.id, x.name, x.isDead, x.role?.id ?? null]),
    ).toEqual([
      ["s1", "Alice", false, "imp"],
      ["s2", "Bob", true, "washerwoman"],
      ["s3", "Cara", false, null],
      ["s4", "Dan", false, null],
    ]);
    expect(shown.seats[0].reminders).toEqual([{ roleId: "imp", text: "Dead" }]);
    expect(shown.bluffs.map((b) => b?.id ?? null)).toEqual([
      "chef",
      null,
      null,
    ]);
    expect(shownGrimoire(view(s, "p2"))).toBeNull();
  });

  it("offers no nominations with one open, or at night", () => {
    const open = must(game(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(canStartNomination(view(open, "st"))).toBe(false);
    expect(tokenMenuItems(view(open, "st"), "s1").nominateSelf).toBe(false);
    const night = must(game(), as("st"), { type: "setPhase", time: "night" });
    expect(canStartNomination(view(night, "st"))).toBe(false);
    expect(tokenMenuItems(view(night, "st"), "s1").nominateSelf).toBe(false);
  });

  it("offers a player only their own guesses, and never a nomination", () => {
    const p1 = view(game(), "p1");
    expect(canStartNomination(p1)).toBe(false);
    // told: nothing to do with it
    expect(tokenMenuItems(p1, "s1")).toEqual({
      character: false,
      alignment: false,
      nominateSelf: false,
      showGrimoire: false,
      boomdandyVote: false,
      roshambo: false,
      ugHat: null,
      characterRule: false,
      banshee: null,
      wake: false,
    });
    expect(hasTokenMenu(p1, "s1")).toBe(false);
    // their own guess: the character and its alignment
    expect(tokenMenuItems(p1, "s3")).toEqual({
      character: true,
      alignment: true,
      nominateSelf: false,
      showGrimoire: false,
      boomdandyVote: false,
      roshambo: false,
      ugHat: null,
      characterRule: false,
      banshee: null,
      wake: false,
    });
    // no guess yet: a character only
    expect(tokenMenuItems(p1, "s4")).toEqual({
      character: true,
      alignment: false,
      nominateSelf: false,
      showGrimoire: false,
      boomdandyVote: false,
      roshambo: false,
      ugHat: null,
      characterRule: false,
      banshee: null,
      wake: false,
    });
    expect(canChangeSeatAlignment(p1, "s4")).toBe(false);
  });

  it("opens, closes, switches, and nominates token to token", () => {
    const st = view(game(), "st");
    expect(tokenClick(st, null, "s1")).toEqual({ type: "open", seat: "s1" });
    expect(tokenClick(st, "s1", "s1")).toEqual({ type: "close" });
    expect(tokenClick(st, "s1", "s2")).toEqual({
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    // with a nomination open, or at night: switch menus instead
    const open = must(game(), as("st"), {
      type: "nominate",
      nominator: "s1",
      nominee: "s2",
    });
    expect(tokenClick(view(open, "st"), "s1", "s3")).toEqual({
      type: "open",
      seat: "s3",
    });
    const night = must(game(), as("st"), { type: "setPhase", time: "night" });
    expect(tokenClick(view(night, "st"), "s1", "s3")).toEqual({
      type: "open",
      seat: "s3",
    });
  });

  it("only switches a player's menus", () => {
    const p1 = view(game(), "p1");
    expect(tokenClick(p1, "s3", "s4")).toEqual({ type: "open", seat: "s4" });
    // a token with no menu just closes the open one
    expect(tokenClick(p1, "s3", "s1")).toEqual({ type: "close" });
    expect(tokenClick(p1, null, "s1")).toEqual({ type: "close" });
  });
});
