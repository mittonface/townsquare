// The browser's live-session stack (useSession + RemoteGameClient) against
// the real /v2 server. Sockets come from `ws`, so the handshake carries an
// allowed Origin and the browser's account cookie, like a browser's.
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import WebSocket from "ws";
import { ALLOWED_ORIGIN } from "../helpers";
import { delay, startV2Server } from "./helpers";
import { LocalGameClient } from "@/game/localClient";
import { SwitchableGameClient } from "@/game/switchableClient";
import { createSession } from "@/game/session";
import { memoryStorage } from "../../helpers/game.ts";

let srv;
const browsers = [];

beforeEach(async () => {
  srv = await startV2Server();
});
afterEach(async () => {
  for (const b of browsers.splice(0)) b.game.dispose();
  await srv.stop();
});

/**
 * One browser tab, signed in to its own account (named `name`): its own
 * storage, local grimoire, provided client and session. `sockets` lists
 * every socket it opened.
 */
function browser(name = "Someone") {
  const account = srv.accounts.create(name);
  const sockets = [];
  const local = new LocalGameClient({ storage: null });
  const game = new SwitchableGameClient(local);
  const playSound = vi.fn();
  const session = createSession({
    game,
    local,
    url: `ws://127.0.0.1:${srv.port}/`,
    storage: memoryStorage(),
    location: { href: "http://localhost:8080/", hash: "" },
    setHash: () => {},
    remote: {
      createSocket: (url) => {
        const ws = new WebSocket(url, {
          origin: ALLOWED_ORIGIN,
          headers: { Cookie: account.cookie },
        });
        sockets.push(ws);
        return ws;
      },
      playSound,
      backoff: { initialMs: 50, maxMs: 200, jitter: 0 },
    },
  });
  const b = { game, local, session, sockets, playSound, account };
  browsers.push(b);
  return b;
}

/** Wait until `predicate(view)` holds for the browser's view. */
const viewWhere = (b, predicate) =>
  vi.waitFor(
    () => {
      if (!predicate(b.game.view.value)) throw new Error("not yet");
      return b.game.view.value;
    },
    { timeout: 3000, interval: 10 },
  );

async function must(b, command) {
  const result = await b.game.send(command);
  if (!result.ok) throw new Error(`${command.type}: ${result.error}`);
  return b.game.view.value;
}

/** A storyteller hosting, two players joined, two seats claimed. */
async function seated() {
  const st = browser();
  await st.session.host("game1");
  const alice = browser("Alice");
  await alice.session.join(st.session.shareUrl());
  const bob = browser("Bob");
  await bob.session.join("game1", "player");
  const view = await must(st, { type: "addSeats", count: 2 });
  const [seatA, seatB] = view.public.seats;
  await viewWhere(alice, (v) => v.public.seats.length === 2);
  await must(alice, { type: "claimSeat", seat: seatA });
  await viewWhere(bob, (v) => v.public.seats.length === 2);
  await must(bob, { type: "claimSeat", seat: seatB });
  await viewWhere(st, (v) => v.public.seatsById[seatB].occupant !== null);
  return { st, alice, bob, seatA, seatB };
}

