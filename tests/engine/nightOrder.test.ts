import { describe, it, expect } from "vitest";
import { createGame, view } from "../../engine/index.ts";
import type { GameState } from "../../engine/index.ts";
import { nightNumbers, nightOrder } from "../../engine/nightOrder.ts";
import { officialRole } from "../../engine/reference/index.ts";
import { SYSTEM, as, must, seatedGame } from "./fixtures.ts";

/** A game with one seat per role id (null = no role), s1, s2, ... */
function game(roles: (string | null)[], setup?: (s: GameState) => GameState) {
  let s = must(createGame(), SYSTEM, {
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "ST" },
  });
  if (setup) s = setup(s);
  roles.forEach((roleId, i) => {
    s = must(s, as("st"), { type: "addSeat" });
    const seat = s.public.seats[i];
    s = must(s, as("st"), { type: "assignRole", seat, roleId });
  });
  return s;
}

const addNpcs =
  (...ids: string[]) =>
  (s: GameState) =>
    ids.reduce(
      (state, roleId) => must(state, as("st"), { type: "addNpc", roleId }),
      s,
    );

/** { roleId: { first, other } } for characters in play, 0 if they don't wake. */
function numbers(state: GameState, ids?: string[]) {
  const all = nightNumbers(nightOrder(state));
  const wanted =
    ids ??
    [
      ...state.public.seats.map((s) => state.grimoire.roles[s]?.roleId),
      ...state.public.npcs,
    ].filter((id): id is string => !!id);
  return Object.fromEntries(
    wanted.map((id) => [id, all[id] ?? { first: 0, other: 0 }]),
  );
}

