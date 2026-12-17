/**
 * UI-only state: what this browser shows and how, never game state (that is
 * the engine's, via the game client). Preferences are saved under the same
 * localStorage keys the Vuex store used.
 */
import { defineStore } from "pinia";
import { reactive, ref, watch } from "vue";

export const MODALS = [
  "edition",
  "npc",
  "gameState",
  "messages",
  "nightOrder",
  "reference",
  "reminder",
  "role",
  "roles",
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

/** The text chat panel's open/closed choice, kept for this browser session. */
const CHAT_OPEN_KEY = "chatOpen";

/**
 * Whether the text chat panel starts open: as the person left it this
 * session, else open on a wide screen and closed on a phone held upright
 * (where it is a sheet over the space below the circle).
 */
function initialChatOpen(): boolean {
  try {
    const saved = sessionStorage.getItem(CHAT_OPEN_KEY);
    if (saved !== null) return saved === "1";
  } catch {
    // no session storage: fall back to the default
  }
  const portrait =
    typeof window !== "undefined" &&
    !!window.matchMedia?.("(orientation: portrait)").matches;
  return !portrait;
}

/** Flip a flag, or set it when `value` is a boolean (the old toggle mutations' contract). */
const toggler = (flag: { value: boolean }) => (value?: unknown) => {
  flag.value = typeof value === "boolean" ? value : !flag.value;
};

const pageTitle = (isPublic: boolean) =>
  `Blood on the Clocktower ${isPublic ? "Town Square" : "Grimoire"}`;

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
  /** The side panel (voice and places; text chat later) is open. */
  const isPanelOpen = ref(false);
  /**
   * Invite mode: every other player's seat offers a voice invite (Enter, or
   * the Chats panel's "Request Private Chat"). Seats and the panel share it.
   */
  const isInviting = ref(false);
  /**
   * The text chat panel (TextChatPanel.vue, at the right edge) is open: by
   * default on a wide screen; the person's choice is kept for the session.
   */
  const isChatOpen = ref(initialChatOpen());
  /** The text chat thread the panel shows (null: the public chat). */
  const chatThread = ref<string | null>(null);
  const isMuted = ref(read(FLAGS.isMuted) !== null);
  const isStatic = ref(read(FLAGS.isStatic) !== null);
  const isArtUnofficial = ref(read(FLAGS.isArtUnofficial) !== null);
  const isImageOptIn = ref(read(FLAGS.isImageOptIn) !== null);
  const isMockAssignmentsAllowed = ref(
    read(FLAGS.isMockAssignmentsAllowed) !== null,
  );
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

  return {
    zoom,
    background,
    isPublic,
    isMenuOpen,
    isRolesDistributed,
    isNightOrder,
    isPanelOpen,
    isInviting,
    isChatOpen,
    chatThread,
    isMuted,
    isStatic,
    isArtUnofficial,
    isImageOptIn,
    isMockAssignmentsAllowed,
    modals,
    toggleModal,
    setZoom: (value: number) => (zoom.value = value),
    setBackground: (value: string) => (background.value = value),
    toggleGrimoire: toggler(isPublic),
    toggleMenu: toggler(isMenuOpen),
    toggleNightOrder: toggler(isNightOrder),
    togglePanel: toggler(isPanelOpen),
    toggleInviting: toggler(isInviting),
    /**
     * Open or close the text chat panel (flip it with no argument), and
     * remember that choice for the session. Closing it for the person (the
     * voice sheet taking the space on a phone) sets isChatOpen instead.
     */
    toggleChat(value?: unknown) {
      toggler(isChatOpen)(value);
      try {
        sessionStorage.setItem(CHAT_OPEN_KEY, isChatOpen.value ? "1" : "0");
      } catch {
        // a blocked storage only forgets the choice
      }
    },
    /** Open the text chat panel on a thread (it may have no messages yet). */
    openChat(thread: string) {
      chatThread.value = thread;
      isChatOpen.value = true;
    },
    toggleMuted: toggler(isMuted),
    toggleStatic: toggler(isStatic),
    toggleUnofficial: toggler(isArtUnofficial),
    toggleImageOptIn: toggler(isImageOptIn),
    toggleMockAssignments: toggler(isMockAssignmentsAllowed),
  };
});

export type UiStore = ReturnType<typeof useUiStore>;
