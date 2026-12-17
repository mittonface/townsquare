-- #157: the member ids in a chat thread's name (`st:<player>`,
-- `dm:<a>:<b>`; none for `public` and `spectators`), kept by Postgres
-- itself, with a GIN index. Deleting an account rewrites its id out of its
-- thread names (server/accounts/deletion.js); it used to find them with
-- strpos over every message ever sent, under the account's lock.
ALTER TABLE game_messages
  ADD COLUMN thread_members text[] NOT NULL GENERATED ALWAYS AS (
    CASE
      WHEN thread LIKE 'st:%' THEN ARRAY[substr(thread, 4)]
      WHEN thread LIKE 'dm:%' THEN string_to_array(substr(thread, 4), ':')
      ELSE '{}'::text[]
    END
  ) STORED;

CREATE INDEX game_messages_thread_members_idx
  ON game_messages USING gin (thread_members);
