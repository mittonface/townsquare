import { describe, it, expect } from "vitest";
import { createTestStore } from "../../helpers/store";
import {
  customScript,
  loadScript,
  seatPlayers,
} from "../../fixtures/customScript";

const npcIds = (store) => store.state.npcs.map((npc) => npc.id).sort();

describe("setCustomRoles", () => {
  it("resolves official ids to the shared official role object", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "washerwoman" }, { id: "imp" }]);
    const official = store.getters.rolesJSONbyId;
    expect([...store.state.roles.keys()].sort()).toEqual([
      "imp",
      "washerwoman",
    ]);
    expect(store.state.roles.get("washerwoman")).toBe(
      official.get("washerwoman"),
    );
    expect(store.state.roles.get("imp").isCustom).toBeUndefined();
  });

  it("ignores a custom definition supplied for an official id", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "washerwoman", name: "Fake", ability: "Fake", team: "demon" },
    ]);
    const role = store.state.roles.get("washerwoman");
    expect(role.name).toBe("Washerwoman");
    expect(role.team).toBe("townsfolk");
  });

  it("cleans ids before resolving them", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "Fortune_Teller" },
      { id: "Scarlet Woman" },
    ]);
    expect([...store.state.roles.keys()].sort()).toEqual([
      "fortuneteller",
      "scarletwoman",
    ]);
  });

  // Bug: the JSDoc says "Array of role IDs or full role definitions", but a
  // bare string id is treated as a numeric-key-encoded role ("washerwoman"[0]
  // is truthy). Its characters are mapped onto customRole keys, producing a
  // junk custom role (id "w", name "a", ability "h", firstNight NaN) that
  // passes the filter and also triggers the auto-added bootlegger. Every
  // current caller wraps ids in { id } first, so this is latent (#43).
  it.fails("accepts bare string ids as documented [known bug #43]", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", ["washerwoman", "imp"]);
    expect([...store.state.roles.keys()].sort()).toEqual([
      "imp",
      "washerwoman",
    ]);
  });

  it("fills custom roles with base defaults and marks them custom", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "Home_Brew", name: "Home Brew", ability: "Brews.", team: "minion" },
    ]);
    const role = store.state.roles.get("homebrew");
    expect(role).toMatchObject({
      id: "homebrew",
      name: "Home Brew",
      ability: "Brews.",
      team: "minion",
      edition: "custom",
      isCustom: true,
      firstNight: 0,
      otherNight: 0,
      reminders: [],
      remindersGlobal: [],
      setup: false,
      imageAlt: "minion",
    });
  });

  it("decodes numeric keys as indices into the custom role keys", () => {
    const store = createTestStore();
    // 0:id 1:name 3:ability 5:firstNight 6:firstNightReminder 9:reminders 12:team
    store.commit("setCustomRoles", [
      {
        0: "encoded",
        1: "Encoded",
        3: "An encoded ability.",
        5: 7,
        6: "Wake them.",
        9: ["A", "B"],
        12: "outsider",
      },
    ]);
    expect(store.state.roles.get("encoded")).toMatchObject({
      id: "encoded",
      name: "Encoded",
      ability: "An encoded ability.",
      firstNight: 7,
      firstNightReminder: "Wake them.",
      reminders: ["A", "B"],
      team: "outsider",
      isCustom: true,
    });
  });

  it("renames the traveler team to traveller", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      {
        id: "wanderer",
        name: "Wanderer",
        ability: "Wanders.",
        team: "traveler",
      },
    ]);
    const role = store.state.roles.get("wanderer");
    expect(role.team).toBe("traveller");
    expect(role.imageAlt).toBe("traveller");
  });

  it("filters out unknown roles missing name, ability or team", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "washerwoman" },
      { id: "nothing" },
      { id: "noname", ability: "x", team: "townsfolk" },
      { id: "noability", name: "x", team: "townsfolk" },
      { id: "noteam", name: "x", ability: "x", team: "" },
    ]);
    expect([...store.state.roles.keys()]).toEqual(["washerwoman"]);
  });

  it("takes the absolute value of negative night numbers", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      {
        id: "neg",
        name: "Neg",
        ability: "x",
        team: "townsfolk",
        firstNight: -3,
        otherNight: -4.5,
      },
    ]);
    const role = store.state.roles.get("neg");
    expect(role.firstNight).toBe(3);
    expect(role.otherNight).toBe(4.5);
  });

  it("sorts roles by team, travellers first and demons last", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "imp" },
      { id: "washerwoman" },
      { id: "poisoner" },
      { id: "butler" },
      { id: "beggar" },
    ]);
    expect([...store.state.roles.values()].map((r) => r.team)).toEqual([
      "traveller",
      "townsfolk",
      "outsider",
      "minion",
      "demon",
    ]);
  });

  it("moves fabled and loric to otherNpcs and adds them to npcs", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "washerwoman" },
      { id: "sentinel" },
      { id: "hindu" },
      { id: "myfable", name: "My Fable", ability: "x", team: "fabled" },
    ]);
    expect([...store.state.roles.keys()]).toEqual(["washerwoman"]);
    expect(store.state.otherNpcs.get("myfable").name).toBe("My Fable");
    expect(store.state.otherNpcs.has("sentinel")).toBe(true);
    // bootlegger is added because myfable is a custom role
    expect(npcIds(store)).toEqual([
      "bootlegger",
      "hindu",
      "myfable",
      "sentinel",
    ]);
  });

  it("does not add an npc twice", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "sentinel" }]);
    store.commit("setCustomRoles", [{ id: "sentinel" }]);
    expect(npcIds(store)).toEqual(["sentinel"]);
  });

  it("does not add djinn or bootlegger for an official script without jinxes", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "washerwoman" }, { id: "imp" }]);
    expect(store.state.npcs).toEqual([]);
  });

  it("adds djinn when two script roles have an official jinx", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "spy" }, { id: "damsel" }]);
    expect(npcIds(store)).toEqual(["djinn"]);
  });

  it("does not add djinn when only one side of an official jinx is present", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "spy" }, { id: "washerwoman" }]);
    expect(npcIds(store)).toEqual([]);
  });

  it("adds djinn for a custom role's own jinxes and stores them as a Map", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "imp" },
      {
        id: "jinxed",
        name: "Jinxed",
        ability: "x",
        team: "townsfolk",
        jinxes: [{ id: "Imp", reason: "Because." }],
      },
    ]);
    const role = store.state.roles.get("jinxed");
    expect(role.jinxes).toBeInstanceOf(Map);
    expect(role.jinxes.get("imp")).toBe("Because.");
    expect(npcIds(store)).toEqual(["bootlegger", "djinn"]);
  });

  it("adds bootlegger whenever any custom role is present", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "washerwoman" },
      { id: "x", name: "X", ability: "x", team: "outsider" },
    ]);
    expect(npcIds(store)).toEqual(["bootlegger"]);
  });

  it("limits otherTravellers to official travellers not on the script", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [{ id: "washerwoman" }, { id: "beggar" }]);
    const others = store.state.otherTravellers;
    expect(others.has("beggar")).toBe(false);
    expect(others.has("gunslinger")).toBe(true);
    expect(others.has("harlot")).toBe(true);
    expect([...others.values()].every((r) => r.team === "traveller")).toBe(
      true,
    );
  });

  // Bug: the "state.roles.get(role.id)" fallback means a custom role that is
  // already loaded is reused as-is, so loading an updated version of a
  // homebrew role (or a player receiving the host's edited script) keeps the
  // stale name/ability.
  it.fails(
    "replaces a previously loaded custom role with the new definition [known bug #41]",
    () => {
      const store = createTestStore();
      const v1 = {
        id: "brew",
        name: "Brew",
        ability: "Old ability.",
        team: "townsfolk",
      };
      const v2 = {
        id: "brew",
        name: "Brew",
        ability: "New ability.",
        team: "townsfolk",
      };
      store.commit("setCustomRoles", [v1]);
      store.commit("setCustomRoles", [v2]);
      expect(store.state.roles.get("brew").ability).toBe("New ability.");
    },
  );
});

