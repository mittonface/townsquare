<template>
  <!-- The pick vote (#355, #358) in the middle of the circle, where the
       nomination's vote shows: its countdown, the counts, the result once
       the picks lock, and the storyteller's controls. Also the storyteller's
       prompt while choosing the Fiddler's contenders. -->
  <div id="pick-vote" data-test="pick-vote" :data-kind="kind">
    <div class="overlay">
      <template v-if="status">
        <div class="title" data-test="pick-title">
          {{ status.wording.title }}
        </div>
        <div
          v-if="!status.locked"
          :key="status.remaining"
          class="number"
          data-test="pick-countdown"
          :aria-label="`${status.remaining} seconds left`"
        >
          {{ status.remaining }}
        </div>
        <div v-else class="locked" data-test="pick-locked">
          <font-awesome-icon icon="lock" /> Locked
        </div>
        <p v-if="!status.locked" class="prompt">{{ status.wording.prompt }}</p>

        <!-- the Fiddler's two contenders, to choose from here too; the
             Boomdandy's pointing is on the seats alone, keeping this small -->
        <ul
          v-if="status.kind === 'fiddler'"
          class="candidates"
          data-test="pick-candidates"
        >
          <li
            v-for="c in status.candidates"
            :key="c.seat"
            data-test="pick-candidate"
            :data-seat="c.seat"
            :class="{
              top: status.locked && status.tally.top.includes(c.seat),
              mine: mine === c.seat,
            }"
          >
            <button
              v-if="pickable"
              type="button"
              class="choose"
              :aria-pressed="mine === c.seat ? 'true' : 'false'"
              @click="pick(c.seat)"
            >
              {{ c.name }}
            </button>
            <span v-else class="choose">{{ c.name }}</span>
            <em data-test="pick-candidate-count">{{
              status.wording.count(c.count)
            }}</em>
          </li>
        </ul>

        <div v-if="status.result" class="result" data-test="pick-result">
          {{ status.result }}
        </div>
        <div v-if="status.locked && isStoryteller" class="hint">
          You resolve the result: nothing happens on its own.
        </div>
        <div v-else-if="view.me?.kind === 'player' && !pickerSeat" class="hint">
          Claim a seat to take part.
        </div>

        <div v-if="isStoryteller" class="button-group controls">
          <button
            type="button"
            class="button townsfolk"
            data-test="pick-restart"
            @click="restart"
          >
            <font-awesome-icon icon="rotate-right" />
            Restart
          </button>
          <button
            type="button"
            class="button demon"
            data-test="pick-close"
            @click="close"
          >
            <font-awesome-icon icon="circle-xmark" />
            {{ status.locked ? "Close" : "Cancel" }}
          </button>
        </div>
      </template>

      <template v-else-if="setup">
        <div class="title">Fiddler vote</div>
        <p class="prompt" data-test="pick-setup">
          Click the two contenders: the Demon's player and the player they chose
          ({{ setup.contenders.length }} of 2).
        </p>
        <div class="button-group controls">
          <button
            type="button"
            class="button demon"
            data-test="pick-setup-cancel"
            @click="ui.pickSetup = null"
          >
            <font-awesome-icon icon="circle-xmark" />
            Cancel
          </button>
        </div>
      </template>
    </div>
    <audio
      v-if="sound"
      :autoplay="!ui.isMuted"
      :muted="ui.isMuted"
      src="../assets/sounds/countdown.mp3"
    ></audio>
  </div>
</template>

