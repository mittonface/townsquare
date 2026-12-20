<template>
  <!-- "The Storyteller woke you" (#389): the night information a storyteller
       sent this player, and their answer. Only this player's view holds the
       wake (engine/view.ts), so nobody else sees anything. It closes once
       answered ("Got it" is an answer). -->
  <div
    v-if="wake"
    class="wake-overlay"
    role="dialog"
    aria-labelledby="wake-overlay-title"
    data-test="wake-overlay"
    :data-wake="wake.id"
  >
    <h3 id="wake-overlay-title">The Storyteller woke you</h3>
    <!-- the Wraith was caught watching (#354): only this player is told -->
    <p v-if="wake.wraithSaw" class="wraith-saw" data-test="wake-wraith-saw">
      <font-awesome-icon icon="eye" />
      {{ WRAITH_CAUGHT_NOTICE }}
    </p>
    <div class="received">
      <span class="label">Received:</span>
      <ul class="chips" data-test="wake-received">
        <li v-for="(chip, i) in wake.content?.message ?? []" :key="i">
          <WakeChip :chip="chip" />
        </li>
      </ul>
    </div>

    <WakePicker
      v-if="picking === 'seat' || picking === 'character'"
      :key="picking"
      :mode="picking"
      done-label="Answer"
      :max="MAX_WAKE_CHIPS"
      @pick="answerWith"
      @cancel="picking = null"
    />
    <form
      v-else-if="picking === 'text'"
      class="custom"
      data-test="wake-answer-custom-form"
      @submit.prevent="answerText"
    >
      <input
        ref="text"
        v-model="text"
        type="text"
        :maxlength="MAX_WAKE_TEXT"
        placeholder="Your answer"
        aria-label="Your answer"
        data-test="wake-answer-text"
      />
      <button type="button" class="button" @click="picking = null">
        Cancel
      </button>
      <button
        type="submit"
        class="button townsfolk"
        :disabled="!text.trim()"
        data-test="wake-answer-text-send"
      >
        Answer
      </button>
    </form>
    <div v-else class="answers" role="group" aria-label="Answer">
      <button
        v-for="reply in ANSWER_REPLIES"
        :key="reply.reply"
        type="button"
        class="answer"
        :data-test="`wake-answer-${reply.reply}`"
        :disabled="sending"
        @click="answer([{ kind: 'reply', reply: reply.reply }])"
      >
        <font-awesome-icon :icon="reply.icon" />
        <span>{{ reply.label }}</span>
      </button>
      <button
        type="button"
        class="answer"
        data-test="wake-answer-player"
        :disabled="sending"
        @click="picking = 'seat'"
      >
        <font-awesome-icon icon="user" />
        <span>Player</span>
      </button>
      <button
        type="button"
        class="answer"
        data-test="wake-answer-character"
        :disabled="sending"
        @click="picking = 'character'"
      >
        <font-awesome-icon icon="masks-theater" />
        <span>Character</span>
      </button>
      <button
        type="button"
        class="answer"
        data-test="wake-answer-custom"
        :disabled="sending"
        @click="pickText"
      >
        <font-awesome-icon icon="comment-dots" />
        <span>Custom</span>
      </button>
    </div>
  </div>
</template>

<script>
import WakeChip from "./WakeChip.vue";
import WakePicker from "./WakePicker.vue";
import {
  ANSWER_REPLIES,
  MAX_WAKE_CHIPS,
  MAX_WAKE_TEXT,
  myOpenWake,
  sendOrToast,
  useGame,
  WRAITH_CAUGHT_NOTICE,
} from "../game";

export default {
  components: { WakeChip, WakePicker },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      send: (command) => sendOrToast(game, command),
      ANSWER_REPLIES,
      MAX_WAKE_CHIPS,
      MAX_WAKE_TEXT,
      WRAITH_CAUGHT_NOTICE,
    };
  },
  data() {
    return {
      /** @type {"seat" | "character" | "text" | null} */
      picking: null,
      text: "",
      sending: false,
    };
  },
  computed: {
    wake() {
      return myOpenWake(this.view);
    },
  },
  watch: {
    // a new wake starts with a clean answer
    "wake.id"() {
      this.picking = null;
      this.text = "";
    },
  },
  methods: {
    async answer(answer) {
      if (!this.wake || this.sending) return;
      this.sending = true;
      try {
        await this.send({ type: "answerWake", id: this.wake.id, answer });
      } finally {
        this.sending = false;
        this.picking = null;
        this.text = "";
      }
    },
    /** @param {string[]} ids */
    answerWith(ids) {
      const seats = this.picking === "seat";
      this.answer(
        ids.map((id) =>
          seats ? { kind: "seat", seat: id } : { kind: "character", role: id },
        ),
      );
    },
    pickText() {
      this.picking = "text";
      this.$nextTick(() =>
        /** @type {HTMLInputElement | undefined} */ (this.$refs.text)?.focus(),
      );
    },
    answerText() {
      const text = this.text.trim();
      if (text) this.answer([{ kind: "text", text }]);
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.wraith-saw {
  margin: 0 0 0.6em;
  padding: 0.3em 0.6em;
  text-align: center;
  font-weight: bold;
  border-radius: 8px;
  background: rgba($minion, 0.3);
  border: 1px solid $minion;
}

.wake-overlay {
  position: fixed;
  z-index: 60;
  top: 12px;
  left: 50%;
  transform: translateX(-50%);
  width: min(720px, calc(100vw - 32px));
  max-height: calc(100vh - 24px);
  overflow-y: auto;
  padding: 0.75em 1em 1em;
  border-radius: 12px;
  border: 1px solid rgba(255, 255, 255, 0.25);
  background: rgba(0, 0, 0, 0.88);
  box-shadow: 0 0 24px rgba(0, 0, 0, 0.8);
  color: white;

  h3 {
    margin: 0 0 0.5em;
    text-align: center;
    font-family: "Papyrus", serif;
    font-size: 1.4em;
  }
}

.received {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 0.5em 0.75em;
  margin-bottom: 0.75em;

  .label {
    color: #b68cff;
    font-size: 1.15em;
  }
}

.chips {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.4em;
  font-size: 1.15em;
}

.answers {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.5em;
}

.answer {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.25em;
  min-width: 5.5em;
  padding: 0.5em;
  border: 1px solid transparent;
  border-radius: 8px;
  background: none;
  color: white;
  font: inherit;
  cursor: pointer;

  svg {
    font-size: 2.2em;
  }

  &:hover,
  &:focus-visible {
    border-color: rgba(255, 255, 255, 0.5);
    background: rgba(255, 255, 255, 0.08);
  }

  &:disabled {
    opacity: 0.5;
    cursor: default;
  }
}

.custom {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em;

  input {
    flex: 1;
    min-width: 10em;
  }
}
</style>
