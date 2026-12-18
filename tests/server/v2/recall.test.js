// Recall to Town Square (#244) over the wire: everyone away from the square
// hears it (their own `notify`, nobody else's), nobody moves, and a player in
// the square learns nothing, not even that a recall happened: at night that
// would tell them someone is in a chat with the storyteller.
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { seatedGame, startV2Server } from "./helpers";

let srv;
let game;

beforeAll(async () => {
  srv = await startV2Server();
  game = await seatedGame(srv, "recall");
  const { st, a, b, spec } = game;
  // night: the storyteller talks with Alice, the spectator listens in; Bob
  // is in the town square
  await st.must({ type: "setPhase", time: "night" });
  const started = await st.must({
    type: "startConversation",
    with: [a.member.id],
  });
  const [conversation] = Object.keys(started.conversations.byId);
  const invited = await a.viewWhere((v) => v.conversations.invites.length);
  await a.must({
    type: "respondToInvite",
    invite: invited.conversations.invites[0].id,
    accept: true,
  });
  const last = await spec.must({ type: "enterConversation", conversation });
  await Promise.all([st, a, b, spec].map((c) => c.viewAt(last.version)));
  await Promise.all([st, a, b, spec].map((c) => c.settled()));
});
afterAll(() => srv.stop());

/** Everything but the pongs `settled()` asks for. */
const received = (client) =>
  client.raw.filter((f) => !f.includes('"t":"pong"'));

const effects = (client) =>
  client.raw
    .map((frame) => JSON.parse(frame))
    .filter((m) => m.t === "effect")
    .map((m) => m.effect);

describe("recall to town square", () => {
  it("is the storyteller's only", async () => {
    const { a, b, spec } = game;
    for (const client of [a, b, spec]) {
      expect(
        await client.command({ type: "recallToTownSquare" }),
      ).toMatchObject({ ok: false });
    }
  });

  it("asks everyone away to come back, without moving anyone, and tells nobody else", async () => {
    const { st, a, b, spec } = game;
    await Promise.all([st, a, b, spec].map((c) => c.settled()));
    const before = Object.fromEntries(
      [st, a, b, spec].map((c) => [c.member.id, received(c).length]),
    );
    const located = st.view.conversations;
    expect(await st.command({ type: "recallToTownSquare" })).toMatchObject({
      ok: true,
    });
    for (const client of [a, spec]) {
      const { effect } = await client.next(
        (m) => m.t === "effect" && m.effect.reason === "recall",
      );
      expect(effect).toEqual({
        type: "notify",
        to: client.member.id,
        reason: "recall",
      });
    }
    await Promise.all([st, a, b, spec].map((c) => c.settled()));
    // Bob, in the town square, received nothing at all: no effect, no view
    expect(received(b).length).toBe(before[b.member.id]);
    // each recalled member heard only their own; the storyteller none
    for (const client of [a, spec]) {
      expect(effects(client).filter((e) => e.reason === "recall")).toEqual([
        { type: "notify", to: client.member.id, reason: "recall" },
      ]);
    }
    expect(effects(st).filter((e) => e.reason === "recall")).toEqual([]);
    // nobody moved
    expect(st.view.conversations).toEqual(located);
  });

  it("is refused when everyone is in the town square", async () => {
    const { st, a, spec } = game;
    await a.must({ type: "leaveConversation" });
    await spec.must({ type: "leaveConversation" });
    await st.must({ type: "leaveConversation" });
    expect(await st.command({ type: "recallToTownSquare" })).toMatchObject({
      ok: false,
      error: "everyone is already in the town square",
    });
  });
});
