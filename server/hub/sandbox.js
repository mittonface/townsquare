// The bot sandbox (#248): an allow-listed account hosts a sandbox game and
// drives puppet players (bots) in it, to test real gameplay without a table
// of people. Bots are real members: the server applies their commands
// through the engine exactly as it applies a player's, so every permission
// and rule holds for them. They have no socket, no voice and no camera.
//
// "View as" lets the sandbox's storyteller receive a bot's view instead of
// their own. It bypasses privacy by design, so it is guarded twice: setting
// it needs everything below, and every view sent checks it again
// (viewerOf), so it ends by itself if anything stops holding.
//
// Everything here is refused unless
//
// - the session is a sandbox (`public.sandbox`, set only when an
//   allow-listed account creates it, never changed afterwards),
// - the sender is one of its storytellers,
// - the sender's account is allow-listed (SANDBOX_ACCOUNTS), and
// - the bot named is a bot (`member.bot`, which the engine allows only in
//   sandbox games).
const crypto = require("crypto");
const { BUILTIN_AVATARS, builtinAvatarUrl } = require("../../engine/index.ts");

/** Bots' pronouns (#307), in turn; "" is none. */
const BOT_PRONOUNS = ["she/her", "he/him", "they/them", "", "she/they", "any"];
const { MAX_BOTS } = require("../../engine/protocol.ts");
const { SYSTEM } = require("./sessions");

/**
 * The allow-list (#248) from its configured value: `"*"` (anyone: local
 * development), or account ids, as a list or a comma- or space-separated
 * string. Anything else, or nothing, allows nobody.
 *
 * @param {string | string[] | undefined | null} value
 * @returns {(accountId: string) => boolean}
 */
function sandboxAllowList(value) {
  if (value === "*") return () => true;
  const ids = Array.isArray(value)
    ? value
    : typeof value === "string"
      ? value.split(/[\s,]+/)
      : [];
  const allowed = new Set(ids.map((id) => id.trim()).filter(Boolean));
  return (accountId) => typeof accountId === "string" && allowed.has(accountId);
}

/** Is `state` a sandbox game whose bot `bot` exists? */
function isBot(state, bot) {
  return (
    state.public.sandbox === true &&
    typeof bot === "string" &&
    Object.hasOwn(state.members, bot) &&
    state.members[bot].bot === true
  );
}

/**
 * May `member` (a socket's member, already allow-listed) see `bot`'s view?
 * Only in a sandbox game, only a storyteller there, only a bot's view.
 */
function mayViewAs(state, member, bot) {
  return (
    isBot(state, bot) &&
    Object.hasOwn(state.members, member) &&
    state.members[member].kind === "storyteller"
  );
}

/**
 * Whose view socket `ws` gets: its own member's, or the bot's it is viewing
 * as while that is still allowed. Ends a view-as that no longer is (the bot
 * was removed, the storyteller stepped down).
 */
