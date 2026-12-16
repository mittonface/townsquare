import { beforeEach, describe, expect, it } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { MODALS, useUiStore } from "@/stores/ui";
import { createTestStore } from "../../helpers/store.js";
import { syncUiWithVuex } from "@/stores/vuexUiSync.js";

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

describe("syncUiWithVuex (temporary)", () => {
  it("copies Pinia into Vuex at the start and on every change", () => {
    const ui = fresh();
    ui.setZoom(2);
    const store = createTestStore();
    syncUiWithVuex(store, ui);
    expect(store.state.grimoire.zoom).toBe(2);

    ui.toggleModal("reference");
    ui.toggleMenu();
    expect(store.state.modals.reference).toBe(true);
    expect(store.state.grimoire.isMenuOpen).toBe(true);
  });

  it("copies the old Vuex UI mutations back into Pinia", () => {
    const ui = fresh();
    const store = createTestStore();
    syncUiWithVuex(store, ui);

    store.commit("toggleModal", "edition");
    store.commit("toggleMuted");
    store.commit("setZoom", 1);
    expect(ui.modals.edition).toBe(true);
    expect(ui.isMuted).toBe(true);
    expect(ui.zoom).toBe(1);
    expect(localStorage.getItem("muted")).toBe("1");

    // setEdition closes the edition modal
    store.commit("setEdition", { id: "bmr" });
    expect(ui.modals.edition).toBe(false);
  });

  it("stops when asked", () => {
    const ui = fresh();
    const store = createTestStore();
    const stop = syncUiWithVuex(store, ui);
    stop();
    ui.toggleMenu();
    store.commit("toggleMuted");
    expect(store.state.grimoire.isMenuOpen).toBe(false);
    expect(ui.isMuted).toBe(false);
  });
});
