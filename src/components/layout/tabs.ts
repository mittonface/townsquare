/**
 * Which edge tabs the viewer gets now (#148), for LeftDock, RightDock and
 * anything else that must agree with them.
 */
import { computed } from "vue";
import {
  chatAvailable,
  isStoryteller,
  npcsInPlay,
  scriptRoles,
  useGame,
  useSession,
  voiceTabAvailable,
} from "../../game";
import { useAccountStore } from "../../stores/account";
import { useLayoutStore } from "../../stores/layout";
import { useUiStore } from "../../stores/ui";
import {
  leftTabs,
  rightTabs,
  type LeftPanel,
  type RightPanel,
} from "../../utils/layout";

export const LEFT_TITLES: Record<LeftPanel, string> = {
  voice: "Voice",
  text: "Text",
  npcs: "NPCs",
  bluffs: "Bluffs",
  bots: "Bots",
};

export const LEFT_ICONS: Record<LeftPanel, string> = {
  voice: "microphone",
  text: "envelope",
  npcs: "dragon",
  bluffs: "mask",
  bots: "robot",
};

export const RIGHT_TITLES: Record<RightPanel, string> = {
  characters: "Characters",
  firstNight: "First Night",
  otherNights: "Other Nights",
};

export function usePanelTabs() {
  const { view } = useGame();
  const ui = useUiStore();
  const layout = useLayoutStore();
  const session = useSession();
  const account = useAccountStore();
  const left = computed(() => {
    const v = view.value;
    const seated = v.public.seats.length > 0;
    return leftTabs({
      voice: voiceTabAvailable(v),
      text: chatAvailable(v),
      npcs: seated && (npcsInPlay(v).length > 0 || isStoryteller(v)),
      bluffs: seated && !ui.isPublic,
      // a sandbox game's storyteller (#248), even while viewing as a bot:
      // their own role, not the view's
      bots:
        v.public.sandbox === true &&
        session.state.value.role === "storyteller" &&
        account.sandboxAllowed,
    });
  });
  const right = computed(() =>
    rightTabs({
      storyteller: isStoryteller(view.value),
      showNightOrders: layout.state.showNightOrders,
      hasScript: scriptRoles(view.value).length > 0,
    }),
  );
  return { left, right };
}
