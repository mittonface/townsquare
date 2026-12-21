// "Download my data" (GET /api/me/export, ADR 0002 section 7).
//
// What's in it:
// - the account: id, email, display name, pronouns (#307), when it was
//   created and updated, and when its email was verified (#331; null if
//   not);
// - its avatar (#150): which built-in, or the uploaded image itself (the
//   re-encoded WebP, base64, and its first frame if it is animated);
// - its auth sessions: created, last seen, expiry, user agent, and which one
//   made this request;
// - every finished game it took part in: the game (edition, script, times,
//   winner), its own participation in full (name, role, seat, character, what
//   it was told, alignment, death, result), the other participants' names as
//   recorded with their role and seat (no account id, character, alignment or
//   result: the ADR exports only their names), and the votes it nominated,
//   was nominated in or voted in. A vote's ballots are all listed if the vote
//   was open (everyone saw the hands), only its own if the vote was secret;
// - every chat message it sent (#112): game number, channel, text, phase,
//   when, and whether a storyteller removed it. Not the thread or the
//   recipients (they name other accounts), nor messages others sent it.
//
// Never in it: the password hash, session tokens or their hashes, the
// notebook key columns, live-session state, other accounts' ids, or other
// participants' characters, told characters, alignments or results.

/** Bumped when the shape changes, so a reader can tell. */
const EXPORT_VERSION = 4; // 2: chatMessages, 3: avatar, 4: pronouns

const { toAvatar } = require("./store");
const { uploadKeyOf } = require("./avatars");
const { objectNames } = require("./avatarStorage");

const iso = (date) => (date ? date.toISOString() : null);

/**
 * @param {import("pg").Pool} db
 * @param {string} accountId
 * @param {{currentSessionHash?: Buffer,
 *   avatarStorage?: import("./avatarStorage").AvatarStorage | null}} [options]
 *   the requesting session, and where an uploaded avatar is
 * @returns {Promise<object | null>} null if the account doesn't exist
 */
async function exportAccount(
  db,
  accountId,
  { currentSessionHash, avatarStorage = null } = {},
) {
  const accounts = await db.query(
    `SELECT id, email, display_name, pronouns, avatar, created_at, updated_at,
            email_verified_at
     FROM accounts WHERE id = $1`,
    [accountId],
  );
  const account = accounts.rows[0];
  if (!account) return null;

  const sessions = await db.query(
    `SELECT created_at, last_seen_at, expires_at, user_agent,
            token_hash = $2 AS current
     FROM auth_sessions WHERE account_id = $1
     ORDER BY created_at, last_seen_at, user_agent NULLS FIRST, token_hash`,
    [accountId, currentSessionHash ?? null],
  );

  // the games, then everything else for them in a query each
  const games = await db.query(
    `SELECT g.id, g.game_number, g.started_at, g.ended_at, g.winner,
            g.edition_id, g.script_name, g.script, p.id AS my_participant
     FROM games g JOIN game_participants p ON p.game_id = g.id
     WHERE p.account_id = $1
     ORDER BY g.ended_at, g.id`,
    [accountId],
  );
  const gameIds = games.rows.map((g) => g.id);
  const participants = await db.query(
    `SELECT id, game_id, account_id, name, kind, seat_index, character,
            told_character, alignment, is_dead, result
     FROM game_participants WHERE game_id = ANY($1::uuid[])
     ORDER BY game_id, seat_index NULLS LAST, kind, name, id`,
    [gameIds],
  );
  const votes = await db.query(
    `SELECT game_id, ordinal, day, nominator_id, nominee_id, kind, count,
            majority, secret, at
     FROM game_votes WHERE game_id = ANY($1::uuid[])
     ORDER BY game_id, ordinal`,
    [gameIds],
  );
  const ballots = await db.query(
    `SELECT game_id, vote_ordinal, participant_id, votes
     FROM game_ballots WHERE game_id = ANY($1::uuid[])
     ORDER BY game_id, vote_ordinal, participant_id`,
    [gameIds],
  );

  // chat (#112): only the messages the account sent, in the order sent
  const messages = await db.query(
    `SELECT game_number, channel, sender_name, sender_kind, text, phase_time,
            phase_number, sent_at, removed_at
     FROM game_messages WHERE sender_account_id = $1
     ORDER BY sent_at, live_session_id, thread, ordinal`,
    [accountId],
  );

  const byGame = (rows) => {
    const map = new Map();
    for (const row of rows) {
      if (!map.has(row.game_id)) map.set(row.game_id, []);
      map.get(row.game_id).push(row);
    }
    return map;
  };
  const participantsOf = byGame(participants.rows);
  const votesOf = byGame(votes.rows);
  const ballotsOf = byGame(ballots.rows);

  return {
    exportVersion: EXPORT_VERSION,
    account: {
      id: account.id,
      email: account.email,
      displayName: account.display_name,
      pronouns: account.pronouns ?? "",
      createdAt: iso(account.created_at),
      updatedAt: iso(account.updated_at),
      emailVerifiedAt: iso(account.email_verified_at),
    },
    avatar: await exportAvatar(account.avatar, avatarStorage),
    sessions: sessions.rows.map((s) => ({
      createdAt: iso(s.created_at),
      lastSeenAt: iso(s.last_seen_at),
      expiresAt: iso(s.expires_at),
      userAgent: s.user_agent,
      current: s.current === true,
    })),
    games: games.rows.map((game) =>
      exportGame(
        game,
        participantsOf.get(game.id) ?? [],
        votesOf.get(game.id) ?? [],
        ballotsOf.get(game.id) ?? [],
      ),
    ),
    // no thread ids or recipients: those name other accounts
    chatMessages: messages.rows.map((m) => ({
      gameNumber: m.game_number,
      channel: m.channel,
      name: m.sender_name,
      kind: m.sender_kind,
      text: m.text,
      phase: { time: m.phase_time, number: m.phase_number },
      sentAt: iso(m.sent_at),
      removedAt: iso(m.removed_at),
    })),
  };
}

