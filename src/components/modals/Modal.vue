<template>
  <transition name="modal-fade">
    <div class="modal-backdrop" v-if="show" @click="close">
      <div
        ref="dialog"
        class="modal"
        :class="{ maximized: isMaximized }"
        role="dialog"
        aria-modal="true"
        :aria-labelledby="titleId || undefined"
        :aria-label="titleId ? undefined : label || undefined"
        tabindex="-1"
        @click.stop=""
        @keydown="trapTab"
      >
        <div class="top-right-buttons">
          <button
            type="button"
            class="top-right-button"
            :aria-label="isMaximized ? 'Restore' : 'Maximise'"
            :aria-pressed="isMaximized ? 'true' : 'false'"
            @click="isMaximized = !isMaximized"
          >
            <font-awesome-icon
              :icon="[
                'fas',
                isMaximized ? 'window-minimize' : 'window-maximize',
              ]"
            />
          </button>
          <button
            type="button"
            class="top-right-button"
            aria-label="Close"
            @click="close"
          >
            <font-awesome-icon icon="circle-xmark" />
          </button>
        </div>
        <div ref="slot" class="slot">
          <slot></slot>
        </div>
      </div>
    </div>
  </transition>
</template>

<script>
// Show and hide with the `show` prop rather than v-if on <Modal>: in Vue 3 a
// <transition> that is unmounted together with its content skips the leave
// animation, so the transition has to stay mounted.
//
// Accessibility (#169), as AppDialog does it: a modal dialog named by its
// first heading (or `label`), real buttons, focus moved in when it opens,
// Tab kept inside, and focus given back to where it was when it closes.
// Escape is the app's shortcut for closing modals (App.vue).

const FOCUSABLE =
  'button:not([disabled]), [href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

let nextId = 1;

export default {
  props: {
    show: {
      type: Boolean,
      default: true,
    },
    /** The dialog's accessible name when its content has no heading. */
    label: {
      type: String,
      default: "",
    },
  },
  emits: ["close"],
  data: function () {
    return {
      isMaximized: false,
      titleId: /** @type {string | null} */ (null),
      // an element, or SVG element, with focus()
      previousFocus: /** @type {HTMLElement | null} */ (null),
    };
  },
  watch: {
    show: {
      immediate: true,
      handler(show, was) {
        // open un-maximized each time, as when the modal was re-created
        if (!show) this.isMaximized = false;
        if (show && !was) this.opened();
        else if (!show && was) this.closed();
      },
    },
  },
  beforeUnmount() {
    if (this.show) this.closed();
  },
  methods: {
    close() {
      this.$emit("close");
    },
    opened() {
      this.previousFocus =
        typeof document === "undefined"
          ? null
          : /** @type {HTMLElement | null} */ (document.activeElement);
      this.$nextTick(() => {
        const slot = /** @type {HTMLElement | undefined} */ (this.$refs.slot);
        const heading = slot?.querySelector("h1, h2, h3, h4");
        if (heading) {
          heading.id ||= `modal-title-${nextId++}`;
          this.titleId = heading.id;
        } else {
          this.titleId = null;
        }
        // into the dialog, unless something in it already has focus
        const dialog = this.dialogElement();
        if (dialog && !dialog.contains(document.activeElement)) {
          dialog.focus();
        }
      });
    },
    closed() {
      const focus = this.previousFocus;
      this.previousFocus = null;
      if (focus?.focus && document.contains(focus)) focus.focus();
    },
    dialogElement() {
      return /** @type {HTMLElement | undefined} */ (this.$refs.dialog);
    },
    /** Tab and Shift+Tab cycle within the dialog. */
    trapTab(event) {
      if (event.key !== "Tab") return;
      const dialog = this.dialogElement();
      if (!dialog) return;
      const all = [
        .../** @type {NodeListOf<HTMLElement>} */ (
          dialog.querySelectorAll(FOCUSABLE)
        ),
      ];
      if (!all.length) return;
      const first = all[0];
      const last = all[all.length - 1];
      const active = document.activeElement;
      if (event.shiftKey && (active === first || active === dialog)) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    },
  },
};
</script>

<style lang="scss">
.modal-backdrop {
  position: fixed;
  top: 0;
  bottom: 0;
  left: 0;
  right: 0;
  background-color: rgba(0, 0, 0, 0.3);
  display: flex;
  justify-content: center;
  align-items: center;
  z-index: 100;
}

.modal {
  background: rgba(0, 0, 0, 0.8);
  padding: 10px 20px;
  border-radius: 10px;
  box-shadow: 2px 2px 20px 1px #000;
  display: flex;
  flex-direction: column;
  max-height: 80%;
  max-width: 80%;

  @media (orientation: portrait) {
    max-width: 90%;
    max-height: 100%;
  }

  .vote-history &,
  .night-reference &,
  .characters &,
  .account & {
    overflow-y: auto;
  }

  .role & {
    max-height: 100%;
  }

  .roles &,
  .characters & {
    max-height: 100%;
    max-width: 60%;

    @media (orientation: portrait) {
      max-width: 90%;
    }
  }

  ul {
    list-style-type: none;
    margin: 0;
    padding: 0;
    display: flex;
    flex-wrap: wrap;
    align-content: center;
    align-items: center;
    justify-content: center;
    line-height: 100%;
  }

  > .top-right-buttons {
    position: absolute;
    z-index: 100;
    top: 15px;
    right: 20px;
    > .top-right-button {
      cursor: pointer;
      width: 28px;
      padding: 0;
      border: 0;
      background: none;
      color: inherit;
      font: inherit;
      &:hover,
      &:focus-visible {
        color: red;
      }
      > svg {
        width: 100%;
      }
    }

    @media (orientation: portrait) {
      top: 15px;
      right: 5px;
      > .top-right-button {
        width: 25px;
        height: 15px;
      }
    }
  }

  > .slot {
    max-height: 100%;
    position: initial;

    @media (orientation: portrait) {
      ul.heading {
        grid-template-columns: min-content 1fr;
        justify-items: left;
      }
      h3 {
        text-align: left;
        text-wrap: wrap;
        padding-bottom: 5px;
        padding-right: 25px;
        font-size: 16px;
        line-height: 15px;
      }
    }
  }
}

.maximized {
  background: rgba(0, 0, 0, 0.95);
  padding: 0;
  border-radius: 0;
  height: 100%;
  width: 100%;
  max-width: 100%;
  max-height: 100%;
  display: flex;
  align-content: center;
  justify-content: center;
  .roles &,
  .characters & {
    max-width: 100%;
    padding: 10px;
  }
  .role &,
  .roles & {
    overflow-y: auto;
    overflow-x: hidden;
  }
}

.modal-fade-enter-from,
.modal-fade-leave-active {
  opacity: 0;
}

.modal-fade-enter-active,
.modal-fade-leave-active {
  transition: opacity 0.2s ease;
}
</style>
