// Per-person voice volumes (#306, src/game/voice/volumes.ts): kept in
// localStorage per viewer account, then per target; never anywhere else.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ref } from "vue";
import { createPinia, setActivePinia } from "pinia";
import {
  VOLUME,
  VOLUMES_KEY,
  clampVolume,
  createVoiceVolumes,
  resetVoiceVolumes,
  useVoiceVolumes,
} from "@/game/voice/volumes";
import { useAccountStore } from "@/stores/account";

/** A Storage in memory. */
function memoryStorage(): Storage {
  const data = new Map<string, string>();
  return {
    get length() {
      return data.size;
    },
    clear: () => data.clear(),
    getItem: (k) => data.get(k) ?? null,
    key: (i) => [...data.keys()][i] ?? null,
    removeItem: (k) => void data.delete(k),
    setItem: (k, v) => void data.set(k, String(v)),
  };
}

let storage: Storage;
const viewer = ref<string | null>("alice");
const make = () =>
  createVoiceVolumes(
    () => viewer.value,
    () => storage,
  );

beforeEach(() => {
  storage = memoryStorage();
  viewer.value = "alice";
});
afterEach(() => {
  vi.restoreAllMocks();
  resetVoiceVolumes();
});

describe("clampVolume", () => {
  it("keeps integers in 0..200 and reads nonsense as 100", () => {
    expect(clampVolume(150)).toBe(150);
    expect(clampVolume(33.6)).toBe(34);
    expect(clampVolume(-5)).toBe(0);
    expect(clampVolume(999)).toBe(200);
    expect(clampVolume("80")).toBe(80);
    for (const bad of [NaN, Infinity, "loud", null, undefined, true, {}, ""]) {
      expect(clampVolume(bad)).toBe(VOLUME.default);
    }
  });
});

describe("voice volumes", () => {
  it("is 100% for anyone not set", () => {
    const v = make();
    expect(v.volumeOf("bob")).toBe(100);
    expect(v.volumes.value).toEqual({});
  });

  it("sets, clamps, saves, and survives a reload", () => {
    const v = make();
    v.setVolume("bob", 150);
    v.setVolume("carol", 500);
    expect(v.volumeOf("bob")).toBe(150);
    expect(v.volumeOf("carol")).toBe(200);
    expect(JSON.parse(storage.getItem(VOLUMES_KEY)!)).toEqual({
      v: 1,
      by: { alice: { bob: 150, carol: 200 } },
    });
    expect(make().volumes.value).toEqual({ bob: 150, carol: 200 });
  });

  it("forgets an entry set back to 100%, and the key when nothing is left", () => {
    const v = make();
    v.setVolume("bob", 40);
    v.setVolume("bob", 100);
    expect(v.volumes.value).toEqual({});
    expect(storage.getItem(VOLUMES_KEY)).toBeNull();
  });

  it("keeps each viewer account's table apart", () => {
    const v = make();
    v.setVolume("bob", 20);
    viewer.value = "dave";
    expect(v.volumeOf("bob")).toBe(100);
    v.setVolume("bob", 180);
    viewer.value = "alice";
    expect(v.volumeOf("bob")).toBe(20);
    viewer.value = "dave";
    expect(v.volumeOf("bob")).toBe(180);
  });

  it("saves nothing while signed out", () => {
    viewer.value = null;
    const v = make();
    v.setVolume("bob", 0);
    v.toggleMute("bob");
    expect(v.volumeOf("bob")).toBe(100);
    expect(storage.getItem(VOLUMES_KEY)).toBeNull();
  });

  it("mutes and unmutes back to the volume before", () => {
    const v = make();
    v.setVolume("bob", 140);
    v.toggleMute("bob");
    expect(v.volumeOf("bob")).toBe(0);
    v.toggleMute("bob");
    expect(v.volumeOf("bob")).toBe(140);
    // muted in an earlier page (nothing remembered): back to 100%
    v.setVolume("carol", 0);
    const fresh = make();
    fresh.toggleMute("carol");
    expect(fresh.volumeOf("carol")).toBe(100);
  });

  it("resets this viewer's volumes only", () => {
    const v = make();
    v.setVolume("bob", 10);
    viewer.value = "dave";
    v.setVolume("bob", 30);
    v.reset();
    expect(v.volumes.value).toEqual({});
    viewer.value = "alice";
    expect(v.volumeOf("bob")).toBe(10);
  });

  it("starts empty from corrupt or foreign data, dropping bad entries", () => {
    storage.setItem(VOLUMES_KEY, "{not json");
    expect(make().volumes.value).toEqual({});
    storage.setItem(VOLUMES_KEY, JSON.stringify({ v: 2, by: {} }));
    expect(make().volumes.value).toEqual({});
    storage.setItem(
      VOLUMES_KEY,
      JSON.stringify({
        v: 1,
        by: { alice: { bob: 50, carol: "x", dan: 100, eve: 900 }, x: 3 },
      }),
    );
    expect(make().volumes.value).toEqual({ bob: 50, eve: 200 });
  });

  it("never throws when storage does: works for this page, unsaved", () => {
    const broken = memoryStorage();
    broken.getItem = () => {
      throw new Error("blocked");
    };
    broken.setItem = () => {
      throw new Error("full");
    };
    storage = broken;
    const v = make();
    expect(() => v.setVolume("bob", 50)).not.toThrow();
    expect(v.volumeOf("bob")).toBe(50);
    expect(make().volumeOf("bob")).toBe(100);
  });

  it("follows another tab's change", () => {
    const v = make();
    storage.setItem(
      VOLUMES_KEY,
      JSON.stringify({ v: 1, by: { alice: { bob: 70 } } }),
    );
    window.dispatchEvent(new StorageEvent("storage", { key: VOLUMES_KEY }));
    expect(v.volumeOf("bob")).toBe(70);
  });

  it("sends nothing anywhere: no request, no socket message", () => {
    const fetchSpy = vi.spyOn(globalThis, "fetch");
    const sendSpy = vi.spyOn(WebSocket.prototype, "send");
    const v = make();
    v.setVolume("bob", 60);
    v.toggleMute("bob");
    v.reset();
    expect(fetchSpy).not.toHaveBeenCalled();
    expect(sendSpy).not.toHaveBeenCalled();
  });
});

describe("the app's volumes (useVoiceVolumes)", () => {
  it("belongs to the signed-in account", () => {
    localStorage.removeItem(VOLUMES_KEY);
    setActivePinia(createPinia());
    const account = useAccountStore();
    const v = useVoiceVolumes();
    v.setVolume("bob", 50);
    expect(v.volumeOf("bob")).toBe(100); // signed out: not kept
    account.account = {
      id: "acct-1",
    } as unknown as typeof account.account;
    v.setVolume("bob", 50);
    expect(v.volumeOf("bob")).toBe(50);
    account.account = null;
    expect(v.volumeOf("bob")).toBe(100);
    localStorage.removeItem(VOLUMES_KEY);
  });
});
