/**
 * The Wraith in voice (#395): while the storytellers chose the "voice"
 * style for the game (`WraithState.style`), the Wraith doesn't watch the
 * on-screen wakes (#354) but listens in on the storytellers' private night
 * chats, awake with them:
 *
 * - **closed**: it hears nothing;
 * - **peek** (hidden): it hears and sees every night chat with a
 *   storyteller and a player it isn't in, invisibly and listen-only;
 * - **open** (obvious): the same, but it chose to be shown openly: the
 *   storytellers are told to pull it in, no roll.
 *
 * Each time a storyteller invites a player into a night chat it listens in
 * on, the storytellers are told what to do (a `WraithCheck`): a good
 * player's invite rolls once against the catch chance (7% to start); an
 * evil player's never rolls, the Wraith is always pulled in. Opening its
 * eyes during a chat checks the players already there the same way. Only
 * the storytellers see the checks; nothing happens by itself: a storyteller
 * pulls the Wraith in (`pullInWraith`, slices/wraith.ts), and it is then a
 * member of the chat, seen and heard, until the players it was pulled in
 * with have left it, when it goes back to the town square, hidden again.
 *
 * In the voice room (engine/voice.ts) it listens through a second, hidden
 * and listen-only identity, `PEEK_IDENTITY`, which every speaker in a night
 * chat with a storyteller and a player allows whether or not a Wraith is in
 * play, so nobody's view depends on it; the server mints it only for a
 * Wraith listening now (`mayPeek`). Night privacy: the state is the
 * storyteller-only `GameState.wraith`; a Wraith's own view holds its eyes
 * and the chats it hears; nobody else's view depends on any of it.
 *
 * No imports of the slices, so engine/slices/conversations.ts can use it.
 */
import { ruleActive } from "./characterRules.ts";
import { anyStoryteller, isNight, kindOf, seatOf } from "./state.ts";
import type {
  Conversation,
  ConversationId,
  GameState,
  MemberId,
  WraithCheck,
  WraithListening,
} from "./types.ts";
import { WRAITH, seededRolls } from "./wraith.ts";

/**
 * May `member` open their eyes now: it's night, the Wraith's rule is on,
 * and they're a player in a seat holding the Wraith.
 */
export function wraithMayLook(state: GameState, member: MemberId): boolean {
  if (!isNight(state)) return false;
  if (!ruleActive(state, "wraith")) return false;
  if (state.members[member]?.kind !== "player") return false;
  const seat = seatOf(state, member);
  return (
    seat !== undefined &&
    Object.hasOwn(state.grimoire.roles, seat) &&
    state.grimoire.roles[seat].roleId === "wraith"
  );
}

/** How `member` listens in now, in the voice style; null: not at all. */
export function wraithListening(
  state: GameState,
  member: MemberId,
): WraithListening | null {
  const { style, listening } = state.wraith;
  return style === "voice" && Object.hasOwn(listening, member)
    ? listening[member]
    : null;
}

/** May `member` be in the voice room as `PEEK_IDENTITY` now? */
export const mayPeek = (state: GameState, member: MemberId): boolean =>
  wraithListening(state, member) !== null && wraithMayLook(state, member);

const isPlayer = (state: GameState, member: MemberId) =>
  kindOf(state, member) === "player";

/**
 * Is `c` a night chat a Wraith can listen in on: it's night, and a
 * storyteller and a player are in it.
 */
export const isNightChat = (state: GameState, c: Conversation): boolean =>
  isNight(state) &&
  anyStoryteller(state, c.members) &&
  c.members.some((m) => isPlayer(state, m));

/** The night chats `wraith` listens in on now: those it isn't in. */
export function peekedChats(
  state: GameState,
  wraith: MemberId,
): Conversation[] {
  if (!mayPeek(state, wraith)) return [];
  return Object.values(state.conversations.byId).filter(
    (c) =>
      !c.members.includes(wraith) &&
      isNightChat(state, c) &&
      c.members.some((m) => m !== wraith && isPlayer(state, m)),
  );
}

/** The players in a chat or invited to it by a storyteller. */
export function chatPlayers(state: GameState, c: Conversation): MemberId[] {
  const invited = state.conversations.invites
    .filter(
      (i) =>
        i.conversation === c.id &&
        kindOf(state, i.from) === "storyteller" &&
        isPlayer(state, i.to),
    )
    .map((i) => i.to);
  return [
    ...new Set([...c.members.filter((m) => isPlayer(state, m)), ...invited]),
  ];
}

/**
 * Tell the storytellers about `pairs` (players invited into, or already in,
 * night chats with a storyteller): one check per pair and Wraith listening
 * in on it, unless there is one already (one roll per player per chat,
 * whatever the Wraith does with its eyes after). A good player's rolls
 * from `seed` (none: never caught, e.g. a test without one).
 */
export function checkChats(
  draft: GameState,
  pairs: readonly { conversation: ConversationId; to: MemberId }[],
  seed: number | undefined,
): void {
  if (draft.wraith.style !== "voice" || !isNight(draft)) return;
  const next = seed === undefined ? null : seededRolls(seed);
  for (const wraith of Object.keys(draft.wraith.listening).sort()) {
    const how = wraithListening(draft, wraith);
    if (!how || !wraithMayLook(draft, wraith)) continue;
    for (const { conversation, to } of pairs) {
      if (to === wraith || !isPlayer(draft, to)) continue;
      if (!Object.hasOwn(draft.conversations.byId, conversation)) continue;
      const c = draft.conversations.byId[conversation];
      if (c.members.includes(wraith) || !anyStoryteller(draft, c.members)) {
        continue;
      }
      if (
        draft.wraith.checks.some(
          (k) =>
            k.conversation === conversation &&
            k.to === to &&
            k.wraith === wraith,
        )
      ) {
        continue;
      }
      draft.wraith.checks.push(checkFor(draft, conversation, to, wraith, how));
    }
  }

  function checkFor(
    state: GameState,
    conversation: ConversationId,
    to: MemberId,
    wraith: MemberId,
    how: WraithListening,
  ): WraithCheck {
    const base = { conversation, to, wraith };
    if (!WRAITH.chatRolls(state, to)) {
      return { ...base, why: "evil", roll: null, chance: null, pullIn: true };
    }
    if (how === "open") {
      return {
        ...base,
        why: "obvious",
        roll: null,
        chance: null,
        pullIn: true,
      };
    }
    const chance = state.wraith.catchChance;
    const roll = next ? next() : 99;
    return {
      ...base,
      why: "roll",
      roll,
      chance,
      pullIn: next !== null && roll < chance,
    };
  }
}

/** Every player in, or invited by a storyteller to, a night chat now. */
export function chatPairs(
  state: GameState,
): { conversation: ConversationId; to: MemberId }[] {
  return Object.values(state.conversations.byId)
    .filter((c) => isNight(state) && anyStoryteller(state, c.members))
    .flatMap((c) =>
      chatPlayers(state, c).map((to) => ({ conversation: c.id, to })),
    );
}
