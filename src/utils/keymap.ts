/**
 * The keymap (#309): every keyboard shortcut as plain data and pure
 * functions. An action has an id, a label, a default key and the contexts it
 * fires in; a user's overrides (kept per browser by src/stores/keymap.ts)
 * replace default keys. App.vue's key handler, the cog menu's key badges
 * (#240) and the Shortcuts settings tab all read from here, so a
 * badge and its key always agree.
 *
 * Actions without a menu row (the chat requests, voting, the voice toggles,
 * the Shortcuts tab) run from src/components/menu/shortcuts.ts.
 *
 * Keys are normalized `KeyboardEvent.key` values: lower case, with " " as
 * "space" ("1", "n", "enter", "space", "backspace", ".", ",", "f11").
 *
 * Two actions may share a key when their contexts can't both hold (a
 * storyteller's [1] and a player's [1] to accept a chat request; or
 * [Space] raising a hand with no nomination open and voting during one).
 */

/** When an action can fire. An action fires only when ALL of its hold. */
export type Context =
  /** The viewer is a storyteller. */
  | "storyteller"
  /** The viewer is not a storyteller (a player or a spectator). */
  | "player"
  /** Someone has asked the viewer into a private chat. */
  | "invite-pending"
  /** A nomination is open (a vote is on). */
  | "nomination"
  /** No nomination is open. */
  | "no-nomination";

/** Context pairs that can never both hold: actions split by one may share a key. */
const EXCLUSIVE: readonly (readonly [Context, Context])[] = [
  ["storyteller", "player"],
  ["nomination", "no-nomination"],
];

export type ActionGroup = "new-game" | "during-game" | "voice" | "app";

export interface ActionDef {
  id: ActionId;
  /** One label per action, shared by the cog menu and the Shortcuts tab. */
  label: string;
  group: ActionGroup;
  /** The normalized default key, or null for none. */
  defaultKey: string | null;
  /** All must hold for the key to fire. */
  contexts: readonly Context[];
  /** False: the key can't be changed (the Shortcuts tab shows no + button). */
  rebindable: boolean;
  /**
   * The browser handles the key itself (F11): the app shows the badge but
   * never acts on the key.
   */
  native?: boolean;
  /**
   * Also a hold action (push to talk, #303): while push to talk is on,
   * keydown starts it and keyup ends it (src/game/voice/pushToTalk.ts);
   * otherwise it acts on keyup like any other.
   */
  hold?: boolean;
}

const action = (
  id: ActionId,
  label: string,
  group: ActionGroup,
  defaultKey: string | null,
  contexts: readonly Context[] = [],
  extra: Partial<Pick<ActionDef, "rebindable" | "native" | "hold">> = {},
): ActionDef => ({
  id,
  label,
  group,
  defaultKey,
  contexts,
  rebindable: true,
  ...extra,
});

export const ACTION_IDS = [
  // New Game
  "gather",
  "edition",
  "npcs",
  "characters",
  "reveal",
  "copy-link",
  "send-characters",
  "end-game-good",
  "end-game-evil",
  "new-game",
  "storytellers",
  "leave",
  // During Game
  "private-chat",
  "accept-invite-1",
  "accept-invite-2",
  "accept-invite-3",
  "vote",
  "raise-hand",
  "leave-chat",
  "town-square",
  "phase",
  "character-sheet",
  "night-order",
  "vote-history",
  "recall",
  "timer",
  "lower-all-hands",
  "secret-vote",
  "two-votes",
  "cameras-allowed",
  // Voice
  "deafen",
  "mute",
  "camera",
  // App
  "fullscreen",
  "settings",
  "shortcuts",
  "reload",
  "reference",
  "game-state",
] as const;
export type ActionId = (typeof ACTION_IDS)[number];

/**
 * Every action, in the order the menu and the Shortcuts tab list them. The
 * keys are #240's (authoritative).
 */