describe("customRolesStripped", () => {
  it("sends official edition roles as bare ids", () => {
    const store = createTestStore();
    const stripped = store.getters.customRolesStripped;
    expect(stripped).toHaveLength(store.state.roles.size);
    expect(stripped.every((r) => Object.keys(r).join() === "id")).toBe(true);
    expect(stripped.map((r) => r.id)).toContain("washerwoman");
  });

  it("includes npcs after the roles", () => {
    const store = createTestStore();
    store.commit("setNpcs", { npcs: store.state.otherNpcs.get("sentinel") });
    const stripped = store.getters.customRolesStripped;
    expect(stripped[stripped.length - 1]).toEqual({ id: "sentinel" });
  });

  it("encodes custom roles with numeric keys and drops default values", () => {
    const store = createTestStore();
    store.commit("setCustomRoles", [
      { id: "brew", name: "Brew", ability: "Brews.", team: "townsfolk" },
    ]);
    const brew = store.getters.customRolesStripped.find((r) => r[0] === "brew");
    // team "townsfolk", edition "custom" and isCustom are defaults, so dropped
    expect(brew).toEqual({ 0: "brew", 1: "Brew", 3: "Brews." });
  });
});

describe("custom script round trip (host -> player wire format)", () => {
  const ROLE_FIELDS = [
    "id",
    "name",
    "ability",
    "team",
    "edition",
    "image",
    "imageAlt",
    "isCustom",
    "setup",
    "reminders",
    "remindersGlobal",
    "firstNight",
    "otherNight",
    "firstNightReminder",
    "otherNightReminder",
  ];
  const pick = (role) =>
    Object.fromEntries(ROLE_FIELDS.map((key) => [key, role[key]]));

  const roundTrip = () => {
    const host = createTestStore();
    loadScript(host, customScript());
    // what socket.sendEdition puts on the wire, through JSON
    const wire = JSON.parse(
      JSON.stringify({
        edition: host.state.edition,
        roles: host.getters.customRolesStripped,
      }),
    );
    const player = createTestStore();
    player.commit("session/setSpectator", true);
    // what socket._updateEdition does on the player side
    player.commit("setEdition", wire.edition);
    player.commit("setCustomRoles", wire.roles);
    return { host, player, wire };
  };

  it("host store has the expected script loaded", () => {
    const { host } = roundTrip();
    expect([...host.state.roles.keys()].sort()).toEqual([
      "customseer",
      "imp",
      "poisoner",
      "wanderer",
      "washerwoman",
    ]);
    expect(npcIds(host)).toEqual(["bootlegger", "customfable", "djinn"]);
  });

  it("player ends up with the same roles and role data", () => {
    const { host, player } = roundTrip();
    expect([...player.state.roles.keys()].sort()).toEqual(
      [...host.state.roles.keys()].sort(),
    );
    host.state.roles.forEach((role, id) => {
      expect(pick(player.state.roles.get(id))).toEqual(pick(role));
    });
  });

  it("player ends up with the same npcs, including custom fabled", () => {
    const { host, player } = roundTrip();
    expect(npcIds(player)).toEqual(npcIds(host));
    expect(pick(player.state.otherNpcs.get("customfable"))).toEqual(
      pick(host.state.otherNpcs.get("customfable")),
    );
  });

  it("player receives the edition with its night order lists", () => {
    const { host, player } = roundTrip();
    expect(player.state.edition).toEqual(host.state.edition);
    expect(player.state.edition.firstNight).toEqual([
      "dusk",
      "customseer",
      "poisoner",
      "washerwoman",
      "dawn",
    ]);
  });

  it("player computes the same night order as the host", () => {
    const { host, player } = roundTrip();
    const ids = ["washerwoman", "poisoner", "imp", "customseer", "wanderer"];
    seatPlayers(
      host,
      ids.map((id) => host.state.roles.get(id)),
    );
    seatPlayers(
      player,
      ids.map((id) => player.state.roles.get(id)),
    );
    const summarize = (store) =>
      [...store.getters["players/nightOrder"].entries()]
        .map(([key, v]) => [key.role ? key.role.id : key.id, v])
        // npcs may be pushed in a different order on the player side
        .sort(([a], [b]) => a.localeCompare(b));
    expect(summarize(player)).toEqual(summarize(host));
  });

  // Bug: customRolesStripped only keeps keys of the base customRole object,
  // so a custom role's `jinxes` (and `special`, `flavor`) never reach players;
  // the ReferenceModal shows players no homebrew jinxes.
  it.fails("player receives custom role jinxes [known bug #40]", () => {
    const { host, player } = roundTrip();
    const hostJinxes = host.state.roles.get("customseer").jinxes;
    expect(hostJinxes.get("imp")).toBeTruthy();
    const playerJinxes = player.state.roles.get("customseer").jinxes;
    expect(playerJinxes).toBeInstanceOf(Map);
    expect([...playerJinxes]).toEqual([...hostJinxes]);
  });
});

