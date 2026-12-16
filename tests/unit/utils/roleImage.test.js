import { describe, it, expect } from "vitest";
import { getImage } from "@/utils/roleImage";

// The official and unofficial icon paths are covered through the Vuex getter
// in tests/unit/store/getImage.test.js (which delegates here); this covers the
// preferences argument.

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
