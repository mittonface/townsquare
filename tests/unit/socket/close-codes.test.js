import { describe, it, expect, vi, afterEach } from "vitest";
import { connectedStore, disconnectAll } from "../../helpers/liveSession";
import { FakeWebSocket } from "../../helpers/fakeWebSocket";

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
  disconnectAll();
});

// Close codes sent by the server (server/server.js CLOSE_CODES), see #36
describe("socket close codes", () => {
  it.each([
    [4003, "Too many messages"],
    [1001, "Server shutting down"],
    [1006, ""],
    [1009, ""],
  ])("reconnects after close code %s", async (code, reason) => {
    vi.stubGlobal("alert", vi.fn());
    const { store, ws } = await connectedStore({ players: ["Alice"] });
    vi.useFakeTimers();
    ws.onclose({ code, reason });
    expect(store.state.session.isReconnecting).toBe(true);
    vi.advanceTimersByTime(3000);
    expect(FakeWebSocket.latest()).not.toBe(ws);
    expect(store.state.session.sessionId).not.toBe("");
  });

  it.each([
    [4001, 'The channel "game" already has a host'],
    [4002, "Player secret failed to validate."],
  ])("stops and leaves the session on close code %s", async (code, reason) => {
    vi.stubGlobal("alert", vi.fn());
    const { store, ws } = await connectedStore({ players: ["Alice"] });
    vi.useFakeTimers();
    ws.onclose({ code, reason });
    vi.advanceTimersByTime(3000);
    expect(FakeWebSocket.latest()).toBe(ws);
    expect(store.state.session.sessionId).toBe("");
  });
});
