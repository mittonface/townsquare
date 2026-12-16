import { describe, it, expect, vi } from "vitest";
import { editionUrl, iconUrl, nightMarkerUrl } from "@/utils/assets";

describe("asset lookups", () => {
  it("resolves edition logos and night sheet markers", () => {
    expect(editionUrl("tb")).toMatch(/editions\/tb\.webp$/);
    expect(nightMarkerUrl("dusk")).toMatch(/dusk\.webp$/);
  });

  it("warns once, naming the file, when an image is missing", () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(() => {});
    expect(iconUrl("official/nope/missing.webp")).toBeUndefined();
    expect(iconUrl("official/nope/missing.webp")).toBeUndefined();
    expect(warn).toHaveBeenCalledTimes(1);
    expect(warn.mock.calls[0][0]).toContain("official/nope/missing.webp");
  });
});
