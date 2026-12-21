/**
 * The accounts HTTP API (server/accounts/api.js, ADR 0002) from the browser.
 * Same origin: the session cookie is httpOnly, so the app never sees it; the
 * browser sends it with every request (and with the /v2 WebSocket upgrade).
 */

/**
 * The account's avatar (#150): a built-in (`id`) or an upload, with the URLs
 * to show (`still` for prefers-reduced-motion). Live games get the URLs in
 * each member's `avatar` (engine/avatars.ts).
 */
export type AccountAvatar =
  | { kind: "builtin"; id: string; src: string; still: string }
  | { kind: "upload"; src: string; still: string };

export interface Account {
  id: string;
  email: string;
  displayName: string;
  avatar: AccountAvatar | null;
  /**
   * Free text shown under the name in games (#307); "" for none. Everyone
   * who may see the member sees them.
   */
  pronouns: string;
  /**
   * Whether the email was confirmed with a link mailed to it (#331). Only
   * asked for when the server sends email.
   */
  verified: boolean;
}

/** The image types an avatar upload may be (the server decodes it anyway). */
export const AVATAR_TYPES = [
  "image/png",
  "image/jpeg",
  "image/gif",
  "image/webp",
];
/** The largest avatar upload, in bytes. */
export const MAX_AVATAR_BYTES = 2 * 1024 * 1024;

/** An error answer from the API, or a request that never got one. */
export class ApiError extends Error {
  /** HTTP status; 0 when the server couldn't be reached. */
  readonly status: number;
  /** The API's error code ("invalid_credentials", ...), or "network". */
  readonly code: string;
  /** Seconds to wait, from Retry-After (429 and 503 answers). */
  readonly retryAfter: number | null;

  constructor(
    status: number,
    code: string,
    message: string,
    retryAfter: number | null = null,
  ) {
    super(message);
    this.name = "ApiError";
    this.status = status;
    this.code = code;
    this.retryAfter = retryAfter;
  }
}

export type Fetch = (
  input: string,
  init?: {
    method?: string;
    headers?: Record<string, string>;
    body?: string | Blob;
    credentials?: "same-origin" | "include" | "omit";
  },
) => Promise<{
  status: number;
  ok: boolean;
  headers: { get(name: string): string | null };
  text(): Promise<string>;
}>;

export interface AccountApi {
  /** The signed-in account, or null when signed out. */
  me(): Promise<Account | null>;
  register(input: {
    email: string;
    password: string;
    displayName: string;
  }): Promise<Account>;
  login(input: { email: string; password: string }): Promise<Account>;
  logout(): Promise<void>;
  setDisplayName(displayName: string): Promise<Account>;
  /** Set the pronouns (#307); "" clears them. */
  setPronouns(pronouns: string): Promise<Account>;
  changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<void>;
  /** Upload an image as the avatar (POST /api/me/avatar, the body is the image). */
  uploadAvatar(image: Blob): Promise<Account>;
  /** Use a built-in avatar (engine/avatars.ts BUILTIN_AVATARS). */
  setBuiltinAvatar(id: string): Promise<Account>;
  /** Remove the avatar. */
  removeAvatar(): Promise<Account>;
  /** Everything the server holds about the account (GET /api/me/export). */
  exportData(): Promise<unknown>;
  /** Delete the account for good; needs the current password. */
  deleteAccount(password: string): Promise<void>;
  /**
   * Whether the account may host sandbox games with bots (#248, GET
   * /api/sandbox). Optional: test fakes may leave it out (then never).
   */
  sandbox?(): Promise<{ allowed: boolean }>;
  /**
   * Whether the server sends email (#331, GET /api/email): reset links and
   * verification; a 404 without an email transport. Optional: test fakes
   * may leave it out (then never).
   */
  email?(): Promise<{ enabled: boolean }>;
  /**
   * Ask for a reset link for `email`. The answer is the same whether or not
   * an account has it.
   */
  requestPasswordReset?(email: string): Promise<void>;
  /** Set a new password with a reset link's token; signs out everywhere. */
  confirmPasswordReset?(input: {
    token: string;
    password: string;
  }): Promise<void>;
  /** Mail the signed-in account a new verification link. */
  resendVerification?(): Promise<{ verified: boolean }>;
  /** Confirm the address with a verification link's token. */
  confirmVerification?(token: string): Promise<{ verified: boolean }>;
}

/**
 * @param options.fetch defaults to the browser's fetch
 * @param options.base the API's path, "/api" on the page's own origin
 */
