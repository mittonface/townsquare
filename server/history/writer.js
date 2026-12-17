// Game history (ADR 0002 phase 5): when a storyteller ends a game, the engine
// emits a `gameEnded` effect (engine/result.ts) and the hub hands it to this
// writer, which stores the finished game in the four history tables
// (server/migrations/0001_initial_schema.sql) in ONE transaction.
//
// The record holds every character in the game. It goes to the database and
// nowhere else: the hub never forwards `gameEnded` to a client.
//
// Idempotent: games is unique on (live_session_id, game_number), and the
// insert there is `ON CONFLICT DO NOTHING`. A retried or duplicated record for
// the same game finds the row and writes nothing, whatever the interleaving:
// a concurrent duplicate waits on the unique index until the first commits.
//
// What is recorded, and what is not:
// - Every member becomes a participant row (storytellers, players and
//   spectators), so every ballot has a participant to point at. A member
//   whose id is an account's links to it; otherwise account_id stays null.
// - A vote's nominator and nominee are participants, or null for a seat
//   nobody held when the nomination ended.
// - A ballot is stored for each member who voted. A raised hand from a seat
//   nobody held has no participant and is not stored; game_votes.count still
//   includes it. Spectators cannot vote, so they have no ballots (but do have
//   a participant row). A member counted twice (two votes) has votes = 2.
// - started_at is null: the engine doesn't track when a game began. The
//   script is stored only for custom scripts (official editions are named by
//   edition_id).
//
// Chat messages (#112) are not part of the finished game's record: each is
// written to game_messages as it is sent (chatMessage), and a storyteller's
// removal marks it (chatMessageRemoved). See migration 0003.
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const MAX_NAME = 40;

/** The first `max` code points of `text` (a column limit counts characters). */
const clip = (text, max) => [...text].slice(0, max).join("") || "?";

/**
 * @param {import("pg").Pool} pool
 * @param {{now?: () => number}} [options]
 * @returns {{write: (liveSession: string, record: object) => Promise<{written: boolean, gameId?: string}>,
 *   chatMessage: (liveSession: string, record: object) => Promise<{written: boolean}>,
 *   chatMessageRemoved: (liveSession: string, record: object) => Promise<{written: boolean}>}}
 */
