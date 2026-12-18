/**
 * The cog menu's rows (#240): three tabs (New Game, During Game, App), each
 * a titled list of rows with a key badge or an icon. The menu renders them,
 * and App.vue's keyboard shortcuts run the same rows, so a badge and its key
 * always agree: a row's key works only when the row is shown and available.
 */
import { computed, type ComputedRef } from "vue";
import {
  invitable,
  isStoryteller,
  myHandRaised,
  myNotebook,
  scriptRoles,
  sendOrToast,
  toggleHandCommand,
  townStats,
  useGame,
  useSession,
} from "../../game";
import type { Command } from "../../../engine/index.ts";
import { dialog } from "../../utils/dialog.ts";
import { describeError } from "../../account/api.ts";
import { useAccountStore } from "../../stores/account.ts";
import { useLayoutStore } from "../../stores/layout.ts";
import { useUiStore } from "../../stores/ui.ts";
import { usePanelTabs } from "../layout/tabs.ts";
import { someoneAway } from "../../game/recall.ts";
import type { RightPanel } from "../../utils/layout.ts";

export type MenuTabName = "new-game" | "during-game" | "app";

export interface MenuRow {
  /** Stable id: the row's `data-test` is `menu-item-<id>`. */
  id: string;
  label: string;
  /** The key badge ("1", "N", "ENTER"), if the row has one. */
  key?: string;
  /** An icon instead of a key badge. */
  icon?: string;
  /** The key App.vue runs this row on (lower case), if it handles one. */
  shortcut?: string;
  /** Shown to this viewer (storyteller-only rows are hidden from others). */
  shown: boolean;
  /** Greyed out when false: shown, but does nothing. */
  available: boolean;
  /** For a toggle row: whether it is on now. */
  pressed?: boolean;
  run: () => unknown;
}

export interface MenuTab {
  name: MenuTabName;
  /** The list's title bar. */
  title: string;
  /** The tab button's label and icon. */
  label: string;
  icon: string;
  rows: MenuRow[];
}

