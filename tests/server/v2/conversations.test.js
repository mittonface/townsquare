// Conversations over the wire: the conversationsChanged effect (everyone's
// location, spectators included) is for the server's voice layer and never
// reaches a client, and players never learn a spectator is listening.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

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
  // anything sent after the last view
  await Promise.all([st, a, b, spec].map((c) => c.settled()));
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

  it("a spectator promoted while listening is shown there; neither server-only effect is sent", async () => {
    const { st, a, spec } = game;
    const asked = await st.must({
      type: "requestPromotion",
      member: spec.member.id,
    });
    const v = await spec.viewAt(asked.version);
    const promoted = await spec.must({
      type: "respondToPromotion",
      request: v.requests[0].id,
      accept: true,
    });
    const seen = await a.viewAt(promoted.version);
    expect(seen.conversations.byId[conversation].members).toContain(
      spec.member.id,
    );
    await Promise.all([st, a, game.b, spec].map((c) => c.settled()));
    for (const client of [st, a, game.b, spec]) {
      for (const frame of client.raw) {
        const message = JSON.parse(frame);
        if (message.t !== "effect") continue;
        expect(message.effect.type).not.toBe("conversationsChanged");
        expect(message.effect.type).not.toBe("storytellerChanged");
      }
    }
  });
});
