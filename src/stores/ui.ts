/**
 * UI-only state: what this browser shows and how, never game state (that is
 * the engine's, via the game client). Preferences are saved under the same
 * localStorage keys the Vuex store used.
 */
import { defineStore } from "pinia";
import { reactive, ref, watch, type Ref } from "vue";
import { useLayoutStore } from "./layout";

export const MODALS = [
  "edition",
  "npc",
  "gameState",
  "gather",
  "mediaSetup",
  "messages",
  "nightOrder",
  "reference",
  "reminder",
  "reveal",
  "role",
  "roles",
  "settings",
  "storytellers",
  "timer",
  "voteHistory",
] as const;
export type ModalName = (typeof MODALS)[number];

/** App Settings' tabs (#309), in the order of the tab strip. */
export const SETTINGS_TABS = [
  "general",
  "user",
  "chat",
  "game",
  "shortcuts",
  "advanced",
] as const;
export type SettingsTab = (typeof SETTINGS_TABS)[number];

/**
 * How the private microphone and camera setup (#308) is open: "join"
 * before voice first starts (its buttons join), "settings" any other time.
 */
export type MediaSetupMode = "join" | "settings";

/** What a chosen seat gets (`seatPick`): the Ug hat (#359). */
export interface SeatPick {
  action: "ugHat";
  /** What the prompt over the town square says. */
  prompt: string;
}

/** Boolean preferences and the localStorage key each is saved under ("1" or absent). */
const FLAGS = {
  isMuted: "muted",
  isStatic: "static",
  isArtUnofficial: "unofficial",
  isImageOptIn: "imageOptIn",
  isMockAssignmentsAllowed: "mockAssignments",
  isTutorialHidden: "tutorialHidden",
} as const;

function storage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

const read = (key: string): string | null => {
  try {
    return storage()?.getItem(key) ?? null;
  } catch {
    return null;
  }
};

/** Save `value`, or remove the key when it's null. Never throws. */
const write = (key: string, value: string | null) => {
  try {
    if (value === null) storage()?.removeItem(key);
    else storage()?.setItem(key, value);
  } catch {
    // a full or blocked storage only loses a preference
  }
};

/** Flip a flag, or set it when `value` is a boolean (the old toggle mutations' contract). */
const toggler = (flag: { value: boolean }) => (value?: unknown) => {
  flag.value = typeof value === "boolean" ? value : !flag.value;
};

/**
 * The seat cards' (camera feeds') and the character tokens' sizes (#279), in
 * percent of their usual size: this browser only, stepped in Settings. The
 * ranges keep the circle fitting at both ends (the stylesheet also stops a
 * card growing into its neighbours on a crowded circle).
 */
export const CAMERA_SIZE = { min: 60, max: 150, step: 10 } as const;
export const TOKEN_SIZE = { min: 60, max: 140, step: 10 } as const;
type SizeRange = { min: number; max: number; step: number };

/** `value` rounded to a step and kept in `range`; 100 for nonsense. */
const clampSize = (range: SizeRange, value: number) => {
  if (!Number.isFinite(value)) return 100;
  const stepped = Math.round(value / range.step) * range.step;
  return Math.min(range.max, Math.max(range.min, stepped));
};

/** A saved size, clamped (a hand-edited key can't break the circle). */
const readSize = (key: string, range: SizeRange) => {
  const saved = read(key);
  return saved === null ? 100 : clampSize(range, parseFloat(saved));
};

const pageTitle = (isPublic: boolean) =>
  `Blood on the Clocktower ${isPublic ? "Town Square" : "Grimoire"}`;

