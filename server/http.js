// HTTP helpers shared by the server's endpoints: the accounts API (/api),
// uploaded avatars (/avatars) and LiveKit's webhook (/livekit/webhook).

/** An error answered as `status`, with a JSON body `{ error, message }`. */
class HttpError extends Error {
  constructor(status, error, message, headers = {}) {
    super(message);
    this.status = status;
    this.body = { error, message };
    this.headers = headers;
  }
}

function tooLarge() {
  return new HttpError(413, "too_large", "Request body too large", {
    Connection: "close",
  });
}

/**
 * Read at most `limit` bytes of body; a bigger one is a 413. With a
 * `timeout` (ms), a body not complete by then is a 408.
 */
function readBody(req, limit, timeout) {
  const declared = Number(req.headers["content-length"]);
  if (Number.isFinite(declared) && declared > limit) {
    return Promise.reject(tooLarge());
  }
  return new Promise((resolve, reject) => {
    const chunks = [];
    let size = 0;
    const timer =
      timeout === undefined
        ? null
        : setTimeout(() => {
            cleanup();
            reject(
              new HttpError(408, "timeout", "The upload took too long", {
                Connection: "close",
              }),
            );
          }, timeout);
    function onData(chunk) {
      size += chunk.length;
      if (size > limit) {
        cleanup();
        reject(tooLarge());
        return;
      }
      chunks.push(chunk);
    }
    function onEnd() {
      cleanup();
      resolve(Buffer.concat(chunks));
    }
    function onError(error) {
      cleanup();
      reject(error);
    }
    function cleanup() {
      clearTimeout(timer);
      req.off("data", onData);
      req.off("end", onEnd);
      req.off("error", onError);
    }
    req.on("data", onData);
    req.on("end", onEnd);
    req.on("error", onError);
  });
}

/**
 * Answering before the body was read: close the connection, so the unread
 * bytes can't be taken for the next request on it.
 */
function closeIfUnread(req) {
  return req.complete ? {} : { Connection: "close" };
}

/**
 * Is `req.method` one of `methods`? If not, answer 405 with an Allow header
 * (and no body), and the caller stops there.
 */
function allowMethods(req, res, methods) {
  if (methods.includes(req.method)) return true;
  res.statusCode = 405;
  res.setHeader("Allow", methods.join(", "));
  for (const [name, value] of Object.entries(closeIfUnread(req))) {
    res.setHeader(name, value);
  }
  res.end();
  return false;
}

module.exports = { HttpError, allowMethods, closeIfUnread, readBody };
