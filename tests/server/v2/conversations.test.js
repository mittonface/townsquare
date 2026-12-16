// Conversations over the wire: the conversationsChanged effect (everyone's
// location, spectators included) is for the server's voice layer and never
// reaches a client, and players never learn a spectator is listening.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { delay, seatedGame, startV2Server } from "./helpers";

let srv;
let game;
let conversation;

beforeAll(async () => {
  srv = await startV2Server();
  game = await seatedGame(srv, "talk");
  const { st, a, b, spec } = game;
  let view = await a.must({ type: "startConversation", with: [b.member.id] });
  [conversation] = Object.keys(view.conversations.byId);
  view = await b.viewAt(view.version);
  const [invite] = view.conversations.invites;
  await b.must({ type: "respondToInvite", invite: invite.id, accept: true });
  await spec.must({ type: "enterConversation", conversation });
  const last = await st.must({ type: "enterConversation", conversation });
  await Promise.all([st, a, b, spec].map((c) => c.viewAt(last.version)));
  await delay(100); // anything sent after the last view
});
afterAll(() => srv.stop());

const wire = (client) => client.raw.join("\n");

describe("conversations over the wire", () => {
  it("never sends the conversationsChanged effect to anyone", () => {
    for (const client of Object.values(game).filter((c) => c?.raw)) {
      expect(wire(client)).not.toContain("conversationsChanged");
      for (const frame of client.raw) {
        const message = JSON.parse(frame);
        if (message.t === "effect") {
          expect(message.effect.type).not.toBe("conversationsChanged");
        }
      }
    }
  });

  it("shows players who is talking, but never the spectator", () => {
    const { st, a, b, spec } = game;
    for (const player of [a, b]) {
      expect(player.view.conversations.byId[conversation].members).toEqual([
        a.member.id,
        b.member.id,
        st.member.id,
      ]);
      expect(player.view.spectatorLocations).toEqual({});
      expect(wire(player)).not.toContain(spec.member.id);
    }
  });

  it("shows the storyteller where the spectator is", () => {
    const { st, spec } = game;
    expect(st.view.spectatorLocations).toEqual({
      [spec.member.id]: conversation,
    });
    expect(spec.view.spectatorLocations).toEqual({
      [spec.member.id]: conversation,
    });
  });

  it("refuses a player starting a conversation at night", async () => {
    const { st, a, b } = game;
    const night = await st.must({ type: "setPhase", time: "night" });
    // the storyteller was there, so the conversation goes on
    expect(night.conversations.byId[conversation]).toBeDefined();
    const result = await a.command({
      type: "startConversation",
      with: [b.member.id],
    });
    expect(result).toMatchObject({ ok: false });
  });
});
