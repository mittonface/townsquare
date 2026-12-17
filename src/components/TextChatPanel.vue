<template>
  <div v-if="available" class="chat-panel-root">
    <!-- the tab at the right edge: CHAT, with an envelope and the unread count -->
    <button
      type="button"
      ref="toggle"
      class="chat-toggle"
      data-test="chat-toggle"
      :class="{ open: ui.isChatOpen }"
      :aria-expanded="ui.isChatOpen"
      :title="ui.isChatOpen ? 'Hide text chat' : 'Text chat'"
      @click="ui.toggleChat()"
    >
      <font-awesome-icon icon="envelope" />
      <span class="label">Chat</span>
      <span
        v-if="unreadTotal"
        class="badge"
        data-test="chat-badge"
        :title="unreadTotal + ' unread'"
        >{{ unreadTotal }}</span
      >
    </button>

    <transition name="slide">
      <aside
        v-if="ui.isChatOpen"
        class="chat-panel"
        data-test="chat-panel"
        aria-label="Text chat"
        ref="panel"
        tabindex="-1"
        @keydown.esc.stop="close"
      >
        <button
          type="button"
          class="close"
          title="Close"
          aria-label="Close"
          data-test="chat-close"
          @click="close"
        >
          <font-awesome-icon icon="times" />
        </button>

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
            <span class="thread-name">{{ label(thread) }}</span>
            <span
              v-if="thread.unread && thread.id !== current?.id"
              class="unread"
              data-test="chat-thread-unread"
              >{{ thread.unread }}</span
            >
          </button>
        </nav>

        <section v-if="current" class="thread" :data-thread="current.id">
          <p v-if="note" class="note" data-test="chat-note">{{ note }}</p>
          <ol class="messages" ref="messages" data-test="chat-messages">
            <li v-if="!current.messages.length" class="empty">
              No messages yet.
            </li>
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
                <font-awesome-icon icon="trash-alt" />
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
      </aside>
    </transition>
  </div>
</template>

<script>
// Text chat in a live game (#112): a "Chat" tab at the right edge (with the
// unread count) opens a drawer with the viewer's threads (Public, the
// Storyteller thread, each neighbour, the spectator room; storytellers see
// every thread) and a composer. The engine decides who reads and writes
// what (engine/slices/chat.ts); src/game/chat.ts lists it. Everything is
// rendered as text with {{ }}: never v-html.
import { reactive } from "vue";
import {
  MAX_CHAT_TEXT,
  chatLength,
  chatPanelThreads,
  cleanChatText,
  isStoryteller,
  lastReadKey,
  messageTo,
  sendOrToast,
  useChat,
  useGame,
} from "../game";
import { useUiStore } from "../stores/ui";
import { dialog } from "../utils/dialog";

/** A phone held upright: the voice and text panels share the space below the circle. */
const portrait = () =>
  typeof window !== "undefined" &&
  !!window.matchMedia?.("(orientation: portrait)").matches;

