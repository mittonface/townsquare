import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { officialRole } from "../../../engine/reference/index.ts";
import { roleOf } from "../../../engine/scripts.ts";
import { getImage } from "@/utils/roleImage";
import { as, must, seatedGame } from "../../engine/fixtures.ts";

const custom = {
  id: "x",
  team: "townsfolk",
  edition: "custom",
  image: ["https://example.com/good.png", "https://example.com/evil.png"],
  imageAlt: "townsfolk",
};

describe("getImage", () => {
  it("uses custom artwork only with the image opt-in", () => {
    expect(getImage(custom, 0, { isImageOptIn: true })).toBe(
      "https://example.com/good.png",
    );
    expect(getImage(custom, 1, { isImageOptIn: true })).toBe(
      "https://example.com/evil.png",
    );
    // an index past the list falls back to the first image
    expect(getImage(custom, 2, { isImageOptIn: true })).toBe(
      "https://example.com/good.png",
    );
    expect(getImage(custom, 0, { isImageOptIn: false })).not.toBe(
      "https://example.com/good.png",
    );
  });

  it("defaults to no preferences", () => {
    expect(getImage({ ...custom, image: "https://e.com/a.png" })).not.toBe(
      "https://e.com/a.png",
    );
  });
});

// Ported from tests/unit/store/getImage.test.js (the old Vuex getter).
//
// getImage looks the icon up in an import.meta.glob of src/assets/icons. Under
// Vitest the URL is the file's dev path (/src/assets/icons/...), so we assert
// on the path suffix. A missing icon returns undefined and fails the
// assertion, so this also checks the selected icon exists.
const ICONS = "/src/assets/icons/";

// Icons are fetched from third-party repos (`npm run fetch-assets`) and are
// gitignored. CI fetches them; locally these tests skip until you do.
const hasIcons = existsSync(
  fileURLToPath(import.meta.url).replace(
    /tests\/unit\/utils\/roleImage\.test\.js$/,
    "src/assets/icons/official",
  ),
);

const official = (id) => officialRole(id);

/** A custom role as the engine stores it after loadScript. */
const customRole = (role) => {
  const state = must(seatedGame(), as("st"), {
    type: "loadScript",
    roles: [{ id: "x", name: "X", ability: "x", ...role }],
    meta: {},
  });
  return roleOf(state.public.script, role.id || "x");
};

const expectIcon = (path, suffix) => {
  expect(path.endsWith(ICONS + suffix)).toBe(true);
};

describe.skipIf(!hasIcons)(
  "getImage icons (needs npm run fetch-assets)",
  () => {
    describe("official art", () => {
      it("uses the edition folder with good/evil suffix for townsfolk", () => {
        expectIcon(
          getImage(official("washerwoman"), 0),
          "official/tb/washerwoman_g.webp",
        );
        expectIcon(
          getImage(official("washerwoman"), 1),
          "official/tb/washerwoman_e.webp",
        );
      });

      it("flips the suffix for minions and demons", () => {
        expectIcon(getImage(official("imp"), 0), "official/tb/imp_e.webp");
        expectIcon(getImage(official("imp"), 1), "official/tb/imp_g.webp");
      });

      it("uses no suffix for unaligned travellers, _g/_e for aligned ones", () => {
        expectIcon(getImage(official("beggar"), 0), "official/tb/beggar.webp");
        expectIcon(
          getImage(official("beggar"), 1),
          "official/tb/beggar_g.webp",
        );
        expectIcon(
          getImage(official("beggar"), 2),
          "official/tb/beggar_e.webp",
        );
      });

      it("uses no suffix for fabled and loric", () => {
        expectIcon(
          getImage(official("djinn"), 1),
          "official/fabled/djinn.webp",
        );
        expectIcon(
          getImage(official("bootlegger"), 0),
          "official/loric/bootlegger.webp",
        );
      });
    });

    describe("custom roles", () => {
      it("uses the generic team icon", () => {
        const role = customRole({ team: "outsider" });
        expectIcon(getImage(role, 0), "official/generic/outsider_g.webp");
        expectIcon(getImage(role, 1), "official/generic/outsider_e.webp");
      });

      it("uses the generic traveller and fabled icons", () => {
        const traveller = customRole({ team: "traveler" });
        expectIcon(getImage(traveller, 0), "official/generic/traveller.webp");
        expectIcon(getImage(traveller, 2), "official/generic/traveller_e.webp");
        const fable = customRole({ id: "f", team: "fabled" });
        expectIcon(getImage(fable, 0), "official/generic/fabled.webp");
      });

      it("ignores a custom image unless the user opted in", () => {
        const role = customRole({ team: "demon", image: "https://e.x/a.png" });
        expectIcon(getImage(role, 0), "official/generic/demon_e.webp");
      });

      it("uses the custom image when opted in", () => {
        const role = customRole({ team: "demon", image: "https://e.x/a.png" });
        expect(getImage(role, 0, { isImageOptIn: true })).toBe(
          "https://e.x/a.png",
        );
      });

      it("picks the image for the alignment from an array, else the first", () => {
        const prefs = { isImageOptIn: true };
        const role = customRole({
          team: "traveller",
          image: [
            "https://e.x/n.png",
            "https://e.x/g.png",
            "https://e.x/e.png",
          ],
        });
        expect(getImage(role, 1, prefs)).toBe("https://e.x/g.png");
        expect(getImage(role, 2, prefs)).toBe("https://e.x/e.png");
        const single = customRole({
          id: "y",
          team: "townsfolk",
          image: ["https://e.x/only.png"],
        });
        expect(getImage(single, 1, prefs)).toBe("https://e.x/only.png");
      });
    });

    describe("unofficial art", () => {
      const prefs = { isArtUnofficial: true };

      it("uses the unofficial folder without suffix for non-travellers", () => {
        expectIcon(
          getImage(official("washerwoman"), 0, prefs),
          "unofficial/washerwoman.webp",
        );
        expectIcon(getImage(official("imp"), 0, prefs), "unofficial/imp.webp");
      });

      it("uses the Alternate folder for a flipped alignment", () => {
        expectIcon(
          getImage(official("washerwoman"), 1, prefs),
          "unofficial/Alternate/washerwoman.webp",
        );
      });

      it("keeps the alignment suffix for travellers", () => {
        expectIcon(
          getImage(official("beggar"), 0, prefs),
          "unofficial/beggar.webp",
        );
        expectIcon(
          getImage(official("beggar"), 1, prefs),
          "unofficial/Alternate/beggar_g.webp",
        );
        expectIcon(
          getImage(official("beggar"), 2, prefs),
          "unofficial/Alternate/beggar_e.webp",
        );
      });

      it("uses unofficial art for roles with imageAlt good/evil", () => {
        const role = { id: "thing", team: "townsfolk", imageAlt: "good" };
        expectIcon(getImage(role, 0), "unofficial/good.webp");
      });

      it("uses the generic name for custom roles", () => {
        const role = customRole({ team: "townsfolk" });
        expectIcon(getImage(role, 0, prefs), "unofficial/townsfolk.webp");
        expectIcon(
          getImage(role, 1, prefs),
          "unofficial/Alternate/townsfolk.webp",
        );
      });
    });
  },
);