describe("browser client against the /v2 server", () => {
  it("a storyteller hosts a new session", async () => {
    const st = browser();
    await st.session.host("game1");
    expect(st.session.state.value).toMatchObject({
      mode: "remote",
      sessionId: "game1",
      role: "storyteller",
      connected: true,
      error: null,
    });
    expect(st.game.mode).toBe("remote");
    expect(st.game.view.value.me.kind).toBe("storyteller");
    expect(st.game.view.value.grimoire).not.toBeNull();
    expect(st.session.shareUrl()).toBe("http://localhost:8080/#game1");
  });

  it("hosting seeds the live game from the local grimoire, once", async () => {
    const st = browser();
    await st.local.send({ type: "setEdition", editionId: "bmr" });
    await st.local.send({ type: "addSeats", count: 3 });
    const [first] = st.local.view.value.public.seats;
    await st.local.send({ type: "assignRole", seat: first, roleId: "imp" });
    await st.local.send({ type: "setBluff", index: 1, roleId: "chef" });
    await st.session.host("game1");

    const live = await viewWhere(st, (v) => v.public.seats.length === 3);
    expect(live.public.script.edition.id).toBe("bmr");
    expect(live.public.seats).toEqual(st.local.view.value.public.seats);
    expect(live.grimoire.roles[first].roleId).toBe("imp");
    expect(live.grimoire.bluffs[1]).toBe("chef");

    // a player sees the seats, but nothing of the grimoire
    const p = browser("Pat");
    await p.session.join("game1", "player");
    await viewWhere(p, (v) => v.public.seats.length === 3);
    expect(p.game.view.value.grimoire).toBeNull();

    // coming back to a game already under way doesn't overwrite it
    await must(st, { type: "addSeats", count: 1 });
    await st.local.send({ type: "clearSeats" });
    await st.session.leave();
    await st.session.host("game1");
    await delay(100);
    expect(st.game.view.value.public.seats).toHaveLength(4);
  });

  it("clears the vote history in a live game", async () => {
    const { st, seatA, seatB } = await seated();
    await must(st, { type: "nominate", nominator: seatA, nominee: seatB });
    await must(st, { type: "startVote", countdown: false });
    await must(st, { type: "stopVote" });
    await must(st, { type: "endNomination", record: true, at: Date.now() });
    expect(st.game.view.value.grimoire.voteHistory).toHaveLength(1);
    await must(st, { type: "clearVoteHistory" });
    expect(st.game.view.value.grimoire.voteHistory).toEqual([]);
  });

  it("a player joins from the share link and the storyteller sees them", async () => {
    const st = browser();
    await st.session.host("game1");
    const p = browser("Pat");
    await p.session.join(st.session.shareUrl(), "player");
    expect(p.session.state.value).toMatchObject({
      role: "player",
      connected: true,
    });
    expect(p.game.view.value.grimoire).toBeNull();
    await viewWhere(st, (v) => v.members.length === 2);
    expect(st.session.state.value.playerCount).toBe(1);
    expect(st.game.view.value.members.find((m) => m.kind === "player")).toEqual(
      { id: p.account.id, kind: "player", name: "Pat", connected: true },
    );
    expect(p.game.me.value).toBe(p.account.id);
  });

  it("a second storyteller is refused and stays local", async () => {
    const st = browser();
    await st.session.host("game1");
    const other = browser();
    await other.session.host("game1");
    expect(other.session.state.value).toMatchObject({
      mode: "local",
      error: "not_storyteller",
    });
    expect(other.game.active).toBe(other.local);
  });

  it("the storyteller assigns roles and sends characters; each player sees only their own", async () => {
    const { st, alice, bob, seatA, seatB } = await seated();
    const [roleA, roleB] = st.game.view.value.public.script.roles;
    await must(st, { type: "assignRole", seat: seatA, roleId: roleA });
    await must(st, { type: "assignRole", seat: seatB, roleId: roleB });
    await must(st, { type: "sendCharacters" });

    const aliceView = await viewWhere(
      alice,
      (v) => !!v.told[alice.game.me.value],
    );
    expect(aliceView.told).toEqual({
      [alice.game.me.value]: { roleId: roleA },
    });
    expect(aliceView.grimoire).toBeNull();
    const bobView = await viewWhere(bob, (v) => !!v.told[bob.game.me.value]);
    expect(Object.keys(bobView.told)).toEqual([bob.game.me.value]);
    expect(bobView.told[bob.game.me.value].roleId).toBe(roleB);

    // the notify effect played each player's sound, not the storyteller's
    await vi.waitFor(() => expect(alice.playSound).toHaveBeenCalledOnce());
    expect(bob.playSound).toHaveBeenCalledOnce();
    expect(st.playSound).not.toHaveBeenCalled();
  });

  it("a player's vote reaches the storyteller", async () => {
    const { st, alice, seatA, seatB } = await seated();
    await must(st, { type: "nominate", nominator: seatB, nominee: seatA });
    await viewWhere(alice, (v) => v.public.nomination !== null);
    await must(alice, { type: "vote", seat: seatA, value: 1 });
    const view = await viewWhere(st, (v) => v.ballots.votes[seatA] === 1);
    expect(view.ballots.votes).toEqual({ [seatA]: 1 });
    // and a player can't vote for someone else's seat
    expect(
      await alice.game.send({ type: "vote", seat: seatB, value: 1 }),
    ).toEqual({ ok: false, error: expect.any(String) });
  });

  it("a dropped connection reconnects and resumes the same member and seat", async () => {
    const { st, alice, seatA } = await seated();
    const me = alice.game.me.value;
    alice.sockets.at(-1).terminate(); // like a network drop: no close frame

    await vi.waitFor(() =>
      expect(alice.session.state.value.reconnecting).toBe(true),
    );
    await viewWhere(st, (v) => !v.members.find((m) => m.id === me).connected);
    expect(st.session.state.value.playerCount).toBe(1);

    await vi.waitFor(
      () => expect(alice.session.state.value.connected).toBe(true),
      { timeout: 3000 },
    );
    expect(alice.sockets.length).toBeGreaterThan(1);
    expect(alice.game.me.value).toBe(me);
    expect(alice.game.view.value.public.seatsById[seatA].occupant).toBe(me);
    await viewWhere(st, (v) => v.members.find((m) => m.id === me).connected);
    expect(st.session.state.value.playerCount).toBe(2);
    // and it can act again
    await must(alice, { type: "claimSeat", seat: null });
  });

  it("leaving returns the storyteller to the local grimoire", async () => {
    const st = browser();
    await st.local.send({ type: "addSeats", count: 4 });
    await st.session.host("game1");
    await viewWhere(st, (v) => v.public.seats.length === 4);
    await st.session.leave();
    expect(st.game.active).toBe(st.local);
    expect(st.game.view.value.public.seats).toHaveLength(4);
    await delay(20);
    expect(st.sockets[0].readyState).toBe(WebSocket.CLOSED);
  });
});
