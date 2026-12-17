<template>
  <li :style="zoom">
    <div
      ref="player"
      class="player"
      :data-member="seatState.occupant || undefined"
      :class="[
        {
          dead: seatState.isDead,
          marked:
            (isStoryteller || !view.public.settings.secretVote) &&
            view.public.markedSeat === seat,
          'hand-raised': seatState.handRaised,
          'no-vote': seatState.ghostVoteUsed,
          'two-votes': seatState.hasTwoVotes,
          you: isMine,
          'vote-yes': !!ballot,
          'vote-twice': ballot === 2,
          'vote-hidden': isVoteHidden,
          'vote-lock': voteLocked,
          speaking: isSpeaking,
        },
        role.team,
        'alignment-' + token.alignment,
      ]"
    >
      <div class="shroud" @click="toggleStatus()"></div>
      <div class="life" @click="toggleStatus()"></div>

      <div
        class="night-order first"
        v-if="nightNumbers.first && ui.isNightOrder && isStoryteller"
      >
        <em>{{ nightNumbers.first }}</em>
        <span class="description" v-if="role.firstNightReminder">
          <span v-html="formatNightReminder(role.firstNightReminder)" />
        </span>
      </div>
      <div
        class="night-order other"
        v-if="nightNumbers.other && ui.isNightOrder && isStoryteller"
      >
        <em>{{ nightNumbers.other }}</em>
        <span class="description" v-if="role.otherNightReminder">
          <span v-html="formatNightReminder(role.otherNightReminder)" />
        </span>
      </div>

      <Token
        :role="role"
        :alignmentIndex="
          role.team === 'traveller' && ui.isPublic ? 0 : token.alignment
        "
        @set-role="$emit('trigger', ['openRoleModal'])"
      />

      <!-- Claimed seat icon -->
      <font-awesome-icon
        icon="chair"
        v-if="seatState.occupant"
        class="seat"
        :class="{
          highlight: isRolesDistributed,
          disconnected: !isConnected,
        }"
        :title="seatTitle"
      />
      <!-- An empty seat a player can take with one click -->
      <font-awesome-icon
        icon="chair"
        v-else-if="canClaim"
        class="claim"
        data-test="claim-seat"
        title="Sit here"
        @click="claimSeat"
      />

      <!-- Away in a private chat (yours, or another) -->
      <font-awesome-icon
        icon="comment-dots"
        v-if="chat"
        class="in-chat"
        data-test="seat-in-chat"
        :class="{ 'with-me': chat === myChat }"
        :title="chatTitle"
      />

      <!-- Their camera (#129), on a card above the token while it's on -->
      <VideoTile
        v-if="hasVideo"
        class="seat-video"
        :class="{ below: isCardBelow }"
        :identity="seatState.occupant"
        :name="displayName"
        :speaking="isSpeaking"
        :mic-muted="isMicMuted"
        :mirror="isMine"
      />

      <!-- Invite mode: what you can do with this player from here. Each
           action is a button in this row: the speech bubbles invite to
           voice, the envelope opens a text DM (#112) where one is allowed. -->
      <div
        v-if="isInvitable || (ui.isInviting && dmThread)"
        class="invite-overlay"
        data-test="seat-invite"
        data-invite-keep
      >
        <button
          v-if="isInvitable"
          type="button"
          class="invite-action"
          data-test="seat-invite-voice"
          :title="'Invite ' + displayName + ' to a private voice chat'"
          :aria-label="'Invite ' + displayName + ' to a private voice chat'"
          @click.stop="inviteToChat"
        >
          <font-awesome-icon icon="comments" />
        </button>
        <button
          v-if="dmThread"
          type="button"
          class="invite-action"
          data-test="seat-message"
          :title="'Message ' + displayName"
          :aria-label="'Message ' + displayName"
          @click.stop="openDm"
        >
          <font-awesome-icon icon="envelope" />
        </button>
      </div>

      <!-- Ghost vote icon -->
      <font-awesome-icon
        icon="vote-yea"
        class="has-vote"
        v-if="seatState.isDead && !seatState.ghostVoteUsed"
        @click="setGhostVoteUsed(true)"
        title="Ghost vote"
      />

      <!-- Two votes icon -->
      <font-awesome-icon
        icon="sign-language"
        class="two-votes"
        v-if="seatState.hasTwoVotes"
        @click="setTwoVotes(false)"
        title="Has two votes"
      />

      <!-- Overlay icons -->
      <div class="overlay">
        <font-awesome-icon icon="hand-paper" class="hand" />
        <font-awesome-icon
          icon="hand-paper"
          class="vote first-vote"
          @click="vote()"
        />
        <font-awesome-icon
          icon="hand-paper"
          class="vote second-vote"
          @click="vote()"
        />
        <font-awesome-icon icon="times" class="vote" @click="vote()" />
        <font-awesome-icon icon="question" class="vote" @click="vote()" />
        <font-awesome-icon
          icon="times-circle"
          class="cancel"
          title="Cancel"
          @click="cancel()"
        />
        <font-awesome-icon
          icon="exchange-alt"
          class="swap"
          @click="swapPlayer(seat)"
          title="Swap seats with this player"
        />
        <font-awesome-icon
          icon="redo-alt"
          class="move"
          @click="movePlayer(seat)"
          title="Move player to this seat"
        />
        <font-awesome-icon
          icon="hand-point-right"
          class="nominate"
          @click="nominatePlayer(seat)"
          title="Nominate this player"
        />
      </div>

      <!-- On block icon -->
      <div class="marked">
        <font-awesome-icon icon="skull" />
      </div>
      <div
        class="name"
        @click="isMenuOpen = !isMenuOpen"
        :class="{ active: isMenuOpen, unnamed: !name }"
      >
        <span>{{ displayName }}</span>
        <span class="pronouns" v-if="seatState.pronouns">{{
          seatState.pronouns
        }}</span>
      </div>

      <transition name="fold">
        <ul class="menu" v-if="isMenuOpen">
          <li
            @click="raiseHand"
            class="raise-hand"
            v-if="isMine && !view.public.nomination"
          >
            <font-awesome-icon icon="hand-paper" />
            Raise Hand
          </li>
          <li
            @click="changeAlignment"
            class="change-alignment"
            v-if="isStoryteller ? grimoireRole : token.fromNotebook"
          >
            <font-awesome-icon icon="yin-yang" />
            Change Alignment
          </li>
          <li
            @click="changePronouns"
            class="change-pronouns"
            v-if="isStoryteller || isMine"
          >
            <font-awesome-icon icon="venus-mars" />
            Change Pronouns
          </li>
          <li
            @click="changeName"
            class="rename"
            v-if="isStoryteller && !seatState.occupant"
          >
            <font-awesome-icon icon="user-edit" />
            Rename
          </li>
          <template v-if="isStoryteller">
            <li
              @click="setTwoVotes(!seatState.hasTwoVotes, true)"
              class="toggle-two-votes"
              v-if="view.public.settings.twoVotesEnabled"
            >
              <font-awesome-icon icon="sign-language" class="two-votes-icon" />
              Has Two Votes
            </li>
            <li
              @click="movePlayer()"
              class="move-player"
              :class="{ disabled: isVoting }"
            >
              <font-awesome-icon icon="redo-alt" />
              Move Player
            </li>
            <li
              @click="swapPlayer()"
              class="swap-player"
              :class="{ disabled: isVoting }"
            >
              <font-awesome-icon icon="exchange-alt" />
              Swap Seats
            </li>
            <li
              @click="removePlayer"
              class="remove-player"
              :class="{ disabled: isVoting }"
            >
              <font-awesome-icon icon="times-circle" />
              Remove
            </li>
            <li @click="emptySeat" v-if="seatState.occupant" class="empty-seat">
              <font-awesome-icon icon="chair" />
              Empty Seat
            </li>
            <li
              @click="toggleCamera"
              v-if="occupant?.kind === 'player' && voiceAvailable"
              class="camera-switch"
              data-test="seat-camera-switch"
            >
              <font-awesome-icon
                :icon="isCameraBlocked ? 'video' : 'video-slash'"
              />
              {{ isCameraBlocked ? "Allow Camera" : "Turn Camera Off" }}
            </li>
            <li
              @click="inviteStoryteller"
              v-if="seatState.occupant"
              class="invite-storyteller"
            >
              <font-awesome-icon icon="user-friends" />
              Invite as co-storyteller
            </li>
            <template v-if="!view.public.nomination">
              <li @click="nominatePlayer()" class="start-nomination">
                <font-awesome-icon icon="hand-point-right" />
                {{ isNominating ? "Cancel Nomination" : "Nomination" }}
              </li>
            </template>
          </template>
          <li
            @click="inviteToChat"
            v-if="canInviteToChat"
            class="invite-to-chat"
            data-test="seat-invite-to-chat"
          >
            <font-awesome-icon icon="comment-dots" />
            {{ myChat ? "Invite to your chat" : "Invite to private chat" }}
          </li>
          <li
            @click="claimSeat"
            v-if="view.me?.kind === 'player'"
            class="claim-seat"
            :class="{ disabled: seatState.occupant && !isMine }"
          >
            <font-awesome-icon icon="chair" />
            <template v-if="!seatState.occupant"> Claim seat</template>
            <template v-else-if="isMine"> Leave Seat </template>
            <template v-else> Seat Occupied</template>
          </li>
        </ul>
      </transition>
    </div>

    <div
      class="reminder"
      :key="index + ' ' + reminder.id + ' ' + reminder.name"
      v-for="(reminder, index) in reminders"
      :class="[{ custom: reminder.imageAlt === 'custom' }, reminder.id]"
      @click="removeReminder(index)"
    >
      <span
        class="icon"
        :style="{ backgroundImage: cssUrl(getImage(reminder, 0, ui)) }"
      ></span>
      <span class="text">{{ reminder.name }}</span>
    </div>
    <div class="reminder add" @click="$emit('trigger', ['openReminderModal'])">
      <span class="icon"></span>
    </div>
    <div class="reminderHoverTarget"></div>
  </li>
</template>

<script>
import formatNightReminder from "../utils/formatNightReminder";
import cssUrl from "../utils/cssUrl";
import { getImage } from "../utils/roleImage";
import Token from "./Token";
import VideoTile from "./VideoTile.vue";
import {
  chatOf,
  dmThreadWith,
  invitable,
  isStoryteller,
  myLocation,
  myNotebook,
  placeName,
  voiceInviteCommand,
  mySeat,
  nextAlignment,
  notebookWithRole,
  notebookWithoutReminder,
  reminderToken,
  seatDisplayName,
  seatName,
  seatReminders,
  seatToken,
  sendOrToast,
  useGame,
  viewCanStillVote,
  viewNightNumbers,
} from "../game";
import { useUiStore } from "../stores/ui";
import { useVoice } from "../game/voice";

export default {
  components: {
    Token,
    VideoTile,
  },
  emits: ["trigger"],
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      speaking: useVoice().speaking,
      videos: useVoice().videos,
      voiceState: useVoice().state,
      voiceAvailable: useVoice().available,
      send: (command) => sendOrToast(game, command),
    };
  },
  props: {
    seat: {
      type: String,
      required: true,
    },
    isNominating: {
      type: Boolean,
    },
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    seatState() {
      return this.view.public.seatsById[this.seat];
    },
    name() {
      return seatName(this.view, this.seat);
    },
    displayName() {
      return seatDisplayName(this.view, this.seat);
    },
    isMine() {
      return !!this.view.me && mySeat(this.view) === this.seat;
    },
    occupant() {
      const id = this.seatState.occupant;
      return id ? this.view.members.find((m) => m.id === id) : undefined;
    },
    isConnected() {
      return !!this.occupant?.connected;
    },
    /** A player looking at a seat nobody sits in. */
    canClaim() {
      return this.view.me?.kind === "player" && !this.seatState.occupant;
    },
    /** The occupant is talking in voice chat, and we can hear them. */
    isSpeaking() {
      const id = this.seatState.occupant;
      return !!id && this.speaking.has(id);
    },
    /** The occupant's camera is on and we may see it (#129). */
    hasVideo() {
      const id = this.seatState.occupant;
      return !!id && !!this.videos[id];
    },
    /** A storyteller turned this player's camera off. */
    isCameraBlocked() {
      const id = this.seatState.occupant;
      return !!id && this.view.public.cameras.blocked.includes(id);
    },
    /**
     * Seats near the top of the circle show their camera card below the
     * name instead of above the token, which would leave the screen.
     */
    isCardBelow() {
      const seats = this.view.public.seats;
      const angle = (seats.indexOf(this.seat) / seats.length) * 360;
      return angle <= 45 || angle >= 315;
    },
    isMicMuted() {
      const id = this.seatState.occupant;
      if (!id) return false;
      return this.isMine
        ? this.voiceState.muted
        : this.voiceState.mutedMics.includes(id);
    },
    /** The private chat the occupant is in (null: the town square). */
    chat() {
      return chatOf(this.view, this.seatState.occupant);
    },
    myChat() {
      return myLocation(this.view);
    },
    chatTitle() {
      if (!this.chat) return "";
      if (this.chat === this.myChat) return "In your private chat";
      return `Away in ${placeName(this.view, this.chat)}`;
    },
    /** Invite mode: this seat shows the invite overlay above its token. */
    isInvitable() {
      const id = this.seatState.occupant;
      return (
        this.ui.isInviting &&
        !!id &&
        invitable(this.view).some((m) => m.id === id)
      );
    },
    /** The text DM thread with the occupant, where one is allowed (#112). */
    dmThread() {
      return dmThreadWith(this.view, this.seatState.occupant);
    },
    /** "Invite to private chat" in the seat's menu. */
    canInviteToChat() {
      const id = this.seatState.occupant;
      return !!id && invitable(this.view).some((m) => m.id === id);
    },
    token() {
      return seatToken(this.view, this.seat);
    },
    role() {
      return this.token.role || {};
    },
    /** The storyteller's grimoire entry, which setAlignment needs. */
    grimoireRole() {
      return this.view.grimoire?.roles[this.seat];
    },
    reminders() {
      return seatReminders(this.view, this.seat).map((r) =>
        reminderToken(this.view, r),
      );
    },
    nightNumbers() {
      return (this.role.id && viewNightNumbers(this.view)[this.role.id]) || {};
    },
    /** The 2-second highlight after the characters were sent. */
    isRolesDistributed() {
      return this.ui.isRolesDistributed;
    },
    ballot() {
      return this.view.ballots.votes[this.seat];
    },
    isVoting() {
      return !!this.view.public.nomination;
    },
    /** A secret vote shows players a "?" on other seats once voting starts. */
    isVoteHidden() {
      const nomination = this.view.public.nomination;
      return (
        !this.isStoryteller &&
        this.view.public.settings.secretVote &&
        !!nomination &&
        (nomination.inProgress || nomination.lockedUpTo >= 1) &&
        !this.isMine
      );
    },
    voteLocked() {
      return this.isVoting && !viewCanStillVote(this.view, this.seat);
    },
    seatTitle() {
      const name = this.displayName;
      if (this.isConnected) {
        return this.isMine ? "Your claimed seat" : "Seat claimed by " + name;
      }
      return this.isMine
        ? "Your reserved seat. Click 'Claim seat' to reconnect"
        : "Seat reserved for " + name;
    },
    zoom() {
      const unit = window.innerWidth > window.innerHeight ? "vh" : "vw";
      const seats = this.view.public.seats.length;
      if (seats < 7) {
        return { width: 18 + this.ui.zoom + unit };
      } else if (seats <= 10) {
        return { width: 16 + this.ui.zoom + unit };
      } else if (seats <= 15) {
        return { width: 14 + this.ui.zoom + unit };
      } else {
        return { width: 12 + this.ui.zoom + unit };
      }
    },
  },
  data() {
    return {
      isMenuOpen: false,
    };
  },
  methods: {
    formatNightReminder,
    cssUrl,
    getImage,
    async raiseHand() {
      if (!this.isMine) return;
      await this.send({
        type: "raiseHand",
        seat: this.seat,
        raised: !this.seatState.handRaised,
      });
    },
    async changeAlignment() {
      if (!this.isStoryteller) {
        // a player's guess, in their own notebook
        const notebook = myNotebook(this.view);
        if (!notebook || !this.token.fromNotebook) return;
        await this.send({
          type: "saveNotebook",
          notebook: notebookWithRole(
            notebook,
            this.seat,
            this.role.id,
            nextAlignment(this.token.alignment, this.role.team),
          ),
        });
        return;
      }
      if (!this.grimoireRole) return;
      await this.send({
        type: "setAlignment",
        seat: this.seat,
        alignment: nextAlignment(this.grimoireRole.alignment, this.role.team),
      });
    },
    async changePronouns() {
      if (!this.isStoryteller && !this.isMine) return;
      const pronouns = await this.$dialog.prompt(
        "Player pronouns",
        this.seatState.pronouns,
      );
      // only update pronouns if the prompt wasn't cancelled
      if (pronouns === null) return;
      this.isMenuOpen = false;
      await this.send({ type: "setPronouns", seat: this.seat, pronouns });
    },
    /**
     * The storyteller clicks the shroud: in the town square view alive →
     * dead → ghost vote used → alive; in the grimoire alive ↔ dead.
     */
    async toggleStatus() {
      if (!this.isStoryteller) return;
      const { isDead, ghostVoteUsed } = this.seatState;
      const seat = this.seat;
      if (this.ui.isPublic) {
        if (!isDead) {
          await this.send({ type: "setDead", seat, isDead: true });
        } else if (ghostVoteUsed) {
          if (await this.setGhostVoteUsed(false)) {
            await this.send({ type: "setDead", seat, isDead: false });
          }
        } else {
          await this.setGhostVoteUsed(true);
        }
      } else {
        if (!(await this.send({ type: "setDead", seat, isDead: !isDead }))) {
          return;
        }
        if (ghostVoteUsed) await this.setGhostVoteUsed(false);
      }
    },
    async setGhostVoteUsed(used) {
      if (!this.isStoryteller) return false;
      return this.send({ type: "setGhostVoteUsed", seat: this.seat, used });
    },
    async setTwoVotes(hasTwoVotes, closeMenu = false) {
      if (!this.isStoryteller) return;
      if (closeMenu) this.isMenuOpen = false;
      await this.send({ type: "setTwoVotes", seat: this.seat, hasTwoVotes });
    },
    async changeName() {
      // an occupied seat shows its account's name, which only the account
      // changes; an empty one shows the storyteller's label
      if (!this.isStoryteller || this.seatState.occupant) return;
      const current = this.name;
      const name = (await this.$dialog.prompt("Player name", current)) || "";
      if (!name.trim() || name === current) return;
      this.isMenuOpen = false;
      await this.send({ type: "setSeatLabel", seat: this.seat, label: name });
    },
    async removeReminder(index) {
      if (this.isStoryteller) {
        await this.send({ type: "removeReminder", seat: this.seat, index });
        return;
      }
      const notebook = myNotebook(this.view);
      if (!notebook) return;
      await this.send({
        type: "saveNotebook",
        notebook: notebookWithoutReminder(notebook, this.seat, index),
      });
    },
    emptySeat() {
      this.isMenuOpen = false;
      return this.send({ type: "unseat", seat: this.seat });
    },
    /** Ask the occupant to become a co-storyteller (they accept or decline). */
    /** A storyteller turns this player's camera off, or allows it again. */
    async toggleCamera() {
      this.isMenuOpen = false;
      const member = this.seatState.occupant;
      if (!member) return;
      const blocked = !this.isCameraBlocked;
      const ok = await this.send({ type: "setCameraBlocked", member, blocked });
      if (ok) {
        this.$dialog.toast(
          blocked
            ? `Turned ${this.displayName}'s camera off`
            : `${this.displayName} can use their camera again`,
        );
      }
    },
    async inviteStoryteller() {
      this.isMenuOpen = false;
      const member = this.seatState.occupant;
      if (!member) return;
      if (await this.send({ type: "requestPromotion", member })) {
        this.$dialog.toast(
          `Invited ${this.displayName} to be a co-storyteller`,
        );
      }
    },
    /** The envelope: open the text DM with the occupant; invite mode ends. */
    openDm() {
      this.ui.isInviting = false;
      this.ui.openChat(this.dmThread);
    },
    /** Start a private chat with the occupant, or invite them to yours. */
    async inviteToChat() {
      this.isMenuOpen = false;
      const member = this.seatState.occupant;
      if (!member) return;
      const ok = await this.send(voiceInviteCommand(this.view, member));
      if (ok) {
        this.$dialog.toast(`Invited ${this.displayName} to a private chat`);
      }
    },
    removePlayer() {
      this.isMenuOpen = false;
      this.$emit("trigger", ["removePlayer"]);
    },
    swapPlayer(seat) {
      this.isMenuOpen = false;
      this.$emit("trigger", ["swapPlayer", seat]);
    },
    movePlayer(seat) {
      this.isMenuOpen = false;
      this.$emit("trigger", ["movePlayer", seat]);
    },
    nominatePlayer(seat) {
      this.isMenuOpen = false;
      this.$emit("trigger", ["nominatePlayer", seat]);
    },
    cancel() {
      this.$emit("trigger", ["cancel"]);
    },
    claimSeat() {
      this.isMenuOpen = false;
      this.$emit("trigger", ["claimSeat"]);
    },
    /**
     * Allow the storyteller to override a locked vote.
     */
    async vote() {
      if (!this.isStoryteller || !this.voteLocked) return;
      const count = this.ballot ?? 0;
      const value =
        this.seatState.hasTwoVotes && count === 1 ? 2 : count === 0 ? 1 : 0;
      await this.send({ type: "vote", seat: this.seat, value });
    },
  },
};
</script>

