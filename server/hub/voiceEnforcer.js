// Voice and camera enforcement (#38, #129): the LiveKit room of a session
// held here has only the members the game allows in it, with the camera
// grants the game allows them. Changes are enforced as they happen
// (leaveVoice, syncCameras, exits after a disconnect), LiveKit's webhooks
// are checked at once, and a periodic sweep is the backstop. Voice
// enforcement assumes one server task per session (server/README.md,
// "Voice").
const {
  PEEK_IDENTITY,
  mayPeek,
  mayPublishCamera,
  voiceIdentity,
} = require("../../engine/index.ts");

/** The members who may be in the room as the Wraith's hidden identity (#395). */
const peekers = (state) =>
  Object.keys(state.members).filter((member) => mayPeek(state, member));

/**
 * @param {object} options
 * @param {ReturnType<typeof import("../voice").createVoice> | null} options.voice
 *   null: voice is off, and everything here does nothing
 * @param {object} options.logger
 * @param {object} options.count
 * @param {{setTimeout: Function, clearTimeout: Function}} options.timers
 * @param {() => number} options.now
 * @param {number} options.startedAt when this server started
 * @param {number} options.voiceGrace ms a member's last socket may be gone
 *   before they are removed from the voice room too
 * @param {number} options.voiceRetryMs wait before retrying a failed
 *   LiveKit request (retryOnce)
 * @param {number} options.voiceStartupGrace ms after start during which
 *   nobody is removed or has their camera changed by a check
 * @param {(id: string) => object | undefined} options.getSession the live
 *   session `id`, if it is held here
 * @param {(session: object, member: string, except?: Set<object>) => boolean} options.present
 *   does `member` have an open socket for `session`?
 * @param {() => boolean} options.isClosed has the hub closed?
 * @param {Function} options.guarded (guards.js)
 * @param {Function} options.timerBody (guards.js)
 */
