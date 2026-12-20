// Warnings about likely misconfiguration that only the first requests can
// reveal (#326), each logged at most once per process:
//
// - X-Forwarded-For arrives while TRUST_PROXY is 0: a proxy is in front, but
//   the accounts API's per-IP limits see the proxy's address, so every
//   client shares one limit;
// - the first request that carries an Origin header (a sign-in POST, a /v2
//   WebSocket) comes from a page ALLOWED_ORIGINS doesn't allow: usually the
//   site's own address missing from it (a different domain, www., http vs
//   https), and then nobody can sign in or join a game.
//
// Startup checks of the settings themselves are in config.js
// (startupSummary) and `node index.js --check-config` (checkConfig.js).

/**
 * @param {object} options
 * @param {number} options.trustProxy TRUST_PROXY
 * @param {(origin: string | undefined) => boolean} options.isAllowedOrigin
 * @param {{warn: Function}} options.logger
 * @returns {(req: import("http").IncomingMessage) => void} call with every
 *   request and WebSocket upgrade
 */
function createRequestDiagnostics({ trustProxy, isAllowedOrigin, logger }) {
  let proxyChecked = !!trustProxy;
  let originChecked = false;
  return function observe(req) {
    if (proxyChecked && originChecked) return;
    if (!proxyChecked && req.headers["x-forwarded-for"] !== undefined) {
      proxyChecked = true;
      logger.warn(
        "X-Forwarded-For arrived but TRUST_PROXY is 0: a proxy is in front, " +
          "so every client shares the proxy's per-IP limits. Set " +
          "TRUST_PROXY to the number of proxies in front (1 for a single " +
          "Caddy or nginx)",
      );
    }
    const origin = req.headers.origin;
    if (!originChecked && origin) {
      originChecked = true;
      if (!isAllowedOrigin(origin)) {
        logger.warn(
          "The first request with an Origin came from a page ALLOWED_ORIGINS " +
            "doesn't allow: if that is this site's address, add it to " +
            "ALLOWED_ORIGINS, or nobody can sign in or join a live game",
          { origin: String(origin).slice(0, 200) },
        );
      }
    }
  };
}

module.exports = { createRequestDiagnostics };
