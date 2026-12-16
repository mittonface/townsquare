import { vi } from "vitest";
import { createStore } from "@/store/createStore";
import socket from "@/store/socket";
import { FakeWebSocket } from "./fakeWebSocket";

const open = [];

/** Close every session opened by connectedStore (stops its ping timer). */
export function disconnectAll() {
  while (open.length) open.pop().commit("session/setSessionId", "");
}

/**
 * A store with the real socket plugin wired to a FakeWebSocket.
 * Returns once the socket is open.
 */
export async function connectedStore({
  spectator = false,
  players = [],
  sessionId = "test",
} = {}) {
  FakeWebSocket.install();
  const store = createStore({ plugins: [socket] });
  players.forEach((name) => store.commit("players/add", name));
  store.commit("session/setSpectator", spectator);
  store.commit("session/setSessionId", sessionId);
  // connect() awaits crypto.subtle before opening the socket
  await vi.waitFor(() => {
    if (!FakeWebSocket.latest()) throw new Error("socket not created yet");
  });
  const ws = FakeWebSocket.latest();
  ws.open();
  open.push(store);
  return { store, ws };
}
