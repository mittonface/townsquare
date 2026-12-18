// Validation and normalisation of account inputs (ADR 0002 section 2).
// Everything here is pure, so it can be tested without a server.
const fs = require("fs");
const path = require("path");
const { MAX_NAME } = require("../../engine/core.ts");

const EMAIL_MAX = 254;
const PASSWORD_MIN = 8;
const PASSWORD_MAX = 128;
// characters (code points) in a display name: the engine's limit on member
// names, which a display name becomes in live games (the hub's memberName;
// the engine counts UTF-16 units)
const DISPLAY_NAME_MAX = MAX_NAME;
// characters in an account's pronouns (#307): as for display names, which
// they appear under
const PRONOUNS_MAX = MAX_NAME;

// x@y.z: no whitespace, exactly one "@", a dot in the domain
const EMAIL_SHAPE = /^[^\s@]+@[^\s@.]+(\.[^\s@.]+)+$/u;
// Characters that could make a name render as something else or as nothing:
// control characters, line/paragraph separators, every format character
// (\p{Cf}: bidi overrides, isolates and marks, zero-width spaces and joiners,
// soft hyphens, tags...) and the blank "letters" that render as nothing
// (Hangul fillers, the braille blank).
const UNSAFE_NAME_CHARS =
  /[\p{Cc}\p{Cf}\p{Zl}\p{Zp}\u115F\u1160\u2800\u3164\uFFA0]/u;
// A zero-width joiner inside an emoji sequence (👩‍💻, 🏳️‍🌈) is how those
// emoji are written, so it alone is allowed, between two pictographs
// (the first may carry a variation selector or skin tone).
const EMOJI_JOINER =
  /(?<=\p{Extended_Pictographic}(?:\u{FE0F}|\p{Emoji_Modifier})?)\u200D(?=\p{Extended_Pictographic})/gu;
// Something that shows: not a space, separator, mark or format character.
const VISIBLE = /[^\p{White_Space}\p{Z}\p{M}\p{C}]/u;

/**
 * The 10k most common passwords (SecLists, MIT licence,
 * Passwords/Common-Credentials/10k-most-common.txt at 913b327), keeping only
 * the entries of at least 8 characters: shorter ones fail the length rule
 * anyway. Lowercased; loaded once.
 */
let commonPasswords;
function isCommonPassword(password) {
  commonPasswords ??= new Set(
    fs
      .readFileSync(path.join(__dirname, "common-passwords.txt"), "utf8")
      .split("\n")
      .filter(Boolean)
      .map((p) => p.toLowerCase()),
  );
  return commonPasswords.has(password.toLowerCase());
}

/** Number of Unicode code points (what Postgres's char_length counts). */
function length(text) {
  let n = 0;
  // eslint-disable-next-line no-unused-vars
  for (const _ of text) n++;
  return n;
}

/**
 * Trim, NFC and lowercase an email address and check its shape.
 * @returns {{email: string, normalized: string} | null} the address as
 *   typed (trimmed, NFC) and the normalised login, or null if invalid
 */
function normalizeEmail(input) {
  if (typeof input !== "string") return null;
  const email = input.trim().normalize("NFC");
  const normalized = email.toLowerCase();
  if (
    length(email) > EMAIL_MAX ||
    length(normalized) > EMAIL_MAX ||
    !EMAIL_SHAPE.test(normalized) ||
    /\p{Cc}/u.test(normalized)
  ) {
    return null;
  }
  return { email, normalized };
}

/** NFC-normalise a password; null unless it is a string of at most 128 characters. */
function normalizePassword(input) {
  if (typeof input !== "string") return null;
  const password = input.normalize("NFC");
  if (password.length === 0 || length(password) > PASSWORD_MAX) return null;
  return password;
}

/**
 * Check a new password (NIST SP 800-63B style): 8 to 128 characters, no
 * composition rules, not a common password and not the email address.
 * @param {string} password already NFC-normalised
 * @param {string} [normalizedEmail]
 * @returns {string | null} an error message, or null if acceptable
 */
function passwordProblem(password, normalizedEmail) {
  const n = length(password);
  if (n < PASSWORD_MIN) {
    return `Password must be at least ${PASSWORD_MIN} characters`;
  }
  if (n > PASSWORD_MAX) {
    return `Password must be at most ${PASSWORD_MAX} characters`;
  }
  if (isCommonPassword(password)) {
    return "That password is too common; choose another";
  }
  if (normalizedEmail && password.toLowerCase() === normalizedEmail) {
    return "Password must not be your email address";
  }
  return null;
}

/**
 * Trim and NFC-normalise a display name: 1 to 40 characters, at least one
 * of them visible; no control or format characters (bidi overrides,
 * zero-width characters) or blank fillers. Display names are not unique.
 * @returns {string | null}
 */
function normalizeDisplayName(input) {
  if (typeof input !== "string") return null;
  const name = input.normalize("NFC").trim();
  if (name.length === 0 || length(name) > DISPLAY_NAME_MAX) return null;
  if (UNSAFE_NAME_CHARS.test(name.replace(EMOJI_JOINER, ""))) return null;
  if (!VISIBLE.test(name)) return null;
  return name;
}

/**
 * Trim and NFC-normalise an account's pronouns (#307): free text of at most
 * 40 characters, checked as display names are (no control or format
 * characters, something visible). An empty value (after trimming) means
 * none.
 * @returns {string | null} the pronouns, "" for none, or null if invalid
 */
function normalizePronouns(input) {
  if (typeof input !== "string") return null;
  const pronouns = input.normalize("NFC").trim();
  if (pronouns.length === 0) return "";
  if (length(pronouns) > PRONOUNS_MAX) return null;
  if (UNSAFE_NAME_CHARS.test(pronouns.replace(EMOJI_JOINER, ""))) return null;
  if (!VISIBLE.test(pronouns)) return null;
  return pronouns;
}

/**
 * Check that `body` is a plain JSON object with exactly the `required`
 * keys, and perhaps some of the `optional` ones, each a string; with no
 * `required` keys, at least one `optional` one. Returns an error message
 * or null.
 */
function shapeProblem(body, required, optional = []) {
  if (body === null || typeof body !== "object" || Array.isArray(body)) {
    return "Expected a JSON object";
  }
  const keys = Object.keys(body);
  for (const key of keys) {
    if (!required.includes(key) && !optional.includes(key)) {
      return `Unknown field "${key}"`;
    }
  }
  for (const key of required) {
    if (!Object.prototype.hasOwnProperty.call(body, key)) {
      return `Missing field "${key}"`;
    }
  }
  for (const key of keys) {
    if (typeof body[key] !== "string") return `"${key}" must be a string`;
  }
  if (required.length === 0 && optional.length > 0 && keys.length === 0) {
    return `Expected at least one of ${optional.map((k) => `"${k}"`).join(", ")}`;
  }
  return null;
}

module.exports = {
  EMAIL_MAX,
  PASSWORD_MIN,
  PASSWORD_MAX,
  DISPLAY_NAME_MAX,
  PRONOUNS_MAX,
  normalizeEmail,
  normalizePassword,
  passwordProblem,
  normalizeDisplayName,
  normalizePronouns,
  shapeProblem,
  isCommonPassword,
};
