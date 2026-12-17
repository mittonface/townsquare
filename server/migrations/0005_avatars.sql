-- Custom avatars (#150): the picture a seat card shows when the player's
-- camera is off. One per account, null for none:
--   builtin:<id>   a built-in avatar shipped with the app (engine/avatars.ts)
--   upload:<key>   an uploaded image, re-encoded by the server and stored as
--                  avatars/<key>.webp and avatars/<key>-still.webp (S3 in
--                  production, a directory in development). <key> is 128
--                  bits of the SHA-256 of the account id and the encoded
--                  image, so it changes with the content and is never shared
--                  between accounts.
-- Deleting the account deletes the stored image (server/accounts/deletion.js
-- returns the key; the caller removes the objects).
ALTER TABLE accounts ADD COLUMN avatar text
  CONSTRAINT accounts_avatar_check
  CHECK (avatar ~ '^(builtin:[a-z0-9-]{1,32}|upload:[0-9a-f]{32})$');

-- Avatar uploads are throttled per account in login_throttle, keyed
-- `account:<id> avatar`, which the key check already allows.
