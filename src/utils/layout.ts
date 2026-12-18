/**
 * The grimoire's panel layout (#148), as plain data and pure functions: which
 * edge tabs a viewer gets, which panel is docked or floating, and where a
 * floating window sits. The layout store (src/stores/layout.ts) keeps this
 * per browser; the components only render it.
 */

/** Panels at the left edge: each can dock beside its tab or float. */
export const LEFT_PANELS = ["voice", "text", "npcs", "bluffs", "bots"] as const;
export type LeftPanel = (typeof LEFT_PANELS)[number];

/** Panels at the right edge: they only dock. */
export const RIGHT_PANELS = [
  "characters",
  "firstNight",
  "otherNights",
] as const;
export type RightPanel = (typeof RIGHT_PANELS)[number];

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export interface Size {
  w: number;
  h: number;
}

/** The smallest a floating window gets (a viewport smaller than this wins). */
export const MIN_WINDOW: Size = { w: 220, h: 160 };

export interface LayoutState {
  /** The left panel docked beside the tabs, if any. */
  left: LeftPanel | null;
  /** The right panel open beside the tabs, if any. */
  right: RightPanel | null;
  /** Right panels in expanded mode (ability / reminder text); else compact. */
  expanded: Record<RightPanel, boolean>;
  /** Floating left panels, bottom first: the last one is on top. */
  floating: LeftPanel[];
  /** Each panel's last floating position and size, kept while docked too. */
  rects: Partial<Record<LeftPanel, Rect>>;
  /** Players and spectators: also show the night order tabs. */
  showNightOrders: boolean;
}

/** The localStorage key: namespaced, with the format's version. */
export const LAYOUT_KEY = "townsquare:layout:v1";
export const LAYOUT_VERSION = 1;

export function defaultLayout(): LayoutState {
  return {
    // the text chat opens by default, as its drawer did (#112)
    left: "text",
    right: null,
    expanded: { characters: false, firstNight: false, otherNights: false },
    floating: [],
    rects: {},
    showNightOrders: false,
  };
}

const clamp = (n: number, min: number, max: number) =>
  Math.min(Math.max(n, min), Math.max(min, max));

/**
 * `rect` moved and shrunk as little as possible to fit in `viewport` (no
 * smaller than `min`, unless the viewport is smaller still), so the whole
 * window, title bar included, stays on screen.
 */
export function clampRect(
  rect: Rect,
  viewport: Size,
  min: Size = MIN_WINDOW,
): Rect {
  const w = Math.round(clamp(rect.w, Math.min(min.w, viewport.w), viewport.w));
  const h = Math.round(clamp(rect.h, Math.min(min.h, viewport.h), viewport.h));
  return {
    x: Math.round(clamp(rect.x, 0, viewport.w - w)),
    y: Math.round(clamp(rect.y, 0, viewport.h - h)),
    w,
    h,
  };
}

/** A window dragged by (dx, dy) from `start`, kept on screen. */
export function dragRect(
  start: Rect,
  dx: number,
  dy: number,
  viewport: Size,
): Rect {
  return clampRect({ ...start, x: start.x + dx, y: start.y + dy }, viewport);
}

/**
 * A window resized by its bottom-right grip by (dx, dy) from `start`: the
 * top-left corner stays put, and the window stops at the viewport's edge.
 */
export function resizeRect(
  start: Rect,
  dx: number,
  dy: number,
  viewport: Size,
  min: Size = MIN_WINDOW,
): Rect {
  const w = clamp(start.w + dx, min.w, viewport.w - start.x);
  const h = clamp(start.h + dy, min.h, viewport.h - start.y);
  return clampRect({ ...start, w, h }, viewport, min);
}

/**
 * Where a panel floats the first time: beside the left tabs, a little lower
 * for each window already floating so they don't hide each other.
 */
export function defaultRect(viewport: Size, stacked = 0): Rect {
  const offset = 30 * stacked;
  return clampRect(
    {
      x: 60 + offset,
      y: 80 + offset,
      w: 320,
      h: Math.min(460, viewport.h - 120),
    },
    viewport,
  );
}

const isLeft = (v: unknown): v is LeftPanel =>
  (LEFT_PANELS as readonly unknown[]).includes(v);
const isRight = (v: unknown): v is RightPanel =>
  (RIGHT_PANELS as readonly unknown[]).includes(v);
const isNum = (v: unknown): v is number =>
  typeof v === "number" && Number.isFinite(v);
const isRect = (v: unknown): v is Rect =>
  !!v &&
  typeof v === "object" &&
  ["x", "y", "w", "h"].every((k) => isNum((v as Record<string, unknown>)[k]));

