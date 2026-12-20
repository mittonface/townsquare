<template>
  <section
    id="session-info"
    ref="panel"
    class="session-info"
    data-test="session-info"
    role="dialog"
    aria-labelledby="session-info-title"
    tabindex="-1"
  >
    <h2 id="session-info-title" class="headline">Session</h2>
    <dl class="facts">
      <div class="fact">
        <dt>Session id</dt>
        <dd>
          <code data-test="session-info-id">{{ live.sessionId ?? "—" }}</code>
          <button
            v-if="live.sessionId"
            ref="first"
            type="button"
            class="icon-button"
            data-test="session-info-copy-id"
            :title="copied === 'id' ? 'Copied' : 'Copy session id'"
            :aria-label="copied === 'id' ? 'Copied' : 'Copy session id'"
            @click="copy('id', live.sessionId)"
          >
            <font-awesome-icon :icon="copyIcon.id" />
          </button>
        </dd>
      </div>
      <div class="fact">
        <dt>Connection</dt>
        <dd
          class="connection"
          data-test="session-info-connection"
          :data-status="connection.status"
        >
          <font-awesome-icon icon="wifi" />
          <span class="nowrap">{{ connection.text }}</span>
        </dd>
      </div>
    </dl>
    <button
      v-if="shareUrl"
      type="button"
      class="action"
      data-test="session-info-copy-link"
      @click="copy('link', shareUrl)"
    >
      <font-awesome-icon :icon="copyIcon.link" />
      {{ copied === "link" ? "Copied!" : "Copy player link" }}
    </button>

    <!-- the Wraith's eyes (#354), or listening in on the storyteller's
         night chats (#395): only in the Wraith's own view, at night -->
    <section
      v-if="eyes !== null"
      class="wraith"
      data-test="wraith-eyes"
      :data-mode="eyes"
      :data-style="view.wraithStyle"
    >
      <h3 id="wraith-eyes-title" class="section-title">{{ eyesTitle }}</h3>
      <div class="eyes" role="radiogroup" aria-labelledby="wraith-eyes-title">
        <button
          v-for="choice in eyeChoices"
          :key="choice.mode"
          type="button"
          role="radio"
          class="eye"
          :class="{ on: eyes === choice.mode }"
          :aria-checked="eyes === choice.mode ? 'true' : 'false'"
          :data-test="`wraith-eyes-${choice.mode}`"
          :title="choice.hint"
          :disabled="settingEyes"
          @click="setEyes(choice.mode)"
        >
          <font-awesome-icon :icon="choice.icon" />
          {{ choice.label }}
        </button>
      </div>
      <p class="hint" data-test="wraith-eyes-hint">{{ eyesHint }}</p>
    </section>

    <div class="people" data-test="session-info-people">
      <template v-for="group in groups" :key="group.kind">
        <h3 class="group" :data-test="`session-info-group-${group.kind}`">
          {{ group.title }} <span class="n">{{ group.people.length }}</span>
        </h3>
        <ul>
          <li
            v-for="p in group.people"
            :key="p.id"
            class="person"
            data-test="session-info-person"
            :data-kind="p.kind"
            :data-connected="p.connected ? 'true' : 'false'"
          >
            <span
              class="dot"
              :class="{ on: p.connected }"
              :title="p.connected ? 'Connected' : 'Offline'"
              aria-hidden="true"
            ></span>
            <span class="name">{{ p.name || "Unnamed" }}</span>
            <span v-if="p.me" class="you">(you)</span>
            <span v-if="p.seat" class="seat" data-test="session-info-seat"
              >Seat {{ p.seat }}</span
            >
            <span v-else-if="p.kind === 'player'" class="seat muted"
              >Not seated</span
            >
            <span class="visually-hidden">{{
              p.connected ? ", connected" : ", offline"
            }}</span>
          </li>
        </ul>
      </template>
    </div>

    <!-- the session log (#354): what the Wraith saw of others' wakes; only
         ever in the Wraith's own view, so nobody else has one -->
    <div v-if="log.length" class="log" data-test="session-log">
      <h3 class="section-title">Log</h3>
      <ol>
        <li
          v-for="entry in log"
          :key="entry.key"
          class="entry"
          data-test="session-log-entry"
          :data-kind="entry.kind"
        >
          <span class="text">{{ entry.text }}</span>
          <span v-if="entry.chips.length" class="chips">
            <WakeChip v-for="(chip, i) in entry.chips" :key="i" :chip="chip" />
          </span>
        </li>
      </ol>
    </div>

    <button
      ref="leave"
      type="button"
      class="action leave"
      data-test="session-info-leave"
      @click="leave"
    >
      <font-awesome-icon icon="right-from-bracket" />
      Leave session
    </button>
  </section>
</template>

<script>
// The session-info panel (#312), opened from the wifi icon beside the cog:
// the session id, the connection, and the people in the game, with Leave
// session at the bottom. It lists only what the viewer's view holds (so a
// player never sees spectators) and nothing about conversations or voice.
// It closes on Escape, a click elsewhere, or the icon again; Menu.vue opens
// it and runs Leave session (the cog menu's Leave Game, with its confirm).
import WakeChip from "./WakeChip.vue";
import {
  myWraithMode,
  sendOrToast,
  useGame,
  useSession,
  wraithChoices,
  keptWraithLog,
} from "../game";
import {
  connectionStatus,
  copyText,
  sessionPeople,
} from "../utils/sessionInfo.ts";

const COPY_ICONS = { idle: "copy", done: "check" };

export default {
  components: { WakeChip },
  emits: ["close", "leave"],
  setup() {
    const session = useSession();
    const game = useGame();
    return {
      view: game.view,
      live: session.state,
      session,
      send: (command) => sendOrToast(game, command),
    };
  },
  data() {
    return {
      settingEyes: false,
      copied: /** @type {"id" | "link" | null} */ (null),
      copiedTimer: /** @type {ReturnType<typeof setTimeout> | undefined} */ (
        undefined
      ),
    };
  },
  computed: {
    /** The Wraith's eyes (#354), or null for everyone else. */
    eyes() {
      return myWraithMode(this.view);
    },
    /** On screen (#354) or listening in on night chats (#395). */
    eyeChoices() {
      return wraithChoices(this.view);
    },
    eyesTitle() {
      return this.view.wraithStyle === "voice"
        ? "Listening in tonight"
        : "Your eyes tonight";
    },
    eyesHint() {
      return this.eyeChoices.find((c) => c.mode === this.eyes)?.hint ?? "";
    },
    /** What the Wraith saw, newest first (none for anyone else). */
    log() {
      return keptWraithLog(this.view).reverse();
    },
    connection() {
      return connectionStatus(this.live);
    },
    /** Each copy button's icon: a tick for a moment once it has copied. */
    copyIcon() {
      const icon = (what) =>
        this.copied === what ? COPY_ICONS.done : COPY_ICONS.idle;
      return { id: icon("id"), link: icon("link") };
    },
    shareUrl() {
      // re-evaluated with the session id
      return this.live.sessionId ? this.session.shareUrl() : null;
    },
    groups() {
      const people = sessionPeople(this.view);
      return [
        {
          kind: "storyteller",
          title: "Storytellers",
          people: people.storytellers,
        },
        { kind: "player", title: "Players", people: people.players },
        { kind: "spectator", title: "Spectators", people: people.spectators },
      ].filter((g) => g.people.length);
    },
  },
  mounted() {
    // focus moves into the panel: its first control, else the panel itself
    const target = /** @type {HTMLElement | undefined} */ (
      this.$refs.first ?? this.$refs.panel
    );
    target?.focus();
    document.addEventListener("pointerdown", this.clickAway, true);
    document.addEventListener("keydown", this.escape);
  },
  beforeUnmount() {
    document.removeEventListener("pointerdown", this.clickAway, true);
    document.removeEventListener("keydown", this.escape);
    clearTimeout(this.copiedTimer);
  },
  methods: {
    /** A press outside the panel closes it; the icon toggles it itself. */
    clickAway(event) {
      const target = event.target;
      if (this.$el.contains(target)) return;
      if (target?.closest?.('[data-test="session-indicator"]')) return;
      this.$emit("close", { refocus: false });
    },
    /** Escape closes it and gives focus back to the icon (not over a dialog). */
    escape(event) {
      if (event.key !== "Escape") return;
      if (document.querySelector('[data-test="dialog"]')) return;
      this.$emit("close", { refocus: true });
    },
    async copy(what, text) {
      if (!text || !(await copyText(text))) return;
      this.copied = what;
      clearTimeout(this.copiedTimer);
      this.copiedTimer = setTimeout(() => (this.copied = null), 1500);
    },
    async setEyes(mode) {
      if (mode === this.eyes || this.settingEyes) return;
      this.settingEyes = true;
      try {
        await this.send({ type: "setWraithMode", mode });
      } finally {
        this.settingEyes = false;
      }
    },
    /** Leave session: Menu.vue's leave flow (with its confirmation). */
    leave() {
      this.$emit("close", { refocus: false });
      this.$emit("leave");
    },
  },
};
</script>

<style scoped lang="scss">
@import "../vars.scss";

.session-info {
  position: absolute;
  top: 40px;
  right: 50px;
  width: 300px;
  max-width: calc(100vw - 20px);
  max-height: calc(100vh - 60px);
  display: flex;
  flex-direction: column;
  overflow: hidden;
  background: rgba(0, 0, 0, 0.85);
  box-shadow: 0 0 10px black;
  border: 3px solid black;
  border-radius: 10px;
  color: white;
  text-align: left;
  font-size: 85%;
  z-index: 10;
  &:focus-visible {
    outline: 2px solid white;
  }
}

.headline {
  margin: 0;
  padding: 4px 10px;
  font-size: 110%;
  text-align: center;
  border-bottom: 2px solid black;
  background: linear-gradient(
    to right,
    $townsfolk 0%,
    rgba(0, 0, 0, 0.5) 20%,
    rgba(0, 0, 0, 0.5) 80%,
    $demon 100%
  );
}

.facts {
  margin: 0;
  padding: 6px 10px 2px;
}

.fact {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  min-height: 26px;
  dt {
    opacity: 0.7;
    white-space: nowrap;
  }
  dd {
    display: flex;
    align-items: center;
    gap: 6px;
    min-width: 0;
    margin: 0;
    text-align: right;
  }
  code {
    font-family: monospace;
    font-size: 110%;
    letter-spacing: 1px;
    user-select: all;
  }
}

.connection {
  &[data-status="connected"] svg {
    color: #5fd35f;
  }
  &[data-status="reconnecting"] svg,
  &[data-status="connecting"] svg {
    color: $outsider;
  }
  &[data-status="offline"] svg {
    color: gray;
  }
}

.icon-button,
.action {
  cursor: pointer;
  color: inherit;
  font: inherit;
  &:hover,
  &:focus-visible {
    color: red;
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: 1px;
  }
}

.icon-button {
  padding: 2px 4px;
  border: 0;
  border-radius: 4px;
  background: none;
}

.action {
  display: flex;
  align-items: center;
  justify-content: center;
  gap: 8px;
  margin: 6px 10px;
  padding: 4px 10px;
  border: 1px solid rgba(255, 255, 255, 0.5);
  border-radius: 6px;
  background: rgba(255, 255, 255, 0.08);
  &.leave {
    margin-top: 8px;
    margin-bottom: 10px;
    border-color: $demon;
    background: rgba($demon, 0.25);
  }
}

.people {
  overflow-y: auto;
  padding: 0 10px;
  border-top: 2px solid black;
  ul {
    margin: 0 0 4px;
    padding: 0;
    list-style: none;
  }
}

.group,
.section-title {
  margin: 6px 0 2px;
  font-size: 85%;
  text-transform: uppercase;
  letter-spacing: 1px;
  opacity: 0.7;
  .n {
    opacity: 0.8;
  }
}

.person {
  display: flex;
  align-items: center;
  gap: 6px;
  min-height: 22px;
  .name {
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }
  .you {
    opacity: 0.6;
  }
  .seat {
    margin-left: auto;
    font-size: 85%;
    opacity: 0.8;
    white-space: nowrap;
    &.muted {
      opacity: 0.5;
    }
  }
}

.wraith {
  padding: 2px 10px 6px;
  border-top: 2px solid black;
  .eyes {
    display: flex;
    gap: 4px;
  }
  .eye {
    flex: 1 1 0;
    display: flex;
    align-items: center;
    justify-content: center;
    gap: 4px;
    padding: 3px 4px;
    color: inherit;
    font: inherit;
    cursor: pointer;
    border: 1px solid rgba(255, 255, 255, 0.4);
    border-radius: 6px;
    background: rgba(255, 255, 255, 0.06);
    &.on {
      border-color: $minion;
      background: rgba($minion, 0.35);
    }
    &:hover,
    &:focus-visible {
      color: red;
    }
    &:focus-visible {
      outline: 2px solid white;
      outline-offset: 1px;
    }
  }
  .hint {
    margin: 4px 0 0;
    font-size: 90%;
    opacity: 0.75;
  }
}

.log {
  flex: 0 1 auto;
  min-height: 0;
  max-height: 30vh;
  overflow-y: auto;
  padding: 0 10px 4px;
  border-top: 2px solid black;
  ol {
    margin: 0;
    padding: 0;
    list-style: none;
  }
  .entry {
    display: flex;
    flex-wrap: wrap;
    align-items: center;
    gap: 3px 6px;
    padding: 2px 0;
    font-size: 90%;
    opacity: 0.85;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: 3px;
    font-size: 85%;
  }
}

.dot {
  flex: 0 0 auto;
  width: 8px;
  height: 8px;
  border-radius: 50%;
  background: gray;
  &.on {
    background: #5fd35f;
  }
}

.nowrap {
  white-space: nowrap;
}

.visually-hidden {
  position: absolute;
  width: 1px;
  height: 1px;
  overflow: hidden;
  clip: rect(0 0 0 0);
  white-space: nowrap;
}
</style>
