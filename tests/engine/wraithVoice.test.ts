import { describe, expect, it } from "vitest";
import { checkInvariants, normalizeState, view } from "../../engine/index.ts";
import type { Command, GameState } from "../../engine/index.ts";
import { locationOf } from "../../engine/state.ts";
import {
  PEEK_IDENTITY,
  emptyWraith,
  seededRolls,
} from "../../engine/wraith.ts";
import { mayPeek } from "../../engine/wraithChats.ts";
import { as, refused, run, seatedGame } from "./fixtures.ts";

/**
 * The Wraith in voice (#395): the storytellers choose it for the game; the
 * Wraith then listens in on their night chats, hidden and listen-only (or
 * obviously), and each storyteller invite of a good player rolls once for
 * a catch, shown to the storytellers only; an evil player's always has the
 * Wraith pulled in. A storyteller pulls it in; it's then a member of the
 * chat until the player leaves. The property-based leak tests
 * (leaks.test.ts: checkPeek, checkWraithHidden, checkNight, "a Wraith
 * listening in on night chats changes nobody's view...") cover every
 * command sequence; these are the rules one by one.
 */

const st = as("st");
// seatedGame: Alice s1 (p1), Bob s2 (p2), Cara s3 (p3), Dan s4 (empty).
// Alice (p1) is the Wraith; Bob and Cara are good unless made evil.

const night = (state: GameState) =>
  run(state, [st, { type: "setPhase", time: "night" }]);
const day = (state: GameState) =>
  run(state, [st, { type: "setPhase", time: "day" }]);

/** Alice (p1) the Wraith in voice, at night. */
const voiceGame = (chance = 7) =>
  night(
    run(
      seatedGame(),
      [st, { type: "assignRole", seat: "s1", roleId: "wraith" }],
      [st, { type: "setWraithStyle", style: "voice" }],
      [st, { type: "setWraithCatchChance", chance }],
    ),
  );

const eyes = (
  state: GameState,
  mode: "closed" | "peek" | "open",
  seed?: number,
) =>
  run(state, [
    as("p1"),
    { type: "setWraithMode", mode, ...(seed === undefined ? {} : { seed }) },
  ]);

const invite = (with_: string[], seed?: number): Command => ({
  type: "startConversation",
  with: with_,
  ...(seed === undefined ? {} : { seed }),
});

/** The storyteller's chat (the last one they started). */
const chatOf = (state: GameState) =>
  Object.values(state.conversations.byId).filter((c) =>
    c.members.includes("st"),
  )[0];

const accept = (state: GameState, who: string) => {
  const i = state.conversations.invites.find((x) => x.to === who)!;
  return run(state, [
    as(who),
    { type: "respondToInvite", invite: i.id, accept: true },
  ]);
};

/** The storyteller wakes Bob (p2) into a chat, and he joins. */
const wakeBob = (state: GameState, seed?: number) =>
  accept(run(state, [st, invite(["p2"], seed)]), "p2");

