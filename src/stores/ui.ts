/**
 * UI-only state: what this browser shows and how, never game state (that is
 * the engine's, via the game client). Preferences are saved under the same
 * localStorage keys the Vuex store used.
 */
import { defineStore } from "pinia";
import { reactive, ref, watch } from "vue";
import { useLayoutStore } from "./layout";

export const MODALS = [
  "edition",
  "npc",
  "gameState",
  "gather",
  "messages",
  "nightOrder",
  "reference",
  "reminder",
  "reveal",
  "role",
  "roles",
  "settings",
  "timer",
  "voteHistory",
] as const;
export type ModalName = (typeof MODALS)[number];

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

const pageTitle = (isPublic: boolean) =>
  `Blood on the Clocktower ${isPublic ? "Town Square" : "Grimoire"}`;

/**
 * Menu rows whose windows other work builds (#240): Show Town Square (#243).
 * While its flag is true its row is greyed and its shortcut does nothing;
 * that work sets it false and fills in `openTownSquareCounts` below.
 */
export const UPCOMING: Readonly<Record<"townSquareCounts", boolean>> = {
  townSquareCounts: true,
};

export const useUiStore = defineStore("ui", () => {
  const zoom = ref(parseFloat(read("zoom") ?? "") || 0);
  const background = ref(read("background") ?? "");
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
    background,
    isPublic,
    isMenuOpen,
    isRolesDistributed,
    isNightOrder,
    selectedBluff,
    isInviting,
    chatThread,
    chatLastRead,
    isMuted,
    isStatic,
    isArtUnofficial,
    isImageOptIn,
    isMockAssignmentsAllowed,
    isTutorialHidden,
    modals,
    toggleModal,
    /**
     * The storyteller's Reveal Grimoire screen (#242; the menu's "Reveal
     * Grimoire", G): who won, then each seat's character. Shows nothing to
     * anyone else.
     */
    openReveal: () => openModal("reveal"),
    closeReveal: () => (modals.reveal = false),
    /**
     * The storyteller's Set Timer dialog (#245; the menu's "Set Timer", Z).
     * Only storytellers can set a timer: the dialog shows nothing to others.
     */
    openTimer: () => openModal("timer"),
    closeTimer: () => (modals.timer = false),
    setZoom: (value: number) => (zoom.value = value),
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
    /** Show Town Square [T], anyone (#243): not built yet (UPCOMING). */
    openTownSquareCounts() {},
    toggleMuted: toggler(isMuted),
    toggleStatic: toggler(isStatic),
    toggleUnofficial: toggler(isArtUnofficial),
    toggleImageOptIn: toggler(isImageOptIn),
    toggleMockAssignments: toggler(isMockAssignmentsAllowed),
    toggleTutorialHidden: toggler(isTutorialHidden),
  };
});

export type UiStore = ReturnType<typeof useUiStore>;
