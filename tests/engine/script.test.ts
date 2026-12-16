import { describe, it, expect } from "vitest";
import { apply, createGame, view } from "../../engine/index.ts";
import type { GameState } from "../../engine/index.ts";
import { nightOrder } from "../../engine/nightOrder.ts";
import { edition, officialRole } from "../../engine/reference/index.ts";
import {
  isTraveller,
  otherTravellers,
  roleOf,
  type ScriptRoleInput,
} from "../../engine/scripts.ts";
import { as, must, seatedGame } from "./fixtures.ts";

const load = (
  roles: ScriptRoleInput[],
  meta: Record<string, unknown> = {},
  state: GameState = seatedGame(),
) => must(state, as("st"), { type: "loadScript", roles, meta });

const ids = (state: GameState) => [...state.public.script.roles].sort();
const npcs = (state: GameState) => [...state.public.npcs].sort();
const role = (state: GameState, id: string) => roleOf(state.public.script, id);

// Ported from tests/unit/store/edition.test.js (setEdition)
describe("setEdition", () => {
  it("defaults to Trouble Brewing", () => {
    const { script } = createGame().public;
    expect(script.edition.id).toBe("tb");
    expect(script.roles).toContain("washerwoman");
    expect(otherTravellers(script).map((r) => r.id)).not.toContain("beggar");
  });

  it("loads an official edition, its roles and the other Travellers", () => {
    const s = must(seatedGame(), as("st"), {
      type: "setEdition",
      editionId: "bmr",
    });
    const bmr = edition("bmr")!;
    expect(s.public.script.edition).toEqual(bmr);
    expect(s.public.script.edition.isOfficial).toBe(true);
    expect(ids(s)).toEqual([...bmr.roles!].sort());
    expect(s.public.script.customRoles).toEqual([]);
    const others = otherTravellers(s.public.script).map((r) => r.id);
    expect(others).toContain("beggar");
    expect(others).not.toContain("apprentice");
  });

  it("refuses an unknown edition", () => {
    const r = apply(seatedGame(), as("st"), {
      type: "setEdition",
      editionId: "custom",
    });
    expect(r.ok).toBe(false);
  });

  it("restarts night numbering and clears Fabled/Loric", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "setPhase", time: "night" });
    s = must(s, as("st"), { type: "addNpc", roleId: "sentinel" });
    s = must(s, as("st"), { type: "setEdition", editionId: "snv" });
    expect(s.public.phase.number).toBe(0);
    expect(s.public.npcs).toEqual([]);
  });

  it("replaces a custom script", () => {
    let s = load([{ id: "brew", name: "Brew", ability: "x", team: "demon" }]);
    s = must(s, as("st"), { type: "setEdition", editionId: "tb" });
    expect(s.public.script.customRoles).toEqual([]);
    expect(role(s, "brew")).toBeUndefined();
  });
});

