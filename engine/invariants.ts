/**
 * What must hold of every game state `apply` produces, whatever commands
 * anyone sent. Checked by the fuzz and leak tests (tests/engine/); cheap
 * enough for a host to run in development too. Pure.
 */
import {
  ID_PATTERN,
  MAX_ID,
  MAX_NAME,
  MAX_REMINDERS,
  MAX_SEATS,
  MAX_TEXT,
} from "./core.ts";
import { validAvatar } from "./avatars.ts";
import { isTraveller } from "./scripts.ts";
import { LISTENER_PATTERN } from "./voice.ts";
import { anyStoryteller, isNight, locationOf } from "./state.ts";
import {
  chatLength,
  cleanChatText,
  MAX_CHAT_TEXT,
  MAX_THREAD_MESSAGES,
  MAX_WHISPERS,
  neighbourThreadId,
  storytellerThreadId,
  THREAD_PATTERN,
  WHISPER_SIZES,
} from "./slices/chat.ts";
import { isRoom, playersMayTalk } from "./slices/conversations.ts";
import {
  CHARACTER_RULE_IDS,
  CHARACTER_RULES,
  ruleInPlay,
} from "./characterRules.ts";
import { MAX_NOTEBOOK } from "./slices/notebook.ts";
import { PICK_KINDS, PICK_SECONDS } from "./slices/picks.ts";
import { MAX_SPEED_MS, MIN_SPEED_MS } from "./slices/voting.ts";
import { MAX_WAKE_CHIPS, MAX_WAKES, validStoredChip } from "./slices/wakes.ts";
import { wraithMayLook } from "./slices/wraith.ts";
import { WRAITH_MODES, WRAITH_STYLES, wraithModeAt } from "./wraith.ts";
import { chatPlayers } from "./wraithChats.ts";
import {
  barredByVoudon,
  GOD_OF_UG,
  isExile,
  seatVoteWeight,
  spendsGhostVote,
} from "./votes.ts";
import type {
  Actor,
  ChatChannel,
  Command,
  GameState,
  MemberKind,
} from "./types.ts";

const has = (o: object, key: string) => Object.hasOwn(o, key);
const isId = (v: unknown) =>
  typeof v === "string" &&
  v.length <= MAX_ID &&
  ID_PATTERN.test(v) &&
  v !== "__proto__";
const isVote = (v: unknown) => v === 0 || v === 1 || v === 2;