// Ported from tests/unit/store/nightOrder.test.js (players/nightOrder getter)
describe("night numbers", () => {
  describe("official edition (Trouble Brewing)", () => {
    it("orders characters by the edition's night lists, 0 if they don't wake", () => {
      const s = game(["washerwoman", "imp", "spy", "butler", "poisoner"]);
      expect(numbers(s)).toEqual({
        poisoner: { first: 1, other: 1 },
        spy: { first: 2, other: 2 },
        washerwoman: { first: 3, other: 0 },
        imp: { first: 0, other: 3 },
        butler: { first: 4, other: 4 },
      });
    });

    it("gives seats sharing a character the same number", () => {
      const s = game(["imp", "imp", "poisoner"]);
      const order = nightOrder(s);
      expect(order.other.find((e) => e.id === "imp")!.seats).toEqual([
        "s1",
        "s2",
      ]);
      expect(numbers(s)).toEqual({
        imp: { first: 0, other: 2 },
        poisoner: { first: 1, other: 1 },
      });
    });

    it("gives seats without a character no number", () => {
      expect(nightNumbers(nightOrder(game([null])))).toEqual({});
    });

    it("slots Travellers not on the script in right after dusk", () => {
      // barista (S&V) is on the global first night list but not on TB
      const s = game(["barista", "poisoner", "washerwoman"]);
      expect(numbers(s)).toEqual({
        barista: { first: 1, other: 1 },
        poisoner: { first: 2, other: 2 },
        washerwoman: { first: 3, other: 0 },
      });
    });

    it("gives an off-script Traveller no number on a night it doesn't wake", () => {
      expect(numbers(game(["harlot", "poisoner"]))).toEqual({
        harlot: { first: 0, other: 1 },
        poisoner: { first: 1, other: 2 },
      });
    });

    it("places Fabled/Loric at their listed position, or after dusk", () => {
      // angel: listed on TB's first night. tor (Loric): only on TB's other
      // night list, but wakes the first night globally -> dusk + 1.1.
      // sentinel never wakes.
      const s = game(
        ["poisoner", "washerwoman"],
        addNpcs("angel", "tor", "sentinel"),
      );
      expect(numbers(s)).toEqual({
        tor: { first: 1, other: 2 },
        angel: { first: 2, other: 0 },
        poisoner: { first: 3, other: 1 },
        washerwoman: { first: 4, other: 0 },
        sentinel: { first: 0, other: 0 },
      });
    });

    it("sorts an unlisted npc (dusk + 1.1) before an off-script Traveller (dusk + 1.2)", () => {
      const s = game(["barista", "poisoner"], addNpcs("tor"));
      expect(numbers(s).tor.first).toBe(1);
      expect(numbers(s).barista.first).toBe(2);
    });
  });

  describe("custom script with _meta night order", () => {
    const seer = {
      id: "seer",
      name: "Seer",
      team: "townsfolk",
      ability: "x",
      firstNight: 1,
      otherNight: 1,
    };
    const script =
      (meta: Record<string, unknown>, ...npcs: string[]) =>
      (s: GameState) =>
        addNpcs(...npcs)(
          must(s, as("st"), {
            type: "loadScript",
            roles: ["washerwoman", "poisoner", "imp", seer],
            meta: { name: "Custom", ...meta },
          }),
        );

    it("uses the _meta firstNight/otherNight lists (ids are cleaned)", () => {
      const s = game(
        ["poisoner", "seer", "imp", "washerwoman"],
        script({
          firstNight: ["Dusk", "Wash_erwoman", "Seer", "poisoner", "dawn"],
          otherNight: ["dusk", "imp", "seer", "dawn"],
        }),
      );
      expect(numbers(s)).toMatchObject({
        washerwoman: { first: 1, other: 0 },
        seer: { first: 2, other: 2 },
        poisoner: { first: 3, other: 0 },
        imp: { first: 0, other: 1 },
      });
    });

    it("falls back to each role's own night numbers without lists", () => {
      const s = game(["washerwoman", "seer"], script({}));
      // seer.firstNight = 1 beats washerwoman's global position
      expect(numbers(s, ["seer", "washerwoman"])).toEqual({
        seer: { first: 1, other: 1 },
        washerwoman: { first: 2, other: 0 },
      });
    });

    it("slots Travellers not on the script at dusk + 1.2", () => {
      const s = game(
        ["seer", "thief"],
        script({
          firstNight: ["dusk", "seer", "poisoner", "dawn"],
          otherNight: ["dusk", "seer", "dawn"],
        }),
      );
      expect(numbers(s, ["thief", "seer"])).toEqual({
        thief: { first: 1, other: 1 },
        seer: { first: 2, other: 2 },
      });
    });

    it("places npcs listed in _meta at their position, others after dusk", () => {
      const s = game(
        ["seer"],
        script(
          {
            firstNight: ["dusk", "seer", "angel", "dawn"],
            otherNight: ["dusk", "seer", "dawn"],
          },
          "angel",
          "toymaker",
        ),
      );
      expect(numbers(s, ["toymaker", "seer", "angel"])).toEqual({
        toymaker: { first: 1, other: 1 },
        seer: { first: 2, other: 2 },
        angel: { first: 3, other: 0 },
      });
    });

    // Regression for 2001b57 "Fix custom night order edge case"
    describe("only one of firstNight / otherNight given (2001b57)", () => {
      it("handles npcs with only a firstNight list", () => {
        const s = game(
          ["washerwoman"],
          script(
            { firstNight: ["dusk", "seer", "angel", "washerwoman", "dawn"] },
            "angel",
          ),
        );
        expect(numbers(s).angel.first).toBe(1);
        expect(numbers(s).washerwoman.first).toBe(2);
      });

      it("uses the firstNight list and global otherNight numbers for script roles", () => {
        const s = game(
          ["poisoner", "washerwoman", "imp", "thief"],
          script({ firstNight: ["dusk", "washerwoman", "poisoner", "dawn"] }),
        );
        expect(numbers(s)).toMatchObject({
          thief: { first: 1, other: 1 },
          washerwoman: { first: 2, other: 0 },
          poisoner: { first: 3, other: 2 },
          imp: { first: 0, other: 3 },
        });
      });

      it("gives off-script, non-Traveller roles no number on the unlisted night", () => {
        const s = game(
          ["monk", "poisoner"],
          script({ firstNight: ["dusk", "poisoner", "dawn"] }),
        );
        expect(numbers(s).monk).toEqual({ first: 0, other: 0 });
        expect(numbers(s).poisoner.other).toBe(1);
      });

      it("uses the otherNight list and global firstNight numbers when only otherNight is given", () => {
        const s = game(
          ["poisoner", "imp", "monk"],
          script({ otherNight: ["dusk", "imp", "poisoner", "dawn"] }),
        );
        expect(numbers(s)).toMatchObject({
          poisoner: { first: 1, other: 2 },
          imp: { first: 0, other: 1 },
          monk: { first: 0, other: 0 },
        });
      });
    });
  });
});