<style lang="scss">
@import "../vars.scss";

.fold-enter-active,
.fold-leave-active {
  transition: transform 250ms ease-in-out;
  transform-origin: left center;
  transform: perspective(200px);
}

.fold-enter-from,
.fold-leave-to {
  transform: perspective(200px) rotateY(90deg);
}

/***** Player token *****/
.circle .player {
  margin-bottom: 10px;

  &:before {
    content: " ";
    display: block;
    padding-top: 100%;
  }

  .shroud {
    top: 0;
    left: 0;
    position: absolute;
    width: 100%;
    height: 45%;
    cursor: pointer;
    transform: rotateX(0deg);
    transform-origin: top center;
    transition: transform 200ms ease-in-out;
    z-index: 2;
    filter: drop-shadow(0 0 5px rgba(0, 0, 0, 0.8));

    &:before {
      content: " ";
      background: url("../assets/shroud.webp") center -10px no-repeat;
      background-size: auto 110%;
      position: absolute;
      margin-left: -50%;
      width: 100%;
      height: 100%;
      left: 50%;
      top: -30%;
      opacity: 0;
      transform: perspective(400px) scale(1.5);
      transform-origin: top center;
      transition: all 200ms;
      pointer-events: none;
    }

    #townsquare.spectator &,
    #app.night & {
      pointer-events: none;
    }

    #townsquare:not(.spectator) &:hover:before {
      opacity: 0.5;
      top: -10px;
      transform: scale(1);
    }
  }

  &.dead .shroud:before {
    opacity: 1;
    top: 0;
    transform: perspective(400px) scale(1);
  }

  #townsquare:not(.spectator) &.dead .shroud:hover:before {
    opacity: 1;
  }
}