export default {
  setup() {
    const game = useGame();
    const lastRead = reactive({});
    return {
      game,
      view: game.view,
      ui: useUiStore(),
      chat: useChat(game, lastRead),
      lastRead,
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
      return (
        !!this.view.me &&
        this.view.members.filter((m) => m.kind !== "spectator").length >= 2
      );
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
    unreadTotal() {
      return this.threads.reduce((sum, t) => sum + t.unread, 0);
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
    /** A standing note above a private thread. */
    note() {
      const t = this.current;
      if (!t || this.view.me?.kind !== "player") return "";
      if (t.channel === "neighbour" || t.channel === "storyteller") {
        return "Storytellers can read this conversation.";
      }
      return "";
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
    /** What to mark read: the open thread's newest message, while it shows. */
    readMark() {
      if (!this.ui.isChatOpen || !this.current) return null;
      return `${this.current.id}#${this.current.messages.at(-1)?.n ?? 0}`;
    },
  },
  watch: {
    readMark: {
      handler(mark) {
        if (mark === null) return;
        this.chat.markRead(this.current.id);
        this.$nextTick(() => this.scrollToEnd());
      },
      immediate: true,
    },
    // opening (or the envelope picking a thread) moves focus to the composer
    "ui.isChatOpen"(open) {
      if (!open) return;
      if (portrait()) this.ui.togglePanel(false);
      this.focus();
    },
    "ui.chatThread"() {
      this.draft = "";
      if (this.ui.isChatOpen) this.focus();
    },
    // on a phone held upright only one panel fits below the circle
    "ui.isPanelOpen"(open) {
      if (open && portrait()) this.ui.toggleChat(false);
    },
    available(on) {
      if (!on) {
        this.ui.toggleChat(false);
        this.ui.chatThread = null;
      }
    },
    // a new game starts its threads over: forget the last game's positions
    "view.gameNumber"(number) {
      for (const key of Object.keys(this.lastRead)) {
        if (!key.startsWith(lastReadKey(number, ""))) delete this.lastRead[key];
      }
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
    close() {
      this.ui.toggleChat(false);
      this.$nextTick(() => this.$refs.toggle?.focus({ preventScroll: true }));
    },
    focus() {
      this.$nextTick(() => {
        const target = this.$refs.input ?? this.$refs.panel;
        target?.focus({ preventScroll: true });
        this.scrollToEnd();
      });
    },
    scrollToEnd() {
      const list = this.$refs.messages;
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
      if (!this.canSend) return;
      const thread = this.current;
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
        this.$nextTick(() => this.$refs.input?.focus({ preventScroll: true }));
      }
    },
    async remove(message) {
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

// covers the app (everything is position: relative), letting clicks through
.chat-panel-root {
  position: absolute;
  inset: 0;
  z-index: 65;
  pointer-events: none;

  > * {
    pointer-events: auto;
  }
}

// a tab at the right edge, mirroring the voice tab on the left
.chat-toggle {
  position: absolute;
  right: 0;
  top: 50%;
  transform: translateY(-50%);
  z-index: 60;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 6px;
  padding: 10px 5px;
  border: 3px solid black;
  border-right: 0;
  border-radius: 10px 0 0 10px;
  background: rgba(0, 0, 0, 0.7);
  color: white;
  cursor: pointer;
  font-size: 14px;
  filter: drop-shadow(0 4px 6px rgba(0, 0, 0, 0.5));
  transition: color 200ms;

  .label {
    writing-mode: vertical-rl;
    text-transform: uppercase;
    letter-spacing: 2px;
    font-size: 11px;
    font-weight: bold;
  }

  &:hover {
    color: red;
  }
  // beside the open panel
  &.open {
    right: calc(#{$panel-width} + 10px);
    @media (orientation: portrait) {
      right: 0;
    }
  }

  .badge {
    position: absolute;
    top: -8px;
    left: -8px;
    min-width: 18px;
    height: 18px;
    padding: 0 4px;
    border-radius: 9px;
    background: $demon;
    color: white;
    font-size: 11px;
    line-height: 18px;
    font-weight: bold;
  }
}

// A drawer at the right edge, in the space beside the circle; on a phone
// held upright, a sheet in the space below it (the voice panel closes, as
// only one fits). Closed until you open it, so it never stays over the
// grimoire.
.chat-panel {
  position: absolute;
  z-index: 70;
  top: 60px;
  right: 10px;
  bottom: 72px;
  width: $panel-width;
  display: flex;
  flex-direction: column;
  background: rgba(0, 0, 0, 0.9);
  border: 3px solid black;
  border-radius: 10px;
  box-shadow: 0 0 10px black;
  font-size: 80%;
  overflow: hidden;

  @media (orientation: portrait) {
    top: auto;
    right: 34px;
    left: 10px;
    bottom: 72px;
    width: auto;
    height: $panel-height;
  }

  &:focus {
    outline: none;
  }

  .close {
    position: absolute;
    top: 4px;
    right: 6px;
    z-index: 1;
    background: none;
    border: none;
    color: white;
    cursor: pointer;
    opacity: 0.6;
    font-size: 120%;
    &:hover {
      opacity: 1;
    }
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

.note,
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

.slide-enter-active,
.slide-leave-active {
  transition:
    transform 200ms,
    opacity 200ms;
}
.slide-enter-from,
.slide-leave-to {
  transform: translateX(20px);
  opacity: 0;
}
</style>
