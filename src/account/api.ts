/**
 * The accounts HTTP API (server/accounts/api.js, ADR 0002) from the browser.
 * Same origin: the session cookie is httpOnly, so the app never sees it; the
 * browser sends it with every request (and with the /v2 WebSocket upgrade).
 */

export interface Account {
  id: string;
  email: string;
  displayName: string;
}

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
    body?: string;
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
  changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }): Promise<void>;
  /** Everything the server holds about the account (GET /api/me/export). */
  exportData(): Promise<unknown>;
  /** Delete the account for good; needs the current password. */
  deleteAccount(password: string): Promise<void>;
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

  async function call<T>(method: string, path: string, body?: unknown) {
    let res;
    try {
      res = await doFetch(base + path, {
        method,
        credentials: "same-origin",
        // the server refuses non-GET requests without a JSON Content-Type
        // (CSRF, ADR 0002); the browser adds the Origin header
        headers:
          body === undefined ? {} : { "Content-Type": "application/json" },
        body: body === undefined ? undefined : JSON.stringify(body),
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
    changePassword: (input) => call<void>("POST", "/me/password", input),
    exportData: () => call<unknown>("GET", "/me/export"),
    deleteAccount: (password) => call<void>("DELETE", "/me", { password }),
  };
}

/**
 * Whether the game server is switched off or not answering (power modes),
 * as opposed to up and refusing this request. The rule:
 * - "network" (no answer) and "offline" (idle: 503 JSON) are down;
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
  "Live games are offline right now; the offline grimoire still works.";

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
  context: "login" | "register" | "password" | "delete" | "other" = "other",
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
    case "email_taken":
      return "An account with this email already exists. Sign in instead.";
    case "accounts_unavailable":
      return "Accounts aren't available on this server, so live games are off. The offline grimoire still works.";
    case "busy":
      return error.retryAfter
        ? `The server is busy. Try again in ${waitText(error.retryAfter)}.`
        : "The server is busy. Try again shortly.";
    case "not_logged_in":
      return "You're signed out. Sign in again.";
    case "invalid_email":
    case "invalid_password":
    case "invalid_display_name":
      // the server's message says what's wrong ("Password must be 8 to 128
      // characters", "This password is too common", ...)
      return error.message.endsWith(".") ? error.message : error.message + ".";
    default:
      if (isServerDown(error)) return OFFLINE_TEXT;
      return "Something went wrong. Please try again.";
  }
}
