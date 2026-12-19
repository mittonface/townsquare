<template>
  <!-- The pick vote (#355, #358) on one seat's card: the storyteller
       choosing the Fiddler's contenders, or a candidate's count, the
       player's button to pick it, and the result once the picks lock. -->
  <div
    v-if="setup || candidate"
    class="pick-seat"
    data-test="pick-seat"
    :data-seat="seat"
    :class="[
      kind,
      {
        mine: isMine,
        top: isTop,
        tied: isTop && status?.tally.tied,
        chosen: isChosen,
      },
    ]"
  >
    <button
      v-if="setup"
      type="button"
      class="pick-target"
      data-test="pick-contender"
      :aria-pressed="isChosen ? 'true' : 'false'"
      :title="`Choose ${name} as a contender`"
      :aria-label="`Choose ${name} as a contender`"
      @click.stop="chooseContender"
    ></button>
    <button
      v-else-if="pickable"
      type="button"
      class="pick-target"
      data-test="pick-button"
      :aria-pressed="isMine ? 'true' : 'false'"
      :title="actionLabel"
      :aria-label="actionLabel"
      @click.stop="pick"
    ></button>
    <span
      v-if="candidate && count > 0"
      class="pick-count"
      data-test="pick-count"
      :aria-label="countLabel"
      >{{ count }}</span
    >
  </div>
</template>

<script>
import {
  canPick,
  isStoryteller,
  myPick,
  pickCommand,
  pickStatus,
  seatDisplayName,
  sendOrToast,
  toggleContender,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";

export default {
  props: {
    seat: { type: String, required: true },
  },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
    };
  },
  computed: {
    status() {
      return pickStatus(this.view);
    },
    kind() {
      return this.status?.kind ?? this.ui.pickSetup?.kind ?? null;
    },
    /** The storyteller is choosing the Fiddler's contenders here. */
    setup() {
      return !!this.ui.pickSetup && isStoryteller(this.view);
    },
    isChosen() {
      return !!this.ui.pickSetup?.contenders.includes(this.seat);
    },
    candidate() {
      return (
        !this.setup &&
        !!this.status &&
        Object.hasOwn(this.status.tally.counts, this.seat)
      );
    },
    count() {
      return this.status?.tally.counts[this.seat] ?? 0;
    },
    pickable() {
      return this.candidate && canPick(this.view);
    },
    isMine() {
      return myPick(this.view) === this.seat;
    },
    /** Most picked, once the picks lock. */
    isTop() {
      return !!this.status?.locked && this.status.tally.top.includes(this.seat);
    },
    name() {
      return seatDisplayName(this.view, this.seat);
    },
    actionLabel() {
      return this.status?.wording.action(this.name) ?? "";
    },
    countLabel() {
      return this.status?.wording.count(this.count) ?? "";
    },
  },
  methods: {
    async pick() {
      const command = pickCommand(this.view, this.seat);
      if (command) await this.send(command);
    },
    async chooseContender() {
      const setup = this.ui.pickSetup;
      if (!setup) return;
      const contenders = toggleContender(setup.contenders, this.seat);
      if (contenders.length < 2) {
        this.ui.pickSetup = { ...setup, contenders };
        return;
      }
      this.ui.pickSetup = null;
      await this.send({ type: "startPick", kind: setup.kind, contenders });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.pick-seat {
  position: absolute;
  inset: 0;
  z-index: 3;
  border-radius: 12%;
  pointer-events: none;
  transition: box-shadow 200ms;

  &.mine {
    box-shadow:
      0 0 0 3px $townsfolk,
      0 0 14px $townsfolk;
  }
  &.chosen {
    box-shadow:
      0 0 0 3px $fabled,
      0 0 14px $fabled;
  }
  &.top {
    box-shadow:
      0 0 0 4px $demon,
      0 0 22px $demon;
  }
  &.top.fiddler {
    box-shadow:
      0 0 0 4px $fabled,
      0 0 22px $fabled;
  }
  &.tied {
    animation: pick-tie 1.2s ease-in-out infinite alternate;
  }
}

@keyframes pick-tie {
  to {
    opacity: 0.55;
  }
}

.pick-target {
  position: absolute;
  inset: 0;
  width: 100%;
  height: 100%;
  margin: 0;
  padding: 0;
  border: 0;
  border-radius: inherit;
  background: transparent;
  cursor: pointer;
  pointer-events: all;

  &:hover,
  &:focus-visible {
    background: rgba(255, 255, 255, 0.12);
    box-shadow: inset 0 0 0 2px white;
  }
  &:focus-visible {
    outline: 2px solid #008cf7;
    outline-offset: 2px;
  }
}

.pick-count {
  position: absolute;
  top: -8px;
  right: -8px;
  min-width: 1.8em;
  height: 1.8em;
  padding: 0 0.3em;
  border-radius: 0.9em;
  border: 2px solid black;
  background: linear-gradient(180deg, #000 0%, $demon 100%);
  color: white;
  font-weight: bold;
  font-size: clamp(11px, 1.4vmin, 16px);
  line-height: 1.6em;
  text-align: center;
  filter: drop-shadow(0 0 4px rgba(0, 0, 0, 0.7));
  pointer-events: none;

  .fiddler & {
    background: linear-gradient(180deg, #000 0%, $fabled 100%);
  }
}
</style>
