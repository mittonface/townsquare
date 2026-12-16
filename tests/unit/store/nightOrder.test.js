import { describe, it, expect } from "vitest";
import { createTestStore } from "../../helpers/store";
import { loadScript, seatPlayers } from "../../fixtures/customScript";

const official = (store, id) => store.getters.rolesJSONbyId.get(id);

/** { roleId: { first, other } } for players and npcs. */
const orderById = (store) =>
  Object.fromEntries(
    [...store.getters["players/nightOrder"].entries()].map(([key, v]) => [
      key.role ? key.role.id : key.id,
      v,
    ]),
  );

const seatOfficial = (store, ids) =>
  seatPlayers(
    store,
    ids.map((id) => official(store, id)),
  );

describe("players/nightOrder getter", () => {
  describe("official edition (Trouble Brewing)", () => {
    it("orders players by the edition's night lists, 0 if they don't wake", () => {
      const store = createTestStore();
      seatOfficial(store, ["washerwoman", "imp", "spy", "butler", "poisoner"]);
      expect(orderById(store)).toEqual({
        poisoner: { first: 1, other: 1 },
        spy: { first: 2, other: 2 },
        washerwoman: { first: 3, other: 0 },
        imp: { first: 0, other: 3 },
        butler: { first: 4, other: 4 },
      });
    });

    it("gives the same number to players sharing a role", () => {
      const store = createTestStore();
      seatOfficial(store, ["imp", "imp", "poisoner"]);
      const order = [...store.getters["players/nightOrder"].values()];
      expect(order).toEqual([
        { first: 0, other: 2 },
        { first: 0, other: 2 },
        { first: 1, other: 1 },
      ]);
    });

    it("gives players without a role no number", () => {
      const store = createTestStore();
      store.commit("players/add", "nobody");
      seatOfficial(store, []);
      expect([...store.getters["players/nightOrder"].values()]).toEqual([
        { first: 0, other: 0 },
      ]);
    });

    it("slots travellers not on the script in right after dusk", () => {
      const store = createTestStore();
      // barista (S&V) is on TB's first night list but is not on the script,
      // so it goes to dusk + 1.2 instead of its listed position.
      seatOfficial(store, ["barista", "poisoner", "washerwoman"]);
      expect(orderById(store)).toEqual({
        barista: { first: 1, other: 1 },
        poisoner: { first: 2, other: 2 },
        washerwoman: { first: 3, other: 0 },
      });
    });

    it("gives an off-script traveller no number on a night it doesn't wake", () => {
      const store = createTestStore();
      // harlot (S&V) only wakes on other nights
      seatOfficial(store, ["harlot", "poisoner"]);
      expect(orderById(store)).toEqual({
        harlot: { first: 0, other: 1 },
        poisoner: { first: 1, other: 2 },
      });
    });

    it("places npcs at their listed position, or after dusk if unlisted", () => {
      const store = createTestStore();
      seatOfficial(store, ["poisoner", "washerwoman"]);
      // angel: listed 2nd on TB's first night list. tor (loric): only on
      // TB's other night list, but wakes first night globally -> dusk + 1.1.
      // sentinel: never wakes.
      ["angel", "tor", "sentinel"].forEach((id) =>
        store.commit("setNpcs", { npcs: store.state.otherNpcs.get(id) }),
      );
      expect(orderById(store)).toEqual({
        tor: { first: 1, other: 2 },
        angel: { first: 2, other: 0 },
        poisoner: { first: 3, other: 1 },
        washerwoman: { first: 4, other: 0 },
        sentinel: { first: 0, other: 0 },
      });
    });

    it("sorts an unlisted npc (dusk + 1.1) before an unlisted traveller (dusk + 1.2)", () => {
      const store = createTestStore();
      seatOfficial(store, ["barista", "poisoner"]);
      store.commit("setNpcs", { npcs: store.state.otherNpcs.get("tor") });
      expect(orderById(store).tor.first).toBe(1);
      expect(orderById(store).barista.first).toBe(2);
    });
  });

  describe("custom script with _meta night order", () => {
    const script = (meta) => [
      { id: "_meta", name: "Custom", ...meta },
      { id: "washerwoman" },
      { id: "poisoner" },
      { id: "imp" },
      {
        id: "seer",
        name: "Seer",
        team: "townsfolk",
        ability: "x",
        firstNight: 1,
        otherNight: 1,
      },
    ];

    it("uses the _meta firstNight/otherNight lists (ids are cleaned)", () => {
      const store = createTestStore();
      loadScript(
        store,
        script({
          firstNight: ["Dusk", "Wash_erwoman", "Seer", "poisoner", "dawn"],
          otherNight: ["dusk", "imp", "seer", "dawn"],
        }),
      );
      const roles = store.state.roles;
      seatPlayers(store, [
        roles.get("poisoner"),
        roles.get("seer"),
        roles.get("imp"),
        roles.get("washerwoman"),
      ]);
      const order = orderById(store);
      expect(order.washerwoman).toEqual({ first: 1, other: 0 });
      expect(order.seer).toEqual({ first: 2, other: 2 });
      expect(order.poisoner).toEqual({ first: 3, other: 0 });
      expect(order.imp).toEqual({ first: 0, other: 1 });
    });

    it("falls back to each role's own night numbers without lists", () => {
      const store = createTestStore();
      loadScript(store, script({}));
      const roles = store.state.roles;
      seatPlayers(store, [roles.get("washerwoman"), roles.get("seer")]);
      // seer.firstNight = 1 beats washerwoman's global position
      expect(orderById(store)).toMatchObject({
        seer: { first: 1, other: 1 },
        washerwoman: { first: 2, other: 0 },
      });
    });

    it("slots travellers not on the script at dusk + 1.2", () => {
      const store = createTestStore();
      loadScript(
        store,
        script({
          firstNight: ["dusk", "seer", "poisoner", "dawn"],
          otherNight: ["dusk", "seer", "dawn"],
        }),
      );
      seatPlayers(store, [
        store.state.roles.get("seer"),
        official(store, "thief"),
      ]);
      expect(orderById(store)).toMatchObject({
        thief: { first: 1, other: 1 },
        seer: { first: 2, other: 2 },
      });
    });

    it("places npcs listed in _meta at their position, others after dusk", () => {
      const store = createTestStore();
      loadScript(
        store,
        script({
          firstNight: ["dusk", "seer", "angel", "dawn"],
          otherNight: ["dusk", "seer", "dawn"],
        }),
      );
      store.commit("setNpcs", { npcs: store.state.otherNpcs.get("angel") });
      store.commit("setNpcs", { npcs: store.state.otherNpcs.get("toymaker") });
      seatPlayers(store, [store.state.roles.get("seer")]);
      const order = orderById(store);
      expect(order.toymaker).toEqual({ first: 1, other: 1 });
      expect(order.seer).toEqual({ first: 2, other: 2 });
      expect(order.angel).toEqual({ first: 3, other: 0 });
    });

    // Regression for 2001b57 "Fix custom night order edge case": a script
    // with only a firstNight list used to throw for npcs.
    describe("only one of firstNight / otherNight given (2001b57)", () => {
      it("does not throw with npcs and only a firstNight list", () => {
        const store = createTestStore();
        loadScript(
          store,
          script({
            firstNight: ["dusk", "seer", "angel", "washerwoman", "dawn"],
          }),
        );
        store.commit("setNpcs", { npcs: store.state.otherNpcs.get("angel") });
        seatPlayers(store, [store.state.roles.get("washerwoman")]);
        expect(() => store.getters["players/nightOrder"]).not.toThrow();
        expect(orderById(store).angel.first).toBe(1);
        expect(orderById(store).washerwoman.first).toBe(2);
      });

      it("uses the firstNight list and global otherNight numbers for script roles", () => {
        const store = createTestStore();
        loadScript(
          store,
          script({ firstNight: ["dusk", "washerwoman", "poisoner", "dawn"] }),
        );
        const roles = store.state.roles;
        seatPlayers(store, [
          roles.get("poisoner"),
          roles.get("washerwoman"),
          roles.get("imp"),
          official(store, "thief"),
        ]);
        expect(orderById(store)).toMatchObject({
          thief: { first: 1, other: 1 },
          washerwoman: { first: 2, other: 0 },
          poisoner: { first: 3, other: 2 },
          imp: { first: 0, other: 3 },
        });
      });

      it("gives off-script, non-traveller roles no number on the unlisted night", () => {
        const store = createTestStore();
        loadScript(store, script({ firstNight: ["dusk", "poisoner", "dawn"] }));
        // monk is neither on the script nor a traveller
        seatPlayers(store, [
          official(store, "monk"),
          store.state.roles.get("poisoner"),
        ]);
        expect(orderById(store).monk).toEqual({ first: 0, other: 0 });
        expect(orderById(store).poisoner.other).toBe(1);
      });

      it("uses the otherNight list and global firstNight numbers when only otherNight is given", () => {
        const store = createTestStore();
        loadScript(
          store,
          script({ otherNight: ["dusk", "imp", "poisoner", "dawn"] }),
        );
        const roles = store.state.roles;
        seatPlayers(store, [
          roles.get("poisoner"),
          roles.get("imp"),
          official(store, "monk"),
        ]);
        expect(orderById(store)).toMatchObject({
          poisoner: { first: 1, other: 2 },
          imp: { first: 0, other: 1 },
          monk: { first: 0, other: 0 },
        });
      });
    });
  });

  describe("shared role objects across stores", () => {
    const setup = () => {
      const a = createTestStore(); // Trouble Brewing
      const b = createTestStore();
      loadScript(b, [
        {
          id: "_meta",
          firstNight: ["dusk", "washerwoman", "poisoner", "dawn"],
        },
        { id: "washerwoman" },
        { id: "poisoner" },
      ]);
      seatOfficial(a, ["washerwoman", "poisoner"]);
      seatOfficial(b, ["washerwoman", "poisoner"]);
      return { a, b };
    };

    it("each store computes its own order (results don't interfere)", () => {
      const { a, b } = setup();
      const orderA = orderById(a);
      const orderB = orderById(b);
      expect(orderA.poisoner.first).toBe(1);
      expect(orderB.washerwoman.first).toBe(1);
      // recompute A after B has written to the shared role objects
      a.commit("players/add", "late");
      expect(orderById(a).poisoner.first).toBe(1);
    });

    // Bug (design): the getter writes firstNightInEdition / otherNightInEdition
    // onto role objects that are module-level singletons shared by every store
    // (and by state.roles / otherNpcs), so one store's computation overwrites
    // the values another store last wrote. Results are only correct because
    // every evaluation rewrites them first. GameStateModal has to delete them
    // before export.
    it.fails(
      "does not leak night positions onto shared role objects [known bug #44]",
      () => {
        const { a, b } = setup();
        orderById(a);
        const washerwomanInA = official(a, "washerwoman").firstNightInEdition;
        orderById(b);
        expect(official(a, "washerwoman").firstNightInEdition).toBe(
          washerwomanInA,
        );
      },
    );
  });
});
