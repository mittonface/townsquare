<template>
  <div
    id="roshambo"
    data-test="roshambo"
    v-if="r"
    role="region"
    aria-label="Roshambo"
  >
    <div class="overlay">
      <div class="headline">
        Roshambo
        <span class="round" data-test="roshambo-round"
          >round {{ r.round }}</span
        >
      </div>

      <div class="sides">
        <div
          v-for="side in sides"
          :key="side"
          class="side"
          :class="{ winner: r.winner === side, loser: loser === side }"
          :data-test="`roshambo-side-${side}`"
        >
          <div class="name" :class="side === 'a' ? 'blue' : ''">
            {{ names[side] }}
          </div>
          <!-- the latest revealed round: both hands at once (#352) -->
          <div
            v-if="r.last"
            :key="revealKey"
            class="hand revealed"
            :data-test="`roshambo-reveal-${side}`"
            :data-choice="r.last[side]"
          >
            <span class="icons">
              <font-awesome-icon
                class="shaker"
                icon="hand-back-fist"
                aria-hidden="true"
              />
              <font-awesome-icon
                class="final"
                :icon="CHOICE_ICONS[r.last[side]]"
              />
            </span>
            <span class="choice">{{ CHOICE_LABELS[r.last[side]] }}</span>
          </div>
          <div
            v-if="r.winner === null"
            class="status"
            :data-test="`roshambo-status-${side}`"
            :data-chosen="r.chosen[side] ? 'true' : 'false'"
          >
            <template v-if="r.chosen[side]">
              <font-awesome-icon icon="check" /> Ready
            </template>
            <template v-else>Choosing…</template>
          </div>
        </div>
      </div>

      <div
        v-if="result"
        :key="`result-${revealKey}`"
        class="result"
        role="status"
        data-test="roshambo-result"
      >
        {{ result }}
      </div>

      <!-- the two players: one choice a round, locked on submit -->
      <div v-if="canChoose" class="choices" data-test="roshambo-choices">
        <button
          v-for="choice in ROSHAMBO_CHOICES"
          :key="choice"
          type="button"
          class="choice-button"
          :data-test="`roshambo-choose-${choice}`"
          @click="choose(choice)"
        >
          <font-awesome-icon :icon="CHOICE_ICONS[choice]" />
          <span>{{ CHOICE_LABELS[choice] }}</span>
        </button>
      </div>
      <div v-else-if="myChoice" class="mine" data-test="roshambo-mine">
        You chose <em>{{ CHOICE_LABELS[myChoice] }}</em
        >. Waiting for {{ opponentName }}…
      </div>

      <div v-if="isStoryteller" class="button-group controls">
        <button
          type="button"
          class="button"
          data-test="roshambo-restart"
          @click="restart"
        >
          <font-awesome-icon icon="arrow-rotate-left" />
          Restart
        </button>
        <button
          type="button"
          class="button demon"
          data-test="roshambo-end"
          @click="end"
        >
          <font-awesome-icon icon="circle-xmark" />
          {{ r.winner ? "Close" : "Cancel" }}
        </button>
      </div>
    </div>
  </div>
</template>

<script>
import {
  CHOICE_ICONS,
  CHOICE_LABELS,
  ROSHAMBO_CHOICES,
  canChooseRoshambo,
  isStoryteller,
  mySide,
  roshamboNames,
  roundResult,
  sendOrToast,
  useGame,
} from "../game";

/**
 * Roshambo (#352): a small panel over the town square for everyone while
 * one is under way. The two players get Rock / Paper / Scissors buttons;
 * everyone sees who is ready, never what they chose, until both have, when
 * both hands show at once. Storytellers restart or cancel it; what happens
 * next (a death) is theirs to mark.
 */
export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      send: (command) => sendOrToast(game, command),
      CHOICE_ICONS,
      CHOICE_LABELS,
      ROSHAMBO_CHOICES,
      sides: /** @type {const} */ (["a", "b"]),
    };
  },
  computed: {
    // App.vue shows this component only while there is a roshambo; the
    // template's v-if covers the moment it ends
    r() {
      return /** @type {import("../../engine/index.ts").Roshambo} */ (
        this.view.public.roshambo
      );
    },
    names() {
      return roshamboNames(this.view, this.r);
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    canChoose() {
      return canChooseRoshambo(this.view);
    },
    myChoice() {
      return this.view.roshamboChoice;
    },
    opponentName() {
      const side = mySide(this.view);
      return side ? this.names[side === "a" ? "b" : "a"] : "";
    },
    /** Replays the reveal for every new round (and a restart). */
    revealKey() {
      return `${this.r.id}-${this.r.last?.round ?? 0}`;
    },
    result() {
      return roundResult(this.view, this.r);
    },
    loser() {
      const w = this.r.winner;
      return w === null ? null : w === "a" ? "b" : "a";
    },
  },
  methods: {
    choose(choice) {
      this.send({ type: "chooseRoshambo", choice });
    },
    restart() {
      this.send({ type: "startRoshambo", a: this.r.a, b: this.r.b });
    },
    end() {
      this.send({ type: "endRoshambo" });
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../vars.scss";

#roshambo {
  position: absolute;
  z-index: 20;
  display: flex;
  justify-content: center;
  text-align: center;
  text-shadow:
    0 1px 2px #000,
    0 -1px 2px #000,
    1px 0 2px #000,
    -1px 0 2px #000;

  .overlay {
    background: rgba(0, 0, 0, 0.8);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 12px;
    box-shadow: 0 0 10px #000;
    padding: 0.5em 1em 0.7em;
    font-size: 90%;
    min-width: 16em;
    max-width: min(28em, calc(100vw - 32px));
  }

  .headline {
    font-family: PiratesBay, sans-serif;
    font-size: 150%;
    .round {
      font-family: inherit;
      font-size: 60%;
      opacity: 0.8;
      margin-left: 0.3em;
    }
  }

  .sides {
    display: flex;
    justify-content: center;
    gap: 1.5em;
    margin: 0.4em 0;
  }

  .side {
    flex: 1 1 0;
    min-width: 0;
    .name {
      font-weight: bold;
      color: $demon;
      overflow: hidden;
      text-overflow: ellipsis;
      white-space: nowrap;
      &.blue {
        color: $townsfolk;
      }
    }
    &.winner .hand svg {
      color: $fabled;
    }
    &.loser .hand {
      opacity: 0.5;
    }
  }

  .hand {
    margin: 0.3em 0;
    svg {
      font-size: 250%;
    }
    .choice {
      display: block;
      font-size: 85%;
    }
  }

  // the reveal: both fists shake three times, then the choices show (#352)
  .icons {
    display: inline-grid;
    > svg {
      grid-area: 1 / 1;
    }
  }
  .shaker {
    visibility: hidden;
    animation:
      roshambo-shake 900ms ease-in-out,
      roshambo-vanish 900ms step-end;
  }
  .final,
  .revealed .choice,
  .result {
    animation: roshambo-appear 900ms step-end;
  }
  // the second hand is mirrored, as across a table
  .side:last-child .icons > svg {
    transform: scaleX(-1);
  }
  .side:last-child .shaker {
    animation-name: roshambo-shake-mirrored, roshambo-vanish;
  }

  .status {
    font-size: 85%;
    opacity: 0.85;
  }

  .result {
    font-weight: bold;
    font-size: 115%;
    color: $fabled;
  }

  .choices {
    display: flex;
    gap: 0.5em;
    justify-content: center;
    margin-top: 0.5em;
  }

  .choice-button {
    flex: 1 1 0;
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: 0.2em;
    padding: 0.5em 0.3em;
    min-height: 44px;
    border-radius: 10px;
    border: 2px solid rgba(255, 255, 255, 0.6);
    background: linear-gradient(180deg, rgba(0, 0, 0, 0.6) 0%, $townsfolk 100%);
    color: #fff;
    font: inherit;
    font-weight: bold;
    cursor: pointer;
    svg {
      font-size: 220%;
    }
    &:hover,
    &:focus-visible {
      background: linear-gradient(180deg, rgba(0, 0, 0, 0.6) 0%, $demon 100%);
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
    }
  }

  .mine {
    margin-top: 0.4em;
    em {
      color: $fabled;
      font-style: normal;
      font-weight: bold;
    }
  }

  .controls {
    margin-top: 0.5em;
    .button {
      flex: 1 1 0;
      margin: 3px 0;
      padding: 0 0.6em;
      font: inherit;
      font-weight: bold;
      line-height: 170%;
      text-shadow: inherit;
      &:focus-visible {
        outline: 2px solid #008cf7;
        outline-offset: 2px;
      }
    }
    svg {
      margin-right: 0.2em;
    }
  }

  @media (prefers-reduced-motion: reduce) {
    .shaker {
      display: none;
    }
    .final,
    .revealed .choice,
    .result {
      animation: none;
    }
  }
}

@keyframes roshambo-shake {
  0%,
  33%,
  66%,
  100% {
    transform: translateY(0);
  }
  16%,
  50%,
  83% {
    transform: translateY(-30%);
  }
}

@keyframes roshambo-shake-mirrored {
  0%,
  33%,
  66%,
  100% {
    transform: scaleX(-1) translateY(0);
  }
  16%,
  50%,
  83% {
    transform: scaleX(-1) translateY(-30%);
  }
}

@keyframes roshambo-appear {
  0% {
    visibility: hidden;
  }
  100% {
    visibility: visible;
  }
}

@keyframes roshambo-vanish {
  0% {
    visibility: visible;
  }
  100% {
    visibility: hidden;
  }
}
</style>
