<template>
  <!-- Shortcuts (#309): every keymap action in two columns, its key, and a
       + to change the key; Reset All Shortcuts puts the defaults back. -->
  <div ref="root" class="shortcuts" data-test="settings-shortcuts">
    <div v-if="clash" class="clash" role="alert" data-test="shortcut-clash">
      <p>
        <kbd class="key">{{ keyLabel(clash.key) }}</kbd>
        is already
        <strong>{{ clash.others.map(describe).join(", ") }}</strong
        >.
        <template v-if="clash.fixed"> That key can't be changed. </template>
        <template v-else>
          Give <strong>{{ labelOf(clash.id) }}</strong> that key anyway?
        </template>
      </p>
      <div class="clash-buttons">
        <template v-if="!clash.fixed">
          <button
            type="button"
            class="button"
            data-test="shortcut-swap"
            :title="swapTitle"
            @click="swap"
          >
            Swap
          </button>
          <button
            type="button"
            class="button"
            data-test="shortcut-replace"
            :title="`${clash.others.map(labelOf).join(', ')}: no key`"
            @click="replace"
          >
            Replace
          </button>
        </template>
        <button
          type="button"
          class="button"
          data-test="shortcut-cancel"
          @click="closeClash"
        >
          Cancel
        </button>
      </div>
    </div>

    <div class="columns">
      <ul v-for="(column, i) in columns" :key="i" class="rows">
        <li
          v-for="action in column"
          :key="action.id"
          class="setting-row shortcut"
          :class="{ capturing: capturing === action.id }"
          :data-test="`shortcut-${action.id}`"
        >
          <span class="label" :title="action.label">{{ action.label }}</span>
          <span class="control">
            <kbd
              v-if="capturing === action.id"
              class="key waiting"
              data-test="shortcut-key"
              aria-live="polite"
              >Press a key…</kbd
            >
            <kbd
              v-else-if="keymap.keyFor(action.id)"
              class="key"
              data-test="shortcut-key"
              >{{ keyLabel(keymap.keyFor(action.id)!) }}</kbd
            >
            <button
              v-if="action.rebindable"
              type="button"
              class="rebind"
              :class="{ active: capturing === action.id }"
              :data-test="`rebind-${action.id}`"
              :aria-label="`Change shortcut for ${action.label}`"
              :aria-pressed="capturing === action.id ? 'true' : 'false'"
              :title="
                capturing === action.id
                  ? 'Press a key (Escape cancels)'
                  : `Change shortcut for ${action.label}`
              "
              @click="toggleCapture(action.id)"
            >
              <font-awesome-icon icon="plus" />
            </button>
            <span v-else class="rebind-spacer" aria-hidden="true"></span>
          </span>
        </li>
      </ul>
    </div>

    <ul class="rows fixed">
      <li v-for="fixed in FIXED" :key="fixed.key" class="setting-row">
        <span class="label">{{ fixed.label }}</span>
        <span class="control">
          <kbd class="key">{{ fixed.key }}</kbd>
          <span class="rebind-spacer" aria-hidden="true"></span>
        </span>
      </li>
    </ul>

    <div class="reset">
      <button
        type="button"
        class="button"
        data-test="shortcuts-reset-all"
        @click="resetAll"
      >
        Reset All Shortcuts
      </button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, ref } from "vue";
import { useKeymapStore } from "../../stores/keymap.ts";
import {
  actionDef,
  isAssignable,
  keyLabel,
  normalizeKey,
  type ActionDef,
  type ActionId,
  type Context,
} from "../../utils/keymap.ts";
import { dialog } from "../../utils/dialog.ts";

/**
 * The two columns, as the reference layout has them: chat and game keys on
 * the left, the storyteller's, voice and app keys on the right.
 */
