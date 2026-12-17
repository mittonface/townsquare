/**
 * Custom avatars (#150): the picture a seat card shows when its player's
 * camera is off. An avatar belongs to the account (ADR 0002); the server
 * stores which one it is (`accounts.avatar`) and copies it into the member
 * of every live game the account is in, as an `Avatar`: two URLs on the
 * site's own origin, so the CSP's `img-src 'self'` holds.
 *
 * - **Built-ins** ship with the app: `/static/avatars/<id>.svg`
 *   (public/static/avatars/). `src` and `still` are the same file.
 * - **Uploads** are re-encoded by the server (server/accounts/avatars.js) to
 *   WebP and stored under content-hashed keys: `/avatars/<hash>.webp` (keeps
 *   a GIF's or WebP's animation) and `/avatars/<hash>-still.webp` (its first
 *   frame). In production CloudFront serves `/avatars/*` from a private S3
 *   bucket; in development the game server does.
 *
 * Show `still` instead of `src` when the viewer prefers reduced motion, e.g.
 * `<picture><source :srcset="still" media="(prefers-reduced-motion: reduce)">
 * <img :src="src"></picture>` (src/components/AvatarImage.vue does this).
 */
import { object, string, type Validator } from "./validate.ts";

export interface Avatar {
  /** The image to show; may be animated. */
  src: string;
  /** Its first frame, for `prefers-reduced-motion`. */
  still: string;
}

/** The built-in avatars: original art the project ships. */
export const BUILTIN_AVATARS = [
  { id: "raven", label: "Raven" },
  { id: "owl", label: "Owl" },
  { id: "fox", label: "Fox" },
  { id: "cat", label: "Cat" },
  { id: "moon", label: "Moon" },
  { id: "candle", label: "Candle" },
  { id: "key", label: "Key" },
  { id: "mask", label: "Mask" },
] as const;

export type BuiltinAvatarId = (typeof BUILTIN_AVATARS)[number]["id"];

export const isBuiltinAvatar = (id: unknown): id is BuiltinAvatarId =>
  BUILTIN_AVATARS.some((a) => a.id === id);

/** An uploaded avatar's key: 128 bits of a SHA-256, in hex. */
export const UPLOAD_KEY_PATTERN = /^[0-9a-f]{32}$/;

/** The URL of a built-in avatar. */
export const builtinAvatarUrl = (id: BuiltinAvatarId) =>
  `/static/avatars/${id}.svg`;

/** The URLs of an uploaded avatar, by its key. */
export function uploadedAvatar(key: string): Avatar {
  return { src: `/avatars/${key}.webp`, still: `/avatars/${key}-still.webp` };
}

/** Every URL an avatar may have: nothing else ever reaches a view. */
export const AVATAR_URL_PATTERN =
  /^\/(?:avatars\/[0-9a-f]{32}(?:-still)?\.webp|static\/avatars\/[a-z0-9-]{1,32}\.svg)$/;

const avatarUrl = string({ min: 1, max: 80, pattern: AVATAR_URL_PATTERN });

/** A member's avatar, in commands from the host. */
export const validAvatar: Validator<Avatar> = object({
  src: avatarUrl,
  still: avatarUrl,
});

/**
 * The avatar an account's stored value stands for: `builtin:<id>`,
 * `upload:<key>`, or null (none, or a value this version doesn't know).
 */
export function avatarFromStored(
  value: string | null | undefined,
): Avatar | null {
  if (typeof value !== "string") return null;
  const [kind, id] = value.split(":", 2);
  if (kind === "builtin" && isBuiltinAvatar(id)) {
    const url = builtinAvatarUrl(id);
    return { src: url, still: url };
  }
  if (kind === "upload" && UPLOAD_KEY_PATTERN.test(id ?? "")) {
    return uploadedAvatar(id);
  }
  return null;
}

/** Whether two avatars (or their absence) are the same. */
export const sameAvatar = (a?: Avatar | null, b?: Avatar | null) =>
  (a?.src ?? null) === (b?.src ?? null) &&
  (a?.still ?? null) === (b?.still ?? null);
