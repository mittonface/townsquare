-- Lockout hardening (security review of #67, ADR 0002 section 2).
--
-- login_throttle gains two kinds of key: `account:<id>` (wrong passwords on
-- signed-in requests) and `global:<name>` (caps across every client, e.g. on
-- registrations). The escalating login lock is now keyed
-- `email:<normalized> net:<network>`, which the old pattern already allows.
ALTER TABLE login_throttle DROP CONSTRAINT login_throttle_key_check;
ALTER TABLE login_throttle ADD CONSTRAINT login_throttle_key_check
  CHECK (key ~ '^(email|ip|account|global):.+');

-- Browsers that have logged in to an account: the `ts_device` cookie holds a
-- random token, and only its SHA-256 is stored. A known device passes the
-- account's login limit across all networks, so an attacker who saturates it
-- can't keep the owner out. Deleted with the account.
CREATE TABLE known_devices (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL DEFAULT now(),
  last_used_at timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX known_devices_account_id_idx ON known_devices (account_id);
CREATE INDEX known_devices_last_used_at_idx ON known_devices (last_used_at);