/****** Life token *******/
.player {
  z-index: 2;

  .life {
    border-radius: 50%;
    width: 100%;
    background: url("../assets/life.webp") center center;
    background-size: 100%;
    border: 3px solid black;
    box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
    cursor: pointer;
    transition: transform 200ms ease-in-out;
    transform: perspective(400px) rotateY(180deg);
    backface-visibility: hidden;
    position: absolute;
    left: 0;
    top: 0;

    &:before {
      content: " ";
      display: block;
      padding-top: 100%;
    }
  }

  &.dead {
    &.no-vote .life:after {
      display: none;
    }

    .life {
      background-image: url("../assets/death.webp");

      &:after {
        content: " ";
        position: absolute;
        left: 0;
        top: 0;
        width: 100%;
        background: url("../assets/vote.webp") center center no-repeat;
        background-size: 50%;
        height: 100%;
        pointer-events: none;
      }
    }
  }

  &.traveller .life {
    filter: grayscale(100%);
  }
}

#townsquare.public .player {
  .shroud {
    transform: perspective(400px) rotateX(90deg);
    pointer-events: none;
  }

  .life {
    transform: perspective(400px) rotateY(0deg);
  }

  &.traveller:not(.dead) .token {
    transform: perspective(400px) scale(0.8);
    pointer-events: none;
    transition-delay: 0s;
  }

  &.traveller.dead .token {
    transition-delay: 0s;
  }
}

