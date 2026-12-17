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
// Participants, votes and ballots go in one multi-row INSERT each (#157),
// not one statement per row: a 20-player game with 15 votes was ~200 round
// trips holding a pooled connection, now it is 7. Participant ids are made
// here, so votes and ballots can refer to them without reading them back.
//
// Chat messages (#112) are not part of the finished game's record: each is
// written to game_messages as it is sent (chatMessage), and a storyteller's
// removal marks it (chatMessageRemoved). See migration 0003.
const crypto = require("crypto");
const { MAX_NAME } = require("../../engine/core.ts");

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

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
          participant.set(p.member, crypto.randomUUID());
        }
        const ps = record.participants;
        await client.query(
          `INSERT INTO game_participants
             (id, game_id, account_id, name, kind, seat_id, seat_index,
              character, told_character, alignment, is_dead, result)
           SELECT p.id, $1, a.id, p.name, p.kind, p.seat_id, p.seat_index,
                  p.character, p.told_character, p.alignment, p.is_dead,
                  p.result
           FROM unnest($2::uuid[], $3::uuid[], $4::text[], $5::text[],
                       $6::text[], $7::int[], $8::text[], $9::text[],
                       $10::text[], $11::boolean[], $12::text[])
             AS p(id, account, name, kind, seat_id, seat_index, character,
                  told_character, alignment, is_dead, result)
           LEFT JOIN accounts a ON a.id = p.account`,
          [
            gameId,
            ps.map((p) => participant.get(p.member)),
            ps.map((p) => (UUID.test(p.member) ? p.member : null)),
            ps.map((p) => clip(p.name, MAX_NAME)),
            ps.map((p) => p.kind),
            ps.map((p) => p.seat),
            ps.map((p) => p.seatIndex),
            ps.map((p) => p.character),
            ps.map((p) => p.toldCharacter),
            ps.map((p) => p.alignment),
            ps.map((p) => (p.kind === "player" ? p.isDead : null)),
            ps.map((p) => p.result),
          ],
        );

        const { votes } = record;
        if (votes.length) {
          await client.query(
            `INSERT INTO game_votes
               (game_id, ordinal, day, nominator_id, nominee_id, kind, count,
                majority, secret, at)
             SELECT $1, v.ordinal, v.day, v.nominator_id, v.nominee_id,
                    v.kind, v.count, v.majority, v.secret, v.at
             FROM unnest($2::int[], $3::int[], $4::uuid[], $5::uuid[],
                         $6::text[], $7::int[], $8::int[], $9::boolean[],
                         $10::timestamptz[])
               AS v(ordinal, day, nominator_id, nominee_id, kind, count,
                    majority, secret, at)`,
            [
              gameId,
              votes.map((_, ordinal) => ordinal),
              votes.map((v) => v.day),
              votes.map((v) => participant.get(v.nominatorMember) ?? null),
              votes.map((v) => participant.get(v.nomineeMember) ?? null),
              votes.map((v) => v.kind),
              votes.map((v) => v.count),
              votes.map((v) => v.majority),
              votes.map((v) => v.secret),
              votes.map((v) =>
                typeof v.at === "number" ? new Date(v.at) : null,
              ),
            ],
          );
        }

        // one ballot per participant who voted: 1 or 2 votes (a Thief, a
        // Bureaucrat)
        const ballots = { ordinal: [], participant: [], votes: [] };
        for (const [ordinal, vote] of votes.entries()) {
          const counted = new Map(); // participant id -> votes
          for (const member of vote.voterMembers) {
            const id = participant.get(member);
            if (id) counted.set(id, Math.min((counted.get(id) ?? 0) + 1, 2));
          }
          for (const [id, n] of counted) {
            ballots.ordinal.push(ordinal);
            ballots.participant.push(id);
            ballots.votes.push(n);
          }
        }
        if (ballots.ordinal.length) {
          await client.query(
            `INSERT INTO game_ballots (game_id, vote_ordinal, participant_id, votes)
             SELECT $1, b.ordinal, b.participant, b.votes
             FROM unnest($2::int[], $3::uuid[], $4::smallint[])
               AS b(ordinal, participant, votes)`,
            [gameId, ballots.ordinal, ballots.participant, ballots.votes],
          );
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
