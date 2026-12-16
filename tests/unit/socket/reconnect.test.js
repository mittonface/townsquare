import { describe, it, expect, vi, afterEach } from "vitest";
import { createStore } from "@/store/createStore";
import socket from "@/store/socket";
import { connectedStore, disconnectAll } from "../../helpers/liveSession";
import { FakeWebSocket } from "../../helpers/fakeWebSocket";

afterEach(() => {
  vi.useRealTimers();
  disconnectAll();
});

const seated = (store) =>
  store.state.players.players.map((p) => [p.id, p.connected]);

const seatTwoPlayers = (ws) => {
  ws.receive("ping", ["p1", 50]);
  ws.receive("claim", [0, "p1"]);
  ws.receive("ping", ["p2", 50]);
  ws.receive("claim", [1, "p2"]);
};

describe("storyteller reconnects (#49)", () => {
  it("keeps seat claims after a dropped connection reconnects", async () => {
    const { store, ws } = await connectedStore({ players: ["Alice", "Bob"] });
    seatTwoPlayers(ws);
    vi.useFakeTimers();
    ws.onclose({ code: 1006, reason: "" }); // abnormal close, not a clean one
    vi.advanceTimersByTime(3000); // client reconnect timer
    const ws2 = FakeWebSocket.latest();
    expect(ws2).not.toBe(ws);
    expect(seated(store)).toEqual([
      ["p1", true],
      ["p2", true],
    ]);
    ws2.open();
    const [gs] = ws2.sentCommands("gs");
    expect(gs.gamestate.map((p) => p.id)).toEqual(["p1", "p2"]);
  });

  it("keeps seat claims when the storyteller's page reloads mid-session", async () => {
    FakeWebSocket.install();
    // a store restored from localStorage: seats claimed, session still active
    const store = createStore();
    store.commit("players/set", [
      { name: "Alice", id: "p1", connected: true, role: {}, reminders: [] },
      { name: "Bob", id: "p2", connected: true, role: {}, reminders: [] },
    ]);
    store.commit("session/setSpectator", false);
    store.commit("session/setSessionId", "game");
    socket(store); // plugin starts and resumes the session
    await vi.waitFor(() => {
      if (!FakeWebSocket.latest()) throw new Error("not connected yet");
    });
    expect(store.state.players.players.map((p) => p.id)).toEqual(["p1", "p2"]);
    FakeWebSocket.latest().close();
  });

  it("still clears seat claims when hosting a brand new session", async () => {
    const { store, ws } = await connectedStore({ players: ["Alice", "Bob"] });
    seatTwoPlayers(ws);
    store.commit("session/setSessionId", "");
    store.commit("session/setSessionId", "another");
    expect(seated(store)).toEqual([
      ["", false],
      ["", false],
    ]);
  });
});