/***** Role token ******/
.player .token {
  position: absolute;
  left: 0;
  top: 0;
  width: 100%;
  transition: transform 200ms ease-in-out;
  transform: perspective(400px) rotateY(0deg);
  backface-visibility: hidden;
}

#townsquare.public .circle .token {
  transform: perspective(400px) rotateY(-180deg);
}

/****** Player choice icons *******/
.player .overlay {
  width: 100%;
  position: absolute;
  pointer-events: none;
  top: 0;
  display: flex;
  align-items: center;
  justify-content: center;

  &:after {
    content: " ";
    display: block;
    padding-top: 100%;
  }
}

.player .overlay svg {
  position: absolute;
  filter: drop-shadow(0 0 3px black);
  z-index: 2;
  cursor: pointer;

  &.hand,
  &.swap,
  &.move,
  &.nominate,
  &.vote,
  &.cancel {
    width: 50%;
    height: 60%;
    opacity: 0;
    pointer-events: none;
    transition: all 250ms;
    transform: scale(0.2);

    * {
      stroke-width: 10px;
      stroke: white;
      fill: url(#default);
    }

    &:hover *,
    &.fa-hand-paper * {
      fill: url(#demon);
    }

    &.hand.fa-hand-paper {
      height: 55%;
      transform: none;
      transform-origin: center 175%;
      transition: all 500ms;
      & * {
        fill: url(#default);
      }
    }

    &.fa-times *,
    &.fa-question * {
      fill: url(#townsfolk);
    }
  }
}

.player.hand-raised .overlay svg.hand.fa-hand-paper {
  opacity: 1;
  transform: rotateZ(45deg) translateY(-35%);
}

#townsquare.vote .player .overlay svg.hand.fa-hand-paper {
  opacity: 0;
}

// other player voted yes, but is not locked yet
#townsquare.vote .player.vote-yes .overlay svg.vote.fa-hand-paper {
  opacity: 0.5;
  transform: scale(1);
}

#townsquare.vote
  .player:not(.vote-twice)
  .overlay
  svg.second-vote.fa-hand-paper {
  opacity: 0 !important;
}

#townsquare.vote .player.two-votes .overlay svg.first-vote.fa-hand-paper {
  right: 50%;
}

#townsquare.vote .player.two-votes .overlay svg.second-vote.fa-hand-paper {
  left: 50%;
}