// Ported from tests/unit/store/customRoles.test.js (setCustomRoles) and the
// _meta parts of edition.test.js. The customRolesStripped wire format and
// its numeric keys are not ported: the engine sends state as plain JSON.
describe("loadScript", () => {
  it("resolves official ids to the official role", () => {
    const s = load([{ id: "washerwoman" }, { id: "imp" }]);
    expect(ids(s)).toEqual(["imp", "washerwoman"]);
    expect(role(s, "washerwoman")).toBe(officialRole("washerwoman"));
    expect(role(s, "imp")!.isCustom).toBeUndefined();
    expect(s.public.script.customRoles).toEqual([]);
  });

  it("ignores a custom definition supplied for an official id", () => {
    const s = load([
      { id: "washerwoman", name: "Fake", ability: "Fake", team: "demon" },
    ]);
    expect(role(s, "washerwoman")!.name).toBe("Washerwoman");
    expect(role(s, "washerwoman")!.team).toBe("townsfolk");
    expect(s.public.script.customRoles).toEqual([]);
  });

  it("cleans ids before resolving them", () => {
    const s = load([{ id: "Fortune_Teller" }, { id: "Scarlet Woman" }]);
    expect(ids(s)).toEqual(["fortuneteller", "scarletwoman"]);
  });

  it("accepts bare string ids", () => {
    expect(ids(load(["washerwoman", "imp"]))).toEqual(["imp", "washerwoman"]);
  });

  it("fills custom roles with defaults and a generic icon", () => {
    const s = load([
      { id: "Home_Brew", name: "Home Brew", ability: "Brews.", team: "minion" },
    ]);
    expect(s.public.script.customRoles).toEqual([
      {
        id: "homebrew",
        name: "Home Brew",
        ability: "Brews.",
        team: "minion",
        edition: "custom",
        isCustom: true,
        image: "",
        imageAlt: "minion",
        firstNight: 0,
        firstNightReminder: "",
        otherNight: 0,
        otherNightReminder: "",
        reminders: [],
        remindersGlobal: [],
        setup: false,
      },
    ]);
  });

  it("renames the traveler team to traveller", () => {
    const s = load([
      { id: "wanderer", name: "Wanderer", ability: "x", team: "traveler" },
    ]);
    expect(role(s, "wanderer")!.team).toBe("traveller");
    expect(role(s, "wanderer")!.imageAlt).toBe("traveller");
    expect(isTraveller(s.public.script, "wanderer")).toBe(true);
  });

  it("filters out roles that are unknown and incomplete", () => {
    const s = load([
      { id: "washerwoman" },
      { id: "nothing" },
      { id: "noname", ability: "x", team: "townsfolk" },
      { id: "noability", name: "x", team: "townsfolk" },
      { id: "noteam", name: "x", ability: "x", team: "" },
      { id: "badteam", name: "x", ability: "x", team: "wizard" },
      42 as unknown as string,
      { name: "no id" } as unknown as string,
    ]);
    expect(ids(s)).toEqual(["washerwoman"]);
  });

  it("refuses a script with no valid characters, or malformed input", () => {
    const st = as("st");
    for (const command of [
      { type: "loadScript", roles: [], meta: {} },
      { type: "loadScript", roles: [{ id: "nothing" }], meta: {} },
      { type: "loadScript", roles: "imp", meta: {} },
      { type: "loadScript", roles: ["imp"], meta: null },
    ]) {
      // deliberately malformed: the command may come from the network
      expect(apply(seatedGame(), st, command as never).ok).toBe(false);
    }
  });

  it("takes the absolute value of negative night numbers", () => {
    const s = load([
      {
        id: "neg",
        name: "Neg",
        ability: "x",
        team: "townsfolk",
        firstNight: -3,
        otherNight: -4.5,
      },
    ]);
    expect(role(s, "neg")).toMatchObject({ firstNight: 3, otherNight: 4.5 });
  });

  it("sorts roles by team, Travellers first and Demons last", () => {
    const s = load(["imp", "washerwoman", "poisoner", "butler", "beggar"]);
    expect(s.public.script.roles.map((id) => role(s, id)!.team)).toEqual([
      "traveller",
      "townsfolk",
      "outsider",
      "minion",
      "demon",
    ]);
  });

  it("keeps custom jinxes as plain data, and special and flavor", () => {
    const special = [{ name: "grimoire", type: "signal", value: "bluff" }];
    const s = load([
      "imp",
      {
        id: "jinxed",
        name: "Jinxed",
        ability: "x",
        team: "townsfolk",
        jinxes: [{ id: "Imp", reason: "Because." }],
        special,
        flavor: "Unlucky.",
      },
    ]);
    const jinxed = role(s, "jinxed")!;
    expect(jinxed.jinxes).toEqual([{ id: "imp", reason: "Because." }]);
    expect(jinxed.special).toEqual(special);
    expect(jinxed.flavor).toBe("Unlucky.");
    // plain JSON: survives a round trip unchanged
    expect(JSON.parse(JSON.stringify(s.public.script))).toEqual(
      s.public.script,
    );
  });

  it("replaces a previously loaded custom role with the new definition", () => {
    const brew = (ability: string) => ({
      id: "brew",
      name: "Brew",
      ability,
      team: "townsfolk",
    });
    let s = load([brew("Old ability.")]);
    s = load([brew("New ability.")], {}, s);
    expect(role(s, "brew")!.ability).toBe("New ability.");
    expect(s.public.script.customRoles).toHaveLength(1);
  });

  it("stores the cleaned meta as a custom edition", () => {
    const s = load(["imp"], {
      id: "_meta",
      name: "Mine",
      author: "Me",
      firstNight: ["Dusk", "Wash_erwoman", 7, "dawn"],
      otherNight: ["dusk", "Imp"],
      unknown: "dropped",
    });
    expect(s.public.script.edition).toEqual({
      id: "custom",
      name: "Mine",
      author: "Me",
      firstNight: ["dusk", "washerwoman", "dawn"],
      otherNight: ["dusk", "imp"],
    });
  });

  it("restarts night numbering", () => {
    let s = must(seatedGame(), as("st"), { type: "setPhase", time: "night" });
    s = load(["imp"], {}, s);
    expect(s.public.phase.number).toBe(0);
  });

  describe("Fabled and Loric", () => {
    it("puts the script's Fabled and Loric in play, not on the script", () => {
      const s = load([
        "washerwoman",
        "sentinel",
        "hindu",
        { id: "myfable", name: "My Fable", ability: "x", team: "fabled" },
      ]);
      expect(ids(s)).toEqual(["washerwoman"]);
      expect(role(s, "myfable")!.name).toBe("My Fable");
      // bootlegger because myfable is a custom role
      expect(npcs(s)).toEqual(["bootlegger", "hindu", "myfable", "sentinel"]);
    });

    it("replaces the Fabled/Loric in play on every load", () => {
      let s = load(["sentinel"]);
      s = must(s, as("st"), { type: "addNpc", roleId: "angel" });
      s = load(["sentinel"], {}, s);
      expect(npcs(s)).toEqual(["sentinel"]);
    });

    it("adds neither djinn nor bootlegger for an official script without jinxes", () => {
      expect(load(["washerwoman", "imp"]).public.npcs).toEqual([]);
    });

    it("adds the djinn when two script roles have an official jinx", () => {
      expect(npcs(load(["spy", "damsel"]))).toEqual(["djinn"]);
    });

    it("doesn't add the djinn for only one side of a jinx", () => {
      expect(npcs(load(["spy", "washerwoman"]))).toEqual([]);
    });

    it("adds the djinn for a custom role's own jinxes", () => {
      const s = load([
        "imp",
        {
          id: "jinxed",
          name: "Jinxed",
          ability: "x",
          team: "townsfolk",
          jinxes: [{ id: "imp", reason: "Because." }],
        },
      ]);
      expect(npcs(s)).toEqual(["bootlegger", "djinn"]);
    });

    it("doesn't add the djinn twice when it's on the script", () => {
      expect(npcs(load(["spy", "damsel", "djinn"]))).toEqual(["djinn"]);
    });

    it("adds the bootlegger for any custom role", () => {
      const s = load([
        "washerwoman",
        { id: "x", name: "X", ability: "x", team: "outsider" },
      ]);
      expect(npcs(s)).toEqual(["bootlegger"]);
    });

    it("adds the bootlegger when the meta has homebrew rules", () => {
      expect(npcs(load(["imp"], { bootlegger: ["A rule"] }))).toEqual([
        "bootlegger",
      ]);
      expect(npcs(load(["imp"], { bootlegger: [] }))).toEqual([]);
    });
  });

  it("limits the other Travellers to official ones not on the script", () => {
    const s = load(["washerwoman", "beggar"]);
    const others = otherTravellers(s.public.script);
    expect(others.map((r) => r.id)).not.toContain("beggar");
    expect(others.map((r) => r.id)).toEqual(
      expect.arrayContaining(["gunslinger", "harlot"]),
    );
    expect(others.every((r) => r.team === "traveller")).toBe(true);
  });
});