function createHistoryWriter(pool, { now = Date.now } = {}) {
  return {
    /**
     * Write one finished game. `liveSession` is the /v2 session name and
     * `record` the `gameEnded` effect. Resolves `{ written: false }` if the
     * game was already recorded.
     */
    async write(liveSession, record) {
      const client = await pool.connect();
      try {
        await client.query("BEGIN");
        const { rows: sessions } = await client.query(
          "SELECT id FROM live_sessions WHERE name = $1",
          [liveSession],
        );
        if (!sessions.length) {
          throw new Error(`no stored live session "${liveSession}"`);
        }
        const { edition } = record.script;
        const custom = edition.id === "custom";
        const { rows: games } = await client.query(
          `INSERT INTO games (live_session_id, game_number, ended_at, winner,
                              edition_id, script_name, script)
           VALUES ($1, $2, $3, $4, $5, $6, $7::jsonb)
           ON CONFLICT (live_session_id, game_number) DO NOTHING
           RETURNING id`,
          [
            sessions[0].id,
            record.gameNumber,
            new Date(now()),
            record.winner,
            edition.id,
            edition.name ?? null,
            custom
              ? JSON.stringify({
                  roles: record.script.roles,
                  customRoles: record.script.customRoles,
                })
              : null,
          ],
        );
        if (!games.length) {
          await client.query("COMMIT");
          return { written: false };
        }
        const gameId = games[0].id;

        const participant = new Map(); // member id -> participant id
        for (const p of record.participants) {
          const { rows } = await client.query(
            `INSERT INTO game_participants
               (game_id, account_id, name, kind, seat_id, seat_index,
                character, told_character, alignment, is_dead, result)
             VALUES ($1, (SELECT id FROM accounts WHERE id = $2::uuid),
                     $3, $4, $5, $6, $7, $8, $9, $10, $11)
             RETURNING id`,
            [
              gameId,
              UUID.test(p.member) ? p.member : null,
              clip(p.name, MAX_NAME),
              p.kind,
              p.seat,
              p.seatIndex,
              p.character,
              p.toldCharacter,
              p.alignment,
              p.kind === "player" ? p.isDead : null,
              p.result,
            ],
          );
          participant.set(p.member, rows[0].id);
        }

        for (const [ordinal, vote] of record.votes.entries()) {
          await client.query(
            `INSERT INTO game_votes
               (game_id, ordinal, day, nominator_id, nominee_id, kind, count,
                majority, secret, at)
             VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
            [
              gameId,
              ordinal,
              vote.day,
              participant.get(vote.nominatorMember) ?? null,
              participant.get(vote.nomineeMember) ?? null,
              vote.kind,
              vote.count,
              vote.majority,
              vote.secret,
              typeof vote.at === "number" ? new Date(vote.at) : null,
            ],
          );
          const ballots = new Map(); // participant id -> votes
          for (const member of vote.voterMembers) {
            const id = participant.get(member);
            if (id) ballots.set(id, Math.min((ballots.get(id) ?? 0) + 1, 2));
          }
          for (const [id, votes] of ballots) {
            await client.query(
              `INSERT INTO game_ballots (game_id, vote_ordinal, participant_id, votes)
               VALUES ($1, $2, $3, $4)`,
              [gameId, ordinal, id, votes],
            );
          }
        }
        await client.query("COMMIT");
        return { written: true, gameId };
      } catch (error) {
        await client.query("ROLLBACK").catch(() => {});
        throw error;
      } finally {
        client.release();
      }
    },

    /**
     * Record one chat message as it is sent (#112): `record` is the
     * engine's `chatMessage` effect. Resolves `{ written: false }` if the
     * live session isn't stored. A message number seen before (the server
     * lost a write and reused it) replaces the old row: migration 0003.
     */
    async chatMessage(liveSession, record) {
      const { rowCount } = await pool.query(
        `INSERT INTO game_messages
           (live_session_id, game_number, thread, ordinal, channel,
            sender_account_id, sender_name, sender_kind, text, phase_time,
            phase_number, sent_at)
         SELECT s.id, $2, $3, $4, $5,
                (SELECT id FROM accounts WHERE id = $6::uuid),
                $7, $8, $9, $10, $11, $12
         FROM live_sessions s WHERE s.name = $1
         ON CONFLICT ON CONSTRAINT game_messages_message_key DO UPDATE SET
           channel = EXCLUDED.channel,
           sender_account_id = EXCLUDED.sender_account_id,
           sender_name = EXCLUDED.sender_name,
           sender_kind = EXCLUDED.sender_kind,
           text = EXCLUDED.text,
           phase_time = EXCLUDED.phase_time,
           phase_number = EXCLUDED.phase_number,
           sent_at = EXCLUDED.sent_at,
           removed_at = NULL,
           removed_by_account_id = NULL`,
        [
          liveSession,
          record.gameNumber,
          record.thread,
          record.n,
          record.channel,
          record.from && UUID.test(record.from) ? record.from : null,
          [...record.name].slice(0, MAX_NAME).join(""),
          record.kind,
          record.text,
          record.phase.time,
          record.phase.number,
          new Date(now()),
        ],
      );
      return { written: rowCount > 0 };
    },

    /** Mark a message removed by a storyteller (the `chatMessageRemoved` effect). */
    async chatMessageRemoved(liveSession, record) {
      const { rowCount } = await pool.query(
        `UPDATE game_messages m
         SET removed_at = $5,
             removed_by_account_id = (SELECT id FROM accounts WHERE id = $6::uuid)
         FROM live_sessions s
         WHERE s.name = $1 AND m.live_session_id = s.id
           AND m.game_number = $2 AND m.thread = $3 AND m.ordinal = $4
           AND m.removed_at IS NULL`,
        [
          liveSession,
          record.gameNumber,
          record.thread,
          record.n,
          new Date(now()),
          UUID.test(record.by) ? record.by : null,
        ],
      );
      return { written: rowCount > 0 };
    },
  };
}

module.exports = { createHistoryWriter };
