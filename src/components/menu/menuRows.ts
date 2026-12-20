/**
 * The cog menu's rows (#240): three tabs (New Game, During Game, App), each
 * a titled list of rows with a key badge or an icon. The menu renders them,
 * and App.vue's keyboard shortcuts run the same rows (see ./shortcuts.ts).
 * A row's key comes from the keymap (#309), so a badge and its key always
 * agree: a row's key works only when the row is shown and available.
 */
import { computed, type ComputedRef } from "vue";
import {
  canMessageSomeone,
  invitable,
  handLabel,
  isStoryteller,
  myHandRaised,
  myNotebook,
  npcsInPlay,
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
import { useVoice } from "../../game/voice/index.ts";
import { someoneAway } from "../../game/recall.ts";
import { copyText } from "../../utils/sessionInfo.ts";
import { COMMUNITY_URL, NOTICES_URL, SOURCE_URL } from "../../utils/links.ts";
import type { RightPanel } from "../../utils/layout.ts";
import { useKeymapStore } from "../../stores/keymap.ts";
import { keyAriaName, keyLabel, type ActionId } from "../../utils/keymap.ts";

export type MenuTabName = "new-game" | "during-game" | "app";

export interface MenuRow {
  /** Stable id: the row's `data-test` is `menu-item-<id>`. */
  id: string;
  label: string;
  /** The keymap action this row runs on its key (#309), if any. */
  action?: ActionId;
  /** The key badge ("1", "N", "ENTER"), if the row's action has a key. */
  key?: string;
  /** The badge's key as `aria-keyshortcuts` names it ("Enter", "N"). */
  ariaKey?: string;
  /** An icon instead of a key badge. */
  icon?: string | string[];
  /** Shown to this viewer (storyteller-only rows are hidden from others). */
  shown: boolean;
  /** Greyed out when false: shown, but does nothing. */
  available: boolean;
  /** For a toggle row: whether it is on now. */
  pressed?: boolean;
  /**
   * A setting the row switches on and off (Secret Vote, #332): the row
   * shows its state as ON / OFF, not just a highlight.
   */
  toggle?: boolean;
  /** A link (opened in a new tab) instead of a button; `run` is unused. */
  href?: string;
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
  const keymap = useKeymapStore();
  const voice = useVoice();
  /** A row's action, and its key's badge as the keymap has it now. */
  const bound = (action: ActionId) => {
    const key = keymap.keyFor(action);
    return key === null
      ? { action }
      : { action, key: keyLabel(key), ariaKey: keyAriaName(key) };
  };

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
    const result = v.public.result;
    const settings = v.public.settings;
    const npcs = npcsInPlay(v);
    // the Gardener (without the Tor) lets the storyteller send everyone
    // their character
    const gardener =
      npcs.some((npc) => npc.id === "gardener") &&
      !npcs.some((npc) => npc.id === "tor");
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
            ...bound("gather"),
            shown: st,
            available: true,
            run: () => ui.toggleModal("gather"),
          },
          {
            id: "copy-link",
            label: "Copy Player Link",
            ...bound("copy-link"),
            icon: "copy",
            // a live game has a link; the Session panel (wifi icon) has it too
            shown: live,
            available: live,
            run: actions.copyPlayerLink,
          },
          {
            id: "edition",
            label: "Select Edition",
            ...bound("edition"),
            shown: st,
            available: true,
            run: () => ui.toggleModal("edition"),
          },
          {
            id: "npcs",
            label: "Add NPCs",
            ...bound("npcs"),
            shown: st,
            available: true,
            run: () => ui.toggleModal("npc"),
          },
          {
            id: "characters",
            label: "Select Characters",
            ...bound("characters"),
            shown: st,
            // the roles modal needs five players to choose for
            available: townStats(v).nonTravellers >= 5,
            run: () => ui.toggleModal("roles"),
          },
          {
            id: "send-characters",
            label: "Send Characters",
            ...bound("send-characters"),
            icon: "seedling",
            shown: st && gardener,
            available: true,
            run: actions.sendCharacters,
          },
          {
            id: "reveal",
            label: "Reveal Grimoire",
            ...bound("reveal"),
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
            id: "end-game-good",
            label: "End Game: Good Wins",
            ...bound("end-game-good"),
            icon: "flag-checkered",
            shown: st && !result,
            available: true,
            run: () => actions.endGame("good"),
          },
          {
            id: "end-game-evil",
            label: "End Game: Evil Wins",
            ...bound("end-game-evil"),
            icon: "flag-checkered",
            shown: st && !result,
            available: true,
            run: () => actions.endGame("evil"),
          },
          {
            id: "new-game",
            label: "New Game",
            ...bound("new-game"),
            icon: "arrow-rotate-right",
            // once a game has ended: same players, seats and script
            shown: st && !!result,
            available: true,
            run: actions.newGame,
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
            id: "storytellers",
            label: "Storytellers",
            ...bound("storytellers"),
            icon: "user-group",
            // co-storytellers: invite, remove (#332, was in Settings)
            shown: st,
            available: true,
            run: () => ui.toggleModal("storytellers"),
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
            ...bound("leave"),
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
            label: "Request Private Chat",
            ...bound("private-chat"),
            shown: true,
            // Enter's overlay (#309): voice invites, and text DMs where
            // the chat rules (#112) allow them
            available:
              ui.isInviting || invitable(v).length > 0 || canMessageSomeone(v),
            pressed: ui.isInviting,
            run: () => (ui.isInviting = !ui.isInviting),
          },
          {
            id: "raise-hand",
            label: handLabel(v),
            ...bound("raise-hand"),
            shown: true,
            available: toggleHandCommand(v, live) !== null,
            pressed: hand,
            run: actions.toggleHand,
          },
          {
            id: "lower-all-hands",
            label: "Lower All Hands",
            ...bound("lower-all-hands"),
            icon: "hands",
            // every seat's hand, and the storytellers' own (#277)
            shown: st && (seats > 0 || v.public.storytellerHands.length > 0),
            available: true,
            run: actions.lowerAllHands,
          },
          {
            id: "town-square",
            label: "Show Town Square",
            ...bound("town-square"),
            shown: true,
            // a town square needs seats to show
            available: seats > 0,
            pressed: ui.isPublic,
            run: () => ui.toggleTownSquare(),
          },
          {
            id: "phase",
            label: night ? "Go to Day Phase" : "Go to Night Phase",
            ...bound("phase"),
            shown: st,
            available: true,
            run: actions.togglePhase,
          },
          {
            id: "character-sheet",
            label: "Character Sheet",
            ...bound("character-sheet"),
            shown: true,
            available: right.includes("characters"),
            pressed: layout.state.right === "characters",
            run: () => layout.cycleRight("characters"),
          },
          {
            id: "night-order",
            label: "Night Order Sheet",
            ...bound("night-order"),
            shown: true,
            available: scriptRoles(v).length > 0,
            run: actions.toggleNightOrder,
          },
          {
            id: "vote-history",
            label: "Vote History",
            ...bound("vote-history"),
            shown: st,
            available: history.length > 0,
            run: () => ui.toggleModal("voteHistory"),
          },
          {
            id: "recall",
            label: "Recall to Town Square",
            ...bound("recall"),
            shown: st,
            // greyed with nobody away (the storyteller sees every place)
            available: st && someoneAway(v),
            run: actions.recall,
          },
          {
            id: "timer",
            label: "Set Timer",
            ...bound("timer"),
            shown: st,
            available: true,
            run: () => ui.openTimer(),
          },
          {
            id: "secret-vote",
            label: "Secret Vote",
            ...bound("secret-vote"),
            shown: st,
            available: true,
            toggle: true,
            pressed: settings.secretVote,
            run: actions.toggleSecretVote,
          },
          {
            id: "two-votes",
            label: "Voting Twice",
            ...bound("two-votes"),
            shown: st,
            available: true,
            toggle: true,
            pressed: settings.twoVotesEnabled,
            run: actions.toggleTwoVotes,
          },
          {
            // every camera in the game allowed, or all off (#129)
            id: "cameras-allowed",
            label: "Cameras",
            ...bound("cameras-allowed"),
            shown: st && voice.available.value,
            available: true,
            toggle: true,
            pressed: !v.public.cameras.off,
            run: actions.toggleCameras,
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
            ...bound("fullscreen"),
            shown: true,
            available: fullscreen,
            run: actions.toggleFullscreen,
          },
          {
            id: "settings",
            label: "Settings",
            ...bound("settings"),
            shown: true,
            available: true,
            run: () => ui.toggleModal("settings"),
          },
          {
            id: "reload",
            label: "Reload App",
            ...bound("reload"),
            icon: "arrow-rotate-right",
            shown: true,
            available: true,
            run: () => window.location.reload(),
          },
          // the old Settings > Help (#332)
          {
            id: "reference",
            label: "Reference Sheet",
            ...bound("reference"),
            icon: "address-card",
            shown: true,
            available: true,
            run: () => ui.toggleModal("reference"),
          },
          {
            id: "game-state",
            label: "Game State JSON",
            ...bound("game-state"),
            icon: "file-code",
            shown: true,
            available: true,
            run: () => ui.toggleModal("gameState"),
          },
          {
            id: "discord",
            label: "Join Unofficial Discord",
            icon: ["fab", "discord"],
            href: COMMUNITY_URL,
            shown: true,
            available: true,
            run: () => undefined,
          },
          {
            id: "source",
            label: "Source Code",
            icon: ["fab", "github"],
            href: SOURCE_URL,
            shown: true,
            available: true,
            run: () => undefined,
          },
          {
            id: "notices",
            label: "Third-Party Notices",
            icon: "file-lines",
            href: NOTICES_URL,
            shown: true,
            available: true,
            run: () => undefined,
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
    /** The link players join by (the Session panel has it too, #316). */
    async copyPlayerLink() {
      const link = session.shareUrl();
      if (!link) return;
      if (await copyText(link)) dialog.toast("Player link copied");
      else dialog.toast("Couldn't copy the link", { type: "error" });
    },
    /** Give every seated player their character (the Gardener). */
    async sendCharacters() {
      if (!isStoryteller(view.value)) return;
      const popup =
        "Do you want to distribute assigned characters to all SEATED players?";
      if (!(await dialog.confirm(popup))) return;
      if (await send({ type: "sendCharacters" })) {
        // the 2-second highlight on the seats that were told
        ui.isRolesDistributed = true;
        setTimeout(() => {
          ui.isRolesDistributed = false;
        }, 2000);
      }
    },
    /** Record the winner (the server stores the game) after a confirmation. */
    async endGame(winner: "good" | "evil") {
      const v = view.value;
      if (!isStoryteller(v) || v.public.result) return;
      const side = winner === "good" ? "Good" : "Evil";
      const popup = `End the game with ${side} winning? Everyone will see the result and the game is recorded.`;
      if (!(await dialog.confirm(popup))) return;
      await send({ type: "endGame", winner });
    },
    /** Same players, seats and script; a new game. */
    async newGame() {
      const v = view.value;
      if (!isStoryteller(v) || !v.public.result) return;
      const popup =
        "Start a new game? Characters, reminders and votes are cleared; seats and players stay.";
      if (!(await dialog.confirm(popup))) return;
      await send({ type: "resetGame" });
    },
    lowerAllHands() {
      if (!isStoryteller(view.value)) return;
      return send({ type: "lowerHands" });
    },
    toggleSecretVote() {
      const v = view.value;
      if (!isStoryteller(v)) return;
      return send({
        type: "setSetting",
        key: "secretVote",
        value: !v.public.settings.secretVote,
      });
    },
    toggleTwoVotes() {
      const v = view.value;
      if (!isStoryteller(v)) return;
      // turning it off also clears every seat's double vote
      return send({
        type: "setSetting",
        key: "twoVotesEnabled",
        value: !v.public.settings.twoVotesEnabled,
      });
    },
    /** Every camera in the game off, or on again (#129). */
    toggleCameras() {
      const v = view.value;
      if (!isStoryteller(v)) return;
      return send({ type: "setCamerasOff", off: !v.public.cameras.off });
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
