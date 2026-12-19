// The page's one AudioContext for remote voices (#306,
// src/game/voice/audioContext.ts): created once, reused by every room, and
// resumed by any gesture while suspended.
import { afterEach, describe, expect, it, vi } from "vitest";

class FakeContext {
  static made = 0;
  state: string = "suspended";
  resume = vi.fn(async () => {
    this.state = "running";
  });
  constructor() {
    FakeContext.made++;
  }
}

async function load() {
  vi.resetModules();
  return import("@/game/voice/audioContext");
}

afterEach(() => {
  vi.unstubAllGlobals();
  FakeContext.made = 0;
});

describe("the shared audio context", () => {
  it("is null where web audio is missing (voice plays through elements)", async () => {
    vi.stubGlobal("AudioContext", undefined);
    const { sharedAudioContext, hasSharedAudioContext } = await load();
    expect(sharedAudioContext()).toBeNull();
    expect(hasSharedAudioContext()).toBe(false);
  });

  it("is made once, on first use, and then reused", async () => {
    vi.stubGlobal("AudioContext", FakeContext);
    const { sharedAudioContext, hasSharedAudioContext } = await load();
    expect(hasSharedAudioContext()).toBe(false);
    const first = sharedAudioContext();
    expect(first).toBeInstanceOf(FakeContext);
    expect(sharedAudioContext()).toBe(first);
    expect(FakeContext.made).toBe(1);
    expect(hasSharedAudioContext()).toBe(true);
  });

  it("is resumed by a click or key while it isn't running", async () => {
    vi.stubGlobal("AudioContext", FakeContext);
    const { sharedAudioContext } = await load();
    const ctx = sharedAudioContext() as unknown as FakeContext;
    window.dispatchEvent(new KeyboardEvent("keydown", { key: "a" }));
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    await Promise.resolve();
    // running: nothing to do
    window.dispatchEvent(new Event("click"));
    expect(ctx.resume).toHaveBeenCalledTimes(1);
    // suspended again (iOS in the background): the next tap resumes it
    ctx.state = "suspended";
    window.dispatchEvent(new Event("touchend"));
    expect(ctx.resume).toHaveBeenCalledTimes(2);
  });
});
