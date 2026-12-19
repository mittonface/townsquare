// The built app (dist/), served by this server when STATIC_DIR is set
// (#323), so one container serves the app, the API and the WebSockets on one
// origin (ADR 0002 §Hosting) for self-hosters. Production serves the app
// from CloudFront and S3 instead (infra/site/cdn.tf) and leaves this off.
//
// It mirrors production: an SPA fallback like infra/site/spa-rewrite.js (a
// path whose last segment has no "." gets index.html), the cache headers the
// deploy workflow uploads with (.github/workflows/deploy.yml), and the
// security headers of securityHeaders.js.
const crypto = require("crypto");
const fs = require("fs");
const path = require("path");
const { allowMethods } = require("./http");
const { inlineScriptHashes, securityHeaders } = require("./securityHeaders");

/**
 * The server's own paths. The app never answers for them, not even with the
 * SPA fallback: an API 404 stays a 404.
 */
const RESERVED_PATHS = [
  "/api",
  "/v2",
  "/avatars",
  "/livekit",
  "/healthz",
  "/metrics",
];

function isReserved(pathname) {
  return RESERVED_PATHS.some(
    (prefix) => pathname === prefix || pathname.startsWith(`${prefix}/`),
  );
}

const CONTENT_TYPES = {
  ".html": "text/html; charset=utf-8",
  ".js": "text/javascript; charset=utf-8",
  ".mjs": "text/javascript; charset=utf-8",
  ".css": "text/css; charset=utf-8",
  ".json": "application/json; charset=utf-8",
  ".webmanifest": "application/manifest+json; charset=utf-8",
  ".map": "application/json; charset=utf-8",
  ".txt": "text/plain; charset=utf-8",
  ".xml": "application/xml; charset=utf-8",
  ".svg": "image/svg+xml",
  ".png": "image/png",
  ".jpg": "image/jpeg",
  ".jpeg": "image/jpeg",
  ".gif": "image/gif",
  ".webp": "image/webp",
  ".avif": "image/avif",
  ".ico": "image/x-icon",
  ".woff": "font/woff",
  ".woff2": "font/woff2",
  ".ttf": "font/ttf",
  ".otf": "font/otf",
  ".eot": "application/vnd.ms-fontobject",
  // WebAssembly.compileStreaming() insists on this type (RNNoise, #304)
  ".wasm": "application/wasm",
  ".mp3": "audio/mpeg",
  ".ogg": "audio/ogg",
  ".wav": "audio/wav",
  ".m4a": "audio/mp4",
  ".mp4": "video/mp4",
  ".webm": "video/webm",
};

function contentType(file) {
  return (
    CONTENT_TYPES[path.extname(file).toLowerCase()] ||
    "application/octet-stream"
  );
}

/** As .github/workflows/deploy.yml uploads them to S3. */
const CACHE = {
  // Vite's content-hashed bundles
  hashed: "public, max-age=31536000, immutable",
  // icons, the manifest and the like
  other: "public, max-age=3600",
  // always revalidated, so a deploy is picked up at once
  index: "no-cache",
};

/**
 * The WebSocket origins the app connects to, for connect-src (cdn.tf has
 * wss://<domain> and LiveKit's): every ALLOWED_ORIGINS entry that names one
 * host, and LIVEKIT_URL's origin.
 */
function connectSources({ https, allowedOrigins = [], voiceUrl }) {
  const sources = [];
  if (https) {
    for (const pattern of allowedOrigins) {
      const [, scheme, host] = pattern
        .toLowerCase()
        .match(/^(?:(https?):\/\/)?(.+)$/);
      if (scheme !== "http" && !host.includes("*")) {
        sources.push(`wss://${host}`);
      }
    }
  }
  if (voiceUrl) sources.push(new URL(voiceUrl).origin);
  return [...new Set(sources)];
}