export function createAccountApi(
  options: { fetch?: Fetch; base?: string } = {},
): AccountApi {
  const base = options.base ?? "/api";
  const doFetch: Fetch =
    options.fetch ?? ((input, init) => globalThis.fetch(input, init));

  async function call<T>(
    method: string,
    path: string,
    body?: unknown,
    image?: Blob,
  ) {
    let res;
    try {
      res = await doFetch(base + path, {
        method,
        credentials: "same-origin",
        // the server refuses non-GET requests without a JSON Content-Type
        // (CSRF, ADR 0002), or an image one for an avatar upload; the
        // browser adds the Origin header
        headers: image
          ? {
              "Content-Type": AVATAR_TYPES.includes(image.type)
                ? image.type
                : "image/png",
            }
          : body === undefined
            ? {}
            : { "Content-Type": "application/json" },
        body: image ?? (body === undefined ? undefined : JSON.stringify(body)),
      });
    } catch {
      throw new ApiError(0, "network", "Couldn't reach the server");
    }
    const text = await res.text();
    let json: { error?: string; message?: string } | null = null;
    try {
      json = text ? JSON.parse(text) : null;
    } catch {
      // not JSON: a proxy's error page, say
    }
    if (!res.ok) {
      const retry = Number(res.headers.get("Retry-After"));
      throw new ApiError(
        res.status,
        json?.error ?? "http_" + res.status,
        json?.message ?? `The server answered ${res.status}`,
        Number.isFinite(retry) && retry > 0 ? retry : null,
      );
    }
    return json as T;
  }

  return {
    async me() {
      try {
        return await call<Account>("GET", "/me");
      } catch (error) {
        if (error instanceof ApiError && error.status === 401) return null;
        throw error;
      }
    },
    register: (input) => call<Account>("POST", "/register", input),
    login: (input) => call<Account>("POST", "/login", input),
    logout: () => call<void>("POST", "/logout", {}),
    setDisplayName: (displayName) =>
      call<Account>("PATCH", "/me", { displayName }),
    setPronouns: (pronouns) => call<Account>("PATCH", "/me", { pronouns }),
    changePassword: (input) => call<void>("POST", "/me/password", input),
    uploadAvatar: (image) =>
      call<Account>("POST", "/me/avatar", undefined, image),
    setBuiltinAvatar: (id) =>
      call<Account>("PUT", "/me/avatar", { builtin: id }),
    removeAvatar: () => call<Account>("DELETE", "/me/avatar", {}),
    exportData: () => call<unknown>("GET", "/me/export"),
    deleteAccount: (password) => call<void>("DELETE", "/me", { password }),
    sandbox: () => call<{ allowed: boolean }>("GET", "/sandbox"),
    email: () => call<{ enabled: boolean }>("GET", "/email"),
    requestPasswordReset: async (email) => {
      await call<unknown>("POST", "/password-reset", { email });
    },
    confirmPasswordReset: (input) =>
      call<void>("POST", "/password-reset/confirm", input),
    resendVerification: () =>
      call<{ verified: boolean }>("POST", "/me/verify-email", {}),
    confirmVerification: (token) =>
      call<{ verified: boolean }>("POST", "/verify-email/confirm", { token }),
  };
}

/**
 * Whether the game server is switched off or not answering (power modes),
 * as opposed to up and refusing this request. The rule:
 * - "network" (no answer) and "offline" (503 JSON) are down; power idle and
 *   off answer 502 or 504 with closed.html (CloudFront, no origin): below;
 * - "busy" and "accounts_unavailable" are 503s the server itself sends, so
 *   it is up;
 * - 502/503/504 are down (a proxy or load balancer answered);
 * - any other 5xx is down only when the body wasn't the API's JSON (code
 *   "http_<status>": a proxy's page); a JSON 500 "internal" means it is up;
 * - 4xx (401 included) means it is up.
 */
export function isServerDown(error: unknown): boolean {
  if (!(error instanceof ApiError)) return false;
  if (error.code === "network" || error.code === "offline") return true;
  if (error.code === "busy" || error.code === "accounts_unavailable") {
    return false;
  }
  if (error.status === 502 || error.status === 503 || error.status === 504) {
    return true;
  }
  return error.status >= 500 && error.code === "http_" + error.status;
}

export const OFFLINE_TEXT =
  "Live games are offline right now. Try again in a little while.";

/** "45 seconds", "2 minutes": how long to wait, rounded up. */
export function waitText(seconds: number): string {
  if (seconds < 60) {
    const s = Math.max(1, Math.ceil(seconds));
    return `${s} second${s === 1 ? "" : "s"}`;
  }
  const m = Math.ceil(seconds / 60);
  return `${m} minute${m === 1 ? "" : "s"}`;
}

/**
 * What to tell the person about a failed request, in plain language.
 * `context` picks the wording where the same code means different things.
 */
export function describeError(
  error: unknown,
  context:
    | "login"
    | "register"
    | "password"
    | "delete"
    | "reset"
    | "other" = "other",
): string {
  if (!(error instanceof ApiError)) {
    return "Something went wrong. Please try again.";
  }
  switch (error.code) {
    case "offline":
      return OFFLINE_TEXT;
    case "network":
      return "Couldn't reach the server. Check your connection and try again.";
    case "invalid_credentials":
      if (context === "delete") {
        return "That password is incorrect, so your account was not deleted.";
      }
      return context === "password"
        ? "Your current password is incorrect."
        : "That email and password don't match an account.";
    case "too_many_attempts":
      return error.retryAfter
        ? `Too many attempts. Try again in ${waitText(error.retryAfter)}.`
        : "Too many attempts. Try again later.";
    case "invalid_verify_token":
      return "This confirmation link has expired or has already been used. You can send a new one from your account.";
    case "invalid_reset_token":
      return "This reset link has expired or has already been used. Ask for a new one.";
    case "email_taken":
      return "An account with this email already exists. Sign in instead.";
    case "accounts_unavailable":
      return "Accounts aren't available on this server, so live games are off.";
    case "busy":
      return error.retryAfter
        ? `The server is busy. Try again in ${waitText(error.retryAfter)}.`
        : "The server is busy. Try again shortly.";
    case "not_logged_in":
      return "You're signed out. Sign in again.";
    case "avatars_unavailable":
      return "Uploading avatars isn't available on this server. You can still pick a built-in one.";
    case "invalid_image":
    case "too_large":
    case "too_many_frames":
    case "too_long":
    case "image_too_complex":
    case "invalid_email":
    case "invalid_password":
    case "invalid_display_name":
    case "invalid_pronouns":
      // the server's message says what's wrong ("Password must be 8 to 128
      // characters", "This password is too common", ...)
      return error.message.endsWith(".") ? error.message : error.message + ".";
    default:
      if (isServerDown(error)) return OFFLINE_TEXT;
      return "Something went wrong. Please try again.";
  }
}
