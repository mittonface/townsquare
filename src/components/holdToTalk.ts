/**
 * A hold-to-talk button (#303): the mic toggle at the top right while push
 * to talk is on (VoiceToggles.vue), and the large floating button on
 * phones and touch screens (PushToTalkButton.vue). Pressing it (mouse,
 * touch or pen, or Space / Enter while focused) sends the microphone, and
 * letting go stops it, with the usual release tail. A pointer that leaves
 * the button keeps talking (pointer capture) until it is lifted or the
 * browser cancels it.
 */
import { useVoice } from "../game/voice/index.ts";
import { keyLabel } from "../utils/keymap.ts";

const HOLD_KEYS = [" ", "Spacebar", "Enter"];

export function useHoldToTalk() {
  const voice = useVoice();
  /** Held by a pointer (its id) or a key ("key"), or not. */
  let holder: number | "key" | null = null;

  const press = (by: number | "key") => {
    holder = by;
    void voice.setTalking(true);
  };
  const release = (by: number | "key") => {
    if (holder !== by) return;
    holder = null;
    void voice.setTalking(false);
  };

  return {
    onPointerdown(event: PointerEvent) {
      if (event.button !== 0) return;
      event.preventDefault();
      const el = event.currentTarget as Element | null;
      try {
        el?.setPointerCapture?.(event.pointerId);
      } catch {
        // an old browser, or a pointer already gone: pointerup still comes
      }
      press(event.pointerId);
    },
    /** pointerup, pointercancel and lostpointercapture. */
    onPointerEnd(event: PointerEvent) {
      release(event.pointerId);
    },
    onKeydown(event: KeyboardEvent) {
      if (!HOLD_KEYS.includes(event.key)) return;
      // no click, no scrolling, and no repeats
      event.preventDefault();
      if (event.repeat) return;
      press("key");
    },
    onKeyup(event: KeyboardEvent) {
      if (!HOLD_KEYS.includes(event.key)) return;
      event.preventDefault();
      release("key");
    },
    /** Focus went elsewhere: a held key's release won't come here. */
    onBlur() {
      release("key");
    },
  };
}

/** "Hold . (or this button) to talk", for the push-to-talk key `key`. */
export function pushToTalkLabel(key: string | null): string {
  return key
    ? `Hold ${keyLabel(key)} (or this button) to talk`
    : "Hold this button to talk";
}