/** Every menu tab in order, with its rows (all of them, shown or not). */
export function useMenuRows(): {
  tabs: ComputedRef<MenuTab[]>;
  actions: ReturnType<typeof menuActions>;
} {
  const panels = usePanelTabs();
  const actions = menuActions(panels.right);
  const { view } = useGame();
  const ui = useUiStore();
  const layout = useLayoutStore();
  const account = useAccountStore();
  const session = useSession();

  const tabs = computed<MenuTab[]>(() => {
    const v = view.value;
    const st = isStoryteller(v);
    const seats = v.public.seats.length;
    const night = v.public.phase.time === "night";
    // a seated player's hand, or a storyteller's own in a live game (#277)
    const live = session.state.value.mode === "remote";
    const hand = myHandRaised(v);
    const history = v.grimoire?.voteHistory ?? [];
    const right = panels.right.value;
    const fullscreen =
      typeof document !== "undefined" && document.fullscreenEnabled;
    return [
      {
        name: "new-game",
        title: "New Game",
        label: "New Game",
        icon: "plus",
        rows: [
          {
            id: "gather",
            label: "Gather Your Players",
            key: "1",
            shortcut: "1",
            shown: st,
            available: true,
            run: () => ui.toggleModal("gather"),
          },
          {
            id: "edition",
            label: "Select Edition",
            key: "2",
            shortcut: "2",
            shown: st,
            available: true,
            run: () => ui.toggleModal("edition"),
          },
          {
            id: "npcs",
            label: "Add NPCs",
            key: "4",
            shortcut: "4",
            shown: st,
            available: true,
            run: () => ui.toggleModal("npc"),
          },
          {
            id: "characters",
            label: "Select Characters",
            key: "5",
            shortcut: "5",
            shown: st,
            // the roles modal needs five players to choose for
            available: townStats(v).nonTravellers >= 5,
            run: () => ui.toggleModal("roles"),
          },
          {
            id: "reveal",
            label: "Reveal Grimoire",
            key: "G",
            shortcut: "g",
            shown: st,
            // the reveal declares the winner first (if nobody has), then
            // shows the characters: greyed with none to show
            available:
              seats > 0 &&
              (v.public.result !== null ||
                Object.keys(v.grimoire?.roles ?? {}).length > 0),
            run: () => ui.openReveal(),
          },
          {
            id: "clear-grimoire",
            label: "Clear Grimoire",
            icon: "trash-can",
            shown: true,
            available: seats > 0,
            run: actions.clearGrimoire,
          },
          {
            id: "step-down",
            label: "Step down as Storyteller",
            icon: "user",
            shown: st,
            available: true,
            run: actions.stepDown,
          },
          {
            id: "leave",
            label: "Leave Game",
            key: "L",
            shortcut: "l",
            shown: true,
            available: true,
            run: actions.leaveGame,
          },
        ],
      },
      {
        name: "during-game",
        title: "During Game",
        label: "During Game",
        icon: "keyboard",
        rows: [
          {
            id: "private-chat",
            // [Enter] is App.vue's own (it is guarded differently)
            label: "Request Private Chat",
            key: "ENTER",
            shown: true,
            available: ui.isInviting || invitable(v).length > 0,
            pressed: ui.isInviting,
            run: () => (ui.isInviting = !ui.isInviting),
          },
          {
            id: "raise-hand",
            // [Space] is App.vue's own (it leaves focused buttons alone)
            label: hand ? "Lower Hand" : "Raise Hand",
            key: "SPACE",
            shown: true,
            available: toggleHandCommand(v, live) !== null,
            pressed: hand,
            run: actions.toggleHand,
          },
          {
            id: "town-square",
            label: "Show Town Square",
            key: "T",
            shortcut: "t",
            shown: true,
            // a town square needs seats to show
            available: seats > 0,
            pressed: ui.isPublic,
            run: () => ui.toggleTownSquare(),
          },
          {
            id: "phase",
            label: night ? "Go to Day Phase" : "Go to Night Phase",
            key: "N",
            shortcut: "n",
            shown: st,
            available: true,
            run: actions.togglePhase,
          },
          {
            id: "character-sheet",
            label: "Character Sheet",
            key: "C",
            shortcut: "c",
            shown: true,
            available: right.includes("characters"),
            pressed: layout.state.right === "characters",
            run: () => layout.cycleRight("characters"),
          },
          {
            id: "night-order",
            label: "Night Order Sheet",
            key: "O",
            shortcut: "o",
            shown: true,
            available: scriptRoles(v).length > 0,
            run: actions.toggleNightOrder,
          },
          {
            id: "vote-history",
            label: "Vote History",
            key: "V",
            shortcut: "v",
            shown: st,
            available: history.length > 0,
            run: () => ui.toggleModal("voteHistory"),
          },
          {
            id: "recall",
            label: "Recall to Town Square",
            key: "R",
            shortcut: "r",
            shown: st,
            // greyed with nobody away (the storyteller sees every place)
            available: st && someoneAway(v),
            run: actions.recall,
          },
          {
            id: "timer",
            label: "Set Timer",
            key: "Z",
            shortcut: "z",
            shown: st,
            available: true,
            run: () => ui.openTimer(),
          },
        ],
      },
      {
        name: "app",
        title: "App",
        label: "App",
        icon: "sliders",
        rows: [
          {
            id: "fullscreen",
            // F11 is the browser's own; the row uses the Fullscreen API
            label: "Fullscreen",
            key: "F11",
            shown: true,
            available: fullscreen,
            run: actions.toggleFullscreen,
          },
          {
            id: "settings",
            label: "Settings",
            key: "Q",
            shortcut: "q",
            shown: true,
            available: true,
            run: () => ui.toggleModal("settings"),
          },
          {
            id: "reload",
            label: "Reload App",
            icon: "arrow-rotate-right",
            shown: true,
            available: true,
            run: () => window.location.reload(),
          },
          {
            id: "logout",
            label: "Logout",
            icon: "right-from-bracket",
            shown: true,
            available: account.signedIn,
            run: actions.signOut,
          },
        ],
      },
    ];
  });
  return { tabs, actions };
}

/**
 * The row for keyboard shortcut `key` (any case) that this viewer may use
 * now, if any.
 */
