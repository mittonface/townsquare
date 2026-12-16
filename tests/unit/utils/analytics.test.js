import { describe, it, expect, vi, afterEach } from "vitest";
import { track } from "@/utils/analytics";

describe("track", () => {
  afterEach(() => {
    delete window.gtag;
  });

  it("is a no-op when gtag is missing", () => {
    expect(() => track("x", { a: 1 })).not.toThrow();
  });

  it("forwards the event to gtag", () => {
    window.gtag = vi.fn();
    track("night_end", { duration: 5 });
    expect(window.gtag).toHaveBeenCalledWith("event", "night_end", {
      duration: 5,
    });
  });

  it("swallows errors thrown by gtag", () => {
    window.gtag = vi.fn(() => {
      throw new Error("blocked");
    });
    expect(() => track("x")).not.toThrow();
  });
});
