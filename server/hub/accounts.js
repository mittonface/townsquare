// Accounts in live games (ADR 0002): the member a socket joins as is its
// account (member id = account id, name = display name, avatar = the
// account's avatar, #150, pronouns = the account's pronouns, #307), and
// changes to the account reach every live game it is in: a new name,
// avatar or pronouns, signing out, deletion.
const { MAX_NAME } = require("../../engine/core.ts");
const { sameAvatar } = require("../../engine/avatars.ts");
const { CLOSE_CODES, ERROR_CODES } = require("../../engine/protocol.ts");
const { SYSTEM } = require("./sessions");

/**
 * A display name as an engine member name. Accounts allow 40 code points;
 * the engine counts UTF-16 units, so a name with emoji is cut (never in the
 * middle of a character) to fit.
 */
function memberName(displayName) {
  let name = "";
  for (const char of displayName) {
    if (name.length + char.length > MAX_NAME) break;
    name += char;
  }
  return name;
}

/**
 * An account's pronouns (#307) as an engine member's: cut to fit like a
 * name (memberName); "" for none.
 */
function memberPronouns(pronouns) {
  return memberName(pronouns ?? "");
}

/** An API account's avatar as an engine member's: just the URLs, or null. */
function memberAvatar(avatar) {
  return avatar ? { src: avatar.src, still: avatar.still } : null;
}

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {ReturnType<typeof import("./sockets").createSockets>} options.sockets
 * @param {ReturnType<typeof import("./sessions").createSessions>} options.sessions
 * @param {ReturnType<typeof import("./voiceEnforcer").createVoiceEnforcer>} options.voiceEnforcer
 * @param {Function} options.changeAndPublish (the hub's)
 * @param {Function} options.guarded (guards.js)
 */
function createAccountEvents({
  logger,
  sockets,
  sessions,
  voiceEnforcer,
  changeAndPublish,
  guarded,
}) {
  /** An account change applied to one session: a bug there spares the rest. */
  function accountEvent(session, fn) {
    guarded(
      "account",
      "applying an account change failed",
      { session: session.id },
      fn,
    );
  }

  return {
    /** See the hub's renameAccount. */
    renameAccount({ id, displayName }) {
      for (const ws of sockets.ofAccount(id)) {
        ws.account.displayName = displayName;
      }
      const name = memberName(displayName);
      for (const session of sessions.live.values()) {
        const member = session.state.members[id];
        if (!member || member.name === name) continue;
        accountEvent(session, () =>
          changeAndPublish(session, SYSTEM, {
            type: "setMemberName",
            member: id,
            name,
          }),
        );
      }
    },

    /** See the hub's setAccountAvatar. */
    setAccountAvatar({ id, avatar }) {
      const next = memberAvatar(avatar);
      for (const ws of sockets.ofAccount(id)) ws.account.avatar = next;
      for (const session of sessions.live.values()) {
        const member = session.state.members[id];
        if (!member || sameAvatar(member.avatar, next)) continue;
        accountEvent(session, () =>
          changeAndPublish(session, SYSTEM, {
            type: "setMemberAvatar",
            member: id,
            avatar: next,
          }),
        );
      }
    },

    /** See the hub's setAccountPronouns. */
    setAccountPronouns({ id, pronouns }) {
      const next = memberPronouns(pronouns);
      for (const ws of sockets.ofAccount(id)) ws.account.pronouns = next;
      for (const session of sessions.live.values()) {
        const member = session.state.members[id];
        if (!member || (member.pronouns ?? "") === next) continue;
        accountEvent(session, () =>
          changeAndPublish(session, SYSTEM, {
            type: "setMemberPronouns",
            member: id,
            pronouns: next,
          }),
        );
      }
    },

    /** See the hub's revokeSessions. */
    revokeSessions(keys, reason) {
      const closing = sockets.revoke(keys, reason);
      // signed out: out of voice at once, wherever this was their last
      // socket (LiveKit would keep them in, refreshing their token)
      const done = new Set();
      for (const ws of closing) {
        const session = sessions.get(ws.session);
        const key = `${ws.session}\n${ws.memberId}`;
        if (!session || !ws.memberId || done.has(key)) continue;
        done.add(key);
        voiceEnforcer.signedOut(session, ws.memberId, closing);
      }
    },

    /** See the hub's removeAccount. */
    async removeAccount(id, stored) {
      for (const ws of sockets.ofAccount(id)) {
        sockets.fail(
          ws,
          ERROR_CODES.ACCOUNT_DELETED,
          "Account deleted",
          CLOSE_CODES.ACCOUNT_DELETED,
        );
      }
      const found = new Set(sessions.live.values());
      for (const name of stored) {
        try {
          const session = await sessions.open(name);
          if (session) found.add(session);
        } catch (error) {
          logger.error("loading session failed", { session: name, error });
        }
      }
      for (const session of found) {
        if (!Object.hasOwn(session.state.members, id)) continue;
        accountEvent(session, () => {
          changeAndPublish(session, SYSTEM, {
            type: "removeMember",
            member: id,
          });
          logger.info("removed a deleted account", { session: session.id });
        });
      }
    },
  };
}

module.exports = {
  createAccountEvents,
  memberAvatar,
  memberName,
  memberPronouns,
};
