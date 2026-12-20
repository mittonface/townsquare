import { PEEK_IDENTITY } from "../../engine/wraith.ts";
import { describe, it, expect } from "vitest";
import fc from "fast-check";
import {
  apply,
  checkInvariants,
  chatLength,
  cleanChatText,
  blockHidden,
  todaysBlock,
  votesSecret,
  view,
  viewToSend,
  whisperSize,
} from "../../engine/index.ts";
import type {
  Command,
  GameState,
  GameView,
  Wake,
  WakeView,
} from "../../engine/index.ts";
import { locationOf } from "../../engine/state.ts";
import { peekedChats } from "../../engine/wraithChats.ts";
import { as, must, play, seatedGame, SYSTEM } from "./fixtures.ts";
import {
  actorArb,
  commandArb,
  roshamboStepArb,
  stepArb,
  wakeStepArb,
  wraithStepArb,
  wraithVoiceStepArb,
  type Step,
} from "./arbitraries/index.ts";
import { chatText } from "./arbitraries/chat.ts";
import {
  AVATAR_KEYS,
  MEMBERS,
  PLAYERS,
  avatarOf,
  pronounsOf,
  seatArb,
} from "./arbitraries/shared.ts";

/**
 * Property-based leak tests: whatever sequence of commands anyone sends
 * (valid or not), no player or spectator view ever contains something it
 * shouldn't. Each slice provides weighted command generators in
 * tests/engine/arbitraries/ (aggregated in arbitraries/index.ts); secret
 * values carry the marker strings listed in arbitraries/shared.ts. Every
 * state along the way must also satisfy engine/invariants.ts.
 */

/** The notebook player X saves is tagged NOTE-X. */
const notebookCommand = (id: string): Command => ({
  type: "saveNotebook",
  notebook: {
    roles: {},
    reminders: {},
    notes: `NOTE-${id}`,
    alignments: { s1: 2 },
    bluffs: [`NOTE-${id}`],
  },
});

/** Apply `steps`; `each` sees every state a step was accepted into. */
function run(steps: Step[], each?: (state: GameState) => void): GameState {
  let state = seatedGame();
  // everyone starts with an avatar (#150) carrying their marker key
  for (const id of Object.keys(state.members)) {
    const r = apply(state, SYSTEM, {
      type: "setMemberAvatar",
      member: id,
      avatar: avatarOf(id),
    });
    if (r.ok) state = r.state;
    // ...and pronouns (#307), their marker too
    const p = apply(state, SYSTEM, {
      type: "setMemberPronouns",
      member: id,
      pronouns: pronounsOf(id),
    });
    if (p.ok) state = p.state;
  }
  for (const id of PLAYERS) {
    const r = apply(state, as(id), notebookCommand(id));
    if (r.ok) state = r.state;
  }
  return play(state, steps, each);
}

/** Every object key and string value in a JSON value. */
function stringsIn(value: unknown, out = new Set<string>()): Set<string> {
  if (typeof value === "string") out.add(value);
  else if (Array.isArray(value)) value.forEach((item) => stringsIn(item, out));
  else if (value && typeof value === "object") {
    for (const [key, item] of Object.entries(value)) {
      out.add(key);
      stringsIn(item, out);
    }
  }
  return out;
}

/**
 * Everything in a view except the parts this viewer may legitimately hold:
 * their told character, their notebook, the grimoire once revealed, and the
 * characters a storyteller revealed (#242; checked on their own below).
 */
const outsideOwnPartitions = (v: GameView) =>
  JSON.stringify({
    ...v,
    public: { ...v.public, revealedRoles: {} },
    told: {},
    notebook: null,
    grimoire: null,
    shownGrimoire: null,
  });

/**
 * A Grimoire shown to one player (#353): that player's view holds exactly
 * the snapshot (the characters, reminders and bluffs, nothing else), and
 * every view, theirs and storytellers' included, is otherwise exactly what
 * it would be if nothing were shown to anyone. So no other view can tell
 * it's happening, and the server sends nobody else anything (it sends only
 * changed views, server/hub/views.js).
 */
function checkShownGrimoire(state: GameState, viewer: string, v: GameView) {
  const unseen = view({ ...state, shownGrimoires: {} }, viewer);
  expect(unseen.shownGrimoire).toBeNull();
  expect({ ...v, shownGrimoire: null }, `shown Grimoire elsewhere`).toEqual(
    unseen,
  );
  const shown = Object.hasOwn(state.shownGrimoires, viewer)
    ? state.shownGrimoires[viewer]
    : null;
  if (!shown || state.members[viewer]?.kind !== "player") {
    expect(v.shownGrimoire, `shown Grimoire of ${viewer}`).toBeNull();
    return;
  }
  // only to the player in the seat it was shown to, in the phase it was
  expect(state.public.seatsById[shown.seat]?.occupant).toBe(viewer);
  expect(shown.phase).toEqual(state.public.phase);
  expect(Object.keys(v.shownGrimoire!).sort()).toEqual([
    "bluffs",
    "reminders",
    "roles",
  ]);
  expect(v.shownGrimoire).toEqual(shown.grimoire);
}

/**
 * The Wraith's eyes (#354) at version `at`, worked out here rather than
 * with the engine's helpers: the mode of the member's last switch at or
 * before it, closed before any.
 */
function eyesAt(state: GameState, member: string, at: number) {
  const list = Object.hasOwn(state.wraith.modes, member)
    ? state.wraith.modes[member]
    : [];
  return list.filter((s) => s.at <= at).at(-1)?.mode ?? "closed";
}

/** Was this wake caught by a Wraith (#354)? */
const caught = (state: GameState, w: Wake) =>
  state.wraith.rolls.some((r) => r.id === w.id && r.to === w.to && r.caught);

/**
 * Night wakes (#389): a storyteller's view holds every wake, a player's
 * those sent to them and, if they're a Wraith (#354), others' night wakes
 * as their eyes were when each was sent (peeking: who, not what; open: what
 * too, and the answer if still open when it came), anyone else's none; and
 * nothing else in any view (storytellers' included) depends on the wakes.
 * Only storytellers and the woken player are told of a catch. So nobody
 * can tell anyone else was woken, or what they answered.
 */
function checkWakes(state: GameState, viewer: string, v: GameView) {
  const kind = state.members[viewer]?.kind ?? null;
  // worked out here, not with the engine's wakeVisibility
  const told = (w: Wake): WakeView =>
    caught(state, w) ? { ...w, wraithSaw: true } : w;
  const expected: WakeView[] = [];
  for (const w of state.wakes) {
    if (kind === "storyteller" || (kind === "player" && w.to === viewer)) {
      expected.push(told(w));
      continue;
    }
    if (kind !== "player" || w.phase.time !== "night") continue;
    const eyes = eyesAt(state, viewer, w.id);
    if (eyes === "closed") continue;
    const { content, ...meta } = w;
    // its close (answer, dismissal, replacement) as their eyes were then
    const then =
      w.closedAt === null ? "closed" : eyesAt(state, viewer, w.closedAt);
    const shown =
      then === "closed" ? { ...meta, open: true, closedAt: null } : meta;
    expected.push({
      ...shown,
      content:
        eyes === "open"
          ? {
              message: content.message,
              answer: then === "open" ? content.answer : null,
            }
          : null,
    });
  }
  expect(v.wakes, `wakes of ${viewer}`).toEqual(expected);
  expect({ ...v, wakes: [] }, `wakes elsewhere in ${viewer}'s view`).toEqual(
    view({ ...state, wakes: [] }, viewer),
  );
  if (kind !== "storyteller") {
    const others = JSON.stringify({ ...v, wakes: [] });
    expect(others).not.toMatch(/WAKE-/);
  }
}

/**
 * The Wraith (#354): only storytellers' views hold its state. Anyone
 * else's depends on it only through their own eyes (if they're a Wraith)
 * and the catches on their own wakes: not on anyone else's mode or rolls,
 * nor the catch chance. So nobody can tell a Wraith is looking.
 */
function checkWraithHidden(state: GameState, viewer: string, v: GameView) {
  const kind = state.members[viewer]?.kind ?? null;
  if (kind === "storyteller") {
    expect(v.wraith).toEqual(state.wraith);
    return;
  }
  expect(v.wraith).toBeNull();
  const own = Object.hasOwn(state.wraith.modes, viewer)
    ? { [viewer]: state.wraith.modes[viewer] }
    : {};
  // a Wraith's eyes, only their own, only while they may open them
  const seat = state.public.seats.find(
    (s) => state.public.seatsById[s].occupant === viewer,
  );
  const mayLook =
    kind === "player" &&
    state.public.phase.time === "night" &&
    state.grimoire.characterRules.wraith === true &&
    seat !== undefined &&
    state.grimoire.roles[seat]?.roleId === "wraith";
  const { style, listening } = state.wraith;
  // the voice style (#395): nobody's view depends on the checks, the pulls,
  // anyone else's listening, or (but a Wraith's own) the style
  const bare: GameState = {
    ...state,
    wraith: {
      catchChance: (state.wraith.catchChance + 50) % 101,
      style: mayLook ? style : style === "voice" ? "screen" : "voice",
      modes: own,
      rolls: state.wraith.rolls.filter((r) => r.to === viewer && r.caught),
      listening: Object.hasOwn(listening, viewer)
        ? { [viewer]: listening[viewer] }
        : {},
      checks: [],
      pulled: {},
    },
  };
  expect(view(bare, viewer), `the Wraith in ${viewer}'s view`).toEqual(v);
  const eyes =
    style === "voice"
      ? Object.hasOwn(listening, viewer)
        ? listening[viewer]
        : "closed"
      : eyesAt(state, viewer, state.version);
  expect(v.wraithMode).toBe(mayLook ? eyes : null);
  expect(v.wraithStyle).toBe(mayLook ? style : null);
}

