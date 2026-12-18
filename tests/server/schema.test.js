// The constraints of the ADR 0002 schema (server/migrations/0001_initial_schema.sql)
// that later phases rely on.
import { afterAll, beforeAll, expect, it } from "vitest";
import { createTestDatabase, describeDb } from "./db/helpers.js";

const HASH = "$argon2id$v=19$m=65536,t=3,p=1$c2FsdA$aGFzaA";

describeDb("the schema", () => {
  let db;
  let q;
  beforeAll(async () => {
    db = await createTestDatabase();
    q = (sql, params) => db.pool.query(sql, params);
  });
  afterAll(async () => {
    await db?.drop();
  });

  async function account(email) {
    const { rows } = await q(
      `INSERT INTO accounts (email, email_normalized, password_hash, display_name)
       VALUES ($1, lower($1), $2, 'Someone') RETURNING id`,
      [email, HASH],
    );
    return rows[0].id;
  }

  it("keeps normalised emails unique", async () => {
    await account("Ann@Example.com");
    await expect(account("ann@example.COM")).rejects.toMatchObject({
      constraint: "accounts_email_normalized_key",
    });
    await expect(
      q(
        `INSERT INTO accounts (email, email_normalized, password_hash, display_name)
         VALUES ('X@y.z', 'X@y.z', $1, 'x')`,
        [HASH],
      ),
    ).rejects.toMatchObject({ code: "23514" }); // not lowercase
  });

  it("deletes auth sessions and anonymises history with the account", async () => {
    const id = await account("leaving@example.com");
    const other = await account("staying@example.com");
    await q(
      `INSERT INTO auth_sessions (token_hash, account_id, expires_at)
       VALUES (sha256('t'::bytea), $1, now() + interval '30 days')`,
      [id],
    );
    const game = (
      await q(
        `INSERT INTO games (live_session_id, game_number, ended_at, winner)
         VALUES (gen_random_uuid(), 1, now(), 'good') RETURNING id`,
      )
    ).rows[0].id;
    const participant = (account, name, seat) =>
      q(
        `INSERT INTO game_participants (game_id, account_id, name, kind, seat_index, alignment, result)
         VALUES ($1, $2, $3, 'player', $4, 'good', 'win') RETURNING id`,
        [game, account, name, seat],
      ).then((r) => r.rows[0].id);
    const p1 = await participant(id, "Leaver", 0);
    const p2 = await participant(other, "Stayer", 1);
    await q(
      `INSERT INTO game_votes (game_id, ordinal, nominator_id, nominee_id, kind, count, majority)
       VALUES ($1, 0, $2, $3, 'execution', 1, 1)`,
      [game, p1, p2],
    );
    await q(
      `INSERT INTO game_ballots (game_id, vote_ordinal, participant_id) VALUES ($1, 0, $2)`,
      [game, p1],
    );

    await q("DELETE FROM accounts WHERE id = $1", [id]);

    const sessions = await q(
      "SELECT count(*)::int AS n FROM auth_sessions WHERE account_id = $1",
      [id],
    );
    expect(sessions.rows[0].n).toBe(0);
    const rows = await q(
      "SELECT account_id, result FROM game_participants WHERE id = $1",
      [p1],
    );
    expect(rows.rows).toEqual([{ account_id: null, result: "win" }]);
    const votes = await q(
      "SELECT count(*)::int AS n FROM game_ballots WHERE game_id = $1",
      [game],
    );
    expect(votes.rows[0].n).toBe(1);
  });

  it("writes a game's history once per (live session, game number)", async () => {
    const insert = () =>
      q(
        `INSERT INTO games (live_session_id, game_number, ended_at, winner)
         VALUES ('00000000-0000-4000-8000-000000000001', 1, now(), 'evil')
         ON CONFLICT ON CONSTRAINT games_live_session_game_key DO NOTHING`,
      );
    expect((await insert()).rowCount).toBe(1);
    expect((await insert()).rowCount).toBe(0);
  });

  it("refuses votes that point at another game's participants", async () => {
    const games = await q(
      `INSERT INTO games (live_session_id, game_number, ended_at, winner)
       VALUES (gen_random_uuid(), 1, now(), 'good'), (gen_random_uuid(), 1, now(), 'good')
       RETURNING id`,
    );
    const [g1, g2] = games.rows.map((r) => r.id);
    const p = (
      await q(
        `INSERT INTO game_participants (game_id, name, kind) VALUES ($1, 'P', 'player') RETURNING id`,
        [g2],
      )
    ).rows[0].id;
    await expect(
      q(
        `INSERT INTO game_votes (game_id, ordinal, nominator_id, kind, count, majority)
         VALUES ($1, 0, $2, 'execution', 0, 1)`,
        [g1, p],
      ),
    ).rejects.toMatchObject({ code: "23503" });
  });

  it("only lets seated players win or lose", async () => {
    const g = (
      await q(
        `INSERT INTO games (live_session_id, game_number, ended_at, winner)
         VALUES (gen_random_uuid(), 1, now(), 'good') RETURNING id`,
      )
    ).rows[0].id;
    await expect(
      q(
        `INSERT INTO game_participants (game_id, name, kind, result)
         VALUES ($1, 'ST', 'storyteller', 'win')`,
        [g],
      ),
    ).rejects.toMatchObject({ code: "23514" });
  });

  it("keeps an account's pronouns null or 1 to 40 visible characters (#307)", async () => {
    const id = await account("pronouns@example.com");
    const set = (pronouns) =>
      q("UPDATE accounts SET pronouns = $2 WHERE id = $1", [id, pronouns]);
    await set("she/her");
    await set("x".repeat(40));
    await set("😀".repeat(40)); // characters, not bytes
    await set(null);
    for (const bad of ["", "   ", "x".repeat(41)]) {
      await expect(set(bad), JSON.stringify(bad)).rejects.toMatchObject({
        constraint: "accounts_pronouns_check",
      });
    }
    const { rows } = await q("SELECT pronouns FROM accounts WHERE id = $1", [
      id,
    ]);
    expect(rows[0].pronouns).toBeNull();
  });
});