// you voted yes | a locked vote yes | a locked vote no
#townsquare.vote .player.you.vote-yes .overlay svg.vote.fa-hand-paper,
#townsquare.vote .player.vote-lock.vote-yes .overlay svg.vote.fa-hand-paper,
#townsquare.vote .player.vote-lock.vote-hidden .overlay svg.vote.fa-question,
#townsquare.vote
  .player.vote-lock:not(.vote-yes):not(.vote-hidden)
  .overlay
  svg.vote.fa-times {
  opacity: 1;
  transform: scale(1);
}

// a locked vote can be clicked on by the ST
#townsquare.vote:not(.spectator) .player.vote-lock .overlay svg.vote {
  pointer-events: all;
}

li.from:not(.nominate) .player .overlay svg.cancel {
  opacity: 1;
  transform: scale(1);
  pointer-events: all;
}

li.swap:not(.from) .player .overlay svg.swap,
li.nominate .player .overlay svg.nominate,
li.move:not(.from) .player .overlay svg.move {
  opacity: 1;
  transform: scale(1);
  pointer-events: all;
}

/****** Vote icon ********/
.player .has-vote {
  color: #fff;
  filter: drop-shadow(0 0 3px black);
  transition: opacity 250ms;
  z-index: 2;

  #townsquare.public & {
    opacity: 0;
    pointer-events: none;
  }
}