function checkView(state: GameState, viewer: string) {
  const v = view(state, viewer);
  // the server's no-copy view (#158) is the same view, field for field, and
  // building it changes nothing in the state
  const before = JSON.stringify(state);
  expect(JSON.stringify(viewToSend(state, viewer))).toBe(JSON.stringify(v));
  expect(JSON.stringify(state)).toBe(before);
  const member = state.members[viewer];
  const kind = member?.kind ?? "spectator";
  checkShownGrimoire(state, viewer, v);
  checkWakes(state, viewer, v);
  checkWraithHidden(state, viewer, v);
  if (kind === "storyteller") return; // storytellers may see everything but notebooks

  // the grimoire only after it's revealed, and never the vote history
  if (state.grimoire.revealed) {
    expect(v.grimoire?.voteHistory).toEqual([]);
  } else {
    expect(v.grimoire).toBeNull();
  }
  // the block (#297): today's totals only (no ballots, voters or history),
  // and nothing at all after a secret vote today or while votes are secret
  // (#356)
  if (blockHidden(state)) {
    expect(v.block).toBeNull();
  } else {
    expect(v.block).toEqual(todaysBlock(state));
    expect(Object.keys(v.block!).sort()).toEqual([
      "highest",
      "onBlock",
      "tied",
    ]);
    if (v.block!.onBlock) {
      expect(Object.keys(v.block!.onBlock).sort()).toEqual([
        "name",
        "seat",
        "votes",
      ]);
    }
  }
  // revealed characters (#242): the state's, which the invariants keep equal
  // to the grimoire for the revealed seats, and which only a storyteller's
  // reveal adds to (the "only when revealed" property below)
  expect(v.public.revealedRoles).toEqual(state.public.revealedRoles);
  if (!state.grimoire.revealed) {
    for (const seat of Object.keys(v.public.revealedRoles)) {
      expect(state.public.result, `${seat} revealed before the end`).not.toBe(
        null,
      );
    }
  }
  // grimoire markers appear nowhere else (told roles are checked below)
  expect(outsideOwnPartitions(v)).not.toMatch(/GRIM-|REM-/);

  // only your own told info, and only if you're a player
  const toldKeys = Object.keys(v.told);
  expect(toldKeys.every((k) => k === viewer)).toBe(true);
  if (kind !== "player") expect(toldKeys).toEqual([]);

  // only your own notebook; nobody else's notes anywhere in the view
  expect(v.notebook).toEqual(state.notebooks[viewer] ?? null);
  const json = JSON.stringify(v);
  for (const other of PLAYERS.filter((p) => p !== viewer)) {
    expect(json).not.toContain(`NOTE-${other}`);
  }

  // spectators are invisible, except to themselves
  expect(
    v.members.filter((m) => m.kind === "spectator" && m.id !== viewer),
  ).toEqual([]);
  // ...anywhere in the view, in any form: no other spectator's id appears as
  // a key or a value (members, conversations, invites, requests, locations,
  // chat). The one exception: spectators chatting in the spectator room see
  // each other there, and only there
  const spectators = Object.values(state.members)
    .filter((m) => m.kind === "spectator" && m.id !== viewer)
    .map((m) => m.id);
  const outsideRoom = { ...v, chat: { ...v.chat, spectators: null } };
  const seen = [...stringsIn(outsideRoom)];
  for (const id of spectators)
    expect(seen, `spectator ${id}`).not.toContain(id);
  // ...nor their avatar (#150), not even in the spectator room
  const everything = JSON.stringify(v);
  for (const id of spectators) {
    expect(everything, `avatar of spectator ${id}`).not.toContain(
      AVATAR_KEYS[id],
    );
  }
  // ...nor their pronouns (#307), anywhere
  for (const id of spectators) {
    expect(everything, `pronouns of spectator ${id}`).not.toContain(
      pronounsOf(id),
    );
  }
  // and the members it lists carry their own avatar and pronouns, nobody
  // else's
  for (const m of v.members) {
    expect(m.avatar ?? null).toEqual(state.members[m.id].avatar ?? null);
    expect(m.pronouns ?? null).toEqual(state.members[m.id].pronouns ?? null);
  }

  checkChat(state, viewer, v);
  checkVoice(state, viewer, v);
  if (kind === "player") checkNight(state, viewer, v);

  // conversations: invites and join requests only if they concern you,
  // spectator locations only your own
  const mine = (c: string) =>
    v.conversations.byId[c]?.members.includes(viewer) ?? false;
  expect(
    v.conversations.invites.every(
      (i) => i.to === viewer || mine(i.conversation),
    ),
  ).toBe(true);
  expect(
    v.conversations.joinRequests.every(
      (r) => r.from === viewer || mine(r.conversation),
    ),
  ).toBe(true);
  expect(Object.keys(v.spectatorLocations).every((k) => k === viewer)).toBe(
    true,
  );
  // public rooms: exactly the storytellers and players in them, and the
  // viewer; never another spectator
  const rooms = Object.fromEntries(
    Object.entries(state.roomOccupants).filter(
      ([m]) => m === viewer || state.members[m]?.kind !== "spectator",
    ),
  );
  expect(v.roomOccupants).toEqual(rooms);

  // requests only if addressed to you
  expect(v.requests.every((r) => r.to === viewer)).toBe(true);

  checkSecretVotes(state, viewer, v);
  // during a nomination a hand is a ballot (#291): it never shows on the
  // public seat, where a secret vote would leak
  if (state.public.nomination) {
    expect(
      Object.values(v.public.seatsById).some((seat) => seat.handRaised),
    ).toBe(false);
  }
}

/**
 * Secret votes (the Secret Vote setting, or the Organ Grinder's hidden rule,
 * #356), worked out here from the state: a non-storyteller sees only their
 * own seat's ballot, no marked seat, the setting on, and no vote token a
 * secret vote spent today but their own. The Organ Grinder's rule leaves no
 * trace in their view, on or off: never its id, and never a public entry.
 */
function checkSecretVotes(state: GameState, viewer: string, v: GameView) {
  const mySeat = state.public.seats.find(
    (s) => state.public.seatsById[s].occupant === viewer,
  );
  const secret =
    state.public.settings.secretVote ||
    state.grimoire.characterRules.organGrinder === true;
  expect(votesSecret(state)).toBe(secret);
  expect(v.public.settings.secretVote).toBe(secret);
  if (secret) {
    expect(Object.keys(v.ballots.votes).every((s) => s === mySeat)).toBe(true);
    expect(v.public.markedSeat).toBeNull();
  } else {
    expect(v.public.markedSeat).toBe(state.public.markedSeat);
  }
  for (const seat of state.public.seats) {
    const hidden =
      seat !== mySeat && state.grimoire.secretGhostVotes.includes(seat);
    expect(v.public.seatsById[seat].ghostVoteUsed, `token of ${seat}`).toBe(
      hidden ? false : state.public.seatsById[seat].ghostVoteUsed,
    );
  }
  expect(Object.hasOwn(v.public.characterRules, "organGrinder")).toBe(false);
  expect(JSON.stringify(v)).not.toContain("organGrinder");
  expect(JSON.stringify(v)).not.toContain('secretGhostVotes":["');
}

/**
 * The state with every player in a private conversation `viewer` isn't in
 * moved to the town square, and every trace of those conversations a
 * player could hold removed: conversations left with nobody, their invites
 * and join requests (except invites to the viewer), and players as
 * `createdBy`. Done here by hand, not with engine/view.ts's helper.
 */
function hidePlayersElsewhere(state: GameState, viewer: string): GameState {
  const s = structuredClone(state);
  const talk = s.conversations;
  const isPlayer = (id: string | null) =>
    id !== null && s.members[id]?.kind === "player";
  for (const c of Object.values(talk.byId)) {
    if (c.members.includes(viewer)) continue;
    c.members = c.members.filter((m) => !isPlayer(m));
    if (isPlayer(c.createdBy)) c.createdBy = null;
    if (!c.members.length) delete talk.byId[c.id];
  }
  const live = (id: string) => Object.hasOwn(talk.byId, id);
  talk.invites = talk.invites.filter(
    (i) => i.to === viewer || live(i.conversation),
  );
  talk.joinRequests = talk.joinRequests.filter((r) => live(r.conversation));
  return s;
}

/**
 * At night a player can't tell who the storytellers are talking to (#164,
 * ADR 0001 section 7): their whole view (conversations, voice and camera
 * lists, rooms, chat requests, everything) is exactly what it would be if
 * every player in a conversation they aren't in were in the town square.
 * So nothing in it depends on those players' whereabouts, including
 * players waiting for a storyteller (#132).
 */