describe("the Wraith in voice (#395)", () => {
  it("starts on screen; only storytellers switch the style", () => {
    expect(seatedGame().wraith.style).toBe("screen");
    expect(
      refused(seatedGame(), as("p1"), {
        type: "setWraithStyle",
        style: "voice",
      }),
    ).toMatch(/not allowed/);
    const s = voiceGame();
    expect(s.wraith.style).toBe("voice");
    expect(refused(s, st, { type: "setWraithStyle", style: "voice" })).toBe(
      "already voice",
    );
  });

  it("the Wraith listens in hidden or obviously, and sees no wakes", () => {
    let s = eyes(voiceGame(), "peek");
    expect(s.wraith.listening).toEqual({ p1: "peek" });
    expect(s.wraith.modes).toEqual({});
    expect(view(s, "p1").wraithMode).toBe("peek");
    expect(view(s, "p1").wraithStyle).toBe("voice");
    s = eyes(s, "open");
    expect(view(s, "p1").wraithMode).toBe("open");
    // no wakes in voice: it listens to chats instead
    s = run(s, [
      st,
      {
        type: "sendWake",
        seats: ["s2"],
        message: [{ kind: "text", text: "WAKE-SECRET" }],
        seed: 1,
      },
    ]);
    expect(view(s, "p1").wakes).toEqual([]);
    expect(s.wraith.rolls).toEqual([]);
    s = eyes(s, "closed");
    expect(s.wraith.listening).toEqual({});
    expect(view(s, "p2").wraithStyle).toBeNull();
  });

  it("hears the storyteller's night chats it isn't in, through a hidden identity", () => {
    let s = wakeBob(eyes(voiceGame(), "peek"));
    const c = chatOf(s);
    const alice = view(s, "p1");
    expect(alice.voice?.peek).toEqual({
      identity: PEEK_IDENTITY,
      hearing: ["p2", "st"],
      seeing: ["p2", "st"],
    });
    // it knows who is in the chat it hears
    expect(alice.conversations.byId[c.id].members).toEqual(["st", "p2"]);
    // its own lists are a player's like any other in the square: as if Bob
    // were there too
    expect(alice.voice?.hearers).toEqual(["p2", "p3"]);
    expect(view(s, "p3").voice?.hearers).toEqual(["p1", "p2"]);
    // Cara knows nothing of it
    expect(view(s, "p3").conversations.byId[c.id].members).toEqual(["st"]);
    expect(view(s, "p3").voice?.peek ?? null).toBeNull();
    // Bob and the storyteller let the hidden identity in, as they would
    // with no Wraith at all
    expect(view(s, "p2").voice?.hearers).toContain(PEEK_IDENTITY);
    expect(view(s, "st").voice?.viewers).toContain(PEEK_IDENTITY);
    const noWraith = wakeBob(night(seatedGame()));
    expect(view(noWraith, "p2").voice).toEqual(view(s, "p2").voice);
    // closed eyes: nothing; by day: nothing
    s = eyes(s, "closed");
    expect(view(s, "p1").voice?.peek ?? null).toBeNull();
    expect(mayPeek(s, "p1")).toBe(false);
  });

  it("rolls once for a good player the storyteller invites, told to the storytellers only", () => {
    const seed = 1234;
    const roll = seededRolls(seed)();
    let s = eyes(voiceGame(100), "peek");
    s = run(s, [st, invite(["p2"], seed)]);
    const c = chatOf(s);
    expect(s.wraith.checks).toEqual([
      {
        conversation: c.id,
        to: "p2",
        wraith: "p1",
        why: "roll",
        roll,
        chance: 100,
        pullIn: true,
      },
    ]);
    expect(view(s, "st").wraith?.checks).toEqual(s.wraith.checks);
    for (const who of ["p1", "p2", "p3"]) {
      expect(view(s, who).wraith).toBeNull();
    }
    // Bob joining, or another invite of him, doesn't roll again
    s = accept(s, "p2");
    expect(s.wraith.checks).toHaveLength(1);
    // closing and opening its eyes again doesn't either, and the check
    // stays for the storytellers
    s = eyes(eyes(s, "closed"), "peek", 99);
    expect(s.wraith.checks).toHaveLength(1);
  });

  it("a roll at or above the chance doesn't suggest a pull-in; no seed never catches", () => {
    let s = eyes(voiceGame(0), "peek");
    s = run(s, [st, invite(["p2"], 5)]);
    expect(s.wraith.checks[0]).toMatchObject({ why: "roll", pullIn: false });
    let t = eyes(voiceGame(100), "peek");
    t = run(t, [st, invite(["p2"])]);
    expect(t.wraith.checks[0]).toMatchObject({ roll: 99, pullIn: false });
  });

  it("never rolls for an evil player: the Wraith is always pulled in with them", () => {
    let s = run(voiceGame(0), [
      st,
      { type: "assignRole", seat: "s2", roleId: "imp" },
    ]);
    s = run(eyes(s, "peek"), [st, invite(["p2"], 5)]);
    expect(s.wraith.checks[0]).toMatchObject({
      why: "evil",
      roll: null,
      chance: null,
      pullIn: true,
    });
  });

  it("an obvious Wraith skips the roll", () => {
    const s = run(eyes(voiceGame(0), "open"), [st, invite(["p2"], 5)]);
    expect(s.wraith.checks[0]).toMatchObject({
      why: "obvious",
      roll: null,
      pullIn: true,
    });
  });

  it("no check while its eyes are closed, nor for a player's own invite, nor for the Wraith itself", () => {
    let s = run(voiceGame(100), [st, invite(["p2"], 5)]);
    expect(s.wraith.checks).toEqual([]);
    s = run(eyes(voiceGame(100), "peek"), [st, invite(["p1"], 5)]);
    expect(s.wraith.checks).toEqual([]);
    s = run(eyes(voiceGame(100), "peek"), [as("p2"), invite(["st"], 5)]);
    expect(s.wraith.checks).toEqual([]);
  });

  it("opening its eyes during a chat rolls for the players already there, once", () => {
    let s = wakeBob(voiceGame(100), 5);
    expect(s.wraith.checks).toEqual([]);
    s = eyes(s, "peek", 77);
    expect(s.wraith.checks).toEqual([
      expect.objectContaining({ to: "p2", roll: seededRolls(77)() }),
    ]);
    s = eyes(s, "open", 3);
    expect(s.wraith.checks).toHaveLength(1);
  });

  it("a storyteller pulls the Wraith in: seen and heard there until the player leaves, then hidden again", () => {
    let s = wakeBob(eyes(voiceGame(), "peek"), 5);
    const c = chatOf(s);
    s = run(s, [
      st,
      { type: "pullInWraith", conversation: c.id, wraith: "p1" },
    ]);
    expect(s.conversations.byId[c.id].members).toEqual(["st", "p2", "p1"]);
    expect(s.wraith.pulled).toEqual({
      p1: { conversation: c.id, with: ["p2"] },
    });
    // Bob sees and hears Alice; Alice knows (she's in the chat)
    expect(view(s, "p2").conversations.byId[c.id].members).toContain("p1");
    expect(view(s, "p2").voice?.hearing).toContain("p1");
    expect(view(s, "p1").voice?.hearing).toEqual(["p2", "st"]);
    expect(view(s, "p1").voice?.canPublishVideo).toBe(true);
    // nothing left to listen in on
    expect(view(s, "p1").voice?.peek?.hearing).toEqual([]);
    // Cara sees only the storyteller busy
    expect(view(s, "p3").conversations.byId[c.id].members).toEqual(["st"]);
    // Bob leaves: Alice is back in the square, listening hidden again
    s = run(s, [as("p2"), { type: "leaveConversation" }]);
    expect(locationOf(s, "p1")).toBeNull();
    expect(s.wraith.pulled).toEqual({});
    expect(s.wraith.listening).toEqual({ p1: "peek" });
    expect(checkInvariants(s)).toEqual([]);
  });

  it("pulling in needs the voice style, the night, a Wraith and a player there", () => {
    const s = wakeBob(eyes(voiceGame(), "peek"), 5);
    const c = chatOf(s).id;
    const pull: Command = {
      type: "pullInWraith",
      conversation: c,
      wraith: "p1",
    };
    expect(refused(s, as("p2"), pull)).toMatch(/not allowed/);
    expect(
      refused(s, st, { type: "pullInWraith", conversation: c, wraith: "p3" }),
    ).toMatch(/Wraith/);
    expect(
      refused(
        run(s, [st, { type: "setWraithStyle", style: "screen" }]),
        st,
        pull,
      ),
    ).toMatch(/voice/);
    expect(refused(day(s), st, pull)).toBeTruthy();
    const alone = accept(
      run(eyes(voiceGame(), "peek"), [st, invite(["p1"], 5)]),
      "p1",
    );
    expect(
      refused(alone, st, {
        type: "pullInWraith",
        conversation: chatOf(alone).id,
        wraith: "p1",
      }),
    ).toMatch(/already there/);
    // the Wraith with eyes closed is pulled in all the same (it wakes with
    // evil players)
    const closed = wakeBob(voiceGame(), 5);
    expect(
      run(closed, [st, { ...pull, conversation: chatOf(closed).id }]),
    ).toBeTruthy();
  });

  it("dawn closes its eyes and forgets the checks and pulls; the pulled-in Wraith stays a member", () => {
    let s = wakeBob(eyes(voiceGame(100), "peek"), 5);
    s = run(s, [
      st,
      { type: "pullInWraith", conversation: chatOf(s).id, wraith: "p1" },
    ]);
    s = day(s);
    expect(s.wraith.listening).toEqual({});
    expect(s.wraith.checks).toEqual([]);
    expect(s.wraith.pulled).toEqual({});
    expect(locationOf(s, "p1")).toBe(chatOf(s).id);
  });

  it("switching the style closes every eye", () => {
    let s = night(
      run(seatedGame(), [
        st,
        { type: "assignRole", seat: "s1", roleId: "wraith" },
      ]),
    );
    s = run(s, [as("p1"), { type: "setWraithMode", mode: "open" }]);
    s = run(s, [st, { type: "setWraithStyle", style: "voice" }]);
    expect(view(s, "p1").wraithMode).toBe("closed");
    s = eyes(s, "peek");
    s = run(s, [st, { type: "setWraithStyle", style: "screen" }]);
    expect(s.wraith.listening).toEqual({});
    expect(view(s, "p1").wraithMode).toBe("closed");
  });

  it("a new game keeps the style and the chance", () => {
    let s = wakeBob(eyes(voiceGame(30), "peek"), 5);
    s = run(s, [st, { type: "resetGame" }]);
    expect(s.wraith).toEqual(emptyWraith(30, "voice"));
  });

  it("loads a game saved before the voice style, on screen", () => {
    const old = structuredClone(seatedGame()) as GameState;
    const w = old.wraith as Partial<GameState["wraith"]>;
    delete w.style;
    delete w.listening;
    delete w.checks;
    delete w.pulled;
    const loaded = normalizeState(old);
    expect(loaded.wraith).toEqual(emptyWraith());
    expect(checkInvariants(loaded)).toEqual([]);
  });
});
