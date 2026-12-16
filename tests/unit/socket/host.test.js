import { describe, it, expect, afterEach, vi } from "vitest";
import { connectedStore } from "../../helpers/liveSession";

afterEach(() => {
  vi.unstubAllGlobals();
});

// Players ping the host as soon as their socket opens, before claiming a seat.
// The server replaces the "latency" placeholder with a number.
const join = (ws, playerId, seat) => {
  ws.receive("ping", [playerId, 50]);
  ws.receive("claim", [seat, playerId]);
};

describe("live session as host", () => {
  it("sends the game state when the socket opens", async () => {
    const { ws } = await connectedStore({ players: ["Alice", "Bob"] });
    const [gs] = ws.sentCommands("gs");
    expect(gs.gamestate.map((p) => p.name)).toEqual(["Alice", "Bob"]);
  });

  it("seats a player who claims an empty seat", async () => {
    const { store, ws } = await connectedStore({ players: ["Alice", "Bob"] });
    join(ws, "p1", 1);
    const bob = store.state.players.players[1];
    expect(bob.id).toBe("p1");
    expect(bob.connected).toBe(true);
  });

  it("counts one connected player after a seat claim (#8)", async () => {
    const { store, ws } = await connectedStore({ players: ["Alice", "Bob"] });
    join(ws, "p1", 1);
    expect(store.state.session.playerCount).toBe(1);
  });

  it("marks a seat disconnected when its player leaves (#9)", async () => {
    const { store, ws } = await connectedStore({ players: ["Alice", "Bob"] });
    join(ws, "p1", 1);
    ws.receive("bye", "p1");
    const bob = store.state.players.players[1];
    expect(bob.id).toBe("");
    expect(bob.connected).toBe(false);
    expect(store.state.session.playerCount).toBe(0);
  });
});
