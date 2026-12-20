<template>
  <div
    id="app"
    @keyup="keyup"
    tabindex="-1"
    :class="{
      night: view.public.phase.time === 'night',
      static: ui.isStatic,
      narrow: layout.narrow,
    }"
    :style="{ backgroundImage }"
  >
    <video
      id="background"
      v-if="ui.background && ui.background.match(/\.(mp4|webm)$/i)"
      :src="ui.background"
      autoplay
      loop
    ></video>
    <div class="backdrop"></div>
    <Landing v-if="showLanding" />
    <template v-else>
      <transition name="blur">
        <Intro v-if="!view.public.seats.length"></Intro>
        <Vote v-else-if="view.public.nomination" ref="vote"></Vote>
        <!-- the pick vote (#355, #358): never with a nomination -->
        <PickVote v-else-if="view.public.pick || ui.pickSetup"></PickVote>
        <!-- roshambo (#352): never with a nomination or a pick vote -->
        <RoshamboPanel v-else-if="view.public.roshambo" />
        <TownInfo v-else></TownInfo>
      </transition>
      <TownSquare></TownSquare>
      <FocusView />
      <Menu ref="menu"></Menu>
      <EditionModal />
      <NpcModal />
      <RolesModal />
      <ReferenceModal />
      <NightOrderModal />
      <VoteHistoryModal />
      <GameStateModal />
      <SettingsModal />
      <GatherModal />
      <RevealModal />
      <ShownGrimoireModal />
      <WakePanel />
      <WakeOverlay />
      <GameResultBanner />
      <TimerModal />
      <StorytellersModal />
      <MediaSetupModal />
      <StorytellerNotices />
      <ConversationNotices />
      <WraithNotices />
      <LeftDock />
      <RightDock />
      <StatusBlock />
      <PushToTalkButton />
    </template>
    <AccountModal />
    <Gradients />
    <AppDialog />
    <span id="version">v{{ version }}</span>
  </div>
</template>

<script>
import cssUrl from "./utils/cssUrl";
import {
  computed,
  defineAsyncComponent,
  onBeforeUnmount,
  onMounted,
  watch,
} from "vue";
import {
  canMessageSomeone,
  invitable,
  isStoryteller,
  useGame,
  useSession,
} from "./game";
import { dialog } from "./utils/dialog";
import { isModalOpen, isTyping, shortcutBlocked } from "./utils/shortcuts";
import { useMenuRows } from "./components/menu/menuRows.ts";
import { useShortcuts } from "./components/menu/shortcuts.ts";
import { useKeymapStore } from "./stores/keymap.ts";
import { useVoice } from "./game/voice/index.ts";
import { bindPushToTalk } from "./game/voice/pushToTalk.ts";
import { normalizeKey } from "./utils/keymap.ts";
import { useUiStore } from "./stores/ui";
import { useLayoutStore } from "./stores/layout";
import { useAccountStore } from "./stores/account.ts";
import { version } from "../package.json";
import Landing from "./components/Landing.vue";
import { showsLanding, watchSessionNotices } from "./game/landing.ts";
import Gradients from "./components/Gradients.vue";
import AppDialog from "@/components/AppDialog.vue";

// Everything but the landing page loads on demand, so the landing page
// paints from a small entry chunk (#169)
const TownSquare = defineAsyncComponent(
  () => import("./components/TownSquare.vue"),
);
const TownInfo = defineAsyncComponent(
  () => import("./components/TownInfo.vue"),
);
const Menu = defineAsyncComponent(() => import("./components/Menu.vue"));
const RolesModal = defineAsyncComponent(
  () => import("./components/modals/RolesModal.vue"),
);
const EditionModal = defineAsyncComponent(
  () => import("./components/modals/EditionModal.vue"),
);
const Intro = defineAsyncComponent(() => import("./components/Intro.vue"));
const ReferenceModal = defineAsyncComponent(
  () => import("./components/modals/ReferenceModal.vue"),
);
const Vote = defineAsyncComponent(() => import("./components/Vote.vue"));
const PickVote = defineAsyncComponent(
  () => import("./components/PickVote.vue"),
);
const RoshamboPanel = defineAsyncComponent(
  () => import("./components/RoshamboPanel.vue"),
);
const NightOrderModal = defineAsyncComponent(
  () => import("./components/modals/NightOrderModal.vue"),
);
const NpcModal = defineAsyncComponent(
  () => import("@/components/modals/NpcModal.vue"),
);
const VoteHistoryModal = defineAsyncComponent(
  () => import("@/components/modals/VoteHistoryModal.vue"),
);
const GameStateModal = defineAsyncComponent(
  () => import("@/components/modals/GameStateModal.vue"),
);
const GatherModal = defineAsyncComponent(
  () => import("@/components/modals/GatherModal.vue"),
);
const SettingsModal = defineAsyncComponent(
  () => import("@/components/modals/SettingsModal.vue"),
);
const AccountModal = defineAsyncComponent(
  () => import("@/components/modals/AccountModal.vue"),
);
const StorytellerNotices = defineAsyncComponent(
  () => import("@/components/StorytellerNotices.vue"),
);
const FocusView = defineAsyncComponent(
  () => import("@/components/FocusView.vue"),
);
const ConversationNotices = defineAsyncComponent(
  () => import("@/components/ConversationNotices.vue"),
);
// the Wraith's and a caught player's toasts (#354)
const WraithNotices = defineAsyncComponent(
  () => import("@/components/WraithNotices.vue"),
);
const LeftDock = defineAsyncComponent(
  () => import("@/components/layout/LeftDock.vue"),
);
const RightDock = defineAsyncComponent(
  () => import("@/components/layout/RightDock.vue"),
);
const PushToTalkButton = defineAsyncComponent(
  () => import("@/components/PushToTalkButton.vue"),
);
const StatusBlock = defineAsyncComponent(
  () => import("@/components/layout/StatusBlock.vue"),
);
const RevealModal = defineAsyncComponent(
  () => import("@/components/modals/RevealModal.vue"),
);
const ShownGrimoireModal = defineAsyncComponent(
  () => import("@/components/modals/ShownGrimoireModal.vue"),
);
// night wakes (#389): the storyteller's panel, the woken player's overlay
const WakePanel = defineAsyncComponent(
  () => import("@/components/modals/WakePanel.vue"),
);
const WakeOverlay = defineAsyncComponent(
  () => import("@/components/WakeOverlay.vue"),
);
const GameResultBanner = defineAsyncComponent(
  () => import("@/components/GameResultBanner.vue"),
);
const TimerModal = defineAsyncComponent(
  () => import("@/components/modals/TimerModal.vue"),
);
const StorytellersModal = defineAsyncComponent(
  () => import("@/components/modals/StorytellersModal.vue"),
);
const MediaSetupModal = defineAsyncComponent(
  () => import("@/components/modals/MediaSetupModal.vue"),
);

export default {
  components: {
    AccountModal,
    StorytellerNotices,
    ConversationNotices,
    WraithNotices,
    LeftDock,
    RightDock,
    StatusBlock,
    PushToTalkButton,
    RevealModal,
    ShownGrimoireModal,
    WakePanel,
    WakeOverlay,
    GameResultBanner,
    TimerModal,
    StorytellersModal,
    MediaSetupModal,
    AppDialog,
    GameStateModal,
    SettingsModal,
    GatherModal,
    VoteHistoryModal,
    NpcModal,
    NightOrderModal,
    Vote,
    PickVote,
    RoshamboPanel,
    ReferenceModal,
    Intro,
    Landing,
    TownInfo,
    TownSquare,
    Menu,
    EditionModal,
    RolesModal,
    Gradients,
    FocusView,
  },
  setup() {
    const game = useGame();
    const session = useSession();
    // an open game ending with an error, or the server going offline
    // during one, says so once (the landing page explains its own); the
    // watchers stop with the component
    const account = useAccountStore();
    watchSessionNotices({
      toast: dialog.toast,
      offline: () => account.offline,
      session,
    });
    const landingShown = computed(() => showsLanding(session));
    const ui = useUiStore();
    // push to talk (#303): held from keydown, so not in keyup() below
    const keymap = useKeymapStore();
    let unbindPushToTalk = () => {};
    onMounted(() => {
      unbindPushToTalk = bindPushToTalk({
        voice: useVoice(),
        key: () => keymap.keyFor("mute"),
        blocked: (event) =>
          landingShown.value || shortcutBlocked(event, ui.modals),
      });
    });
    onBeforeUnmount(() => unbindPushToTalk());
    // the first time someone who may speak joins voice in this browser, the
    // private microphone and camera setup shows first (#308): voice waits
    watch(
      () => useVoice().setupNeeded.value,
      (needed) => {
        if (needed) ui.openMediaSetup("join");
      },
      { immediate: true },
    );
    return {
      shortcuts: useShortcuts(useMenuRows().tabs),
      landingShown,
      ui,
      layout: useLayoutStore(),
      view: game.view,
    };
  },
  data() {
    return {
      version,
    };
  },
  computed: {
    /**
     * The landing page (sign in, then join or host) shows whenever no live
     * game is open, and while one is being joined. The offline grimoire has
     * no way in from there.
     */
    showLanding() {
      return this.landingShown;
    },
    /**
     * Enter's overlay (#309) has something to offer: someone to invite to a
     * private voice chat, or to send a text DM.
     */
    canInvite() {
      return invitable(this.view).length > 0 || canMessageSomeone(this.view);
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    backgroundImage() {
      const { background, isImageOptIn } = this.ui;
      const { edition } = this.view.public.script;
      if (background) return cssUrl(background);
      if (edition.background && isImageOptIn) return cssUrl(edition.background);
      return "";
    },
  },
  watch: {
    // nobody left to invite or message (a spectator, everyone asked):
    // invite mode ends
    canInvite(can) {
      if (!can) this.ui.isInviting = false;
    },
  },
  mounted() {
    document.addEventListener("click", this.clickAway);
  },
  beforeUnmount() {
    document.removeEventListener("click", this.clickAway);
  },
  methods: {
    keyup(event) {
      if (this.showLanding) return;
      const key = normalizeKey(event.key);
      if (key === "escape") {
        // Escape closes things, so it isn't a guarded shortcut; but never
        // while typing (the field's own Escape), or with ctrl or meta held
        if (isTyping(event.target) || event.ctrlKey || event.metaKey) return;
        // with nothing else to close and focus on nothing in particular,
        // Escape leaves the town square view (#243; the card's own button
        // handles it when focused)
        if (
          this.ui.isPublic &&
          !isModalOpen(this.ui.modals) &&
          (event.target === this.$el || event.target === document.body)
        ) {
          this.ui.toggleTownSquare(false);
        }
        this.ui.isInviting = false;
        this.ui.toggleModal();
        return;
      }
      // one guard for every other key: typing, modifiers, an open modal,
      // and Enter / Space on something they press themselves
      if (shortcutBlocked(event, this.ui.modals)) return;
      if (key === "arrowup" || key === "arrowdown") {
        // fixed keys: vote while a nomination is open
        if (this.view.public.nomination) {
          /** @type {{ vote(yes: boolean): unknown } | undefined} */ (
            this.$refs.vote
          )?.vote(key === "arrowup");
        }
        return;
      }
      // the keymap (#309): a key runs its action when the viewer has it and
      // it is available (storyteller-only rows for storytellers)
      this.shortcuts.runKey(key);
    },
    /** A click anywhere but on the invite buttons ends invite mode. */
    clickAway(event) {
      if (!this.ui.isInviting) return;
      if (event.target?.closest?.("[data-invite-keep]")) return;
      this.ui.isInviting = false;
    },
  },
};
</script>

<style lang="scss">
@import "vars";

@font-face {
  font-family: "Papyrus";
  src: url("assets/fonts/papyrus.woff2") format("woff2");
  font-display: swap;
}

@font-face {
  font-family: PiratesBay;
  src: url("assets/fonts/piratesbay.woff2") format("woff2");
  font-display: swap;
}

// The layout was built on Font Awesome 5's icons: as wide as their glyphs
// (Font Awesome 7 makes every icon 1.25em wide by default), and sized like
// everything else here, padding included (7 sets content-box on them)
:root {
  --fa-width: auto;
}
.svg-inline--fa {
  box-sizing: border-box;
}

html,
body {
  font-size: 1.2em;
  line-height: 1.4;
  background: url("assets/background.webp") center center;
  background-size: cover;
  color: white;
  height: 100%;
  font-family: "Roboto Condensed", sans-serif;
  -webkit-font-smoothing: antialiased;
  -moz-osx-font-smoothing: grayscale;
  padding: 0;
  margin: 0;
  overflow: hidden;
}

@import "media";

* {
  box-sizing: border-box;
  position: relative;
  user-select: none;
}

a {
  color: $townsfolk;
  &:hover {
    color: $demon;
  }
}

h1,
h2,
h3,
h4,
h5 {
  margin: 0;
  text-align: center;
  font-family: PiratesBay, sans-serif;
  letter-spacing: 1px;
  font-weight: normal;
}

ul {
  list-style-type: none;
  margin: 0;
  padding: 0;
}

// Vue 3 mounts inside #root rather than replacing it
#root,
#app {
  height: 100%;
  // Nothing in the app is meant to extend past the window, but the cog
  // menu's closed panel does (turned away, off the right edge). Clipped,
  // the page can't be scrolled sideways (overflow: hidden on <body> still
  // scrolls when focus or a click moves into view), which left the panel
  // drawn on screen and the whole UI shifted left (#273).
  overflow: clip;
}

#app {
  background-position: center center;
  background-size: cover;
  display: flex;
  align-items: center;
  align-content: center;
  justify-content: center;

  // room for the edge tabs (src/components/layout, #148), and for a docked
  // panel beside them: the circle, town info and vote move aside so a panel
  // never covers them. On a narrow screen a panel is a sheet below the
  // circle instead.
  &:has(.edge-tabs) {
    padding-left: $edge-tab-width;
    padding-right: $edge-tab-width;
  }
  &:has(.left-frame) {
    padding-left: calc(#{$panel-width} + #{$edge-tab-width} + 24px);
  }
  &:has(.right-frame) {
    padding-right: calc(#{$panel-width} + #{$edge-tab-width} + 24px);
  }
  &.narrow {
    &:has(.left-frame),
    &:has(.right-frame) {
      padding-left: $edge-tab-width;
      padding-right: $edge-tab-width;
      padding-bottom: calc(#{$panel-height} + 20px);
      // the sheet takes the bottom corner: the status block steps aside
      .status-block {
        display: none;
      }
    }
  }

  // disable all animations
  &.static *,
  &.static *:after,
  &.static *:before {
    transition: none !important;
    animation: none !important;
  }
}

// bottom centre: the status block (#148) has the bottom-right corner and
// the left panels the bottom-left
#version {
  position: absolute;
  left: 50%;
  bottom: 2px;
  transform: translateX(-50%);
  font-size: 60%;
  opacity: 0.5;
}

.blur-enter-active,
.blur-leave-active {
  transition: all 250ms;
  filter: blur(0);
}
.blur-enter-from,
.blur-leave-to {
  opacity: 0;
  filter: blur(20px);
}

// Buttons
.button-group {
  display: flex;
  align-items: center;
  justify-content: center;
  align-content: center;
  .button {
    margin: 5px 0;
    border-radius: 0;
    &:first-child {
      border-top-left-radius: 15px;
      border-bottom-left-radius: 15px;
    }
    &:last-child {
      border-top-right-radius: 15px;
      border-bottom-right-radius: 15px;
    }
  }
}
// a real <button> looks as the div it replaces did, with a visible focus ring
button.button {
  font: inherit;
  font-weight: bold;
  &:focus-visible {
    outline: 2px solid #008cf7;
  }
}
.button {
  padding: 0;
  border: solid 0.125em transparent;
  border-radius: 15px;
  box-shadow:
    inset 0 1px 1px #9c9c9c,
    0 0 10px #000;
  background:
    radial-gradient(at 0 -15%, rgba(#fff, 0.07) 70%, rgba(#fff, 0) 71%) 0 0/ 80%
      90% no-repeat padding-box,
    linear-gradient(#4e4e4e, #040404) padding-box,
    linear-gradient(#292929, #010101) border-box;
  color: white;
  font-weight: bold;
  text-shadow: 1px 1px rgba(0, 0, 0, 0.5);
  line-height: 170%;
  margin: 5px auto;
  cursor: pointer;
  transition: all 200ms;
  white-space: nowrap;
  &:hover {
    color: red;
  }
  &.disabled {
    color: gray;
    cursor: default;
    opacity: 0.75;
  }
  &:before,
  &:after {
    content: " ";
    display: inline-block;
    width: 10px;
    height: 10px;
  }
  &.townsfolk {
    background:
      radial-gradient(
          at 0 -15%,
          rgba(255, 255, 255, 0.07) 70%,
          rgba(255, 255, 255, 0) 71%
        )
        0 0/80% 90% no-repeat padding-box,
      linear-gradient(#0031ad, rgba(5, 0, 0, 0.22)) padding-box,
      linear-gradient(#292929, #001142) border-box;
    box-shadow:
      inset 0 1px 1px #002c9c,
      0 0 10px #000;
    &:hover:not(.disabled) {
      color: #008cf7;
    }
  }
  &.demon {
    background:
      radial-gradient(
          at 0 -15%,
          rgba(255, 255, 255, 0.07) 70%,
          rgba(255, 255, 255, 0) 71%
        )
        0 0/80% 90% no-repeat padding-box,
      linear-gradient(#ad0000, rgba(5, 0, 0, 0.22)) padding-box,
      linear-gradient(#292929, #420000) border-box;
    box-shadow:
      inset 0 1px 1px #9c0000,
      0 0 10px #000;
  }
}

/* video background */
video#background {
  position: absolute;
  width: 100%;
  height: 100%;
  object-fit: cover;
}

/* Night phase backdrop */
#app > .backdrop {
  position: absolute;
  left: 0;
  right: 0;
  bottom: 0;
  top: 0;
  pointer-events: none;
  background: black;
  background: linear-gradient(
    180deg,
    rgba(0, 0, 0, 1) 0%,
    rgba(1, 22, 46, 1) 50%,
    rgba(0, 39, 70, 1) 100%
  );
  opacity: 0;
  transition: opacity 1s ease-in-out;
  &:after {
    content: " ";
    display: block;
    width: 100%;
    padding-right: 2000px;
    height: 100%;
    background: url("assets/clouds.webp") repeat;
    background-size: 2000px auto;
    animation: move-background 120s linear infinite;
    opacity: 0.3;
  }
}

@keyframes move-background {
  from {
    transform: translate3d(-2000px, 0px, 0px);
  }
  to {
    transform: translate3d(0px, 0px, 0px);
  }
}

#app.night > .backdrop {
  opacity: 0.5;
}
</style>
