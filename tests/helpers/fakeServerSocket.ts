/**
 * A fake /v2 socket for RemoteGameClient unit tests: tests drive the server
 * side with `open()`, `receive(message)` and `drop(code)`, and read what the
 * client sent from `sent`.
 */
import type { ServerMessage } from "../../engine/protocol.ts";
import type { SocketLike } from "../../src/game/remoteClient.ts";

export class FakeSocket implements SocketLike {
  readyState = 0;
  sent: Record<string, unknown>[] = [];
  closedWith: { code?: number; reason?: string } | null = null;
  onopen: SocketLike["onopen"] = null;
  onmessage: SocketLike["onmessage"] = null;
  onclose: SocketLike["onclose"] = null;
  onerror: SocketLike["onerror"] = null;

  readonly url: string;

  constructor(url: string) {
    this.url = url;
  }

  send(data: string) {
    if (this.readyState !== 1) throw new Error("not open");
    this.sent.push(JSON.parse(data));
  }

  close(code?: number, reason?: string) {
    this.closedWith = { code, reason };
    this.readyState = 3;
  }

  // ---- server side
  open() {
    this.readyState = 1;
    this.onopen?.({});
  }

  receive(message: ServerMessage | string) {
    const data =
      typeof message === "string" ? message : JSON.stringify(message);
    this.onmessage?.({ data });
  }

  drop(code = 1006, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  /** Messages the client sent with type `t`. */
  sentOf(t: string) {
    return this.sent.filter((m) => m.t === t);
  }
}

/** A socket factory that records every socket it opens. */
export function fakeSockets() {
  const sockets: FakeSocket[] = [];
  return {
    sockets,
    createSocket: (url: string) => {
      const socket = new FakeSocket(url);
      sockets.push(socket);
      return socket;
    },
    get latest() {
      return sockets.at(-1)!;
    },
  };
}
