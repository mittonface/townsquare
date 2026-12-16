/**
 * Who this browser is in live games, until accounts (#67): a random secret,
 * and the public member id "__s_" + base64url(SHA-256(pepper + secret)).
 * The server checks the pair in server/identity.js; the old relay client
 * (src/store/socket.js) uses the same scheme and the same localStorage keys,
 * so an existing identity carries over.
 */
import type { MemberId } from "../../engine/index.ts";
import type { StorageLike } from "./localClient.ts";

export interface Identity {
  id: MemberId;
  /** base64url of 32 random bytes. Sent only in `join`, never in a URL. */
  secret: string;
}

export const ID_KEY = "playerId";
export const SECRET_KEY = "playerSecret";

// must match server/identity.js and src/store/socket.js
const PEPPER = [
  155, 113, 7, 193, 229, 225, 124, 147, 153, 27, 254, 60, 164, 234, 108, 10,
];
const SECRET = /^[A-Za-z0-9_-]{1,128}$/;
const MEMBER_ID = /^__s_[A-Za-z0-9_-]{43}$/;

export function toBase64Url(bytes: Uint8Array): string {
  return btoa(String.fromCharCode(...bytes))
    .replaceAll("+", "-")
    .replaceAll("/", "_")
    .replace(/=+$/, "");
}

export function fromBase64Url(text: string): Uint8Array {
  const base64 = text.replaceAll("-", "+").replaceAll("_", "/");
  const binary = atob(base64 + "=".repeat((4 - (base64.length % 4)) % 4));
  return Uint8Array.from(binary, (c) => c.charCodeAt(0));
}

/** The member id that belongs to a base64url secret. */
export async function memberIdFromSecret(
  secret: string,
  crypto: Crypto = globalThis.crypto,
): Promise<MemberId> {
  const input = new Uint8Array([...PEPPER, ...fromBase64Url(secret)]);
  const digest = await crypto.subtle.digest("SHA-256", input);
  return "__s_" + toBase64Url(new Uint8Array(digest));
}

/** A new random identity. */
export async function createIdentity(
  crypto: Crypto = globalThis.crypto,
): Promise<Identity> {
  const secret = toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
  return { id: await memberIdFromSecret(secret, crypto), secret };
}

/**
 * This browser's identity: the saved `playerId` / `playerSecret` if they
 * belong together, else a new one, which is saved. Without storage the
 * identity lasts only as long as the page.
 */
export async function loadIdentity(
  storage: StorageLike | null,
  crypto: Crypto = globalThis.crypto,
): Promise<Identity> {
  const id = storage?.getItem(ID_KEY);
  const secret = storage?.getItem(SECRET_KEY);
  if (id && secret && MEMBER_ID.test(id) && SECRET.test(secret)) {
    try {
      if ((await memberIdFromSecret(secret, crypto)) === id) {
        return { id, secret };
      }
    } catch {
      // not base64url after all: replace it
    }
  }
  const identity = await createIdentity(crypto);
  try {
    storage?.setItem(ID_KEY, identity.id);
    storage?.setItem(SECRET_KEY, identity.secret);
  } catch (e) {
    console.warn("Couldn't save the live session identity", e);
  }
  return identity;
}
