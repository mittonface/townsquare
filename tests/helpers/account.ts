/**
 * A fake accounts API (src/account/api.ts) for store and component tests:
 * an in-memory server with one password per email, and the same error
 * codes as server/accounts/api.js.
 */
import { vi } from "vitest";
import {
  ApiError,
  type Account,
  type AccountApi,
} from "../../src/account/api.ts";
import { setAccountApi, useAccountStore } from "../../src/stores/account.ts";

export const ALICE: Account = {
  id: "8c1d2e3f-4a5b-4c6d-8e7f-9a0b1c2d3e4f",
  email: "alice@example.com",
  displayName: "Alice",
  avatar: null,
  pronouns: "",
  verified: false,
};

/** What a fake upload stores: a made-up key per upload. */
let uploads = 0;

export interface FakeApi extends AccountApi {
  /** The signed-in account (what the cookie would say), or null. */
  current: Account | null;
  /** While true every call fails like the idle server (503 "offline"). */
  offline: boolean;
  /** Make the next call of `method` fail with this error. */
  failNext(method: keyof AccountApi, error: ApiError): void;
  /** The reset tokens the fake "emailed", newest last (#331). */
  resetTokens: string[];
  /** The verification tokens it "emailed", newest last. */
  verifyTokens: string[];
}

