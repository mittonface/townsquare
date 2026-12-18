// @vitest-environment node
// "View as" (#248) at the point views are sent (server/hub/views.js): a
// sandbox game's storyteller gets exactly the bot's view, and nobody else,
// in no other game, ever gets anyone's view but their own, even with
// `viewAs` set on their socket by a bug.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const { createViews } = require("../../server/hub/views.js");
const { apply, createGame, view } = require("../../engine/index.ts");

const SYSTEM = { kind: "system" };

function must(state, actor, command) {
  const result = apply(state, actor, command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
  return result.state;
}

function game({ sandbox }) {
  let s = createGame("tb", { sandbox });
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "st", kind: "storyteller", name: "ST" },
  });
  s = must(s, SYSTEM, {
    type: "addMember",
    member: { id: "p1", kind: "player", name: "P1" },
  });
  s = must(s, { kind: "member", id: "st" }, { type: "addSeats", count: 2 });
  s = must(
    s,
    { kind: "member", id: "st" },
    { type: "assignRole", seat: s.public.seats[0], roleId: "imp" },
  );
  if (sandbox) {
    s = must(s, SYSTEM, {
      type: "addMember",
      member: { id: "bot-1", kind: "player", name: "Bot 1", bot: true },
    });
    s = must(
      s,
      { kind: "member", id: "bot-1" },
      { type: "claimSeat", seat: s.public.seats[1] },
    );
  }
  return s;
}

function harness(state) {
  const views = createViews({
    count: { outgoing() {} },
    sockets: { writable: () => true },
    current: () => true,
    guarded: (_w, _m, _f, fn) => fn(),
    viewBacklog: Infinity,
  });
  const socket = (memberId, viewAs = null) => {
    const ws = {
      readyState: 1,
      bufferedAmount: 0,
      memberId,
      viewAs,
      sent: [],
      send(text) {
        ws.sent.push(JSON.parse(text));
      },
    };
    return ws;
  };
  const session = { id: "s", state, sockets: new Set() };
  return { views, socket, session };
}

const strip = (v) => {
  const { version, ...rest } = v;
  void version;
  return rest;
};

describe("views with view-as (#248)", () => {
  it("sends a sandbox storyteller exactly the bot's view, labelled", () => {
    const state = game({ sandbox: true });
    const { views, socket, session } = harness(state);
    const st = socket("st", "bot-1");
    session.sockets.add(st);
    views.broadcastViews(session);
    const [message] = st.sent;
    expect(message.viewingAs).toBe("bot-1");
    expect(strip(message.view)).toEqual(
      strip(JSON.parse(JSON.stringify(view(state, "bot-1")))),
    );
  });

  it("never sends anyone else's view in a normal game, even with viewAs set", () => {
    // a normal game can't have bots; a hand-made one with a bot member still
    // gets nobody another's view
    const state = structuredClone(game({ sandbox: true }));
    state.public.sandbox = false;
    const { views, socket, session } = harness(state);
    const st = socket("st", "bot-1");
    const player = socket("p1", "bot-1");
    session.sockets.add(st);
    session.sockets.add(player);
    views.broadcastViews(session);
    expect(st.sent[0].viewingAs).toBeUndefined();
    expect(st.sent[0].view.me.id).toBe("st");
    expect(player.sent[0].view.me.id).toBe("p1");
    expect(player.sent[0].view.grimoire).toBeNull();
    expect(st.viewAs).toBeNull();
    expect(player.viewAs).toBeNull();
  });

  it("never sends a player another member's view in a sandbox", () => {
    const state = game({ sandbox: true });
    const { views, socket, session } = harness(state);
    for (const target of ["bot-1", "st"]) {
      const player = socket("p1", target);
      session.sockets.add(player);
      views.sendView(player, session);
      expect(player.sent[0].view.me.id).toBe("p1");
      expect(player.sent[0].viewingAs).toBeUndefined();
    }
  });

  it("never sends a storyteller a real member's view", () => {
    const state = game({ sandbox: true });
    const { views, socket, session } = harness(state);
    const st = socket("st", "p1");
    views.sendView(st, session);
    expect(st.sent[0].view.me.id).toBe("st");
    expect(st.sent[0].viewingAs).toBeUndefined();
  });
});
