<template>
  <div id="controls" data-test="controls">
    <!-- Vue 3 drops whitespace after an interpolation that ends an element,
         so the counters add their trailing space explicitly -->
    <button
      type="button"
      class="nomlog-summary"
      data-test="vote-history-toggle"
      v-show="isStoryteller && history.length"
      @click="ui.toggleModal('voteHistory')"
      :title="historyTitle"
      :aria-label="`Vote history: ${historyTitle}`"
    >
      <font-awesome-icon icon="book-skull" />
      {{ history.length + " " }}
    </button>
    <VoiceToggles />
    <button
      type="button"
      class="session"
      data-test="session-indicator"
      :class="{
        spectator: !isStoryteller,
        reconnecting: live.reconnecting,
      }"
      :data-status="
        live.connected
          ? 'connected'
          : live.reconnecting
            ? 'reconnecting'
            : 'connecting'
      "
      :data-role="isStoryteller ? 'storyteller' : 'player'"
      @click="leaveSession"
      :title="sessionTitle"
      :aria-label="`Leave session: ${sessionTitle}`"
    >
      <font-awesome-icon icon="wifi" />
      <span class="count" data-test="connected-count">{{
        connectedCount
      }}</span>
    </button>
    <div class="menu" data-test="menu" :class="{ open: ui.isMenuOpen }">
      <button
        type="button"
        class="toggle"
        data-test="menu-toggle"
        aria-label="Menu"
        aria-controls="menu-items"
        :aria-expanded="ui.isMenuOpen ? 'true' : 'false'"
        @click="ui.toggleMenu()"
      >
        <font-awesome-icon icon="gear" />
      </button>
      <!-- closed, the list is turned away: out of the tab order too -->
      <ul id="menu-items" :inert="!ui.isMenuOpen">
        <li class="tabs">
          <template v-for="t in tabs" :key="t.name">
            <button
              v-if="!t.storyteller || isStoryteller"
              type="button"
              :class="{ active: tab === t.name }"
              :data-test="`menu-tab-${t.name}`"
              :aria-label="t.label"
              :title="t.label"
              :aria-pressed="pressed(tab === t.name)"
              @click="tab = t.name"
            >
              <font-awesome-icon :icon="t.icon" />
            </button>
          </template>
        </li>

        <template v-if="tab === 'grimoire'">
          <!-- Grimoire -->
          <li class="headline">Grimoire</li>
          <li v-if="seats.length">
            <button type="button" class="item" @click="ui.toggleGrimoire()">
              <template v-if="!ui.isPublic">Hide</template>
              <template v-if="ui.isPublic">Show</template>
              <em>[G]</em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button type="button" class="item" @click="toggleNight">
              <template v-if="!isNight">Switch to Night</template>
              <template v-if="isNight">Switch to Day</template>
              <em>[S]</em>
            </button>
          </li>
          <li v-if="isStoryteller && seats.length">
            <button
              type="button"
              class="item"
              data-test="menu-reveal-grimoire"
              @click="ui.openReveal()"
            >
              Reveal Grimoire
              <em><font-awesome-icon icon="flag-checkered" /></em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button
              type="button"
              class="item"
              data-test="menu-set-timer"
              @click="ui.openTimer()"
            >
              Set Timer
              <em><font-awesome-icon icon="stopwatch" /></em>
            </button>
          </li>
          <li v-if="seats.length && isStoryteller">
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isNightOrder)"
              @click="ui.toggleNightOrder()"
            >
              Night Order
              <em>
                <font-awesome-icon
                  :icon="['fas', ui.isNightOrder ? 'square-check' : 'square']"
                />
              </em>
            </button>
          </li>
          <li v-if="!isStoryteller">
            <button
              type="button"
              class="item"
              data-test="show-night-orders"
              :aria-pressed="pressed(layout.state.showNightOrders)"
              @click="layout.toggleNightOrders()"
            >
              Show Night Order Tabs
              <em>
                <font-awesome-icon
                  :icon="[
                    'fas',
                    layout.state.showNightOrders ? 'square-check' : 'square',
                  ]"
                />
              </em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              data-test="reset-layout"
              @click="layout.reset()"
            >
              <small>Reset Panel Layout</small>
              <em><font-awesome-icon icon="arrow-rotate-left" /></em>
            </button>
          </li>
          <li v-if="seats.length" class="stepper" data-test="zoom">
            Zoom
            <em>
              <button
                type="button"
                class="icon"
                data-test="zoom-out"
                aria-label="Zoom out"
                title="Zoom out"
                @click="ui.setZoom(ui.zoom - 1)"
              >
                <font-awesome-icon icon="magnifying-glass-minus" />
              </button>
              {{ Math.round(100 + ui.zoom * 10) }}%
              <button
                type="button"
                class="icon"
                data-test="zoom-in"
                aria-label="Zoom in"
                title="Zoom in"
                @click="ui.setZoom(ui.zoom + 1)"
              >
                <font-awesome-icon icon="magnifying-glass-plus" />
              </button>
            </em>
          </li>
          <li>
            <button type="button" class="item" @click="setBackground">
              Background Image
              <em><font-awesome-icon icon="image" /></em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isArtUnofficial)"
              @click="ui.toggleUnofficial()"
            >
              <small>Use Unofficial Art</small>
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    ui.isArtUnofficial ? 'square-check' : 'square',
                  ]"
              /></em>
            </button>
          </li>
          <li v-if="isCustomScript">
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isImageOptIn)"
              @click="imageOptIn"
            >
              <small>Show Custom Images</small>
              <em
                ><font-awesome-icon
                  :icon="['fas', ui.isImageOptIn ? 'square-check' : 'square']"
              /></em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isStatic)"
              @click="ui.toggleStatic()"
            >
              Disable Animations
              <em
                ><font-awesome-icon
                  :icon="['fas', ui.isStatic ? 'square-check' : 'square']"
              /></em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isMuted)"
              @click="ui.toggleMuted()"
            >
              Mute Sounds
              <em
                ><font-awesome-icon
                  :icon="['fas', ui.isMuted ? 'volume-xmark' : 'volume-high']"
              /></em>
            </button>
          </li>
        </template>

        <template v-if="tab === 'session'">
          <!-- Session -->
          <li class="headline">
            {{ !isStoryteller ? "Playing" : "Hosting" }}
          </li>
          <li v-if="account.account" class="account">
            <button
              type="button"
              class="item"
              data-test="account-menu"
              @click="account.openAccount()"
            >
              <small>Signed in as</small>
              <em>{{ account.account.displayName }}</em>
            </button>
          </li>
          <li v-else-if="account.available">
            <button
              type="button"
              class="item"
              data-test="sign-in-menu"
              @click="account.openAccount()"
            >
              Sign In / Register
              <em><font-awesome-icon icon="user" /></em>
            </button>
          </li>
          <li v-if="live.ping">
            <small>
              <template v-if="!isStoryteller"> Delay to Host </template>
              <template v-else> Delay to Players </template>
            </small>
            <em>{{ live.ping }}ms</em>
          </li>
          <li>
            <button type="button" class="item" @click="copySessionUrl">
              Copy Player Link
              <em><font-awesome-icon icon="copy" /></em>
            </button>
          </li>
          <li v-if="isStoryteller && showSendCharacters">
            <button type="button" class="item" @click="sendCharacters">
              Send Characters
              <em><font-awesome-icon icon="seedling" /></em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('voteHistory')"
            >
              Vote History<em>[V]</em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button
              type="button"
              class="item"
              data-test="secret-vote"
              :aria-pressed="pressed(view.public.settings.secretVote)"
              @click="setSecretVote"
            >
              Secret Vote
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.settings.secretVote ? 'square-check' : 'square',
                  ]"
              /></em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button
              type="button"
              class="item"
              data-test="two-votes"
              :aria-pressed="pressed(view.public.settings.twoVotesEnabled)"
              @click="setTwoVotes"
            >
              Voting Twice
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.settings.twoVotesEnabled
                      ? 'square-check'
                      : 'square',
                  ]"
              /></em>
            </button>
          </li>
          <li v-if="isStoryteller && voiceAvailable">
            <button
              type="button"
              class="item"
              data-test="cameras-allowed"
              :aria-pressed="pressed(!view.public.cameras.off)"
              @click="setCamerasOff"
            >
              Cameras
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.cameras.off ? 'square' : 'square-check',
                  ]"
              /></em>
            </button>
          </li>
          <template v-if="isStoryteller">
            <template v-if="!view.public.result">
              <li>
                <button
                  type="button"
                  class="item"
                  data-test="end-game-good"
                  @click="endGame('good')"
                >
                  End Game: Good Wins
                  <em><font-awesome-icon icon="flag-checkered" /></em>
                </button>
              </li>
              <li>
                <button
                  type="button"
                  class="item"
                  data-test="end-game-evil"
                  @click="endGame('evil')"
                >
                  End Game: Evil Wins
                  <em><font-awesome-icon icon="flag-checkered" /></em>
                </button>
              </li>
            </template>
            <li v-else>
              <button
                type="button"
                class="item"
                data-test="new-game"
                @click="newGame"
              >
                New Game
                <em><font-awesome-icon icon="arrow-rotate-right" /></em>
              </button>
            </li>
          </template>
          <li>
            <button
              type="button"
              class="item"
              data-test="leave-session"
              @click="leaveSession"
            >
              Leave Session
              <em>{{ live.sessionId }}</em>
            </button>
          </li>
          <li v-if="account.signedIn">
            <button
              type="button"
              class="item"
              data-test="sign-out-menu"
              @click="signOut"
            >
              Sign Out
            </button>
          </li>
        </template>

        <template v-if="tab === 'players' && isStoryteller">
          <!-- Users -->
          <li class="headline">Players</li>
          <!-- the quick seat count: empty seats, no names to type -->
          <li class="stepper" data-test="seat-count">
            Seats
            <em>
              <button
                type="button"
                class="icon"
                data-test="remove-seat"
                title="Remove an empty seat"
                aria-label="Remove an empty seat"
                :class="{ disabled: !hasEmptySeat }"
                :aria-disabled="hasEmptySeat ? 'false' : 'true'"
                @click.stop="removeEmptySeat"
              >
                <font-awesome-icon icon="circle-minus" />
              </button>
              <span class="count">{{ seats.length }}</span>
              <button
                type="button"
                class="icon"
                data-test="add-seat"
                title="Add an empty seat [A]"
                aria-label="Add an empty seat"
                :class="{ disabled: seats.length >= maxSeats }"
                :aria-disabled="seats.length >= maxSeats ? 'true' : 'false'"
                @click.stop="addEmptySeat"
              >
                <font-awesome-icon icon="circle-plus" />
              </button>
            </em>
          </li>
          <li v-if="seats.length">
            <button type="button" class="item" @click="lowerHands">
              Lower All Hands
              <em><font-awesome-icon icon="hands" /></em>
            </button>
          </li>
          <li v-if="seats.length > 2">
            <button type="button" class="item" @click="randomizeSeatings">
              Randomize
              <em><font-awesome-icon icon="dice" /></em>
            </button>
          </li>
          <li v-if="seats.length">
            <button type="button" class="item" @click="clearPlayers">
              Remove All
              <em><font-awesome-icon icon="trash-can" /></em>
            </button>
          </li>
        </template>

        <!-- Co-storytellers (live games): StorytellerList.vue -->
        <StorytellerList v-if="tab === 'storytellers'" />

        <template v-if="tab === 'characters'">
          <!-- Characters -->
          <li class="headline">Characters</li>
          <li v-if="isStoryteller">
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('edition')"
            >
              Select Edition
              <em>[E]</em>
            </button>
          </li>
          <li v-if="isStoryteller && seats.length > 4">
            <button type="button" class="item" @click="ui.toggleModal('roles')">
              Choose & Assign
              <em>[C]</em>
            </button>
          </li>
          <li v-if="isStoryteller">
            <button type="button" class="item" @click="ui.toggleModal('npc')">
              Add NPCs
              <em><font-awesome-icon icon="dragon" /></em>
            </button>
          </li>
          <li v-if="seats.length">
            <button type="button" class="item" @click="clearRoles">
              Clear All
              <em><font-awesome-icon icon="trash-can" /></em>
            </button>
          </li>
        </template>

        <template v-if="tab === 'help'">
          <!-- Help -->
          <li class="headline">Help</li>
          <li>
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('reference')"
            >
              Reference Sheet
              <em>[R]</em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('nightOrder')"
            >
              Night Order Sheet
              <em>[N]</em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('gameState')"
            >
              Game State JSON
              <em><font-awesome-icon icon="file-code" /></em>
            </button>
          </li>
          <li>
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isMockAssignmentsAllowed)"
              @click="ui.toggleMockAssignments()"
            >
              Mock Assignments
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    ui.isMockAssignmentsAllowed ? 'square-check' : 'square',
                  ]"
              /></em>
            </button>
          </li>
          <li>
            <a class="item" href="https://discord.gg/botc" target="_blank">
              <small>Join Unofficial Discord</small>
              <em><font-awesome-icon :icon="['fab', 'discord']" /></em>
            </a>
          </li>
          <li>
            <a
              class="item"
              href="https://github.com/nicholas-eden/townsquare"
              target="_blank"
            >
              Source Code
              <em><font-awesome-icon :icon="['fab', 'github']" /></em>
            </a>
          </li>
        </template>
      </ul>
    </div>
  </div>