function checkNight(state: GameState, viewer: string, v: GameView) {
  if (state.public.phase.time !== "night") return;
  const hidden = view(hidePlayersElsewhere(state, viewer), viewer);
  // a Wraith listening in (#395) knows who is in the chats it hears
  // (checkPeek), and nothing else: its voice lists too are as if those
  // players were in the town square
  const peeked = new Set(peekedChats(state, viewer).map((c) => c.id));
  if (peeked.size) {
    const rest = (x: GameView) => ({
      ...x,
      conversations: null,
      voice: { ...x.voice, peek: null },
    });
    expect(rest(v), `night view of ${viewer}`).toEqual(rest(hidden));
  } else {
    expect(v, `night view of ${viewer}`).toEqual(hidden);
  }
  // and no conversation they aren't in (nor hear) names a player
  for (const c of Object.values(v.conversations.byId)) {
    if (c.members.includes(viewer) || peeked.has(c.id)) continue;
    for (const m of [...c.members, c.createdBy]) {
      if (m !== null) expect(state.members[m].kind, m).toBe("storyteller");
    }
  }
}

const NEXT_CHOICE = { rock: "paper", paper: "scissors", scissors: "rock" };

/**
 * Roshambo (#352): `viewer`'s view, whoever they are (storytellers too),
 * doesn't depend on anyone else's unrevealed choice: with every other
 * hidden choice changed, the view is the same. Their own choice is the
 * only one it holds.
 */
function checkRoshamboHidden(state: GameState, viewer: string) {
  const v = view(state, viewer);
  expect(v.roshamboChoice).toBe(state.roshamboChoices[viewer] ?? null);
  const others = Object.keys(state.roshamboChoices).filter((m) => m !== viewer);
  if (!others.length) return;
  const changed = structuredClone(state);
  for (const m of others) {
    changed.roshamboChoices[m] = NEXT_CHOICE[changed.roshamboChoices[m]] as
      | "rock"
      | "paper"
      | "scissors";
  }
  expect(view(changed, viewer), `roshambo view of ${viewer}`).toEqual(v);
}

/**
 * Chat (engine/slices/chat.ts), worked out here independently of the
 * engine's own rule: a non-storyteller's view holds exactly the threads they
 * may read, whole, and no trace of any other: no thread id, message, marker
 * text or count. Players never get the spectator room or a spectator's
 * message; nobody gets someone else's private thread.
 */
function checkChat(state: GameState, viewer: string, v: GameView) {
  const kind = state.members[viewer]?.kind ?? null; // null: not a member
  const speaker = (id: string) =>
    ["player", "storyteller"].includes(state.members[id]?.kind ?? "");
  const expected = Object.keys(state.chat).filter((id) => {
    if (id === "public") return true;
    if (id === "spectators") return kind === "spectator";
    if (kind !== "player") return false;
    if (id === `st:${viewer}`) return true;
    const [, a, b] = id.split(":");
    if (!id.startsWith("dm:") || (a !== viewer && b !== viewer)) return false;
    return speaker(a === viewer ? b : a);
  });
  expect(Object.keys(v.chat).sort()).toEqual(expected.sort());
  for (const id of expected) expect(v.chat[id]).toEqual(state.chat[id]);

  // marker texts (arbitraries/chat.ts) only from threads the viewer reads
  const markers = JSON.stringify(v).match(/CHAT-(SPEC|DM|ST)-[\w-]*/g) ?? [];
  for (const marker of markers) {
    const [, channel, ...who] = marker.split("-");
    if (channel === "SPEC") expect(kind, marker).toBe("spectator");
    else expect(kind, marker).toBe("player");
    if (channel === "DM") expect(who, marker).toContain(viewer);
    // CHAT-ST-<player> (their own) or CHAT-ST-<storyteller>-<player>
    if (channel === "ST") expect(who.at(-1), marker).toBe(viewer);
  }
  // neighbour envelopes (#333): everyone's view holds the state's whispers,
  // each exactly two seats, a bucket and an id
  expect(v.public.whispers).toEqual(state.public.whispers);
  for (const w of v.public.whispers) {
    expect(Object.keys(w).sort()).toEqual(["from", "id", "size", "to"]);
  }
  if (kind !== "spectator") {
    // not even a spectator's message elsewhere, or a hint the room exists
    const messages = Object.values(v.chat).flatMap((t) => t.messages);
    expect(messages.every((m) => m.kind !== "spectator")).toBe(true);
    expect(JSON.stringify(v)).not.toContain('"spectators"');
  }
}

/**
 * Voice lists (engine/voice.ts): a non-storyteller's lists name only
 * storytellers and players their view already lists, plus the opaque
 * listener ids of spectators in the same place, and only in `hearers`.
 * Listener ids appear nowhere else in the view.
 */
function checkVoice(state: GameState, viewer: string, v: GameView) {
  const member = state.members[viewer];
  if (!member) {
    expect(v.voice).toBeNull();
    return;
  }
  const voice = v.voice!;
  const visible = new Set(
    v.members.filter((m) => m.kind !== "spectator").map((m) => m.id),
  );
  const here = locationOf(state, viewer);
  const own = state.voiceListeners.find((e) => e.member === viewer);
  const listenersHere = new Set(
    state.voiceListeners
      .filter((e) => e.at === here && e.member !== viewer)
      .map((e) => e.id),
  );
  if (member.kind === "spectator") {
    expect(voice.identity).toBe(own?.id ?? null);
    expect(voice.canPublish).toBe(false);
    expect(voice.hearers).toEqual([]);
    expect(voice.canPublishVideo).toBe(false);
    expect(voice.viewers).toEqual([]);
  } else {
    expect(voice.identity).toBe(viewer);
    expect(voice.canPublish).toBe(true);
  }
  checkPeek(state, viewer, voice);
  for (const id of voice.hearing) expect(visible.has(id), id).toBe(true);
  for (const id of voice.hearers) {
    if (id === PEEK_IDENTITY) continue;
    expect(visible.has(id) || listenersHere.has(id), id).toBe(true);
  }
  checkVideo(state, viewer, voice, visible, listenersHere);
  // other listener ids only ever in the allow lists
  const others = state.voiceListeners
    .map((e) => e.id)
    .filter((id) => id !== voice.identity);
  const rest = [
    ...stringsIn({ ...v, voice: { ...voice, hearers: [], viewers: [] } }),
  ];
  for (const id of others) expect(rest, id).not.toContain(id);
}

/**
 * Cameras (#129): by day anyone may watch anyone's camera, so the lists
 * name only people the view lists, and listener ids. At night nobody sees
 * or is seen, except people in the same private conversation with a
 * storyteller in it (worked out here from the state, not from voice.ts).
 * Switched-off cameras are published by nobody and seen by nobody.
 */
function checkVideo(
  state: GameState,
  viewer: string,
  voice: NonNullable<GameView["voice"]>,
  visible: Set<string>,
  listenersHere: Set<string>,
) {
  const allListeners = new Set(state.voiceListeners.map((e) => e.id));
  for (const id of voice.seeing) expect(visible.has(id), id).toBe(true);
  for (const id of voice.viewers) {
    if (id === PEEK_IDENTITY) continue;
    expect(visible.has(id) || allListeners.has(id), id).toBe(true);
  }
  if (!voice.canPublishVideo) expect(voice.viewers).toEqual([]);
  const { off, blocked } = state.public.cameras;
  if (off) {
    expect(voice.canPublishVideo).toBe(false);
    expect(voice.seeing).toEqual([]);
  }
  if (blocked.includes(viewer)) expect(voice.canPublishVideo).toBe(false);
  for (const id of blocked) expect(voice.seeing).not.toContain(id);
  if (state.public.phase.time !== "night") return;
  const here = locationOf(state, viewer);
  const conversation =
    here !== null && Object.hasOwn(state.conversations.byId, here)
      ? state.conversations.byId[here]
      : null;
  const withST = conversation?.members.some(
    (m) => state.members[m]?.kind === "storyteller",
  );
  if (!conversation || !withST) {
    expect(voice.canPublishVideo, "camera at night").toBe(false);
    expect(voice.seeing, "seeing at night").toEqual([]);
    return;
  }
  for (const id of voice.seeing) {
    expect(conversation.members, id).toContain(id);
  }
  for (const id of voice.viewers) {
    if (id === PEEK_IDENTITY) continue;
    expect(conversation.members.includes(id) || listenersHere.has(id), id).toBe(
      true,
    );
  }
}

/**
 * The Wraith's hidden identity (#395), worked out here from the state: a
 * storyteller's or player's allow lists (microphone, and camera while they
 * may publish one) name it exactly when they're in a night chat with a
 * storyteller and a player, whoever they are and whatever the Wraith does,
 * so it says nothing. Only a Wraith listening in now gets the hidden
 * connection itself, which takes the speakers of the night chats it isn't
 * in.
 */
