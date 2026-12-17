<template>
  <Modal
    class="settings"
    :show="ui.modals.settings"
    @close="ui.toggleModal('settings')"
  >
    <!-- Everything the cog menu held before #240 that its three lists
         don't: one functional list for now, to be designed later. -->
    <h3>Settings</h3>
    <div class="sections" data-test="settings">
      <section>
        <h4>Grimoire</h4>
        <ul>
          <li v-if="seats.length">
            <button
              type="button"
              class="item"
              data-test="toggle-grimoire"
              @click="ui.toggleGrimoire()"
            >
              {{ ui.isPublic ? "Show Grimoire" : "Hide Grimoire" }}
              <em><font-awesome-icon icon="book-open" /></em>
            </button>
          </li>
          <li v-if="isStoryteller && seats.length">
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isNightOrder)"
              @click="ui.toggleNightOrder()"
            >
              Night Order on the Seats
              <em><font-awesome-icon :icon="check(ui.isNightOrder)" /></em>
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
                  :icon="check(layout.state.showNightOrders)"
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
              Reset Panel Layout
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
              Use Unofficial Art
              <em><font-awesome-icon :icon="check(ui.isArtUnofficial)" /></em>
            </button>
          </li>
          <li v-if="isCustomScript">
            <button
              type="button"
              class="item"
              :aria-pressed="pressed(ui.isImageOptIn)"
              @click="imageOptIn"
            >
              Show Custom Images
              <em><font-awesome-icon :icon="check(ui.isImageOptIn)" /></em>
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
              <em><font-awesome-icon :icon="check(ui.isStatic)" /></em>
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
              <em>
                <font-awesome-icon
                  :icon="['fas', ui.isMuted ? 'volume-xmark' : 'volume-high']"
                />
              </em>
            </button>
          </li>
        </ul>
      </section>

      <section>
        <h4>{{ isStoryteller ? "Hosting" : "Playing" }}</h4>
        <ul>
          <li v-if="account.signedIn" class="account">
            <button
              type="button"
              class="item"
              data-test="account-menu"
              @click="openAccount"
            >
              Signed in as
              <em>{{ account.account.displayName }}</em>
            </button>
          </li>
          <li v-else-if="account.available">
            <button
              type="button"
              class="item"
              data-test="sign-in-menu"
              @click="openAccount"
            >
              Sign In / Register
              <em><font-awesome-icon icon="user" /></em>
            </button>
          </li>
          <li v-if="live.ping" class="info">
            {{ isStoryteller ? "Delay to Players" : "Delay to Host" }}
            <em>{{ live.ping }}ms</em>
          </li>
          <li v-if="live.sessionId" class="info">
            Session <em>{{ live.sessionId }}</em>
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
              data-test="secret-vote"
              :aria-pressed="pressed(view.public.settings.secretVote)"
              @click="setSecretVote"
            >
              Secret Vote
              <em>
                <font-awesome-icon
                  :icon="check(view.public.settings.secretVote)"
                />
              </em>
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
              <em>
                <font-awesome-icon
                  :icon="check(view.public.settings.twoVotesEnabled)"
                />
              </em>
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
              <em>
                <font-awesome-icon :icon="check(!view.public.cameras.off)" />
              </em>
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
        </ul>
      </section>

      <section v-if="isStoryteller">
        <h4>Players</h4>
        <ul>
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
                title="Add an empty seat"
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
              Randomize Seats
              <em><font-awesome-icon icon="dice" /></em>
            </button>
          </li>
          <li v-if="seats.length">
            <button type="button" class="item" @click="clearPlayers">
              Remove All Seats
              <em><font-awesome-icon icon="trash-can" /></em>
            </button>
          </li>
        </ul>
      </section>

      <!-- Co-storytellers (live games) -->
      <section v-if="isStoryteller" class="storytellers">
        <ul>
          <StorytellerList />
        </ul>
      </section>

      <section>
        <h4>Help</h4>
        <ul>
          <li>
            <button
              type="button"
              class="item"
              @click="ui.toggleModal('reference')"
            >
              Reference Sheet
              <em><font-awesome-icon icon="address-card" /></em>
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
              <em>
                <font-awesome-icon :icon="check(ui.isMockAssignmentsAllowed)" />
              </em>
            </button>
          </li>
          <li>
            <a class="item" href="https://discord.gg/botc" target="_blank">
              Join Unofficial Discord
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
        </ul>
      </section>
    </div>
  </Modal>
</template>

<script>
import {
  isStoryteller,
  lastEmptySeat,
  npcsInPlay,
  sendOrToast,
  useGame,
  useSession,
} from "../../game";
import { useAccountStore } from "../../stores/account.ts";
import { useUiStore } from "../../stores/ui";
import { useLayoutStore } from "../../stores/layout";
import { useVoice } from "../../game/voice";
import Modal from "./Modal.vue";
import StorytellerList from "../StorytellerList.vue";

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
  components: { Modal, StorytellerList },
  setup() {
    const game = useGame();
    const session = useSession();
    return {
      view: game.view,
      ui: useUiStore(),
      layout: useLayoutStore(),
      account: useAccountStore(),
      voiceAvailable: useVoice().available,
      session,
      live: session.state,
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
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
    isCustomScript() {
      return this.view.public.script.edition.id === "custom";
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
    pressed(on) {
      return on ? "true" : "false";
    },
    /** The account form, in place of Settings (one modal at a time). */
    openAccount() {
      this.ui.toggleModal();
      this.account.openAccount();
    },
    check(on) {
      return ["fas", on ? "square-check" : "square"];
    },
    async setBackground() {
      const background = await this.$dialog.prompt(
        "Enter custom background URL",
      );
      if (background || background === "") this.ui.setBackground(background);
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
      // turning it off also clears every seat's double vote
      await this.send({
        type: "setSetting",
        key: "twoVotesEnabled",
        value: !this.view.public.settings.twoVotesEnabled,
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
@import "../../vars.scss";

h3 {
  margin: 0 40px 10px;
}

.sections {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(240px, 1fr));
  gap: 10px 20px;
  width: min(820px, 75vw);
  max-height: calc(80vh - 70px);
  overflow-y: auto;
  text-align: left;
}

section {
  min-width: 0;
}

h4 {
  margin: 4px 0;
  padding: 2px 8px;
  text-align: left;
  background: linear-gradient(to right, $townsfolk 0%, rgba(0, 0, 0, 0.5) 60%);
}

// Modal.vue's lists wrap and centre: these are plain columns of rows
.modal .sections ul {
  display: flex;
  flex-direction: column;
  flex-wrap: nowrap;
  align-items: stretch;
  line-height: 1.4;
}

li {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 30px;
  padding: 0 8px;
  &:has(> .item) {
    padding: 0;
  }
  em {
    font-style: normal;
    font-size: 85%;
    margin-left: 10px;
  }
  &.stepper em {
    display: flex;
    align-items: center;
    gap: 4px;
  }
}

.item {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-grow: 1;
  min-height: 30px;
  margin: 0;
  padding: 2px 8px;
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

.icon {
  padding: 0 2px;
  border: 0;
  background: none;
  color: inherit;
  font: inherit;
  line-height: 1;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    color: red;
  }
  &.disabled {
    opacity: 0.3;
    cursor: default;
  }
  .count {
    min-width: 2em;
    text-align: center;
  }
}

.seat-count .count {
  min-width: 2em;
  text-align: center;
}
</style>
