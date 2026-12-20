<script>
// Renders nothing (#354). Keeps the Wraith's Log on this client (so a
// cleared night log doesn't empty it), and tells the Wraith when it may open its eyes, and a
// woken player when the Wraith was caught watching them: toasts on their
// own screen only (the views say so to nobody else). In voice (#395) it
// tells the Wraith it was pulled into a chat, and storytellers when the
// app suggests pulling it in.
import {
  caughtWakes,
  myChat,
  myWraithMode,
  newPullSuggestions,
  rememberWraithLog,
  useGame,
  WRAITH_CAUGHT_NOTICE,
  WRAITH_NIGHT_NOTICE,
  WRAITH_PULLED_NOTICE,
  WRAITH_VOICE_NIGHT_NOTICE,
} from "../game";
import { dialog } from "../utils/dialog";

const TOAST = { duration: 8000 };

export default {
  render: () => null,
  setup() {
    return { view: useGame().view };
  },
  watch: {
    view: {
      immediate: true,
      handler(after, before) {
        // the Wraith's Log keeps what it saw, cleared or not
        rememberWraithLog(after);
        if (!before || before.me?.id !== after.me?.id) return;
        if (myWraithMode(before) === null && myWraithMode(after) !== null) {
          dialog.toast(
            after.wraithStyle === "voice"
              ? WRAITH_VOICE_NIGHT_NOTICE
              : WRAITH_NIGHT_NOTICE,
            TOAST,
          );
        }
        // the Wraith in voice (#395): pulled into a chat it wasn't invited to
        const chat = myChat(after);
        if (
          after.wraithStyle === "voice" &&
          chat !== null &&
          chat !== myChat(before) &&
          !before.conversations.invites.some(
            (i) => i.conversation === chat && i.to === after.me?.id,
          )
        ) {
          dialog.toast(WRAITH_PULLED_NOTICE, TOAST);
        }
        // storytellers: a roll that caught it, an evil player, an obvious
        // Wraith: time to pull it in
        for (const text of newPullSuggestions(before, after)) {
          dialog.toast(text, TOAST);
        }
        const known = new Set(caughtWakes(before));
        if (caughtWakes(after).some((key) => !known.has(key))) {
          dialog.toast(WRAITH_CAUGHT_NOTICE, TOAST);
        }
      },
    },
  },
};
</script>