export function shortcutRow(
  tabs: readonly MenuTab[],
  key: string,
): MenuRow | undefined {
  const k = key.toLocaleLowerCase();
  for (const tab of tabs) {
    const row = tab.rows.find((r) => r.shortcut === k);
    if (row) return row.shown && row.available ? row : undefined;
  }
  return undefined;
}

/** What the rows do that is more than a line: shared with the old items. */
function menuActions(rightTabs: ComputedRef<RightPanel[]>) {
  const game = useGame();
  const { view } = game;
  const session = useSession();
  const account = useAccountStore();
  const layout = useLayoutStore();
  const ui = useUiStore();
  const send = (command: Command) => sendOrToast(game, command);
  const toastError = (error: unknown) =>
    dialog.toast(error instanceof Error ? error.message : String(error), {
      type: "error",
    });

  return {
    /** Leave the live game: for this person only, everyone else stays. */
    async leaveGame() {
      if (!(await dialog.confirm("Are you sure you want to leave the game?"))) {
        return;
      }
      try {
        await session.leave();
      } catch (error) {
        toastError(error);
      }
    },
    async signOut() {
      try {
        // the live game says so itself when it ends ("signed_out")
        await account.logout();
      } catch (error) {
        dialog.toast(describeError(error), { type: "error" });
      }
    },
    /**
     * Storytellers clear every character (after a confirmation); a player
     * clears the guesses in their own notebook (not their notes).
     */
    async clearGrimoire() {
      const v = view.value;
      if (!isStoryteller(v)) {
        const notebook = myNotebook(v);
        if (!notebook) return;
        await send({
          type: "saveNotebook",
          notebook: {
            ...notebook,
            roles: {},
            reminders: {},
            alignments: {},
            bluffs: [],
          },
        });
        return;
      }
      if (
        await dialog.confirm(
          "Are you sure you want to remove all player roles?",
        )
      ) {
        await send({ type: "clearRoles" });
      }
    },
    async stepDown() {
      const v = view.value;
      if (!isStoryteller(v)) return;
      const alone =
        v.members.filter((m) => m.kind === "storyteller").length === 1;
      const ok = await dialog.confirm(
        alone
          ? "Step down? You are the only storyteller: after a while, anyone in the session can claim the role."
          : "Step down as a storyteller? You become a spectator.",
      );
      if (ok) await send({ type: "stepDown" });
    },
    /** Day to night or back (nightfall also clears the marked seat). */
    togglePhase() {
      const v = view.value;
      if (!isStoryteller(v)) return;
      const night = v.public.phase.time !== "night";
      return send({ type: "setPhase", time: night ? "night" : "day" });
    },
    toggleHand() {
      const command = toggleHandCommand(
        view.value,
        session.state.value.mode === "remote",
      );
      if (command) return send(command);
    },
    /**
     * The night order panel at the right edge (the first night's before and
     * during it, the other nights' after), opened compact, then detailed,
     * then closed (#280) like its tab. A
     * player without the night order tabs gets the night order sheet.
     */
    toggleNightOrder() {
      const open = layout.state.right;
      if (open === "firstNight" || open === "otherNights") {
        layout.cycleRight(open);
        return;
      }
      const v = view.value;
      const { number, time } = v.public.phase;
      const first = number === 0 || (number === 1 && time === "night");
      const panel = first ? "firstNight" : "otherNights";
      if (rightTabs.value.includes(panel)) {
        layout.cycleRight(panel);
      } else {
        ui.toggleModal("nightOrder");
      }
    },
    /**
     * Recall to Town Square (#244): a sound and a message for everyone away
     * from the square, asking them back. Nobody is moved.
     */
    async recall() {
      if (!isStoryteller(view.value)) return;
      if (await send({ type: "recallToTownSquare" })) {
        dialog.toast(
          "Everyone away from the town square was asked to come back.",
        );
      }
    },
    async toggleFullscreen() {
      try {
        if (document.fullscreenElement) await document.exitFullscreen();
        else await document.documentElement.requestFullscreen();
      } catch (error) {
        toastError(error);
      }
    },
  };
}
