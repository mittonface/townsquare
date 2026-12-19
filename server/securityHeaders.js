// The security headers the app is served with when this server serves it
// (STATIC_DIR, #323): the same ones production's CloudFront response headers
// policy adds (infra/site/cdn.tf, "Security headers"). cdn.tf cannot read
// this file, so tests/server/securityHeaders.test.js reads cdn.tf and fails
// when the two differ: change both together.
const crypto = require("crypto");

/** HSTS: two years, subdomains too, no preload (cdn.tf). */
const HSTS = "max-age=63072000; includeSubDomains";

/**
 * The CSP hash sources of index.html's inline scripts, found exactly as
 * cdn.tf finds them: regexall("(?s)<script>(.*?)</script>", ...), the
 * text between each literal "<script>" and the next "</script>". Nothing
 * else is allowed, as in production (a <script> with attributes or in
 * another case is blocked; tests/unit/csp.test.js keeps index.html to
 * this form). This only hashes our own page: it is not a filter.
 */
function inlineScriptHashes(html) {
  const text = String(html);
  const open = "<script>";
  const close = "</script>";
  const hashes = [];
  let from = 0;
  for (;;) {
    const start = text.indexOf(open, from);
    if (start === -1) break;
    const end = text.indexOf(close, start + open.length);
    if (end === -1) break;
    const body = text.slice(start + open.length, end);
    hashes.push(
      `'sha256-${crypto.createHash("sha256").update(body, "utf8").digest("base64")}'`,
    );
    from = end + close.length;
  }
  return hashes;
}

/**
 * The Content-Security-Policy, directive by directive in cdn.tf's order.
 *
 * @param {object} options
 * @param {string[]} [options.scriptHashes] index.html's inline scripts
 * @param {string[]} [options.connectSources] the app's WebSocket origins
 *   (cdn.tf: wss://<domain>, and LiveKit's with voice)
 * @param {boolean} [options.https] the page is served over HTTPS (here or
 *   by a proxy in front): upgrade-insecure-requests. Left out for plain-HTTP
 *   development on localhost, where it would break every request
 */
function contentSecurityPolicy({
  scriptHashes = [],
  connectSources = [],
  https = true,
} = {}) {
  return [
    "default-src 'self'",
    // 'wasm-unsafe-eval': RNNoise's WebAssembly (#304); never eval()
    ["script-src 'self' 'wasm-unsafe-eval'", ...scriptHashes].join(" "),
    "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com",
    "font-src 'self' https://fonts.gstatic.com",
    "img-src 'self' data: blob: https:",
    "media-src 'self'",
    ["connect-src 'self'", ...connectSources, "https:"].join(" "),
    "manifest-src 'self'",
    "worker-src 'self'",
    "object-src 'none'",
    "base-uri 'self'",
    "form-action 'self'",
    "frame-ancestors 'none'",
    ...(https ? ["upgrade-insecure-requests"] : []),
  ].join("; ");
}

/** Camera and microphone for this origin, only with voice (ADR 0001). */
function permissionsPolicy(voice) {
  const media = voice ? "(self)" : "()";
  return `camera=${media}, microphone=${media}, geolocation=(), payment=(), usb=()`;
}

/**
 * Every security header, as a name -> value object.
 *
 * @param {object} options
 * @param {boolean} options.https served over HTTPS (TLS here, or a
 *   TLS-terminating proxy in front): HSTS and upgrade-insecure-requests
 * @param {boolean} [options.voice] LiveKit is configured
 * @param {string[]} [options.scriptHashes]
 * @param {string[]} [options.connectSources]
 */
function securityHeaders({
  https,
  voice = false,
  scriptHashes,
  connectSources,
}) {
  return {
    ...(https ? { "Strict-Transport-Security": HSTS } : {}),
    "Content-Security-Policy": contentSecurityPolicy({
      scriptHashes,
      connectSources,
      https,
    }),
    "X-Content-Type-Options": "nosniff",
    "X-Frame-Options": "DENY",
    "Referrer-Policy": "strict-origin-when-cross-origin",
    "Permissions-Policy": permissionsPolicy(voice),
    "Cross-Origin-Opener-Policy": "same-origin",
  };
}

module.exports = {
  HSTS,
  contentSecurityPolicy,
  inlineScriptHashes,
  permissionsPolicy,
  securityHeaders,
};