.has-vote {
  position: absolute;
  margin-top: -15%;
  right: 2px;
}

/****** Two votes icon ********/
.player .two-votes {
  color: #fff;
  filter: drop-shadow(0 0 3px black);
  transition: opacity 250ms;
  z-index: 2;
  position: absolute;
  margin-top: -100%;
  right: -5px;
  transform: rotate(60deg);

  #townsquare.public & {
    opacity: 0;
    pointer-events: none;
  }
}

/****** Session seat glow *****/
@mixin glowAnimation($name, $color) {
  @keyframes #{$name}-glow {
    0% {
      box-shadow: 0 0 rgba($color, 1);
      border-color: $color;
    }

    50% {
      border-color: black;
    }

    100% {
      box-shadow: 0 0 20px 16px transparent;
      border-color: $color;
    }
  }
}

@include glowAnimation("good", $townsfolk);
@include glowAnimation("evil", $demon);
@include glowAnimation("traveller", $traveller);

@mixin glow($team, $alignment, $name) {
  .player.you.#{$team}.alignment-#{$alignment} .token {
    animation: #{$name}-glow 5s ease-in-out infinite;
  }
}

@include glow("townsfolk", "0", "good");
@include glow("townsfolk", "1", "evil");
@include glow("outsider", "0", "good");
@include glow("outsider", "1", "evil");
@include glow("minion", "0", "evil");
@include glow("minion", "1", "good");
@include glow("demon", "0", "evil");
@include glow("demon", "1", "good");
@include glow("traveller", "0", "traveller");
@include glow("traveller", "1", "traveller");
@include glow("traveller", "2", "traveller");

