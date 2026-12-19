// Input validation for connections and messages. Everything here is pure, so
// it can be tested without a running server.

/**
 * Hostname patterns accepted when ALLOWED_ORIGINS is not set: local
 * development only. NODE_ENV=production refuses to start without
 * ALLOWED_ORIGINS (config.js).
 */
const DEFAULT_ALLOWED_ORIGINS = ["localhost"];

// Same limits the client applies (parseSessionId in src/game/session.ts)
const SESSION = /^[a-z0-9]{1,10}$/;

/**
 * Build an origin check from hostname patterns such as "play.example.com" or
 * "*.example.org" ("*" matches exactly one DNS label). Any port is accepted;
 * the scheme must be http or https. A pattern may also name the scheme
 * ("https://example.com") to accept only that scheme.
 * @param {string[]} patterns
 * @returns {(origin: string | undefined) => boolean}
 */
function createOriginCheck(patterns = DEFAULT_ALLOWED_ORIGINS) {
  const rules = patterns.map((pattern) => {
    const [, scheme, host] = pattern
      .toLowerCase()
      .match(/^(?:(https?):\/\/)?(.+)$/);
    const hostRegex = new RegExp(
      "^" +
        host
          .split(".")
          .map((label) =>
            label === "*"
              ? "[^.]+"
              : label.replace(/[.*+?^${}()|[\]\\]/g, "\\$&"),
          )
          .join("\\.") +
        "$",
    );
    return { scheme: scheme && `${scheme}:`, hostRegex };
  });
  return (origin) => {
    if (!origin) return false;
    let url;
    try {
      url = new URL(origin);
    } catch {
      return false;
    }
    if (url.protocol !== "http:" && url.protocol !== "https:") return false;
    return rules.some(
      ({ scheme, hostRegex }) =>
        (!scheme || scheme === url.protocol) && hostRegex.test(url.hostname),
    );
  };
}

/**
 * Parse a /v2/<session> connection URL (the engine protocol). Session names
 * are 1 to 10 letters or digits, case-insensitive. Returns null for anything
 * else, including the old relay's /<channel>/<playerId> URLs.
 * @param {string} reqUrl
 * @returns {{session: string} | null}
 */
function parseV2Url(reqUrl) {
  let url;
  try {
    url = new URL(reqUrl, "ws://localhost/");
  } catch {
    return null;
  }
  const parts = url.pathname.split("/");
  if (parts.length !== 3 || parts[0] !== "" || parts[1] !== "v2") return null;
  let session;
  try {
    session = decodeURIComponent(parts[2]).toLowerCase();
  } catch {
    return null;
  }
  return SESSION.test(session) ? { session } : null;
}

module.exports = {
  DEFAULT_ALLOWED_ORIGINS,
  createOriginCheck,
  parseV2Url,
};
