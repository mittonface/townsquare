/**
 * The page's one AudioContext for remote voices (#306). LiveKit plays every
 * remote microphone through it (the room's `webAudioMix`), each through its
 * own gain node, which is what lets a person's volume go up to 200%
 * (an element's `volume` stops at 1, and iOS ignores it).
 *
 * It is ours, not the room's: LiveKit leaves a context it was handed open
 * on disconnect, so every rejoin (a new Room) reuses it and it stays
 * unlocked. Browsers start a context suspended until a user gesture, and
 * suspend it again at times (iOS when the page goes to the background, or a
 * call interrupts it); LiveKit resumes it on connect, on `startAudio()` and
 * when an iOS page becomes visible again, and we also resume it on any
 * click, tap or key press while it isn't running, so a room created by a
 * retry timer never stays silent for want of a gesture.
 */

let context: AudioContext | null | undefined;

/** Gestures that browsers accept for starting audio (iOS wants an end). */
const GESTURES = ["pointerup", "touchend", "click", "keydown"] as const;

type AudioContextCtor = new (options?: AudioContextOptions) => AudioContext;

/**
 * The shared context, created on first use (after the gesture that joins
 * voice); null where web audio is missing, and voice then plays through
 * the elements, at most 100%.
 */
export function sharedAudioContext(): AudioContext | null {
  if (context !== undefined) return context;
  context = null;
  if (typeof window === "undefined") return null;
  const Ctor: AudioContextCtor | undefined =
    window.AudioContext ??
    (window as unknown as { webkitAudioContext?: AudioContextCtor })
      .webkitAudioContext;
  if (!Ctor) return null;
  try {
    context = new Ctor({ latencyHint: "interactive" });
  } catch (e) {
    console.warn("No web audio", e);
    return null;
  }
  const ctx = context;
  const resume = () => {
    if (ctx.state !== "running" && ctx.state !== "closed") {
      void ctx.resume().catch(() => {});
    }
  };
  for (const e of GESTURES) {
    window.addEventListener(e, resume, { capture: true, passive: true });
  }
  return ctx;
}

/** The shared context exists (remote audio plays through web audio). */
export function hasSharedAudioContext(): boolean {
  return !!context;
}