/**
 * Read STATIC_DIR's index.html (once: the image is rebuilt to change it) and
 * work out the headers. Throws if there is no index.html.
 *
 * @param {object} options
 * @param {string} options.dir the built app, e.g. dist/
 * @param {boolean} options.https the page is served over HTTPS, by this
 *   server or by a TLS-terminating proxy in front of it (HSTS,
 *   upgrade-insecure-requests)
 * @param {string[]} [options.allowedOrigins] ALLOWED_ORIGINS
 * @param {string} [options.voiceUrl] LIVEKIT_URL, with voice
 * @returns {{dir: string, headers: Record<string, string>,
 *   isReserved: (pathname: string) => boolean,
 *   handle: (req, res, pathname: string) => void}}
 */
function createStaticSite({ dir, https, allowedOrigins, voiceUrl }) {
  const root = path.resolve(dir);
  const index = fs.readFileSync(path.join(root, "index.html"));
  const indexEtag = `"${crypto.createHash("sha256").update(index).digest("base64url").slice(0, 27)}"`;
  const headers = securityHeaders({
    https,
    voice: !!voiceUrl,
    scriptHashes: inlineScriptHashes(index.toString("utf8")),
    connectSources: connectSources({ https, allowedOrigins, voiceUrl }),
  });

  function notFound(res) {
    res.statusCode = 404;
    res.setHeader("Content-Type", "text/plain; charset=utf-8");
    res.setHeader("Cache-Control", "no-cache");
    res.end("Not found\n");
  }

  function fresh(req, etag) {
    const match = req.headers["if-none-match"];
    return (
      !!match &&
      match.split(",").some((tag) => tag.trim().replace(/^W\//, "") === etag)
    );
  }

  function sendIndex(req, res) {
    res.setHeader("Content-Type", CONTENT_TYPES[".html"]);
    res.setHeader("Cache-Control", CACHE.index);
    res.setHeader("ETag", indexEtag);
    if (fresh(req, indexEtag)) {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.setHeader("Content-Length", index.length);
    res.end(req.method === "HEAD" ? undefined : index);
  }

  function sendFile(req, res, file, stat, relative) {
    const etag = `"${stat.size.toString(16)}-${Math.floor(stat.mtimeMs).toString(16)}"`;
    res.setHeader("Content-Type", contentType(file));
    res.setHeader(
      "Cache-Control",
      relative.startsWith("assets/") ? CACHE.hashed : CACHE.other,
    );
    res.setHeader("ETag", etag);
    res.setHeader("Last-Modified", stat.mtime.toUTCString());
    if (fresh(req, etag)) {
      res.statusCode = 304;
      res.end();
      return;
    }
    res.setHeader("Content-Length", stat.size);
    if (req.method === "HEAD") {
      res.end();
      return;
    }
    const stream = fs.createReadStream(file);
    stream.on("error", () => res.destroy());
    stream.pipe(res);
  }

  /**
   * Answer a GET or HEAD for the app. The caller has already routed the
   * server's own paths (isReserved) elsewhere.
   */
  function handle(req, res, pathname) {
    if (!allowMethods(req, res, ["GET", "HEAD"])) return;
    let decoded;
    try {
      decoded = decodeURIComponent(pathname);
    } catch {
      notFound(res);
      return;
    }
    const segments = decoded.split("/").filter(Boolean);
    // no dotfiles, no "..", no NUL, no backslashes (Windows separators)
    if (
      segments.some(
        (s) => s.startsWith(".") || s.includes("\0") || s.includes("\\"),
      )
    ) {
      notFound(res);
      return;
    }
    const relative = segments.join("/");
    if (relative === "" || relative === "index.html") {
      sendIndex(req, res);
      return;
    }
    const file = path.join(root, ...segments);
    if (!file.startsWith(root + path.sep)) {
      notFound(res);
      return;
    }
    fs.stat(file, (error, stat) => {
      if (!error && stat.isFile()) {
        sendFile(req, res, file, stat, relative);
      } else if (!segments[segments.length - 1].includes(".")) {
        // a client-side route (spa-rewrite.js)
        sendIndex(req, res);
      } else {
        notFound(res);
      }
    });
  }

  return { dir: root, headers, isReserved, handle };
}

module.exports = { RESERVED_PATHS, createStaticSite, connectSources };