// Ported from NightOrderModal.vue: the full sheet, with dusk, dawn and info
describe("night order sheet", () => {
  const ids = (entries: { id: string }[]) => entries.map((e) => e.id);

  it("lists dusk, every acting script character and dawn, in order", () => {
    const { first, other } = nightOrder(game([]));
    expect(first[0]).toMatchObject({ id: "dusk", kind: "marker" });
    expect(first.at(-1)).toMatchObject({ id: "dawn", kind: "marker" });
    expect(ids(first)).toEqual(
      expect.arrayContaining(["poisoner", "washerwoman", "spy"]),
    );
    expect(ids(first)).not.toContain("imp"); // doesn't wake the first night
    expect(ids(other)).toContain("imp");
    const positions = first.map((e) => e.position);
    expect(positions).toEqual([...positions].sort((a, b) => a - b));
  });

  it("lists the script's Travellers only when someone has one", () => {
    const s = (roles: string[]) =>
      game(roles, (g) =>
        must(g, as("st"), {
          type: "loadScript",
          roles: ["poisoner", "thief"],
          meta: {},
        }),
      );
    expect(ids(nightOrder(s([])).first)).not.toContain("thief");
    expect(nightOrder(s(["thief"])).first).toContainEqual(
      expect.objectContaining({ id: "thief", seats: ["s1"] }),
    );
  });

  it("adds Minion and Demon info on the first night with 7 or more players", () => {
    const six = ["imp", "poisoner", "spy", "chef", "monk", "butler"];
    expect(ids(nightOrder(game(six)).first)).not.toContain("minioninfo");
    const { first, other } = nightOrder(game([...six, "empath"]));
    expect(first.find((e) => e.id === "minioninfo")).toMatchObject({
      kind: "marker",
      seats: ["s2", "s3"],
    });
    expect(first.find((e) => e.id === "demoninfo")!.seats).toEqual(["s1"]);
    expect(ids(other)).not.toContain("minioninfo");
  });

  it("uses a custom script's list for the markers", () => {
    const s = game([], (g) =>
      must(g, as("st"), {
        type: "loadScript",
        roles: ["poisoner"],
        meta: { firstNight: ["poisoner", "dusk"], otherNight: ["poisoner"] },
      }),
    );
    expect(ids(nightOrder(s).first)).toEqual(["poisoner", "dusk"]);
    expect(ids(nightOrder(s).other)).toEqual(["poisoner"]);
  });

  it("never changes the state or the reference data (#44)", () => {
    const s = game(["washerwoman", "poisoner", "beggar"], addNpcs("angel"));
    const before = structuredClone(s);
    const washerwoman = structuredClone(officialRole("washerwoman"));
    nightOrder(s);
    nightOrder(
      game(["washerwoman"], (g) =>
        must(g, as("st"), {
          type: "loadScript",
          roles: ["washerwoman", "poisoner"],
          meta: { firstNight: ["dusk", "washerwoman", "poisoner", "dawn"] },
        }),
      ),
    );
    expect(s).toEqual(before);
    expect(officialRole("washerwoman")).toEqual(washerwoman);
    expect(Object.isFrozen(officialRole("washerwoman"))).toBe(true);
  });
});

describe("night order from a view", () => {
  it("takes a storyteller's view as is, and a player's without characters", () => {
    const s = must(seatedGame(), as("st"), {
      type: "assignRole",
      seat: "s1",
      roleId: "imp",
    });
    expect(nightOrder(view(s, "st"))).toEqual(nightOrder(s));
    const imp = (order: ReturnType<typeof nightOrder>) =>
      order.other.find((e) => e.id === "imp")?.seats;
    expect(imp(nightOrder(s))).toEqual(["s1"]);
    expect(imp(nightOrder(view(s, "p1")))).toEqual([]);
  });
});
