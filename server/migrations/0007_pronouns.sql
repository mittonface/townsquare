-- Pronouns on the account (#307): free text shown under the person's name
-- wherever it appears in a game. Null for none; otherwise 1 to 40
-- characters, not blank (the API trims and normalises them,
-- server/accounts/inputs.js normalizePronouns, and stores "" as null).
ALTER TABLE accounts ADD COLUMN pronouns text
  CONSTRAINT accounts_pronouns_check
  CHECK (char_length(pronouns) BETWEEN 1 AND 40 AND btrim(pronouns) <> '');