/** Every problem found, as messages; empty when the state is sound. */
export function checkInvariants(state: GameState): string[] {
  const problems: string[] = [];
  const check = (ok: unknown, message: string) => {
    if (!ok) problems.push(message);
  };

  // plain JSON, all the way down: nothing a client could have smuggled in
  checkJson(state, "state", problems);
  if (problems.length) return problems; // the rest assumes the right shapes

  const { members, public: pub, ballots, grimoire, told, notebooks } = state;
  const { seats, seatsById } = pub;

  check(Number.isInteger(state.version) && state.version >= 0, "version");
  check(Number.isInteger(state.nextId) && state.nextId >= 1, "nextId");
  check(
    Number.isInteger(state.gameNumber) && state.gameNumber >= 1,
    "gameNumber",
  );
  check(
    pub.result === null || ["good", "evil"].includes(pub.result.winner),
    "result",
  );
  // revealed characters (#242): exactly the grimoire's, for revealed seats
  for (const [seat, entry] of Object.entries(pub.revealedRoles)) {
    check(
      Object.hasOwn(grimoire.roles, seat) &&
        grimoire.roles[seat].roleId === entry.roleId &&
        grimoire.roles[seat].alignment === entry.alignment,
      `revealed role of ${seat} is not the grimoire's`,
    );
  }
  if (grimoire.revealed) {
    check(
      Object.keys(pub.revealedRoles).length ===
        Object.keys(grimoire.roles).length,
      "a revealed grimoire reveals every character",
    );
  }
  check(
    pub.timer === null ||
      (Number.isInteger(pub.timer.startedAt) &&
        Number.isInteger(pub.timer.durationMs) &&
        pub.timer.durationMs > 0 &&
        pub.timer.endsAt === pub.timer.startedAt + pub.timer.durationMs),
    "timer",
  );

  // members
  for (const [id, member] of Object.entries(members)) {
    check(isId(id), `member id ${id} is not a valid id`);
    check(member.id === id, `member ${id} is stored under another id`);
    check(
      ["storyteller", "player", "spectator"].includes(member.kind),
      `member ${id} has kind ${member.kind}`,
    );
    check(typeof member.name === "string", `member ${id} name`);
    check(member.name.length <= MAX_NAME, `member ${id} name is too long`);
    check(typeof member.connected === "boolean", `member ${id} connected`);
    check(
      member.avatar === undefined || validAvatar(member.avatar).ok,
      `member ${id} avatar`,
    );
    // pronouns (#307): absent, or trimmed text of 1 to MAX_NAME characters
    check(
      member.pronouns === undefined ||
        (typeof member.pronouns === "string" &&
          member.pronouns.length >= 1 &&
          member.pronouns.length <= MAX_NAME &&
          member.pronouns === member.pronouns.trim()),
      `member ${id} pronouns`,
    );
    // bots (#248) exist only in sandbox games
    check(member.bot === undefined || member.bot === true, `member ${id} bot`);
    check(!member.bot || pub.sandbox === true, `bot ${id} outside a sandbox`);
  }
  check(typeof pub.sandbox === "boolean", "sandbox");

  // seats: the order and the table hold the same seats, once each
  check(seats.length <= MAX_SEATS, "too many seats");
  check(new Set(seats).size === seats.length, "a seat appears twice");
  for (const id of seats) check(has(seatsById, id), `seat ${id} has no entry`);
  const occupants = new Set<string>();
  for (const [id, seat] of Object.entries(seatsById)) {
    check(seats.includes(id), `seat ${id} is not in the seating order`);
    check(seat.id === id, `seat ${id} is stored under another id`);
    check(isId(id), `seat id ${id} is not a valid id`);
    // the next new seat (`s` + nextId) can't reuse this one's id
    const n = /^s([0-9]+)$/.exec(id)?.[1];
    check(!n || Number(n) < state.nextId, `seat ${id} is not below nextId`);
    check(seat.label.length <= MAX_NAME, `seat ${id} label is too long`);
    check(seat.pronouns.length <= MAX_NAME, `seat ${id} pronouns too long`);
    // an occupied seat shows its occupant's account pronouns (#307)
    check(
      seat.occupant === null || seat.pronouns === "",
      `seat ${id} is occupied but has pronouns`,
    );
    for (const flag of [
      "isDead",
      "ghostVoteUsed",
      "hasTwoVotes",
      "handRaised",
    ] as const) {
      check(typeof seat[flag] === "boolean", `seat ${id} ${flag}`);
    }
    if (seat.occupant !== null) {
      check(has(members, seat.occupant), `seat ${id} occupant isn't a member`);
      check(
        members[seat.occupant]?.kind === "player",
        `seat ${id} occupant isn't a player`,
      );
      check(!occupants.has(seat.occupant), `${seat.occupant} has two seats`);
      occupants.add(seat.occupant);
    }
    // a seat shows a Traveller exactly when the grimoire gives it one
    const roleId = has(grimoire.roles, id) ? grimoire.roles[id].roleId : null;
    const expected = isTraveller(pub.script, roleId) ? roleId : null;
    check(
      seat.travellerRole === expected,
      `seat ${id} travellerRole ${seat.travellerRole} should be ${expected}`,
    );
  }
  const seatExists = (id: unknown) =>
    typeof id === "string" && has(seatsById, id);

  // nomination and votes
  check(pub.markedSeat === null || seatExists(pub.markedSeat), "markedSeat");
  // one Ug hat (#359), on a seat, only while the God of Ug is in play
  check(pub.ugHat === null || seatExists(pub.ugHat), "ugHat isn't a seat");
  check(
    pub.ugHat === null || pub.npcs.includes(GOD_OF_UG),
    "an Ug hat without the God of Ug",
  );
  // a Banshee killed by the Demon (#351): seats that exist, once each,
  // never with a spent ghost vote (they never spend one)
  check(Array.isArray(pub.bansheeKilled), "bansheeKilled");
  check(
    new Set(pub.bansheeKilled).size === pub.bansheeKilled.length,
    "a Banshee listed twice",
  );
  for (const seat of pub.bansheeKilled) {
    check(seatExists(seat), `Banshee ${seat} isn't a seat`);
    check(
      !seatsById[seat]?.ghostVoteUsed,
      `Banshee ${seat} spent a ghost vote`,
    );
  }
  const announced = pub.bansheeAnnounced;
  check(
    announced === null ||
      (Number.isInteger(announced.version) &&
        announced.version >= 1 &&
        announced.version <= state.version &&
        pub.bansheeKilled.length > 0),
    "bansheeAnnounced",
  );
  const nomination = pub.nomination;
  if (nomination) {
    check(seatExists(nomination.nominator), "nominator isn't a seat");
    check(seatExists(nomination.nominee), "nominee isn't a seat");
    check(
      Number.isInteger(nomination.lockedUpTo) &&
        nomination.lockedUpTo >= 0 &&
        nomination.lockedUpTo <= seats.length + 1,
      "lockedUpTo out of range",
    );
    check(
      Number.isInteger(nomination.speedMs) &&
        nomination.speedMs >= MIN_SPEED_MS &&
        nomination.speedMs <= MAX_SPEED_MS,
      "speedMs out of range",
    );
    // during a nomination a hand is the ballot, never the public flag (#291)
    check(
      Object.values(seatsById).every((seat) => !seat?.handRaised),
      "a public hand raised during a nomination",
    );
  } else {
    check(
      Object.keys(ballots.votes).length === 0,
      "votes without a nomination",
    );
  }
  for (const [seat, value] of Object.entries(ballots.votes)) {
    check(seatExists(seat), `a vote for missing seat ${seat}`);
    check(isVote(value), `seat ${seat} voted ${String(value)}`);
    if (value === 2) {
      check(seatVoteWeight(state, seat) === 2, `seat ${seat} voted twice`);
    }
    // the Voudon's rules (#350): only the Voudon and the dead vote
    if (value) {
      check(!barredByVoudon(state, seat), `seat ${seat} voted under Voudon`);
    }
  }

  // the pick vote (#355, #358)
  const pick = pub.pick;
  if (pick) {
    check(PICK_KINDS.includes(pick.kind), `pick kind ${pick.kind}`);
    check(!pub.nomination, "a pick vote during a nomination");
    check(pub.phase.time === "day", "a pick vote at night");
    check(
      Number.isInteger(pick.remaining) &&
        pick.remaining >= 0 &&
        pick.remaining <= PICK_SECONDS,
      "pick countdown out of range",
    );
    check(pick.candidates.length > 0, "a pick vote with no candidates");
    check(
      new Set(pick.candidates).size === pick.candidates.length,
      "duplicate pick candidates",
    );
    check(pick.candidates.every(seatExists), "a pick candidate isn't a seat");
    check(
      pick.kind !== "fiddler" || pick.candidates.length === 2,
      "the Fiddler needs two contenders",
    );
    for (const [picker, target] of Object.entries(pick.picks)) {
      check(seatExists(picker), `a pick by missing seat ${picker}`);
      check(
        seatsById[picker]?.occupant != null,
        `a pick by empty seat ${picker}`,
      );
      check(
        pick.candidates.includes(target),
        `seat ${picker} picked ${target}`,
      );
    }
  }
  check(
    Array.isArray(pub.picksRun) &&
      pub.picksRun.every((k) => PICK_KINDS.includes(k)) &&
      new Set(pub.picksRun).size === pub.picksRun.length,
    "picksRun",
  );

  // grimoire
  for (const [seat, entry] of Object.entries(grimoire.roles)) {
    check(seatExists(seat), `grimoire role for missing seat ${seat}`);
    check(isId(entry.roleId), `seat ${seat} has role id ${entry.roleId}`);
    check(isVote(entry.alignment), `seat ${seat} alignment`);
  }
  for (const [seat, list] of Object.entries(grimoire.reminders)) {
    check(seatExists(seat), `reminders for missing seat ${seat}`);
    check(list.length <= MAX_REMINDERS, `seat ${seat} has too many reminders`);
    for (const r of list) {
      check(isId(r.roleId), `a reminder on ${seat} has role id ${r.roleId}`);
      check(r.text.length <= MAX_TEXT, `a reminder on ${seat} is too long`);
    }
  }
  for (const [seat, progress] of Object.entries(grimoire.nightProgress)) {
    check(seatExists(seat), `night progress for missing seat ${seat}`);
    for (const [role, done] of Object.entries(progress)) {
      check(isId(role), `night progress role id ${role}`);
      check(typeof done === "boolean", `night progress ${seat}/${role}`);
    }
  }
  for (const [i, r] of grimoire.voteHistory.entries()) {
    const what = `vote record ${i}`;
    check(
      r.voterMembers.length === r.voters.length,
      `${what} has a member for every vote`,
    );
    for (const m of [r.nominatorMember, r.nomineeMember, ...r.voterMembers]) {
      check(m === null || isId(m), `${what} has member id ${m}`);
    }
    check(Number.isInteger(r.day) && r.day >= 0, `${what} day`);
  }
  check(grimoire.bluffs.length === 3, "there are exactly three bluffs");
  for (const bluff of grimoire.bluffs) {
    check(bluff === null || isId(bluff), `bluff ${bluff}`);
  }

  // what players were told, their notebooks, and requests
  for (const [member, info] of Object.entries(told)) {
    check(has(members, member), `told ${member}, who isn't a member`);
    check(info.roleId === null || isId(info.roleId), `told ${member} a bad id`);
  }
  // a Grimoire shown to a player (#353): only to the player in that seat, in
  // the phase it was shown, and only what the physical Grimoire holds
  for (const [member, shown] of Object.entries(state.shownGrimoires)) {
    const what = `the Grimoire shown to ${member}`;
    check(members[member]?.kind === "player", `${what}, not a player`);
    check(
      seatExists(shown.seat) && seatsById[shown.seat].occupant === member,
      `${what}, who isn't in ${shown.seat}`,
    );
    check(
      shown.phase.time === pub.phase.time &&
        shown.phase.number === pub.phase.number,
      `${what} in another phase`,
    );
    check(
      Object.keys(shown).sort().join() === "grimoire,phase,seat" &&
        Object.keys(shown.grimoire).sort().join() === "bluffs,reminders,roles",
      `${what} holds something else`,
    );
    check(shown.grimoire.bluffs.length === 3, `${what} has three bluffs`);
    check(
      Object.keys(shown.grimoire.roles).length <= MAX_SEATS &&
        Object.keys(shown.grimoire.reminders).length <= MAX_SEATS,
      `${what} is too big`,
    );
  }
  for (const [member, notebook] of Object.entries(notebooks)) {
    check(has(members, member), `notebook of ${member}, who isn't a member`);
    check(
      JSON.stringify(notebook).length <= MAX_NOTEBOOK + 64,
      `notebook of ${member} is too big`,
    );
  }
  const requestIds = new Set(state.requests.map((r) => r.id));
  check(requestIds.size === state.requests.length, "duplicate request ids");
  for (const r of state.requests) {
    check(has(members, r.from), `request ${r.id} from a non-member`);
    check(has(members, r.to), `request ${r.id} to a non-member`);
  }

  // storyteller claims and notices (see slices/storytellers.ts)
  check(
    pub.claimsOpen === undefined || typeof pub.claimsOpen === "boolean",
    "claimsOpen",
  );
  const notice = pub.storytellerNotice;
  if (notice) {
    check(isId(notice.member), "storytellerNotice member");
    check(notice.name.length <= MAX_NAME, "storytellerNotice name");
    // only someone who still is a storyteller is announced: one who stepped
    // down, was removed or left (even if they rejoin under the same id) isn't
    check(
      has(members, notice.member) &&
        members[notice.member].kind === "storyteller",
      "storytellerNotice names someone who isn't a storyteller",
    );
  }

  const restored = pub.ghostVotesRestored;
  check(
    restored == null ||
      (Number.isInteger(restored.version) && restored.version >= 1),
    "ghostVotesRestored",
  );

  // whispers (#333, slices/chat.ts): seats that exist, a bucket and an id,
  // nothing else, newest last
  check(Array.isArray(pub.whispers), "whispers");
  check(pub.whispers.length <= MAX_WHISPERS, "too many whispers");
  let lastWhisper = 0;
  for (const w of pub.whispers) {
    check(
      JSON.stringify(Object.keys(w).sort()) === '["from","id","size","to"]',
      "a whisper carries something besides its seats, size and id",
    );
    check(
      Number.isInteger(w.id) && w.id > lastWhisper && w.id <= state.version,
      `whisper id ${w.id}`,
    );
    lastWhisper = w.id;
    check(
      has(pub.seatsById, w.from) && has(pub.seatsById, w.to),
      `whisper ${w.id} names a seat that doesn't exist`,
    );
    check(w.from !== w.to, `whisper ${w.id} from a seat to itself`);
    check(
      WHISPER_SIZES.some((b) => b.size === w.size),
      `whisper ${w.id} size ${w.size}`,
    );
  }

  // script and phase
  check(new Set(pub.npcs).size === pub.npcs.length, "a Fabled/Loric twice");
  check(["day", "night"].includes(pub.phase.time), "phase time");
  check(
    Number.isInteger(pub.phase.number) && pub.phase.number >= 0,
    "phase number",
  );
  for (const [key, value] of Object.entries(pub.settings)) {
    check(typeof value === "boolean", `setting ${key}`);
  }
  check(Object.keys(pub.settings).length === 2, "unknown settings");
  // character rules (#349): exactly the rules whose character is in play,
  // a public rule's in public state and a hidden rule's (#356) in the
  // grimoire, never the other way round
  for (const [where, rules] of [
    ["public", pub.characterRules],
    ["grimoire", grimoire.characterRules],
  ] as const) {
    check(typeof rules === "object" && rules !== null, `${where} rules`);
    for (const [rule, on] of Object.entries(rules ?? {})) {
      check(
        (CHARACTER_RULE_IDS as string[]).includes(rule),
        `unknown character rule ${rule}`,
      );
      check(typeof on === "boolean", `character rule ${rule}`);
    }
  }
  for (const rule of CHARACTER_RULE_IDS) {
    const hidden = CHARACTER_RULES[rule].hidden;
    const listed = has((hidden ? grimoire : pub).characterRules ?? {}, rule);
    check(
      ruleInPlay(state, rule) === listed,
      `character rule ${rule} ${listed ? "without" : "missing for"} its character`,
    );
    check(
      !has((hidden ? pub : grimoire).characterRules ?? {}, rule),
      `character rule ${rule} kept in the wrong place`,
    );
  }
  // vote tokens a secret vote spent today (#356): still spent, once each
  const secretSpent = grimoire.secretGhostVotes;
  check(Array.isArray(secretSpent), "secretGhostVotes");
  check(
    new Set(secretSpent).size === secretSpent.length,
    "a secretly spent vote token listed twice",
  );
  for (const seat of secretSpent) {
    check(
      seatExists(seat) && pub.seatsById[seat].ghostVoteUsed,
      `secretly spent vote token of ${seat} isn't spent`,
    );
  }
  check(typeof pub.cameras.off === "boolean", "cameras.off");
  check(
    new Set(pub.cameras.blocked).size === pub.cameras.blocked.length,
    "a camera blocked twice",
  );
  for (const id of pub.cameras.blocked) {
    check(
      has(members, id) && members[id].kind === "player",
      `camera of ${id}, not a player, off`,
    );
  }

  // storytellers' hands (#277): each current storyteller at most once
  check(Array.isArray(pub.storytellerHands), "storytellerHands");
  check(
    new Set(pub.storytellerHands).size === pub.storytellerHands.length,
    "a storyteller's hand raised twice",
  );
  for (const id of pub.storytellerHands) {
    check(
      has(members, id) && members[id].kind === "storyteller",
      `hand of ${id}, not a storyteller, raised`,
    );
  }

  checkConversations(state, check);
  checkVoiceListeners(state, check);
  checkChat(state, check);
  checkRoshambo(state, check);
  checkWakes(state, check);
  checkWraith(state, check);

  return problems;
}