</template>

<script>
import {
  isStoryteller,
  myNotebook,
  lastEmptySeat,
  npcsInPlay,
  sendOrToast,
  useGame,
  useSession,
} from "../game";
import { useAccountStore } from "../stores/account.ts";
import { useUiStore } from "../stores/ui";
import { useLayoutStore } from "../stores/layout";
import { describeError } from "../account/api.ts";
import StorytellerList from "./StorytellerList.vue";
import VoiceToggles from "./VoiceToggles.vue";
import { useVoice } from "../game/voice";

const MAX_SEATS = 20;

/** The menu's tabs, in order; some only for storytellers. */
const TABS = [
  { name: "grimoire", icon: "book-open", label: "Grimoire" },
  { name: "session", icon: "tower-broadcast", label: "Live session" },
  { name: "players", icon: "users", label: "Players", storyteller: true },
  {
    name: "storytellers",
    icon: "user-group",
    label: "Storytellers",
    storyteller: true,
  },
  { name: "characters", icon: "masks-theater", label: "Characters" },
  { name: "help", icon: "question", label: "Help" },
];

/** A shuffled copy (Fisher-Yates), leaving the original untouched. */
const shuffled = (list) => {
  const copy = [...list];
  for (let i = copy.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [copy[i], copy[j]] = [copy[j], copy[i]];
  }
  return copy;
};

