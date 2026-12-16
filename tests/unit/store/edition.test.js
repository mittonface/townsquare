import { describe, it, expect, vi, beforeEach, afterEach } from "vitest";
import { createTestStore } from "../../helpers/store";
import editionJSON from "@/editions.json";

const bmr = editionJSON.find(({ id }) => id === "bmr");

describe("setEdition", () => {
  it("defaults to Trouble Brewing", () => {
    const store = createTestStore();
    expect(store.state.edition.id).toBe("tb");
    expect(store.state.roles.has("washerwoman")).toBe(true);
    expect(store.state.otherTravellers.has("beggar")).toBe(false);
  });

  it("resolves an official id to the editions.json entry and its roles", () => {
    const store = createTestStore();
    store.commit("setEdition", { id: "bmr" });
    expect(store.state.edition).toBe(bmr);
    expect(store.state.edition.isOfficial).toBe(true);
    expect([...store.state.roles.keys()].sort()).toEqual([...bmr.roles].sort());
    expect(store.state.otherTravellers.has("beggar")).toBe(true);
    expect(store.state.otherTravellers.has("apprentice")).toBe(false);
  });

  it("ignores extra fields sent along with an official id", () => {
    const store = createTestStore();
    store.commit("setEdition", { id: "snv", name: "Not S&V" });
    expect(store.state.edition.name).toBe("Sects & Violets");
  });

  it("keeps a custom edition as-is without touching roles", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "imp" }, { id: "chef" }]);
    const edition = { id: "custom", name: "Mine", firstNight: ["dusk"] };
    store.commit("setEdition", edition);
    expect(store.state.edition).toBe(edition);
    expect([...store.state.roles.keys()].sort()).toEqual(["chef", "imp"]);
  });

  it("resets night tracking", () => {
    const store = createTestStore();
    Object.assign(store.state.grimoire, {
      nightNumber: 3,
      nightStart: new Date(),
      nightEnd: new Date(),
    });
    store.commit("setEdition", { id: "tb" });
    expect(store.state.grimoire).toMatchObject({
      nightNumber: 0,
      nightStart: null,
      nightEnd: null,
    });
  });

  it("adds bootlegger when the edition meta asks for it, once", () => {
    const store = createTestStore();
    const edition = { id: "custom", bootlegger: ["A homebrew rule"] };
    store.commit("setEdition", edition);
    store.commit("setEdition", edition);
    expect(store.state.npcs.map(({ id }) => id)).toEqual(["bootlegger"]);
  });

  it("does not add bootlegger without the meta flag", () => {
    const store = createTestStore();
    store.commit("setEdition", { id: "custom" });
    expect(store.state.npcs).toEqual([]);
  });

  it("closes the edition modal", () => {
    const store = createTestStore();
    store.commit("toggleModal", "edition");
    expect(store.state.modals.edition).toBe(true);
    store.commit("setEdition", { id: "tb" });
    expect(store.state.modals.edition).toBe(false);
  });
});

describe("toggleNight", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-01-01T20:00:00Z"));
    globalThis.gtag = vi.fn();
  });
  afterEach(() => {
    vi.useRealTimers();
    delete globalThis.gtag;
  });

  it("toggles without a value", () => {
    const store = createTestStore();
    store.commit("toggleNight");
    expect(store.state.grimoire.isNight).toBe(true);
    store.commit("toggleNight");
    expect(store.state.grimoire.isNight).toBe(false);
  });

  it("honours an explicit true/false from the host", () => {
    const store = createTestStore();
    store.commit("toggleNight", true);
    store.commit("toggleNight", true);
    expect(store.state.grimoire.isNight).toBe(true);
    store.commit("toggleNight", false);
    expect(store.state.grimoire.isNight).toBe(false);
  });

  it("toggles for non-boolean values", () => {
    const store = createTestStore();
    store.commit("toggleNight", "yes");
    expect(store.state.grimoire.isNight).toBe(true);
  });

  it("resets every player's hasResponded", () => {
    const store = createTestStore();
    store.commit("players/add", "a");
    store.commit("players/add", "b");
    store.state.players.players.forEach((p) => (p.hasResponded = { x: true }));
    store.commit("toggleNight");
    expect(store.state.players.players.map((p) => p.hasResponded)).toEqual([
      {},
      {},
    ]);
  });

  // Bug #12: the guard is inverted (`if (!session.isSpectator) return;`), so
  // the storyteller never records night numbers or durations.
  it.fails(
    "records night number and night_end duration for the storyteller [known bug #12]",
    () => {
      const store = createTestStore();
      store.commit("session/setSpectator", false);
      store.commit("toggleNight", true);
      expect(store.state.grimoire.nightNumber).toBe(1);
      vi.advanceTimersByTime(90000);
      store.commit("toggleNight", false);
      expect(globalThis.gtag).toHaveBeenCalledWith(
        "event",
        "night_end",
        expect.objectContaining({ duration: 90, nightNumber: 1 }),
      );
      vi.advanceTimersByTime(30000);
      store.commit("toggleNight", true);
      expect(store.state.grimoire.nightNumber).toBe(2);
      expect(globalThis.gtag).toHaveBeenLastCalledWith(
        "event",
        "day_end",
        expect.objectContaining({ duration: 30, nightNumber: 2 }),
      );
    },
  );

  // Bug #12: every spectator records and sends duplicate analytics instead.
  it.fails(
    "does not record nights or send analytics for spectators [known bug #12]",
    () => {
      const store = createTestStore();
      store.commit("session/setSpectator", true);
      store.commit("toggleNight", true);
      vi.advanceTimersByTime(60000);
      store.commit("toggleNight", false);
      store.commit("toggleNight", true);
      expect(store.state.grimoire.nightNumber).toBe(0);
      expect(globalThis.gtag).not.toHaveBeenCalled();
    },
  );
});