/**
 * The Wraith (#354): a catch chance in percent; each Wraith's switches in
 * order, from the past, never the same mode twice running, never leading
 * with closed (it's closed before them), and closed now unless they may
 * look; rolls only for wakes in the log, at most one per wake and Wraith,
 * never for a Wraith's own wake, caught exactly when below the chance.
 */
function checkWraith(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const w = state.wraith;
  check(w && typeof w === "object", "wraith");
  if (!w || typeof w !== "object") return;
  check(
    Number.isInteger(w.catchChance) &&
      w.catchChance >= 0 &&
      w.catchChance <= 100,
    "the Wraith's catch chance",
  );
  check(w.modes && typeof w.modes === "object", "the Wraith's modes");
  for (const [member, list] of Object.entries(w.modes ?? {})) {
    const what = `the Wraith ${member}'s modes`;
    check(has(state.members, member), `${what}, not a member`);
    check(Array.isArray(list) && list.length > 0, what);
    if (!Array.isArray(list)) continue;
    let at = 0;
    let mode = "closed";
    for (const s of list) {
      check(WRAITH_MODES.includes(s.mode), `${what}: ${s.mode}`);
      check(
        Number.isInteger(s.at) && s.at > at && s.at <= state.version,
        `${what} out of order`,
      );
      check(s.mode !== mode, `${what}: ${s.mode} twice running`);
      at = s.at;
      mode = s.mode;
    }
    check(
      mode === "closed" || wraithMayLook(state, member),
      `${what}: eyes ${mode}, but they may not look`,
    );
  }
  check(Array.isArray(w.rolls), "the Wraith's rolls");
  const wakes = new Set(state.wakes.map((x) => `${x.id}:${x.to}`));
  const seen = new Set<string>();
  for (const r of w.rolls ?? []) {
    const what = `the Wraith's roll on ${r.id}:${r.to}`;
    check(wakes.has(`${r.id}:${r.to}`), `${what}, not in the log`);
    check(!seen.has(`${r.id}:${r.to}:${r.wraith}`), `${what} twice`);
    seen.add(`${r.id}:${r.to}:${r.wraith}`);
    check(r.wraith !== r.to, `${what}, its own`);
    check(Number.isInteger(r.roll) && r.roll >= 0 && r.roll < 100, what);
    check(
      Number.isInteger(r.chance) && r.chance >= 0 && r.chance <= 100,
      `${what}'s chance`,
    );
    check(typeof r.caught === "boolean", `${what}'s catch`);
    if (r.caught) check(r.roll < r.chance, `${what} caught above the chance`);
  }
  checkWraithChats(state, check);
}

