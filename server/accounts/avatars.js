// Avatars (#150) on the account side: stored values, content-hashed keys,
// and removing an upload's objects. The HTTP endpoints are in api.js, the
// image checks in avatarImage.js, the storage in avatarStorage.js.
const crypto = require("crypto");
const { objectNames } = require("./avatarStorage");

/**
 * An upload's key: 128 bits of the SHA-256 of the account id and the
 * encoded image. It changes whenever the image does (so URLs can be cached
 * for ever), and two accounts never share an object, so deleting one's
 * never breaks another's.
 */
function uploadKey(accountId, image) {
  return crypto
    .createHash("sha256")
    .update(`${accountId}\n`)
    .update(image)
    .digest("hex")
    .slice(0, 32);
}

/** The upload key in a stored avatar value, or null (none, or a built-in). */
function uploadKeyOf(stored) {
  const match = /^upload:([0-9a-f]{32})$/.exec(stored ?? "");
  return match ? match[1] : null;
}

/**
 * Delete the objects of the upload `stored` names, if it is one. Failures
 * are logged, not thrown: the account change has already happened, and an
 * orphaned object only costs storage.
 */
async function removeStoredAvatar(storage, stored, logger) {
  const key = uploadKeyOf(stored);
  if (!key || !storage) return;
  for (const name of objectNames(key)) {
    try {
      await storage.remove(name);
    } catch (error) {
      logger?.error("removing an avatar object failed", { error });
    }
  }
}

module.exports = { removeStoredAvatar, uploadKey, uploadKeyOf };
