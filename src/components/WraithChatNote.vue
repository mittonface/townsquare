<template>
  <!-- The Wraith in voice (#395), in a chat row of the Chats panel
       (PlacesPanel.vue). Storytellers: each Wraith in play, whether it's
       listening in, what each invite rolled (theirs only), and a button
       to pull it in. The Wraith itself: that it hears this chat, hidden.
       Nobody else ever has anything here. -->
  <div v-if="notes.length || hears" class="wraith-note" data-test="wraith-chat">
    <p v-if="hears" class="hears" data-test="wraith-chat-hears">
      <font-awesome-icon icon="eye-low-vision" />
      You're listening in, hidden: they can't see or hear you.
    </p>
    <div
      v-for="note in notes"
      :key="note.wraith"
      class="note"
      :class="{ suggest: note.suggest }"
      data-test="wraith-chat-note"
      :data-wraith="note.wraith"
      :data-suggest="note.suggest ? 'true' : 'false'"
    >
      <p class="status">
        <font-awesome-icon icon="eye-low-vision" />
        {{ note.who }}: {{ note.status }}
      </p>
      <ul v-if="note.lines.length" class="lines">
        <li v-for="line in note.lines" :key="line" data-test="wraith-chat-line">
          {{ line }}
        </li>
      </ul>
      <button
        v-if="note.canPull"
        type="button"
        class="button"
        :class="{ townsfolk: note.suggest }"
        data-test="wraith-pull-in"
        :disabled="busy"
        :title="`Bring ${note.who} into this chat: everyone here will see and hear them until the woken player leaves.`"
        @click="pullIn(note.wraith)"
      >
        <font-awesome-icon icon="user-plus" /> Pull in the Wraith
      </button>
    </div>
  </div>
</template>

<script>
import { sendOrToast, useGame, wraithChatNotes, wraithHears } from "../game";

export default {
  props: {
    conversation: { type: String, required: true },
  },
  setup() {
    const game = useGame();
    return { view: game.view, send: (command) => sendOrToast(game, command) };
  },
  data() {
    return { busy: false };
  },
  computed: {
    notes() {
      return wraithChatNotes(this.view, this.conversation);
    },
    hears() {
      return wraithHears(this.view, this.conversation);
    },
  },
  methods: {
    async pullIn(wraith) {
      if (this.busy) return;
      this.busy = true;
      try {
        await this.send({
          type: "pullInWraith",
          conversation: this.conversation,
          wraith,
        });
      } finally {
        this.busy = false;
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.wraith-note {
  flex-basis: 100%;
  margin-top: 0.25em;
  font-size: 0.85em;
}

.hears,
.status {
  margin: 0;
  opacity: 0.9;
}

.note {
  padding: 0.25em 0.4em;
  border-left: 2px solid rgba(255, 255, 255, 0.25);

  &.suggest {
    border-left-color: #c8a2ff;
  }
}

.lines {
  margin: 0.15em 0 0.25em;
  padding-left: 1.2em;
}

.button {
  margin-top: 0.2em;
}
</style>