/**
 * The Wraith in voice (#395): a known style; Wraiths listen in only in the
 * voice style, while they may look; checks only at night in the voice
 * style, one per chat, player and listening Wraith, for a player in or
 * invited to a chat with a storyteller, a roll exactly for "roll" (pulled
 * in exactly when below its chance), none otherwise (always pulled in);
 * a pulled-in Wraith is in that chat, at night, with players named.
 */
function checkWraithChats(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const w = state.wraith;
  check(WRAITH_STYLES.includes(w.style), `the Wraith's style ${w.style}`);
  check(w.listening && typeof w.listening === "object", "listening");
  for (const [member, how] of Object.entries(w.listening ?? {})) {
    const what = `the Wraith ${member} listening`;
    check(how === "peek" || how === "open", `${what}: ${how}`);
    check(w.style === "voice", `${what} on screen`);
    check(wraithMayLook(state, member), `${what}, but they may not look`);
  }
  check(Array.isArray(w.checks), "the Wraith's checks");
  const seen = new Set<string>();
  for (const k of w.checks ?? []) {
    const what = `the Wraith's check on ${k.conversation}:${k.to}`;
    const key = `${k.conversation}:${k.to}:${k.wraith}`;
    check(!seen.has(key), `${what} twice`);
    seen.add(key);
    check(w.style === "voice" && isNight(state), `${what}, not a voice night`);
    check(has(state.members, k.wraith), `${what}, its Wraith gone`);
    check(k.wraith !== k.to, `${what}, its own`);
    const c = has(state.conversations.byId, k.conversation)
      ? state.conversations.byId[k.conversation]
      : null;
    check(c && anyStoryteller(state, c.members), `${what}, no such chat`);
    if (c) {
      check(chatPlayers(state, c).includes(k.to), `${what}, not there`);
    }
    if (k.why === "roll") {
      check(
        Number.isInteger(k.roll) && k.roll! >= 0 && k.roll! < 100,
        `${what}'s roll`,
      );
      check(
        Number.isInteger(k.chance) && k.chance! >= 0 && k.chance! <= 100,
        `${what}'s chance`,
      );
      if (k.pullIn) check(k.roll! < k.chance!, `${what} caught above it`);
    } else {
      check(k.why === "evil" || k.why === "obvious", `${what}: ${k.why}`);
      check(k.roll === null && k.chance === null, `${what}: a roll`);
      check(k.pullIn === true, `${what}: not pulled in`);
    }
  }
  check(w.pulled && typeof w.pulled === "object", "the Wraith's pulls");
  for (const [member, pull] of Object.entries(w.pulled ?? {})) {
    const what = `the Wraith ${member} pulled in`;
    check(w.style === "voice" && isNight(state), `${what}, not a voice night`);
    const c = has(state.conversations.byId, pull.conversation)
      ? state.conversations.byId[pull.conversation]
      : null;
    check(c?.members.includes(member), `${what}, not there`);
    check(Array.isArray(pull.with) && pull.with.length > 0, `${what}: with`);
    if (c) {
      const players = chatPlayers(state, c);
      check(
        pull.with.some((m) => players.includes(m)),
        `${what}, nobody it came with left`,
      );
    }
  }
}

