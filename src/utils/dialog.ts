// In-app replacement for the browser's blocking alert / confirm / prompt.
//
// Every call returns a promise and queues a dialog that <AppDialog> (mounted
// once in App.vue) renders. Toasts are non-blocking notices that disappear on
// their own. Usable from components (`this.$dialog.confirm(...)`) and from
// plain modules (`import { dialog } from "@/utils/dialog"`).
import { reactive, type App } from "vue";

/** A field of a `form` dialog. */
export interface DialogField {
  name: string;
  label: string;
  type?: string;
  autocomplete?: string;
  /** the value (trimmed, ignoring case) the field must have before OK */
  expect?: string;
}

/** What a settled dialog resolves with, before each kind narrows it. */
export type DialogValue = string | boolean | Record<string, string> | null;

/** A dialog waiting in the queue; the first one is on screen. */
export type QueuedDialog = {
  id: number;
  resolve: (value: DialogValue) => void;
} & (
  | { type: "alert"; message: string }
  | { type: "confirm"; message: string }
  | { type: "prompt"; message: string; defaultValue: string }
  | {
      type: "form";
      message: string;
      fields: (DialogField & { type: string })[];
      okLabel: string;
      danger: boolean;
    }
);

type DialogOptions = QueuedDialog extends infer D
  ? D extends QueuedDialog
    ? Omit<D, "id" | "resolve">
    : never
  : never;

export interface Toast {
  id: number;
  message: string;
  type: "info" | "error";
}

export const TOAST_DURATION = 5000;

export const state = reactive({
  // dialogs waiting to be shown; the first one is on screen
  queue: [] as QueuedDialog[],
  toasts: [] as Toast[],
});

let nextId = 1;

function open(options: DialogOptions): Promise<DialogValue> {
  return new Promise((resolve) => {
    state.queue.push({ id: nextId++, ...options, resolve } as QueuedDialog);
  });
}

/**
 * Close the dialog on screen with `value`, and show the next queued one.
 * Called by the dialog component.
 */
export function settle(value: DialogValue): void {
  const current = state.queue.shift();
  if (current) current.resolve(value);
}

/** Show a message. Resolves when it is dismissed. */
export function alert(message: string): Promise<void> {
  return open({ type: "alert", message }).then(() => undefined);
}

/** Ask a yes/no question. Resolves to true (OK) or false (Cancel). */
export function confirm(message: string): Promise<boolean> {
  return open({ type: "confirm", message }).then((value) => value === true);
}

/**
 * Ask for text. Resolves to the entered string (possibly empty) on OK,
 * or null on Cancel, like window.prompt.
 */
export function prompt(
  message: string,
  defaultValue: unknown = "",
): Promise<string | null> {
  return open({
    type: "prompt",
    message,
    defaultValue: defaultValue == null ? "" : String(defaultValue),
  }).then((value) => (typeof value === "string" ? value : null));
}

/**
 * Ask for several values at once, e.g. a strong confirmation. `fields` is a
 * list of `{ name, label, type = "text", autocomplete, expect }`: every field
 * must be filled in, and a field with `expect` must match it (trimmed,
 * ignoring case) before OK can be pressed. `ok` is the OK button's label and
 * `danger` styles it as destructive. Resolves to `{ [name]: value }` on OK,
 * or null on Cancel.
 */
export function form(
  message: string,
  fields: DialogField[],
  { ok = "OK", danger = false }: { ok?: string; danger?: boolean } = {},
): Promise<Record<string, string> | null> {
  return open({
    type: "form",
    message,
    fields: fields.map((f) => ({ type: "text", ...f })),
    okLabel: ok,
    danger,
  }).then((value) => (value && typeof value === "object" ? value : null));
}

/**
 * Show a non-blocking notice that disappears after `duration` ms.
 * `type` is "info" or "error". Returns a function that removes it early.
 */
export function toast(
  message: string,
  {
    type = "info",
    duration = TOAST_DURATION,
  }: { type?: Toast["type"]; duration?: number } = {},
): () => void {
  const item: Toast = { id: nextId++, message, type };
  state.toasts.push(item);
  const dismiss = () => {
    const index = state.toasts.indexOf(item);
    if (index >= 0) state.toasts.splice(index, 1);
  };
  if (duration > 0) setTimeout(dismiss, duration);
  return dismiss;
}

/** Drop every dialog and toast (cancelling open dialogs). For tests. */
export function reset(): void {
  while (state.queue.length) settle(null);
  state.toasts.splice(0);
}

export const dialog = { alert, confirm, prompt, form, toast };

export type Dialog = typeof dialog;

declare module "vue" {
  interface ComponentCustomProperties {
    $dialog: Dialog;
  }
}

/** Vue plugin: adds `this.$dialog` to every component. */
export default {
  install(app: App) {
    app.config.globalProperties.$dialog = dialog;
  },
};
