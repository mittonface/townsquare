import { vi } from "vitest";

/**
 * Minimal stand-in for the browser WebSocket used by src/store/socket.js.
 * Tests drive it with `open()`, `receive(command, params)` and inspect `sent`.
 */
export class FakeWebSocket {
  constructor(url) {
    this.url = url;
    this.readyState = 0;
    this.sent = [];
    this.listeners = { message: [] };
    FakeWebSocket.instances.push(this);
  }

  addEventListener(type, fn) {
    if (!this.listeners[type]) this.listeners[type] = [];
    this.listeners[type].push(fn);
  }

  send(data) {
    this.sent.push(JSON.parse(data));
  }

  close(code = 1000, reason = "") {
    this.readyState = 3;
    this.onclose?.({ code, reason });
  }

  // test controls
  open() {
    this.readyState = 1;
    this.onopen?.();
  }

  receive(command, params) {
    const data = JSON.stringify([command, params]);
    this.listeners.message.forEach((fn) => fn({ data }));
  }

  sentCommands(command) {
    return this.sent.filter(([c]) => c === command).map(([, p]) => p);
  }

  static latest() {
    return FakeWebSocket.instances.at(-1);
  }

  static install() {
    FakeWebSocket.instances = [];
    vi.stubGlobal("WebSocket", FakeWebSocket);
  }
}

FakeWebSocket.instances = [];