/**
 * Night wakes (#389): well-formed chips; ids from the past, in order, one
 * wake per player per send; at most one open wake per player, unanswered,
 * and only while they are a player in the seat it was sent to.
 */
function checkWakes(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const wakes = state.wakes;
  check(Array.isArray(wakes), "wakes");
  if (!Array.isArray(wakes)) return;
  check(wakes.length <= MAX_WAKES, "too many wakes");
  const { seatsById } = state.public;
  const sent = new Set<string>();
  const open = new Set<string>();
  let last = 0;
  for (const wake of wakes) {
    const what = `the wake ${wake.id} to ${wake.to}`;
    check(
      Object.keys(wake).sort().join() ===
        "closedAt,content,id,open,phase,seat,to" &&
        Object.keys(wake.content ?? {})
          .sort()
          .join() === "answer,message",
      `${what}'s fields`,
    );
    check(
      Number.isInteger(wake.id) && wake.id >= 1 && wake.id <= state.version,
      `${what}'s id`,
    );
    check(wake.id >= last, `${what} out of order`);
    last = wake.id;
    check(isId(wake.to) && isId(wake.seat), `${what}'s player or seat`);
    check(!sent.has(`${wake.id}:${wake.to}`), `${what} twice`);
    sent.add(`${wake.id}:${wake.to}`);
    check(
      ["day", "night"].includes(wake.phase?.time) &&
        Number.isInteger(wake.phase?.number) &&
        Object.keys(wake.phase).length === 2,
      `${what}'s phase`,
    );
    const chipsOk = (list: unknown, answer: boolean) =>
      Array.isArray(list) &&
      list.length >= 1 &&
      list.length <= MAX_WAKE_CHIPS &&
      list.every((chip) => validStoredChip(chip, answer));
    const { message, answer } = wake.content ?? {};
    check(chipsOk(message, false), `${what}'s message`);
    check(answer === null || chipsOk(answer, true), `${what}'s answer`);
    check(typeof wake.open === "boolean", `${what}'s open`);
    check(
      wake.open
        ? wake.closedAt === null
        : Number.isInteger(wake.closedAt) &&
            wake.closedAt! >= wake.id &&
            wake.closedAt! <= state.version,
      `${what}'s closedAt`,
    );
    if (!wake.open) continue;
    check(answer === null, `${what} is answered but open`);
    check(!open.has(wake.to), `two open wakes to ${wake.to}`);
    open.add(wake.to);
    check(
      state.members[wake.to]?.kind === "player" &&
        has(seatsById, wake.seat) &&
        seatsById[wake.seat].occupant === wake.to,
      `${what} is open, but they aren't a player in ${wake.seat}`,
    );
  }
}

/**
 * Night wakes (#389) between two states: a wake's message never changes;
 * it never reopens; only its own player's `answerWake` answers it, and an
 * answer never changes; only `sendWake` adds wakes, open and unanswered,
 * with the new version as id.
 */
function checkWakeTransition(
  prev: GameState,
  next: GameState,
  command: Command,
): string[] {
  const problems: string[] = [];
  const key = (w: { id: number; to: string }) => `${w.id}:${w.to}`;
  const before = new Map(prev.wakes.map((w) => [key(w), w]));
  let answered = 0;
  for (const wake of next.wakes) {
    const was = before.get(key(wake));
    const what = `the wake ${key(wake)}`;
    if (!was) {
      if (command.type !== "sendWake")
        problems.push(`${what} added by ${command.type}`);
      if (
        wake.id !== next.version ||
        !wake.open ||
        wake.content.answer !== null
      ) {
        problems.push(`${what} isn't new`);
      }
      continue;
    }
    const [then, now] = [was.content, wake.content];
    if (JSON.stringify(then.message) !== JSON.stringify(now.message)) {
      problems.push(`${what}'s message changed`);
    }
    if (!was.open && wake.open) problems.push(`${what} reopened`);
    if (was.closedAt !== null && was.closedAt !== wake.closedAt) {
      problems.push(`${what}'s closedAt changed`);
    }
    if (was.open && !wake.open && wake.closedAt !== next.version) {
      problems.push(`${what} closed at the wrong version`);
    }
    if (then.answer !== null) {
      if (JSON.stringify(then.answer) !== JSON.stringify(now.answer)) {
        problems.push(`${what}'s answer changed`);
      }
    } else if (now.answer !== null) {
      answered += 1;
      if (command.type !== "answerWake") {
        problems.push(`${what} answered by ${command.type}`);
      }
    }
  }
  if (answered > 1) problems.push("one answer answered several wakes");
  return problems;
}

