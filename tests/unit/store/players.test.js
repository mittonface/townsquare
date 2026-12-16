import { describe, it, expect } from "vitest";
import { createTestStore } from "../../helpers/store";

const names = (store) => store.state.players.players.map((p) => p.name);

const storeWith = (...playerNames) => {
  const store = createTestStore();
  playerNames.forEach((n) => store.commit("players/add", n));
  return store;
};

describe("players mutations", () => {
  it("add creates a default player with the given name", () => {
    const store = storeWith("Alice");
    expect(store.state.players.players[0]).toMatchObject({
      name: "Alice",
      id: "",
      connected: false,
      role: {},
      alignmentIndex: 0,
      reminders: [],
      isVoteless: false,
      hasTwoVotes: false,
      isDead: false,
      handRaised: false,
      pronouns: "",
    });
  });

  // Bug: new players spread a shared NEWPLAYER, so reminders/role/hasResponded
  // are the same object for every player (latent: the nightOrder getter
  // already mutates player.role in place, which pollutes all unassigned players).
  it.fails(
    "does not share nested objects between added players [known bug #45]",
    () => {
      const store = storeWith("A", "B");
      const [a, b] = store.state.players.players;
      expect(a.reminders).not.toBe(b.reminders);
      expect(a.role).not.toBe(b.role);
      expect(a.hasResponded).not.toBe(b.hasResponded);
    },
  );

  it("update sets a property on the given player", () => {
    const store = storeWith("A", "B");
    const b = store.state.players.players[1];
    store.commit("players/update", {
      player: b,
      property: "isDead",
      value: true,
    });
    expect(store.state.players.players[1].isDead).toBe(true);
    expect(store.state.players.players[0].isDead).toBe(false);
  });

  it("update of a player not in the list does nothing", () => {
    const store = storeWith("A");
    store.commit("players/update", {
      player: { name: "ghost" },
      property: "name",
      value: "x",
    });
    expect(names(store)).toEqual(["A"]);
  });

  it("update to a role resets the alignment", () => {
    const store = storeWith("A");
    const a = store.state.players.players[0];
    store.commit("players/update", {
      player: a,
      property: "alignmentIndex",
      value: 1,
    });
    store.commit("players/update", {
      player: a,
      property: "role",
      value: { id: "imp", team: "demon" },
    });
    expect(a.role.id).toBe("imp");
    expect(a.alignmentIndex).toBe(0);
  });

  it("update of a non-role property keeps the alignment", () => {
    const store = storeWith("A");
    const a = store.state.players.players[0];
    store.commit("players/update", {
      player: a,
      property: "alignmentIndex",
      value: 1,
    });
    store.commit("players/update", { player: a, property: "name", value: "Z" });
    expect(a.alignmentIndex).toBe(1);
  });

  it("remove deletes by index", () => {
    const store = storeWith("A", "B", "C");
    store.commit("players/remove", 1);
    expect(names(store)).toEqual(["A", "C"]);
  });

  it("swap exchanges two seats", () => {
    const store = storeWith("A", "B", "C");
    store.commit("players/swap", [0, 2]);
    expect(names(store)).toEqual(["C", "B", "A"]);
  });

  it("move shifts a player to a new seat", () => {
    const store = storeWith("A", "B", "C", "D");
    store.commit("players/move", [0, 2]);
    expect(names(store)).toEqual(["B", "C", "A", "D"]);
    store.commit("players/move", [3, 0]);
    expect(names(store)).toEqual(["D", "B", "C", "A"]);
  });

  it("set replaces the players, defaulting to empty", () => {
    const store = storeWith("A");
    store.commit("players/set", [{ name: "X" }, { name: "Y" }]);
    expect(names(store)).toEqual(["X", "Y"]);
    store.commit("players/set");
    expect(names(store)).toEqual([]);
  });

  it("clear removes all players", () => {
    const store = storeWith("A", "B");
    store.commit("players/clear");
    expect(names(store)).toEqual([]);
  });
});

describe("players getters", () => {
  it("alive counts players who are not dead", () => {
    const store = storeWith("A", "B", "C");
    store.commit("players/update", {
      player: store.state.players.players[0],
      property: "isDead",
      value: true,
    });
    expect(store.getters["players/alive"]).toBe(2);
  });

  it("nonTravellers excludes travellers", () => {
    const store = storeWith("A", "B", "C");
    store.commit("players/update", {
      player: store.state.players.players[2],
      property: "role",
      value: { id: "bureaucrat", team: "traveller" },
    });
    expect(store.getters["players/nonTravellers"]).toBe(2);
  });

  it("nonTravellers is capped at 15", () => {
    const store = storeWith(...Array.from({ length: 20 }, (_, i) => `P${i}`));
    expect(store.getters["players/nonTravellers"]).toBe(15);
  });
});

describe("players actions", () => {
  const seat = (store) => {
    store.commit("players/add", "Host");
    store.commit("players/add", "Trav");
    const [a, t] = store.state.players.players;
    store.commit("players/update", {
      player: a,
      property: "role",
      value: { id: "imp", team: "demon" },
    });
    store.commit("players/update", {
      player: t,
      property: "role",
      value: { id: "bureaucrat", team: "traveller" },
    });
    store.commit("players/update", {
      player: a,
      property: "id",
      value: "id-a",
    });
    store.commit("players/update", {
      player: a,
      property: "pronouns",
      value: "they",
    });
    store.commit("players/update", {
      player: a,
      property: "connected",
      value: true,
    });
    store.commit("players/update", {
      player: a,
      property: "isDead",
      value: true,
    });
    store.commit("players/update", {
      player: a,
      property: "reminders",
      value: [{ name: "x" }],
    });
    store.commit("setBluff", { index: 0, role: { id: "imp" } });
  };

  describe("clearRoles", () => {
    it("as host resets players to defaults but keeps identity fields", async () => {
      const store = createTestStore();
      seat(store);
      await store.dispatch("players/clearRoles");
      const [a, t] = store.state.players.players;
      expect(a).toMatchObject({
        name: "Host",
        id: "id-a",
        pronouns: "they",
        connected: true,
        role: {},
        isDead: false,
        reminders: [],
      });
      expect(t.role).toEqual({});
    });

    it("clears the bluffs", async () => {
      const store = createTestStore();
      seat(store);
      await store.dispatch("players/clearRoles");
      expect(store.state.bluffs).toEqual([{}, {}, {}]);
    });

    it("as spectator clears non-traveller roles and reminders but keeps travellers and death state", async () => {
      const store = createTestStore();
      seat(store);
      store.commit("session/setSpectator", true);
      await store.dispatch("players/clearRoles");
      const [a, t] = store.state.players.players;
      expect(a.role).toEqual({});
      expect(a.reminders).toEqual([]);
      expect(a.isDead).toBe(true);
      expect(t.role.id).toBe("bureaucrat");
    });
  });

  describe("randomize", () => {
    it("keeps the same members", async () => {
      const store = storeWith(...Array.from({ length: 10 }, (_, i) => `P${i}`));
      const before = [...store.state.players.players];
      await store.dispatch("players/randomize");
      const after = store.state.players.players;
      expect(after).toHaveLength(before.length);
      expect([...after].sort((x, y) => x.name.localeCompare(y.name))).toEqual(
        [...before].sort((x, y) => x.name.localeCompare(y.name)),
      );
      after.forEach((p) => expect(before).toContain(p));
    });
  });
});
