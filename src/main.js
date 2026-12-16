import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App";
import store from "./store";
import {
  configureSession,
  createGamePlugin,
  LocalGameClient,
  SwitchableGameClient,
} from "./game";
import { useUiStore } from "./stores/ui";
import { syncUiWithVuex } from "./stores/vuexUiSync";
import DialogPlugin from "./utils/dialog";
import { library } from "@fortawesome/fontawesome-svg-core";
import { fas } from "@fortawesome/free-solid-svg-icons";
import { fab } from "@fortawesome/free-brands-svg-icons";
import { FontAwesomeIcon } from "@fortawesome/vue-fontawesome";

const faIcons = [
  "AddressCard",
  "BookOpen",
  "BookDead",
  "BroadcastTower",
  "Chair",
  "CheckSquare",
  "CloudMoon",
  "Cog",
  "Copy",
  "Clipboard",
  "Dice",
  "Dragon",
  "ExchangeAlt",
  "ExclamationTriangle",
  "FileCode",
  "FileUpload",
  "HandPaper",
  "HandPointRight",
  "Heartbeat",
  "Image",
  "Link",
  "MinusCircle",
  "PeopleArrows",
  "PlusCircle",
  "Question",
  "Random",
  "RedoAlt",
  "Search",
  "SearchMinus",
  "SearchPlus",
  "Seedling",
  "SignLanguage",
  "Skull",
  "Square",
  "TheaterMasks",
  "Times",
  "TimesCircle",
  "Tools",
  "TrashAlt",
  "Undo",
  "User",
  "UserEdit",
  "UserFriends",
  "Users",
  "VenusMars",
  "VolumeUp",
  "VolumeMute",
  "VoteYea",
  "WindowMaximize",
  "WindowMinimize",
  "YinYang",
];
const fabIcons = ["Github", "Discord"];
library.add(
  ...faIcons.map((i) => fas["fa" + i]),
  ...fabIcons.map((i) => fab["fa" + i]),
);

const pinia = createPinia();
const ui = useUiStore(pinia);
// until a component is converted it reads UI state from Vuex; see the file
syncUiWithVuex(store, ui);
// the offline grimoire, and the client components use: it follows the live
// session (a RemoteGameClient) while one is hosted or joined
const local = new LocalGameClient({ isMuted: () => ui.isMuted });
const game = new SwitchableGameClient(local);
const session = configureSession({
  game,
  local,
  // set VITE_WS_URL=ws://localhost:8001/ to use a local server (NODE_ENV=development)
  url: import.meta.env.VITE_WS_URL || "wss://clocktower.live:8001/",
  remote: { isMuted: () => ui.isMuted },
});
// a share link (#<session>) joins that game
session.resumeFromUrl();

createApp(App)
  .component("font-awesome-icon", FontAwesomeIcon)
  .use(pinia)
  .use(createGamePlugin(game))
  .use(store)
  .use(DialogPlugin)
  .mount("#root");
