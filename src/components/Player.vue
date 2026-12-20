<template>
  <li
    :style="placementStyle"
    :class="[placement.labelAbove ? 'label-above' : 'label-below']"
    data-test="seat"
    :data-seat="seat"
    :data-mine="isMine ? 'true' : 'false'"
    :data-speaking="isSpeaking ? 'true' : 'false'"
    :data-hand="handRaised ? 'up' : 'down'"
  >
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
          'hand-raised': handRaised,
          'no-vote': seatState.ghostVoteUsed,
          'two-votes': votes === 2,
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
      <!-- The portrait card (#148): their camera, or a placeholder -->
      <VideoTile
        class="seat-card"
        :identity="seatState.occupant"
        :caption="false"
        :speaking="isSpeaking"
        :mirror="isMine"
        :data-seat-card="seatState.occupant ? 'taken' : 'empty'"
        :dimmed="awayFromSquare"
        :data-away="awayFromSquare ? 'true' : 'false'"
      >
        <template #placeholder>
          <!-- an empty seat: the chair, which a player clicks to sit -->
          <button
            v-if="!seatState.occupant && canClaim"
            type="button"
            class="card-art chair claim"
            data-test="claim-seat"
            title="Sit here"
            aria-label="Sit here"
            @click="claimSeat"
          >
            <font-awesome-icon icon="chair" />
          </button>
          <span v-else-if="!seatState.occupant" class="card-art chair">
            <font-awesome-icon icon="chair" />
          </span>
          <!-- a taken seat without a camera (off, or hidden at night): their
               avatar (#150), by default their initial; never the chair -->
          <AvatarImage
            v-else
            class="card-art avatar"
            :avatar="occupant?.avatar"
            :name="displayName"
          />
        </template>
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
      </VideoTile>

      <!-- the pick vote on this seat (#355, #358) -->
      <PickSeat :seat="seat" />

      <!-- the character token, overlapping the card on its inner side -->
      <div class="token-spot">
        <!-- the storyteller's alive / dead toggle: the shroud in the
             grimoire, the life token in the town square view -->
        <div
          class="shroud"
          data-test="seat-shroud"
          v-press="isStoryteller && !ui.isPublic && !isNight"
          :aria-label="statusLabel"
          @click="toggleStatus()"
        ></div>
        <div
          class="life"
          data-test="seat-life"
          v-press="isStoryteller && ui.isPublic"
          :aria-label="statusLabel"
          @click="toggleStatus()"
        ></div>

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

        <!-- a click opens the token menu (#290); with another token's menu
             open, the storyteller's click nominates instead (TownSquare).
             While any menu is open no token shows its ability tooltip (#298):
             it would sit beside the menu, or overlap a neighbour's menu -->
        <Token
          ref="token"
          data-test="seat-token"
          data-token-menu-keep
          v-press="canOpenTokenMenu || isPickingSeat"
          :aria-label="
            isPickingSeat
              ? `Give ${label} the Ug hat`
              : canOpenTokenMenu
                ? tokenLabel
                : undefined
          "
          :aria-expanded="
            canOpenTokenMenu ? (isTokenMenuOpen ? 'true' : 'false') : undefined
          "
          :aria-controls="isTokenMenuOpen ? tokenMenuId : undefined"
          :hide-ability="tokenMenuSeat !== null"
          :role="role"
          :alignmentIndex="
            role.team === 'traveller' && ui.isPublic ? 0 : token.alignment
          "
          @set-role="$emit('trigger', ['tokenClick'])"
        />

        <transition name="fold">
          <ul
            v-if="isTokenMenuOpen"
            :id="tokenMenuId"
            class="token-menu"
            data-test="token-menu"
            data-token-menu-keep
          >
            <li v-if="tokenItems.character">
              <button
                type="button"
                data-test="token-menu-character"
                @click="changeCharacter"
              >
                <font-awesome-icon icon="masks-theater" />
                Change Character
              </button>
            </li>
            <li v-if="tokenItems.alignment">
              <button
                type="button"
                data-test="token-menu-alignment"
                @click="changeAlignment"
              >
                <font-awesome-icon icon="yin-yang" />
                Change Alignment
              </button>
            </li>
            <li v-if="tokenItems.ugHat">
              <button
                type="button"
                data-test="token-menu-ug-hat"
                @click="setUgHat(tokenItems.ugHat === 'give')"
              >
                <font-awesome-icon icon="hat-wizard" />
                {{
                  tokenItems.ugHat === "give"
                    ? "Give the Ug hat"
                    : "Take off the Ug hat"
                }}
              </button>
            </li>
            <BansheeMenuItems
              v-if="tokenItems.banshee"
              :seat="seat"
              :item="tokenItems.banshee"
              @close="closeTokenMenu"
            />
            <li v-if="tokenItems.nominateSelf">
              <button
                type="button"
                data-test="token-menu-nominate-self"
                @click="nominateSelf"
              >
                <font-awesome-icon icon="hand-point-right" />
                Nominate Self
              </button>
            </li>
            <!-- the Spy and the Widow see the Grimoire (#353) -->
            <template v-if="tokenItems.showGrimoire">
              <li>
                <button
                  type="button"
                  data-test="token-menu-show-grimoire"
                  @click="setGrimoireShown(true)"
                >
                  <font-awesome-icon icon="book-open" />
                  Show Grimoire
                </button>
              </li>
              <li>
                <button
                  type="button"
                  data-test="token-menu-hide-grimoire"
                  @click="setGrimoireShown(false)"
                >
                  <font-awesome-icon icon="eye-slash" />
                  Hide Grimoire
                </button>
              </li>
            </template>
            <li v-if="tokenItems.boomdandyVote">
              <button
                type="button"
                data-test="token-menu-boomdandy-vote"
                @click="startBoomdandyVote"
              >
                <font-awesome-icon icon="bomb" />
                Start Boomdandy vote
              </button>
            </li>
            <li v-if="tokenItems.roshambo">
              <button
                type="button"
                data-test="token-menu-roshambo"
                @click="startRoshambo"
              >
                <font-awesome-icon icon="hand-scissors" />
                Start roshambo
              </button>
            </li>
            <CharacterRuleToggle v-if="tokenItems.characterRule" :seat="seat" />
            <!-- the Wraith's eyes and catch chance (#354) -->
            <WraithMenuItem :seat="seat" @close="closeTokenMenu" />
            <!-- on-screen night info for this seat's player (#389) -->
            <WakeMenuItem
              v-if="tokenItems.wake"
              :seat="seat"
              @close="closeTokenMenu"
            />
          </ul>
        </transition>

        <!-- Claimed seat icon -->
        <font-awesome-icon
          icon="chair"
          v-if="seatState.occupant"
          class="seat"
          data-test="seat-claimed"
          :data-connected="isConnected ? 'true' : 'false'"
          :class="{
            highlight: isRolesDistributed,
            disconnected: !isConnected,
          }"
          :title="seatTitle"
        />
        <!-- Away in a private chat (yours, or another) -->
        <font-awesome-icon
          icon="comment-dots"
          v-if="chat"
          class="in-chat"
          data-test="seat-in-chat"
          :data-with-me="chat === myChat ? 'true' : 'false'"
          :class="{ 'with-me': chat === myChat }"
          :title="chatTitle"
        />

        <!-- Ghost vote icon -->
        <font-awesome-icon
          icon="check-to-slot"
          class="has-vote"
          data-test="seat-ghost-vote"
          v-if="seatState.isDead && !seatState.ghostVoteUsed"
          v-press="isStoryteller && !ui.isPublic && !isBanshee"
          :aria-label="`${displayName} has a ghost vote: mark it used`"
          @click="setGhostVoteUsed(true)"
          title="Ghost vote"
        />

        <!-- Two votes icon -->
        <font-awesome-icon
          icon="hands"
          class="two-votes"
          data-test="seat-two-votes"
          v-if="seatState.hasTwoVotes"
          v-press="isStoryteller && !ui.isPublic"
          :aria-label="`${displayName} has two votes: take one away`"
          @click="setTwoVotes(false)"
          title="Has two votes"
        />

        <!-- The God of Ug's hat (#359): public, so everyone sees it -->
        <font-awesome-icon
          icon="hat-wizard"
          class="ug-hat"
          data-test="seat-ug-hat"
          v-if="wearsUgHat"
          role="img"
          :aria-label="`${displayName} wears the Ug hat: votes twice`"
          title="Wears the Ug hat: votes twice"
        />

        <!-- A Banshee killed by the Demon (#351): public, so everyone sees it -->
        <font-awesome-icon
          icon="ghost"
          class="banshee"
          data-test="seat-banshee"
          v-if="isBanshee"
          role="img"
          :aria-label="`${displayName}, the Banshee, was killed by the Demon: votes twice, even dead`"
          title="The Banshee, killed by the Demon: votes twice, even dead"
        />

        <!-- Overlay icons; only the one in play can be focused -->
        <div class="overlay">
          <font-awesome-icon icon="hand" class="hand" />
          <font-awesome-icon
            icon="hand"
            class="vote first-vote"
            data-test="seat-vote"
            v-press="canOverrideVote && !!ballot"
            :aria-label="`${displayName} votes yes: change their vote`"
            @click="vote()"
          />
          <font-awesome-icon
            icon="hand"
            class="vote second-vote"
            @click="vote()"
          />
          <font-awesome-icon
            icon="xmark"
            class="vote"
            data-test="seat-vote-no"
            v-press="canOverrideVote && !ballot"
            :aria-label="`${displayName} votes no: change their vote`"
            @click="vote()"
          />
          <font-awesome-icon icon="question" class="vote" @click="vote()" />
          <font-awesome-icon
            icon="circle-xmark"
            class="cancel"
            data-test="seat-cancel"
            v-press="isFrom && choosing !== 'nominate'"
            title="Cancel"
            aria-label="Cancel"
            @click="cancel()"
          />
          <font-awesome-icon
            icon="right-left"
            class="swap"
            data-test="seat-swap"
            v-press="choosing === 'swap' && !isFrom"
            @click="swapPlayer(seat)"
            title="Swap seats with this player"
            :aria-label="`Swap seats with ${displayName}`"
          />
          <font-awesome-icon
            icon="rotate-right"
            class="move"
            data-test="seat-move"
            v-press="choosing === 'move' && !isFrom"
            @click="movePlayer(seat)"
            title="Move player to this seat"
            :aria-label="`Move to ${label}`"
          />
          <font-awesome-icon
            icon="hand-point-right"
            class="nominate"
            data-test="seat-nominate"
            v-press="choosing === 'nominate'"
            @click="nominatePlayer(seat)"
            title="Nominate this player"
            :aria-label="`Nominate ${displayName}`"
          />
          <!-- the Psychopath's opponent in a roshambo (#352) -->
          <font-awesome-icon
            icon="hand-scissors"
            class="roshambo"
            data-test="seat-roshambo"
            v-press="choosing === 'roshambo' && !isFrom && isPlayerSeat"
            @click="pickRoshambo(seat)"
            title="Roshambo against this player"
            :aria-label="`Roshambo against ${displayName}`"
          />
        </div>

        <!-- On block icon -->
        <div class="marked">
          <font-awesome-icon icon="skull" />
        </div>
      </div>
      <button
        ref="name"
        type="button"
        class="name"
        data-test="seat-name"
        :aria-expanded="isMenuOpen ? 'true' : 'false'"
        :aria-controls="menuId"
        @click="isMenuOpen = !isMenuOpen"
        :class="{ active: isMenuOpen, unnamed: !name }"
        :data-unnamed="name ? 'false' : 'true'"
      >
        <span class="label-name" data-test="seat-label">{{ label }}</span>
        <span class="pronouns" v-if="pronouns" data-test="seat-pronouns">{{
          pronouns
        }}</span>
        <span v-else-if="canClaim" class="pronouns hint">Click to claim</span>
        <!-- beside the name, outside its text -->
        <font-awesome-icon
          v-if="isMicMuted"
          icon="microphone-slash"
          class="mic-off"
          data-test="seat-mic-off"
          aria-label="Microphone muted"
        />
        <!-- you muted them for yourself (#306): only you see it -->
        <font-awesome-icon
          v-if="isMutedByMe"
          icon="volume-xmark"
          class="muted-by-me"
          data-test="seat-muted-by-me"
          aria-label="Muted for you"
        />
      </button>

      <transition name="fold">
        <!-- Escape closes it, and focus goes back to the name -->
        <ul
          class="menu"
          data-test="seat-menu"
          :id="menuId"
          v-if="isMenuOpen"
          @keydown.esc.stop="closeMenu()"
        >
          <!-- how loud they play for you (#306): every occupied seat alike -->
          <li v-if="showVolume" class="voice-volume" data-test="seat-volume">
            <VoiceVolumeControl
              :identity="seatState.occupant ?? ''"
              :name="displayName"
            />
          </li>
          <li v-if="isMine">
            <button type="button" class="raise-hand" @click="raiseHand">
              <font-awesome-icon icon="hand" />
              {{ handLabel }}
            </button>
          </li>
          <li v-if="canChangeAlignment">
            <button
              type="button"
              class="change-alignment"
              @click="changeAlignment"
            >
              <font-awesome-icon icon="yin-yang" />
              Change Alignment
            </button>
          </li>
          <!-- #307: your own seat's pronouns are your account's; the
               storyteller notes an empty seat's -->
          <li v-if="canChangePronouns">
            <button
              type="button"
              class="change-pronouns"
              @click="changePronouns"
            >
              <font-awesome-icon icon="venus-mars" />
              Change Pronouns
            </button>
          </li>
          <li v-if="isStoryteller && !seatState.occupant">
            <button type="button" class="rename" @click="changeName">
              <font-awesome-icon icon="user-pen" />
              Rename
            </button>
          </li>
          <template v-if="isStoryteller">
            <li v-if="view.public.settings.twoVotesEnabled">
              <button
                type="button"
                class="toggle-two-votes"
                :aria-pressed="seatState.hasTwoVotes ? 'true' : 'false'"
                @click="setTwoVotes(!seatState.hasTwoVotes, true)"
              >
                <font-awesome-icon icon="hands" class="two-votes-icon" />
                Has Two Votes
              </button>
            </li>
            <li>
              <button
                type="button"
                class="move-player"
                :class="{ disabled: isVoting }"
                :aria-disabled="isVoting ? 'true' : 'false'"
                @click="movePlayer()"
              >
                <font-awesome-icon icon="rotate-right" />
                Move Player
              </button>
            </li>
            <li>
              <button
                type="button"
                class="swap-player"
                :class="{ disabled: isVoting }"
                :aria-disabled="isVoting ? 'true' : 'false'"
                @click="swapPlayer()"
              >
                <font-awesome-icon icon="right-left" />
                Swap Seats
              </button>
            </li>
            <li>
              <button
                type="button"
                class="remove-player"
                :class="{ disabled: isVoting }"
                :aria-disabled="isVoting ? 'true' : 'false'"
                @click="removePlayer"
              >
                <font-awesome-icon icon="circle-xmark" />
                Remove
              </button>
            </li>
            <li v-if="seatState.occupant">
              <button type="button" class="empty-seat" @click="emptySeat">
                <font-awesome-icon icon="chair" />
                Empty Seat
              </button>
            </li>
            <li v-if="occupant?.kind === 'player' && voiceAvailable">
              <button
                type="button"
                class="camera-switch"
                data-test="seat-camera-switch"
                @click="toggleCamera"
              >
                <font-awesome-icon
                  :icon="isCameraBlocked ? 'video' : 'video-slash'"
                />
                {{ isCameraBlocked ? "Allow Camera" : "Turn Camera Off" }}
              </button>
            </li>
            <li v-if="seatState.occupant">
              <button
                type="button"
                class="invite-storyteller"
                @click="inviteStoryteller"
              >
                <font-awesome-icon icon="user-group" />
                Invite as co-storyteller
              </button>
            </li>
            <li v-if="!view.public.nomination && !view.public.pick">
              <button
                type="button"
                class="start-nomination"
                @click="nominatePlayer()"
              >
                <font-awesome-icon icon="hand-point-right" />
                {{ isNominating ? "Cancel Nomination" : "Nomination" }}
              </button>
            </li>
          </template>
          <li v-if="canInviteToChat">
            <button
              type="button"
              class="invite-to-chat"
              data-test="seat-invite-to-chat"
              @click="inviteToChat"
            >
              <font-awesome-icon icon="comment-dots" />
              {{ myChat ? "Invite to your chat" : "Invite to private chat" }}
            </button>
          </li>
          <li v-if="view.me?.kind === 'player'">
            <button
              type="button"
              class="claim-seat"
              :class="{ disabled: seatState.occupant && !isMine }"
              :aria-disabled="seatState.occupant && !isMine ? 'true' : 'false'"
              @click="claimSeat"
            >
              <font-awesome-icon icon="chair" />
              <template v-if="!seatState.occupant"> Claim seat</template>
              <template v-else-if="isMine"> Leave Seat </template>
              <template v-else> Seat Occupied</template>
            </button>
          </li>
        </ul>
      </transition>
    </div>

    <div class="reminders">
      <div
        class="reminder"
        data-test="reminder"
        :key="index + ' ' + reminder.id + ' ' + reminder.name"
        v-for="(reminder, index) in reminders"
        :class="[{ custom: reminder.imageAlt === 'custom' }, reminder.id]"
        :style="reminderStyle(index)"
        v-press="canEditReminders"
        :aria-label="`Remove reminder: ${reminder.name}`"
        :title="reminder.name"
        @click="removeReminder(index)"
      >
        <span
          class="icon"
          :style="{ backgroundImage: cssUrl(getImage(reminder, 0, ui)) }"
        ></span>
        <span class="text">{{ reminder.name }}</span>
      </div>
      <div
        class="reminder add"
        data-test="reminder-add"
        :style="reminderStyle(reminders.length)"
        v-press="canEditReminders"
        :aria-label="`Add a reminder to ${label}`"
        @click="$emit('trigger', ['openReminderModal'])"
      >
        <span class="icon"></span>
      </div>
    </div>
  </li>
</template>

<script>
import formatNightReminder from "../utils/formatNightReminder";
import cssUrl from "../utils/cssUrl";
import { getImage } from "../utils/roleImage";
import Token from "./Token.vue";
import VideoTile from "./VideoTile.vue";
import AvatarImage from "./AvatarImage.vue";
import CharacterRuleToggle from "./CharacterRuleToggle.vue";
import { press } from "../utils/press.ts";
import {
  chatOf,
  dmThreadWith,
  invitable,
  isAway,
  isStoryteller,
  myLocation,
  myNotebook,
  canChangeSeatAlignment,
  hasTokenMenu,
  isPlayerSeat,
  tokenMenuItems,
  placeName,
  voiceInviteCommand,
  mySeat,
  nextAlignment,
  notebookWithRole,
  notebookWithoutReminder,
  reminderToken,
  seatDisplayName,
  seatName,
  seatPronouns,
  seatHandRaised,
  seatReminders,
  seatToken,
  seatVotes,
  sendOrToast,
  ugHatWearer,
  handLabel,
  isBansheeKilled,
  toggleHandCommand,
  useGame,
  viewCanStillVote,
  viewNightNumbers,
} from "../game";
import { useUiStore } from "../stores/ui";
import { useAccountStore } from "../stores/account.ts";
import { useVoice } from "../game/voice";
import { useVoiceVolumes } from "../game/voice/volumes.ts";
import {
  cardFit,
  cardSize,
  reminderSpot,
  seatPlacement,
} from "../utils/seatLayout";
import VoiceVolumeControl from "./VoiceVolumeControl.vue";
import PickSeat from "./PickSeat.vue";
import BansheeMenuItems from "./BansheeMenuItems.vue";
import WakeMenuItem from "./WakeMenuItem.vue";
import WraithMenuItem from "./WraithMenuItem.vue";

export default {
  components: {
    AvatarImage,
    CharacterRuleToggle,
    BansheeMenuItems,
    WakeMenuItem,
    WraithMenuItem,
    Token,
    VideoTile,
    VoiceVolumeControl,
    PickSeat,
  },
  directives: { press },
  emits: ["trigger"],
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      account: useAccountStore(),
      speaking: useVoice().speaking,
      voiceState: useVoice().state,
      voiceAvailable: useVoice().available,
      voiceVolumes: useVoiceVolumes().volumes,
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
    /**
     * The storyteller is choosing a seat to "swap", "move", "nominate" or
     * play "roshambo" against (#352).
     */
    choosing: {
      type: [String, null],
      default: null,
    },
    /** This seat is the one the swap, move or nomination starts from. */
    isFrom: {
      type: Boolean,
    },
    /** The seat whose token menu (#290) is open, if any: one at a time. */
    tokenMenuSeat: {
      type: [String, null],
      default: null,
    },
  },
  computed: {
    isStoryteller() {
      return isStoryteller(this.view);
    },
    seatState() {
      return this.view.public.seatsById[this.seat];
    },
    /** The hand as this viewer sees it: its vote during a nomination (#291). */
    handRaised() {
      return seatHandRaised(this.view, this.seat);
    },
    isNight() {
      return this.view.public.phase.time === "night";
    },
    /** The seat menu's id, for the name button's aria-controls. */
    menuId() {
      return `seat-menu-${this.seat}`;
    },
    /** What the shroud (or life token) does, for a screen reader. */
    statusLabel() {
      const { isDead, ghostVoteUsed } = this.seatState;
      const name = this.label;
      if (!isDead) return `${name} is alive: mark them dead`;
      if (this.ui.isPublic && !ghostVoteUsed && !this.isBanshee) {
        return `${name} is dead: mark their ghost vote used`;
      }
      return `${name} is dead: mark them alive`;
    },
    /** What this seat's token menu (#290) offers the viewer. */
    tokenItems() {
      return tokenMenuItems(this.view, this.seat);
    },
    /**
     * The token opens its menu (#290): not in the town square view, where
     * the token is face down, nor while choosing a seat to swap, move or
     * nominate, whose icons take the click.
     */
    canOpenTokenMenu() {
      return (
        !this.ui.isPublic &&
        !this.choosing &&
        hasTokenMenu(this.view, this.seat)
      );
    },
    isTokenMenuOpen() {
      return this.tokenMenuSeat === this.seat;
    },
    /** A player sits here: a possible roshambo opponent (#352). */
    isPlayerSeat() {
      return isPlayerSeat(this.view, this.seat);
    },
    /** How many votes this seat has: a second vote, or the Ug hat (#359). */
    votes() {
      return seatVotes(this.view, this.seat);
    },
    /** Killed by the Demon as the Banshee (#351): never spends a ghost vote. */
    /** The seat menu's Raise Hand: what it does next (#351). */
    handLabel() {
      return handLabel(this.view);
    },
    isBanshee() {
      return isBansheeKilled(this.view, this.seat);
    },
    wearsUgHat() {
      return ugHatWearer(this.view) === this.seat;
    },
    /** The storyteller is choosing a seat for the Ug hat (#359). */
    isPickingSeat() {
      return !!this.ui.seatPick && this.isStoryteller && !this.ui.isPublic;
    },
    tokenMenuId() {
      return `token-menu-${this.seat}`;
    },
    tokenLabel() {
      return this.role.name
        ? `${this.label}: ${this.role.name}. Token menu`
        : `${this.label}: no character. Token menu`;
    },
    /** The storyteller can change a locked-in vote on this seat. */
    canOverrideVote() {
      return this.isStoryteller && this.voteLocked;
    },
    /** Reminders: the storyteller's, or a player's own notes. */
    canEditReminders() {
      return (
        !this.ui.isPublic &&
        (this.isStoryteller || myNotebook(this.view) !== null)
      );
    },
    name() {
      return seatName(this.view, this.seat);
    },
    displayName() {
      return seatDisplayName(this.view, this.seat);
    },
    /** What shows under the name (#307): the occupant's, or the note. */
    pronouns() {
      return seatPronouns(this.view, this.seat);
    },
    /**
     * Change Pronouns: your own seat opens your account's (signed in), the
     * storyteller notes an empty seat's (#307). Nobody else's.
     */
    canChangePronouns() {
      if (this.isMine) return this.account.signedIn;
      return this.isStoryteller && !this.seatState.occupant;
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
    /** A storyteller turned this player's camera off. */
    isCameraBlocked() {
      const id = this.seatState.occupant;
      return !!id && this.view.public.cameras.blocked.includes(id);
    },
    /** Where this seat sits on the circle, and its token on its card. */
    placement() {
      const seats = this.view.public.seats;
      return seatPlacement(seats.indexOf(this.seat), seats.length);
    },
    /**
     * The label: the name, or for an unnamed empty seat its number ("Seat
     * 3"; a player sees "Click to claim" under it).
     */
    label() {
      if (this.name || this.seatState.occupant) return this.displayName;
      return `Seat ${this.view.public.seats.indexOf(this.seat) + 1}`;
    },
    /**
     * The seat menu's volume control (#306): for whoever sits here, but you,
     * while voice is on. Never from whether you hear them now: at night it
     * looks the same for everyone, so it can't tell who is away.
     */
    showVolume() {
      const o = this.occupant;
      return (
        this.voiceAvailable &&
        !!o &&
        !this.isMine &&
        o.kind !== "spectator" &&
        !o.bot
      );
    },
    /** You muted them for yourself (#306). */
    isMutedByMe() {
      const id = this.seatState.occupant;
      return !!id && !this.isMine && this.voiceVolumes[id] === 0;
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
    /**
     * Someone else's card dims while the view places them in a private chat
     * or a public room (#246). Only from this viewer's view: at night a
     * player with the storyteller is, to other players, in the town square
     * (#164), so their card doesn't dim for them.
     */
    awayFromSquare() {
      return !this.isMine && isAway(this.view, this.seatState.occupant);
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
      return (
        this.token.role ||
        /** @type {Partial<import("../../engine/index.ts").RoleDefinition>} */ ({})
      );
    },
    canChangeAlignment() {
      return canChangeSeatAlignment(this.view, this.seat);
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
      return (
        (this.role.id && viewNightNumbers(this.view)[this.role.id]) ||
        /** @type {{ first?: number; other?: number }} */ ({})
      );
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
    /**
     * The seat's place (#148): its card's centre on the circle, as CSS
     * variables the stylesheet turns into a position, and the card's size.
     */
    placementStyle() {
      // relative to the town square's circle (a percent of the circle's
      // --side, which follows resizes and rotation), so the cards never outgrow it
      const size = cardSize(this.view.public.seats.length) + this.ui.zoom;
      const p = this.placement;
      return {
        // times this browser's Camera Size (#279, on the circle)
        "--card-want": `calc(${Math.max(size, 4)} * var(--camera-scale, 1) * var(--side) / 100)`,
        "--fit": cardFit(this.view.public.seats.length),
        "--x": p.x,
        "--y": p.y,
        "--token-x": p.tokenX,
        "--token-y": p.tokenY,
        // the unit vector from the seat towards the circle's centre, which
        // its reminders follow (#369)
        "--in-x": p.inX,
        "--in-y": p.inY,
      };
    },
  },
  data() {
    return {
      isMenuOpen: false,
    };
  },
  watch: {
    // an entry that closes the menu takes the focused button with it: focus
    // goes back to the name rather than to the page
    isMenuOpen(open) {
      // never with a token menu open (#290)
      if (open) {
        if (this.tokenMenuSeat !== null) {
          this.$emit("trigger", ["closeTokenMenu"]);
        }
        return;
      }
      const menu = this.$el?.querySelector?.(".menu");
      if (!menu?.contains(document.activeElement)) return;
      const name = /** @type {HTMLButtonElement | undefined} */ (
        this.$refs.name
      );
      this.$nextTick(() => name?.focus());
    },
    // a token menu opening closes the seat menus (#290); closing this
    // seat's gives focus back to its token, when it was in the menu
    tokenMenuSeat(seat) {
      if (seat !== null) this.isMenuOpen = false;
      if (seat !== this.seat) this.focusToken();
    },
  },
  methods: {
    closeMenu() {
      this.isMenuOpen = false;
    },
    /** Focus the token, if focus is in its menu (which is about to go). */
    focusToken() {
      const menu = this.$el?.querySelector?.(".token-menu");
      if (!menu?.contains(document.activeElement)) return;
      /** @type {{ $el?: HTMLElement } | undefined} */ (
        this.$refs.token
      )?.$el?.focus?.();
    },
    /** Token menu: Change Character, the role modal (as the token was). */
    changeCharacter() {
      // focus first, so the modal gives it back to the token when it closes
      this.focusToken();
      this.$emit("trigger", ["closeTokenMenu"]);
      this.$emit("trigger", ["openRoleModal"]);
    },
    /** Token menu: give this seat the Ug hat, or take it off (#359). */
    setUgHat(wear) {
      this.focusToken();
      this.$emit("trigger", ["setUgHat", wear]);
    },
    /** Close the token menu after one of its entries (#351's, say). */
    closeTokenMenu() {
      this.focusToken();
      this.$emit("trigger", ["closeTokenMenu"]);
    },
    /** Token menu: this seat nominates itself. */
    nominateSelf() {
      this.focusToken();
      this.$emit("trigger", ["nominateSelf"]);
    },
    /**
     * Token menu: Show Grimoire (a snapshot, refreshed by showing it again)
     * or Hide Grimoire, to this seat's player (#353). Only the storyteller
     * who did it sees the toast; nobody else's view changes.
     */
    async setGrimoireShown(shown) {
      this.focusToken();
      this.$emit("trigger", ["closeTokenMenu"]);
      const ok = await this.send({
        type: shown ? "showGrimoire" : "hideGrimoire",
        seat: this.seat,
      });
      if (ok) {
        this.$dialog.toast(
          shown
            ? `Showing the Grimoire to ${this.label}`
            : `The Grimoire is hidden from ${this.label}`,
        );
      }
    },
    /** Token menu: the Boomdandy's pointing vote (#355), for everyone. */
    async startBoomdandyVote() {
      this.focusToken();
      this.$emit("trigger", ["closeTokenMenu"]);
      await this.send({ type: "startPick", kind: "boomdandy" });
    },
    /** Token menu: start a roshambo (#352); pick the opponent next. */
    startRoshambo() {
      this.focusToken();
      this.$emit("trigger", ["roshamboPlayer"]);
    },
    /** The roshambo's opponent, picked. */
    pickRoshambo(seat) {
      this.$emit("trigger", ["roshamboPlayer", seat]);
    },
    formatNightReminder,
    /** Where reminder `index` sits on its seat's inward line (#369). */
    reminderStyle(index) {
      const { step, lane } = reminderSpot(index);
      return { "--step": step, "--lane": lane };
    },
    cssUrl,
    getImage,
    /** Raise or lower the hand; a seat with two votes steps 0, 1, 2 (#351). */
    async raiseHand() {
      if (!this.isMine) return;
      const command = toggleHandCommand(this.view, false);
      if (command) await this.send(command);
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
            this.role.id ?? null,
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
      if (!this.canChangePronouns) return;
      if (this.isMine) {
        // they're your account's (#307): edited in the account window
        this.isMenuOpen = false;
        // after the closing menu has given focus back to the name, so the
        // account window takes it (and gives it back there on closing)
        await this.$nextTick();
        await this.$nextTick();
        this.account.openAccount({ focus: "pronouns" });
        return;
      }
      const pronouns = await this.$dialog.prompt(
        "Pronouns for this seat",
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
        } else if (ghostVoteUsed || this.isBanshee) {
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
      // a Banshee killed by the Demon never spends it (#351)
      if (used && this.isBanshee) return false;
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
      if (this.dmThread) this.ui.openChat(this.dmThread);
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
      const value = this.votes === 2 && count === 1 ? 2 : count === 0 ? 1 : 0;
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

/***** Seat card (#148) *****/
// The seat is an upright square card (.player), with the character token
// (.token-spot) overlapping it on the side facing the centre: the li's
// --token-x / --token-y (-1..1, from the card's centre) say where. Its
// diameter is the li's --token (TownSquare.vue): 58% of the card, times
// Token Size (#279).
$token: var(--token);

.circle .player {
  &:before {
    content: " ";
    display: block;
    padding-top: 100%;
  }

  > .seat-card {
    position: absolute;
    inset: 0;
    aspect-ratio: auto;
    border-radius: 12%;
    border: 3px solid rgba(255, 255, 255, 0.35);
    background: linear-gradient(160deg, #2b2b33, #121216);
    box-shadow: 0 0 10px black;
    font-size: clamp(9px, 1.2vmin, 14px);
    z-index: 1;
  }

  > .token-spot {
    position: absolute;
    width: $token;
    left: calc((1 + var(--token-x)) * 50% - #{$token} / 2);
    top: calc((1 + var(--token-y)) * 50% - #{$token} / 2);
    z-index: 2;

    &:before {
      content: " ";
      display: block;
      padding-top: 100%;
    }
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
  &.roshambo,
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
    &.fa-hand * {
      fill: url(#demon);
    }

    &.hand.fa-hand {
      height: 55%;
      transform: none;
      transform-origin: center 175%;
      transition: all 500ms;
      & * {
        fill: url(#default);
      }
    }

    &.fa-xmark *,
    &.fa-question * {
      fill: url(#townsfolk);
    }
  }
}

.player.hand-raised .overlay svg.hand.fa-hand {
  opacity: 1;
  transform: rotateZ(45deg) translateY(-35%);
}

#townsquare.vote .player .overlay svg.hand.fa-hand {
  opacity: 0;
}

// other player voted yes, but is not locked yet
#townsquare.vote .player.vote-yes .overlay svg.vote.fa-hand {
  opacity: 0.5;
  transform: scale(1);
}

#townsquare.vote .player:not(.vote-twice) .overlay svg.second-vote.fa-hand {
  opacity: 0 !important;
}

#townsquare.vote .player.two-votes .overlay svg.first-vote.fa-hand {
  right: 50%;
}

#townsquare.vote .player.two-votes .overlay svg.second-vote.fa-hand {
  left: 50%;
}

// you voted yes | a locked vote yes | a locked vote no
#townsquare.vote .player.you.vote-yes .overlay svg.vote.fa-hand,
#townsquare.vote .player.vote-lock.vote-yes .overlay svg.vote.fa-hand,
#townsquare.vote .player.vote-lock.vote-hidden .overlay svg.vote.fa-question,
#townsquare.vote
  .player.vote-lock:not(.vote-yes):not(.vote-hidden)
  .overlay
  svg.vote.fa-xmark {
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
li.roshambo.can-roshambo:not(.from) .player .overlay svg.roshambo,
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

/****** The Ug hat (#359): public, in every view ********/
.player .ug-hat {
  position: absolute;
  top: -14%;
  left: -10%;
  z-index: 4;
  font-size: 180%;
  color: #e0b04c;
  filter: drop-shadow(0 0 3px black);
  transform: rotate(-20deg);
  pointer-events: auto;
}

/****** A Banshee killed by the Demon (#351): public, in every view ********/
.player .banshee {
  position: absolute;
  top: -12%;
  right: -8%;
  z-index: 4;
  font-size: 150%;
  color: #d8e6f0;
  filter: drop-shadow(0 0 4px #5aa0d8);
  pointer-events: auto;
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

/****** The card's placeholders ******/
.seat-card .card-art {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  color: rgba(255, 255, 255, 0.45);
}

// an empty seat: the chair (a button for a player who can sit there)
.seat-card .chair {
  font-size: 2.6em;
  background: radial-gradient(circle at 50% 40%, #3a3328, #15130f 75%);
}
.seat-card button.chair {
  border: 0;
  padding: 0;
  cursor: pointer;
  transition: color 200ms;

  &:hover,
  &:focus-visible {
    color: $townsfolk;
  }
}
.circle .player > .seat-card[data-seat-card="empty"] {
  border-style: dashed;
}

// a taken seat without a camera: their avatar (AvatarImage fills the card,
// its default being their initial)
.seat-card .avatar {
  font-size: 2.4em;
}

.player.you > .seat-card {
  border-color: $townsfolk;
}
.circle .player.speaking > .seat-card {
  border-color: #6dd36d;
  box-shadow: 0 0 12px #6dd36d;
}
.player.dead > .seat-card {
  filter: grayscale(0.85) brightness(0.7);
}

/****** Picking seats for a private chat ******/
.player .invite-overlay {
  position: absolute;
  inset: 0;
  z-index: 30;
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 6px;
  background: rgba(0, 0, 0, 0.35);
}
.player .invite-action {
  border: 2px solid white;
  border-radius: 50%;
  width: 2.4em;
  height: 2.4em;
  font-size: 1.2em;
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

/***** Player name *****/
// in a dark box above the card for seats in the top half, below it
// elsewhere (the li's label-above / label-below)
.player > .name {
  position: absolute;
  left: 50%;
  transform: translateX(-50%);
  display: flex;
  flex-direction: column;
  justify-content: center;
  // scaled with the card, so 15 to 20 seats keep their labels apart
  font-size: clamp(11px, calc(var(--card) * 0.16), 22px);
  line-height: 120%;
  cursor: pointer;
  white-space: nowrap;
  min-width: 90%;
  max-width: 150%;
  background: rgba(0, 0, 0, 0.65);
  border: 2px solid black;
  border-radius: 8px;
  box-shadow: 0 0 5px black;
  padding: 0 6px;
  z-index: 3;

  .label-above & {
    bottom: calc(100% + 3px);
  }
  .label-below & {
    top: calc(100% + 3px);
  }

  &:has(.mic-off) {
    padding-right: 1.3em;
  }
  .mic-off {
    position: absolute;
    right: 0.35em;
    top: 50%;
    transform: translateY(-50%);
    font-size: 75%;
    color: #ff6b6b;
  }
  // muted for you (#306), on the other side
  &:has(.muted-by-me) {
    padding-left: 1.3em;
  }
  .muted-by-me {
    position: absolute;
    left: 0.35em;
    top: 50%;
    transform: translateY(-50%);
    font-size: 75%;
    color: #ffb36b;
  }

  span {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
    text-align: center;
    flex-grow: 1;
  }

  // it's a button
  margin: 0;
  color: inherit;
  font-family: inherit;
  font-weight: inherit;

  &:hover,
  &.active,
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
    outline-offset: 2px;
  }

  .pronouns {
    font-size: 60%;
    line-height: 1;
    padding-bottom: 5px;
    // free text (#307): one line, cut short with an ellipsis
    max-width: 100%;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
}

.player.dead > .name {
  opacity: 0.5;
}

/* the placeholder of a seat nobody has claimed or labelled */
.player > .name.unnamed span:first-child {
  font-style: italic;
  opacity: 0.8;
}
.player > .name .hint {
  opacity: 0.7;
}

/***** Player menu, and the token menu (#290) *****/
.player > .menu,
.token-spot > .token-menu {
  position: absolute;
  left: 110%;
  bottom: -5px;
  // as wide as its longest entry (the entries are 100%-wide buttons)
  width: max-content;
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

  li {
    list-style: none;
  }

  // each entry is a button the width of the menu
  button {
    display: block;
    width: 100%;
    margin: 0;
    padding: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    text-align: left;
    white-space: nowrap;
    cursor: pointer;

    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }

  button.disabled {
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

  // the volume control (#306), set apart from the actions below it
  li.voice-volume {
    cursor: default;
    min-width: 11em;
    padding-bottom: 2px;
    margin-bottom: 2px;
    border-bottom: 1px solid rgba(255, 255, 255, 0.25);

    &:last-child {
      border-bottom: 0;
      margin-bottom: 0;
    }
  }
}

// beside the token, its arrow at the token's middle; a little larger than
// the seat menu's text, as the token sits over the card
.token-spot > .token-menu {
  left: 100%;
  bottom: auto;
  top: 50%;
  translate: 0 -50%;
  margin: 0 0 0 10px;
  z-index: 4;

  &:before {
    bottom: auto;
    top: 50%;
    translate: 0 -50%;
  }

  svg {
    width: 1.1em;
    margin-right: 6px;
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

// while choosing a seat (to swap, move or nominate), the order number never
// blocks the choice icon it can overlap on a small circle
li.nominate .player .night-order,
li.nominate .player .night-order em,
li.swap .player .night-order,
li.swap .player .night-order em,
li.move .player .night-order,
li.move .player .night-order em,
li.roshambo .player .night-order,
li.roshambo .player .night-order em,
li.from .player .night-order,
li.from .player .night-order em {
  pointer-events: none;
}

.player.dead .night-order em {
  color: #ddd;
  background: linear-gradient(180deg, rgba(0, 0, 0, 1) 0%, gray 100%);
}

/***** Reminder tokens *****/
// Reminders run from just inside the token towards the circle's centre
// (#369): along the li's --in-x / --in-y, one --step per reminder, with
// further lanes (--lane) beside the first. .reminders is a point at the
// token's centre; each reminder is placed from it.
.circle > li > .reminders {
  position: absolute;
  left: calc((1 + var(--token-x)) * 50%);
  top: calc((1 + var(--token-y)) * 50%);
  width: 0;
  height: 0;
  pointer-events: none;
  // a reminder's diameter (with its border), and the spacing between them
  --rd: calc(#{$token} * 0.44 + 6px);
  --pitch: calc(var(--rd) + 2px);

  > * {
    pointer-events: auto;
  }
}

.circle > li > .reminders > .reminder {
  position: absolute;
  // along the inward line, and across it (lanes nest, so 0.87 of a step)
  --along: calc(
    #{$token} / 2 + 2px + var(--rd) / 2 + var(--step) * var(--pitch)
  );
  --across: calc(var(--lane) * var(--pitch) * 0.87);
  left: calc(
    var(--in-x) * var(--along) - var(--in-y) * var(--across) - var(--rd) / 2
  );
  top: calc(
    var(--in-y) * var(--along) + var(--in-x) * var(--across) - var(--rd) / 2
  );
  width: calc(#{$token} * 0.44);
  height: calc(#{$token} * 0.44);
  padding: 0;
}

.circle .reminder {
  background: url("../assets/reminder.webp") center center;
  background-size: 100%;
  box-sizing: content-box;
  display: flex;
  align-items: center;
  justify-content: center;
  margin: 0;
  border-radius: 50%;
  border: 3px solid black;
  box-shadow: 0 0 10px rgba(0, 0, 0, 0.5);
  transition: all 200ms;
  cursor: pointer;

  // The label scales with the reminder (cqw: a share of its width), is
  // clamped to two lines inside the token and hidden when the token is too
  // small to read it; the full name stays in the title and aria-label (#383).
  container-type: size;

  .text {
    line-height: 1.05;
    color: black;
    font-size: 19cqw;
    font-weight: bold;
    text-align: center;
    position: absolute;
    left: 10%;
    right: 10%;
    top: 52%;
    display: -webkit-box;
    -webkit-box-orient: vertical;
    -webkit-line-clamp: 2;
    line-clamp: 2;
    overflow: hidden;
    overflow-wrap: anywhere;
    text-shadow:
      0 1px 1px #f6dfbd,
      0 -1px 1px #f6dfbd,
      1px 0 1px #f6dfbd,
      -1px 0 1px #f6dfbd;
  }

  @container (max-width: 33px) {
    .text {
      display: none;
    }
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
      font-size: 20cqw;
      line-clamp: 3;
      -webkit-line-clamp: 3;
      top: 50%;
      transform: translateY(-50%);
    }
  }

  &:hover:before {
    opacity: 0;
  }

  &:hover:after {
    opacity: 1;
  }
}

.circle li:hover .reminder.add,
.circle .reminder.add:focus-visible {
  opacity: 1;
}

/***** Keyboard focus on the seat's controls (v-press) *****/
.circle [data-press]:focus-visible {
  outline: 2px solid #008cf7;
  outline-offset: 2px;
}
.circle .reminder[data-press]:focus-visible,
.circle .life[data-press]:focus-visible {
  border-radius: 50%;
}
// the shroud's image is its :before; show it as on hover
#townsquare:not(.spectator) .player .shroud:focus-visible:before {
  opacity: 0.5;
  top: -10px;
  transform: scale(1);
}
#townsquare:not(.spectator) .player.dead .shroud:focus-visible:before {
  opacity: 1;
}

.circle li:hover .reminder.add:before {
  opacity: 1;
}

#townsquare.public .reminder {
  opacity: 0;
  pointer-events: none;
}
</style>