describe("addNpc / removeNpc", () => {
  it("adds official Fabled and Loric once, and removes them", () => {
    let s = seatedGame();
    s = must(s, as("st"), { type: "addNpc", roleId: "djinn" });
    s = must(s, as("st"), { type: "addNpc", roleId: "hindu" });
    expect(s.public.npcs).toEqual(["djinn", "hindu"]);
    expect(apply(s, as("st"), { type: "addNpc", roleId: "djinn" }).ok).toBe(
      false,
    );
    s = must(s, as("st"), { type: "removeNpc", roleId: "djinn" });
    expect(s.public.npcs).toEqual(["hindu"]);
    expect(apply(s, as("st"), { type: "removeNpc", roleId: "djinn" }).ok).toBe(
      false,
    );
  });

  it("adds the script's custom Fabled, but nothing that isn't Fabled/Loric", () => {
    let s = load([
      "imp",
      { id: "myfable", name: "My Fable", ability: "x", team: "fabled" },
    ]);
    s = must(s, as("st"), { type: "removeNpc", roleId: "myfable" });
    s = must(s, as("st"), { type: "addNpc", roleId: "myfable" });
    expect(s.public.npcs).toContain("myfable");
    for (const roleId of ["imp", "nothing"]) {
      expect(apply(s, as("st"), { type: "addNpc", roleId }).ok).toBe(false);
    }
  });
});

