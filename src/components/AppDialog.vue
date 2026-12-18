<template>
  <div class="app-dialog">
    <transition name="modal-fade">
      <div
        class="modal-backdrop app-dialog-backdrop"
        v-if="current"
        :key="current.id"
        @click="cancel"
      >
        <div
          class="modal app-dialog-box"
          role="alertdialog"
          aria-modal="true"
          :aria-labelledby="`app-dialog-message-${current.id}`"
          data-test="dialog"
          @click.stop=""
        >
          <p
            class="message"
            :id="`app-dialog-message-${current.id}`"
            data-test="dialog-message"
          >
            {{ current.message }}
          </p>
          <input
            v-if="current.type === 'prompt'"
            ref="input"
            v-model="value"
            type="text"
            class="input"
            data-test="dialog-input"
            :aria-labelledby="`app-dialog-message-${current.id}`"
          />
          <template v-if="current.type === 'form'">
            <label
              v-for="field in current.fields"
              :key="field.name"
              class="field"
            >
              <span>{{ field.label }}</span>
              <input
                v-model="values[field.name]"
                :type="field.type"
                :autocomplete="field.autocomplete || 'off'"
                class="input"
                :data-test="`dialog-field-${field.name}`"
              />
            </label>
          </template>
          <div class="button-group">
            <button
              v-if="current.type !== 'alert'"
              type="button"
              class="button"
              data-test="dialog-cancel"
              @click="cancel"
            >
              Cancel
            </button>
            <button
              ref="ok"
              type="button"
              class="button"
              :class="
                current.type === 'form' && current.danger
                  ? 'demon'
                  : 'townsfolk'
              "
              :disabled="!ready"
              data-test="dialog-ok"
              @click="ok"
            >
              {{ (current.type === "form" && current.okLabel) || "OK" }}
            </button>
          </div>
        </div>
      </div>
    </transition>
    <ul class="toasts" aria-live="polite">
      <li
        v-for="item in toasts"
        :key="item.id"
        class="toast"
        :class="item.type"
        :role="item.type === 'error' ? 'alert' : 'status'"
        data-test="toast"
      >
        {{ item.message }}
      </li>
    </ul>
  </div>
</template>

<script>
import { state, settle } from "../utils/dialog";

export default {
  data() {
    return {
      value: "",
      // a form's values, by field name
      values: {},
      // keyup only counts if its keydown happened while this dialog was open,
      // so the key that opened the dialog can't also answer it
      keysDown: {},
      previousFocus: /** @type {HTMLElement | null} */ (null),
    };
  },
  computed: {
    current() {
      return state.queue[0] || null;
    },
    toasts() {
      return state.toasts;
    },
    /** Whether OK can be pressed: a form's fields are filled in and match. */
    ready() {
      const current = this.current;
      if (!current || current.type !== "form") return true;
      return current.fields.every((field) => {
        const value = this.values[field.name] ?? "";
        if (!value.trim()) return false;
        if (field.expect === undefined) return true;
        return (
          value.trim().toLowerCase() ===
          String(field.expect).trim().toLowerCase()
        );
      });
    },
  },
  watch: {
    current: {
      immediate: true,
      handler(current, previous) {
        this.keysDown = {};
        if (current && !previous) {
          this.previousFocus = /** @type {HTMLElement | null} */ (
            document.activeElement
          );
          window.addEventListener("keydown", this.keydown, true);
          window.addEventListener("keyup", this.keyup, true);
        } else if (!current && previous) {
          window.removeEventListener("keydown", this.keydown, true);
          window.removeEventListener("keyup", this.keyup, true);
          const focus = this.previousFocus;
          this.previousFocus = null;
          if (focus && focus.focus && document.contains(focus)) focus.focus();
        }
        if (!current) return;
        this.value = current.type === "prompt" ? current.defaultValue : "";
        this.values =
          current.type === "form"
            ? Object.fromEntries(current.fields.map((f) => [f.name, ""]))
            : {};
        this.$nextTick(() => {
          const target =
            this.$refs.input ||
            this.$el.querySelector?.('[data-test^="dialog-field-"]') ||
            this.$refs.ok;
          if (!target) return;
          target.focus();
          if (target.select) target.select();
        });
      },
    },
  },
  beforeUnmount() {
    window.removeEventListener("keydown", this.keydown, true);
    window.removeEventListener("keyup", this.keyup, true);
  },
  methods: {
    ok() {
      if (!this.current || !this.ready) return;
      const { type } = this.current;
      if (type === "form") settle({ ...this.values });
      else settle(type === "prompt" ? this.value : true);
    },
    cancel() {
      if (!this.current) return;
      const { type } = this.current;
      settle(type === "prompt" || type === "form" ? null : false);
    },
    keydown(event) {
      if (event.key === "Enter" || event.key === "Escape") {
        this.keysDown[event.key] = true;
        // keep Enter from also clicking a focused button
        event.preventDefault();
      }
    },
    // Like a native dialog, an open dialog swallows the app's keyboard
    // shortcuts (they are handled on keyup by #app).
    keyup(event) {
      event.stopPropagation();
      if (!this.keysDown[event.key]) return;
      this.keysDown[event.key] = false;
      if (event.key === "Enter") {
        // Enter on a focused Cancel button cancels
        if (event.target && event.target.dataset?.test === "dialog-cancel") {
          this.cancel();
        } else {
          this.ok();
        }
      } else if (event.key === "Escape") {
        this.cancel();
      }
    },
  },
};
</script>

<style lang="scss" scoped>
.app-dialog-backdrop {
  // above the other modals
  z-index: 200;
}

.app-dialog-box {
  min-width: 300px;
  max-width: 500px;
  padding: 20px;
  text-align: center;

  @media (orientation: portrait) {
    min-width: 0;
  }

  .message {
    margin: 0 0 15px;
    white-space: pre-wrap;
    overflow-wrap: anywhere;
  }

  .input {
    width: 100%;
    font: inherit;
    font-size: 100%;
    padding: 5px 10px;
    margin-bottom: 10px;
    border-radius: 10px;
    border: 1px solid #9c9c9c;
    background: rgba(255, 255, 255, 0.1);
    color: white;
    &:focus {
      outline: 2px solid #008cf7;
    }
  }

  .field {
    display: flex;
    flex-direction: column;
    gap: 3px;
    text-align: left;
  }

  .button-group {
    gap: 10px;
  }

  .button {
    font: inherit;
    font-weight: bold;
    padding: 0 20px;
    min-width: 100px;
    &:disabled {
      opacity: 0.5;
      cursor: default;
    }
    &:focus-visible {
      outline: 2px solid #008cf7;
    }
  }

  .button-group .button {
    border-radius: 15px;
  }
}

.toasts {
  position: fixed;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 300;
  list-style: none;
  margin: 0;
  padding: 0;
  display: flex;
  flex-direction: column;
  align-items: center;
  gap: 10px;
  max-width: 90%;
  pointer-events: none;
}

.toast {
  background: rgba(0, 0, 0, 0.8);
  border-radius: 10px;
  box-shadow: 2px 2px 20px 1px #000;
  padding: 10px 20px;
  overflow-wrap: anywhere;
  &.error {
    border: 1px solid #ad0000;
  }
}
</style>