const LEFT: ActionId[] = [
  "private-chat",
  "accept-invite-1",
  "accept-invite-2",
  "accept-invite-3",
  "leave-chat",
  "vote",
  "raise-hand",
  "town-square",
  "phase",
  "character-sheet",
  "night-order",
  "lower-all-hands",
  "secret-vote",
  "two-votes",
  "cameras-allowed",
  "copy-link",
  "settings",
  "shortcuts",
  "reference",
  "game-state",
];
const RIGHT: ActionId[] = [
  "timer",
  "recall",
  "reveal",
  "fullscreen",
  "vote-history",
  "deafen",
  "mute",
  "camera",
  "leave",
  "gather",
  "edition",
  "npcs",
  "characters",
  "send-characters",
  "end-game-good",
  "end-game-evil",
  "new-game",
  "storytellers",
  "reload",
];
const columns: ActionDef[][] = [LEFT, RIGHT].map((ids) => ids.map(actionDef));

/** App.vue's keys that no action may take. */
const FIXED = [
  { label: "Vote Yes / No", key: "↑ / ↓" },
  { label: "Close", key: "ESC" },
];

/** Who an action is for, when not everyone. */
const CONTEXT_NOTE: Partial<Record<Context, string>> = {
  storyteller: "storyteller",
  "invite-pending": "with a chat request",
  nomination: "during a vote",
  "no-nomination": "outside a vote",
};

const keymap = useKeymapStore();
const root = ref<HTMLElement | null>(null);

/** Focus the first element in the tab matching `selector`, once rendered. */
async function focus(selector: string) {
  await nextTick();
  root.value?.querySelector<HTMLElement>(selector)?.focus();
}

/** The action waiting for its new key, if any. */
const capturing = ref<ActionId | null>(null);
/** A new key that another action has: Swap, Replace or Cancel. */
const clash = ref<{
  id: ActionId;
  key: string;
  others: ActionId[];
  /** One of them can't be changed (F11): only Cancel. */
  fixed: boolean;
} | null>(null);

const labelOf = (id: ActionId) => actionDef(id).label;

/** "Go to Night Phase (storyteller)" */
function describe(id: ActionId): string {
  const notes = actionDef(id)
    .contexts.map((c) => CONTEXT_NOTE[c])
    .filter(Boolean);
  return notes.length ? `${labelOf(id)} (${notes.join(", ")})` : labelOf(id);
}

const swapTitle = computed(() => {
  if (!clash.value) return "";
  const old = keymap.keyFor(clash.value.id);
  return old
    ? `${clash.value.others.map(labelOf).join(", ")} gets ${keyLabel(old)}`
    : `${clash.value.others.map(labelOf).join(", ")}: no key`;
});

const MODIFIERS = ["shift", "control", "alt", "meta", "altgraph", "os"];

/**
 * The capture: the next key press, before anything else sees it (the
 * modal's Tab trap, the app's shortcuts, Escape closing the modal).
 */
function onKeydown(event: KeyboardEvent) {
  event.preventDefault();
  event.stopImmediatePropagation();
  const id = capturing.value;
  if (!id) return;
  const key = normalizeKey(event.key);
  if (key === "escape" || key === "tab") {
    stopCapture();
    return;
  }
  // a modifier on its own, or a combination: shortcuts take plain keys
  if (MODIFIERS.includes(key)) return;
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) return;
  if (!isAssignable(key)) return;
  stopCapture();
  choose(id, key);
}

/** The key's release goes nowhere either (App.vue acts on keyup). */
function onKeyup(event: KeyboardEvent) {
  event.preventDefault();
  event.stopImmediatePropagation();
  if (!capturing.value) removeListeners();
}

function removeListeners() {
  window.removeEventListener("keydown", onKeydown, true);
  window.removeEventListener("keyup", onKeyup, true);
}

function stopCapture() {
  capturing.value = null;
  // the keyup listener stays for the key being released, then goes
  window.removeEventListener("keydown", onKeydown, true);
}

