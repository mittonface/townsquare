<template>
  <Modal class="wake-panel" data-test="wake-panel" :show="open" @close="close">
    <h3 class="title">
      Wake
      <span data-test="wake-recipients">{{ recipientNames || "nobody" }}</span>
      <button
        v-if="addable.length"
        type="button"
        class="icon-button"
        :aria-expanded="adding ? 'true' : 'false'"
        aria-label="Wake someone else too"
        title="Wake someone else too"
        data-test="wake-add-recipient"
        @click="adding = !adding"
      >
        <font-awesome-icon icon="user-plus" />
      </button>
    </h3>
    <ul
      v-if="adding || seats.length > 1"
      class="recipients"
      data-test="wake-recipient-list"
    >
      <li v-for="seat in seats" :key="seat">
        <button
          type="button"
          class="option chosen"
          :aria-label="`Don't wake ${nameOf(seat)}`"
          data-test="wake-recipient"
          :data-seat="seat"
          :disabled="seats.length < 2"
          @click="removeRecipient(seat)"
        >
          {{ nameOf(seat) }}
          <font-awesome-icon v-if="seats.length > 1" icon="xmark" />
        </button>
      </li>
      <template v-if="adding">
        <li v-for="seat in addable" :key="seat">
          <button
            type="button"
            class="option"
            data-test="wake-recipient-add"
            :data-seat="seat"
            @click="addRecipient(seat)"
          >
            <font-awesome-icon icon="plus" />
            {{ nameOf(seat) }}
          </button>
        </li>
      </template>
    </ul>

    <div class="tabs" role="tablist">
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'message' ? 'true' : 'false'"
        data-test="wake-tab-message"
        @click="tab = 'message'"
      >
        Message
      </button>
      <button
        type="button"
        role="tab"
        :aria-selected="tab === 'log' ? 'true' : 'false'"
        data-test="wake-tab-log"
        @click="tab = 'log'"
      >
        Night log
        <span v-if="waiting" class="badge" data-test="wake-waiting">
          {{ waiting }}
        </span>
      </button>
    </div>

    <template v-if="tab === 'message'">
      <div class="message-row">
        <span class="label">Message:</span>
        <ul class="chips" data-test="wake-message">
          <li v-for="(chip, i) in message" :key="i">
            <button
              type="button"
              class="chip-button"
              :aria-label="`Remove ${chipText(view, chip)}`"
              title="Remove"
              data-test="wake-message-chip"
              @click="message.splice(i, 1)"
            >
              <WakeChip :chip="chip" />
            </button>
          </li>
          <li v-if="!message.length" class="empty">Add pieces from below.</li>
        </ul>
        <button
          type="button"
          class="icon-button trash"
          aria-label="Clear the message"
          title="Clear the message"
          data-test="wake-clear-message"
          :disabled="!message.length"
          @click="message = []"
        >
          <font-awesome-icon icon="trash-can" />
        </button>
      </div>

      <div class="palette replies" role="group" aria-label="Quick replies">
        <button
          v-for="reply in WAKE_REPLIES"
          :key="reply.reply"
          type="button"
          class="piece"
          :data-test="`wake-add-reply-${reply.reply}`"
          :disabled="full"
          @click="add({ kind: 'reply', reply: reply.reply })"
        >
          <font-awesome-icon :icon="reply.icon" />
          <span>{{ reply.label }}</span>
        </button>
        <button
          v-for="(word, n) in NUMBER_WORDS"
          :key="word"
          type="button"
          class="piece number"
          :data-test="`wake-add-number-${n}`"
          :disabled="full"
          @click="add({ kind: 'number', value: n })"
        >
          <span class="digit">{{ n }}</span>
          <span>{{ word }}</span>
        </button>
        <form
          class="piece other-number"
          data-test="wake-other-number"
          @submit.prevent="addNumber"
        >
          <input
            v-model.number="otherNumber"
            type="number"
            min="0"
            :max="MAX_WAKE_NUMBER"
            aria-label="Another number"
            placeholder="#"
            data-test="wake-other-number-input"
          />
          <button type="submit" class="button" :disabled="full">Add</button>
        </form>
      </div>

      <div class="palette pickers" role="group" aria-label="More pieces">
        <button
          type="button"
          class="piece"
          data-test="wake-add-player"
          :disabled="full"
          @click="picking = picking === 'seat' ? null : 'seat'"
        >
          <font-awesome-icon icon="user" />
          <span>Player</span>
        </button>
        <button
          type="button"
          class="piece"
          data-test="wake-add-character"
          :disabled="full"
          @click="picking = picking === 'character' ? null : 'character'"
        >
          <font-awesome-icon icon="masks-theater" />
          <span>Character</span>
        </button>
        <button
          type="button"
          class="piece"
          data-test="wake-add-custom"
          :disabled="full"
          @click="pickText"
        >
          <font-awesome-icon icon="comment-dots" />
          <span>Custom</span>
        </button>
      </div>
      <WakePicker
        v-if="picking === 'seat' || picking === 'character'"
        :key="picking"
        :mode="picking"
        :max="MAX_WAKE_CHIPS - message.length"
        @pick="addPicked"
        @cancel="picking = null"
      />
      <form
        v-else-if="picking === 'text'"
        class="custom"
        data-test="wake-custom-form"
        @submit.prevent="addText"
      >
        <input
          ref="text"
          v-model="text"
          type="text"
          :maxlength="MAX_WAKE_TEXT"
          placeholder="Say something"
          aria-label="Custom text"
          data-test="wake-custom-text"
        />
        <button type="button" class="button" @click="picking = null">
          Cancel
        </button>
        <button
          type="submit"
          class="button townsfolk"
          :disabled="!text.trim()"
          data-test="wake-custom-add"
        >
          Add
        </button>
      </form>

      <div class="palette cards" role="group" aria-label="Info cards">
        <button
          v-for="card in INFO_CARDS"
          :key="card.card"
          type="button"
          class="info-card"
          :class="`tone-${card.tone}`"
          :data-test="`wake-add-card-${card.card}`"
          :disabled="full"
          @click="add({ kind: 'card', card: card.card })"
        >
          <img
            v-if="card.image"
            :src="card.image === 'demon' ? demonInfo : minionInfo"
            alt=""
          />
          <font-awesome-icon v-else :icon="card.icon" />
          <span>{{ card.text }}</span>
        </button>
      </div>

      <div class="button-group">
        <button
          type="button"
          class="button townsfolk send-button"
          data-test="wake-send"
          :disabled="!message.length || !seats.length || sending"
          @click="sendWake"
        >
          <font-awesome-icon icon="paper-plane" />
          Send
        </button>
      </div>
    </template>

    <div v-else class="log" data-test="wake-log">
      <p v-if="!log.length" class="empty">Nobody has been woken yet.</p>
      <section v-for="phase in log" :key="phase.key">
        <h4>{{ phase.label }}</h4>
        <ul>
          <li
            v-for="send in phase.sends"
            :key="send.id"
            class="send"
            data-test="wake-log-send"
          >
            <ul class="chips">
              <li v-for="(chip, i) in send.message" :key="i">
                <WakeChip :chip="chip" />
              </li>
            </ul>
            <ul class="entries">
              <li
                v-for="entry in send.entries"
                :key="entry.wake.to"
                data-test="wake-log-entry"
                :data-status="entry.status"
              >
                <span class="name">{{ entry.name }}</span>
                <ul v-if="entry.wake.content?.answer" class="chips">
                  <li v-for="(chip, i) in entry.wake.content.answer" :key="i">
                    <WakeChip :chip="chip" />
                  </li>
                </ul>
                <em v-else-if="entry.status === 'waiting'">waiting…</em>
                <em v-else>no answer</em>
                <!-- what a Wraith saw of it, and the catch roll (#354) -->
                <small
                  v-if="wraithNote(view, entry.wake)"
                  class="wraith-note"
                  data-test="wake-log-wraith"
                  :data-caught="entry.wake.wraithSaw ? 'true' : 'false'"
                  >{{ wraithNote(view, entry.wake) }}</small
                >
              </li>
            </ul>
            <button
              v-if="send.open"
              type="button"
              class="button"
              data-test="wake-dismiss"
              @click="dismiss(send.id)"
            >
              <font-awesome-icon icon="eye-slash" />
              Dismiss
            </button>
          </li>
        </ul>
      </section>
      <div v-if="log.length" class="button-group">
        <button
          type="button"
          class="button demon"
          data-test="wake-clear-log"
          @click="clearLog"
        >
          <font-awesome-icon icon="trash-can" />
          Clear log
        </button>
      </div>
    </div>
  </Modal>
</template>

<script>
// The storyteller's Wake panel (#389): build a message from chips and wake
// one or more players with it, on screen; then read their answers in the
// night log. Opened from a seat's token menu (ui.wakeSeats). The engine
// keeps every wake to the storytellers and its own player, so nobody else
// can tell.
import Modal from "./Modal.vue";
import WakeChip from "../WakeChip.vue";
import WakePicker from "../WakePicker.vue";
import demonInfo from "../../assets/demoninfo.webp";
import minionInfo from "../../assets/minioninfo.webp";
import {
  chipText,
  INFO_CARDS,
  isStoryteller,
  joinNames,
  MAX_WAKE_CHIPS,
  MAX_WAKE_NUMBER,
  MAX_WAKE_TEXT,
  NUMBER_WORDS,
  seatName,
  sendOrToast,
  useGame,
  WAKE_REPLIES,
  wakeableSeats,
  wakeLog,
  wraithNote,
} from "../../game";
import { dialog } from "../../utils/dialog";
import { useUiStore } from "../../stores/ui";

export default {
  components: { Modal, WakeChip, WakePicker },
  setup() {
    const game = useGame();
    return {
      view: game.view,
      ui: useUiStore(),
      send: (command) => sendOrToast(game, command),
      demonInfo,
      minionInfo,
      INFO_CARDS,
      MAX_WAKE_CHIPS,
      MAX_WAKE_NUMBER,
      MAX_WAKE_TEXT,
      NUMBER_WORDS,
      WAKE_REPLIES,
    };
  },
  data() {
    return {
      /** @type {import("../../../engine/index.ts").WakeChipInput[]} */
      message: [],
      tab: "message",
      adding: false,
      /** @type {"seat" | "character" | "text" | null} */
      picking: null,
      text: "",
      /** @type {number | ""} */
      otherNumber: "",
      sending: false,
    };
  },
  computed: {
    open() {
      return this.ui.wakeSeats !== null && isStoryteller(this.view);
    },
    /** The seats being woken that still have a player. */
    seats() {
      const ok = new Set(wakeableSeats(this.view));
      return (this.ui.wakeSeats ?? []).filter((seat) => ok.has(seat));
    },
    addable() {
      return wakeableSeats(this.view).filter((s) => !this.seats.includes(s));
    },
    recipientNames() {
      return joinNames(this.seats.map((seat) => this.nameOf(seat)));
    },
    full() {
      return this.message.length >= MAX_WAKE_CHIPS;
    },
    log() {
      return wakeLog(this.view);
    },
    waiting() {
      return this.view.wakes.filter((w) => w.open).length;
    },
    /** Answers so far, to tell the storyteller when a new one comes in. */
    answers() {
      if (!isStoryteller(this.view)) return [];
      return this.view.wakes
        .filter((w) => w.content?.answer)
        .map((w) => `${w.id}:${w.to}`);
    },
  },
  watch: {
    answers(now, before) {
      const was = new Set(before);
      for (const key of now) {
        if (was.has(key)) continue;
        const wake = this.view.wakes.find((w) => `${w.id}:${w.to}` === key);
        const answer = wake?.content?.answer;
        if (!wake || !answer) continue;
        const name =
          this.view.members.find((m) => m.id === wake.to)?.name ?? "A player";
        const said = answer.map((c) => chipText(this.view, c)).join(", ");
        dialog.toast(`${name} answered: ${said}`);
      }
    },
    open(now) {
      if (now) return;
      this.adding = false;
      this.picking = null;
    },
  },
  methods: {
    chipText,
    wraithNote,
    nameOf(seat) {
      const i = this.view.public.seats.indexOf(seat);
      return seatName(this.view, seat) || `Seat ${i + 1}`;
    },
    close() {
      this.ui.wakeSeats = null;
    },
    add(chip) {
      if (!this.full) this.message.push(chip);
    },
    addNumber() {
      const n = Number(this.otherNumber);
      if (this.otherNumber === "" || !Number.isInteger(n)) return;
      if (n < 0 || n > MAX_WAKE_NUMBER) return;
      this.add({ kind: "number", value: n });
      this.otherNumber = "";
    },
    /** @param {string[]} ids */
    addPicked(ids) {
      const seats = this.picking === "seat";
      for (const id of ids) {
        this.add(
          seats ? { kind: "seat", seat: id } : { kind: "character", role: id },
        );
      }
      this.picking = null;
    },
    pickText() {
      this.picking = "text";
      this.$nextTick(() =>
        /** @type {HTMLInputElement | undefined} */ (this.$refs.text)?.focus(),
      );
    },
    addText() {
      const text = this.text.trim();
      if (!text) return;
      this.add({ kind: "text", text });
      this.text = "";
      this.picking = null;
    },
    addRecipient(seat) {
      this.ui.wakeSeats = [...this.seats, seat];
    },
    removeRecipient(seat) {
      if (this.seats.length < 2) return;
      this.ui.wakeSeats = this.seats.filter((s) => s !== seat);
    },
    async sendWake() {
      if (!this.message.length || !this.seats.length) return;
      this.sending = true;
      try {
        const ok = await this.send({
          type: "sendWake",
          seats: [...this.seats],
          message: this.message.map((chip) => ({ ...chip })),
        });
        if (ok) {
          this.message = [];
          this.picking = null;
          this.tab = "log";
        }
      } finally {
        this.sending = false;
      }
    },
    dismiss(id) {
      this.send({ type: "dismissWake", id });
    },
    async clearLog() {
      const sure = await dialog.confirm(
        "Clear the night log? Players still woken are let go.",
      );
      if (sure) this.send({ type: "clearWakes" });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../../vars.scss";

.wake-panel :deep(.modal) {
  width: min(980px, calc(100vw - 32px));
  max-width: none;
  max-height: calc(100vh - 32px);
  overflow-y: auto;
}

.title {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 0.4em;
  flex-wrap: wrap;
  margin: 0 2em 0.5em;
}

.icon-button {
  background: none;
  border: none;
  color: white;
  font-size: 1.1em;
  cursor: pointer;
  padding: 0.2em;

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
}

.recipients {
  list-style: none;
  padding: 0;
  margin: 0 0 0.5em;
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.35em;
}

.option {
  display: inline-flex;
  align-items: center;
  gap: 0.35em;
  padding: 0.2em 0.6em;
  border-radius: 6px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  background: rgba(0, 0, 0, 0.4);
  color: white;
  font: inherit;
  cursor: pointer;

  &.chosen {
    border-color: #6cf;
    background: rgba(31, 101, 255, 0.55);
  }

  &:disabled {
    cursor: default;
  }
}

.tabs {
  display: flex;
  justify-content: center;
  gap: 0.5em;
  margin-bottom: 0.75em;

  button {
    background: none;
    border: none;
    border-bottom: 2px solid transparent;
    color: rgba(255, 255, 255, 0.7);
    font: inherit;
    padding: 0.2em 0.6em;
    cursor: pointer;

    &[aria-selected="true"] {
      color: white;
      border-bottom-color: white;
    }
  }

  .badge {
    display: inline-block;
    min-width: 1.4em;
    padding: 0 0.3em;
    border-radius: 0.7em;
    background: $demon;
    font-size: 0.8em;
  }
}

.message-row {
  display: flex;
  align-items: center;
  gap: 0.5em 0.75em;
  margin-bottom: 0.75em;

  .label {
    font-size: 1.2em;
  }

  .chips {
    flex: 1;
  }

  .trash {
    font-size: 1.4em;
  }
}

.chips {
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-wrap: wrap;
  gap: 0.35em;

  .empty {
    color: rgba(255, 255, 255, 0.55);
    font-style: italic;
  }
}

.chip-button {
  background: none;
  border: none;
  padding: 0;
  font: inherit;
  cursor: pointer;

  &:hover :deep(.wake-chip),
  &:focus-visible :deep(.wake-chip) {
    text-decoration: line-through;
    border-color: $demon;
  }
}

.palette {
  display: flex;
  flex-wrap: wrap;
  justify-content: center;
  gap: 0.35em;
  margin-bottom: 0.6em;
}

.piece {
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 0.15em;
  min-width: 3.4em;
  padding: 0.2em;
  border: 1px solid transparent;
  border-radius: 8px;
  background: none;
  color: white;
  font: inherit;
  font-size: 0.8em;
  cursor: pointer;

  svg {
    font-size: 1.6em;
  }

  .digit {
    display: flex;
    align-items: center;
    justify-content: center;
    width: 1.6em;
    height: 1.6em;
    border: 2px solid white;
    border-radius: 6px;
    font-size: 1.1em;
    font-weight: bold;
  }

  &:hover:not(:disabled),
  &:focus-visible {
    border-color: rgba(255, 255, 255, 0.5);
    background: rgba(255, 255, 255, 0.08);
  }

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
}

.other-number {
  flex-direction: row;
  align-self: center;

  input {
    width: 4.5em;
  }
}

.custom {
  display: flex;
  flex-wrap: wrap;
  gap: 0.5em;
  margin-bottom: 0.6em;

  input {
    flex: 1;
    min-width: 10em;
  }
}

// info cards: coloured text cards with an icon, in our own style
.info-card {
  display: flex;
  flex-direction: column;
  align-items: center;
  justify-content: space-between;
  gap: 0.4em;
  width: 6em;
  min-height: 7.4em;
  padding: 0.45em 0.3em;
  border: 2px solid rgba(255, 255, 255, 0.8);
  border-radius: 8px;
  color: white;
  font: inherit;
  font-size: 0.78em;
  font-variant: small-caps;
  line-height: 1.1;
  text-align: center;
  cursor: pointer;
  box-shadow: inset 0 0 18px rgba(0, 0, 0, 0.5);

  svg {
    font-size: 2.2em;
    margin-top: 0.3em;
    opacity: 0.9;
  }

  // the night sheet's red and orange art, on a pale disc so it reads on red
  img {
    width: 3em;
    height: 3em;
    padding: 0.2em;
    border-radius: 50%;
    background: rgba(255, 255, 255, 0.85);
    object-fit: contain;
  }

  &:hover:not(:disabled),
  &:focus-visible {
    transform: translateY(-2px);
    box-shadow:
      inset 0 0 18px rgba(0, 0, 0, 0.5),
      0 0 8px rgba(255, 255, 255, 0.5);
  }

  &:disabled {
    opacity: 0.4;
    cursor: default;
  }
}

.tone-ember {
  background: linear-gradient(160deg, #8a3d17, #4a1d0a);
}
.tone-sea {
  background: linear-gradient(160deg, #1e5aa8, #0c2852);
}
.tone-blood {
  background: linear-gradient(160deg, #a5141c, #4d070b);
}
.tone-violet {
  background: linear-gradient(160deg, #6b2f9c, #30124a);
}
.tone-moss {
  background: linear-gradient(160deg, #3d7a2b, #183811);
}

.send-button {
  font-size: 1.2em;
}

.log {
  text-align: left;

  h4 {
    margin: 0.6em 0 0.3em;
  }

  > section > ul {
    list-style: none;
    padding: 0;
    margin: 0;
  }

  .send {
    font-size: 1em;
    padding: 0.5em;
    margin-bottom: 0.5em;
    border-radius: 8px;
    background: rgba(255, 255, 255, 0.06);
  }

  .entries {
    list-style: none;
    padding: 0;
    margin: 0.4em 0 0;

    > li {
      display: flex;
      flex-wrap: wrap;
      align-items: center;
      gap: 0.35em 0.6em;
      margin-bottom: 0.25em;
    }

    .name {
      font-weight: bold;
    }

    .name::after {
      content: ":";
    }
  }

  .empty {
    text-align: center;
    font-style: italic;
  }

  .wraith-note {
    flex-basis: 100%;
    opacity: 0.8;
    font-style: italic;

    &[data-caught="true"] {
      color: #ff9a4d;
      opacity: 1;
    }
  }
}
</style>
