/**
 * Per-person playback volume (#306): how loud each other person's voice
 * plays, for this viewer only. 0–200% (default 100%), 0 being a quick
 * per-person mute.
 *
 * Privacy: the table lives in this browser's localStorage and nowhere else.
 * It is never sent to the game server or to LiveKit (VoiceClient.setVolumes
 * only changes local playback gain), never put in the game's view, and
 * never shown to anyone but the viewer.
 *
 * It is kept per viewer account, then per target account (a speaker's
 * voice identity is their member id, which is their account id), so it
 * survives reloads and new games, and two accounts sharing a browser don't
 * inherit each other's choices. Signed out, the table is empty and nothing
 * is saved.
 */
import { computed, ref, type ComputedRef } from "vue";
import { getActivePinia } from "pinia";
import { useAccountStore } from "../../stores/account.ts";

export const VOLUME = { min: 0, max: 200, step: 5, default: 100 } as const;
export const VOLUMES_KEY = "townsquare.voiceVolumes";

/** Percentages by target account id: only those not at 100%. */
export type VolumeTable = Readonly<Record<string, number>>;

interface Stored {
  v: 1;
  by: Record<string, Record<string, number>>;
}

/** An integer percentage in 0..200; anything that isn't a number is 100. */
export function clampVolume(n: unknown): number {
  const x = typeof n === "number" ? n : Number(n);
  if (typeof n === "boolean" || n === null || n === "" || !Number.isFinite(x)) {
    return VOLUME.default;
  }
  return Math.round(Math.min(VOLUME.max, Math.max(VOLUME.min, x)));
}

function defaultStorage(): Storage | null {
  try {
    return typeof localStorage === "undefined" ? null : localStorage;
  } catch {
    return null;
  }
}

/** The saved tables, or an empty set for anything unreadable. Never throws. */
function load(storage: Storage | null): Stored {
  try {
    const raw = storage?.getItem(VOLUMES_KEY);
    const parsed: unknown = raw ? JSON.parse(raw) : null;
    if (
      parsed &&
      typeof parsed === "object" &&
      (parsed as Stored).v === 1 &&
      (parsed as Stored).by &&
      typeof (parsed as Stored).by === "object"
    ) {
      const by: Stored["by"] = {};
      for (const [viewer, table] of Object.entries((parsed as Stored).by)) {
        if (!table || typeof table !== "object") continue;
        const clean: Record<string, number> = {};
        for (const [target, value] of Object.entries(table)) {
          const percent = clampVolume(value);
          if (percent !== VOLUME.default) clean[target] = percent;
        }
        if (Object.keys(clean).length) by[viewer] = clean;
      }
      return { v: 1, by };
    }
  } catch {
    // corrupt or blocked: start over
  }
  return { v: 1, by: {} };
}

/** Save, never throwing (a full or blocked storage only loses the choice). */
function save(storage: Storage | null, data: Stored) {
  try {
    if (!Object.keys(data.by).length) storage?.removeItem(VOLUMES_KEY);
    else storage?.setItem(VOLUMES_KEY, JSON.stringify(data));
  } catch {
    // not remembered
  }
}

export interface VoiceVolumes {
  /** The signed-in viewer's table (targets not at 100%). */
  readonly volumes: ComputedRef<VolumeTable>;
  /** A target's volume in percent: 100 when unset. */
  volumeOf(target: string): number;
  /** Set a target's volume; 100 removes the entry. Signed out: ignored. */
  setVolume(target: string, percent: number): void;
  /** Mute (0) or restore the volume before muting (else 100). */
  toggleMute(target: string): void;
  /** Forget every volume of this viewer. */
  reset(): void;
}

/**
 * The volumes of whoever `viewer()` names (reactively), kept in `storage`.
 * The app's is `useVoiceVolumes()`; tests make their own.
 */
export function createVoiceVolumes(
  viewer: () => string | null,
  storage: () => Storage | null = defaultStorage,
): VoiceVolumes {
  const data = ref<Stored>(load(storage()));
  /** The volume before each mute, this page only (to unmute back to it). */
  const beforeMute = new Map<string, number>();

  // another tab changed them: follow
  if (typeof window !== "undefined") {
    window.addEventListener("storage", (e) => {
      if (e.key === VOLUMES_KEY || e.key === null) data.value = load(storage());
    });
  }

  const volumes = computed<VolumeTable>(() => {
    const id = viewer();
    return (id && data.value.by[id]) || {};
  });

  const volumeOf = (target: string) => volumes.value[target] ?? VOLUME.default;

  function setVolume(target: string, percent: number) {
    const id = viewer();
    if (!id || !target) return;
    // (another tab's changes are already here: the storage event)
    const next: Stored = { v: 1, by: { ...data.value.by } };
    const table = { ...(next.by[id] ?? {}) };
    const value = clampVolume(percent);
    if (value === VOLUME.default) delete table[target];
    else table[target] = value;
    if (Object.keys(table).length) next.by[id] = table;
    else delete next.by[id];
    save(storage(), next);
    data.value = next;
  }

  function toggleMute(target: string) {
    const current = volumeOf(target);
    if (current === 0) {
      setVolume(target, beforeMute.get(target) ?? VOLUME.default);
      beforeMute.delete(target);
    } else {
      beforeMute.set(target, current);
      setVolume(target, 0);
    }
  }

  function reset() {
    const id = viewer();
    if (!id) return;
    const next: Stored = { v: 1, by: { ...data.value.by } };
    delete next.by[id];
    save(storage(), next);
    data.value = next;
    beforeMute.clear();
  }

  return { volumes, volumeOf, setVolume, toggleMute, reset };
}

/** The signed-in account's id, when the app's stores are up. */
function signedInAccount(): string | null {
  const pinia = getActivePinia();
  return pinia ? useAccountStore(pinia).account?.id ?? null : null;
}

let app: VoiceVolumes | null = null;

/** The app's voice volumes, for the signed-in account. */
export function useVoiceVolumes(): VoiceVolumes {
  app ??= createVoiceVolumes(signedInAccount);
  return app;
}

/** Drop the app's instance, so the next use reads the active stores (tests). */
export function resetVoiceVolumes(): void {
  app = null;
}
