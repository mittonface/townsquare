// Seeds finished-game history rows directly (games, game_participants,
// game_votes, game_ballots), as the phase 5 writer would at endGame, so the
// export and deletion tests don't depend on it.
import crypto from "node:crypto";

/**
 * Insert one finished game.
 *
 * @param {import("pg").Pool} pool
 * @param {object} game
 * @param {Array<{accountId?: string|null, name: string, kind?: string,
 *   seatIndex?: number|null, character?: string|null, told?: string|null,
 *   alignment?: string|null, isDead?: boolean|null, result?: string|null}>}
 *   game.participants
 * @param {Array<{nominator?: number|null, nominee?: number|null,
 *   ballots?: Array<[number, number]>, secret?: boolean, count?: number,
 *   majority?: number, day?: number, kind?: string}>} [game.votes]
 *   participants are referred to by their index in `participants`
 * @returns {Promise<{gameId: string, participantIds: string[]}>}
 */
export async function seedGame(
  pool,
  {
    participants,
    votes = [],
    winner = "good",
    gameNumber = 1,
    editionId = "tb",
    scriptName = "Trouble Brewing",
    endedAt = new Date("2026-01-01T20:00:00Z"),
  },
) {
  const { rows } = await pool.query(
    `INSERT INTO games (live_session_id, game_number, started_at, ended_at,
                        winner, edition_id, script_name)
     VALUES ($1, $2, $3, $4, $5, $6, $7) RETURNING id`,
    [
      crypto.randomUUID(),
      gameNumber,
      new Date(endedAt.getTime() - 3600 * 1000),
      endedAt,
      winner,
      editionId,
      scriptName,
    ],
  );
  const gameId = rows[0].id;
  const participantIds = [];
  for (const p of participants) {
    const kind = p.kind ?? "player";
    const { rows } = await pool.query(
      `INSERT INTO game_participants (game_id, account_id, name, kind, seat_id,
         seat_index, character, told_character, alignment, is_dead, result)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10, $11) RETURNING id`,
      [
        gameId,
        p.accountId ?? null,
        p.name,
        kind,
        p.seatIndex == null ? null : `seat${p.seatIndex}`,
        p.seatIndex ?? null,
        p.character ?? null,
        p.told ?? null,
        p.alignment ?? null,
        p.isDead ?? null,
        p.result ?? null,
      ],
    );
    participantIds.push(rows[0].id);
  }
  for (const [ordinal, v] of votes.entries()) {
    const ballots = v.ballots ?? [];
    await pool.query(
      `INSERT INTO game_votes (game_id, ordinal, day, nominator_id, nominee_id,
         kind, count, majority, secret, at)
       VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        gameId,
        ordinal,
        v.day ?? 1,
        v.nominator == null ? null : participantIds[v.nominator],
        v.nominee == null ? null : participantIds[v.nominee],
        v.kind ?? "execution",
        v.count ?? ballots.reduce((n, [, votes]) => n + votes, 0),
        v.majority ?? 2,
        v.secret ?? false,
        new Date(endedAt.getTime() - 1800 * 1000 + ordinal * 60 * 1000),
      ],
    );
    for (const [index, votes] of ballots) {
      await pool.query(
        `INSERT INTO game_ballots (game_id, vote_ordinal, participant_id, votes)
         VALUES ($1, $2, $3, $4)`,
        [gameId, ordinal, participantIds[index], votes],
      );
    }
  }
  return { gameId, participantIds };
}

/**
 * Insert one chat message, as the writer does when it is sent (#112).
 *
 * @param {import("pg").Pool} pool
 * @param {{liveSessionId?: string, gameNumber?: number, thread: string,
 *   ordinal: number, channel: string, senderId?: string|null,
 *   senderName: string, senderKind?: string, text: string,
 *   sentAt?: Date, removedAt?: Date|null, removedBy?: string|null}} message
 */
export async function seedMessage(pool, m) {
  await pool.query(
    `INSERT INTO game_messages (live_session_id, game_number, thread, ordinal,
       channel, sender_account_id, sender_name, sender_kind, text, phase_time,
       phase_number, sent_at, removed_at, removed_by_account_id)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8, $9, 'day', 1, $10, $11, $12)`,
    [
      m.liveSessionId ?? crypto.randomUUID(),
      m.gameNumber ?? 1,
      m.thread,
      m.ordinal,
      m.channel,
      m.senderId ?? null,
      m.senderName,
      m.senderKind ?? "player",
      m.text,
      m.sentAt ?? new Date("2026-01-01T19:00:00Z"),
      m.removedAt ?? null,
      m.removedBy ?? null,
    ],
  );
}

/** Every history row of `gameIds`, for before/after comparisons. */
export async function historyRows(pool, gameIds) {
  const q = (sql) => pool.query(sql, [gameIds]).then((r) => r.rows);
  return {
    games: await q("SELECT * FROM games WHERE id = ANY($1) ORDER BY id"),
    participants: await q(
      "SELECT * FROM game_participants WHERE game_id = ANY($1) ORDER BY id",
    ),
    votes: await q(
      "SELECT * FROM game_votes WHERE game_id = ANY($1) ORDER BY game_id, ordinal",
    ),
    ballots: await q(
      `SELECT * FROM game_ballots WHERE game_id = ANY($1)
       ORDER BY game_id, vote_ordinal, participant_id`,
    ),
  };
}