export const ACTIONS: readonly ActionDef[] = [
  action("gather", "Gather Your Players", "new-game", "1", ["storyteller"]),
  action("edition", "Select Edition", "new-game", "2", ["storyteller"]),
  action("npcs", "Add NPCs", "new-game", "4", ["storyteller"]),
  action("characters", "Select Characters", "new-game", "5", ["storyteller"]),
  action("reveal", "Reveal Grimoire", "new-game", "g", ["storyteller"]),
  // the storyteller's actions that were in Settings (#332): no default
  // key (#240 gives them none); the Shortcuts tab can bind them
  action("copy-link", "Copy Player Link", "new-game", null),
  action("send-characters", "Send Characters", "new-game", null, [
    "storyteller",
  ]),
  action("end-game-good", "End Game: Good Wins", "new-game", null, [
    "storyteller",
  ]),
  action("end-game-evil", "End Game: Evil Wins", "new-game", null, [
    "storyteller",
  ]),
  action("new-game", "New Game", "new-game", null, ["storyteller"]),
  action("storytellers", "Storytellers", "new-game", null, ["storyteller"]),
  action("leave", "Leave Game", "new-game", "l"),
  action("private-chat", "Request Private Chat", "during-game", "enter"),
  // a player's pending chat requests, oldest first; storytellers keep their
  // [1]-[5] New Game keys
  action("accept-invite-1", "Accept Chat Request 1", "during-game", "1", [
    "player",
    "invite-pending",
  ]),
  action("accept-invite-2", "Accept Chat Request 2", "during-game", "2", [
    "player",
    "invite-pending",
  ]),
  action("accept-invite-3", "Accept Chat Request 3", "during-game", "3", [
    "player",
    "invite-pending",
  ]),
  // [Space] votes (a player) or marks the nominee (a storyteller) while a
  // nomination is open, and raises your hand otherwise
  action("vote", "Cast Vote / Mark Player", "during-game", "space", [
    "nomination",
  ]),
  action("raise-hand", "Raise Hand", "during-game", "space", ["no-nomination"]),
  action("leave-chat", "Leave Chat", "during-game", "backspace"),
  action("town-square", "Show Town Square", "during-game", "t"),
  action("phase", "Go to Night Phase", "during-game", "n", ["storyteller"]),
  action("character-sheet", "Character Sheet", "during-game", "c"),
  action("night-order", "Night Order Sheet", "during-game", "o"),
  action("vote-history", "Vote History", "during-game", "v", ["storyteller"]),
  action("recall", "Recall to Town Square", "during-game", "r", [
    "storyteller",
  ]),
  action("timer", "Set Timer", "during-game", "z", ["storyteller"]),
  action("lower-all-hands", "Lower All Hands", "during-game", null, [
    "storyteller",
  ]),
  action("secret-vote", "Secret Vote", "during-game", null, ["storyteller"]),
  action("two-votes", "Voting Twice", "during-game", null, ["storyteller"]),
  action("cameras-allowed", "Cameras", "during-game", null, ["storyteller"]),
  action("deafen", "Deafen Voice Chat", "voice", "d"),
  // toggles mute with an open mic; held to talk in push to talk (#303)
  action("mute", "Mute Mic / Push-to-Talk", "voice", ".", [], { hold: true }),
  action("camera", "Toggle Camera", "voice", ","),
  action("fullscreen", "Fullscreen", "app", "f11", [], {
    rebindable: false,
    native: true,
  }),
  action("settings", "Settings", "app", "q"),
  action("shortcuts", "Shortcuts", "app", "/"),
  action("reload", "Reload App", "app", null),
  action("reference", "Reference Sheet", "app", null),
  action("game-state", "Game State JSON", "app", null),
];

const BY_ID = new Map(ACTIONS.map((a) => [a.id, a]));

export function actionDef(id: ActionId): ActionDef {
  return BY_ID.get(id)!;
}

export function isActionId(id: unknown): id is ActionId {
  return typeof id === "string" && BY_ID.has(id as ActionId);
}

/**
 * Keys with a fixed meaning that no action may take: Escape closes things,
 * the arrows vote; Tab moves focus. Modifier keys on their own aren't
 * shortcuts either.
 */
export const FIXED_KEYS: readonly string[] = [
  "escape",
  "arrowup",
  "arrowdown",
  "tab",
];
const MODIFIER_KEYS = ["shift", "control", "alt", "meta", "altgraph", "os"];

/** A user's changes to the default keys: a key, or null for unbound. */
export type Overrides = Partial<Record<ActionId, string | null>>;

/** The localStorage key: namespaced, with the format's version. */
export const KEYMAP_KEY = "townsquare:keymap:v1";

/** A `KeyboardEvent.key` (or a key already normalized) as the keymap names it. */
export function normalizeKey(key: string): string {
  if (key === " " || key === "Spacebar") return "space";
  return key.toLocaleLowerCase();
}

/** Whether a normalized key can be bound to an action at all. */
export function isAssignable(key: string): boolean {
  return (
    key.length > 0 &&
    !FIXED_KEYS.includes(key) &&
    !MODIFIER_KEYS.includes(key) &&
    key !== "dead" &&
    key !== "unidentified"
  );
}

