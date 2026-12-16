import { describe, it, expect } from "vitest";
import fs from "node:fs";
import path from "node:path";
import roles from "../../engine/reference/roles.json";
import editions from "../../engine/reference/editions.json";
import nightsheet from "../../engine/reference/nightsheet.json";
import jinxes from "../../engine/reference/jinxes.json";
import counts from "../../src/counts.json";
import customs from "../../src/customs.json";

const clean = (id) => id.toLocaleLowerCase().replace(/[^a-z0-9]/g, "");
const TEAMS = [
  "townsfolk",
  "outsider",
  "minion",
  "demon",
  "traveller",
  "fabled",
  "loric",
];
const NIGHT_MARKERS = ["dusk", "dawn", "minioninfo", "demoninfo"];
const roleIds = new Set(roles.map((r) => r.id));
const iconsDir = path.resolve(__dirname, "../../src/assets/icons");

describe("roles.json", () => {
  it("is a non-empty array", () => {
    expect(Array.isArray(roles)).toBe(true);
    expect(roles.length).toBeGreaterThan(0);
  });

  it("has unique ids", () => {
    const seen = new Set();
    const dupes = roles
      .map((r) => r.id)
      .filter((id) => seen.has(id) || !seen.add(id));
    expect(dupes).toEqual([]);
  });

  it("has ids already in clean() form", () => {
    expect(roles.filter((r) => r.id !== clean(r.id)).map((r) => r.id)).toEqual(
      [],
    );
    expect(roles.filter((r) => !r.id).length).toBe(0);
  });

  it("uses only valid teams", () => {
    expect(
      roles.filter((r) => !TEAMS.includes(r.team)).map((r) => r.id),
    ).toEqual([]);
  });

  it("has required fields with correct types", () => {
    const bad = roles.filter(
      (r) =>
        typeof r.id !== "string" ||
        typeof r.name !== "string" ||
        !r.name ||
        typeof r.team !== "string" ||
        typeof r.edition !== "string" ||
        !r.edition ||
        typeof r.ability !== "string" ||
        !Array.isArray(r.reminders) ||
        r.reminders.some((x) => typeof x !== "string") ||
        typeof r.setup !== "boolean",
    );
    expect(bad.map((r) => r.id)).toEqual([]);
  });

  it("has string night reminders where present", () => {
    const bad = roles.filter(
      (r) =>
        ("firstNightReminder" in r &&
          typeof r.firstNightReminder !== "string") ||
        ("otherNightReminder" in r && typeof r.otherNightReminder !== "string"),
    );
    expect(bad.map((r) => r.id)).toEqual([]);
  });

  it("has array-typed optional list fields", () => {
    const bad = roles.filter(
      (r) =>
        ("special" in r && !Array.isArray(r.special)) ||
        ("remindersGlobal" in r && !Array.isArray(r.remindersGlobal)),
    );
    expect(bad.map((r) => r.id)).toEqual([]);
  });

  it("has an edition for every role", () => {
    const known = new Set([
      ...editions.map((e) => e.id),
      "carousel",
      "fabled",
      "loric",
    ]);
    expect(roles.filter((r) => !known.has(r.edition)).map((r) => r.id)).toEqual(
      [],
    );
  });
});

describe("editions.json", () => {
  it("has unique ids and names", () => {
    expect(new Set(editions.map((e) => e.id)).size).toBe(editions.length);
    expect(new Set(editions.map((e) => e.name)).size).toBe(editions.length);
  });

  it("has required fields", () => {
    const bad = editions.filter(
      (e) =>
        typeof e.id !== "string" ||
        typeof e.name !== "string" ||
        !Array.isArray(e.roles) ||
        e.roles.length === 0 ||
        typeof e.isOfficial !== "boolean",
    );
    expect(bad.map((e) => e.id)).toEqual([]);
  });

  it("only lists roles that exist in roles.json", () => {
    const missing = editions.flatMap((e) =>
      e.roles.filter((id) => !roleIds.has(id)).map((id) => `${e.id}:${id}`),
    );
    expect(missing).toEqual([]);
  });

  it("has no duplicate roles within an edition", () => {
    const dupes = editions.filter(
      (e) => new Set(e.roles).size !== e.roles.length,
    );
    expect(dupes.map((e) => e.id)).toEqual([]);
  });

  it("has firstNight/otherNight arrays of known roles or markers", () => {
    for (const e of editions) {
      for (const key of ["firstNight", "otherNight"]) {
        expect(Array.isArray(e[key]), `${e.id}.${key}`).toBe(true);
        const bad = e[key].filter(
          (id) => !roleIds.has(id) && !NIGHT_MARKERS.includes(id),
        );
        expect(bad, `${e.id}.${key}`).toEqual([]);
      }
    }
  });

  it("works with the getRolesByEdition sort (every role has a team)", () => {
    for (const e of editions) {
      for (const id of e.roles) {
        expect(typeof roles.find((r) => r.id === id).team).toBe("string");
      }
    }
  });
});

