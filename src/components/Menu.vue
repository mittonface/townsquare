<template>
  <div id="controls">
    <!-- Vue 3 drops whitespace after an interpolation that ends an element,
         so the counters add their trailing space explicitly -->
    <span
      class="nomlog-summary"
      v-show="isStoryteller && history.length && isLive"
      @click="ui.toggleModal('voteHistory')"
      :title="`${history.length} recent ${
        history.length == 1 ? 'nomination' : 'nominations'
      }`"
    >
      <font-awesome-icon icon="book-dead" />
      {{ history.length + " " }}
    </span>
    <VoiceToggles />
    <span
      class="session"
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
      v-if="isLive"
      @click="leaveSession"
      :title="`${connectedCount} ${
        connectedCount === 1 ? 'person' : 'people'
      } connected to this session${
        live.ping ? ' (' + live.ping + 'ms latency)' : ''
      }. Click to leave.`"
    >
      <font-awesome-icon icon="wifi" />
      <span class="count" data-test="connected-count">{{
        connectedCount
      }}</span>
    </span>
    <div class="menu" :class="{ open: ui.isMenuOpen }">
      <font-awesome-icon icon="cog" @click="ui.toggleMenu()" />
      <ul>
        <li class="tabs" :class="tab">
          <font-awesome-icon icon="book-open" @click="tab = 'grimoire'" />
          <font-awesome-icon icon="broadcast-tower" @click="tab = 'session'" />
          <font-awesome-icon
            icon="users"
            v-if="isStoryteller"
            @click="tab = 'players'"
          />
          <font-awesome-icon
            icon="user-friends"
            v-if="isStoryteller && isLive"
            @click="tab = 'storytellers'"
          />
          <font-awesome-icon icon="theater-masks" @click="tab = 'characters'" />
          <font-awesome-icon icon="question" @click="tab = 'help'" />
        </li>

        <template v-if="tab === 'grimoire'">
          <!-- Grimoire -->
          <li class="headline">Grimoire</li>
          <li @click="ui.toggleGrimoire()" v-if="seats.length">
            <template v-if="!ui.isPublic">Hide</template>
            <template v-if="ui.isPublic">Show</template>
            <em>[G]</em>
          </li>
          <li @click="toggleNight" v-if="isStoryteller">
            <template v-if="!isNight">Switch to Night</template>
            <template v-if="isNight">Switch to Day</template>
            <em>[S]</em>
          </li>
          <!-- your own grimoire: the same engine commands as in a live game
               (below, in the session tab), but no history is recorded -->
          <template v-if="isStoryteller && !isLive">
            <template v-if="!view.public.result">
              <li data-test="end-game-good" @click="endGame('good')">
                End Game: Good Wins
                <em><font-awesome-icon icon="flag-checkered" /></em>
              </li>
              <li data-test="end-game-evil" @click="endGame('evil')">
                End Game: Evil Wins
                <em><font-awesome-icon icon="flag-checkered" /></em>
              </li>
            </template>
            <li v-else data-test="new-game" @click="newGame">
              New Game
              <em><font-awesome-icon icon="redo" /></em>
            </li>
          </template>
          <li
            @click="ui.toggleNightOrder()"
            v-if="seats.length && isStoryteller"
          >
            Night Order
            <em>
              <font-awesome-icon
                :icon="['fas', ui.isNightOrder ? 'check-square' : 'square']"
              />
            </em>
          </li>
          <li
            v-if="!isStoryteller"
            data-test="show-night-orders"
            @click="layout.toggleNightOrders()"
          >
            Show Night Order Tabs
            <em>
              <font-awesome-icon
                :icon="[
                  'fas',
                  layout.state.showNightOrders ? 'check-square' : 'square',
                ]"
              />
            </em>
          </li>
          <li data-test="reset-layout" @click="layout.reset()">
            <small>Reset Panel Layout</small>
            <em><font-awesome-icon icon="undo" /></em>
          </li>
          <li v-if="seats.length">
            Zoom
            <em>
              <font-awesome-icon
                @click="ui.setZoom(ui.zoom - 1)"
                icon="search-minus"
              />
              {{ Math.round(100 + ui.zoom * 10) }}%
              <font-awesome-icon
                @click="ui.setZoom(ui.zoom + 1)"
                icon="search-plus"
              />
            </em>
          </li>
          <li @click="setBackground">
            Background Image
            <em><font-awesome-icon icon="image" /></em>
          </li>
          <li @click="ui.toggleUnofficial()">
            <small>Use Unofficial Art</small>
            <em
              ><font-awesome-icon
                :icon="['fas', ui.isArtUnofficial ? 'check-square' : 'square']"
            /></em>
          </li>
          <li v-if="isCustomScript" @click="imageOptIn">
            <small>Show Custom Images</small>
            <em
              ><font-awesome-icon
                :icon="['fas', ui.isImageOptIn ? 'check-square' : 'square']"
            /></em>
          </li>
          <li @click="ui.toggleStatic()">
            Disable Animations
            <em
              ><font-awesome-icon
                :icon="['fas', ui.isStatic ? 'check-square' : 'square']"
            /></em>
          </li>
          <li @click="ui.toggleMuted()">
            Mute Sounds
            <em
              ><font-awesome-icon
                :icon="['fas', ui.isMuted ? 'volume-mute' : 'volume-up']"
            /></em>
          </li>
        </template>

        <template v-if="tab === 'session'">
          <!-- Session -->
          <li class="headline" v-if="isLive">
            {{ !isStoryteller ? "Playing" : "Hosting" }}
          </li>
          <li class="headline" v-else>Live Session</li>
          <li
            v-if="account.signedIn"
            class="account"
            data-test="account-menu"
            @click="account.openAccount()"
          >
            <small>Signed in as</small>
            <em>{{ account.account.displayName }}</em>
          </li>
          <li
            v-else-if="account.available"
            data-test="sign-in-menu"
            @click="account.openAccount()"
          >
            Sign In / Register
            <em><font-awesome-icon icon="user" /></em>
          </li>
          <template v-if="!isLive">
            <li v-if="!account.available" class="unavailable">
              <small>
                Live games are unavailable: this server has no accounts.
              </small>
            </li>
            <li
              v-else-if="account.offline"
              class="unavailable"
              data-test="offline"
            >
              <small>{{ offlineText }}</small>
            </li>
            <template v-else>
              <li @click="hostSession">Host (Storyteller)<em>[H]</em></li>
              <li @click="joinSession">Join (Player)<em>[J]</em></li>
            </template>
          </template>
          <template v-else>
            <li v-if="live.ping">
              <small>
                <template v-if="!isStoryteller"> Delay to Host </template>
                <template v-else> Delay to Players </template>
              </small>
              <em>{{ live.ping }}ms</em>
            </li>
            <li @click="copySessionUrl">
              Copy Player Link
              <em><font-awesome-icon icon="copy" /></em>
            </li>
            <li
              v-if="isStoryteller && showSendCharacters"
              @click="sendCharacters"
            >
              Send Characters
              <em><font-awesome-icon icon="seedling" /></em>
            </li>
            <li v-if="isStoryteller" @click="ui.toggleModal('voteHistory')">
              Vote History<em>[V]</em>
            </li>
            <li v-if="isStoryteller" @click="setSecretVote">
              Secret Vote
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.settings.secretVote ? 'check-square' : 'square',
                  ]"
              /></em>
            </li>
            <li v-if="isStoryteller" @click="setTwoVotes">
              Voting Twice
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.settings.twoVotesEnabled
                      ? 'check-square'
                      : 'square',
                  ]"
              /></em>
            </li>
            <li
              v-if="isStoryteller && voiceAvailable"
              data-test="cameras-allowed"
              @click="setCamerasOff"
            >
              Cameras
              <em
                ><font-awesome-icon
                  :icon="[
                    'fas',
                    view.public.cameras.off ? 'square' : 'check-square',
                  ]"
              /></em>
            </li>
            <template v-if="isStoryteller">
              <template v-if="!view.public.result">
                <li data-test="end-game-good" @click="endGame('good')">
                  End Game: Good Wins
                  <em><font-awesome-icon icon="flag-checkered" /></em>
                </li>
                <li data-test="end-game-evil" @click="endGame('evil')">
                  End Game: Evil Wins
                  <em><font-awesome-icon icon="flag-checkered" /></em>
                </li>
              </template>
              <li v-else data-test="new-game" @click="newGame">
                New Game
                <em><font-awesome-icon icon="redo" /></em>
              </li>
            </template>
            <li @click="leaveSession">
              Leave Session
              <em>{{ live.sessionId }}</em>
            </li>
          </template>
          <li
            v-if="account.signedIn"
            data-test="sign-out-menu"
            @click="signOut"
          >
            Sign Out
          </li>
        </template>

        <template v-if="tab === 'players' && isStoryteller">
          <!-- Users -->
          <li class="headline">Players</li>
          <!-- the quick seat count: empty seats, no names to type -->
          <li class="seat-count" data-test="seat-count">
            Seats
            <em>
              <font-awesome-icon
                icon="minus-circle"
                data-test="remove-seat"
                title="Remove an empty seat"
                :class="{ disabled: !hasEmptySeat }"
                @click.stop="removeEmptySeat"
              />
              <span class="count">{{ seats.length }}</span>
              <font-awesome-icon
                icon="plus-circle"
                data-test="add-seat"
                :title="isLive ? 'Add an empty seat [A]' : 'Add an empty seat'"
                :class="{ disabled: seats.length >= maxSeats }"
                @click.stop="addEmptySeat"
              />
            </em>
          </li>
          <!-- offline there are no accounts, so seats are named by hand -->
          <li @click="addPlayer" v-if="!isLive && seats.length < maxSeats">
            Add Named Seat<em>[A]</em>
          </li>
          <li @click="lowerHands" v-if="seats.length">
            Lower All Hands
            <em><font-awesome-icon icon="sign-language" /></em>
          </li>
          <li @click="randomizeSeatings" v-if="seats.length > 2">
            Randomize
            <em><font-awesome-icon icon="dice" /></em>
          </li>
          <li @click="clearPlayers" v-if="seats.length">
            Remove All
            <em><font-awesome-icon icon="trash-alt" /></em>
          </li>
        </template>

        <!-- Co-storytellers (live games): StorytellerList.vue -->
        <StorytellerList v-if="tab === 'storytellers' && isLive" />

        <template v-if="tab === 'characters'">
          <!-- Characters -->
          <li class="headline">Characters</li>
          <li v-if="isStoryteller" @click="ui.toggleModal('edition')">
            Select Edition
            <em>[E]</em>
          </li>
          <li
            @click="ui.toggleModal('roles')"
            v-if="isStoryteller && seats.length > 4"
          >
            Choose & Assign
            <em>[C]</em>
          </li>
          <li v-if="isStoryteller" @click="ui.toggleModal('npc')">
            Add NPCs
            <em><font-awesome-icon icon="dragon" /></em>
          </li>
          <li @click="clearRoles" v-if="seats.length">
            Clear All
            <em><font-awesome-icon icon="trash-alt" /></em>
          </li>
        </template>

        <template v-if="tab === 'help'">
          <!-- Help -->
          <li class="headline">Help</li>
          <li @click="ui.toggleModal('reference')">
            Reference Sheet
            <em>[R]</em>
          </li>
          <li @click="ui.toggleModal('nightOrder')">
            Night Order Sheet
            <em>[N]</em>
          </li>
          <li @click="ui.toggleModal('gameState')">
            Game State JSON
            <em><font-awesome-icon icon="file-code" /></em>
          </li>
          <li @click="ui.toggleMockAssignments()">
            Mock Assignments
            <em
              ><font-awesome-icon
                :icon="[
                  'fas',
                  ui.isMockAssignmentsAllowed ? 'check-square' : 'square',
                ]"
            /></em>
          </li>
          <li>
            <small>
              <a href="https://discord.gg/botc" target="_blank">
                Join Unofficial Discord
              </a>
            </small>
            <em>
              <a href="https://discord.gg/botc" target="_blank">
                <font-awesome-icon :icon="['fab', 'discord']" />
              </a>
            </em>
          </li>
          <li>
            <a
              href="https://github.com/nicholas-eden/townsquare"
              target="_blank"
            >
              Source Code
            </a>
            <em>
              <a
                href="https://github.com/nicholas-eden/townsquare"
                target="_blank"
              >
                <font-awesome-icon :icon="['fab', 'github']" />
              </a>
            </em>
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
import { generateSessionId } from "../utils/sessionId";
import { describeError, OFFLINE_TEXT } from "../account/api.ts";
import StorytellerList from "./StorytellerList.vue";
import VoiceToggles from "./VoiceToggles.vue";
import { useVoice } from "../game/voice";

const MAX_SEATS = 20;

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
    isStoryteller() {
      return isStoryteller(this.view);
    },
    offlineText: () => OFFLINE_TEXT,
    isLive() {
      return !!this.live.sessionId;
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
    /**
     * Live games need an account: sign in first (resolves false if the
     * person closes the form, or the server has no accounts).
     */
    async signInFor(reason) {
      if (this.account.signedIn) return true;
      if (this.account.offline) await this.account.load();
      if (this.account.offline) {
        this.$dialog.toast(OFFLINE_TEXT, { type: "error" });
        return false;
      }
      if (!this.account.available) {
        this.$dialog.toast(
          "Live games are unavailable: this server has no accounts.",
          { type: "error" },
        );
        return false;
      }
      return this.account.ensureSignedIn(reason);
    },
    async signOut() {
      const live = this.isLive;
      try {
        await this.account.logout();
        // a live game says so itself when it ends ("signed_out")
        if (!live) this.$dialog.toast("Signed out");
      } catch (error) {
        this.$dialog.toast(describeError(error), { type: "error" });
      }
    },
    async hostSession() {
      if (this.isLive) return;
      if (!(await this.signInFor("host")) || this.isLive) return;
      const sessionId = await this.$dialog.prompt(
        "Enter a channel number / name for your session",
        generateSessionId(),
      );
      // a session may have started while the prompt was open
      if (!sessionId || this.isLive) return;
      try {
        await this.session.host(sessionId);
      } catch (error) {
        return this.toastError(error);
      }
      this.copySessionUrl();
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
      const popup = this.isLive
        ? `End the game with ${side} winning? Everyone will see the result and the game is recorded.`
        : `End the game with ${side} winning?`;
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
    async joinSession() {
      if (this.isLive) return this.leaveSession();
      if (!(await this.signInFor("join")) || this.isLive) return;
      let sessionId = await this.$dialog.prompt(
        "Enter the channel number / name of the session you want to join",
      );
      // a session may have started while the prompt was open
      if (!sessionId || this.isLive) return;
      if (sessionId.match(/^https?:\/\//i)) {
        sessionId = sessionId.split("#").pop();
      }
      if (!sessionId) return;
      try {
        await this.session.join(sessionId);
      } catch (error) {
        return this.toastError(error);
      }
      this.ui.toggleGrimoire(false);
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
    /**
     * [A]. Live, an empty seat that a player claims (names come from
     * accounts). Offline, a seat labelled with the name the storyteller types.
     */
    async addPlayer() {
      if (!this.isStoryteller) return;
      const { seats } = this.view.public;
      if (seats.length >= MAX_SEATS) return;
      if (this.isLive) return this.addEmptySeat();
      const label = await this.$dialog.prompt(
        "Player name",
        "Player " + (seats.length + 1),
      );
      if (label === null || this.view.public.seats.length >= MAX_SEATS) return;
      // a blank name adds an unnamed seat
      await this.send(
        label.trim() ? { type: "addSeat", label } : { type: "addSeat" },
      );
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

  > span {
    display: inline-block;
    cursor: pointer;
    z-index: 5;
    margin-top: 7px;
    margin-left: 10px;
  }

  span.nomlog-summary {
    color: $townsfolk;
  }

  span.session {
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

  > svg {
    pointer-events: auto;
    cursor: pointer;
    background: rgba(0, 0, 0, 0.5);
    border: 3px solid black;
    width: 40px;
    height: 50px;
    margin-bottom: -8px;
    border-bottom: 0;
    border-radius: 10px 10px 0 0;
    padding: 5px 5px 15px;
  }

  a {
    color: white;
    text-decoration: none;
    &:hover {
      color: red;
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

      &.tabs {
        display: flex;
        padding: 0;
        svg {
          flex-grow: 1;
          flex-shrink: 0;
          height: 35px;
          border-bottom: 3px solid black;
          border-right: 3px solid black;
          padding: 5px 0;
          cursor: pointer;
          transition: color 250ms;
          &:hover {
            color: red;
          }
          &:last-child {
            border-right: 0;
          }
        }
        &.grimoire .fa-book-open,
        &.players .fa-users,
        &.settings .fa-tools,
        &.characters .fa-theater-masks,
        &.session .fa-broadcast-tower,
        &.help .fa-question {
          background: linear-gradient(
            to bottom,
            $townsfolk 0%,
            rgba(0, 0, 0, 0.5) 100%
          );
        }
      }

      &:not(.headline):not(.tabs):not(.seat-count):hover {
        cursor: pointer;
        color: red;
      }

      em {
        flex-grow: 0;
        font-style: normal;
        margin-left: 10px;
        font-size: 80%;
      }

      // the "- N +" seat stepper
      &.seat-count em {
        display: flex;
        align-items: center;
        font-size: 100%;
        .count {
          min-width: 2em;
          text-align: center;
        }
        svg {
          cursor: pointer;
          transition: color 250ms;
          &:hover {
            color: red;
          }
          &.disabled {
            opacity: 0.3;
            cursor: default;
            &:hover {
              color: inherit;
            }
          }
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
