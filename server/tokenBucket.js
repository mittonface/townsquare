/**
 * A token bucket: holds up to `burst` tokens and refills `perSecond` tokens
 * per second. take() spends one token, or returns false if there is none.
 * Used per socket (server.js, every message) and per member (hub/protocol.js, chat).
 */
function createTokenBucket({ burst, perSecond }, now = Date.now) {
  let tokens = burst;
  let last = now();
  return {
    take() {
      const t = now();
      tokens = Math.min(burst, tokens + ((t - last) / 1000) * perSecond);
      last = t;
      if (tokens < 1) return false;
      tokens -= 1;
      return true;
    },
  };
}

module.exports = { createTokenBucket };
