import { createApp } from "vue";
import { createPinia } from "pinia";
import App from "./App";
import {
  configureSession,
  createGamePlugin,
  PlaceholderGameClient,
  resolveServerUrl,
  SwitchableGameClient,
} from "./game";
import { leaveIfUnjoinable } from "./game/landing.ts";
import { configureVoice } from "./game/voice";
import { resumeFromShareLink, useAccountStore } from "./stores/account.ts";
import { useUiStore } from "./stores/ui";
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
  "Check",
  "CheckSquare",
  "CloudMoon",
  "Cog",
  "CommentDots",
  "CompressAlt",
  "Comments",
  "Copy",
  "Clipboard",
  "Dice",
  "DoorOpen",
  "Envelope",
  "Dragon",
  "ExchangeAlt",
  "ExclamationTriangle",
  "ExpandAlt",
  "ExternalLinkAlt",
  "FileCode",
  "FileUpload",
  "HandPaper",
  "HandPointRight",
  "Headphones",
  "Heartbeat",
  "HourglassHalf",
  "Image",
  "Link",
  "Mask",
  "Microphone",
  "MicrophoneSlash",
  "Video",
  "VideoSlash",
  "MinusCircle",
  "Moon",
  "PaperPlane",
  "PeopleArrows",
  "PhoneSlash",
  "PlusCircle",
  "Question",
  "Random",
  "RedoAlt",
  "Search",
  "SearchMinus",
  "SearchPlus",
  "Seedling",
  "SignInAlt",
  "SignOutAlt",
  "SignLanguage",
  "Skull",
  "Square",
  "Sun",
  "TheaterMasks",
  "Times",
  "TimesCircle",
  "Tools",
  "TrashAlt",
  "Undo",
  "User",
  "UserEdit",
  "UserFriends",
  "UserPlus",
  "Users",
  "VenusMars",
  "VolumeUp",
  "VolumeMute",
  "VoteYea",
  "Wifi",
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
  },
});
// voice chat in live games whose server has it (#38)
configureVoice(game, session);
// a share link (#<session>) joins that game, once signed in; a game that
// isn't there (anymore) is explained on the landing page
const hasShareLink = !!session.pendingFromUrl();
account
  .load()
  .then(() => resumeFromShareLink(account, session))
  .then(() => hasShareLink && leaveIfUnjoinable(session));

createApp(App)
  .component("font-awesome-icon", FontAwesomeIcon)
  .use(pinia)
  .use(createGamePlugin(game))
  .use(DialogPlugin)
  .mount("#root");
