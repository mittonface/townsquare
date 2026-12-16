// Today's player credentials (until accounts, #67): a client picks a random
// secret and its public id is "__s_" + base64url(SHA-256(pepper + secret)),
// computed the same way as src/game/identity.ts. Knowing the id doesn't let
// anyone act as that member; knowing the secret does.
const crypto = require("crypto");

const PEPPER = [
  155, 113, 7, 193, 229, 225, 124, 147, 153, 27, 254, 60, 164, 234, 108, 10,
];

/** The "__s_" id that belongs to a base64url secret. */
function memberIdFromSecret(secret) {
  const digestInput = new Uint8Array([
    ...PEPPER,
    ...new Uint8Array(Buffer.from(secret, "base64url")),
  ]);
  return (
    "__s_" + crypto.createHash("sha256").update(digestInput).digest("base64url")
  );
}

/** True if `secret` is the secret behind `id`. */
function verifyMember(id, secret) {
  if (typeof id !== "string" || typeof secret !== "string" || !secret) {
    return false;
  }
  const expected = Buffer.from(memberIdFromSecret(secret));
  const actual = Buffer.from(id);
  return (
    expected.length === actual.length &&
    crypto.timingSafeEqual(expected, actual)
  );
}

module.exports = { memberIdFromSecret, verifyMember };
