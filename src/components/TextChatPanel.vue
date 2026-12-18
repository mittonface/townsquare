<template>
  <section
    v-if="available"
    class="chat-panel"
    data-test="chat-panel"
    aria-label="Text chat"
    ref="panel"
    tabindex="-1"
  >
    <nav class="threads" aria-label="Conversations">
      <button
        v-for="thread in threads"
        :key="thread.id"
        type="button"
        class="thread-tab"
        data-test="chat-thread-tab"
        :data-thread="thread.id"
        :class="[thread.channel, { current: thread.id === current?.id }]"
        :aria-pressed="thread.id === current?.id"
        @click="select(thread.id)"
      >
        <span class="thread-name" data-test="thread-name">{{
          label(thread)
        }}</span>
        <span
          v-if="thread.unread && thread.id !== current?.id"
          class="unread"
          data-test="chat-thread-unread"
          >{{ thread.unread }}</span
        >
      </button>
    </nav>

    <section v-if="current" class="thread" :data-thread="current.id">
      <ol class="messages" ref="messages" data-test="chat-messages">
        <li v-if="!current.messages.length" class="empty">No messages yet.</li>
        <li
          v-for="message in current.messages"
          :key="message.n"
          class="message"
          data-test="chat-message"
          :data-n="message.n"
          :class="{
            mine: message.from !== null && message.from === me,
            removed: message.removed,
            storyteller: message.kind === 'storyteller',
          }"
        >
          <span class="from" data-test="chat-message-from">{{
            sender(message)
          }}</span>
          <span
            v-if="senderPronouns(message)"
            class="sender-pronouns"
            data-test="chat-message-pronouns"
            >{{ senderPronouns(message) }}</span
          >
          <span
            v-if="message.kind === 'storyteller'"
            class="kind"
            title="Storyteller"
            >ST</span
          >
          <span class="phase" :title="phaseTitle(message)">{{
            phaseShort(message)
          }}</span>
          <button
            v-if="isStoryteller && !message.removed"
            type="button"
            class="remove"
            data-test="chat-delete"
            title="Remove this message"
            aria-label="Remove this message"
            @click="remove(message)"
          >
            <font-awesome-icon icon="trash-can" />
          </button>
          <em
            v-if="message.removed"
            class="text"
            data-test="chat-message-removed"
            >Message removed by a storyteller</em
          >
          <span v-else class="text" data-test="chat-message-text">{{
            message.text
          }}</span>
        </li>
      </ol>

      <form
        v-if="current.canPost"
        class="composer"
        data-test="chat-composer"
        @submit.prevent="submit"
      >
        <textarea
          ref="input"
          v-model="draft"
          rows="2"
          data-test="chat-input"
          :placeholder="'Message ' + label(current)"
          :aria-label="'Message ' + label(current)"
          :maxlength="MAX_RAW"
          @keydown="keydown"
          @keyup.stop
        ></textarea>
        <div class="composer-row">
          <span
            class="count"
            data-test="chat-count"
            :class="{ over: length > MAX_CHAT_TEXT }"
            >{{ length }}/{{ MAX_CHAT_TEXT }}</span
          >
          <button
            type="submit"
            class="send"
            data-test="chat-send"
            :disabled="!canSend"
            title="Send (Enter; Shift+Enter for a new line)"
          >
            <font-awesome-icon icon="paper-plane" />
            Send
          </button>
        </div>
      </form>
      <p v-else class="read-only" data-test="chat-read-only">
        {{ readOnlyReason }}
      </p>
    </section>
  </section>
</template>

