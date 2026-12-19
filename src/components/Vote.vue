<template>
  <div id="vote" data-test="vote" v-if="nomination">
    <div class="arrows">
      <span class="nominee" :style="nomineeStyle"></span>
      <span class="nominator" :style="nominatorStyle"></span>
    </div>
    <div class="overlay">
      <audio src="../assets/sounds/countdown.mp3" preload="auto"></audio>
      <div v-if="needs" class="headline" data-test="vote-block-needs">
        <template v-if="needs.exile">
          <em class="gold">{{ needs.toExecute }}</em>
          {{ plural(needs.toExecute) }} to exile
        </template>
        <template v-else-if="needs.toTie !== null">
          <em class="gold">{{ needs.toTie }}</em>
          {{ plural(needs.toTie) }} to tie,
          <em class="gold">{{ needs.toExecute }}</em> to execute
        </template>
        <template v-else>
          <em class="gold">{{ needs.toExecute }}</em>
          {{ plural(needs.toExecute) }} to execute
        </template>
      </div>
      <em class="blue">{{ nominatorName }}</em> nominated
      <em>{{ nomineeName }}</em
      >!
      <br />
      <template v-if="showTally">
        <em class="blue">
          {{ tally.count }} vote{{ tally.count !== 1 ? "s" : "" }}
        </em>
        in favor
      </template>
      <template v-else> The vote is secret </template>
      <!-- no thresholds while votes are secret to this viewer (#356) -->
      <em v-if="voudon">(no majority needed)</em>
      <em v-else-if="needs">(majority is {{ tally.majority }})</em>
      <div v-if="voudon" class="rule-notice" data-test="vote-rule-notice">
        {{ voudonNotice }}
      </div>
      <div v-if="isStoryteller && secretToPlayers" data-test="vote-secret-note">
        <small
          >Secret to players: their own vote only, no tally, block or
          mark</small
        >
      </div>
      <div v-if="block" class="block">
        <div data-test="vote-block-status">{{ block.status }}</div>
        <div
          v-if="block.outcome"
          class="outcome"
          data-test="vote-block-outcome"
        >
          {{ block.outcome }}
        </div>
      </div>

      <template v-if="isStoryteller">
        <div v-if="!started" class="buttons">
          Time per player:
          <button
            type="button"
            class="speed"
            data-test="vote-slower"
            aria-label="Less time per player"
            title="Less time per player"
            @mousedown.prevent
            @click="setVotingSpeed(-100)"
          >
            <font-awesome-icon icon="circle-minus" />
          </button>
          {{ nomination.speedMs / 1000 }}s
          <button
            type="button"
            class="speed"
            data-test="vote-faster"
            aria-label="More time per player"
            title="More time per player"
            @mousedown.prevent
            @click="setVotingSpeed(100)"
          >
            <font-awesome-icon icon="circle-plus" />
          </button>
        </div>
        <div v-if="anySeatEmpty && !started">
          <em>
            <font-awesome-icon icon="triangle-exclamation" />
            Some seats are unoccupied
            <font-awesome-icon icon="triangle-exclamation" />
          </em>
        </div>
        <!-- two rows of paired controls: the clock, then mark and close -->
        <div class="button-group controls">
          <template v-if="!nomination.inProgress">
            <button
              type="button"
              class="button townsfolk"
              data-test="vote-countdown"
              @click="countdown"
            >
              <font-awesome-icon icon="stopwatch" />
              Countdown
            </button>
            <button
              type="button"
              class="button"
              data-test="vote-start"
              @click="start"
            >
              <template v-if="nomination.lockedUpTo">
                <font-awesome-icon icon="rotate-right" />
                Restart
              </template>
              <template v-else>
                <font-awesome-icon icon="circle-play" />
                Start
              </template>
            </button>
          </template>
          <template v-else>
            <button
              type="button"
              class="button townsfolk"
              data-test="vote-pause"
              :class="{ disabled: !nomination.lockedUpTo }"
              :aria-disabled="disabled(!nomination.lockedUpTo)"
              @click="pause"
            >
              <template v-if="!nomination.paused">
                <font-awesome-icon icon="circle-pause" />
                Pause
              </template>
              <template v-else>
                <font-awesome-icon icon="circle-play" />
                Resume
              </template>
            </button>
            <button
              type="button"
              class="button"
              data-test="vote-reset"
              @click="stop"
            >
              <font-awesome-icon icon="arrow-rotate-left" />
              Reset
            </button>
          </template>
        </div>
        <div class="button-group controls">
          <template v-if="!isTraveller">
            <button
              type="button"
              class="button"
              data-test="vote-mark"
              title="Mark for execution"
              :class="{
                disabled: nomination.nominee === view.public.markedSeat,
              }"
              :aria-disabled="
                disabled(nomination.nominee === view.public.markedSeat)
              "
              @click="setMarked"
            >
              <font-awesome-icon icon="skull" />
              Mark
            </button>
            <button
              type="button"
              class="button"
              data-test="vote-clear-mark"
              @click="removeMarked"
            >
              Clear mark
            </button>
          </template>
          <button
            type="button"
            class="button demon"
            data-test="vote-close"
            @click="finish"
          >
            <font-awesome-icon icon="circle-xmark" />
            Close
          </button>
        </div>
      </template>
      <template v-else-if="canVote">
        <div v-if="!nomination.inProgress">
          {{ nomination.speedMs / 1000 }} seconds between votes
        </div>
        <div v-if="spendsGhostVote" class="ghost-vote" data-test="ghost-vote">
          This uses your ghost vote
        </div>
        <!-- two votes (#351): how many, 0 | 1 | 2; [Space] steps through them -->
        <template v-if="hasTwoVotes">
          <div class="vote-count-label" id="vote-count-label">
            Your votes (you have two)
          </div>
          <div
            class="vote-count"
            role="radiogroup"
            aria-labelledby="vote-count-label"
            data-test="vote-count"
          >
            <button
              v-for="n in [0, 1, 2]"
              :key="n"
              type="button"
              role="radio"
              class="button"
              :class="[
                n ? 'demon' : 'townsfolk',
                { chosen: currentVote === n },
              ]"
              :data-test="`vote-count-${n}`"
              :aria-checked="currentVote === n ? 'true' : 'false'"
              :title="voteCountTitle(n)"
              @click="vote(n)"
            >
              {{ n }}
            </button>
          </div>
          <div class="vote-count-hint">[Space] steps 0 → 1 → 2</div>
        </template>
        <div v-else class="button-group">
          <button
            type="button"
            class="button townsfolk"
            data-test="vote-down"
            :class="{ disabled: !currentVote }"
            :aria-pressed="currentVote ? 'false' : 'true'"
            @click="vote(0)"
          >
            Hand DOWN
          </button>
          <button
            type="button"
            class="button demon"
            data-test="vote-up"
            :class="{ disabled: currentVote === 1 }"
            :aria-pressed="currentVote === 1 ? 'true' : 'false'"
            @click="vote(1)"
          >
            Hand UP
          </button>
        </div>
      </template>
      <div v-else-if="barred" data-test="vote-barred">
        Only the dead and the Voudon vote.
      </div>
      <div v-else-if="!player">Please claim a seat to vote.</div>
      <div v-else-if="!seatPresent">Please reclaim your seat to vote.</div>
    </div>
    <transition name="blur">
      <div class="countdown" v-if="nomination.countingDown">
        <span>3</span>
        <span>2</span>
        <span>1</span>
        <span>GO</span>
        <audio
          :autoplay="!ui.isMuted"
          src="../assets/sounds/countdown.mp3"
          :muted="ui.isMuted"
        ></audio>
      </div>
    </transition>
  </div>
