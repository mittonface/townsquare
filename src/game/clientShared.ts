/**
 * What the app's game clients share: frozen views, the notification sound,
 * and the placeholder client the app starts with before a live game is
 * hosted or joined (#166).
 */
import { shallowReadonly, shallowRef, type Ref } from "vue";
import {
  createGame,
  view as viewOf,
  type GameView,
  type MemberId,
} from "../../engine/index.ts";
import rolesNotifySound from "../assets/sounds/roles-notify.mp3";
import type { GameClient, SendResult } from "./client.ts";

export function deepFreeze<T>(value: T): T {
  if (value && typeof value === "object" && !Object.isFrozen(value)) {
    Object.freeze(value);
    for (const child of Object.values(value)) deepFreeze(child);
  }
  return value;
}

/** An empty game, seen by nobody in particular (as a spectator). */
export const emptyView = (): GameView => deepFreeze(viewOf(createGame(), null));

let notifyAudio: HTMLAudioElement | undefined;
/** Plays the role notification sound. */
export const playNotifySound = () => {
  try {
    notifyAudio ??= new Audio(rolesNotifySound);
    notifyAudio.currentTime = 0;
    notifyAudio.play().catch((err) => {
      console.warn("Couldn't play the notification sound", err);
    });
  } catch (err) {
    console.warn("Couldn't play the notification sound", err);
  }
};

const NOT_LIVE: SendResult = { ok: false, error: "not in a live game" };

/**
 * The client the app shows while no live game is open (the landing page):
 * an empty game that never changes, saves nothing and refuses commands.
 */
export class PlaceholderGameClient implements GameClient {
  readonly mode = "local" as const;
  readonly view: Readonly<Ref<GameView>> = shallowReadonly(
    shallowRef(emptyView()),
  );
  readonly me: Readonly<Ref<MemberId | null>> = shallowReadonly(
    shallowRef(null),
  );

  readonly send: GameClient["send"] = () => Promise.resolve(NOT_LIVE);

  dispose(): void {}
}
