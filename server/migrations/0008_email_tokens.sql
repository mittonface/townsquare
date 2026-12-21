-- Email (#331, ADR 0002 section 3 addendum): password-reset links and
-- address verification, only when the server has an email transport
-- (SMTP or SES), off by default.
--
-- When the account's email was confirmed by a link mailed to it; null:
-- unverified. Every account starts unverified, those made before email was
-- switched on too. Reset links go only to verified addresses.
ALTER TABLE accounts ADD COLUMN email_verified_at timestamptz;

-- The tokens in those links: 32 random bytes; only their SHA-256 is stored,
-- so a database leak can't reset a password or verify an address. Each
-- works once, until expires_at (a reset 30 minutes, a verification 48
-- hours), and only while the account's email is still `email_normalized`,
-- the address it was mailed to. An account has at most one of each
-- purpose: a new one replaces it. A password change deletes the reset
-- token. Deleted with the account.
CREATE TABLE email_tokens (
  token_hash bytea PRIMARY KEY CHECK (octet_length(token_hash) = 32),
  account_id uuid NOT NULL REFERENCES accounts (id) ON DELETE CASCADE,
  purpose text NOT NULL CHECK (purpose IN ('reset', 'verify')),
  email_normalized text NOT NULL,
  created_at timestamptz NOT NULL,
  expires_at timestamptz NOT NULL,
  UNIQUE (account_id, purpose)
);
CREATE INDEX email_tokens_expires_at_idx ON email_tokens (expires_at);
