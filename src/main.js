import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App.vue";
import {
  configureSession,
  createGamePlugin,
  PlaceholderGameClient,
  resolveServerUrl,
  SwitchableGameClient,
} from "./game";
import { resumeFromLink } from "./game/landing.ts";
import { configureVoice } from "./game/voice";
import { recallNotice } from "./game/recall.ts";
import {
  resumeFromShareLink,
  takeResetToken,
  useAccountStore,
} from "./stores/account.ts";
import { useUiStore } from "./stores/ui";
import DialogPlugin from "./utils/dialog";
import { library } from "@fortawesome/fontawesome-svg-core";
import { icons } from "./utils/icons";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";

library.add(...icons);

const pinia = createPinia();
const ui = useUiStore(pinia);
// the signed-in account (GET /api/me); live games need one, and the
// landing page asks for it first
const account = useAccountStore(pinia);
// the client components use: it follows the live session (a
// RemoteGameClient) while one is hosted or joined, and shows an empty,
// unchanging game behind the landing page otherwise (#166)
const local = new PlaceholderGameClient();
const game = new SwitchableGameClient(local);
const session = configureSession({
  game,
  local,
  // the page's own origin (Vite proxies /v2 to the game server in
  // development); VITE_WS_URL overrides it
  url: resolveServerUrl(import.meta.env.VITE_WS_URL, window.location),
  remote: {
    isMuted: () => ui.isMuted,
    // a refused socket: signed out (here or elsewhere)?
    stillSignedIn: () => account.stillSignedIn(),
    // the storyteller's Recall to Town Square (#244)
    onNotify: recallNotice(game),
  },
});
// voice chat in live games whose server has it (#38)
configureVoice(game, session);
// a password-reset link (#reset=<token>, #331) opens the landing page's
// set-a-new-password form; the token leaves the address bar at once. Also
// when it is pasted into a tab that has the app open already.
takeResetToken(account);
window.addEventListener("hashchange", () => takeResetToken(account));
// a share link (#<session>) joins that game, once signed in; the landing
// page stays up until it has, and explains a game that isn't there (anymore)
account
  .load()
  .then(() =>
    resumeFromLink(() => resumeFromShareLink(account, session), session),
  );

createApp(App)
  .component("font-awesome-icon", FontAwesomeIcon)
  .use(pinia)
  .use(createGamePlugin(game))
  .use(DialogPlugin)
  .mount("#root");