describe("Travellers are public", () => {
  const assign = (s: GameState, roleId: string | null) =>
    must(s, as("st"), { type: "assignRole", seat: "s1", roleId });

  it("shows an official Traveller on the seat, and clears it", () => {
    let s = assign(seatedGame(), "beggar");
    expect(s.public.seatsById.s1.travellerRole).toBe("beggar");
    s = assign(s, "imp");
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
    s = assign(assign(s, "gunslinger"), null);
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
  });

  it("shows a custom Traveller from the script", () => {
    let s = load([
      "imp",
      { id: "wanderer", name: "Wanderer", ability: "x", team: "traveler" },
    ]);
    s = assign(s, "wanderer");
    expect(s.public.seatsById.s1.travellerRole).toBe("wanderer");
    // a new script where it's no longer a Traveller hides it again
    s = load(["imp"], {}, s);
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
  });

  it("never shows a non-Traveller's role", () => {
    const s = assign(seatedGame(), "GRIM-secret");
    expect(s.public.seatsById.s1.travellerRole).toBeNull();
  });
});

// Ported from tests/unit/store/browserCompat.test.js (#39). Iterator helpers
// (iterator.some(), .map(), ...) only exist in Chrome 122+, Firefox 131+ and
// Safari 18.4+. Node has them, so remove them to behave like an older browser.
describe("browser compatibility", () => {
  const IteratorProto = Object.getPrototypeOf(
    Object.getPrototypeOf([].values()),
  ) as Record<string, unknown>;
  const helpers = [
    "some",
    "every",
    "map",
    "filter",
    "find",
    "forEach",
    "reduce",
  ];
  // keep the original descriptors (non-enumerable) so restoring is exact
  const saved = Object.fromEntries(
    helpers.map((h) => [h, Object.getOwnPropertyDescriptor(IteratorProto, h)]),
  );

  it("loads a jinxed script and shows it without Iterator helpers (#39)", () => {
    for (const h of helpers) delete IteratorProto[h];
    try {
      const s = load([
        "spy",
        "damsel",
        { id: "brew", name: "Brew", ability: "x", team: "townsfolk" },
      ]);
      expect(npcs(s)).toEqual(["bootlegger", "djinn"]);
      expect(() => view(s, "st")).not.toThrow();
      expect(() => nightOrder(s)).not.toThrow();
    } finally {
      for (const h of helpers) {
        if (saved[h]) Object.defineProperty(IteratorProto, h, saved[h]);
      }
    }
    for (const h of helpers) {
      if (saved[h]) {
        expect(Object.getOwnPropertyDescriptor(IteratorProto, h)).toEqual(
          saved[h],
        );
      }
    }
  });
});