/**
 * The Wraith (#354) between two states: what a Wraith saw of a wake never
 * changes (its mode at every wake's `id` and `closedAt` stays as it was);
 * only `setWraithMode` opens eyes, only the Wraith's own, and only by one
 * switch; rolls are added only by `sendWake`, for its new wakes, and never
 * change.
 */
function checkWraithTransition(
  prev: GameState,
  next: GameState,
  command: Command,
  actor: Actor | undefined,
): string[] {
  const problems: string[] = [];
  const events = next.wakes.flatMap((w) => [w.id, w.closedAt ?? w.id]);
  const members = new Set([
    ...Object.keys(prev.wraith.modes),
    ...Object.keys(next.wraith.modes),
  ]);
  for (const member of members) {
    const was = Object.hasOwn(prev.wraith.modes, member)
      ? prev.wraith.modes[member]
      : undefined;
    const now = Object.hasOwn(next.wraith.modes, member)
      ? next.wraith.modes[member]
      : undefined;
    for (const v of events) {
      if (v > prev.version) continue;
      if (wraithModeAt(was, v) !== wraithModeAt(now, v)) {
        problems.push(`what ${member} saw at ${v} changed`);
      }
    }
    const before = wraithModeAt(was, prev.version);
    const after = wraithModeAt(now, next.version);
    if (before !== after && after !== "closed") {
      // (without the actor, any setWraithMode may be the member's own)
      const own =
        command.type === "setWraithMode" &&
        (actor === undefined ||
          (actor.kind === "member" && actor.id === member));
      if (!own) problems.push(`${member}'s eyes opened by ${command.type}`);
    }
  }
  // the voice style (#395): a check never changes once made, and only a
  // storyteller's invite or start, or a Wraith opening its eyes, makes one
  const chatKey = (k: { conversation: string; to: string; wraith: string }) =>
    `${k.conversation}:${k.to}:${k.wraith}`;
  const made = new Map(prev.wraith.checks.map((k) => [chatKey(k), k]));
  for (const k of next.wraith.checks) {
    const was = made.get(chatKey(k));
    if (was) {
      if (JSON.stringify(was) !== JSON.stringify(k)) {
        problems.push(`the check ${chatKey(k)} changed`);
      }
    } else if (
      !["startConversation", "inviteToConversation", "setWraithMode"].includes(
        command.type,
      )
    ) {
      problems.push(`the check ${chatKey(k)} made by ${command.type}`);
    }
  }
  for (const member of Object.keys(next.wraith.pulled)) {
    if (
      !Object.hasOwn(prev.wraith.pulled, member) &&
      command.type !== "pullInWraith"
    ) {
      problems.push(`${member} pulled in by ${command.type}`);
    }
  }
  for (const member of Object.keys(next.wraith.listening)) {
    if (
      !Object.hasOwn(prev.wraith.listening, member) &&
      command.type !== "setWraithMode"
    ) {
      problems.push(`${member} listening in by ${command.type}`);
    }
  }
  const key = (r: { id: number; to: string; wraith: string }) =>
    `${r.id}:${r.to}:${r.wraith}`;
  const old = new Map(prev.wraith.rolls.map((r) => [key(r), r]));
  for (const r of next.wraith.rolls) {
    const was = old.get(key(r));
    if (was) {
      if (JSON.stringify(was) !== JSON.stringify(r)) {
        problems.push(`the roll ${key(r)} changed`);
      }
    } else if (command.type !== "sendWake" || r.id !== next.version) {
      problems.push(`the roll ${key(r)} added by ${command.type}`);
    }
  }
  return problems;
}

const CHOICES = ["rock", "paper", "scissors"];

/**
 * Roshambo (#352): by day, outside a nomination, between the players still
 * in their two seats. Hidden choices are exactly those of the participants
 * who have chosen this round, and only while it is undecided.
 */
function checkRoshambo(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const r = state.public.roshambo;
  const choices = state.roshamboChoices;
  check(r !== undefined, "roshambo");
  check(
    choices && typeof choices === "object" && !Array.isArray(choices),
    "roshamboChoices",
  );
  for (const [member, choice] of Object.entries(choices)) {
    check(CHOICES.includes(choice), `roshambo choice of ${member}`);
  }
  if (!r) {
    check(!Object.keys(choices).length, "roshambo choices without a roshambo");
    return;
  }
  const { phase, nomination, seatsById } = state.public;
  check(phase.time === "day", "a roshambo at night");
  check(nomination === null, "a roshambo during a nomination");
  check(!state.public.pick, "a roshambo during a pick vote");
  check(r.a !== r.b, "a roshambo against oneself");
  check(r.players.a !== r.players.b, "a roshambo player twice");
  for (const side of ["a", "b"] as const) {
    const seat = r[side];
    const player = r.players[side];
    check(
      has(seatsById, seat) && seatsById[seat].occupant === player,
      `roshambo seat ${side} without its player`,
    );
    check(
      has(state.members, player) && state.members[player].kind === "player",
      `roshambo ${side} not a player`,
    );
    const hidden = has(choices, player);
    if (r.winner === null) {
      check(hidden === r.chosen[side], `roshambo ${side} chosen mismatch`);
    } else {
      check(!hidden, `roshambo ${side} choice kept after the end`);
    }
  }
  check(
    Object.keys(choices).every((m) => m === r.players.a || m === r.players.b),
    "a roshambo choice of someone not playing",
  );
  check(Number.isInteger(r.round) && r.round >= 1, "roshambo round");
  check(Number.isInteger(r.id) && r.id >= 1, "roshambo id");
  const last = r.last;
  if (r.winner !== null) {
    check(
      last !== null && last.winner === r.winner && last.round === r.round,
      "roshambo winner without its round",
    );
    check(r.chosen.a && r.chosen.b, "roshambo won before both chose");
  } else if (last !== null) {
    check(
      last.winner === null && last.round === r.round - 1,
      "roshambo goes on after a winner",
    );
  } else {
    check(r.round === 1, "roshambo round without a reveal");
  }
  if (last) {
    check(
      CHOICES.includes(last.a) && CHOICES.includes(last.b),
      "roshambo revealed choices",
    );
  }
}