describe("setBluff", () => {
  it("replaces a single bluff by index", () => {
    const store = createTestStore();
    const imp = store.state.roles.get("imp");
    store.commit("setBluff", { index: 1, role: imp });
    expect(store.state.bluffs).toEqual([{}, imp, {}]);
  });

  it("resets all bluffs without an index", () => {
    const store = createTestStore();
    store.commit("setBluff", { index: 0, role: store.state.roles.get("imp") });
    store.commit("setBluff");
    expect(store.state.bluffs).toEqual([{}, {}, {}]);
  });
});

describe("setNpcs", () => {
  const npc = (store, id) => store.state.otherNpcs.get(id);

  it("pushes a single npc object", () => {
    const store = createTestStore();
    store.commit("setNpcs", { npcs: npc(store, "djinn") });
    store.commit("setNpcs", { npcs: npc(store, "sentinel") });
    expect(npcIds(store)).toEqual(["djinn", "sentinel"]);
  });

  it("replaces the list with an array", () => {
    const store = createTestStore();
    store.commit("setNpcs", { npcs: npc(store, "djinn") });
    store.commit("setNpcs", { npcs: [npc(store, "angel")] });
    expect(npcIds(store)).toEqual(["angel"]);
  });

  it("removes by index", () => {
    const store = createTestStore();
    store.commit("setNpcs", {
      npcs: [npc(store, "angel"), npc(store, "djinn")],
    });
    store.commit("setNpcs", { index: 0 });
    expect(npcIds(store)).toEqual(["djinn"]);
  });

  it("clears with no payload or an empty object", () => {
    const store = createTestStore();
    store.commit("setNpcs", { npcs: [npc(store, "angel")] });
    store.commit("setNpcs", {});
    expect(store.state.npcs).toEqual([]);
    store.commit("setNpcs", { npcs: [npc(store, "angel")] });
    store.commit("setNpcs");
    expect(store.state.npcs).toEqual([]);
  });
});