/**
 * The avatar: a built-in's id and URL, or an upload's URLs and the image
 * itself (`data` is null if it can't be read).
 */
async function exportAvatar(stored, storage) {
  const avatar = toAvatar(stored);
  const key = uploadKeyOf(stored);
  if (!avatar || !key) return avatar;
  const [imageName, stillName] = objectNames(key);
  const read = async (name) => {
    const bytes = storage ? await storage.get(name) : null;
    return bytes ? bytes.toString("base64") : null;
  };
  const image = await read(imageName);
  const still = await read(stillName);
  return {
    ...avatar,
    contentType: "image/webp",
    data: image,
    // the same bytes for a still image: only an animation's is listed
    stillData: still === image ? null : still,
  };
}

/** Seat order, unseated last, then by name. */
const bySeat = (a, b) =>
  (a.seatIndex ?? Infinity) - (b.seatIndex ?? Infinity) ||
  a.name.localeCompare(b.name);

function exportGame(game, participants, votes, ballots) {
  const mine = game.my_participant;
  const me = participants.find((p) => p.id === mine);
  // someone in a vote or ballot, as the exporter can name them
  const ref = (id) => {
    if (!id) return null;
    const p = participants.find((q) => q.id === id);
    if (!p) return null;
    return { name: p.name, seatIndex: p.seat_index, you: p.id === mine };
  };

  return {
    id: game.id,
    gameNumber: game.game_number,
    startedAt: iso(game.started_at),
    endedAt: iso(game.ended_at),
    winner: game.winner,
    editionId: game.edition_id,
    scriptName: game.script_name,
    script: game.script,
    you: {
      name: me.name,
      kind: me.kind,
      seatIndex: me.seat_index,
      character: me.character,
      toldCharacter: me.told_character,
      alignment: me.alignment,
      isDead: me.is_dead,
      result: me.result,
    },
    // everyone else: names as recorded, role and seat only
    participants: participants
      .filter((p) => p.id !== mine)
      .map((p) => ({ name: p.name, kind: p.kind, seatIndex: p.seat_index })),
    votes: votes
      .filter((v) => {
        if (v.nominator_id === mine || v.nominee_id === mine) return true;
        return ballots.some(
          (b) => b.vote_ordinal === v.ordinal && b.participant_id === mine,
        );
      })
      .map((v) => ({
        ordinal: v.ordinal,
        day: v.day,
        kind: v.kind,
        nominator: ref(v.nominator_id),
        nominee: ref(v.nominee_id),
        count: v.count,
        majority: v.majority,
        secret: v.secret,
        at: iso(v.at),
        // a secret vote's hands were hidden: only your own
        ballots: ballots
          .filter(
            (b) =>
              b.vote_ordinal === v.ordinal &&
              (!v.secret || b.participant_id === mine),
          )
          .map((b) => ({ ...ref(b.participant_id), votes: b.votes }))
          .sort(bySeat),
      })),
  };
}

module.exports = { EXPORT_VERSION, exportAccount };