<script>
import {
  canPick,
  isStoryteller,
  myPick,
  myPickerSeat,
  pickCommand,
  pickStatus,
  sendOrToast,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";

/** The countdown's sound (the vote's 3, 2, 1, go) starts at this number. */
const SOUND_FROM = 3;

// The countdown is the server's (it runs the engine's pickClock effects and
// sends tickPick): this component only shows it and sends commands.
export default {
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return {
      // the sound plays once per run, only when the countdown is seen
      // reaching it live (not on a reload past it)
      sound: false,
    };
  },
  computed: {
    status() {
      return pickStatus(this.view);
    },
    kind() {
      return this.status?.kind ?? this.setup?.kind ?? null;
    },
    setup() {
      return isStoryteller(this.view) ? this.ui.pickSetup : null;
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    pickable() {
      return canPick(this.view);
    },
    pickerSeat() {
      return myPickerSeat(this.view);
    },
    mine() {
      return myPick(this.view);
    },
    remaining() {
      return this.status?.remaining ?? null;
    },
  },
  watch: {
    remaining(now, before) {
      if (now === SOUND_FROM && before === SOUND_FROM + 1) this.sound = true;
      else if (now === null || now > SOUND_FROM) this.sound = false;
    },
  },
  created() {
    // Escape stops choosing the Fiddler's contenders
    if (typeof document === "undefined") return;
    document.addEventListener("keydown", this.escape);
  },
  beforeUnmount() {
    document.removeEventListener("keydown", this.escape);
  },
  methods: {
    escape(event) {
      if (event.key === "Escape" && this.ui.pickSetup) this.ui.pickSetup = null;
    },
    async pick(seat) {
      const command = pickCommand(this.view, seat);
      if (command) await this.send(command);
    },
    restart() {
      const pick = this.view.public.pick;
      if (!pick) return;
      return this.send(
        pick.kind === "fiddler"
          ? { type: "startPick", kind: "fiddler", contenders: pick.candidates }
          : { type: "startPick", kind: pick.kind },
      );
    },
    close() {
      return this.send({ type: "endPick" });
    },
  },
};
</script>

<style lang="scss" scoped>
@import "../vars.scss";

#pick-vote {
  position: absolute;
  width: 20%;
  z-index: 20;
  display: flex;
  align-items: center;
  justify-content: center;
  text-align: center;
  text-shadow:
    0 1px 2px #000000,
    0 -1px 2px #000000,
    1px 0 2px #000000,
    -1px 0 2px #000000;

  .overlay {
    background: rgba(0, 0, 0, 0.8);
    border: 1px solid rgba(255, 255, 255, 0.25);
    border-radius: 12px;
    box-shadow: 0 0 10px #000;
    padding: 0.4em 0.9em 0.6em;
    font-size: 90%;
    width: max-content;
    max-width: min(18em, 80vw);
    flex-shrink: 0;
  }

  .title {
    font-size: 120%;
    font-weight: bold;
    color: $demon;
  }
  &[data-kind="fiddler"] .title {
    color: $fabled;
  }

  // the vote countdown's look: big, blurring in, one per number
  .number {
    font-size: 5em;
    font-weight: bold;
    line-height: 1;
    animation: pick-count 1000ms ease-out forwards;
  }

  .locked {
    font-size: 150%;
    font-weight: bold;
    margin: 0.2em 0;
  }

  .prompt {
    margin: 0.2em 0 0.4em;
    font-size: 90%;
  }

  .candidates {
    list-style: none;
    margin: 0.2em 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    justify-content: center;
    gap: 4px 10px;

    li {
      display: flex;
      flex-direction: column;
      align-items: center;
      padding: 2px 6px;
      border-radius: 8px;
      border: 1px solid transparent;
      &.mine {
        border-color: $townsfolk;
      }
      &.top {
        border-color: $demon;
        background: rgba(255, 0, 0, 0.15);
      }
    }
  }
  // the Fiddler's winner, in the Fabled's gold
  &[data-kind="fiddler"] .candidates li.top {
    border-color: $fabled;
    background: rgba(255, 215, 0, 0.12);
  }

  .candidates {
    li {
    }
    em {
      font-style: normal;
      font-size: 85%;
      opacity: 0.85;
    }
  }

  .choose {
    font: inherit;
    font-weight: bold;
    color: inherit;
    text-shadow: inherit;
  }
  button.choose {
    background: none;
    border: 0;
    padding: 0;
    cursor: pointer;
    text-decoration: underline dotted;
    &:hover,
    &:focus-visible {
      color: $townsfolk;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
      outline-offset: 2px;
    }
  }

  .result {
    font-weight: bold;
    font-size: 110%;
    margin: 0.3em 0 0.1em;
    color: $fabled;
  }

  .hint {
    font-size: 80%;
    opacity: 0.8;
  }

  .controls {
    margin-top: 0.3em;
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

  audio {
    height: 0;
    width: 0;
    visibility: hidden;
  }

  &:after {
    content: " ";
    padding-bottom: 100%;
    display: block;
  }
}

@keyframes pick-count {
  0% {
    transform: scale(1.5);
    opacity: 0;
    filter: blur(12px);
  }
  30% {
    transform: scale(1);
    opacity: 1;
    filter: blur(0);
  }
  100% {
    opacity: 1;
  }
}

@media (prefers-reduced-motion: reduce) {
  #pick-vote .number {
    animation: none;
  }
}
</style>