function createVoiceEnforcer({
  voice,
  logger,
  count,
  timers,
  now,
  startedAt,
  voiceGrace,
  voiceRetryMs,
  voiceStartupGrace,
  getSession,
  present,
  isClosed,
  guarded,
  timerBody,
}) {
  /** A sweep is running (sweep): the next one waits its turn. */
  let sweeping = false;

  const startingUp = () => now() - startedAt < voiceStartupGrace;

  /**
   * Call `fn` (a LiveKit request) and pass its result to `done`. A failure
   * is retried once after `voiceRetryMs` (timer `name`); a second one goes
   * to `failed`. Not awaited.
   */
  function retryOnce(name, room, fn, done, failed) {
    const attempt = (retry) =>
      fn().then(done, (error) => {
        if (!retry) return failed(error);
        const timer = timers.setTimeout(
          timerBody(name, { id: room }, () => attempt(false)),
          voiceRetryMs,
        );
        timer?.unref?.();
        return undefined;
      });
    attempt(true);
  }

  /**
   * Remove `identity` from the session's voice room. A failure is retried
   * once, then logged (retryOnce).
   */
  function removeFromVoice(room, identity, why) {
    if (!voice) return;
    retryOnce(
      "voice retry",
      room,
      () => voice.removeParticipant(room, identity),
      (removed) => {
        if (removed) logger.info("removed from voice", { session: room, why });
      },
      (error) => {
        count.voiceRemoveFailed?.();
        logger.warn("removing from voice failed", {
          session: room,
          why,
          error,
        });
      },
    );
  }

  /**
   * Remove from the voice room everyone whose voice identity or right to
   * speak changed with the last command (a role change, a spectator moving,
   * leaving the game). Their token named the old identity and grant. Their
   * client sees the new view.voice: a spectator who moved asks for a new
   * listener id; anyone whose role changed has to join voice again
   * themselves (ADR 0001 section 7).
   */
  function leaveVoice(session, before) {
    if (!voice) return;
    for (const id of Object.keys(before.members)) {
      const was = voiceIdentity(before, id);
      if (was === null) continue;
      const now = voiceIdentity(session.state, id);
      const spoke = before.members[id].kind !== "spectator";
      const speaks =
        Object.hasOwn(session.state.members, id) &&
        session.state.members[id].kind !== "spectator";
      if (now === was && spoke === speaks) continue;
      removeFromVoice(session.id, was, "changed");
    }
    // the Wraith's hidden connection (#395): out the moment a Wraith who
    // was listening in no longer may (eyes closed, dawn, the style or its
    // character changed), so it can't hear a word more
    const may = new Set(peekers(session.state));
    if (peekers(before).some((member) => !may.has(member))) {
      removeFromVoice(session.id, PEEK_IDENTITY, "stopped listening");
    }
  }

  /**
   * Grant or take away `identity`'s camera in the voice room (#129). A
   * failure is retried once, then logged (retryOnce).
   */
  function setCamera(room, identity, allowed, why) {
    if (!voice) return;
    retryOnce(
      "camera retry",
      room,
      () => voice.setCameraAllowed(room, identity, allowed),
      (done) => {
        if (done) {
          logger.info("camera grant changed", { session: room, allowed, why });
        }
      },
      (error) => {
        count.voiceCameraFailed?.();
        logger.warn("changing a camera grant failed", {
          session: room,
          allowed,
          why,
          error,
        });
      },
    );
  }

  /**
   * Keep everyone's camera grant in step with the game (#129): whoever may
   * no longer publish a camera (nightfall outside a storyteller
   * conversation, a storyteller's switch) loses it in LiveKit at once, so a
   * modified client can't stay visible; whoever may again gets it back.
   * Members whose voice identity changed are being removed (leaveVoice) and
   * rejoin with a new token.
   */
  function syncCameras(session, before) {
    if (!voice) return;
    for (const id of Object.keys(session.state.members)) {
      const identity = voiceIdentity(session.state, id);
      if (identity !== id || voiceIdentity(before, id) !== id) continue;
      if (before.members[id]?.kind === "spectator") continue;
      const now = mayPublishCamera(session.state, id);
      if (now === mayPublishCamera(before, id)) continue;
      setCamera(session.id, identity, now, now ? "allowed" : "not allowed");
    }
  }

  /**
   * May `identity` publish a camera in `session`'s room now? Null for an
   * identity that isn't a storyteller's or player's (spectators' tokens
   * can't publish anything).
   */
  function cameraRule(session, identity) {
    if (!Object.hasOwn(session.state.members, identity)) return null;
    if (session.state.members[identity].kind === "spectator") return null;
    return mayPublishCamera(session.state, identity);
  }

  /**
   * Bring a participant's camera grant in line with the game, given what
   * LiveKit says about them (`cameraAllowed`: their grant has the camera;
   * `camera`: they publish one). The backstop for a grant change that
   * failed or a token minted before the game changed. Same conditions as
   * checkVoiceParticipant.
   */
  function checkCamera(room, identity, { cameraAllowed, camera }, why) {
    if (startingUp()) return;
    const session = getSession(room);
    if (!session) return;
    const allowed = cameraRule(session, identity);
    if (allowed === null) return;
    if (!allowed && (cameraAllowed || camera)) {
      setCamera(room, identity, false, why);
    } else if (allowed && cameraAllowed === false) {
      setCamera(room, identity, true, why);
    }
  }

  /**
   * May `identity` be in `room`'s voice room now? Only as the current voice
   * identity of a member who has a socket in the session, or whose last
   * socket closed less than `voiceGrace` ago. Retired listener ids, old
   * role identities, signed-out members and anyone unknown may not.
   * `session` is the room's session, loaded in this process.
   */
  function mayBeInVoice(session, identity) {
    if (identity === PEEK_IDENTITY) {
      // the Wraith's hidden connection (#395): a Wraith listening in now
      return peekers(session.state).some(
        (member) => present(session, member) || session.voiceExits.has(member),
      );
    }
    for (const member of Object.keys(session.state.members)) {
      if (voiceIdentity(session.state, member) !== identity) continue;
      return present(session, member) || session.voiceExits.has(member);
    }
    return false;
  }

  /**
   * Remove `identity` from `room` unless it may be there (mayBeInVoice).
   * Only for rooms whose session is loaded here, and not in the first
   * `voiceStartupGrace` after start: during a deploy another task holds
   * the sessions, and after a restart members are still coming back, so
   * acting then would end everyone's voice.
   */
  function checkVoiceParticipant(room, identity, why) {
    if (startingUp()) {
      logger.debug("voice check skipped: starting up", { session: room });
      return;
    }
    const session = getSession(room);
    if (!session) {
      logger.debug("voice check skipped: session not loaded here", {
        session: room,
      });
      return;
    }
    if (!mayBeInVoice(session, identity)) {
      removeFromVoice(room, identity, why);
    }
  }

  /**
   * One sweep: check the participants of every voice room whose session is
   * loaded here. Failures are logged.
   */
  async function sweepRooms() {
    let rooms;
    try {
      rooms = await voice.listRooms();
    } catch (error) {
      logger.warn("listing voice rooms failed", { error });
      return;
    }
    await Promise.all(
      rooms
        .filter((room) => getSession(room))
        .map(async (room) => {
          try {
            for (const p of await voice.listParticipants(room)) {
              checkVoiceParticipant(room, p.identity, "swept");
              checkCamera(room, p.identity, p, "swept");
            }
          } catch (error) {
            logger.warn("listing voice participants failed", {
              session: room,
              error,
            });
          }
        }),
    );
  }

  /**
   * `member`'s last socket closed: unless one is back within `voiceGrace`,
   * take them out of the voice room too (LiveKit would otherwise keep them
   * in, refreshing their token).
   */
  function scheduleExit(session, member) {
    if (!voice || isClosed()) return;
    cancelExit(session, member);
    const timer = timers.setTimeout(
      timerBody("voice exit", session, () => {
        session.voiceExits.delete(member);
        if (getSession(session.id) !== session) return;
        if (present(session, member)) return;
        const identity = voiceIdentity(session.state, member);
        if (identity) removeFromVoice(session.id, identity, "disconnected");
        if (mayPeek(session.state, member)) {
          removeFromVoice(session.id, PEEK_IDENTITY, "disconnected");
        }
      }),
      voiceGrace,
    );
    timer?.unref?.();
    session.voiceExits.set(member, timer);
  }

  function cancelExit(session, member) {
    const timer = session.voiceExits.get(member);
    if (timer === undefined) return;
    timers.clearTimeout(timer);
    session.voiceExits.delete(member);
  }

  return {
    leaveVoice,
    syncCameras,
    scheduleExit,
    cancelExit,

    /** Stop every pending exit of `session` (it is closing). */
    cancelExits(session) {
      for (const member of [...session.voiceExits.keys()]) {
        cancelExit(session, member);
      }
    },

    /**
     * `member` signed out (their sockets in `closing` are being closed):
     * unless they have another socket in `session`, out of voice at once
     * (LiveKit would keep them in, refreshing their token).
     */
    signedOut(session, member, closing) {
      if (present(session, member, closing)) return;
      cancelExit(session, member);
      const identity = voiceIdentity(session.state, member);
      if (identity) removeFromVoice(session.id, identity, "signed out");
      if (mayPeek(session.state, member)) {
        removeFromVoice(session.id, PEEK_IDENTITY, "signed out");
      }
    },

    /** Delete a closed session's LiveKit room, which disconnects anyone left. */
    deleteRoom(id) {
      if (!voice) return;
      voice.deleteRoom(id).then(
        (deleted) => {
          if (deleted) logger.info("voice room deleted", { session: id });
        },
        (error) =>
          logger.warn("deleting the voice room failed", { session: id, error }),
      );
    },

    /** See the hub's voiceParticipantJoined. */
    participantJoined(room, identity, camera = null) {
      if (!voice || typeof room !== "string" || typeof identity !== "string") {
        return;
      }
      guarded(
        "voice",
        "checking a voice participant failed",
        { session: room },
        () => {
          checkVoiceParticipant(room, identity, "not allowed in");
          // a token minted before the game changed (#129): its camera grant
          if (camera) checkCamera(room, identity, camera, "joined");
        },
      );
    },

    /** See the hub's voiceTrackPublished. */
    trackPublished(room, identity, { camera }) {
      if (!voice || typeof room !== "string" || typeof identity !== "string") {
        return;
      }
      if (!camera) return;
      guarded(
        "voice",
        "checking a published camera failed",
        { session: room },
        () => checkCamera(room, identity, { camera: true }, "published"),
      );
    },

    /** See the hub's sweepVoice. */
    async sweep() {
      if (!voice || isClosed() || sweeping) return;
      if (startingUp()) return;
      sweeping = true;
      try {
        await sweepRooms();
      } finally {
        sweeping = false;
      }
    },
  };
}

module.exports = { createVoiceEnforcer };