function toggleCapture(id: ActionId) {
  clash.value = null;
  if (capturing.value === id) {
    stopCapture();
    removeListeners();
    return;
  }
  capturing.value = id;
  removeListeners();
  window.addEventListener("keydown", onKeydown, true);
  window.addEventListener("keyup", onKeyup, true);
}

/** Action `id` takes `key`, unless another action has it. */
function choose(id: ActionId, key: string) {
  if (keymap.keyFor(id) === key) return;
  const others = keymap.clashes(id, key);
  if (others.length === 0) {
    keymap.rebind(id, key);
    return;
  }
  clash.value = {
    id,
    key,
    others,
    fixed: others.some((o) => !actionDef(o).rebindable),
  };
  void focus('[data-test="shortcut-clash"] button');
}

/** The clash is settled (or not): back to the action's + button. */
function closeClash() {
  const id = clash.value?.id;
  clash.value = null;
  if (id) void focus(`[data-test="rebind-${id}"]`);
}

/** The clashing actions take this action's old key (or none). */
function swap() {
  const c = clash.value;
  if (!c) return;
  const old = keymap.keyFor(c.id);
  keymap.rebind(c.id, c.key);
  for (const other of c.others) {
    if (old === null) keymap.clear(other);
    else keymap.rebind(other, old);
  }
  closeClash();
}

/** The clashing actions are left without a key. */
function replace() {
  const c = clash.value;
  if (!c) return;
  keymap.rebind(c.id, c.key);
  for (const other of c.others) keymap.clear(other);
  closeClash();
}

async function resetAll() {
  capturing.value = null;
  removeListeners();
  clash.value = null;
  if (await dialog.confirm("Put every shortcut back on its default key?")) {
    keymap.resetAll();
  }
}

onBeforeUnmount(removeListeners);
</script>

<style lang="scss">
// two columns of shortcuts need more room than the other tabs' one
div.app-settings:has(.shortcuts) {
  width: min(780px, 92vw);
}
</style>

<style scoped lang="scss">
@import "../../vars.scss";

.shortcuts {
  font-size: 90%;
}

.columns {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(250px, 1fr));
  align-items: start;
  column-gap: 20px;
  // Modal.vue centres its lists
  > ul.rows {
    justify-content: flex-start;
  }
}

.setting-row {
  min-height: 34px;
  padding: 0 4px;
  // one line each, so the two columns' rows line up
  > .label {
    flex: 1 1 auto;
    overflow: hidden;
    white-space: nowrap;
    text-overflow: ellipsis;
  }
  &.capturing > .label {
    color: $townsfolk;
  }
}

.control {
  gap: 8px;
}

kbd.key.waiting {
  font-style: italic;
  background: #6c3cc9;
}

.rebind,
.rebind-spacer {
  flex: none;
  width: 26px;
  height: 26px;
}

.rebind {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  padding: 0;
  border: 0;
  border-radius: 50%;
  background: white;
  color: black;
  font-size: 80%;
  cursor: pointer;
  &:hover,
  &:focus-visible {
    background: $townsfolk;
    color: white;
  }
  &:focus-visible {
    outline: 2px solid white;
    outline-offset: 2px;
  }
  &.active {
    background: #6c3cc9;
    color: white;
  }
}

.fixed {
  margin-top: 6px;
  padding-top: 4px;
  border-top: 1px solid rgba(255, 255, 255, 0.15);
  opacity: 0.85;
}

.clash {
  margin: 4px 0 8px;
  padding: 8px 10px;
  border: 1px solid $demon;
  border-radius: 6px;
  background: rgba(0, 0, 0, 0.6);
  p {
    margin: 0 0 6px;
  }
}

.clash-buttons,
.reset {
  display: flex;
  gap: 8px;
  justify-content: flex-end;
}

.reset {
  margin-top: 10px;
  .button {
    background: linear-gradient(to bottom, #6c3cc9 0%, #3c1c80 100%);
  }
}
</style>
