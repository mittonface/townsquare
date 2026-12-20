// The client messages of the /v2/<session> protocol (engine/protocol.ts,
// server/README.md): join, command, ping and voiceToken, and a socket
// closing.
const crypto = require("crypto");
const WebSocket = require("ws");
const {
  PEEK_IDENTITY,
  apply,
  createGame,
  mayPeek,
  mayPublishCamera,
  voiceIdentity,
} = require("../../engine/index.ts");
const {
  CLOSE_CODES,
  ERROR_CODES,
  PROTOCOL_VERSION,
  parseClientMessage,
} = require("../../engine/protocol.ts");
const { sameAvatar } = require("../../engine/avatars.ts");
const { createTokenBucket } = require("../tokenBucket");
const { memberName } = require("./accounts");
const { SYSTEM } = require("./sessions");
const { createSandbox } = require("./sandbox");

/**
 * Commands whose `seed` (the Wraith's catch rolls, #354 and #395) the
 * server always picks itself.
 */
const SEEDED = new Set([
  "sendWake",
  "startConversation",
  "inviteToConversation",
  "setWraithMode",
]);

/** Chat messages per member and session (#112): a burst, then 1 every 2 s. */
const CHAT_RATE_LIMIT = { burst: 8, perSecond: 0.5 };
/** The error a rate-limited chat message gets (the socket stays open). */
const CHAT_RATE_LIMITED = "slow down: too many chat messages";

/**
 * @param {object} options
 * @param {import("../sessions").SessionStore} options.store
 * @param {object} options.logger
 * @param {object} options.count
 * @param {() => number} options.now
 * @param {ReturnType<typeof import("./sessions").createSessions>} options.sessions
 * @param {ReturnType<typeof import("./sockets").createSockets>} options.sockets
 * @param {ReturnType<typeof import("./views").createViews>} options.views
 * @param {ReturnType<typeof import("./voiceEnforcer").createVoiceEnforcer>} options.voiceEnforcer
 * @param {ReturnType<typeof import("../voice").createVoice> | null} options.voice
 * @param {Function} options.change apply a command, unpublished (the hub's)
 * @param {Function} options.publish send views, then perform effects
 * @param {Function} options.changeAndPublish (the hub's)
 * @param {Function} options.crashed (guards.js)
 * @param {Function} options.guarded (guards.js)
 * @param {() => boolean} options.isClosed has the hub closed?
 * @param {number} options.maxSpectators spectators one session may have
 * @param {{burst: number, perSecond: number}} [options.chatRateLimit]
 * @param {(accountId: string) => boolean} options.sandboxAllowed may this
 *   account host sandbox games and drive their bots (#248)?
 */
