-- Text chat history (#112, ADR 0002 "track everything, don't surface").
--
-- Every chat message is written as it is sent, from the engine's
-- `chatMessage` effect (server/history/writer.js), so history has every
-- message even after the live game keeps only the newest of each thread, and
-- also for games that never reach endGame. Nothing here is shown to players.
--
-- live_session_id is not a foreign key (live sessions are deleted when they
-- expire, history stays); with game_number it matches games once a game ends.
--
-- Removal by a storyteller sets removed_at and removed_by; the text is kept
-- here (the live game drops it).
--
-- Account deletion anonymises, as for game_participants: the sender's
-- account id becomes null (ON DELETE SET NULL), sender_name becomes
-- "Deleted player", and the account id in `thread` becomes
-- "deleted-<random>" (one random value per deleted account, so two deleted
-- players' threads stay apart). The text stays, so the other players'
-- conversations still read in order.
--
-- A message is identified by (live session, game, thread, ordinal), which is
-- unique. An ordinal repeats only if the server lost a session write and
-- went back to an older state: the game then reuses the number for a new
-- message, and the writer replaces the lost one with it (ON CONFLICT ... DO
-- UPDATE), so history matches the game and a removal marks exactly one row.
CREATE TABLE game_messages (
  id uuid PRIMARY KEY DEFAULT gen_random_uuid(),
  live_session_id uuid NOT NULL,
  game_number integer NOT NULL CHECK (game_number >= 1),
  -- the engine's thread id: public, spectators, st:<player>, dm:<a>:<b>
  thread text NOT NULL CHECK (char_length(thread) BETWEEN 1 AND 140),
  -- the message's number in its thread
  ordinal integer NOT NULL CHECK (ordinal >= 1),
  channel text NOT NULL
    CHECK (channel IN ('public', 'neighbour', 'storyteller', 'spectators')),
  sender_account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  sender_name text NOT NULL CHECK (char_length(sender_name) <= 40),
  sender_kind text NOT NULL
    CHECK (sender_kind IN ('storyteller', 'player', 'spectator')),
  text text NOT NULL CHECK (char_length(text) BETWEEN 1 AND 500),
  phase_time text NOT NULL CHECK (phase_time IN ('day', 'night')),
  phase_number integer NOT NULL CHECK (phase_number >= 0),
  sent_at timestamptz NOT NULL DEFAULT now(),
  removed_at timestamptz,
  removed_by_account_id uuid REFERENCES accounts (id) ON DELETE SET NULL,
  CHECK (removed_by_account_id IS NULL OR removed_at IS NOT NULL),
  CONSTRAINT game_messages_message_key
    UNIQUE (live_session_id, game_number, thread, ordinal)
);
CREATE INDEX game_messages_sender_idx ON game_messages (sender_account_id);
CREATE INDEX game_messages_removed_by_idx
  ON game_messages (removed_by_account_id) WHERE removed_by_account_id IS NOT NULL;