/** The key action `id` is on now (an override, else the default). */
export function keyFor(id: ActionId, overrides: Overrides = {}): string | null {
  const def = actionDef(id);
  if (def.rebindable && id in overrides) return overrides[id] ?? null;
  return def.defaultKey;
}

/** A key badge's text: "1", "N", "ENTER", "SPACE", "F11", ".". */
export function keyLabel(key: string): string {
  return key.toLocaleUpperCase();
}

/** A key as `aria-keyshortcuts` names it: "1", "N", "Enter", "Space", "F11". */
export function keyAriaName(key: string): string {
  if (key === "space") return "Space";
  if (key.length === 1) return key.toLocaleUpperCase();
  if (/^f\d+$/.test(key)) return key.toLocaleUpperCase();
  return key.charAt(0).toLocaleUpperCase() + key.slice(1);
}

/**
 * Every action on `key` now, the most specific first (more contexts before
 * fewer, then the list's order), so a context-bound action wins over one
 * that always applies.
 */
export function actionsFor(
  key: string,
  overrides: Overrides = {},
): ActionDef[] {
  const k = normalizeKey(key);
  return ACTIONS.filter((a) => keyFor(a.id, overrides) === k)
    .map((a, i) => ({ a, i }))
    .sort((x, y) => y.a.contexts.length - x.a.contexts.length || x.i - y.i)
    .map(({ a }) => a);
}

/**
 * The action `key` runs when `contexts` hold, if any: the first of
 * `actionsFor` whose contexts all hold. A key the browser handles (F11) runs
 * nothing.
 */
export function resolveAction(
  key: string,
  contexts: ReadonlySet<Context>,
  overrides: Overrides = {},
): ActionDef | undefined {
  const found = actionsFor(key, overrides).find((a) =>
    a.contexts.every((c) => contexts.has(c)),
  );
  return found?.native ? undefined : found;
}

/** Whether two actions' contexts can hold at the same time. */
export function contextsOverlap(
  a: readonly Context[],
  b: readonly Context[],
): boolean {
  return !EXCLUSIVE.some(
    ([x, y]) =>
      (a.includes(x) && b.includes(y)) || (a.includes(y) && b.includes(x)),
  );
}

/**
 * The other actions that would share `key` with action `id` in a context
 * where both fire: binding `id` to `key` clashes with these.
 */
export function clashes(
  id: ActionId,
  key: string,
  overrides: Overrides = {},
): ActionId[] {
  const k = normalizeKey(key);
  const mine = actionDef(id);
  return ACTIONS.filter(
    (a) =>
      a.id !== id &&
      keyFor(a.id, overrides) === k &&
      contextsOverlap(mine.contexts, a.contexts),
  ).map((a) => a.id);
}

/** Every clash in the keymap now, each pair once (the defaults have none). */
export function allClashes(overrides: Overrides = {}): [ActionId, ActionId][] {
  const pairs: [ActionId, ActionId][] = [];
  ACTIONS.forEach((a, i) => {
    const key = keyFor(a.id, overrides);
    if (key === null) return;
    for (const other of clashes(a.id, key, overrides)) {
      if (ACTIONS.findIndex((b) => b.id === other) > i) {
        pairs.push([a.id, other]);
      }
    }
  });
  return pairs;
}

/**
 * Overrides kept in localStorage, read tolerantly: anything unknown, fixed,
 * malformed or the same as the default is dropped.
 */
export function parseOverrides(raw: string | null): Overrides {
  if (!raw) return {};
  let data: unknown;
  try {
    data = JSON.parse(raw);
  } catch {
    return {};
  }
  if (!data || typeof data !== "object" || Array.isArray(data)) return {};
  return cleanOverrides(data as Record<string, unknown>);
}

/** Only the overrides worth keeping (see `parseOverrides`). */
export function cleanOverrides(data: Record<string, unknown>): Overrides {
  const out: Overrides = {};
  for (const [id, value] of Object.entries(data)) {
    if (!isActionId(id) || !actionDef(id).rebindable) continue;
    if (value === null) {
      if (actionDef(id).defaultKey !== null) out[id] = null;
      continue;
    }
    if (typeof value !== "string") continue;
    const key = normalizeKey(value);
    if (!isAssignable(key) || key === actionDef(id).defaultKey) continue;
    out[id] = key;
  }
  return out;
}

/** The overrides as stored, or null when there are none (nothing to keep). */
export function serializeOverrides(overrides: Overrides): string | null {
  const clean = cleanOverrides(overrides);
  return Object.keys(clean).length > 0 ? JSON.stringify(clean) : null;
}
