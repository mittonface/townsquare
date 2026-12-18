// A change's effects (engine/types.ts Effect), performed once its views
// have gone out: notifications to the member concerned, the vote clock,
// and what goes to history, never to a client (finished games, chat).

/**
 * @param {object} options
 * @param {object} options.logger
 * @param {object} options.count
 * @param {{write: Function, chatMessage?: Function, chatMessageRemoved?: Function} | null} options.history
 *   writes to the database (server/history); none in memory mode
 * @param {(ws: object, message: object) => void} options.send (sockets.js)
 * @param {{scheduleTick: Function, cancelTick: Function}} options.clocks
 */
function createEffects({ logger, count, history, send, clocks }) {
  /**
   * Perform a command's effects. `origin` is the socket that sent the
   * command (none for the system's changes, the vote clock's ticks among
   * them).
   */
  function perform(session, effects, origin = null) {
    for (const effect of effects) {
      switch (effect.type) {
        case "notify":
          // only the member concerned hears about it (and, in a sandbox, a
          // storyteller viewing as that bot, #248)
          for (const ws of session.sockets) {
            if (ws.memberId === effect.to || ws.viewAs === effect.to) {
              send(ws, { t: "effect", effect });
            }
          }
          break;
        case "voteClock":
          if (effect.action === "schedule") {
            clocks.scheduleTick(session, effect.afterMs);
          } else {
            clocks.cancelTick(session);
          }
          break;
        case "gameEnded":
          // the whole game, every character included: it goes to history and
          // to no client, ever. Sandbox games (#248) stay out of history
          if (session.state.public.sandbox) {
            logger.info("game history not recorded: sandbox", {
              session: session.id,
            });
          } else {
            recordHistory(session, effect);
          }
          break;
        case "storytellerChanged":
          // everyone sees it in the view (public.storytellerNotice)
          logger.info("storyteller changed", {
            session: session.id,
            kind: effect.kind,
          });
          break;
        case "analytics":
          // the browser that acted reports it, timing phases on its own
          // clock; sandbox games (#248) aren't counted
          if (origin && !session.state.public.sandbox) {
            send(origin, { t: "effect", effect });
          }
          break;
        case "conversationsChanged":
          // where everyone is, spectators included: for the voice layer to
          // recompute who hears whom (#38), and to no client, ever
          break;
        case "chatMessage":
        case "chatMessageRemoved":
          // private threads and spectators' messages: history only (clients
          // get messages through their views), never forwarded. Sandbox
          // games (#248) stay out of history
          if (!session.state.public.sandbox) recordChat(session, effect);
          break;
        default:
          break;
      }
    }
  }

  /**
   * Settles once `session`'s row is in the store, which history refers to:
   * at once unless it is new and its first write is pending.
   */
  function stored(session) {
    return session.persisted ? undefined : session.saving;
  }

  /**
   * Record a chat message, or its removal, in history ("track everything,
   * don't surface": ADR 0002), in order, once the session's row is stored.
   * A failure is logged; the message stays in the live game.
   */
  function recordChat(session, effect) {
    const write =
      effect.type === "chatMessage"
        ? history?.chatMessage
        : history?.chatMessageRemoved;
    if (!write) return; // memory mode: no database
    const record = { ...effect };
    delete record.type;
    session.recording = Promise.all([stored(session), session.recording])
      .then(() => write.call(history, session.id, record))
      .catch((error) => {
        count.chatFailed?.();
        logger.error("recording a chat message failed", {
          session: session.id,
          kind: effect.type,
          error,
        });
      });
  }

  /**
   * Write a finished game to history, once the session's row is stored
   * (history refers to it). A failure is logged and counted; the
   * live game carries on, and the next gameEnded is a new attempt.
   */
  function recordHistory(session, effect) {
    if (!history) {
      logger.debug("game history not recorded: no database", {
        session: session.id,
        game: effect.gameNumber,
      });
      return;
    }
    const record = { ...effect };
    delete record.type;
    session.recording = Promise.all([stored(session), session.recording])
      .then(() => history.write(session.id, record))
      .then(
        ({ written }) => {
          if (written) count.historyWritten?.();
          logger.info(
            written ? "game history written" : "game history already written",
            { session: session.id, game: record.gameNumber },
          );
        },
        (error) => {
          count.historyFailed?.();
          logger.error("writing game history failed", {
            session: session.id,
            game: record.gameNumber,
            error,
          });
        },
      );
  }

  return { perform };
}

module.exports = { createEffects };
