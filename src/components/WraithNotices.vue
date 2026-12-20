<script>
// Renders nothing (#354). Keeps the Wraith's Log on this client (so a
// cleared night log doesn't empty it), and tells the Wraith when it may open its eyes, and a
// woken player when the Wraith was caught watching them: toasts on their
// own screen only (the views say so to nobody else).
import {
  caughtWakes,
  myWraithMode,
  rememberWraithLog,
  useGame,
  WRAITH_CAUGHT_NOTICE,
  WRAITH_NIGHT_NOTICE,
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
          dialog.toast(WRAITH_NIGHT_NOTICE, TOAST);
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
