-- The whole ADR 0002 schema (docs/adr/0002-accounts-and-identity.md, section 1):
-- accounts and their auth sessions, login throttling, the live-session store
-- and finished-game history. Later phases fill these tables; they don't need
-- their own migrations to start.
--
-- Account deletion: auth sessions cascade, history is anonymised
-- (game_participants.account_id is set to null) and stays, so other players'
-- histories still add up.
--
-- No tables for email verification or password reset: there are no email
-- features yet. gen_random_uuid() is built in since Postgres 13.

-- ------------------------------------------------------------- accounts

CREATE TABLE accounts (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- as typed, for display and sending
  email text NOT NULL CHECK (char_length(email) BETWEEN 3 AND 254),
  -- trimmed, NFC, lowercased: the login, unique
  email_normalized text NOT NULL
    CONSTRAINT accounts_email_normalized_key UNIQUE
    CHECK (
      email_normalized = lower(email_normalized)
      AND char_length(email_normalized) BETWEEN 3 AND 254
    ),
  -- argon2id PHC string
  password_hash text NOT NULL CHECK (password_hash LIKE '$argon2id$%'),
  display_name text NOT NULL
    CHECK (char_length(display_name) BETWEEN 1 AND 40 AND btrim(display_name) <> ''),
  -- the notebook master key wrapped with a password-derived key, and that
  -- derivation's salt (ADR 0002 section 6); set together
  notebook_key bytea,
  notebook_salt bytea,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now(),
  CHECK ((notebook_key IS NULL) = (notebook_salt IS NULL))
);

CREATE TABLE auth_sessions (
  -- SHA-256 of the cookie token; the token itself is never stored
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_seen_at timestamptz NOT NULL DEFAULT now(),
  expires_at timestamptz NOT NULL,
  user_agent text CHECK (char_length(user_agent) <= 256),
  CHECK (expires_at > created_at)
);
CREATE INDEX auth_sessions_account_id_idx ON auth_sessions (account_id);
CREATE INDEX auth_sessions_expires_at_idx ON auth_sessions (expires_at);

-- Failed logins per normalised email or per IP, whether or not an account
-- exists, so it has no foreign key.
CREATE TABLE login_throttle (
  key text PRIMARY KEY CHECK (key ~ '^(email|ip):.+'),
  failures integer NOT NULL DEFAULT 0 CHECK (failures >= 0),
  locked_until timestamptz,
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX login_throttle_updated_at_idx ON login_throttle (updated_at);

-- ---------------------------------------------------------- live sessions

-- The durable SessionStore (server/db/sessions.js). `state` is the engine's
-- GameState, loaded and saved whole. `version` counts the server's writes and
-- only ever increases, so a late write can't overwrite a newer state.
CREATE TABLE live_sessions (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  -- the /v2/<name> path: 1 to 10 lowercase letters or digits
  name text NOT NULL CONSTRAINT live_sessions_name_key UNIQUE
    CHECK (name ~ '^[a-z0-9]{1,10}$'),
  state jsonb NOT NULL CHECK (jsonb_typeof(state) = 'object'),
  version integer NOT NULL CHECK (version >= 1),
  -- null while anyone is connected
  expires_at timestamptz,
  created_at timestamptz NOT NULL DEFAULT now(),
  updated_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX live_sessions_expires_at_idx ON live_sessions (expires_at)
  WHERE expires_at IS NOT NULL;

-- --------------------------------------------------------------- history

-- One row per finished game, written once at endGame. live_session_id is not
-- a foreign key: live sessions are deleted when they expire, history stays.
CREATE TABLE games (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  live_session_id uuid NOT NULL,
  game_number integer NOT NULL CHECK (game_number >= 1),
  started_at timestamptz,
  ended_at timestamptz NOT NULL,
  winner text NOT NULL CHECK (winner IN ('good', 'evil')),
  edition_id text,
  script_name text,
  -- custom script definitions only; official editions are named by edition_id
  script jsonb,
  -- a retried history write is a no-op
  CONSTRAINT games_live_session_game_key UNIQUE (live_session_id, game_number),
  CHECK (started_at IS NULL OR started_at <= ended_at)
);
CREATE INDEX games_ended_at_idx ON games (ended_at);

CREATE TABLE game_participants (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  game_id uuid NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  -- null once the account is deleted (and `name` becomes "Deleted player")
  account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  -- display name at the end of the game, as recorded
  name text NOT NULL CHECK (char_length(name) BETWEEN 1 AND 40),
  kind text NOT NULL CHECK (kind IN ('storyteller', 'player', 'spectator')),
  seat_id text,
  seat_index integer CHECK (seat_index >= 0),
  character text,
  told_character text,
  -- resolved from the character's team when the grimoire says "default"
  alignment text CHECK (alignment IN ('good', 'evil')),
  is_dead boolean,
  -- only seated players win or lose
  result text CHECK (result IN ('win', 'loss')),
  -- an account takes part in a game at most once (nulls: deleted accounts)
  CONSTRAINT game_participants_game_account_key UNIQUE (game_id, account_id),
  -- lets votes and ballots reference a participant of the same game
  CONSTRAINT game_participants_game_id_id_key UNIQUE (game_id, id),
  CHECK (result IS NULL OR kind = 'player')
);
CREATE INDEX game_participants_account_id_idx ON game_participants (account_id);

-- The grimoire's vote history. Nominator and nominee are participants of the
-- same game, or null for a seat nobody held.
CREATE TABLE game_votes (
  game_id uuid NOT NULL REFERENCES games (id) ON DELETE CASCADE,
  ordinal integer NOT NULL CHECK (ordinal >= 0),
  day integer CHECK (day >= 0),
  nominator_id uuid,
  nominee_id uuid,
  kind text NOT NULL CHECK (kind IN ('execution', 'exile')),
  count integer NOT NULL CHECK (count >= 0),
  majority integer NOT NULL CHECK (majority >= 0),
  secret boolean NOT NULL DEFAULT false,
  at timestamptz,
  PRIMARY KEY (game_id, ordinal),
  FOREIGN KEY (game_id, nominator_id)
    REFERENCES game_participants (game_id, id) ON DELETE CASCADE,
  FOREIGN KEY (game_id, nominee_id)
    REFERENCES game_participants (game_id, id) ON DELETE CASCADE
);
CREATE INDEX game_votes_nominator_idx ON game_votes (nominator_id);
CREATE INDEX game_votes_nominee_idx ON game_votes (nominee_id);

-- Who raised a hand in each vote, and with how many votes (2: a thief or
-- bureaucrat).
CREATE TABLE game_ballots (
  game_id uuid NOT NULL,
  vote_ordinal integer NOT NULL,
  participant_id uuid NOT NULL,
  votes smallint NOT NULL DEFAULT 1 CHECK (votes IN (1, 2)),
  PRIMARY KEY (game_id, vote_ordinal, participant_id),
  FOREIGN KEY (game_id, vote_ordinal)
    REFERENCES game_votes (game_id, ordinal) ON DELETE CASCADE,
  FOREIGN KEY (game_id, participant_id)
    REFERENCES game_participants (game_id, id) ON DELETE CASCADE
);
CREATE INDEX game_ballots_participant_idx ON game_ballots (participant_id);