function checkPeek(
  state: GameState,
  viewer: string,
  voice: NonNullable<GameView["voice"]>,
) {
  const kindOf = (m: string) => state.members[m]?.kind;
  const here = locationOf(state, viewer);
  const c =
    here !== null && Object.hasOwn(state.conversations.byId, here)
      ? state.conversations.byId[here]
      : null;
  const nightChat =
    state.public.phase.time === "night" &&
    !!c &&
    c.members.some((m) => kindOf(m) === "storyteller") &&
    c.members.some((m) => kindOf(m) === "player");
  const speaks = kindOf(viewer) !== "spectator";
  expect(voice.hearers.includes(PEEK_IDENTITY), "peek hears").toBe(
    speaks && nightChat,
  );
  expect(voice.viewers.includes(PEEK_IDENTITY), "peek sees").toBe(
    voice.canPublishVideo && nightChat,
  );
  const seat = state.public.seats.find(
    (s) => state.public.seatsById[s].occupant === viewer,
  );
  const listening =
    kindOf(viewer) === "player" &&
    state.public.phase.time === "night" &&
    state.wraith.style === "voice" &&
    Object.hasOwn(state.wraith.listening, viewer) &&
    state.grimoire.characterRules.wraith === true &&
    seat !== undefined &&
    state.grimoire.roles[seat]?.roleId === "wraith";
  if (!listening) {
    expect(voice.peek ?? null, "a hidden connection").toBeNull();
    return;
  }
  const heard = Object.values(state.conversations.byId)
    .filter(
      (x) =>
        !x.members.includes(viewer) &&
        x.members.some((m) => kindOf(m) === "storyteller") &&
        x.members.some((m) => m !== viewer && kindOf(m) === "player"),
    )
    .flatMap((x) => x.members)
    .sort();
  expect(voice.peek?.identity).toBe(PEEK_IDENTITY);
  expect(voice.peek?.hearing).toEqual(heard);
  for (const id of voice.peek?.seeing ?? []) expect(heard).toContain(id);
}