<script>
// Text chat in a live game (#112): the TEXT tab's panel at the left edge
// (#148; docked or floating, see LeftDock.vue), with the viewer's threads
// (Public, the Storyteller thread, each neighbour, the spectator room;
// storytellers see every thread) and a composer. It shows only while open,
// so whatever thread it shows is read. The engine decides who reads and
// writes what (engine/slices/chat.ts); src/game/chat.ts lists it.
// Everything is rendered as text with {{ }}: never v-html.
import {
  MAX_CHAT_TEXT,
  chatAvailable,
  chatLength,
  chatPanelThreads,
  cleanChatText,
  isStoryteller,
  markThreadRead,
  messageTo,
  sendOrToast,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";
import { dialog } from "../utils/dialog";

export default {
  setup() {
    const game = useGame();
    const ui = useUiStore();
    return {
      game,
      view: game.view,
      ui,
      lastRead: ui.chatLastRead,
      MAX_CHAT_TEXT,
      // what the engine accepts before cleaning (padding, surrogates)
      MAX_RAW: MAX_CHAT_TEXT * 4,
    };
  },
  data() {
    return { draft: "", sending: false };
  },
  computed: {
    /** Chat needs a live game: the same test as the voice panel's. */
    available() {
      return chatAvailable(this.view);
    },
    me() {
      return this.view.me?.id ?? null;
    },
    isStoryteller() {
      return isStoryteller(this.view);
    },
    threads() {
      return chatPanelThreads(this.view, this.lastRead, this.ui.chatThread);
    },
    /** The open thread: the one chosen, or Public. */
    current() {
      return (
        this.threads.find((t) => t.id === this.ui.chatThread) ??
        this.threads.find((t) => t.id === "public") ??
        null
      );
    },
    length() {
      return chatLength(cleanChatText(this.draft));
    },
    canSend() {
      return (
        !this.sending &&
        this.length > 0 &&
        this.length <= MAX_CHAT_TEXT &&
        !!this.current?.canPost
      );
    },
    readOnlyReason() {
      const t = this.current;
      const kind = this.view.me?.kind;
      if (!t) return "";
      if (t.channel === "public" && kind === "spectator") {
        return "Spectators can read the public chat but not write in it.";
      }
      if (t.channel === "neighbour" && kind === "storyteller") {
        return "Only these two players write here.";
      }
      if (t.channel === "neighbour") {
        return "You're no longer neighbours: you can read this but not reply.";
      }
      return "You can read this but not write in it.";
    },
    /** What to mark read: the open thread's newest message (it shows). */
    readMark() {
      if (!this.current) return null;
      return `${this.current.id}#${this.current.messages.at(-1)?.n ?? 0}`;
    },
  },
  watch: {
    readMark: {
      handler(mark) {
        if (mark === null || !this.current) return;
        markThreadRead(this.view, this.lastRead, this.current.id);
        this.$nextTick(() => this.scrollToEnd());
      },
      immediate: true,
    },
    // the envelope picking a thread moves focus to the composer
    "ui.chatThread"() {
      this.draft = "";
      this.focus();
    },
  },
  methods: {
    label(thread) {
      switch (thread.channel) {
        case "public":
          return "Public";
        case "spectators":
          return "Spectators";
        case "storyteller":
          return this.isStoryteller
            ? `${this.name(thread.players[0])} (Storyteller)`
            : "Storyteller";
        case "neighbour":
          return this.isStoryteller
            ? thread.players
                .map((p) => this.name(p))
                .sort((a, b) => a.localeCompare(b))
                .join(" & ")
            : this.name(thread.with[0]);
      }
      return "";
    },
    /** A member's name now, or a placeholder for someone who left. */
    name(id) {
      return (
        this.view.members.find((m) => m.id === id)?.name || "Former player"
      );
    },
    /** Who wrote a message: their name now, or as they wrote it. */
    sender(message) {
      if (message.from !== null) {
        const now = this.view.members.find((m) => m.id === message.from);
        if (now?.name) return now.name;
      }
      if (message.name) return message.name;
      return message.from === null ? "Deleted player" : "Someone";
    },
    /**
     * The sender's pronouns now (#307), as the view has them; none for
     * someone who left or was deleted.
     */
    senderPronouns(message) {
      if (message.from === null) return "";
      return (
        this.view.members.find((m) => m.id === message.from)?.pronouns ?? ""
      );
    },
    phaseShort(message) {
      return (
        (message.phase.time === "night" ? "N" : "D") + message.phase.number
      );
    },
    phaseTitle(message) {
      return `${message.phase.time === "night" ? "Night" : "Day"} ${message.phase.number}`;
    },
    select(id) {
      this.ui.chatThread = id;
    },
    /** Focus the composer (or the panel, read-only): LeftDock on opening. */
    focus() {
      this.$nextTick(() => {
        const target = /** @type {HTMLElement | undefined} */ (
          this.$refs.input ?? this.$refs.panel
        );
        target?.focus({ preventScroll: true });
        this.scrollToEnd();
      });
    },
    scrollToEnd() {
      const list = /** @type {HTMLElement | undefined} */ (this.$refs.messages);
      if (list) list.scrollTop = list.scrollHeight;
    },
    /**
     * Enter sends, Shift+Enter starts a new line. The key never reaches the
     * app's shortcuts (they listen on keyup, which the textarea stops).
     */
    keydown(event) {
      if (event.key !== "Enter" || event.shiftKey || event.isComposing) return;
      event.preventDefault();
      this.submit();
    },
    async submit() {
      const thread = this.current;
      if (!this.canSend || !thread) return;
      this.sending = true;
      try {
        const ok = await sendOrToast(
          this.game,
          messageTo(this.view, thread, this.draft),
        );
        if (ok) {
          this.draft = "";
          this.ui.chatThread = thread.id;
        }
      } finally {
        this.sending = false;
        this.$nextTick(() =>
          /** @type {HTMLElement | undefined} */ (this.$refs.input)?.focus({
            preventScroll: true,
          }),
        );
      }
    },
    async remove(message) {
      if (!this.current) return;
      const thread = this.current.id;
      const sure = await dialog.confirm(
        "Remove this message? Everyone who can read the thread sees that it was removed.",
      );
      if (!sure) return;
      await sendOrToast(this.game, {
        type: "deleteMessage",
        thread,
        n: message.n,
      });
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

// the panel's content, docked or floating (LeftDock.vue frames it)
.chat-panel {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;

  &:focus {
    outline: none;
  }
}

.threads {
  display: flex;
  flex-wrap: wrap;
  gap: 4px;
  padding: 8px 28px 6px 8px;
  max-height: 35%;
  overflow-y: auto;
  border-bottom: 1px solid rgba(255, 255, 255, 0.2);
  flex-shrink: 0;
}

.thread-tab {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  max-width: 100%;
  padding: 2px 8px;
  border: 1px solid rgba(255, 255, 255, 0.4);
  border-radius: 12px;
  background: transparent;
  color: white;
  cursor: pointer;
  font-size: inherit;

  .thread-name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  &:hover,
  &:focus-visible {
    border-color: white;
  }
  &.current {
    background: $townsfolk;
    border-color: $townsfolk;
  }
  &.spectators:not(.current) {
    border-style: dashed;
  }

  .unread {
    min-width: 16px;
    height: 16px;
    padding: 0 4px;
    border-radius: 8px;
    background: $demon;
    font-size: 10px;
    line-height: 16px;
    font-weight: bold;
  }
}

.thread {
  flex: 1;
  min-height: 0;
  display: flex;
  flex-direction: column;
}

.read-only {
  margin: 0;
  padding: 4px 8px;
  font-size: 90%;
  opacity: 0.7;
  font-style: italic;
}

.messages {
  flex: 1;
  min-height: 0;
  overflow-y: auto;
  margin: 0;
  padding: 6px 8px;
  list-style: none;

  .empty {
    opacity: 0.6;
    font-style: italic;
  }
}

.message {
  padding: 3px 0;
  user-select: text;

  .from {
    font-weight: bold;
    margin-right: 4px;
  }
  // the sender's pronouns (#307): subdued, after the name
  .sender-pronouns {
    font-size: 75%;
    opacity: 0.7;
    margin-right: 4px;
  }
  &.mine .from {
    color: $outsider;
  }
  &.storyteller .from {
    color: $fabled;
  }
  .kind,
  .phase {
    font-size: 75%;
    opacity: 0.6;
    margin-right: 4px;
  }
  .text {
    display: block;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
    user-select: text;
  }
  &.removed .text {
    opacity: 0.6;
  }
  .remove {
    float: right;
    background: none;
    border: none;
    color: white;
    opacity: 0.4;
    cursor: pointer;
    &:hover,
    &:focus-visible {
      opacity: 1;
      color: $demon;
    }
  }
}

.composer {
  padding: 6px 8px 8px;
  border-top: 1px solid rgba(255, 255, 255, 0.2);

  textarea {
    width: 100%;
    resize: none;
    font: inherit;
    padding: 4px 6px;
    border-radius: 6px;
    border: 1px solid rgba(255, 255, 255, 0.4);
    background: rgba(255, 255, 255, 0.1);
    color: white;
    user-select: text;
  }

  .composer-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    margin-top: 4px;
  }
  .count {
    font-size: 85%;
    opacity: 0.6;
    &.over {
      color: $demon;
      opacity: 1;
    }
  }
  .send {
    display: inline-flex;
    align-items: center;
    gap: 4px;
    padding: 2px 10px;
    border-radius: 12px;
    border: 1px solid white;
    background: $townsfolk;
    color: white;
    cursor: pointer;
    font: inherit;
    &:disabled {
      opacity: 0.4;
      cursor: default;
    }
  }
}
</style>
