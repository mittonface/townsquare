import { describe, it, expect, vi } from "vitest";
import { createTestStore } from "../../helpers/store";
import persistence from "@/store/persistence";

const storeFromStorage = () => createTestStore({ plugins: [persistence] });

describe("persistence hydration", () => {
  it("restores players with role ids resolved to role objects", () => {
    localStorage.setItem("edition", JSON.stringify({ id: "tb" }));
    localStorage.setItem(
      "players",
      JSON.stringify([
        { name: "A", role: "washerwoman", isDead: true },
        { name: "B", role: {} },
      ]),
    );
    const store = storeFromStorage();
    const [a, b] = store.state.players.players;
    expect(a.name).toBe("A");
    expect(a.isDead).toBe(true);
    expect(a.role.id).toBe("washerwoman");
    expect(a.role.team).toBe("townsfolk");
    expect(b.role).toEqual({});
  });

  it("restores the edition", () => {
    localStorage.setItem("edition", JSON.stringify({ id: "bmr" }));
    const store = storeFromStorage();
    expect(store.state.edition.id).toBe("bmr");
  });

  it("restores bluffs", () => {
    localStorage.setItem("edition", JSON.stringify({ id: "tb" }));
    localStorage.setItem(
      "bluffs",
      JSON.stringify(["washerwoman", "nonexistent", "imp"]),
    );
    const store = storeFromStorage();
    expect(store.state.bluffs[0].id).toBe("washerwoman");
    expect(store.state.bluffs[1]).toEqual({});
    expect(store.state.bluffs[2].id).toBe("imp");
  });

  it("restores session, player id and secret", () => {
    localStorage.setItem("session", JSON.stringify([true, "abc123"]));
    localStorage.setItem("playerId", "pid");
    localStorage.setItem("playerSecret", "secret");
    const store = storeFromStorage();
    expect(store.state.session.isSpectator).toBe(true);
    expect(store.state.session.sessionId).toBe("abc123");
    expect(store.state.session.playerId).toBe("pid");
    expect(store.state.session.playerSecret).toBe("secret");
  });

  it("restores toggles, zoom and background", () => {
    localStorage.setItem("muted", "1");
    localStorage.setItem("static", "1");
    localStorage.setItem("zoom", "2");
    localStorage.setItem("background", "bg.png");
    localStorage.setItem("isGrimoire", "1");
    const store = storeFromStorage();
    expect(store.state.grimoire.isMuted).toBe(true);
    expect(store.state.grimoire.isStatic).toBe(true);
    expect(store.state.grimoire.isPublic).toBe(false);
    expect(store.state.grimoire.zoom).toBe(2);
    expect(store.state.grimoire.background).toBe("bg.png");
  });

  it("starts with defaults when storage is empty", () => {
    const store = storeFromStorage();
    expect(store.state.players.players).toEqual([]);
    expect(store.state.session.sessionId).toBe("");
  });

  // Regression for #13: corrupt localStorage used to white-screen the app
  it("survives corrupt players JSON and removes the bad key", () => {
    localStorage.setItem("players", "{bad");
    const store = storeFromStorage();
    expect(store.state.players.players).toEqual([]);
    expect(localStorage.getItem("players")).toBeNull();
  });

  it.each([
    ["roles", "{bad"],
    ["roles", "{}"],
    ["roles", "[null]"],
    ["edition", "{}"],
    ["edition", "nope"],
    ["bluffs", '"not an array"'],
    ["npcs", "{bad"],
    ["players", '{"not":"an array"}'],
    ["session", "{bad"],
    ["session", "42"],
  ])(
    "drops an unreadable saved %s value (%s) and keeps loading",
    (key, raw) => {
      vi.spyOn(console, "warn").mockImplementation(() => {});
      localStorage.setItem(key, raw);
      localStorage.setItem("playerId", "p1");
      const store = storeFromStorage();
      expect(localStorage.getItem(key)).toBeNull();
      // values restored after the bad one still load
      expect(store.state.session.playerId).toBe("p1");
    },
  );

  it("keeps valid saved values when another key is corrupt", () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    localStorage.setItem("players", "{bad");
    localStorage.setItem("edition", JSON.stringify({ id: "snv" }));
    const store = storeFromStorage();
    expect(store.state.edition.id).toBe("snv");
  });
});

