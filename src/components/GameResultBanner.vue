<template>
  <transition name="result-banner">
    <div
      v-if="shown && result"
      class="game-result-banner"
      :class="result.winner"
      data-test="game-result-banner"
      role="status"
    >
      <span class="title">The game is over</span>
      <span class="winner" data-test="game-result-winner"
        >{{ result.winner === "good" ? "Good" : "Evil" }} wins!</span
      >
      <span class="hint">The storyteller is revealing the characters.</span>
      <button
        type="button"
        class="close"
        aria-label="Close"
        data-test="game-result-close"
        @click="dismissed = view.gameNumber"
      >
        <font-awesome-icon icon="xmark" />
      </button>
    </div>
  </transition>
</template>

<script>
// The end of the game for players and spectators (#242): when a storyteller
// declares who won (endGame, from the Reveal Grimoire screen), this tells
// everyone, at the top of the screen, for a while (or until they close it:
// it covers the top seat). The characters
// then appear on the seats as the storyteller reveals them (seatRole). The
// result also stays in the middle of the circle (TownInfo.vue).
import { isStoryteller, useGame } from "../game";

/** How long the result stays up unless closed. */
const SHOWN_MS = 15_000;

export default {
  setup() {
    return { view: useGame().view };
  },
  data() {
    return {
      /** The game whose result was closed (a new game shows its own). */
      dismissed: /** @type {number | null} */ (null),
      hideTimer: /** @type {ReturnType<typeof setTimeout> | undefined} */ (
        undefined
      ),
    };
  },
  watch: {
    // it goes away by itself after a while
    shown: {
      immediate: true,
      handler(shown) {
        clearTimeout(this.hideTimer);
        if (!shown) return;
        const game = this.view.gameNumber;
        this.hideTimer = setTimeout(() => (this.dismissed = game), SHOWN_MS);
      },
    },
  },
  beforeUnmount() {
    clearTimeout(this.hideTimer);
  },
  computed: {
    result() {
      return this.view.public.result;
    },
    shown() {
      return (
        !!this.result &&
        !isStoryteller(this.view) &&
        this.dismissed !== this.view.gameNumber
      );
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.game-result-banner {
  position: absolute;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 90;
  display: flex;
  flex-direction: column;
  align-items: center;
  padding: 10px 44px 12px;
  border-radius: 15px;
  border: 3px solid black;
  box-shadow: 0 0 20px #000;
  text-shadow: 0 2px 1px black;
  max-width: calc(100% - 32px);
  &.good {
    background: linear-gradient(rgba(0, 49, 173, 0.95), rgba(0, 17, 66, 0.95));
  }
  &.evil {
    background: linear-gradient(rgba(173, 0, 0, 0.95), rgba(66, 0, 0, 0.95));
  }

  .title {
    font-size: 80%;
    text-transform: uppercase;
    letter-spacing: 2px;
    opacity: 0.85;
  }
  .winner {
    font-family: PiratesBay, sans-serif;
    font-size: 250%;
    letter-spacing: 1px;
    line-height: 1.2;
  }
  .hint {
    font-size: 80%;
    font-style: italic;
  }
  .close {
    position: absolute;
    top: 6px;
    right: 10px;
    border: 0;
    background: none;
    color: white;
    font-size: 110%;
    cursor: pointer;
    &:hover,
    &:focus-visible {
      color: $demon;
    }
  }
}

.result-banner-enter-active,
.result-banner-leave-active {
  transition:
    opacity 400ms,
    transform 400ms;
}
.result-banner-enter-from,
.result-banner-leave-to {
  opacity: 0;
  transform: translate(-50%, -20px);
}

@media (prefers-reduced-motion: reduce) {
  .result-banner-enter-active,
  .result-banner-leave-active {
    transition: none;
  }
}
</style>
