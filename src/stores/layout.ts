/**
 * The grimoire's panel layout (#148): the edge tabs' open panels, compact or
 * expanded right panels, and floating windows' positions and sizes, kept per
 * browser in localStorage (one versioned key, see src/utils/layout.ts). The
 * viewport's size and whether it is narrow (a phone: panels are bottom
 * sheets, and nothing floats) live here too, so every panel agrees.
 */
import { defineStore } from "pinia";
import { reactive, ref, watch } from "vue";
import {
  LAYOUT_KEY,
  clampRect,
  defaultLayout,
  defaultRect,
  parseLayout,
  serializeLayout,
  type LeftPanel,
  type Rect,
  type RightPanel,
  type Size,
} from "../utils/layout";

/** A phone, or any window held upright: the panels share the space below the circle. */
export const NARROW_QUERY = "(max-width: 767.98px), (orientation: portrait)";

function load(): string | null {
  try {
    return localStorage.getItem(LAYOUT_KEY);
  } catch {
    return null;
  }
}

function save(value: string | null) {
  try {
    if (value === null) localStorage.removeItem(LAYOUT_KEY);
    else localStorage.setItem(LAYOUT_KEY, value);
  } catch {
    // a full or blocked storage only forgets the layout
  }
}

const currentViewport = (): Size =>
  typeof window === "undefined"
    ? { w: 1280, h: 800 }
    : { w: window.innerWidth, h: window.innerHeight };

const isNarrow = () =>
  typeof window !== "undefined" && !!window.matchMedia?.(NARROW_QUERY).matches;

export const useLayoutStore = defineStore("layout", () => {
  const state = reactive(parseLayout(load()));
  const viewport = ref<Size>(currentViewport());
  const narrow = ref(isNarrow());

  if (typeof window !== "undefined") {
    window.addEventListener("resize", () => {
      viewport.value = currentViewport();
      narrow.value = isNarrow();
    });
  }

  // `sync`, so a reload right after a change keeps it
  watch(state, () => save(serializeLayout(state)), {
    deep: true,
    flush: "sync",
  });

  function bringToFront(panel: LeftPanel) {
    const rest = state.floating.filter((p) => p !== panel);
    if (rest.length === state.floating.length) return;
    rest.push(panel);
    // a no-op when it already is on top: no needless save
    if (rest.some((p, i) => p !== state.floating[i])) state.floating = rest;
  }

  /**
   * A left tab: its floating window comes to the front; otherwise its panel
   * docks, or closes if it was docked. On a narrow screen, where nothing
   * floats, the tab opens the panel as the sheet (and closes a right one).
   */
  function toggleLeft(panel: LeftPanel) {
    if (!narrow.value && state.floating.includes(panel)) {
      bringToFront(panel);
      return;
    }
    state.left = state.left === panel ? null : panel;
    if (state.left && narrow.value) state.right = null;
  }

  function openLeft(panel: LeftPanel) {
    if (!narrow.value && state.floating.includes(panel)) {
      bringToFront(panel);
      return;
    }
    state.left = panel;
    if (narrow.value) state.right = null;
  }

  function closeLeft() {
    state.left = null;
  }

  /** Float a panel, where it last floated (or beside the tabs), on top. */
  function popOut(panel: LeftPanel) {
    if (narrow.value) return;
    if (state.left === panel) state.left = null;
    const others = state.floating.filter((p) => p !== panel).length;
    const rect = state.rects[panel] ?? defaultRect(viewport.value, others);
    state.rects[panel] = clampRect(rect, viewport.value);
    state.floating = [...state.floating.filter((p) => p !== panel), panel];
  }

  /** A floating window back into its tab (docked and open). */
  function dock(panel: LeftPanel) {
    state.floating = state.floating.filter((p) => p !== panel);
    state.left = panel;
    if (narrow.value) state.right = null;
  }

  /** Close a floating window; it floats again where it was next time. */
  function closeFloating(panel: LeftPanel) {
    state.floating = state.floating.filter((p) => p !== panel);
  }

  /** Remember where a floating window is now (kept on screen). */
  function placeWindow(panel: LeftPanel, rect: Rect) {
    state.rects[panel] = clampRect(rect, viewport.value);
  }

  /**
   * A right tab, or its key (#280): the same panel goes closed, compact
   * (names only), detailed (full text), closed. Another tab, or none open,
   * opens compact whatever was remembered.
   */
  function cycleRight(panel: RightPanel) {
    if (state.right !== panel) {
      state.right = panel;
      state.expanded[panel] = false;
      if (narrow.value) state.left = null;
    } else if (!state.expanded[panel]) {
      state.expanded[panel] = true;
    } else {
      state.right = null;
    }
  }

  function closeRight() {
    state.right = null;
  }

  function toggleExpanded(panel: RightPanel) {
    state.expanded[panel] = !state.expanded[panel];
  }

  function toggleNightOrders(value?: unknown) {
    state.showNightOrders =
      typeof value === "boolean" ? value : !state.showNightOrders;
  }

  /** Back to the default layout (the night order setting stays). */
  function reset() {
    const keep = state.showNightOrders;
    Object.assign(state, defaultLayout(), { showNightOrders: keep });
  }

  return {
    state,
    viewport,
    narrow,
    toggleLeft,
    openLeft,
    closeLeft,
    popOut,
    dock,
    closeFloating,
    bringToFront,
    placeWindow,
    cycleRight,
    closeRight,
    toggleExpanded,
    toggleNightOrders,
    reset,
  };
});

export type LayoutStore = ReturnType<typeof useLayoutStore>;
