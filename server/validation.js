// Input validation for connections and messages. Everything here is pure, so
// it can be tested without a running server.

/** Hostname patterns accepted when ALLOWED_ORIGINS is not set. */
const DEFAULT_ALLOWED_ORIGINS = ["localhost", "*.github.io", "clocktower.live"];

// Same limits the client applies (src/store/modules/session.js setSessionId)
const CHANNEL = /^[a-z0-9]{1,10}$/;
// "host", "__s_" + base64url SHA-256 hash, or a short legacy id
const PLAYER_ID = /^[A-Za-z0-9_-]{1,64}$/;

/**
 * Build an origin check from hostname patterns such as "clocktower.live" or
 * "*.github.io" ("*" matches exactly one DNS label). Any port is accepted;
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
 * Parse a connection URL of the form /<channel>/<playerId>?secret=<secret>.
 * Channel names are case-insensitive. Returns null if it is malformed.
 * @param {string} reqUrl
 * @returns {{channel: string, playerId: string, secret: string | null} | null}
 */
function parseConnectionUrl(reqUrl) {
  let url;
  try {
    url = new URL(reqUrl, "ws://localhost/");
  } catch {
    return null;
  }
  const parts = url.pathname.split("/");
  if (parts.length !== 3 || parts[0] !== "") return null;
  let channel, playerId;
  try {
    channel = decodeURIComponent(parts[1]).toLowerCase();
    playerId = decodeURIComponent(parts[2]);
  } catch {
    return null;
  }
  if (!CHANNEL.test(channel) || !PLAYER_ID.test(playerId)) return null;
  return { channel, playerId, secret: url.searchParams.get("secret") };
}

/**
 * Parse a /v2/<session> connection URL (the engine protocol). Session names
 * follow the same rules as relay channels. Returns null for anything else,
 * including relay URLs.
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
  return CHANNEL.test(session) ? { session } : null;
}

/**
 * Parse an incoming text message. Valid messages are JSON arrays whose first
 * element is the command name: [command, params].
 * @returns {[string, *] | null} null for anything else
 */
function parseMessage(text) {
  let message;
  try {
    message = JSON.parse(text);
  } catch {
    return null;
  }
  if (
    !Array.isArray(message) ||
    message.length < 1 ||
    message.length > 2 ||
    typeof message[0] !== "string" ||
    !message[0]
  ) {
    return null;
  }
  return message;
}

module.exports = {
  DEFAULT_ALLOWED_ORIGINS,
  createOriginCheck,
  parseConnectionUrl,
  parseMessage,
  parseV2Url,
};
