import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { icons } from "@/utils/icons";

const SRC = join(__dirname, "../../../src");

const files = (dir) =>
  readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const path = join(dir, entry.name);
    if (entry.isDirectory()) return files(path);
    return /\.(vue|ts|js)$/.test(entry.name) ? [path] : [];
  });

/**
 * Every icon name the app's source asks font-awesome-icon for, as
 * "prefix name": static `icon="x"`, the quoted names in a bound
 * `:icon="…"` (`['fab', 'x']` is a brand), `icon: "x"` (StatusBlock's
 * phases), `icon: ["fab", "x"]` (the cog menu's link rows) and the values of an `…ICONS = { … }` map (the panel tabs).
 */
function usedIcons() {
  const used = new Map(); // "fas x" -> first file using it
  const add = (prefix, name, file) => {
    const key = `${prefix} ${name}`;
    if (!used.has(key)) used.set(key, file.slice(SRC.length + 1));
  };
  for (const file of files(SRC)) {
    const text = readFileSync(file, "utf8");
    for (const [, name] of text.matchAll(/(?<![:\w-])icon="([a-z0-9-]+)"/g)) {
      add("fas", name, file);
    }
    for (const [, expr] of text.matchAll(/:icon="([^"]+)"/g)) {
      const prefix = /'fab'/.test(expr) ? "fab" : "fas";
      for (const [, name] of expr.matchAll(/'([a-z0-9-]+)'/g)) {
        if (name !== "fas" && name !== "fab") add(prefix, name, file);
      }
    }
    for (const [, name] of text.matchAll(/\bicon: "([a-z0-9-]+)"/g)) {
      add("fas", name, file);
    }
    for (const [, prefix, name] of text.matchAll(
      /\bicon: \["(fas|fab)", "([a-z0-9-]+)"\]/g,
    )) {
      add(prefix, name, file);
    }
    for (const [, body] of text.matchAll(/ICONS\b[^=]*=\s*{([^}]*)}/g)) {
      for (const [, name] of body.matchAll(/"([a-z0-9-]+)"/g)) {
        add("fas", name, file);
      }
    }
  }
  return used;
}

describe("Font Awesome icons (#165)", () => {
  const registered = new Set(icons.map((i) => `${i.prefix} ${i.iconName}`));

  it("finds the icons used in every way the source uses them", () => {
    const used = usedIcons();
    for (const key of [
      "fas gear", // icon="…"
      "fas square-check", // :icon="['fas', … ? 'square-check' : 'square']"
      "fab discord", // icon: ["fab", "discord"]
      "fas hourglass-half", // icon: "…"
      "fas mask", // LEFT_ICONS
      "fas down-left-and-up-right-to-center", // :icon="… ? … : …"
    ]) {
      expect(used.has(key), key).toBe(true);
    }
  });

  it("registers every icon the app uses", () => {
    const missing = [...usedIcons()]
      .filter(([key]) => !registered.has(key))
      .map(([key, file]) => `${key} (${file})`);
    expect(missing).toEqual([]);
  });

  it("registers only icons the app uses", () => {
    const used = usedIcons();
    expect([...registered].filter((key) => !used.has(key))).toEqual([]);
  });
});
