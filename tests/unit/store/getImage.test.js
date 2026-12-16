import { describe, it, expect } from "vitest";
import { existsSync } from "node:fs";
import { fileURLToPath } from "node:url";
import { createTestStore } from "../../helpers/store";

// getImage calls webpack's require() on an asset path. Under Vitest the
// module runner's require resolves the .webp file and returns its absolute
// path (and throws if the file is missing), so we assert on the path suffix.
// This also checks the selected icon actually exists in src/assets/icons.

const ICONS = "/src/assets/icons/";

// Icons are fetched from third-party repos (`npm run fetch-assets`) and are
// gitignored. CI fetches them; locally these tests skip until you do.
const hasIcons = existsSync(
  fileURLToPath(import.meta.url).replace(
    /tests\/unit\/store\/getImage\.test\.js$/,
    "src/assets/icons/official",
  ),
);

const setup = (grimoire = {}) => {
  const store = createTestStore();
  Object.assign(store.state.grimoire, grimoire);
  const official = (id) => store.getters.rolesJSONbyId.get(id);
  const image = (role, alignmentIndex = 0) =>
    store.getters.getImage(role, alignmentIndex);
  return { store, official, image };
};

const expectIcon = (path, suffix) => {
  expect(path.endsWith(ICONS + suffix)).toBe(true);
};

describe.skipIf(!hasIcons)("getImage (needs npm run fetch-assets)", () => {
  describe("official art", () => {
    it("uses the edition folder with good/evil suffix for townsfolk", () => {
      const { official, image } = setup();
      expectIcon(
        image(official("washerwoman"), 0),
        "official/tb/washerwoman_g.webp",
      );
      expectIcon(
        image(official("washerwoman"), 1),
        "official/tb/washerwoman_e.webp",
      );
    });

    it("flips the suffix for minions and demons", () => {
      const { official, image } = setup();
      expectIcon(image(official("imp"), 0), "official/tb/imp_e.webp");
      expectIcon(image(official("imp"), 1), "official/tb/imp_g.webp");
    });

    it("uses no suffix for unaligned travellers, _g/_e for aligned ones", () => {
      const { official, image } = setup();
      expectIcon(image(official("beggar"), 0), "official/tb/beggar.webp");
      expectIcon(image(official("beggar"), 1), "official/tb/beggar_g.webp");
      expectIcon(image(official("beggar"), 2), "official/tb/beggar_e.webp");
    });

    it("uses no suffix for fabled and loric", () => {
      const { official, image } = setup();
      expectIcon(image(official("djinn"), 1), "official/fabled/djinn.webp");
      expectIcon(
        image(official("bootlegger"), 0),
        "official/loric/bootlegger.webp",
      );
    });
  });

  describe("custom roles", () => {
    const custom = (store, role) => {
      store.commit("setCustomRoles", [
        { id: "x", name: "X", ability: "x", ...role },
      ]);
      const id = role.id || "x";
      return store.state.roles.get(id) || store.state.otherNpcs.get(id);
    };

    it("uses the generic team icon", () => {
      const { store, image } = setup();
      const role = custom(store, { team: "outsider" });
      expectIcon(image(role, 0), "official/generic/outsider_g.webp");
      expectIcon(image(role, 1), "official/generic/outsider_e.webp");
    });

    it("uses the generic traveller and fabled icons", () => {
      const { store, image } = setup();
      const traveller = custom(store, { team: "traveler" });
      expectIcon(image(traveller, 0), "official/generic/traveller.webp");
      expectIcon(image(traveller, 2), "official/generic/traveller_e.webp");
      const fable = custom(store, { id: "f", team: "fabled" });
      expectIcon(image(fable, 0), "official/generic/fabled.webp");
    });

    it("ignores a custom image unless the user opted in", () => {
      const { store, image } = setup();
      const role = custom(store, { team: "demon", image: "https://e.x/a.png" });
      expectIcon(image(role, 0), "official/generic/demon_e.webp");
    });

    it("uses the custom image when opted in", () => {
      const { store, image } = setup({ isImageOptIn: true });
      const role = custom(store, { team: "demon", image: "https://e.x/a.png" });
      expect(image(role, 0)).toBe("https://e.x/a.png");
    });

    it("picks the image for the alignment from an array, else the first", () => {
      const { store, image } = setup({ isImageOptIn: true });
      const role = custom(store, {
        team: "traveller",
        image: ["https://e.x/n.png", "https://e.x/g.png", "https://e.x/e.png"],
      });
      expect(image(role, 1)).toBe("https://e.x/g.png");
      expect(image(role, 2)).toBe("https://e.x/e.png");
      const single = custom(store, {
        id: "y",
        team: "townsfolk",
        image: ["https://e.x/only.png"],
      });
      expect(image(single, 1)).toBe("https://e.x/only.png");
    });
  });

  describe("unofficial art", () => {
    it("uses the unofficial folder without suffix for non-travellers", () => {
      const { official, image } = setup({ isArtUnofficial: true });
      expectIcon(
        image(official("washerwoman"), 0),
        "unofficial/washerwoman.webp",
      );
      expectIcon(image(official("imp"), 0), "unofficial/imp.webp");
    });

    it("uses the Alternate folder for a flipped alignment", () => {
      const { official, image } = setup({ isArtUnofficial: true });
      expectIcon(
        image(official("washerwoman"), 1),
        "unofficial/Alternate/washerwoman.webp",
      );
    });

    it("keeps the alignment suffix for travellers", () => {
      const { official, image } = setup({ isArtUnofficial: true });
      expectIcon(image(official("beggar"), 0), "unofficial/beggar.webp");
      expectIcon(
        image(official("beggar"), 1),
        "unofficial/Alternate/beggar_g.webp",
      );
      expectIcon(
        image(official("beggar"), 2),
        "unofficial/Alternate/beggar_e.webp",
      );
    });

    it("uses unofficial art for roles with imageAlt good/evil", () => {
      const { image } = setup();
      const role = { id: "thing", team: "townsfolk", imageAlt: "good" };
      expectIcon(image(role, 0), "unofficial/good.webp");
    });

    it("uses the generic name for custom roles", () => {
      const { store, image } = setup({ isArtUnofficial: true });
      store.commit("setCustomRoles", [
        { id: "x", name: "X", ability: "x", team: "townsfolk" },
      ]);
      expectIcon(
        image(store.state.roles.get("x"), 0),
        "unofficial/townsfolk.webp",
      );
      expectIcon(
        image(store.state.roles.get("x"), 1),
        "unofficial/Alternate/townsfolk.webp",
      );
    });
  });
});
