/**
 * The client the app provides to components. It forwards to whichever client
 * is active (a live game, or the placeholder while none is open), so
 * components inject it once and keep working when a session is hosted,
 * joined or left.
 */
import { computed, shallowRef, type Ref } from "vue";
import type { Command, GameView, MemberId } from "../../engine/index.ts";
import type { GameClient, SendResult } from "./client.ts";

export class SwitchableGameClient implements GameClient {
  readonly view: Readonly<Ref<GameView>>;
  readonly me: Readonly<Ref<MemberId | null>>;
  readonly #active;

  constructor(initial: GameClient) {
    this.#active = shallowRef<GameClient>(initial);
    this.view = computed(() => this.#active.value.view.value);
    this.me = computed(() => this.#active.value.me.value);
  }

  /** Follows the active client (reactive). */
  get mode(): "local" | "remote" {
    return this.#active.value.mode;
  }

  /** The client commands currently go to. */
  get active(): GameClient {
    return this.#active.value;
  }

  /** Make `client` the active one. The previous one is not disposed. */
  switchTo(client: GameClient): void {
    this.#active.value = client;
  }

  send(command: Command): Promise<SendResult> {
    return this.#active.value.send(command);
  }

  /** Disposes the active client. */
  dispose(): void {
    this.#active.value.dispose();
  }
}
