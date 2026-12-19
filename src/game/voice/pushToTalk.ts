/**
 * The push-to-talk key (#303): while push to talk is on, holding the
 * keymap's "Mute Mic / Push-to-Talk" key (a `hold` action, [.] unless
 * rebound) sends the microphone, and letting go stops it. With an open mic
 * the same key toggles mute on keyup like any other shortcut
 * (src/components/menu/shortcuts.ts); this leaves it alone then.
 *
 * The listeners are on `window`, so a key pressed with focus on the page's
 * body still counts, and a release is never missed:
 * - a press goes through the shortcuts' guard (typing, a modal, a
 *   modifier) and `blocked`; a release never does, so nothing can keep
 *   the microphone open;
 * - a release matches the press's `code` as well as the key, so Shift
 *   turning [.] into [>] mid-hold still releases;
 * - the window losing focus, being hidden or left, or a context menu
 *   opening, releases at once, with no release tail.
 */
import { normalizeKey } from "../../utils/keymap.ts";
import type { Voice } from "./index.ts";

export interface PushToTalkBinding {
  voice: Pick<Voice, "pushToTalk" | "setTalking" | "state" | "available">;
  /** The push-to-talk key now, normalized (keymap.keyFor("mute")). */
  key: () => string | null;
  /** A press to ignore (the landing page, a modal, typing…). */
  blocked: (event: KeyboardEvent) => boolean;
  target?: Window;
}

/** Listen for the push-to-talk key; returns a function that stops. */
export function bindPushToTalk({
  voice,
  key,
  blocked,
  target = window,
}: PushToTalkBinding): () => void {
  /** The held key's `code`, while held. */
  let heldCode: string | null = null;

  const canTalk = () =>
    voice.available.value &&
    voice.pushToTalk.value &&
    voice.state.value.canPublish &&
    !voice.state.value.deafened;

  const isKey = (event: KeyboardEvent) => {
    const k = key();
    return k !== null && normalizeKey(event.key) === k;
  };

  const onKeydown = (event: KeyboardEvent) => {
    if (heldCode !== null) {
      // the key repeating while held: keep it from typing or scrolling
      if (event.code === heldCode || isKey(event)) event.preventDefault();
      return;
    }
    if (event.repeat || !isKey(event) || !voice.pushToTalk.value) return;
    if (blocked(event) || !canTalk()) return;
    heldCode = event.code || event.key;
    event.preventDefault();
    void voice.setTalking(true);
  };

  const onKeyup = (event: KeyboardEvent) => {
    if (heldCode === null) return;
    if ((event.code || event.key) !== heldCode && !isKey(event)) return;
    heldCode = null;
    void voice.setTalking(false);
  };

  /** Let go at once: the key-up may never come. */
  const releaseNow = () => {
    heldCode = null;
    if (voice.pushToTalk.value)
      void voice.setTalking(false, { immediate: true });
  };
  /**
   * A context menu opening may swallow the key-up; the hold-to-talk
   * buttons cancel their own long-press menu, which isn't one.
   */
  const onContextMenu = (event: Event) => {
    if (!event.defaultPrevented) releaseNow();
  };
  const onVisibility = () => {
    if (target.document.visibilityState === "hidden") releaseNow();
  };

  target.addEventListener("keydown", onKeydown);
  target.addEventListener("keyup", onKeyup);
  target.addEventListener("blur", releaseNow);
  target.addEventListener("pagehide", releaseNow);
  target.addEventListener("contextmenu", onContextMenu);
  target.document.addEventListener("visibilitychange", onVisibility);
  return () => {
    target.removeEventListener("keydown", onKeydown);
    target.removeEventListener("keyup", onKeyup);
    target.removeEventListener("blur", releaseNow);
    target.removeEventListener("pagehide", releaseNow);
    target.removeEventListener("contextmenu", onContextMenu);
    target.document.removeEventListener("visibilitychange", onVisibility);
    releaseNow();
  };
}
