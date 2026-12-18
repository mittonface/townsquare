/**
 * The storytellers' countdown timer (#245), as the app shows it. The engine
 * stores when it ends on the server's clock (`public.timer.endsAt`); each
 * client adds its offset to that clock (the session's `clockOffset`, from
 * the pongs), so everyone, late joiners included, sees the same time left.
 */
import type { Timer } from "../../engine/index.ts";

/** How long "Time's up" stays on screen after the timer reaches zero. */
export const TIMES_UP_SHOWN_MS = 10_000;

/** The presets the storyteller's timer dialog offers, in seconds. */
export const TIMER_PRESETS = [30, 60, 120, 180, 300, 600] as const;

/** The longest timer the engine accepts (engine/slices/phase.ts), in seconds. */
export const MAX_TIMER_SECONDS = 60 * 60;

export type TimerStatus =
  | { kind: "none" }
  | { kind: "running"; remainingMs: number }
  | { kind: "up" };

/**
 * What to show for `timer` at `serverNow` (the server's clock): nothing,
 * the time left, or "Time's up" for a short while after it ends.
 */
export function timerStatus(
  timer: Timer | null | undefined,
  serverNow: number,
): TimerStatus {
  if (!timer) return { kind: "none" };
  const remainingMs = timer.endsAt - serverNow;
  if (remainingMs > 0) return { kind: "running", remainingMs };
  if (remainingMs > -TIMES_UP_SHOWN_MS) return { kind: "up" };
  return { kind: "none" };
}

/** `m:ss` for the time left, rounded up: 1 ms left still shows 0:01. */
export function formatCountdown(remainingMs: number): string {
  const total = Math.max(0, Math.ceil(remainingMs / 1000));
  const minutes = Math.floor(total / 60);
  const seconds = total % 60;
  return `${minutes}:${String(seconds).padStart(2, "0")}`;
}

/** A preset's label: "30s", "1 min", "10 min". */
export function presetLabel(seconds: number): string {
  return seconds < 60 ? `${seconds}s` : `${seconds / 60} min`;
}

/**
 * A duration typed as minutes and seconds, in ms, or null when it isn't one
 * the engine accepts (1 second to an hour, whole seconds).
 */
export function durationFromInput(
  minutes: number | string,
  seconds: number | string,
): number | null {
  const m = Number(minutes === "" ? 0 : minutes);
  const s = Number(seconds === "" ? 0 : seconds);
  if (!Number.isInteger(m) || !Number.isInteger(s) || m < 0 || s < 0) {
    return null;
  }
  const total = m * 60 + s;
  if (total < 1 || total > MAX_TIMER_SECONDS) return null;
  return total * 1000;
}

let audio: AudioContext | null = null;

/**
 * A short three-note bell for "time's up", made with Web Audio (no sound
 * file to download). Returns whether it could play: never throws, since a
 * browser without audio, or one blocking it, only loses the sound.
 */
export function playTimesUpSound(): boolean {
  try {
    const Context =
      globalThis.AudioContext ??
      (globalThis as unknown as { webkitAudioContext?: typeof AudioContext })
        .webkitAudioContext;
    if (!Context) return false;
    audio ??= new Context();
    if (audio.state === "suspended") void audio.resume().catch(() => {});
    const start = audio.currentTime + 0.05;
    [880, 660, 880].forEach((frequency, i) => {
      const at = start + i * 0.35;
      const osc = audio!.createOscillator();
      const gain = audio!.createGain();
      osc.type = "triangle";
      osc.frequency.value = frequency;
      gain.gain.setValueAtTime(0.0001, at);
      gain.gain.exponentialRampToValueAtTime(0.3, at + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, at + 0.6);
      osc.connect(gain).connect(audio!.destination);
      osc.start(at);
      osc.stop(at + 0.65);
    });
    return true;
  } catch (err) {
    console.warn("Couldn't play the timer sound", err);
    return false;
  }
}