describe("persistence write-back", () => {
  it("stores players with the role reduced to its id", () => {
    const store = storeFromStorage();
    store.commit("players/add", "A");
    store.commit("players/update", {
      player: store.state.players.players[0],
      property: "role",
      value: { id: "imp", team: "demon" },
    });
    const saved = JSON.parse(localStorage.getItem("players"));
    expect(saved).toHaveLength(1);
    expect(saved[0].name).toBe("A");
    expect(saved[0].role).toBe("imp");
  });

  it("removes the players key when the last player is removed", () => {
    const store = storeFromStorage();
    store.commit("players/add", "A");
    expect(localStorage.getItem("players")).not.toBeNull();
    store.commit("players/remove", 0);
    expect(localStorage.getItem("players")).toBeNull();
  });

  it("round-trips players through a second store", () => {
    const first = storeFromStorage();
    first.commit("players/add", "A");
    first.commit("players/update", {
      player: first.state.players.players[0],
      property: "role",
      value: { id: "washerwoman" },
    });
    const second = storeFromStorage();
    expect(second.state.players.players[0].name).toBe("A");
    expect(second.state.players.players[0].role.id).toBe("washerwoman");
  });

  it("stores and removes session data", () => {
    const store = storeFromStorage();
    store.commit("session/setSessionId", "Room 1");
    expect(JSON.parse(localStorage.getItem("session"))).toEqual([
      false,
      "Room 1",
    ]);
    store.commit("session/setSessionId", "");
    expect(localStorage.getItem("session")).toBeNull();
  });

  it("stores and removes player id and secret", () => {
    const store = storeFromStorage();
    store.commit("session/setPlayerId", "pid");
    store.commit("session/setPlayerSecret", "sec");
    expect(localStorage.getItem("playerId")).toBe("pid");
    expect(localStorage.getItem("playerSecret")).toBe("sec");
    store.commit("session/setPlayerId", "");
    store.commit("session/setPlayerSecret", "");
    expect(localStorage.getItem("playerId")).toBeNull();
    expect(localStorage.getItem("playerSecret")).toBeNull();
  });

  it("stores bluff ids", () => {
    const store = storeFromStorage();
    store.commit("setBluff", { index: 1, role: { id: "imp" } });
    expect(JSON.parse(localStorage.getItem("bluffs"))).toEqual(
      [undefined, "imp", undefined].map((x) => x ?? null),
    );
  });

  it("stores the edition", () => {
    const store = storeFromStorage();
    store.commit("setEdition", { id: "bmr" });
    expect(JSON.parse(localStorage.getItem("edition"))).toEqual({ id: "bmr" });
  });

  it("stores and removes toggles", () => {
    const store = storeFromStorage();
    store.commit("toggleMuted");
    expect(localStorage.getItem("muted")).toBe("1");
    store.commit("toggleMuted");
    expect(localStorage.getItem("muted")).toBeNull();
    store.commit("setZoom", 3);
    expect(localStorage.getItem("zoom")).toBe("3");
    store.commit("setZoom", 0);
    expect(localStorage.getItem("zoom")).toBeNull();
  });
});

describe("restoreJSON", () => {
  const { restoreJSON } = persistence;
  const quiet = () => {
    vi.spyOn(console, "warn").mockImplementation(() => {});
    vi.spyOn(console, "error").mockImplementation(() => {});
  };

  it("applies a valid value", () => {
    localStorage.setItem("k", "[1,2]");
    const apply = vi.fn();
    expect(restoreJSON(localStorage, "k", Array.isArray, apply)).toBe(
      "restored",
    );
    expect(apply).toHaveBeenCalledWith([1, 2]);
  });

  it("does nothing when the key is missing", () => {
    const apply = vi.fn();
    expect(restoreJSON(localStorage, "k", () => true, apply)).toBe("missing");
    expect(apply).not.toHaveBeenCalled();
  });

  it("drops a value with the wrong shape without applying it", () => {
    quiet();
    localStorage.setItem("k", '{"a":1}');
    const apply = vi.fn();
    expect(restoreJSON(localStorage, "k", Array.isArray, apply)).toBe(
      "dropped",
    );
    expect(apply).not.toHaveBeenCalled();
    expect(localStorage.getItem("k")).toBeNull();
  });

  it("keeps a valid value when applying it throws (our bug, not bad data)", () => {
    quiet();
    localStorage.setItem("roles", '[{"id":"custom1"}]');
    const result = restoreJSON(localStorage, "roles", Array.isArray, () => {
      throw new Error("bug in setCustomRoles");
    });
    expect(result).toBe("failed");
    expect(localStorage.getItem("roles")).toBe('[{"id":"custom1"}]');
    expect(console.error).toHaveBeenCalled();
  });
});