describe("views never leak", () => {
  it("shows players the avatars of storytellers and players, never a spectator's (#150)", () => {
    const state = run([]);
    expect(state.members.spec.avatar).toEqual(avatarOf("spec"));
    for (const viewer of ["p1", "p2", "nobody"]) {
      const v = view(state, viewer);
      const avatars = Object.fromEntries(
        v.members.map((m) => [m.id, m.avatar?.src]),
      );
      expect(avatars).toEqual({
        st: avatarOf("st").src,
        p1: avatarOf("p1").src,
        p2: avatarOf("p2").src,
        p3: avatarOf("p3").src,
      });
      expect(JSON.stringify(v)).not.toContain(AVATAR_KEYS.spec);
    }
    // the spectator sees their own; storytellers see everyone's
    expect(view(state, "spec").me?.avatar).toEqual(avatarOf("spec"));
    expect(
      view(state, "st").members.find((m) => m.id === "spec")?.avatar,
    ).toEqual(avatarOf("spec"));
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("shows players the pronouns of storytellers and players, never a spectator's (#307)", () => {
    const state = run([]);
    expect(state.members.spec.pronouns).toBe(pronounsOf("spec"));
    for (const viewer of ["p1", "p2", "nobody"]) {
      const v = view(state, viewer);
      expect(
        Object.fromEntries(v.members.map((m) => [m.id, m.pronouns])),
      ).toEqual({
        st: pronounsOf("st"),
        p1: pronounsOf("p1"),
        p2: pronounsOf("p2"),
        p3: pronounsOf("p3"),
      });
      expect(JSON.stringify(v)).not.toContain(pronounsOf("spec"));
    }
    // the spectator sees their own; storytellers see everyone's
    expect(view(state, "spec").me?.pronouns).toBe(pronounsOf("spec"));
    expect(
      view(state, "st").members.find((m) => m.id === "spec")?.pronouns,
    ).toBe(pronounsOf("spec"));
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("hides a player's pronouns once they step down to spectate (#307)", () => {
    const state = run([
      [as("st"), { type: "requestPromotion", member: "p1" }],
      [as("p1"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("p1"), { type: "stepDown" }],
    ]);
    expect(state.members.p1.kind).toBe("spectator");
    expect(state.public.seatsById.s1.occupant).toBeNull();
    for (const viewer of ["p2", "p3", "nobody"]) {
      expect(JSON.stringify(view(state, viewer))).not.toContain(
        pronounsOf("p1"),
      );
    }
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("hides a player's avatar once they step down to spectate, and shows a spectator's once promoted", () => {
    const state = run([
      [as("st"), { type: "requestPromotion", member: "p1" }],
      [as("p1"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("p1"), { type: "stepDown" }],
    ]);
    expect(state.members.p1.kind).toBe("spectator");
    expect(JSON.stringify(view(state, "p2"))).not.toContain(AVATAR_KEYS.p1);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  // Scenarios the random search must not depend on finding by chance.
  it("keeps vote history out of a revealed grimoire", () => {
    const state = run([
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("st"), { type: "endNomination", record: true }],
      [as("st"), { type: "revealGrimoire" }],
    ]);
    expect(state.grimoire.voteHistory).toHaveLength(1);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("shows everyone who is on the block, but no ballots or vote history (#297)", () => {
    const state = run([
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p3"), { type: "vote", seat: "s3", value: 1 }],
      [as("st"), { type: "endNomination", record: true }],
      [as("st"), { type: "setPhase", time: "night" }],
    ]);
    // night starts a new day: nobody on the block yet
    expect(view(state, "p2").block).toEqual({
      onBlock: null,
      highest: null,
      tied: false,
    });
    const earlier = structuredClone(state);
    earlier.public.phase = { time: "day", number: 0 };
    for (const viewer of ["p2", "spec", "nobody"]) {
      const v = view(earlier, viewer);
      expect(v.block).toEqual({
        onBlock: { seat: "s2", name: "Bob", votes: 2 },
        highest: 2,
        tied: false,
      });
      // the voters' names reach no one through it
      expect(v.grimoire).toBeNull();
      expect(v.ballots.votes).toEqual({});
    }
    for (const viewer of MEMBERS) checkView(state, viewer);
    for (const viewer of MEMBERS) checkView(earlier, viewer);
  });

  it("keeps the block from players after a secret vote today (#297)", () => {
    const state = run([
      [as("st"), { type: "setSetting", key: "secretVote", value: true }],
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p3"), { type: "vote", seat: "s3", value: 1 }],
      [as("st"), { type: "endNomination", record: true }],
    ]);
    for (const viewer of ["p1", "p2", "spec", "nobody"]) {
      expect(view(state, viewer).block).toBeNull();
    }
    expect(view(state, "st").block?.onBlock?.votes).toBe(2);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("shows a player only their own ballot in a secret vote", () => {
    const state = run([
      [as("st"), { type: "setSetting", key: "secretVote", value: true }],
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("p3"), { type: "vote", seat: "s3", value: 1 }],
    ]);
    expect(Object.keys(view(state, "p1").ballots.votes)).toEqual(["s1"]);
    expect(view(state, "spec").ballots.votes).toEqual({});
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("a secret vote's spent ghost votes show to the others only at nightfall (#361, #356)", () => {
    // s1 is dead; voting order after the nominee s2: s3, s4, s1, s2.
    // Decision (#356): players mustn't see the votes, so a token a secret
    // vote spends shows only to its own player (and storytellers) until
    // night falls; then to everyone, as a physical token would by then.
    const secretVote = (dead: 0 | 1, living: 0 | 1, ...after: Step[]) =>
      run([
        [as("st"), { type: "setDead", seat: "s1", isDead: true }],
        [as("st"), { type: "setSetting", key: "secretVote", value: true }],
        [as("st"), { type: "nominate", nominator: "s3", nominee: "s2" }],
        [as("p1"), { type: "vote", seat: "s1", value: dead }],
        [as("p3"), { type: "vote", seat: "s3", value: living }],
        [as("st"), { type: "startVote", countdown: false }],
        ...Array.from(
          { length: 4 },
          (): Step => [SYSTEM, { type: "tickVote" }],
        ),
        [as("st"), { type: "endNomination" }],
        ...after,
      ]);
    const both = secretVote(1, 1);
    expect(both.grimoire.voteHistory[0]).toMatchObject({
      secret: true,
      count: 2,
    });
    expect(both.public.seatsById.s1.ghostVoteUsed).toBe(true);
    expect(both.grimoire.secretGhostVotes).toEqual(["s1"]);
    // the dead player and the storyteller see it spent
    expect(view(both, "p1").public.seatsById.s1.ghostVoteUsed).toBe(true);
    expect(view(both, "st").public.seatsById.s1.ghostVoteUsed).toBe(true);
    for (const viewer of ["p2", "p3", "spec", "nobody"]) {
      const seen = view(both, viewer);
      expect(seen.public.seatsById.s1.ghostVoteUsed).toBe(false);
      expect(seen.ballots.votes).toEqual({});
      expect(seen.grimoire).toBeNull();
      expect(seen.block).toBeNull();
      // nobody's vote changes anything anyone else sees
      expect(view(secretVote(1, 0), viewer)).toEqual(seen);
      expect(view(secretVote(0, 1), viewer)).toEqual(seen);
      expect(view(secretVote(0, 0), viewer)).toEqual(seen);
    }
    // at nightfall the spent token shows to everyone
    const night = secretVote(1, 1, [
      as("st"),
      { type: "setPhase", time: "night" },
    ]);
    expect(night.grimoire.secretGhostVotes).toEqual([]);
    for (const viewer of MEMBERS) {
      expect(view(night, viewer).public.seatsById.s1.ghostVoteUsed).toBe(true);
    }
    // a token given back is simply unspent, for everyone
    const restored = secretVote(1, 1, [
      as("st"),
      { type: "setGhostVoteUsed", seat: "s1", used: false },
    ]);
    expect(restored.grimoire.secretGhostVotes).toEqual([]);
    for (const viewer of MEMBERS) checkView(both, viewer);
    for (const viewer of MEMBERS) checkView(night, viewer);
    for (const viewer of MEMBERS) checkView(restored, viewer);
  });

  it("an open vote's spent ghost votes show at once (#361)", () => {
    const state = run([
      [as("st"), { type: "setDead", seat: "s1", isDead: true }],
      [as("st"), { type: "nominate", nominator: "s3", nominee: "s2" }],
      [as("p1"), { type: "vote", seat: "s1", value: 1 }],
      [as("st"), { type: "endNomination", record: true }],
    ]);
    expect(state.grimoire.secretGhostVotes).toEqual([]);
    for (const viewer of MEMBERS) {
      expect(view(state, viewer).public.seatsById.s1.ghostVoteUsed).toBe(true);
    }
  });

  it("keeps a hand raised in a secret vote to the ballot (#291)", () => {
    const state = run([
      [as("p3"), { type: "raiseHand", seat: "s3", raised: true }],
      [as("st"), { type: "setSetting", key: "secretVote", value: true }],
      [as("st"), { type: "nominate", nominator: "s1", nominee: "s2" }],
      [as("p1"), { type: "raiseHand", seat: "s1", raised: true }],
    ]);
    expect(state.ballots.votes).toEqual({ s1: 1 });
    expect(view(state, "p1").ballots.votes).toEqual({ s1: 1 });
    for (const viewer of ["p2", "p3", "spec"]) {
      const v = view(state, viewer);
      expect(v.ballots.votes).toEqual({});
      expect(v.public.seatsById.s1.handRaised).toBe(false);
      // the hand p3 raised before the nomination was lowered, not counted
      expect(v.public.seatsById.s3.handRaised).toBe(false);
    }
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("never shows players a spectator in a conversation, or a storyteller who stepped down", () => {
    const state = run([
      [as("st"), { type: "startConversation", with: ["p1", "p2"] }],
      [as("p1"), { type: "respondToInvite", invite: "i6", accept: true }],
      [as("p2"), { type: "respondToInvite", invite: "i7", accept: true }],
      [as("spec"), { type: "enterConversation", conversation: "c5" }],
      [as("p3"), { type: "requestToJoin", conversation: "c5" }],
      [as("st"), { type: "requestPromotion", member: "p3" }],
      [as("st"), { type: "stepDown" }],
    ]);
    expect(state.conversations.byId.c5.members).toEqual(["p1", "p2"]);
    expect(state.spectatorLocations).toEqual({ spec: "c5" });
    expect(state.conversations.joinRequests).toHaveLength(1);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("a recall (#244) tells nobody in the square that someone is with the storyteller at night", () => {
    // night: the storyteller talks with p1, the spectator listens in
    const away = run([
      [as("st"), { type: "setPhase", time: "night" }],
      [as("st"), { type: "startConversation", with: ["p1"] }],
      [as("p1"), { type: "respondToInvite", invite: "i6", accept: true }],
      [as("spec"), { type: "enterConversation", conversation: "c5" }],
    ]);
    expect(locationOf(away, "p1")).toBe("c5");
    // the same night with nobody away
    const home = run([[as("st"), { type: "setPhase", time: "night" }]]);

    const recalled = apply(away, as("st"), { type: "recallToTownSquare" });
    expect(recalled.ok).toBe(true);
    if (!recalled.ok) return;
    // only those away hear it, each their own; nobody in the square is named
    expect(recalled.effects).toEqual([
      { type: "notify", to: "p1", reason: "recall" },
      { type: "notify", to: "spec", reason: "recall" },
    ]);
    // and nothing changes for anyone but the version (hosts send a view
    // only when it changed apart from that, server/hub/views.js): a player
    // in the square gets nothing, as when there was nobody to recall
    // (refused, unseen)
    const unversioned = (s: GameState) => ({ ...s, version: 0 });
    expect(unversioned(recalled.state)).toEqual(unversioned(away));
    for (const viewer of ["p2", "p3"]) {
      expect({ ...view(recalled.state, viewer), version: 0 }).toEqual({
        ...view(away, viewer),
        version: 0,
      });
      checkView(recalled.state, viewer);
    }
    const none = apply(home, as("st"), { type: "recallToTownSquare" });
    expect(none.ok).toBe(false);
  });

  it("a player with the storyteller at night is, to other players, in the town square (#246)", () => {
    // the same night, the storyteller talking with p1 or with p2: what p3
    // sees can't tell which (so their seat cards dim for neither)
    const withPlayer = (p: string) =>
      run([
        [as("st"), { type: "setPhase", time: "night" }],
        [as("st"), { type: "startConversation", with: [p] }],
        [as(p), { type: "respondToInvite", invite: "i6", accept: true }],
      ]);
    const one = withPlayer("p1");
    const two = withPlayer("p2");
    expect(locationOf(one, "p1")).toBe("c5");
    expect(locationOf(two, "p2")).toBe("c5");
    const seen = view(one, "p3");
    // the storyteller is busy, with nobody that p3 can see
    expect(seen.conversations.byId).toEqual({
      c5: { id: "c5", members: ["st"], createdBy: "st" },
    });
    expect(seen.roomOccupants).toEqual({});
    expect({ ...seen, version: 0 }).toEqual({
      ...view(two, "p3"),
      version: 0,
    });
    checkView(one, "p3");
    checkView(two, "p3");
  });

  it("keeps the spectator room and other players' DMs out of players' views", () => {
    const send = (
      from: string,
      channel: "public" | "neighbour" | "storyteller" | "spectators",
      to?: string,
    ): Step => [
      as(from),
      {
        type: "sendMessage",
        channel,
        ...(to ? { to } : {}),
        text: chatText(channel, from, to),
      },
    ];
    const state = run([
      send("spec", "spectators"),
      send("st", "spectators"),
      send("p1", "neighbour", "p2"),
      send("p2", "neighbour", "p3"),
      send("p3", "storyteller"),
      send("st", "storyteller", "p1"),
      send("st", "public"),
      send("p2", "public"),
    ]);
    expect(Object.keys(state.chat).sort()).toEqual([
      "dm:p1:p2",
      "dm:p2:p3",
      "public",
      "spectators",
      "st:p1",
      "st:p3",
    ]);
    expect(Object.keys(view(state, "p1").chat).sort()).toEqual([
      "dm:p1:p2",
      "public",
      "st:p1",
    ]);
    expect(Object.keys(view(state, "spec").chat).sort()).toEqual([
      "public",
      "spectators",
    ]);
    expect(Object.keys(view(state, "nobody").chat)).toEqual(["public"]);
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("never shows players the id of a storyteller who chatted, then became a spectator", () => {
    const state = run([
      [as("st"), { type: "requestPromotion", member: "p1" }],
      [as("p1"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("p1"), { type: "sendMessage", channel: "public", text: "hi" }],
      [
        as("p1"),
        { type: "sendMessage", channel: "storyteller", to: "p2", text: "psst" },
      ],
      [as("p1"), { type: "stepDown" }],
    ]);
    expect(state.members.p1.kind).toBe("spectator");
    expect(state.chat.public.messages[0]).toMatchObject({
      from: null,
      name: "Alice",
      kind: "storyteller",
    });
    for (const viewer of MEMBERS) checkView(state, viewer);
  });

  it("a storyteller who stepped down, was removed as one, or left the game reads the same in chat", () => {
    // the spectator becomes a co-storyteller and writes to everyone, then
    // stops being one in three ways; players must not tell them apart
    const chatted: Step[] = [
      [as("st"), { type: "requestPromotion", member: "spec" }],
      [as("spec"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("spec"), { type: "sendMessage", channel: "public", text: "hi all" }],
      [
        as("spec"),
        { type: "sendMessage", channel: "storyteller", to: "p2", text: "psst" },
      ],
      [as("p2"), { type: "sendMessage", channel: "storyteller", text: "ok" }],
    ];
    const endings: Step[] = [
      [as("spec"), { type: "stepDown" }],
      [as("st"), { type: "removeStoryteller", member: "spec" }],
      [SYSTEM, { type: "removeMember", member: "spec" }],
    ];
    const states = endings.map((ending) => run([...chatted, ending]));
    expect(states[0].members.spec.kind).toBe("spectator");
    expect(states[1].members.spec.kind).toBe("spectator");
    expect(states[2].members.spec).toBeUndefined();
    for (const viewer of ["p1", "p2", "p3", "nobody"]) {
      const [a, b, c] = states.map((s) => view(s, viewer).chat);
      expect(b, viewer).toEqual(a);
      expect(c, viewer).toEqual(a);
    }
    // attributed by name, without an id, whatever happened
    expect(view(states[0], "p2").chat["st:p2"].messages[0]).toMatchObject({
      from: null,
      name: "Spectator",
      kind: "storyteller",
    });
    for (const state of states) {
      for (const viewer of MEMBERS) checkView(state, viewer);
    }
  });

  it("a storyteller's raised hand (#277) never names them once they stop being one", () => {
    const raised: Step[] = [
      [as("st"), { type: "requestPromotion", member: "spec" }],
      [as("spec"), { type: "respondToPromotion", request: "r5", accept: true }],
      [as("spec"), { type: "raiseStorytellerHand", raised: true }],
      [as("st"), { type: "setPhase", time: "night" }],
    ];
    const up = run(raised);
    expect(view(up, "p1").public.storytellerHands).toEqual(["spec"]);
    const endings: Step[] = [
      [as("spec"), { type: "stepDown" }],
      [as("st"), { type: "removeStoryteller", member: "spec" }],
      [SYSTEM, { type: "removeMember", member: "spec" }],
    ];
    for (const ending of endings) {
      const state = run([...raised, ending]);
      expect(state.public.storytellerHands).toEqual([]);
      for (const viewer of MEMBERS) checkView(state, viewer);
    }
  });

  it("a removed member's id, kept in thread keys, reaches no player or spectator", () => {
    const state = run([
      [as("p1"), { type: "sendMessage", channel: "public", text: "a" }],
      [as("p1"), { type: "sendMessage", channel: "storyteller", text: "b" }],
      [
        as("p1"),
        { type: "sendMessage", channel: "neighbour", to: "p2", text: "c" },
      ],
      [
        as("st"),
        { type: "sendMessage", channel: "storyteller", to: "p1", text: "d" },
      ],
      [SYSTEM, { type: "removeMember", member: "p1" }],
    ]);
    // the stored state and storytellers keep the keys (like vote history)
    expect(Object.keys(state.chat)).toEqual(
      expect.arrayContaining(["st:p1", "dm:p1:p2"]),
    );
    expect(Object.keys(view(state, "st").chat)).toContain("dm:p1:p2");
    for (const viewer of ["p2", "p3", "spec", "nobody"]) {
      const seen = [...stringsIn(view(state, viewer))];
      expect(
        seen.filter((s) => s.includes("p1")),
        viewer,
      ).toEqual([]);
    }
  });

  it("for any command sequence, every non-storyteller view respects its partitions", () => {
    fc.assert(
      fc.property(
        // size "max": lengths spread over 0..40 instead of fast-check's
        // default bias towards short arrays, so multi-step leaks (nominate,
        // end, reveal) are found every run rather than most runs. Guided
        // steps take it deep into conversations (see arbitraries/conversations.ts)
        fc.array(stepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          const state = run(steps);
          for (const viewer of MEMBERS) checkView(state, viewer);
        },
      ),
      { numRuns: 500 },
    );
  }, 30_000); // 500 long runs: about 1.5 s locally, over 5 s on CI with coverage

  // #163: a leak in a state that a later step undoes (a nomination ended, a
  // conversation left) would never be seen by the final-state check above
  it("for any command sequence, every intermediate view respects its partitions too", () => {
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          run(steps, (state) => {
            for (const viewer of MEMBERS) checkView(state, viewer);
          });
        },
      ),
      { numRuns: 200 },
    );
  }, 60_000);

  // #352: an unrevealed roshambo choice reaches nobody's view but the
  // chooser's own; storytellers are no exception
  it("for any command sequence, no view (storytellers' included) holds someone else's unrevealed roshambo choice", () => {
    let pending = 0;
    fc.assert(
      fc.property(
        fc.array(roshamboStepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          run(steps, (state) => {
            const hidden = Object.keys(state.roshamboChoices);
            if (hidden.length) pending++;
            for (const viewer of MEMBERS) {
              checkRoshamboHidden(state, viewer);
              checkView(state, viewer);
            }
          });
        },
      ),
      { numRuns: 200 },
    );
    // the search really reaches a round with a choice waiting
    expect(pending).toBeGreaterThan(20);
  }, 60_000);

  it("for any command sequence, roshambo choices are revealed together, by the second choice, as chosen", () => {
    let reveals = 0;
    fc.assert(
      fc.property(
        fc.array(roshamboStepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          play(run([]), steps, (next, prev, [actor, command]) => {
            const before = prev.public.roshambo?.last ?? null;
            const after = next.public.roshambo?.last ?? null;
            const sameGame =
              prev.public.roshambo?.id === next.public.roshambo?.id;
            const fresh =
              after !== null &&
              (!sameGame || JSON.stringify(after) !== JSON.stringify(before));
            if (!fresh) return;
            // a new round was revealed: by its second participant choosing,
            // with the first's hidden choice and this one, in one update
            reveals++;
            const r = prev.public.roshambo!;
            expect(command.type).toBe("chooseRoshambo");
            if (command.type !== "chooseRoshambo") return;
            const by = actor.kind === "member" ? actor.id : "";
            const side = by === r.players.a ? "a" : "b";
            const other = side === "a" ? "b" : "a";
            expect(r.players[side]).toBe(by);
            expect(r.chosen[side]).toBe(false);
            expect(r.chosen[other]).toBe(true);
            expect(after[side]).toBe(command.choice);
            expect(after[other]).toBe(prev.roshamboChoices[r.players[other]]);
            expect(after.round).toBe(r.round);
            // ...and the choices are hidden again for the next round
            expect(next.roshamboChoices).toEqual({});
          });
        },
      ),
      { numRuns: 200 },
    );
    expect(reveals).toBeGreaterThan(10);
  }, 60_000);

  it("shows nobody a roshambo choice until both are in, then everyone both", () => {
    let state = run([
      [as("st"), { type: "startRoshambo", a: "s1", b: "s2" }],
      [as("p1"), { type: "chooseRoshambo", choice: "scissors" }],
    ]);
    for (const viewer of [...MEMBERS, null]) {
      const v = view(state, viewer);
      const json = JSON.stringify(v);
      if (viewer === "p1") {
        expect(v.roshamboChoice).toBe("scissors");
      } else {
        expect(v.roshamboChoice, String(viewer)).toBeNull();
        expect(json, String(viewer)).not.toContain("scissors");
      }
      // everyone sees that p1 has chosen, and nothing more
      expect(v.public.roshambo).toMatchObject({
        chosen: { a: true, b: false },
        last: null,
      });
    }
    state = must(state, as("p2"), { type: "chooseRoshambo", choice: "paper" });
    for (const viewer of [...MEMBERS, null]) {
      const v = view(state, viewer);
      expect(v.roshamboChoice).toBeNull();
      expect(v.public.roshambo?.last).toEqual({
        round: 1,
        a: "scissors",
        b: "paper",
        winner: "a",
      });
    }
  });

  // #242: a character becomes public only when a storyteller reveals that
  // seat (revealSeat) or the whole grimoire (revealGrimoire); nothing else
  // anyone sends adds a seat to public.revealedRoles
  it("for any command sequence, characters become public only when a storyteller reveals them", () => {
    let reveals = 0;
    // the end of the game and reveals, often enough to be found: by anyone,
    // at any point, mixed with everything else
    const endingArb: fc.Arbitrary<Step> = fc.tuple(
      actorArb,
      fc.oneof(
        fc.constant<Command>({ type: "endGame", winner: "evil" }),
        fc.constant<Command>({ type: "revealGrimoire" }),
        seatArb.map((seat): Command => ({ type: "revealSeat", seat })),
      ),
    );
    fc.assert(
      fc.property(
        fc.array(
          fc.oneof(
            { arbitrary: stepArb, weight: 4 },
            { arbitrary: endingArb, weight: 1 },
          ),
          { maxLength: 40, size: "max" },
        ),
        (steps) => {
          // characters on three seats to reveal
          const start = run([
            [as("st"), { type: "assignRole", seat: "s1", roleId: "GRIM-a" }],
            [as("st"), { type: "assignRole", seat: "s2", roleId: "GRIM-b" }],
            [as("st"), { type: "assignRole", seat: "s3", roleId: "GRIM-c" }],
          ]);
          play(start, steps, (next, state, [actor, command]) => {
            const before = Object.keys(state.public.revealedRoles);
            const added = Object.keys(next.public.revealedRoles).filter(
              (seat) => !before.includes(seat),
            );
            // (once the whole grimoire is public, a character the
            // storytellers add is public too)
            if (added.length && !state.grimoire.revealed) {
              reveals++;
              expect(actor.kind).toBe("member");
              const by = actor.kind === "member" ? actor.id : "";
              expect(state.members[by]?.kind).toBe("storyteller");
              if (command.type === "revealSeat") {
                expect(added).toEqual([command.seat]);
              } else {
                expect(command.type).toBe("revealGrimoire");
              }
            }
          });
        },
      ),
      { numRuns: 300 },
    );
    // the search really reveals characters, one by one and all at once
    expect(reveals).toBeGreaterThan(10);
  }, 60_000);

  it("shows players and spectators a revealed seat's character, and no other", () => {
    const state = run([
      [as("st"), { type: "assignRole", seat: "s1", roleId: "GRIM-imp" }],
      [as("st"), { type: "assignRole", seat: "s2", roleId: "GRIM-chef" }],
      [as("st"), { type: "setAlignment", seat: "s1", alignment: 2 }],
      [
        as("st"),
        {
          type: "addReminder",
          seat: "s1",
          reminder: { roleId: "imp", text: "REM-x" },
        },
      ],
      [as("st"), { type: "endGame", winner: "good" }],
      [as("st"), { type: "revealSeat", seat: "s1" }],
    ]);
    for (const viewer of ["p1", "p2", "p3", "spec", "nobody"]) {
      const v = view(state, viewer);
      expect(v.public.revealedRoles).toEqual({
        s1: { roleId: "GRIM-imp", alignment: 2 },
      });
      expect(v.grimoire).toBeNull();
      expect(JSON.stringify(v)).not.toMatch(/GRIM-chef|REM-x/);
      checkView(state, viewer);
    }
  });

  it("the random search reaches conversations, with spectators and at night, and public rooms", () => {
    const seen = {
      conversation: 0,
      spectator: 0,
      night: 0,
      invite: 0,
      moreInvited: 0,
      room: 0,
      // a spectator in a room: hidden from players
      hiddenInRoom: 0,
      // the storytellers' camera switches (#129); night video in a
      // storyteller conversation is too rare here: tests/engine/video.test.ts
      cameraBlocked: 0,
      camerasOff: 0,
      hiddenAtNight: 0,
      // someone added mid-game (#163): a second spectator or a late joiner
      lateJoiner: 0,
      // the Matron's rule (#349): on, switched off, and on while a
      // conversation (so one with a storyteller) goes on
      matron: 0,
      matronOff: 0,
      matronTalking: 0,
      // the Organ Grinder's hidden rule (#356): on, and switched off (votes
      // under it: tests/engine/organGrinder.test.ts)
      organGrinder: 0,
      organGrinderOff: 0,
      // the Voudon's rules (#350): on, and off (switched, or the Voudon dead)
      voudon: 0,
      voudonOff: 0,
    };
    const samples = fc.sample(
      fc.array(stepArb, { maxLength: 40, size: "max" }),
      { numRuns: 2000, seed: 7 },
    );
    for (const steps of samples) {
      const state = run(steps);
      if (["nobody", "spec2"].some((id) => Object.hasOwn(state.members, id))) {
        seen.lateJoiner++;
      }
      const talk = Object.values(state.conversations.byId);
      if (talk.some((c) => c.members.length >= 2)) seen.conversation++;
      if (Object.keys(state.spectatorLocations).length) seen.spectator++;
      const inRooms = Object.keys(state.roomOccupants);
      if (inRooms.length) seen.room++;
      if (inRooms.some((m) => state.members[m].kind === "spectator")) {
        seen.hiddenInRoom++;
      }
      if (talk.length && state.public.phase.time === "night") seen.night++;
      // #164: at night, a player in a conversation another player isn't in
      if (
        state.public.phase.time === "night" &&
        talk.some(
          (c) =>
            c.members.some((m) => state.members[m].kind === "player") &&
            PLAYERS.some(
              (p) =>
                state.members[p]?.kind === "player" && !c.members.includes(p),
            ),
        )
      ) {
        seen.hiddenAtNight++;
      }
      if (state.conversations.invites.length) seen.invite++;
      if (state.public.cameras.blocked.length) seen.cameraBlocked++;
      if (state.public.cameras.off) seen.camerasOff++;
      if (state.public.characterRules.matron === true) {
        seen.matron++;
        if (talk.length) seen.matronTalking++;
      }
      if (state.public.characterRules.matron === false) seen.matronOff++;
      const grinder = state.grimoire.characterRules.organGrinder;
      if (grinder === true) seen.organGrinder++;
      if (grinder === false) seen.organGrinderOff++;
      const voudon = state.public.characterRules.voudon;
      if (voudon === true) seen.voudon++;
      if (voudon === false) seen.voudonOff++;
      // invites into a conversation already going on (inviteToConversation)
      if (
        state.conversations.invites.some(
          (i) => state.conversations.byId[i.conversation]?.members.length >= 2,
        )
      ) {
        seen.moreInvited++;
      }
    }
    for (const [what, count] of Object.entries(seen)) {
      expect(count, what).toBeGreaterThan(10);
    }
  }, 40_000); // 2000 long runs: several seconds on CI with coverage

  it("the random search reaches every chat channel, and removals", () => {
    const seen = { dm: 0, st: 0, spectators: 0, public: 0, removed: 0 };
    const samples = fc.sample(
      fc.array(stepArb, { maxLength: 40, size: "max" }),
      { numRuns: 300, seed: 2 },
    );
    for (const steps of samples) {
      const state = run(steps);
      const ids = Object.keys(state.chat);
      if (ids.some((id) => id.startsWith("dm:"))) seen.dm++;
      if (ids.some((id) => id.startsWith("st:"))) seen.st++;
      if (ids.includes("spectators")) seen.spectators++;
      if (ids.includes("public")) seen.public++;
      const all = Object.values(state.chat).flatMap((t) => t.messages);
      if (all.some((m) => m.removed)) seen.removed++;
    }
    for (const count of Object.values(seen)) expect(count).toBeGreaterThan(10);
  });

  it("storytellers never see players' notebooks", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(actorArb, commandArb), { maxLength: 40 }),
        (steps) => {
          const state = run(steps);
          for (const st of Object.values(state.members).filter(
            (m) => m.kind === "storyteller",
          )) {
            const v = view(state, st.id);
            expect(JSON.stringify(v)).not.toMatch(/NOTE-p\d/);
          }
        },
      ),
      { numRuns: 200 },
    );
  });

  // #333: a neighbour message leaves a public trace (public.whispers); a
  // message to or from a storyteller, or in the spectator room, none at all
  // #389: night privacy is absolute. A wake, its answer, its dismissal and
  // clearing the log change no view but the storytellers' and those of the
  // players whose wakes changed: not even a timing (the server sends only
  // changed views, so the others get nothing at all)
  it("for any command sequence, a wake changes nobody's view but its own player's and the storytellers'", () => {
    let woken = 0;
    let answered = 0;
    fc.assert(
      fc.property(
        fc.array(wakeStepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          play(run([]), steps, (next, prev, [, command]) => {
            for (const viewer of MEMBERS) checkView(next, viewer);
            if (
              !["sendWake", "answerWake", "dismissWake", "clearWakes"].includes(
                command.type,
              )
            ) {
              return;
            }
            if (command.type === "sendWake") woken++;
            if (command.type === "answerWake") answered++;
            const key = (w: { id: number; to: string }) => `${w.id}:${w.to}`;
            const was = new Map(
              prev.wakes.map((w) => [key(w), JSON.stringify(w)]),
            );
            const now = new Map(
              next.wakes.map((w) => [key(w), JSON.stringify(w)]),
            );
            const touched = new Set<string>();
            for (const w of [...prev.wakes, ...next.wakes]) {
              if (was.get(key(w)) !== now.get(key(w))) touched.add(w.to);
            }
            for (const viewer of MEMBERS) {
              if (next.members[viewer]?.kind === "storyteller") continue;
              if (touched.has(viewer)) continue;
              // a Wraith (#354) sees what its eyes let it: checkWakes
              if (
                Object.hasOwn(prev.wraith.modes, viewer) ||
                Object.hasOwn(next.wraith.modes, viewer)
              ) {
                continue;
              }
              expect(
                { ...view(next, viewer), version: 0 },
                `${command.type} seen by ${viewer}`,
              ).toEqual({ ...view(prev, viewer), version: 0 });
            }
          });
        },
      ),
      { numRuns: 200 },
    );
    // the search really wakes players and gets answers
    expect(woken).toBeGreaterThan(50);
    expect(answered).toBeGreaterThan(20);
  }, 60_000);

  // #354: the Wraith's eyes are its own secret. Switching them changes no
  // view but its own and the storytellers'; a wake changes no view but its
  // player's, the storytellers' and a Wraith's whose eyes were open (or
  // peeking) for it; and only the woken player and storytellers learn of a
  // catch (checkWakes, checkWraithHidden on every state)
  it("for any command sequence, the Wraith's eyes change nobody's view but its own and the storytellers'", () => {
    const seen = { switched: 0, peeked: 0, watched: 0, caught: 0 };
    fc.assert(
      fc.property(
        fc.array(wraithStepArb, { maxLength: 50, size: "max" }),
        (steps) => {
          play(run([]), steps, (next, prev, [actor, command]) => {
            for (const viewer of MEMBERS) checkView(next, viewer);
            const others = (except: Set<string>) => {
              for (const viewer of MEMBERS) {
                if (next.members[viewer]?.kind === "storyteller") continue;
                if (except.has(viewer)) continue;
                expect(
                  { ...view(next, viewer), version: 0 },
                  `${command.type} seen by ${viewer}`,
                ).toEqual({ ...view(prev, viewer), version: 0 });
              }
            };
            if (command.type === "setWraithMode") {
              if (actor.kind !== "member") return;
              seen.switched++;
              others(new Set([actor.id]));
              return;
            }
            if (
              !["sendWake", "answerWake", "dismissWake"].includes(command.type)
            ) {
              return;
            }
            const watching = new Set<string>();
            for (const member of Object.keys(next.wraith.modes)) {
              const eyes = eyesAt(next, member, next.version);
              if (eyes !== "closed") watching.add(member);
            }
            const woken = new Set(
              next.wakes
                .filter(
                  (w) => w.id === next.version || w.closedAt === next.version,
                )
                .map((w) => w.to),
            );
            if (command.type === "sendWake") {
              for (const member of watching) {
                const wakes = view(next, member).wakes.filter(
                  (w) => w.id === next.version && w.to !== member,
                );
                if (!wakes.length) continue;
                if (wakes[0].content) seen.watched++;
                else seen.peeked++;
              }
              seen.caught += next.wraith.rolls.filter(
                (r) => r.id === next.version && r.caught,
              ).length;
            }
            others(new Set([...watching, ...woken]));
          });
        },
      ),
      { numRuns: 300 },
    );
    // the search really has Wraiths peek, watch and get caught
    expect(seen.switched).toBeGreaterThan(50);
    expect(seen.peeked).toBeGreaterThan(5);
    expect(seen.watched).toBeGreaterThan(5);
    expect(seen.caught).toBeGreaterThan(0);
  }, 120_000);

  // #395: the Wraith in voice. Its eyes, the catch rolls and what the
  // storytellers are told change no view but the Wraith's own and the
  // storytellers': a storyteller's invite (or a chat already going on)
  // looks the same to every player whether a Wraith listens in or not.
  // Only a pull-in shows the Wraith, as a member of that chat.
  it("for any command sequence, a Wraith listening in on night chats changes nobody's view but its own and the storytellers'", () => {
    const seen = { listened: 0, rolled: 0, caught: 0, pulled: 0, back: 0 };
    const wraiths = (state: GameState) =>
      new Set(
        state.public.seats
          .filter((seat) => state.grimoire.roles[seat]?.roleId === "wraith")
          .map((seat) => state.public.seatsById[seat].occupant)
          .filter((m): m is string => m !== null),
      );
    fc.assert(
      fc.property(
        fc.array(wraithVoiceStepArb, { maxLength: 60, size: "max" }),
        (steps) => {
          play(run([]), steps, (next, prev, [actor, command]) => {
            for (const viewer of MEMBERS) checkView(next, viewer);
            const skip = new Set([...wraiths(prev), ...wraiths(next)]);
            const others = (a: GameState, b: GameState, what: string) => {
              for (const viewer of MEMBERS) {
                if (next.members[viewer]?.kind === "storyteller") continue;
                if (skip.has(viewer)) continue;
                expect(
                  { ...view(a, viewer), version: 0 },
                  `${what} seen by ${viewer}`,
                ).toEqual({ ...view(b, viewer), version: 0 });
              }
            };
            for (const member of Object.keys(next.wraith.pulled)) {
              if (!Object.hasOwn(prev.wraith.pulled, member)) seen.pulled++;
            }
            for (const member of Object.keys(prev.wraith.pulled)) {
              if (
                !Object.hasOwn(next.wraith.pulled, member) &&
                locationOf(next, member) === null
              ) {
                seen.back++;
              }
            }
            for (const member of MEMBERS) {
              if (view(next, member).voice?.peek?.hearing.length) {
                seen.listened++;
              }
            }
            const fresh = next.wraith.checks.filter(
              (k) =>
                !prev.wraith.checks.some(
                  (o) =>
                    o.conversation === k.conversation &&
                    o.to === k.to &&
                    o.wraith === k.wraith,
                ),
            );
            seen.rolled += fresh.filter((k) => k.why === "roll").length;
            seen.caught += fresh.filter(
              (k) => k.why === "roll" && k.pullIn,
            ).length;
            if (
              command.type === "setWraithMode" ||
              command.type === "setWraithStyle" ||
              command.type === "setWraithCatchChance"
            ) {
              others(next, prev, command.type);
              return;
            }
            if (command.type === "pullInWraith") return;
            // the same command with no Wraith listening: the same views
            const deaf: GameState = {
              ...prev,
              wraith: { ...prev.wraith, listening: {}, checks: [] },
            };
            const without = apply(deaf, actor, command);
            expect(without.ok, `${command.type} without a Wraith`).toBe(true);
            if (!without.ok) return;
            others(next, without.state, `${command.type} (a Wraith or not)`);
          });
        },
      ),
      { numRuns: 300 },
    );
    // the search really has Wraiths listen, rolled for, caught, pulled in
    // and sent back
    expect(seen.listened).toBeGreaterThan(20);
    expect(seen.rolled).toBeGreaterThan(10);
    expect(seen.caught).toBeGreaterThan(0);
    expect(seen.pulled).toBeGreaterThan(5);
    expect(seen.back).toBeGreaterThan(0);
  }, 120_000);

  it("a message to or from a storyteller, or in the spectator room, changes nothing in anyone else's view but the version", () => {
    for (const time of ["day", "night"] as const) {
      const base = must(seatedGame(), as("st"), { type: "setPhase", time });
      const sends: [string, Command, string[]][] = [
        [
          "p1",
          { type: "sendMessage", channel: "storyteller", text: "CHAT-ST-p1" },
          ["p1"],
        ],
        [
          "st",
          {
            type: "sendMessage",
            channel: "storyteller",
            to: "p1",
            text: "CHAT-ST-st-p1",
          },
          ["p1"],
        ],
        [
          "spec",
          {
            type: "sendMessage",
            channel: "spectators",
            text: "CHAT-SPEC-spec",
          },
          ["spec"],
        ],
      ];
      for (const [from, command, readers] of sends) {
        const after = must(base, as(from), command);
        expect(after.public.whispers).toEqual([]);
        for (const viewer of ["p1", "p2", "p3", "spec", "nobody"]) {
          if (readers.includes(viewer)) continue;
          expect(
            { ...view(after, viewer), version: 0 },
            `${time}: ${from} -> ${viewer}`,
          ).toEqual({ ...view(base, viewer), version: 0 });
        }
      }
    }
  });

  it("a neighbour message shows everyone else its seats and bucket, never its text or length", () => {
    const base = seatedGame();
    const sent = (text: string) =>
      must(base, as("p1"), {
        type: "sendMessage",
        channel: "neighbour",
        to: "p2",
        text,
      });
    // two texts of different lengths in the same bucket look exactly alike
    // to everyone but the two players (and storytellers)
    const a = sent("CHAT-DM-p1-p2 hi");
    const b = sent(`CHAT-DM-p1-p2 ${"x".repeat(20)}`);
    for (const viewer of ["p3", "spec", "nobody"]) {
      expect(view(a, viewer), viewer).toEqual(view(b, viewer));
      expect(view(a, viewer).public.whispers).toEqual([
        { id: a.version, from: "s1", to: "s2", size: "small" },
      ]);
      // otherwise the view is as before, but for the version
      const { public: pub, ...rest } = view(a, viewer);
      const { public: pub0, ...rest0 } = view(base, viewer);
      expect({ ...rest, version: 0 }).toEqual({ ...rest0, version: 0 });
      expect({ ...pub, whispers: [] }).toEqual(pub0);
      expect(JSON.stringify(view(a, viewer))).not.toContain("CHAT-DM");
    }
    // only the bucket tells a much longer one apart
    const c = sent(`CHAT-DM-p1-p2 ${"x".repeat(200)}`);
    expect(view(c, "p3").public.whispers[0].size).toBe("large");
  });

  it("for any command sequence, a whisper is only ever added by a neighbour message, naming two adjacent seats", () => {
    let added = 0;
    fc.assert(
      fc.property(
        fc.array(stepArb, { maxLength: 40, size: "max" }),
        (steps) => {
          play(seatedGame(), steps, (next, prev, [actor, command]) => {
            const known = new Set(prev.public.whispers.map((w) => w.id));
            const fresh = next.public.whispers.filter((w) => !known.has(w.id));
            if (
              command.type !== "sendMessage" ||
              command.channel !== "neighbour"
            ) {
              expect(fresh, command.type).toEqual([]);
              return;
            }
            expect(fresh).toHaveLength(1);
            added++;
            const [w] = fresh;
            expect(w.id).toBe(next.version);
            const { seats, seatsById } = prev.public;
            const i = seats.indexOf(w.from);
            const j = seats.indexOf(w.to);
            expect(i).toBeGreaterThanOrEqual(0);
            expect(j).toBeGreaterThanOrEqual(0);
            expect(i).not.toBe(j);
            // side by side around the circle (an empty seat isn't skipped)
            const n = seats.length;
            expect([(i + 1) % n, (i - 1 + n) % n]).toContain(j);
            // the sender's seat to the recipient's
            expect(actor).toEqual(as(seatsById[w.from].occupant!));
            expect(seatsById[w.to].occupant).toBe(command.to);
            expect(w.size).toBe(
              whisperSize(chatLength(cleanChatText(command.text))),
            );
          });
        },
      ),
      { numRuns: 300 },
    );
    expect(added).toBeGreaterThan(50);
  }, 30_000);

  it("views are copies: changing one never changes the state", () => {
    const state = run([
      [as("st"), { type: "assignRole", seat: "s1", roleId: "imp" }],
    ]);
    const before = structuredClone(state);
    const v = view(state, "st");
    v.grimoire!.roles.s1.roleId = "changed";
    v.public.seatsById.s1.label = "changed";
    v.members[0].name = "changed";
    expect(state).toEqual(before);
  });

  it("apply never mutates its input", () => {
    fc.assert(
      fc.property(
        fc.array(fc.tuple(actorArb, commandArb), { maxLength: 20 }),
        (steps) => {
          let state = seatedGame();
          for (const [actor, command] of steps) {
            const before = structuredClone(state);
            const result = apply(state, actor, command);
            expect(state).toEqual(before);
            if (!result.ok) continue;
            state = result.state;
            expect(checkInvariants(state), command.type).toEqual([]);
          }
        },
      ),
      { numRuns: 200 },
    );
  });
});