/** Who may have sent a message in each channel. */
const CHAT_SENDERS: Record<ChatChannel, readonly MemberKind[]> = {
  public: ["player", "storyteller"],
  neighbour: ["player"],
  storyteller: ["player", "storyteller"],
  spectators: ["spectator", "storyteller"],
};

/**
 * Chat threads: ids derived from their channel and players, numbered
 * messages within the limits, plain trimmed text (none once removed), and
 * senders who are still members; outside the spectator room never a
 * spectator.
 */
function checkChat(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const { members, chat } = state;
  if (!chat || typeof chat !== "object") {
    check(false, "chat is not an object");
    return;
  }
  for (const [id, thread] of Object.entries(chat)) {
    const what = `chat thread ${id}`;
    check(thread.id === id, `${what} is stored under another id`);
    check(THREAD_PATTERN.test(id), `${what} is malformed`);
    const { channel, players } = thread;
    check(CHAT_SENDERS[channel] !== undefined, `${what} channel ${channel}`);
    const expected =
      channel === "public" || channel === "spectators"
        ? channel
        : channel === "storyteller"
          ? players.length === 1 && storytellerThreadId(players[0])
          : players.length === 2 &&
            players[0] < players[1] &&
            neighbourThreadId(players[0], players[1]);
    check(expected === id, `${what} doesn't match its channel and players`);
    for (const p of players) check(isId(p), `${what} player ${p}`);
    check(
      thread.messages.length <= MAX_THREAD_MESSAGES,
      `${what} has too many messages`,
    );
    check(Number.isInteger(thread.next) && thread.next >= 1, `${what} next`);
    let last = 0;
    for (const m of thread.messages) {
      const at = `${what} message ${m.n}`;
      check(Number.isInteger(m.n) && m.n > last, `${at} is out of order`);
      check(m.n < thread.next, `${at} is not below next`);
      last = m.n;
      check(
        (CHAT_SENDERS[channel] ?? []).includes(m.kind),
        `${at} was sent by a ${m.kind}`,
      );
      check(m.name.length <= MAX_NAME, `${at} name is too long`);
      check(typeof m.removed === "boolean", `${at} removed`);
      if (m.removed) {
        check(m.text === "", `${at} is removed but has text`);
      } else {
        check(
          m.text !== "" &&
            cleanChatText(m.text) === m.text &&
            chatLength(m.text) <= MAX_CHAT_TEXT,
          `${at} text is not clean`,
        );
      }
      check(
        ["day", "night"].includes(m.phase.time) &&
          Number.isInteger(m.phase.number),
        `${at} phase`,
      );
      if (m.from === null) continue;
      check(has(members, m.from), `${at} is from ${m.from}, who left`);
      check(
        channel === "spectators" || members[m.from]?.kind !== "spectator",
        `${at} names spectator ${m.from}`,
      );
    }
  }
}

/**
 * Listener ids (engine/voice.ts): well formed and distinct; an owned one
 * belongs to a spectator, at most one each, at the place they are now.
 */
function checkVoiceListeners(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const { members, voiceListeners } = state;
  if (!Array.isArray(voiceListeners)) {
    check(false, "voiceListeners is not a list");
    return;
  }
  const ids = new Set<string>();
  const owners = new Set<string>();
  for (const e of voiceListeners) {
    check(LISTENER_PATTERN.test(e.id), `listener id ${e.id} is malformed`);
    check(!ids.has(e.id), `listener id ${e.id} is used twice`);
    ids.add(e.id);
    if (e.member === null) continue;
    check(
      has(members, e.member) && members[e.member].kind === "spectator",
      `${e.member} has a listener id but isn't a spectator`,
    );
    check(!owners.has(e.member), `${e.member} has two listener ids`);
    owners.add(e.member);
    check(
      locationOf(state, e.member) === e.at,
      `${e.member}'s listener id is for another place`,
    );
  }
}

/**
 * Everyone is in exactly one place (the town square or one conversation);
 * conversations list only storytellers and players and follow the rules;
 * invites and join requests point at live conversations and never involve a
 * spectator; at night (and under the Matron, #349) every conversation has a
 * storyteller, and players don't invite each other or ask to join.
 */