</template>

<script>
import {
  amIBarredByVoudon,
  canIVote,
  CHARACTER_RULE_TEXT,
  canSeeTally,
  isAnySeatEmpty,
  isNomineeTraveller,
  isSeatPresent,
  isStoryteller,
  mySeat,
  myVote,
  sendOrToast,
  seatName,
  seatVotes,
  spendsMyGhostVote,
  steppedSpeed,
  useGame,
  viewBlock,
  viewVoteTally,
  voteArrows,
  votesSecret,
  voudonVoting,
} from "../game";
import { useUiStore } from "../stores/ui";

// The vote clock is the game client's job (it runs the engine's voteClock
// effects and sends tickVote): this component only sends commands.
export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    // App.vue shows this component only while there is a nomination
    nomination() {
      return /** @type {import("../../engine/index.ts").Nomination} */ (
        this.view.public.nomination
      );
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    nominatorName() {
      return seatName(this.view, this.nomination.nominator);
    },
    nomineeName() {
      return seatName(this.view, this.nomination.nominee);
    },
    tally() {
      // null only without a nomination
      return /** @type {import("../game").VoteTally} */ (
        viewVoteTally(this.view)
      );
    },
    /** Votes are secret to players now (#356): the setting or the Organ Grinder. */
    secretToPlayers() {
      return votesSecret(this.view);
    },
    showTally() {
      return canSeeTally(this.view, this.isStoryteller);
    },
    /** Today's block (#297), for everyone: totals only (engine view.ts). */
    block() {
      return viewBlock(this.view);
    },
    /** The headline's numbers: votes to tie and to execute. */
    needs() {
      return this.block?.needs ?? null;
    },
    isTraveller() {
      return isNomineeTraveller(this.view);
    },
    /** The clock has run (or is running): not the idle state before a vote. */
    started() {
      return this.nomination.inProgress || this.nomination.lockedUpTo >= 1;
    },
    arrows() {
      return voteArrows(this.view);
    },
    transitionDuration() {
      return this.nomination.speedMs - 100 + "ms";
    },
    nominatorStyle() {
      return {
        transform: `rotate(${this.arrows.nominator}deg)`,
        transitionDuration: this.transitionDuration,
      };
    },
    nomineeStyle() {
      return {
        transform: `rotate(${this.arrows.nominee}deg)`,
        transitionDuration: this.transitionDuration,
      };
    },
    seat() {
      return mySeat(this.view);
    },
    player() {
      return this.seat ? this.view.public.seatsById[this.seat] : null;
    },
    /** Two votes: a second vote of its own, or the Ug hat (#359). */
    hasTwoVotes() {
      return !!this.seat && seatVotes(this.view, this.seat) === 2;
    },
    seatPresent() {
      return !!this.seat && isSeatPresent(this.view, this.seat);
    },
    currentVote() {
      return myVote(this.view);
    },
    canVote() {
      return canIVote(this.view);
    },
    /** The Voudon's rules (#350) apply to this vote: an execution. */
    voudon() {
      return voudonVoting(this.view);
    },
    voudonNotice() {
      return CHARACTER_RULE_TEXT.voudon.notice;
    },
    /** A living player who isn't the Voudon, under its rules. */
    barred() {
      return amIBarredByVoudon(this.view);
    },
    /** A dead player's vote spends their ghost vote (#361): warn them. */
    spendsGhostVote() {
      return spendsMyGhostVote(this.view);
    },
    anySeatEmpty() {
      return isAnySeatEmpty(this.view);
    },
  },
  methods: {
    countdown() {
      return this.send({ type: "startVote", countdown: true });
    },
    start() {
      return this.send({ type: "startVote", countdown: false });
    },
    pause() {
      return this.send({
        type: this.nomination.paused ? "resumeVote" : "pauseVote",
      });
    },
    stop() {
      return this.send({ type: "stopVote" });
    },
    finish() {
      // records only votes that ran to the end (the engine default)
      return this.send({ type: "endNomination", at: Date.now() });
    },
    /** Cast the viewer's own vote: `true`/`false` (arrow keys) or 0, 1, 2 (buttons). */
    async vote(value) {
      if (!this.canVote) return false;
      const ballot = value === true ? 1 : value === false ? 0 : value;
      if (ballot === this.currentVote) return false;
      return this.send({ type: "vote", seat: this.seat, value: ballot });
    },
    /** What choosing `n` votes means, for the 0 | 1 | 2 control (#351). */
    voteCountTitle(n) {
      return n === 0
        ? "Hand down: no vote"
        : n === 1
          ? "Hand up: 1 vote"
          : "Both hands up: 2 votes";
    },
    /** "vote" or "votes", after a count. */
    plural(n) {
      return n === 1 ? "vote" : "votes";
    },
    /** aria-disabled for a button that looks disabled. */
    disabled(flag) {
      return flag ? "true" : "false";
    },
    setVotingSpeed(diff) {
      const ms = steppedSpeed(this.nomination.speedMs, diff);
      if (ms !== null) this.send({ type: "setVotingSpeed", ms });
    },
    setMarked() {
      this.send({ type: "markSeat", seat: this.nomination.nominee });
    },
    removeMarked() {
      this.send({ type: "markSeat", seat: null });
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../vars.scss";

#vote {
  position: absolute;
  width: 20%;
  z-index: 20;
  display: flex;
  align-items: center;
  align-content: center;
  justify-content: center;
  background: url("../assets/demon-head.webp") center center no-repeat;
  background-size: auto 75%;
  text-align: center;
  text-shadow:
    0 1px 2px #000000,
    0 -1px 2px #000000,
    1px 0 2px #000000,
    -1px 0 2px #000000;

  // a compact dark panel over the circle (#297)
  .overlay {
    background: rgba(0, 0, 0, 0.8);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 12px;
    box-shadow: 0 0 10px #000;
    padding: 0.4em 0.8em;
    font-size: 90%;
    // as wide as its longest line, not the vote's box: no wrapping mid-line
    width: max-content;
    flex-shrink: 0;
  }

  .headline {
    font-size: 115%;
    margin-bottom: 0.2em;
    white-space: nowrap;
  }

  .block {
    font-size: 85%;
    margin-top: 0.2em;
    .outcome {
      font-weight: bold;
    }
  }

  // a two-vote seat's 0 | 1 | 2 (#351): one segmented control, the choice lit
  .vote-count-label,
  .vote-count-hint {
    font-size: 85%;
  }
  .vote-count-hint {
    opacity: 0.75;
  }
  .vote-count {
    display: flex;
    justify-content: center;
    margin: 3px 0;

    .button {
      flex: 0 0 3em;
      margin: 0;
      padding: 0;
      font-size: 120%;
      font-weight: bold;
      opacity: 0.55;
      border-radius: 0;

      &:first-child {
        border-radius: 15px 0 0 15px;
      }
      &:last-child {
        border-radius: 0 15px 15px 0;
      }
      &.chosen {
        opacity: 1;
        box-shadow: inset 0 0 0 2px #fff;
      }
    }
  }

  // a dead player's reminder that voting spends their ghost vote (#361)
  .ghost-vote,
  .rule-notice {
    font-size: 85%;
    font-style: italic;
    opacity: 0.85;
  }

  // each row is a pair (or three) of equal buttons
  .controls {
    .button {
      flex: 1 1 0;
      margin: 3px 0;
      padding: 0 0.6em;
    }
    svg {
      margin-right: 0.2em;
    }
  }

  &:after {
    content: " ";
    padding-bottom: 100%;
    display: block;
  }

  em {
    color: $demon;
    font-style: normal;
    font-weight: bold;
    &.blue {
      color: $townsfolk;
    }
    &.gold {
      color: $fabled;
    }
  }

  svg {
    filter: drop-shadow(0 0 1px #000000) drop-shadow(0 0 1px #000000);
  }

  // App.vue's .button look, on real buttons
  .button {
    font: inherit;
    font-weight: bold;
    line-height: 170%;
    text-shadow: inherit;
    &:focus-visible {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
    }
  }

  // the time per player's "-" and "+"
  .speed {
    padding: 0;
    margin: 0;
    border: 0;
    background: none;
    color: inherit;
    font: inherit;
    cursor: pointer;
    &:hover :deep(path),
    &:focus-visible :deep(path) {
      fill: url(#demon);
      stroke-width: 30px;
      stroke: white;
    }
    &:focus-visible {
      outline: 2px solid white;
      border-radius: 50%;
    }
  }
}

@keyframes arrow-cw {
  0% {
    opacity: 0;
    transform: rotate(-180deg);
  }
  100% {
    opacity: 1;
    transform: rotate(0deg);
  }
}

@keyframes arrow-ccw {
  0% {
    opacity: 0;
    transform: rotate(180deg);
  }
  100% {
    opacity: 1;
    transform: rotate(0deg);
  }
}

.arrows {
  position: absolute;
  display: flex;
  height: 150%;
  width: 25%;
  pointer-events: none;
  span {
    position: absolute;
    width: 100%;
    height: 100%;
    transition: transform 2.9s ease-in-out;
  }
  span:before {
    content: " ";
    width: 100%;
    height: 100%;
    display: block;
    background-size: auto 100%;
    background-repeat: no-repeat;
    background-position: center center;
    position: absolute;
    filter: drop-shadow(0px 0px 3px #000);
  }
  .nominator:before {
    background-image: url("../assets/clock-small.webp");
    animation: arrow-ccw 1s ease-out;
  }
  .nominee:before {
    background-image: url("../assets/clock-big.webp");
    animation: arrow-cw 1s ease-out;
  }
}

@keyframes countdown {
  0% {
    transform: scale(1.5);
    opacity: 0;
    filter: blur(20px);
  }
  10% {
    opacity: 1;
  }
  50% {
    transform: scale(1);
    filter: blur(0);
  }
  90% {
    color: $townsfolk;
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

@keyframes countdown-go {
  0% {
    transform: scale(1.5);
    opacity: 0;
    filter: blur(20px);
  }
  10% {
    opacity: 1;
  }
  50% {
    transform: scale(1);
    filter: blur(0);
  }
  90% {
    color: $demon;
    opacity: 1;
  }
  100% {
    opacity: 0;
  }
}

.countdown {
  display: flex;
  position: absolute;
  align-items: center;
  justify-content: center;
  pointer-events: none;
  audio {
    height: 0;
    width: 0;
    visibility: hidden;
  }
  span {
    position: absolute;
    font-size: 8em;
    font-weight: bold;
    opacity: 0;
  }
  span:nth-child(1) {
    animation: countdown 1100ms normal forwards;
  }
  span:nth-child(2) {
    animation: countdown 1100ms normal forwards 1000ms;
  }
  span:nth-child(3) {
    animation: countdown 1100ms normal forwards 2000ms;
  }
  span:nth-child(4) {
    animation: countdown-go 1100ms normal forwards 3000ms;
  }
}
</style>