function viewerOf(session, ws) {
  if (ws.viewAs && !mayViewAs(session.state, ws.memberId, ws.viewAs)) {
    ws.viewAs = null;
  }
  return ws.viewAs ?? ws.memberId;
}

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {object} options.count
 * @param {ReturnType<typeof import("./sessions").createSessions>} options.sessions
 * @param {ReturnType<typeof import("./sockets").createSockets>} options.sockets
 * @param {ReturnType<typeof import("./views").createViews>} options.views
 * @param {Function} options.change (the hub's)
 * @param {Function} options.publish (the hub's)
 * @param {Function} options.changeAndPublish (the hub's)
 * @param {(session: object, member: string) => boolean} options.chatAllowed
 *   the chat rate limit, per member: a bot has its own
 * @param {(accountId: string) => boolean} options.allowed the allow-list
 */
function createSandbox({
  logger,
  count,
  sessions,
  sockets,
  views,
  change,
  publish,
  changeAndPublish,
  chatAllowed,
  allowed,
}) {
  const { send } = sockets;

  /** Why `ws` may not drive bots in its session, or null if it may. */
  function refusal(ws, session) {
    if (!session || !session.state.public.sandbox) {
      return "not a sandbox game";
    }
    if (!allowed(ws.account?.id)) return "not allowed to use the sandbox";
    if (session.state.members[ws.memberId]?.kind !== "storyteller") {
      return "only the storyteller drives the bots";
    }
    return null;
  }

  /** Add `count` bots, up to MAX_BOTS in the game; published together. */
  function addBots(session, count) {
    const members = Object.values(session.state.members);
    const bots = members.filter((m) => m.bot);
    if (bots.length + count > MAX_BOTS) {
      return { ok: false, error: `a game has at most ${MAX_BOTS} bots` };
    }
    const names = new Set(members.map((m) => m.name));
    const effects = [];
    let n = 0;
    for (let added = 0; added < count; added++) {
      let name;
      do name = `Bot ${++n}`;
      while (names.has(name));
      names.add(name);
      const builtin = BUILTIN_AVATARS[(n - 1) % BUILTIN_AVATARS.length];
      const url = builtinAvatarUrl(builtin.id);
      const result = change(session, SYSTEM, {
        type: "addMember",
        member: {
          id: `bot-${crypto.randomBytes(9).toString("base64url")}`,
          kind: "player",
          name,
          avatar: { src: url, still: url },
          // varied pronouns (#307), and some without, so testers see both
          pronouns: BOT_PRONOUNS[(n - 1) % BOT_PRONOUNS.length],
          bot: true,
        },
      });
      if (!result.ok) return result;
      effects.push(...result.effects);
    }
    publish(session, effects);
    return { ok: true };
  }

  /** Apply `action` (protocol.ts SandboxAction) for `ws` in `session`. */
  function perform(ws, session, action) {
    if (action.kind === "addBots") return addBots(session, action.count);
    if (action.kind === "viewAs" && action.bot === null) {
      ws.viewAs = null;
      views.sendView(ws, session);
      return { ok: true };
    }
    if (!isBot(session.state, action.bot)) {
      return { ok: false, error: "no such bot" };
    }
    switch (action.kind) {
      case "command":
        // the bot's own chat limit, as for any member
        if (
          action.command.type === "sendMessage" &&
          !chatAllowed(session, action.bot)
        ) {
          return { ok: false, error: "slow down: too many chat messages" };
        }
        // exactly as if the bot had sent it (the engine checks it all)
        return changeAndPublish(
          session,
          { kind: "member", id: action.bot },
          action.command,
          ws,
        );
      case "connect":
        if (session.state.members[action.bot].connected === action.connected) {
          return { ok: true };
        }
        return changeAndPublish(session, SYSTEM, {
          type: "setConnected",
          member: action.bot,
          connected: action.connected,
        });
      case "remove":
        return changeAndPublish(session, SYSTEM, {
          type: "removeMember",
          member: action.bot,
        });
      case "viewAs":
        if (!mayViewAs(session.state, ws.memberId, action.bot)) {
          return { ok: false, error: "can't view as them" };
        }
        ws.viewAs = action.bot;
        views.sendView(ws, session);
        return { ok: true };
      default:
        return { ok: false, error: "unknown sandbox action" };
    }
  }

  /** A `sandbox` message (engine/protocol.ts): answered with a `result`. */
  function handle(ws, { id, action }) {
    const session = ws.memberId && sessions.get(ws.session);
    const why = refusal(ws, session);
    let result;
    if (why) {
      result = { ok: false, error: why };
      logger.info("sandbox action refused", {
        session: ws.session,
        action: action.kind,
      });
    } else {
      result = perform(ws, session, action);
      logger.debug("sandbox action", {
        session: session.id,
        action: action.kind,
        command:
          action.kind === "command"
            ? String(action.command.type).slice(0, 32)
            : undefined,
        ok: result.ok,
      });
    }
    if (result.ok) {
      count.applied();
      send(ws, { t: "result", id, ok: true });
    } else {
      count.rejected();
      send(ws, { t: "result", id, ok: false, error: result.error });
    }
  }

  return { handle };
}

module.exports = {
  createSandbox,
  sandboxAllowList,
  viewerOf,
  mayViewAs,
  isBot,
};
