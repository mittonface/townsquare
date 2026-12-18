import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import {
  CAMERA_SIZE,
  MODALS,
  SETTINGS_TABS,
  TOKEN_SIZE,
  useUiStore,
} from "@/stores/ui";

const fresh = () => {
  setActivePinia(createPinia());
  return useUiStore();
};

describe("useUiStore", () => {
  beforeEach(() => localStorage.clear());

  it("starts with the defaults", () => {
    const ui = fresh();
    expect(ui.zoom).toBe(0);
    expect(ui.background).toBe("");
    expect(ui.isPublic).toBe(false);
    expect(ui.isMenuOpen).toBe(false);
    expect(ui.isNightOrder).toBe(true);
    expect(ui.isMuted).toBe(false);
    expect(Object.values(ui.modals).every((open) => !open)).toBe(true);
    expect(Object.keys(ui.modals)).toEqual([...MODALS]);
  });

  it("restores preferences from the existing keys", () => {
    localStorage.setItem("zoom", "1.5");
    localStorage.setItem("background", "https://example.com/bg.webm");
    for (const key of [
      "muted",
      "static",
      "unofficial",
      "imageOptIn",
      "mockAssignments",
    ]) {
      localStorage.setItem(key, "1");
    }
    const ui = fresh();
    expect(ui.zoom).toBe(1.5);
    expect(ui.background).toBe("https://example.com/bg.webm");
    expect(ui.isMuted).toBe(true);
    expect(ui.isStatic).toBe(true);
    expect(ui.isArtUnofficial).toBe(true);
    expect(ui.isImageOptIn).toBe(true);
    expect(ui.isMockAssignmentsAllowed).toBe(true);
  });

  it("saves preferences, removing keys at their defaults", () => {
    const ui = fresh();
    ui.toggleMuted();
    ui.setZoom(-0.5);
    ui.setBackground("bg.png");
    ui.toggleImageOptIn(true);
    expect(localStorage.getItem("muted")).toBe("1");
    expect(localStorage.getItem("zoom")).toBe("-0.5");
    expect(localStorage.getItem("background")).toBe("bg.png");
    expect(localStorage.getItem("imageOptIn")).toBe("1");

    ui.toggleMuted();
    ui.setZoom(0);
    ui.setBackground("");
    ui.toggleImageOptIn(false);
    for (const key of ["muted", "zoom", "background", "imageOptIn"]) {
      expect(localStorage.getItem(key)).toBeNull();
    }
  });

  it("starts the camera and token sizes at 100%", () => {
    const ui = fresh();
    expect(ui.cameraSize).toBe(100);
    expect(ui.tokenSize).toBe(100);
  });

  it("saves the camera and token sizes per browser, each on its own (#279)", () => {
    const ui = fresh();
    ui.setCameraSize(120);
    expect(localStorage.getItem("cameraSize")).toBe("120");
    expect(localStorage.getItem("tokenSize")).toBeNull();
    ui.setTokenSize(80);
    expect(localStorage.getItem("tokenSize")).toBe("80");

    const again = fresh();
    expect(again.cameraSize).toBe(120);
    expect(again.tokenSize).toBe(80);

    // back at 100%, the keys go
    again.setCameraSize(100);
    again.setTokenSize(100);
    expect(localStorage.getItem("cameraSize")).toBeNull();
    expect(localStorage.getItem("tokenSize")).toBeNull();
  });

  it("clamps the sizes to their ranges and steps", () => {
    const ui = fresh();
    ui.setCameraSize(CAMERA_SIZE.max + 50);
    expect(ui.cameraSize).toBe(CAMERA_SIZE.max);
    ui.setCameraSize(0);
    expect(ui.cameraSize).toBe(CAMERA_SIZE.min);
    ui.setTokenSize(999);
    expect(ui.tokenSize).toBe(TOKEN_SIZE.max);
    ui.setTokenSize(-5);
    expect(ui.tokenSize).toBe(TOKEN_SIZE.min);
    ui.setTokenSize(93);
    expect(ui.tokenSize).toBe(90);
    ui.setCameraSize(Number.NaN);
    expect(ui.cameraSize).toBe(100);
  });

  it("clamps hand-edited saved sizes", () => {
    localStorage.setItem("cameraSize", "1000");
    localStorage.setItem("tokenSize", "nonsense");
    const ui = fresh();
    expect(ui.cameraSize).toBe(CAMERA_SIZE.max);
    expect(ui.tokenSize).toBe(100);
  });

  it("doesn't save session-only state", () => {
    const ui = fresh();
    ui.toggleMenu();
    ui.toggleGrimoire();
    ui.toggleNightOrder();
    ui.toggleModal("reference");
    expect(localStorage.length).toBe(0);
  });

  it("toggles, or sets when given a boolean", () => {
    const ui = fresh();
    ui.toggleStatic();
    expect(ui.isStatic).toBe(true);
    ui.toggleStatic(true);
    expect(ui.isStatic).toBe(true);
    ui.toggleStatic(false);
    expect(ui.isStatic).toBe(false);
    // non-boolean payloads (e.g. a click event) just flip
    ui.toggleStatic(new Event("click"));
    expect(ui.isStatic).toBe(true);
  });

  it("keeps at most one modal open", () => {
    const ui = fresh();
    ui.toggleModal("reference");
    expect(ui.modals.reference).toBe(true);
    ui.toggleModal("nightOrder");
    expect(ui.modals.reference).toBe(false);
    expect(ui.modals.nightOrder).toBe(true);
    ui.toggleModal("nightOrder");
    expect(ui.modals.nightOrder).toBe(false);
    ui.toggleModal("roles");
    ui.toggleModal();
    expect(Object.values(ui.modals).some(Boolean)).toBe(false);
  });

  it("sets the page title from the grimoire / town square toggle", () => {
    const ui = fresh();
    expect(document.title).toBe("Blood on the Clocktower Grimoire");
    ui.toggleGrimoire();
    expect(document.title).toBe("Blood on the Clocktower Town Square");
  });

  it("Show Town Square (#243) toggles the town square view, in memory", () => {
    const ui = fresh();
    ui.toggleTownSquare();
    expect(ui.isPublic).toBe(true);
    ui.toggleTownSquare();
    expect(ui.isPublic).toBe(false);
    ui.toggleTownSquare(true);
    ui.toggleTownSquare(true);
    expect(ui.isPublic).toBe(true);
    ui.toggleTownSquare(false);
    expect(ui.isPublic).toBe(false);
    expect(localStorage.length).toBe(0);
  });

  it("opens App Settings on a tab, or on the last one shown (#309)", () => {
    const ui = fresh();
    expect(ui.settingsTab).toBe("general");
    ui.toggleModal("gather");
    ui.openSettings("game");
    expect(ui.modals.settings).toBe(true);
    expect(ui.modals.gather).toBe(false);
    expect(ui.settingsTab).toBe("game");
    // opening again keeps it open, and with no tab keeps the last one
    ui.openSettings();
    expect(ui.modals.settings).toBe(true);
    expect(ui.settingsTab).toBe("game");
    expect(SETTINGS_TABS).toEqual([
      "general",
      "user",
      "chat",
      "game",
      "shortcuts",
      "advanced",
    ]);
  });

  it("survives a localStorage that throws", () => {
    const original = Object.getOwnPropertyDescriptor(
      globalThis,
      "localStorage",
    )!;
    Object.defineProperty(globalThis, "localStorage", {
      configurable: true,
      get() {
        throw new Error("blocked");
      },
    });
    try {
      const ui = fresh();
      ui.toggleMuted();
      expect(ui.isMuted).toBe(true);
    } finally {
      Object.defineProperty(globalThis, "localStorage", original);
    }
  });
});