function createProtocol({
  store,
  logger,
  count,
  now,
  sessions,
  sockets,
  views,
  voiceEnforcer,
  voice,
  change,
  publish,
  changeAndPublish,
  crashed,
  guarded,
  isClosed,
  maxSpectators,
  chatRateLimit = CHAT_RATE_LIMIT,
  sandboxAllowed,
}) {
  const { send, fail } = sockets;
  const sandbox = createSandbox({
    logger,
    count,
    sessions,
    sockets,
    views,
    change,
    publish,
    changeAndPublish,
    chatAllowed,
    allowed: sandboxAllowed,
  });

  /**
   * Start the socket's session with its account as the storyteller, not
   * yet connected (the join connects them): a new game, or a fresh one
   * under a name whose game ended (#281). Resolves to the session: the one
   * created, or the one another storyteller created first (here, or on
   * another server task: the store lets only one create a name), or
   * undefined if that one has gone again already.
   */
  async function create(ws, asSandbox) {
    const id = ws.account.id;
    let state = createGame("tb", { sandbox: !!asSandbox });
    // the storyteller is in it from the start: their own second join (a
    // second tab, on another server task) finds them there, anyone else's
    // is refused as a second storyteller
    for (const command of [
      {
        type: "addMember",
        member: {
          id,
          kind: "storyteller",
          name: memberName(ws.account.displayName),
          avatar: ws.account.avatar,
          pronouns: ws.account.pronouns,
        },
      },
      { type: "setConnected", member: id, connected: false },
    ]) {
      const result = apply(state, SYSTEM, command);
      if (!result.ok) throw new Error(`creating a session: ${result.error}`);
      state = result.state;
    }
    const created = await sessions.create(ws.session, state);
    if (created) {
      logger.info("session created", {
        session: ws.session,
        ...(asSandbox ? { sandbox: true } : {}),
      });
      return created;
    }
    return sessions.get(ws.session) ?? sessions.open(ws.session);
  }

  async function join(ws, { as, sandbox: asSandbox, host }) {
    if (ws.memberId || ws.joining) {
      return fail(ws, ERROR_CODES.ALREADY_JOINED, "Already joined");
    }
    // who joins is the socket's account, never something the client says
    const id = ws.account.id;
    ws.joining = true;
    let session;
    let endedAt;
    try {
      session = await sessions.open(ws.session);
      // closed for good (#145): not a name to start a new game under,
      // unless its storyteller's Host asks for that (#281)
      if (!session && !host) endedAt = await store.endedAt(ws.session);
    } catch (error) {
      logger.error("loading session failed", { session: ws.session, error });
      ws.close(1011, "Session store unavailable");
      return;
    }
    ws.joining = false;
    if (ws.readyState !== WebSocket.OPEN || isClosed()) return;
    // created meanwhile by another join that was waiting too (a double
    // click, a second tab, a reconnect during creation): join that one
    // (#155)
    if (!session && sessions.get(ws.session)) {
      session = sessions.get(ws.session);
      endedAt = undefined;
    }

    if (!session && endedAt !== undefined) {
      logger.info("rejected join: session ended", { session: ws.session });
      return fail(
        ws,
        ERROR_CODES.SESSION_ENDED,
        "This session has ended.",
        CLOSE_CODES.SESSION_ENDED,
      );
    }
    if (!session) {
      if (as !== "storyteller") {
        return fail(
          ws,
          ERROR_CODES.NO_SESSION,
          "No storyteller has started this session yet.",
          CLOSE_CODES.NO_SESSION,
        );
      }
      // a sandbox game (#248): only for an allow-listed account, and only
      // now, when the session is created
      if (asSandbox && !sandboxAllowed(id)) {
        logger.info("rejected sandbox: not allowed", { session: ws.session });
        return fail(
          ws,
          ERROR_CODES.SANDBOX_NOT_ALLOWED,
          "This account can't host sandbox games.",
          CLOSE_CODES.SANDBOX_NOT_ALLOWED,
        );
      }
      ws.joining = true;
      try {
        session = await create(ws, asSandbox);
      } catch (error) {
        logger.error("creating session failed", {
          session: ws.session,
          error,
        });
        ws.close(1011, "Session store unavailable");
        return;
      }
      ws.joining = false;
      // gone meanwhile: the session waits for its storyteller like any
      // nobody is connected to, and closes after the TTL if they don't come
      if (ws.readyState !== WebSocket.OPEN || isClosed()) return;
      if (!session) {
        // created first elsewhere, and ended again already: try again
        return fail(
          ws,
          ERROR_CODES.NO_SESSION,
          "No storyteller has started this session yet.",
          CLOSE_CODES.NO_SESSION,
        );
      }
    }

    const existing = session.state.members[id];
    // only a member who is a storyteller in this game may join as one: the
    // creator (a member from the start), or someone promoted later (#3)
    if (as === "storyteller" && existing?.kind !== "storyteller") {
      logger.info("rejected storyteller join", { session: session.id });
      return fail(
        ws,
        ERROR_CODES.NOT_STORYTELLER,
        "This session already has a storyteller.",
        CLOSE_CODES.NOT_STORYTELLER,
      );
    }

    // a new spectator, once the session has as many as it allows (#158)
    if (
      as === "spectator" &&
      !existing &&
      Object.values(session.state.members).filter((m) => m.kind === "spectator")
        .length >= maxSpectators
    ) {
      logger.info("rejected spectator join: session full", {
        session: session.id,
      });
      return fail(
        ws,
        ERROR_CODES.SESSION_FULL,
        "This game has as many spectators as it can take.",
        CLOSE_CODES.SESSION_FULL,
      );
    }

    // the name, avatar and pronouns as they are now (the upgrade's, or a
    // change since)
    const name = memberName(ws.account.displayName);
    const avatar = ws.account.avatar;
    const pronouns = ws.account.pronouns;
    // published together once the welcome is out
    let changed = false;
    const effects = [];
    const joinChange = (command) => {
      const result = change(session, SYSTEM, command);
      if (!result.ok) return;
      changed = true;
      effects.push(...result.effects);
    };
    if (!existing) {
      joinChange({
        type: "addMember",
        member: { id, kind: as, name, avatar, pronouns },
      });
    } else {
      if (!existing.connected) {
        joinChange({ type: "setConnected", member: id, connected: true });
      }
      // renamed while this session wasn't loaded: correct it now
      if (existing.name !== name) {
        joinChange({ type: "setMemberName", member: id, name });
      }
      if (!sameAvatar(existing.avatar, avatar)) {
        joinChange({ type: "setMemberAvatar", member: id, avatar });
      }
      if ((existing.pronouns ?? "") !== pronouns) {
        joinChange({ type: "setMemberPronouns", member: id, pronouns });
      }
    }
    ws.memberId = id;
    session.sockets.add(ws);
    voiceEnforcer.cancelExit(session, id);
    session.emptySince = null;
    sessions.persist(session);

    const me = session.state.members[id];
    logger.info("joined", {
      session: session.id,
      kind: me.kind,
      resumed: !!existing,
    });
    send(ws, {
      t: "welcome",
      protocol: PROTOCOL_VERSION,
      session: session.id,
      me,
      voice: !!voice,
    });
    if (changed) publish(session, effects);
    else views.sendView(ws, session);
  }

  /**
   * Whether `member` may send another chat message now: a token bucket per
   * member and session, shared by all their sockets.
   */
  function chatAllowed(session, member) {
    if (!session.chatBuckets.has(member)) {
      session.chatBuckets.set(member, createTokenBucket(chatRateLimit, now));
    }
    return session.chatBuckets.get(member).take();
  }

  /**
   * What only the server decides. A timer (#245) starts on the server's
   * clock, never the sender's: every client counts down to the same end
   * from its own offset to this clock. A wake's seed for the Wraith's catch
   * rolls (#354) is the server's own random number, whatever a client sent,
   * so nobody can pick or predict a roll; the same for the Wraith's rolls
   * in voice (#395): a storyteller's invite, or the Wraith opening its eyes
   * during a chat.
   */
  function stampHost(command) {
    if (!command || typeof command !== "object") return command;
    if (command.type === "setTimer") return { ...command, at: now() };
    if (SEEDED.has(command.type)) {
      return { ...command, seed: crypto.randomInt(0, 2 ** 32) };
    }
    return command;
  }

  function command(ws, { id, command }) {
    if (!ws.memberId) {
      return fail(ws, ERROR_CODES.NOT_JOINED, "Join before sending commands");
    }
    const session = sessions.get(ws.session);
    // chat has its own, tighter limit per member: every attempt counts
    if (command.type === "sendMessage" && !chatAllowed(session, ws.memberId)) {
      count.rejected();
      logger.info("chat rate limited", { session: session.id });
      return send(ws, {
        t: "result",
        id,
        ok: false,
        error: CHAT_RATE_LIMITED,
      });
    }
    // every command is applied as the authenticated member (#1)
    const result = changeAndPublish(
      session,
      { kind: "member", id: ws.memberId },
      stampHost(command),
      ws,
    );
    const kind = session.state.members[ws.memberId]?.kind;
    logger.debug("command", {
      session: session.id,
      kind,
      command: String(command.type).slice(0, 32),
      ok: result.ok,
    });
    if (result.ok) {
      count.applied();
      send(ws, { t: "result", id, ok: true });
    } else {
      count.rejected();
      send(ws, { t: "result", id, ok: false, error: result.error });
    }
  }

  /**
   * A token for the socket's member to join the session's voice room. A
   * spectator without a listener id gets a new random one first; everyone
   * receives the views with it before the token is sent.
   */
  async function voiceToken(ws, { id, peek }) {
    const refuse = (error) =>
      send(ws, { t: "voiceToken", id, ok: false, error });
    if (!voice) return refuse("voice_disabled");
    const session = ws.memberId && sessions.get(ws.session);
    const member = session && session.state.members[ws.memberId];
    if (!member) return refuse("not_joined");
    if (peek) return peekToken(ws, id, session, member, refuse);
    if (
      member.kind === "spectator" &&
      voiceIdentity(session.state, member.id) === null
    ) {
      const result = changeAndPublish(session, SYSTEM, {
        type: "assignListener",
        member: member.id,
        listener: `listener:${crypto.randomBytes(12).toString("base64url")}`,
      });
      if (!result.ok) return refuse("unavailable");
    }
    const identity = voiceIdentity(session.state, member.id);
    const canPublish = member.kind !== "spectator";
    let token;
    try {
      token = await voice.mintToken({
        room: session.id,
        identity,
        canPublish,
        canPublishVideo: mayPublishCamera(session.state, member.id),
      });
    } catch (error) {
      logger.error("minting a voice token failed", {
        session: session.id,
        error,
      });
      return refuse("unavailable");
    }
    send(ws, {
      t: "voiceToken",
      id,
      ok: true,
      url: voice.url,
      token,
      identity,
    });
  }

  /**
   * A token for the Wraith's hidden connection (#395): only for a Wraith
   * listening in now (engine/wraithChats.ts `mayPeek`), as PEEK_IDENTITY,
   * hidden from everyone in the room and unable to publish anything (its
   * microphone and camera are off whatever its client does). The voice
   * enforcer removes it as soon as the Wraith stops listening.
   */
  async function peekToken(ws, id, session, member, refuse) {
    if (!mayPeek(session.state, member.id)) return refuse("not_allowed");
    let token;
    try {
      token = await voice.mintToken({
        room: session.id,
        identity: PEEK_IDENTITY,
        canPublish: false,
      });
    } catch (error) {
      logger.error("minting a voice token failed", {
        session: session.id,
        error,
      });
      return refuse("unavailable");
    }
    send(ws, {
      t: "voiceToken",
      id,
      ok: true,
      url: voice.url,
      token,
      identity: PEEK_IDENTITY,
    });
  }

  /** Handle one text message (message() catches what this throws). */
  function handleMessage(ws, text) {
    const message = parseClientMessage(text);
    if (!message) {
      logger.debug("dropped invalid message", {
        session: ws.session,
        bytes: text.length,
      });
      return fail(ws, ERROR_CODES.BAD_MESSAGE, "Malformed message");
    }
    switch (message.t) {
      case "join":
        return join(ws, message).catch((error) =>
          crashed(ws, "join failed", error),
        );
      case "command":
        return command(ws, message);
      case "ping":
        // the server's clock, for clients to count down timers (#245)
        return send(ws, { t: "pong", now: now() });
      case "voiceToken":
        return voiceToken(ws, message);
      case "sandbox":
        if (!ws.memberId) {
          return fail(ws, ERROR_CODES.NOT_JOINED, "Join first");
        }
        return sandbox.handle(ws, message);
    }
  }

  /** A socket closed (it is out of the socket indexes already). */
  function disconnected(ws) {
    // shutting down: close() has written everyone disconnected already, once
    // per session, rather than twice per member here (#155)
    if (isClosed()) return;
    const session = sessions.get(ws.session);
    if (!ws.memberId || !session || !session.sockets.delete(ws)) {
      // a socket that never joined was someone connected too
      if (session && session.emptySince !== null) sessions.markEmpty(session);
      // a socket that never finished joining (it may have cancelled the
      // voice exit timer): start it again if they're gone
      const member = ws.account?.id;
      if (
        session &&
        member &&
        Object.hasOwn(session.state.members, member) &&
        !sockets.present(session, member) &&
        !session.voiceExits.has(member)
      ) {
        voiceEnforcer.scheduleExit(session, member);
      }
      return;
    }
    const stillHere = [...session.sockets].some(
      (other) => other.memberId === ws.memberId,
    );
    if (!stillHere) {
      const result = change(session, SYSTEM, {
        type: "setConnected",
        member: ws.memberId,
        connected: false,
      });
      // a bug here mustn't stop the bookkeeping below (voice exit, empty)
      if (result.ok) {
        guarded(
          "disconnect",
          "handling a disconnect failed",
          { session: session.id },
          () => publish(session, result.effects),
        );
      }
      voiceEnforcer.scheduleExit(session, ws.memberId);
    }
    logger.info("left", { session: session.id });
    sessions.markEmpty(session);
  }

  return {
    /** See the hub's message. */
    message(ws, text) {
      if (ws.refused) return undefined;
      let handled;
      try {
        handled = handleMessage(ws, text);
      } catch (error) {
        return crashed(ws, "handling a message failed", error);
      }
      return handled instanceof Promise
        ? handled.catch((error) =>
            crashed(ws, "handling a message failed", error),
          )
        : handled;
    },

    disconnected,
  };
}

module.exports = { createProtocol, CHAT_RATE_LIMIT, CHAT_RATE_LIMITED };