.player.you .token {
  animation: townsfolk-glow 5s ease-in-out infinite;
}

/****** Speaking in voice chat ******/
.player.speaking .token {
  outline: 3px solid rgba(255, 255, 255, 0.85);
  outline-offset: 2px;
  transition: outline-color 150ms;
}

/****** Away in a private chat ******/
.player .in-chat {
  position: absolute;
  top: 2%;
  right: 2%;
  z-index: 3;
  color: white;
  opacity: 0.85;
  filter: drop-shadow(0 0 3px black);
  pointer-events: auto;

  &.with-me {
    color: $townsfolk;
    opacity: 1;
  }
}

/****** Camera card (#129) ******/
.player .seat-video {
  position: absolute;
  bottom: 100%;
  left: 50%;
  width: 110%;
  margin-bottom: 4px;
  transform: translateX(-50%);
  z-index: 5;
  pointer-events: none;
  font-size: clamp(8px, 0.9vmin, 13px);

  &.below {
    bottom: auto;
    top: 100%;
    margin: 4px 0 0;
  }
}

/****** Picking seats for a private chat ******/
.player .invite-overlay {
  position: absolute;
  bottom: 100%;
  left: 50%;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  gap: 4px;
}
.player .invite-action {
  border: 2px solid white;
  border-radius: 50%;
  width: 2em;
  height: 2em;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  cursor: pointer;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: background 200ms;

  &:hover,
  &:focus-visible {
    background: $townsfolk;
  }
}

/****** Marked icon ******/
.player .marked {
  position: absolute;
  width: 100%;
  top: 0;
  filter: drop-shadow(0px 0px 6px black);
  pointer-events: none;
  display: flex;
  align-items: center;
  justify-content: center;
  transition: opacity 250ms;
  opacity: 0;

  &:before {
    content: " ";
    padding-top: 100%;
    display: block;
  }

  svg {
    height: 60%;
    width: 60%;
    position: absolute;
    stroke: white;
    stroke-width: 15px;

    path {
      fill: white;
    }
  }
}

.player.marked .marked {
  opacity: 0.5;
}

/****** Seat icon ********/
.player .seat {
  position: absolute;
  left: 2px;
  margin-top: -15%;
  color: #fff;
  filter: drop-shadow(0 0 3px black);
  cursor: default;
  z-index: 2;

  &.highlight {
    animation-iteration-count: 1;
    animation: redToWhite 1s normal forwards;
  }

  &.disconnected {
    color: red;
  }
}

// highlight animation
@keyframes redToWhite {
  from {
    color: $demon;
  }
  to {
    color: white;
  }
}

.player.you .seat {
  color: $townsfolk;
}

/* "Sit here" on an empty seat, for players */
.player .claim {
  position: absolute;
  left: 2px;
  margin-top: -15%;
  color: #fff;
  opacity: 0.5;
  filter: drop-shadow(0 0 3px black);
  cursor: pointer;
  z-index: 2;
  transition: all 200ms;

  &:hover {
    opacity: 1;
    color: $townsfolk;
    transform: scale(1.2);
  }
}