export const useUiStore = defineStore("ui", () => {
  const zoom = ref(parseFloat(read("zoom") ?? "") || 0);
  const background = ref(read("background") ?? "");
  /** The seat cards' (camera feeds') size, percent (#279). */
  const cameraSize = ref(readSize("cameraSize", CAMERA_SIZE));
  /** The character tokens' size on the seats, percent (#279). */
  const tokenSize = ref(readSize("tokenSize", TOKEN_SIZE));
  /**
   * False shows the grimoire, true the public town square. Every load starts
   * on the grimoire: the old "isGrimoire" key could only ever restore that
   * default (a836d2a), so it isn't read or written any more.
   */
  const isPublic = ref(false);
  const isMenuOpen = ref(false);
  /** True for 2 seconds after the storyteller sends characters: seats highlight. */
  const isRolesDistributed = ref(false);
  const isNightOrder = ref(true);
  /** The demon bluff (0-2) the role modal chooses for, if any. */
  const selectedBluff = ref<number | null>(null);
  /**
   * Invite mode: every other player's seat offers a voice invite (Enter, or
   * the Chats panel's "Request Private Chat"). Seats and the panel share it.
   */
  const isInviting = ref(false);
  /**
   * The storyteller choosing the Fiddler's two contenders on the town
   * square (#358), from the Fiddler's NPC menu; null otherwise. This
   * browser only, until the vote starts.
   */
  const pickSetup = ref<{ kind: "fiddler"; contenders: string[] } | null>(null);
  /**
   * The storyteller's Wake panel (#389): the seats being woken, or null
   * when it's closed. Opened from a seat's token menu.
   */
  const wakeSeats = ref<string[] | null>(null);
  /**
   * A seat being chosen from an NPC's token (#359): after the God of Ug's
   * "Give the Ug hat", the storyteller's next click on a seat's token gives
   * it the hat (TownSquare). Null when nothing is being chosen; Escape or
   * the prompt's Cancel clears it.
   */
  const seatPick = ref<SeatPick | null>(null);
  /** The text chat thread the panel shows (null: the public chat). */
  const chatThread = ref<string | null>(null);
  /**
   * Where the viewer last read each text chat thread (keys: lastReadKey), in
   * memory: the TEXT tab counts unread messages while the panel is closed.
   */
  const chatLastRead = reactive<Record<string, number>>({});
  const isMuted = ref(read(FLAGS.isMuted) !== null);
  const isStatic = ref(read(FLAGS.isStatic) !== null);
  const isArtUnofficial = ref(read(FLAGS.isArtUnofficial) !== null);
  const isImageOptIn = ref(read(FLAGS.isImageOptIn) !== null);
  const isMockAssignmentsAllowed = ref(
    read(FLAGS.isMockAssignmentsAllowed) !== null,
  );
  /** "Show App Tutorial Steps" unticked (#241): the panels' hints hide. */
  const isTutorialHidden = ref(read(FLAGS.isTutorialHidden) !== null);
  /** The tab App Settings shows (#309): kept while the page is open. */
  const settingsTab = ref<SettingsTab>("general");
  /** How the microphone and camera setup (#308) is open. */
  const mediaSetupMode = ref<MediaSetupMode>("settings");
  const modals = reactive(
    Object.fromEntries(MODALS.map((name) => [name, false])) as Record<
      ModalName,
      boolean
    >,
  );

  // persist preferences; `sync` so a reload right after a change keeps it
  const persistFlag = (flag: { value: boolean }, key: string) =>
    watch(flag, (on) => write(key, on ? "1" : null), { flush: "sync" });
  persistFlag(isMuted, FLAGS.isMuted);
  persistFlag(isStatic, FLAGS.isStatic);
  persistFlag(isArtUnofficial, FLAGS.isArtUnofficial);
  persistFlag(isImageOptIn, FLAGS.isImageOptIn);
  persistFlag(isMockAssignmentsAllowed, FLAGS.isMockAssignmentsAllowed);
  persistFlag(isTutorialHidden, FLAGS.isTutorialHidden);
  watch(zoom, (z) => write("zoom", z ? String(z) : null), { flush: "sync" });
  const persistSize = (size: Ref<number>, key: string) =>
    watch(size, (n) => write(key, n === 100 ? null : String(n)), {
      flush: "sync",
    });
  persistSize(cameraSize, "cameraSize");
  persistSize(tokenSize, "tokenSize");
  watch(background, (b) => write("background", b || null), { flush: "sync" });
  watch(
    isPublic,
    (pub) => {
      if (typeof document !== "undefined") document.title = pageTitle(pub);
    },
    { flush: "sync", immediate: true },
  );

  /**
   * Open `name` (or close it if it's open) and close every other modal.
   * With no name, closes all of them.
   */
  function toggleModal(name?: ModalName) {
    for (const modal of MODALS) {
      modals[modal] = modal === name ? !modals[modal] : false;
    }
  }

  /** Open `name` (closing every other modal); it stays open if it is. */
  function openModal(name: ModalName) {
    for (const modal of MODALS) modals[modal] = modal === name;
  }

  return {
    zoom,
    cameraSize,
    tokenSize,
    background,
    isPublic,
    isMenuOpen,
    isRolesDistributed,
    isNightOrder,
    selectedBluff,
    isInviting,
    pickSetup,
    wakeSeats,
    seatPick,
    chatThread,
    chatLastRead,
    isMuted,
    isStatic,
    isArtUnofficial,
    isImageOptIn,
    isMockAssignmentsAllowed,
    isTutorialHidden,
    modals,
    settingsTab,
    mediaSetupMode,
    toggleModal,
    /**
     * Open App Settings (closing every other modal), on `tab` if given, or
     * on the tab it showed last.
     */
    openSettings(tab?: SettingsTab) {
      if (tab) settingsTab.value = tab;
      openModal("settings");
    },
    /**
     * The storyteller's Reveal Grimoire screen (#242; the menu's "Reveal
     * Grimoire", G): who won, then each seat's character. Shows nothing to
     * anyone else.
     */
    /**
     * Open the private microphone and camera setup (#308), closing every
     * other modal.
     */
    openMediaSetup(mode: MediaSetupMode = "settings") {
      mediaSetupMode.value = mode;
      openModal("mediaSetup");
    },
    openReveal: () => openModal("reveal"),
    closeReveal: () => (modals.reveal = false),
    /**
     * The storyteller's Set Timer dialog (#245; the menu's "Set Timer", Z).
     * Only storytellers can set a timer: the dialog shows nothing to others.
     */
    openTimer: () => openModal("timer"),
    closeTimer: () => (modals.timer = false),
    setZoom: (value: number) => (zoom.value = value),
    /** Set the camera size (percent), rounded to a step and clamped. */
    setCameraSize: (value: number) =>
      (cameraSize.value = clampSize(CAMERA_SIZE, value)),
    /** Set the token size (percent), rounded to a step and clamped. */
    setTokenSize: (value: number) =>
      (tokenSize.value = clampSize(TOKEN_SIZE, value)),
    setBackground: (value: string) => (background.value = value),
    toggleGrimoire: toggler(isPublic),
    toggleMenu: toggler(isMenuOpen),
    toggleNightOrder: toggler(isNightOrder),
    toggleInviting: toggler(isInviting),
    /**
     * Open the text chat on a thread (it may have no messages yet): its tab's
     * panel docks, or its floating window comes to the front.
     */
    openChat(thread: string) {
      chatThread.value = thread;
      useLayoutStore().openLeft("text");
    },
    /**
     * Show Town Square [T], anyone (#243): the town square as everyone sees
     * it (the storyteller's grimoire, or a player's own guesses and notes,
     * hidden), with the counts card over it; again to return. This browser
     * only: nobody else is told.
     */
    toggleTownSquare: toggler(isPublic),
    toggleMuted: toggler(isMuted),
    toggleStatic: toggler(isStatic),
    toggleUnofficial: toggler(isArtUnofficial),
    toggleImageOptIn: toggler(isImageOptIn),
    toggleMockAssignments: toggler(isMockAssignmentsAllowed),
    toggleTutorialHidden: toggler(isTutorialHidden),
  };
});

export type UiStore = ReturnType<typeof useUiStore>;
