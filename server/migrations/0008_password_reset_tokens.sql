-- Password reset by email (#331, ADR 0002 section 3 addendum): only when the
-- server has SMTP settings, off by default.
--
-- A reset link carries a random token (32 bytes); only its SHA-256 is
-- stored, so a database leak can't be used to reset anyone's password. A
-- token lasts 30 minutes and works once. An account has at most one: a new
-- request replaces the old one, and the account's password changing by any
-- route (this reset, a signed-in change, the operator tool) deletes it.
-- Deleted with the account.
CREATE TABLE password_reset_tokens (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL UNIQUE REFERENCES accounts (id) ON DELETE CASCADE,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL
);
CREATE INDEX password_reset_tokens_expires_at_idx
  ON password_reset_tokens (expires_at);