/***** Player name *****/
.player > .name {
  right: 10%;
  display: flex;
  flex-direction: column;
  justify-content: center;
  font-size: 120%;
  line-height: 120%;
  cursor: pointer;
  white-space: nowrap;
  width: 120%;
  background: rgba(0, 0, 0, 0.5);
  border: 3px solid black;
  border-radius: 10px;
  top: 5px;
  box-shadow: 0 0 5px black;
  padding: 0 4px;

  svg {
    top: 3px;
    margin-right: 2px;
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    flex-grow: 1;
  }

  &:hover,
  &.active {
    color: red;
  }

  .pronouns {
    font-size: 60%;
    line-height: 1;
    padding-bottom: 5px;
  }
}

.player.dead > .name {
  opacity: 0.5;
}

/* the placeholder of a seat nobody has claimed or labelled */
.player > .name.unnamed span:first-child {
  font-style: italic;
  opacity: 0.7;
}

/***** Player menu *****/
.player > .menu {
  position: absolute;
  left: 110%;
  bottom: -5px;
  text-align: left;
  font-size: 90%;
  white-space: nowrap;
  background: rgba(0, 0, 0, 0.5);
  padding: 2px 5px;
  border-radius: 10px;
  border: 3px solid #000;
  margin-left: 15px;
  cursor: pointer;
  box-shadow: 0 0 5px rgba(0, 0, 0, 0.5);

  &:before {
    content: " ";
    width: 0;
    height: 0;
    position: absolute;
    border: 10px solid transparent;
    border-right-color: black;
    right: 100%;
    bottom: 5px;
    margin-right: 2px;
  }

  li:hover {
    color: red;
  }

  li.disabled {
    cursor: not-allowed;
    opacity: 0.5;

    &:hover {
      color: white;
    }
  }

  svg {
    margin-right: 2px;
  }

  .two-votes-icon {
    transform: rotate(60deg);
  }
}

/***** Ability text *****/
#townsquare.public .circle .ability {
  display: none;
}

.circle .player .shroud:hover ~ .token .ability,
.circle .player .token:hover .ability {
  opacity: 1;
}

/**** Night reminders ****/
.player .night-order {
  z-index: 3;
}

.player.dead .night-order em {
  color: #ddd;
  background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, gray 100%);
}

/***** Reminder token *****/
.circle .reminder {
  background: url("../assets/reminder.webp") center center;
  background-size: 100%;
  width: 50%;
  height: 0;
  padding-bottom: 50%;
  box-sizing: content-box;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 5px 0 0 -25%;
  border-radius: 50%;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  transition: all 200ms;
  cursor: pointer;

  .text {
    line-height: 90%;
    color: black;
    font-size: 50%;
    font-weight: bold;
    text-align: center;
    margin-top: 50%;
    height: 100%;
    width: 100%;
    position: absolute;
    top: 15%;
    text-shadow:
      0 1px 1px #f6dfbd,
      0 -1px 1px #f6dfbd,
      1px 0 1px #f6dfbd,
      -1px 0 1px #f6dfbd;
  }

  .icon,
  &:after {
    content: " ";
    position: absolute;
    top: 0;
    width: 90%;
    height: 80%;
    background-size: 100%;
    background-position: center center;
    background-repeat: no-repeat;
    background-image: url("../assets/plus.webp");
    transition: opacity 200ms;
  }

  &:after {
    background-image: url("../assets/x.webp");
    opacity: 0;
    top: 5%;
    height: 90%;
  }

  &.add {
    opacity: 0;
    top: 30px;

    &:after {
      display: none;
    }

    .icon {
      top: 5%;
      height: 90%;
    }
  }

  &.custom {
    .icon {
      display: none;
    }

    .text {
      font-size: 70%;
      word-break: break-word;
      margin-top: 0;
      display: flex;
      align-items: center;
      align-content: center;
      justify-content: center;
      border-radius: 50%;
      top: 0;
    }
  }

  &:hover:before {
    opacity: 0;
  }

  &:hover:after {
    opacity: 1;
  }
}

.circle .reminderHoverTarget {
  opacity: 0;
  width: calc(50% + 8px);
  padding-top: calc(50% + 38px);
  margin-top: calc(-25% - 33px);
  margin-left: calc(-25% - 3.5px);
  border-radius: 0 0 999px 999px;
  pointer-events: auto;
  transform: none !important;
  z-index: -1;
}

.circle li:hover .reminder.add {
  opacity: 1;
  top: 0;
}

.circle li:hover .reminder.add:before {
  opacity: 1;
}

#townsquare.public .reminder {
  opacity: 0;
  pointer-events: none;
}
</style>
