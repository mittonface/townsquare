/**
 * Guards for the keyboard shortcuts that act on the game from anywhere
 * (Enter: invite mode, Backspace: leave the private chat). They must never
 * steal a key from a field being typed in, a button being pressed, or a modal.
 */

const FIELDS = "input, textarea, select, [contenteditable]";
/** Elements Enter activates themselves (the keyup would act twice). */
const ACTIVATED_BY_ENTER = "button, a[href], summary, [role='button']";
/** Elements Space presses (a button, a checkbox): not a raised hand too. */
const ACTIVATED_BY_SPACE =
  "button, summary, [role='button'], [role='checkbox'], [role='tab']";

/** The keyboard event, as far as the guards look at it. */
export interface ShortcutEvent {
  key: string;
  ctrlKey?: boolean;
  metaKey?: boolean;
  altKey?: boolean;
  shiftKey?: boolean;
  target?: EventTarget | null;
}

const isElement = (t: EventTarget | null | undefined): t is Element =>
  !!t && typeof (t as Element).closest === "function";

/** Focus is in something you type in. */
export function isTyping(target: EventTarget | null | undefined): boolean {
  if (!isElement(target)) return false;
  const editable = target.closest("[contenteditable]");
  return (
    !!target.closest(FIELDS) &&
    editable?.getAttribute("contenteditable") !== "false"
  );
}

/**
 * Focus is on something Space presses itself (a button, or a `v-press`
 * control), so [Space] (raise your hand) leaves the key to it.
 */
export function pressesItself(target: EventTarget | null | undefined): boolean {
  return isElement(target) && !!target.closest(ACTIVATED_BY_SPACE);
}

/** A modal or in-app dialog is open (`modals` is the ui store's flags). */
export function isModalOpen(modals: Record<string, boolean>): boolean {
  return (
    Object.values(modals).some(Boolean) ||
    (typeof document !== "undefined" &&
      !!document.querySelector('[data-test="dialog"]'))
  );
}

/**
 * Whether Enter or Backspace should be left alone: with a modifier, while
 * typing, while a modal is open, and (Enter) on a button, which Enter presses.
 */
export function shortcutBlocked(
  event: ShortcutEvent,
  modals: Record<string, boolean>,
): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey || event.shiftKey) {
    return true;
  }
  if (isTyping(event.target) || isModalOpen(modals)) return true;
  return (
    event.key === "Enter" &&
    isElement(event.target) &&
    !!event.target.closest(ACTIVATED_BY_ENTER)
  );
}
