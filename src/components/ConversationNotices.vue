<script>
// What happens to the conversations of a live game (#125), told in toasts
// whether or not the VOICE panel (PlacesPanel.vue, in LeftDock.vue) is open:
// new invites and join requests, an approved request moving you, and
// nightfall ending player-only chats and closing the rooms. Renders nothing.
import {
  activeRules,
  CHARACTER_RULE_TEXT,
  endedAtNightfall,
  memberName,
  myInvites,
  myLocation,
  placeName,
  requestsToMyChat,
  roomClosedAtNightfall,
  useGame,
  voiceTabAvailable,
} from "../game";
import { useUiStore } from "../stores/ui";
import { dialog } from "../utils/dialog";

const TOAST = { duration: 8000 };

export default {
  render: () => null,
  setup() {
    const game = useGame();
    return { view: game.view, ui: useUiStore() };
  },
  computed: {
    available() {
      return voiceTabAvailable(this.view);
    },
  },
  watch: {
    view(after, before) {
      if (!before || !this.available) return;
      this.announce(before, after);
    },
    available(on) {
      if (!on) this.ui.isInviting = false;
    },
  },
  methods: {
    /** Toasts for what changed between two views. */
    announce(before, after) {
      // a character rule (#349) turning on or off: players only (it's the
      // storyteller's switch), and never naming the character
      if (after.me?.kind === "player") {
        const was = activeRules(before);
        const now = activeRules(after);
        for (const rule of now.filter((r) => !was.includes(r))) {
          const text = CHARACTER_RULE_TEXT[rule].turnedOn;
          if (text) dialog.toast(text, TOAST);
        }
        for (const rule of was.filter((r) => !now.includes(r))) {
          const text = CHARACTER_RULE_TEXT[rule].turnedOff;
          if (text) dialog.toast(text, TOAST);
        }
      }
      if (roomClosedAtNightfall(before, after)) {
        dialog.toast(
          "Night falls: the public rooms close, and you're back in the town square.",
          TOAST,
        );
      }
      const nightfall = endedAtNightfall(before, after);
      if (nightfall) {
        dialog.toast(
          nightfall.mine
            ? "Night falls: your private chat ended, and you're back in the town square. Only chats with a storyteller go on at night."
            : "Night falls: private chats without a storyteller ended, and everyone in them is back in the town square.",
          TOAST,
        );
      }
      const known = new Set(myInvites(before).map((i) => i.id));
      for (const invite of myInvites(after)) {
        if (known.has(invite.id)) continue;
        dialog.toast(
          `${memberName(after, invite.from)} invites you to a private chat`,
          TOAST,
        );
      }
      const asked = new Set(requestsToMyChat(before).map((r) => r.id));
      for (const request of requestsToMyChat(after)) {
        if (asked.has(request.id)) continue;
        dialog.toast(
          `${memberName(after, request.from)} asks to join your chat`,
          TOAST,
        );
      }
      // a move someone else made for us: an approved join request
      const was = myLocation(before);
      const now = myLocation(after);
      if (
        now !== null &&
        now !== was &&
        before.conversations.joinRequests.some(
          (r) => r.conversation === now && r.from === after.me?.id,
        )
      ) {
        dialog.toast(`You joined ${placeName(after, now)}`, TOAST);
      }
    },
  },
};
</script>