function checkConversations(
  state: GameState,
  check: (ok: unknown, message: string) => void,
): void {
  const { members, spectatorLocations } = state;
  const { byId, invites, joinRequests } = state.conversations;
  const night = state.public.phase.time === "night";
  const limited = !playersMayTalk(state);
  const kind = (id: string) => (has(members, id) ? members[id].kind : null);
  const speaker = (id: string) =>
    kind(id) === "storyteller" || kind(id) === "player";

  const placed = new Map<string, string>(); // member -> conversation
  const ids = new Set<string>();
  for (const [id, c] of Object.entries(byId)) {
    check(isId(id), `conversation id ${id} is not a valid id`);
    check(c.id === id, `conversation ${id} is stored under another id`);
    check(
      c.createdBy === null || speaker(c.createdBy),
      `conversation ${id} was created by ${c.createdBy}, not a storyteller or player`,
    );
    for (const m of c.members) {
      check(
        speaker(m),
        `${m} in conversation ${id} isn't a storyteller or player`,
      );
      check(!placed.has(m), `${m} is in two conversations`);
      placed.set(m, id);
    }
    // someone left alone stays until they leave (#188)
    check(c.members.length >= 1, `conversation ${id} is empty`);
    if (limited) {
      // or a player waiting for the storyteller they invited (#132)
      const waitingForST =
        c.members.length === 1 &&
        invites.some(
          (i) => i.conversation === id && kind(i.to) === "storyteller",
        );
      check(
        c.members.some((m) => kind(m) === "storyteller") || waitingForST,
        `conversation ${id} has no storyteller at night or under the Matron`,
      );
    }
  }
  for (const [m, at] of Object.entries(spectatorLocations)) {
    check(kind(m) === "spectator", `${m} has a spectator location`);
    check(has(byId, at), `spectator ${m} is in missing conversation ${at}`);
    check(!placed.has(m), `${m} is in two conversations`);
    placed.set(m, at);
  }
  // public rooms: members only, real rooms, nobody also in a conversation,
  // and closed at night
  for (const [m, room] of Object.entries(state.roomOccupants)) {
    check(kind(m) !== null, `${m} is in room ${room} but not in the game`);
    check(isRoom(room), `${m} is in unknown room ${room}`);
    check(!placed.has(m), `${m} is in a room and a conversation`);
    check(!night, `${m} is in room ${room} at night`);
  }

  for (const i of invites) {
    check(!ids.has(i.id), `duplicate request id ${i.id}`);
    ids.add(i.id);
    check(
      has(byId, i.conversation),
      `invite ${i.id} to a missing conversation`,
    );
    check(speaker(i.from), `invite ${i.id} from ${i.from}`);
    check(speaker(i.to), `invite ${i.id} to ${i.to}`);
    check(placed.get(i.to) !== i.conversation, `invite ${i.id}: already there`);
    if (limited) {
      check(
        kind(i.from) === "storyteller" || kind(i.to) === "storyteller",
        `invite ${i.id} between players at night or under the Matron`,
      );
    }
  }
  for (const r of joinRequests) {
    check(!ids.has(r.id), `duplicate request id ${r.id}`);
    ids.add(r.id);
    check(!limited, `join request ${r.id} at night or under the Matron`);
    check(has(byId, r.conversation), `join request ${r.id}: no conversation`);
    check(kind(r.from) === "player", `join request ${r.id} from ${r.from}`);
    check(placed.get(r.from) !== r.conversation, `join ${r.id}: already there`);
  }
}

/** Plain objects, arrays, strings, finite numbers, booleans and null only. */
function checkJson(value: unknown, path: string, problems: string[]): void {
  if (value === null || typeof value === "string") return;
  if (typeof value === "boolean") return;
  if (typeof value === "number") {
    if (!Number.isFinite(value)) problems.push(`${path} is ${value}`);
    return;
  }
  if (Array.isArray(value)) {
    value.forEach((item, i) => checkJson(item, `${path}[${i}]`, problems));
    return;
  }
  if (typeof value !== "object") {
    problems.push(`${path} is a ${typeof value}`);
    return;
  }
  if (Object.getPrototypeOf(value) !== Object.prototype) {
    problems.push(`${path} is not a plain object`);
    return;
  }
  for (const key of Object.keys(value)) {
    if (key === "__proto__") problems.push(`${path} has a __proto__ key`);
    checkJson(
      (value as Record<string, unknown>)[key],
      `${path}.${key}`,
      problems,
    );
  }
}

/**
 * What must hold of each step: `next` is what `command` made of `prev`.
 * Problems as messages, empty when sound. Checked alongside
 * `checkInvariants` by the fuzz, leak and property tests.
 *
 * Ghost votes (#361): ending a nomination changes only the ghost votes it
 * spends. A recorded execution vote spends exactly the dead seats (bar the
 * exempt: `spendsGhostVote`) that voted 1 or 2 in the record; an exile, or a
 * nomination closed unrecorded, spends none. So a dead seat that voted in a
 * recorded execution vote has spent its ghost vote unless the storyteller
 * gives it back by hand afterwards, which no state invariant could tell from
 * a vote that never spent it.
 */
export function checkTransition(
  prev: GameState,
  next: GameState,
  command: Command,
  actor?: Actor,
): string[] {
  const problems: string[] = [
    ...checkWakeTransition(prev, next, command),
    ...checkWraithTransition(prev, next, command, actor),
  ];
  if (command.type === "restoreGhostVotes") {
    // the Ferryman (#357): every dead seat's vote token is back, the living's
    // are as they were
    for (const seat of prev.public.seats) {
      const was = prev.public.seatsById[seat].ghostVoteUsed;
      const dead = next.public.seatsById[seat]?.isDead;
      if (next.public.seatsById[seat]?.ghostVoteUsed !== (dead ? false : was)) {
        problems.push(`seat ${seat}'s ghost vote wasn't restored as it should`);
      }
    }
    return problems;
  }
  // the Voudon's rules (#350) switch off when the last living Voudon dies
  if (
    prev.public.characterRules.voudon === true &&
    has(next.public.characterRules, "voudon") &&
    command.type !== "setCharacterRule"
  ) {
    const alive = (state: GameState) =>
      state.public.seats.some(
        (seat) =>
          state.grimoire.roles[seat]?.roleId === "voudon" &&
          !state.public.seatsById[seat].isDead,
      );
    if (alive(prev) && !alive(next) && next.public.characterRules.voudon) {
      problems.push("the Voudon's rules outlived the Voudon");
    }
  }
  if (command.type !== "endNomination" || !prev.public.nomination) {
    return problems;
  }
  const before = prev.grimoire.voteHistory.length;
  const record =
    next.grimoire.voteHistory.length > before
      ? next.grimoire.voteHistory[before]
      : null;
  const exile = isExile(prev, prev.public.nomination.nominee);
  for (const seat of prev.public.seats) {
    const was = prev.public.seatsById[seat].ghostVoteUsed;
    const now = next.public.seatsById[seat]?.ghostVoteUsed;
    const voted = (record?.votes[seat] ?? 0) > 0;
    const spends = !!record && !exile && voted && spendsGhostVote(prev, seat);
    if (now !== (was || spends)) {
      problems.push(
        spends
          ? `seat ${seat} voted dead but kept its ghost vote`
          : `seat ${seat}'s ghost vote changed without being spent`,
      );
    }
  }
  return problems;
}