/**
 * The saved layout, read defensively: anything missing, of another version
 * or malformed falls back to the default, field by field.
 */
export function parseLayout(raw: string | null): LayoutState {
  const layout = defaultLayout();
  if (!raw) return layout;
  let data: Record<string, unknown>;
  try {
    data = JSON.parse(raw);
  } catch {
    return layout;
  }
  if (!data || typeof data !== "object" || data.v !== LAYOUT_VERSION) {
    return layout;
  }
  if (data.left === null || isLeft(data.left)) layout.left = data.left;
  if (data.right === null || isRight(data.right)) layout.right = data.right;
  const expanded = data.expanded as Record<string, unknown> | undefined;
  if (expanded && typeof expanded === "object") {
    for (const panel of RIGHT_PANELS) {
      if (typeof expanded[panel] === "boolean") {
        layout.expanded[panel] = expanded[panel] as boolean;
      }
    }
  }
  if (Array.isArray(data.floating)) {
    layout.floating = [...new Set(data.floating.filter(isLeft))];
  }
  const rects = data.rects as Record<string, unknown> | undefined;
  if (rects && typeof rects === "object") {
    for (const panel of LEFT_PANELS) {
      const rect = rects[panel];
      if (isRect(rect)) layout.rects[panel] = { ...rect };
    }
  }
  // a floating panel without a position can't be drawn: it docks
  layout.floating = layout.floating.filter((p) => layout.rects[p]);
  if (typeof data.showNightOrders === "boolean") {
    layout.showNightOrders = data.showNightOrders;
  }
  return layout;
}

export function serializeLayout(layout: LayoutState): string {
  return JSON.stringify({ v: LAYOUT_VERSION, ...layout });
}

/** What the viewer may open now (see `leftTabs`, `rightTabs`). */
export interface LeftAvailability {
  /** A live game with someone to talk to. */
  voice: boolean;
  /** A live game (the text chat's own test). */
  text: boolean;
  /** NPCs are in play, or a storyteller could add some. */
  npcs: boolean;
  /** There are seats, and the grimoire (not the public town square) shows. */
  bluffs: boolean;
  /** A sandbox game's storyteller (#248): the bots. */
  bots?: boolean;
}

export function leftTabs(available: LeftAvailability): LeftPanel[] {
  return LEFT_PANELS.filter((panel) => available[panel] === true);
}

/**
 * The right edge's tabs: storytellers get the character sheet and both night
 * orders; players and spectators the characters, plus the night orders if
 * they turned that setting on. Nothing without a script.
 */
export function rightTabs({
  storyteller,
  showNightOrders,
  hasScript,
}: {
  storyteller: boolean;
  showNightOrders: boolean;
  hasScript: boolean;
}): RightPanel[] {
  if (!hasScript) return [];
  return storyteller || showNightOrders ? [...RIGHT_PANELS] : ["characters"];
}

/**
 * The left panel shown docked: the chosen one, if the viewer has its tab
 * and it isn't floating (on a narrow screen nothing floats, so a floating
 * panel opened from its tab shows as the sheet).
 */
export function dockedLeft(
  layout: Pick<LayoutState, "left" | "floating">,
  tabs: readonly LeftPanel[],
  narrow: boolean,
): LeftPanel | null {
  const panel = layout.left;
  if (!panel || !tabs.includes(panel)) return null;
  if (!narrow && layout.floating.includes(panel)) return null;
  return panel;
}

/** The floating windows to draw, bottom first: none on a narrow screen. */
export function floatingShown(
  layout: Pick<LayoutState, "floating">,
  tabs: readonly LeftPanel[],
  narrow: boolean,
): LeftPanel[] {
  return narrow ? [] : layout.floating.filter((p) => tabs.includes(p));
}

export type GamePhase =
  | { kind: "between" }
  | { kind: "day" | "night"; number: number };

/**
 * The phase the status block shows: "in between games" before the first
 * night and once a result is recorded; otherwise day or night N (day N
 * follows night N).
 */
export function gamePhase(pub: {
  phase: { time: "day" | "night"; number: number };
  result?: unknown;
}): GamePhase {
  const { time, number } = pub.phase;
  if (pub.result || (time === "day" && number === 0)) {
    return { kind: "between" };
  }
  return { kind: time, number };
}

/** The right panel shown, if the viewer has its tab. */
export function openRight(
  layout: Pick<LayoutState, "right">,
  tabs: readonly RightPanel[],
): RightPanel | null {
  return layout.right && tabs.includes(layout.right) ? layout.right : null;
}