describe("nightsheet.json", () => {
  for (const key of ["firstNight", "otherNight"]) {
    describe(key, () => {
      const list = nightsheet[key];
      it("is a non-empty array of strings", () => {
        expect(Array.isArray(list)).toBe(true);
        expect(list.length).toBeGreaterThan(0);
        expect(list.every((x) => typeof x === "string")).toBe(true);
      });
      it("has ids in clean() form", () => {
        expect(list.filter((id) => id !== clean(id))).toEqual([]);
      });
      it("only references known roles or allowlisted markers", () => {
        expect(
          list.filter((id) => !roleIds.has(id) && !NIGHT_MARKERS.includes(id)),
        ).toEqual([]);
      });
      it("has no duplicates", () => {
        expect(new Set(list).size).toBe(list.length);
      });
      it("starts with dusk and contains dawn", () => {
        expect(list[0]).toBe("dusk");
        expect(list).toContain("dawn");
      });
    });
  }
});

describe("jinxes.json", () => {
  it("has well-formed entries", () => {
    const bad = jinxes.filter(
      (j) =>
        typeof j.id !== "string" ||
        !Array.isArray(j.jinx) ||
        j.jinx.some(
          (x) =>
            typeof x.id !== "string" ||
            typeof x.reason !== "string" ||
            !x.reason,
        ),
    );
    expect(bad.map((j) => j.id)).toEqual([]);
  });

  it("references real roles on both sides, in clean form", () => {
    const bad = [];
    for (const j of jinxes) {
      if (!roleIds.has(j.id)) bad.push(j.id);
      for (const x of j.jinx)
        if (!roleIds.has(x.id)) bad.push(`${j.id}>${x.id}`);
    }
    expect(bad).toEqual([]);
    expect(jinxes.filter((j) => j.id !== clean(j.id)).length).toBe(0);
  });

  it("has unique top-level ids", () => {
    expect(new Set(jinxes.map((j) => j.id)).size).toBe(jinxes.length);
  });

  it("does not jinx a role with itself", () => {
    expect(
      jinxes.filter((j) => j.jinx.some((x) => x.id === j.id)).map((j) => j.id),
    ).toEqual([]);
  });
});

describe("counts.json", () => {
  it("has entries for 5 to 15 players", () => {
    expect(counts.length).toBe(11);
  });

  it("has numeric non-negative team counts", () => {
    for (const c of counts) {
      for (const t of ["townsfolk", "outsider", "minion", "demon"]) {
        expect(Number.isInteger(c[t]) && c[t] >= 0, t).toBe(true);
      }
    }
  });

  it("sums to the player count, with exactly one demon", () => {
    counts.forEach((c, i) => {
      expect(c.townsfolk + c.outsider + c.minion + c.demon).toBe(i + 5);
      expect(c.demon).toBe(1);
    });
  });
});

describe("customs.json", () => {
  it("only references known role ids in its scripts", () => {
    const bad = [];
    for (const [group, scripts] of Object.entries(customs)) {
      scripts.forEach((script, i) =>
        script.forEach((item) => {
          if (typeof item === "string" && !roleIds.has(clean(item)))
            bad.push(`${group}[${i}]:${item}`);
        }),
      );
    }
    expect(bad).toEqual([]);
  });

  it("starts each script with a _meta entry", () => {
    for (const scripts of Object.values(customs)) {
      for (const script of scripts) {
        expect(script[0].id).toBe("_meta");
        expect(typeof script[0].name).toBe("string");
      }
    }
  });
});

describe("icons", () => {
  // mirrors the official-art path scheme of getImage in createStore.js
  const suffixes = (team) =>
    ["fabled", "loric"].includes(team)
      ? [""]
      : team === "traveller"
        ? ["", "_g", "_e"]
        : ["_g", "_e"];

  it.skipIf(!fs.existsSync(iconsDir))(
    "has official icons for every official role",
    () => {
      const missing = [];
      for (const r of roles) {
        const dir = path.join(iconsDir, "official", r.edition);
        const found = suffixes(r.team).some((s) =>
          fs.existsSync(path.join(dir, r.id + s + ".webp")),
        );
        if (!found) missing.push(`${r.edition}/${r.id}`);
      }
      expect(missing).toEqual([]);
    },
  );

  it.skipIf(!fs.existsSync(iconsDir))(
    "has both alignments for good/evil official roles",
    () => {
      const missing = [];
      for (const r of roles) {
        if (!["townsfolk", "outsider", "minion", "demon"].includes(r.team))
          continue;
        for (const s of ["_g", "_e"]) {
          if (
            !fs.existsSync(
              path.join(iconsDir, "official", r.edition, r.id + s + ".webp"),
            )
          )
            missing.push(`${r.edition}/${r.id}${s}`);
        }
      }
      expect(missing).toEqual([]);
    },
  );
});