export default {
  components: { StorytellerList, VoiceToggles },
  setup() {
    const game = useGame();
    const session = useSession();
    return {
      game,
      view: game.view,
      ui: useUiStore(),
      layout: useLayoutStore(),
      account: useAccountStore(),
      voiceAvailable: useVoice().available,
      session,
      live: session.state, // the live session: id, ping, reconnecting
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return {
      tab: "grimoire",
    };
  },
  computed: {
    tabs() {
      return TABS;
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    historyTitle() {
      const n = this.history.length;
      return `${n} recent ${n == 1 ? "nomination" : "nominations"}`;
    },
    sessionTitle() {
      const n = this.connectedCount;
      const ping = this.live.ping ? ` (${this.live.ping}ms latency)` : "";
      return `${n} ${n === 1 ? "person" : "people"} connected to this session${ping}. Click to leave.`;
    },
    seats() {
      return this.view.public.seats;
    },
    maxSeats() {
      return MAX_SEATS;
    },
    /** Whether "-" has a seat to remove (as the engine's removeEmptySeat). */
    hasEmptySeat() {
      return !this.view.public.nomination && lastEmptySeat(this.view) !== null;
    },
    isNight() {
      return this.view.public.phase.time === "night";
    },
    isCustomScript() {
      return this.view.public.script.edition.id === "custom";
    },
    history() {
      return this.view.grimoire?.voteHistory ?? [];
    },
    /** Everyone connected to the live game, the viewer included. */
    connectedCount() {
      return this.view.members.filter(
        (m) => m.connected || m.id === this.view.me?.id,
      ).length;
    },
    showSendCharacters() {
      const npcs = npcsInPlay(this.view);
      return (
        npcs.some((npc) => npc.id === "gardener") &&
        !npcs.some((npc) => npc.id === "tor")
      );
    },
  },
  methods: {
    /** aria-pressed for a toggle item. */
    pressed(on) {
      return on ? "true" : "false";
    },
    toastError(error) {
      this.$dialog.toast(
        error instanceof Error ? error.message : String(error),
        {
          type: "error",
        },
      );
    },
    async setBackground() {
      const background = await this.$dialog.prompt(
        "Enter custom background URL",
      );
      if (background || background === "") this.ui.setBackground(background);
    },
    async signOut() {
      try {
        // the live game says so itself when it ends ("signed_out")
        await this.account.logout();
      } catch (error) {
        this.$dialog.toast(describeError(error), { type: "error" });
      }
    },
    copySessionUrl() {
      const link = this.session.shareUrl();
      if (link) navigator.clipboard.writeText(link);
    },
    async sendCharacters() {
      if (!this.isStoryteller) return;
      const popup =
        "Do you want to distribute assigned characters to all SEATED players?";
      if (!(await this.$dialog.confirm(popup))) return;
      if (await this.send({ type: "sendCharacters" })) {
        // the 2-second highlight on the seats that were told
        this.ui.isRolesDistributed = true;
        setTimeout(() => {
          this.ui.isRolesDistributed = false;
        }, 2000);
      }
    },
    /** Record the winner (the server stores the game) after a confirmation. */
    async endGame(winner) {
      if (!this.isStoryteller || this.view.public.result) return;
      const side = winner === "good" ? "Good" : "Evil";
      const popup = `End the game with ${side} winning? Everyone will see the result and the game is recorded.`;
      if (!(await this.$dialog.confirm(popup))) return;
      await this.send({ type: "endGame", winner });
    },
    /** Same players, seats and script; a new game. */
    async newGame() {
      if (!this.isStoryteller || !this.view.public.result) return;
      const popup =
        "Start a new game? Characters, reminders and votes are cleared; seats and players stay.";
      if (!(await this.$dialog.confirm(popup))) return;
      await this.send({ type: "resetGame" });
    },
    async imageOptIn() {
      const popup =
        "Are you sure you want to allow custom images? A malicious script file author might track your IP address this way.";
      if (this.ui.isImageOptIn || (await this.$dialog.confirm(popup))) {
        this.ui.toggleImageOptIn();
      }
    },
    async leaveSession() {
      if (
        await this.$dialog.confirm(
          "Are you sure you want to leave the active live game?",
        )
      ) {
        try {
          await this.session.leave();
        } catch (error) {
          this.toastError(error);
        }
      }
    },
    /** "+": one more empty, unnamed seat for a player to claim. */
    async addEmptySeat() {
      if (!this.isStoryteller) return;
      if (this.view.public.seats.length >= MAX_SEATS) return;
      await this.send({ type: "addSeat" });
    },
    /** "-": the last empty seat goes; occupied seats stay. */
    async removeEmptySeat() {
      if (!this.isStoryteller || !this.hasEmptySeat) return;
      await this.send({ type: "removeEmptySeat" });
    },
    async lowerHands() {
      if (!this.isStoryteller) return;
      await this.send({ type: "lowerHands" });
    },
    async randomizeSeatings() {
      if (!this.isStoryteller) return;
      if (
        await this.$dialog.confirm(
          "Are you sure you want to randomize seatings?",
        )
      ) {
        await this.send({
          type: "randomizeSeats",
          order: shuffled(this.view.public.seats),
        });
      }
    },
    async clearPlayers() {
      if (!this.isStoryteller) return;
      if (
        await this.$dialog.confirm(
          "Are you sure you want to remove all players?",
        )
      ) {
        // also aborts a vote in progress and resets the bluffs
        await this.send({ type: "clearSeats" });
      }
    },
    async clearRoles() {
      if (!this.isStoryteller) {
        // a player clears the guesses in their own notebook (not their notes)
        const notebook = myNotebook(this.view);
        if (!notebook) return;
        await this.send({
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
        await this.$dialog.confirm(
          "Are you sure you want to remove all player roles?",
        )
      ) {
        await this.send({ type: "clearRoles" });
      }
    },
    async toggleNight() {
      if (!this.isStoryteller) return;
      const night = !this.isNight;
      // nightfall also clears the marked seat
      await this.send({ type: "setPhase", time: night ? "night" : "day" });
    },
    /** Every camera in the game off, or on again (#129). */
    async setCamerasOff() {
      if (!this.isStoryteller) return;
      await this.send({
        type: "setCamerasOff",
        off: !this.view.public.cameras.off,
      });
    },
    async setTwoVotes() {
      if (!this.isStoryteller) return;
      const enabled = !this.view.public.settings.twoVotesEnabled;
      // turning it off also clears every seat's double vote
      await this.send({
        type: "setSetting",
        key: "twoVotesEnabled",
        value: enabled,
      });
    },
    setSecretVote() {
      if (!this.isStoryteller) return;
      return this.send({
        type: "setSetting",
        key: "secretVote",
        value: !this.view.public.settings.secretVote,
      });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// success animation
@keyframes greenToWhite {
  from {
    color: green;
  }
  to {
    color: white;
  }
}

// Controls
#controls {
  position: absolute;
  right: 3px;
  top: 3px;
  text-align: right;
  padding-right: 50px;
  z-index: 75;

  svg {
    filter: drop-shadow(0 0 5px rgba(0, 0, 0, 1));
    &.success {
      animation: greenToWhite 1s normal forwards;
      animation-iteration-count: 1;
    }
  }

  > button {
    display: inline-block;
    cursor: pointer;
    z-index: 5;
    margin-top: 7px;
    margin-left: 10px;
    padding: 0;
    border: 0;
    background: none;
    font: inherit;
    line-height: inherit;
    &:focus-visible {
      outline: 2px solid white;
      border-radius: 4px;
    }
  }

  .nomlog-summary {
    color: $townsfolk;
  }

  .session {
    color: $demon;
    &.spectator {
      color: $townsfolk;
    }
    // how many people are connected, beside the connection icon
    .count {
      margin-left: 4px;
      color: white;
      text-shadow: 0 0 4px black;
    }
    &.reconnecting {
      animation: blink 1s infinite;
    }
  }
}

@keyframes blink {
  50% {
    opacity: 0.5;
    color: gray;
  }
}

.menu {
  width: 220px;
  transform-origin: 200px 22px;
  transition: transform 500ms cubic-bezier(0.68, -0.55, 0.27, 1.55);
  transform: rotate(-90deg);
  position: absolute;
  right: 0;
  top: 0;

  &.open {
    transform: rotate(0deg);
  }
  // closed, the turned-away list still has a box down the right edge: let
  // clicks through it (to the text chat panel there), but not the cog's
  &:not(.open) {
    pointer-events: none;
  }

  // the cog
  > .toggle {
    pointer-events: auto;
    cursor: pointer;
    color: white;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    width: 40px;
    height: 50px;
    margin: 0 0 -8px auto;
    display: block;
    border-bottom: 0;
    border-radius: 10px 10px 0 0;
    padding: 5px 5px 15px;
    svg {
      display: block;
      width: 100%;
      height: 100%;
    }
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
    }
  }

  // a menu entry: the whole row is the button (or link)
  .item {
    display: flex;
    align-items: center;
    justify-content: space-between;
    align-self: stretch;
    flex-grow: 1;
    min-height: 30px;
    margin: 0;
    padding: 2px 5px;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    text-decoration: none;
    cursor: pointer;
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      outline-offset: -3px;
    }
  }

  // a small icon button inside a row (zoom, the seat stepper)
  .icon {
    padding: 0 2px;
    margin: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    line-height: 1;
    cursor: pointer;
    transition: color 250ms;
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      border-radius: 4px;
    }
    &.disabled {
      opacity: 0.3;
      cursor: default;
      &:hover {
        color: inherit;
      }
    }
  }

  ul {
    display: flex;
    list-style-type: none;
    padding: 0;
    margin: 0;
    flex-direction: column;
    overflow: hidden;
    box-shadow: 0 0 10px black;
    border: 3px solid black;
    border-radius: 10px 0 10px 10px;

    li {
      padding: 2px 5px;
      color: white;
      text-align: left;
      background: rgba(0, 0, 0, 0.7);
      display: flex;
      align-items: center;
      justify-content: space-between;
      min-height: 30px;

      @media (orientation: portrait) {
        font-size: 16px;
      }

      // a row that is a button: the button takes the row's padding
      &:has(> .item) {
        padding: 0;
      }

      &.tabs {
        display: flex;
        padding: 0;
        button {
          flex-grow: 1;
          flex-shrink: 0;
          flex-basis: 0;
          // 35px of icon and padding, plus the 3px border (border-box)
          height: 38px;
          margin: 0;
          border: 0;
          border-bottom: 3px solid black;
          border-right: 3px solid black;
          padding: 5px 0;
          background: none;
          color: inherit;
          cursor: pointer;
          transition: color 250ms;
          svg {
            display: block;
            height: 100%;
            margin: 0 auto;
          }
          &:hover,
          &:focus-visible {
            color: red;
          }
          &:focus-visible {
            outline: 2px solid white;
            outline-offset: -4px;
          }
          &:last-child {
            border-right: 0;
          }
          &.active {
            background: linear-gradient(
              to bottom,
              $townsfolk 0%,
              rgba(0, 0, 0, 0.5) 100%
            );
          }
        }
      }

      em {
        flex-grow: 0;
        font-style: normal;
        margin-left: 10px;
        font-size: 80%;
      }

      // "- 100% +" (zoom) and "- N +" (seats)
      &.stepper em {
        display: flex;
        align-items: center;
        gap: 4px;
      }
      &.seat-count em {
        gap: 0;
        font-size: 100%;
        .count {
          min-width: 2em;
          text-align: center;
        }
      }
    }

    .headline {
      font-family: PiratesBay, sans-serif;
      letter-spacing: 1px;
      padding: 0 10px;
      text-align: center;
      justify-content: center;
      background: linear-gradient(
        to right,
        $townsfolk 0%,
        rgba(0, 0, 0, 0.5) 20%,
        rgba(0, 0, 0, 0.5) 80%,
        $demon 100%
      );

      @media (orientation: portrait) {
        font-size: 16px;
      }
    }
  }
}
</style>
