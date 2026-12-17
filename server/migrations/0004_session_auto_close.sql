-- Live sessions close by themselves when nobody has been connected for
-- SESSION_TTL (10 minutes by default, #145).
--
-- live_sessions keeps when it became empty instead of when it expires: the
-- server's sweep (server/v2.js) compares it with the TTL, and holds off for
-- a startup grace after a restart so clients can reconnect first. The store
-- no longer hides or deletes rows by itself.
--
-- A closed session's row is deleted and its name kept in ended_sessions for
-- 7 days (endedSessionMemory in server/server.js), so joining it answers
-- "session ended" instead of starting a new game under the same name. Game
-- history refers to live_sessions.id without a foreign key, so it stays.
ALTER TABLE live_sessions RENAME COLUMN expires_at TO empty_since;
ALTER INDEX live_sessions_expires_at_idx RENAME TO live_sessions_empty_since_idx;

CREATE TABLE ended_sessions (
  -- the /v2/<name> path of the closed session
  name text PRIMARY KEY CHECK (name ~ '^[a-z0-9]{1,10}$'),
  -- live_sessions.id it had (games and game_messages refer to it)
  live_session_id uuid NOT NULL,
  ended_at timestamptz NOT NULL
);
CREATE INDEX ended_sessions_ended_at_idx ON ended_sessions (ended_at);