/** A fake API, installed for stores created from now on. */
export function fakeAccountApi(
  options: {
    signedIn?: Account | null;
    unavailable?: boolean;
    offline?: boolean;
    /** The server sends email (#331); off (404) by default. */
    email?: boolean;
  } = {},
): FakeApi {
  const passwords = new Map<string, string>([[ALICE.email, "a long password"]]);
  const accounts = new Map<string, Account>([[ALICE.email, ALICE]]);
  const failures = new Map<string, ApiError>();
  const unavailable = () =>
    new ApiError(503, "accounts_unavailable", "Accounts unavailable");

  const step = (method: string) => {
    if (api.offline) {
      throw new ApiError(503, "offline", "Live games are offline right now");
    }
    if (options.unavailable) throw unavailable();
    const error = failures.get(method);
    if (error) {
      failures.delete(method);
      throw error;
    }
  };

  const resetFor = new Map<string, string>();
  const verifyFor = new Map<string, string>();
  const notFound = () => new ApiError(404, "not_found", "No such endpoint");

  const api: FakeApi = {
    resetTokens: [],
    verifyTokens: [],
    email: vi.fn(async () => {
      step("email");
      if (!options.email) throw notFound();
      return { enabled: true };
    }),
    requestPasswordReset: vi.fn(async (email: string) => {
      step("requestPasswordReset");
      if (!options.email) throw notFound();
      if (!accounts.has(email)) return;
      const token = crypto.randomUUID().replaceAll("-", "").padEnd(43, "x");
      for (const [old, owner] of resetFor) {
        if (owner === email) resetFor.delete(old);
      }
      resetFor.set(token, email);
      api.resetTokens.push(token);
    }),
    confirmPasswordReset: vi.fn(async ({ token, password }) => {
      step("confirmPasswordReset");
      if (!options.email) throw notFound();
      const email = resetFor.get(token);
      if (!email) {
        throw new ApiError(
          400,
          "invalid_reset_token",
          "This reset link has expired or has already been used",
        );
      }
      if (password.length < 8) {
        throw new ApiError(
          400,
          "invalid_password",
          "Password must be at least 8 characters",
        );
      }
      resetFor.delete(token);
      passwords.set(email, password);
      // signed out everywhere
      api.current = null;
    }),
    resendVerification: vi.fn(async () => {
      step("resendVerification");
      if (!options.email) throw notFound();
      if (!api.current) {
        throw new ApiError(401, "not_logged_in", "Not logged in");
      }
      if (api.current.verified) return { verified: true };
      const token = crypto.randomUUID().replaceAll("-", "").padEnd(43, "v");
      verifyFor.set(token, api.current.email);
      api.verifyTokens.push(token);
      return { verified: false };
    }),
    confirmVerification: vi.fn(async (token: string) => {
      step("confirmVerification");
      if (!options.email) throw notFound();
      const email = verifyFor.get(token);
      if (!email) {
        throw new ApiError(
          400,
          "invalid_verify_token",
          "This confirmation link has expired or has already been used",
        );
      }
      verifyFor.delete(token);
      const verified = { ...accounts.get(email)!, verified: true };
      accounts.set(email, verified);
      if (api.current?.email === email) api.current = verified;
      return { verified: true };
    }),
    current: options.signedIn ?? null,
    offline: options.offline ?? false,
    failNext(method, error) {
      failures.set(method, error);
    },
    me: vi.fn(async () => {
      step("me");
      return api.current;
    }),
    register: vi.fn(async ({ email, password, displayName }) => {
      step("register");
      if (accounts.has(email)) {
        throw new ApiError(
          409,
          "email_taken",
          "An account with this email already exists",
        );
      }
      const account: Account = {
        id: crypto.randomUUID(),
        email,
        displayName,
        avatar: null,
        pronouns: "",
        verified: false,
      };
      accounts.set(email, account);
      passwords.set(email, password);
      api.current = account;
      return account;
    }),
    login: vi.fn(async ({ email, password }) => {
      step("login");
      if (passwords.get(email) !== password) {
        throw new ApiError(
          401,
          "invalid_credentials",
          "Incorrect email or password",
        );
      }
      api.current = accounts.get(email)!;
      return api.current;
    }),
    logout: vi.fn(async () => {
      step("logout");
      api.current = null;
    }),
    setDisplayName: vi.fn(async (displayName) => {
      step("setDisplayName");
      api.current = { ...api.current!, displayName };
      accounts.set(api.current.email, api.current);
      return api.current;
    }),
    setPronouns: vi.fn(async (pronouns: string) => {
      step("setPronouns");
      const trimmed = pronouns.trim();
      if ([...trimmed].length > 40) {
        throw new ApiError(
          400,
          "invalid_pronouns",
          "Pronouns must be at most 40 characters",
        );
      }
      api.current = { ...api.current!, pronouns: trimmed };
      accounts.set(api.current.email, api.current);
      return api.current;
    }),
    uploadAvatar: vi.fn(async (image: Blob) => {
      step("uploadAvatar");
      if (!image.size) {
        throw new ApiError(400, "invalid_image", "That file isn't an image");
      }
      uploads += 1;
      const key = uploads.toString(16).padStart(32, "0");
      api.current = {
        ...api.current!,
        avatar: {
          kind: "upload",
          src: `/avatars/${key}.webp`,
          still: `/avatars/${key}-still.webp`,
        },
      };
      return api.current;
    }),
    setBuiltinAvatar: vi.fn(async (id: string) => {
      step("setBuiltinAvatar");
      const url = `/static/avatars/${id}.svg`;
      api.current = {
        ...api.current!,
        avatar: { kind: "builtin", id, src: url, still: url },
      };
      return api.current;
    }),
    removeAvatar: vi.fn(async () => {
      step("removeAvatar");
      api.current = { ...api.current!, avatar: null };
      return api.current;
    }),
    changePassword: vi.fn(async ({ currentPassword, newPassword }) => {
      step("changePassword");
      const email = api.current!.email;
      if (passwords.get(email) !== currentPassword) {
        throw new ApiError(
          403,
          "invalid_credentials",
          "Current password is incorrect",
        );
      }
      passwords.set(email, newPassword);
    }),
    exportData: vi.fn(async () => {
      step("exportData");
      if (!api.current) {
        throw new ApiError(401, "not_logged_in", "Not logged in");
      }
      return {
        exportVersion: 1,
        account: api.current,
        sessions: [],
        games: [],
      };
    }),
    deleteAccount: vi.fn(async (password) => {
      step("deleteAccount");
      const email = api.current!.email;
      if (passwords.get(email) !== password) {
        throw new ApiError(403, "invalid_credentials", "Password is incorrect");
      }
      accounts.delete(email);
      passwords.delete(email);
      api.current = null;
    }),
  };
  setAccountApi(api);
  return api;
}

/** Sign the active Pinia's account store in as `account`, without the API. */
export function signIn(account: Account = ALICE) {
  const store = useAccountStore();
  store.account = account;
  store.loaded = true;
  return store;
}
