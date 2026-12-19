#!/usr/bin/env node
// CI check of the compose stack's voice routing (.github/workflows/compose.yml):
// Caddy answers LIVEKIT_DOMAIN with LiveKit's signalling server, and
// TURN_DOMAIN (TURN over TLS, routed by SNI on the same port) with LiveKit's
// TURN server. Media needs a public address and is not checked here.
//
//   LIVEKIT_DOMAIN=livekit.localhost TURN_DOMAIN=turn.localhost \
//   HTTPS_PORT=8443 NODE_EXTRA_CA_CERTS=caddy-root.crt \
//   node deploy/compose/test/check-voice.mjs
//
// It connects to 127.0.0.1 and names the domains only in SNI and Host, so
// they need no DNS.
import crypto from "node:crypto";
import https from "node:https";
import tls from "node:tls";

const port = Number(process.env.HTTPS_PORT || 443);
const livekit = process.env.LIVEKIT_DOMAIN;
const turn = process.env.TURN_DOMAIN;
if (!livekit || !turn) {
  throw new Error("Set LIVEKIT_DOMAIN and TURN_DOMAIN");
}

/** GET / on LiveKit through Caddy: LiveKit answers "OK". */
function signalling() {
  return new Promise((resolve, reject) => {
    const req = https.get(
      { host: "127.0.0.1", port, path: "/", servername: livekit, headers: { Host: `${livekit}:${port}` } },
      (res) => {
        let body = "";
        res.on("data", (chunk) => (body += chunk));
        res.on("end", () =>
          res.statusCode === 200 && body.trim() === "OK"
            ? resolve()
            : reject(new Error(`${livekit}: HTTP ${res.statusCode} ${body.slice(0, 200)}`)),
        );
      },
    );
    req.setTimeout(10000, () => req.destroy(new Error(`${livekit}: timed out`)));
    req.on("error", reject);
  });
}

/**
 * A STUN Binding request over TLS to TURN_DOMAIN (RFC 5389): LiveKit's TURN
 * server, behind Caddy's SNI route, answers with a Binding success response
 * carrying the same transaction id.
 */
function turnOverTls() {
  return new Promise((resolve, reject) => {
    const id = crypto.randomBytes(12);
    const request = Buffer.concat([
      Buffer.from([0x00, 0x01, 0x00, 0x00, 0x21, 0x12, 0xa4, 0x42]),
      id,
    ]);
    const socket = tls.connect({ host: "127.0.0.1", port, servername: turn }, () =>
      socket.write(request),
    );
    let data = Buffer.alloc(0);
    socket.setTimeout(10000, () => socket.destroy(new Error(`${turn}: timed out`)));
    socket.on("data", (chunk) => {
      data = Buffer.concat([data, chunk]);
      if (data.length < 20) return;
      socket.end();
      const type = data.readUInt16BE(0);
      if (type === 0x0101 && data.subarray(8, 20).equals(id)) resolve();
      else reject(new Error(`${turn}: not a STUN Binding success (type 0x${type.toString(16)})`));
    });
    socket.on("error", reject);
    socket.on("end", () => reject(new Error(`${turn}: closed without an answer`)));
  });
}

await signalling();
console.log(`${livekit}: LiveKit answers through Caddy`);
await turnOverTls();
console.log(`${turn}: TURN answers STUN over TLS through Caddy`);
