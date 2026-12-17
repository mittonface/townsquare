// Lowercase letters and digits without the look-alikes 0/o, 1/l/i, so an id
// can be read aloud or typed from someone else's screen.
export const SESSION_ID_ALPHABET = "23456789abcdefghjkmnpqrstuvwxyz";
// session ids are truncated to 10 characters by the session store
export const SESSION_ID_LENGTH = 10;

/**
 * A random, easy-to-read session id from the browser's CSPRNG.
 * Bytes are rejection-sampled so every character is equally likely.
 */
export function generateSessionId(
  length = SESSION_ID_LENGTH,
  crypto: Pick<Crypto, "getRandomValues"> = globalThis.crypto,
): string {
  const size = SESSION_ID_ALPHABET.length;
  // the largest multiple of `size` that fits in a byte
  const limit = 256 - (256 % size);
  let id = "";
  while (id.length < length) {
    const bytes = crypto.getRandomValues(new Uint8Array(length * 2));
    for (const byte of bytes) {
      if (byte < limit) id += SESSION_ID_ALPHABET[byte % size];
      if (id.length === length) break;
    }
  }
  return id;
}
