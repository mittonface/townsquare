// In-app replacement for the browser's blocking alert / confirm / prompt.
//
// Every call returns a promise and queues a dialog that <AppDialog> (mounted
// once in App.vue) renders. Toasts are non-blocking notices that disappear on
// their own. Usable from components (`this.$dialog.confirm(...)`) and from
// plain modules (`import { dialog } from "@/utils/dialog"`).
import { reactive } from "vue";

export const TOAST_DURATION = 5000;

export const state = reactive({
  // dialogs waiting to be shown; the first one is on screen
  queue: [],
  toasts: [],
});

let nextId = 1;

function open(options) {
  return new Promise((resolve) => {
    state.queue.push({ id: nextId++, ...options, resolve });
  });
}

/**
 * Close the dialog on screen with `value`, and show the next queued one.
 * Called by the dialog component.
 */
export function settle(value) {
  const current = state.queue.shift();
  if (current) current.resolve(value);
}

/** Show a message. Resolves when it is dismissed. */
export function alert(message) {
  return open({ type: "alert", message }).then(() => undefined);
}

/** Ask a yes/no question. Resolves to true (OK) or false (Cancel). */
export function confirm(message) {
  return open({ type: "confirm", message }).then((value) => value === true);
}

/**
 * Ask for text. Resolves to the entered string (possibly empty) on OK,
 * or null on Cancel, like window.prompt.
 */
export function prompt(message, defaultValue = "") {
  return open({
    type: "prompt",
    message,
    defaultValue: defaultValue == null ? "" : String(defaultValue),
  }).then((value) => (typeof value === "string" ? value : null));
}

/**
 * Show a non-blocking notice that disappears after `duration` ms.
 * `type` is "info" or "error". Returns a function that removes it early.
 */
export function toast(
  message,
  { type = "info", duration = TOAST_DURATION } = {},
) {
  const item = { id: nextId++, message, type };
  state.toasts.push(item);
  const dismiss = () => {
    const index = state.toasts.indexOf(item);
    if (index >= 0) state.toasts.splice(index, 1);
  };
  if (duration > 0) setTimeout(dismiss, duration);
  return dismiss;
}

/** Drop every dialog and toast (cancelling open dialogs). For tests. */
export function reset() {
  while (state.queue.length) settle(null);
  state.toasts.splice(0);
}

export const dialog = { alert, confirm, prompt, toast };

/** Vue plugin: adds `this.$dialog` to every component. */
export default {
  install(app) {
    app.config.globalProperties.$dialog = dialog;
  },
};
