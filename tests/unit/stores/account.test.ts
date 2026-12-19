import { beforeEach, describe, expect, it, vi } from "vitest";
import { createPinia, setActivePinia } from "pinia";
import { ref } from "vue";
import {
  ApiError,
  createAccountApi,
  describeError,
  isServerDown,
  waitText,
  type Fetch,
} from "@/account/api";
import { resumeFromShareLink, useAccountStore } from "@/stores/account";
import { ALICE, fakeAccountApi, type FakeApi } from "../../helpers/account.ts";

// the app's live session, as the store sees it
const live = vi.hoisted(() => ({
  mode: "local" as "local" | "remote",
  leave: null as unknown as ReturnType<typeof vi.fn>,
}));
vi.mock("@/game/session.ts", () => ({
  useSession: () => ({
    state: ref({ mode: live.mode }),
    leave: live.leave,
  }),
}));

let api: FakeApi;
const fresh = (options?: Parameters<typeof fakeAccountApi>[0]) => {
  api = fakeAccountApi(options);
  setActivePinia(createPinia());
  return useAccountStore();
};

beforeEach(() => {
  live.mode = "local";
  live.leave = vi.fn(async () => {});
});

describe("useAccountStore: loading", () => {
  it("loads the signed-in account from GET /api/me", async () => {
    const store = fresh({ signedIn: ALICE });
    expect(store.loaded).toBe(false);
    await store.load();
    expect(store).toMatchObject({
      loaded: true,
      signedIn: true,
      available: true,
      account: ALICE,
    });
  });

  it("is signed out when /api/me says 401", async () => {
    const store = fresh();
    await store.load();
    expect(store).toMatchObject({ loaded: true, signedIn: false });
  });

  it("notes a server without accounts (503): live games are unavailable", async () => {
    const store = fresh({ unavailable: true });
    await store.load();
    expect(store).toMatchObject({ signedIn: false, available: false });
    expect(await store.ensureSignedIn("host")).toBe(false);
    expect(store.signInReason).toBeNull();
  });

  it("never throws, e.g. when the server can't be reached", async () => {
    const store = fresh();
    api.failNext("me", new ApiError(0, "network", "offline"));
    await expect(store.load()).resolves.toBeNull();
    expect(store).toMatchObject({ loaded: true, available: true });
  });
});

describe("useAccountStore: signing in", () => {
  it("ensureSignedIn resolves at once when signed in", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    expect(await store.ensureSignedIn("join")).toBe(true);
    expect(store.signInReason).toBeNull();
  });

  it("opens the form with the reason, and resolves once signed in", async () => {
    const store = fresh();
    await store.load();
    const pending = store.ensureSignedIn("join");
    expect(store.signInReason).toBe("join");
    await expect(
      store.login({ email: ALICE.email, password: "wrong" }),
    ).rejects.toMatchObject({ code: "invalid_credentials" });
    expect(store.signInReason).toBe("join"); // still open after a mistake
    await store.login({ email: ALICE.email, password: "a long password" });
    expect(await pending).toBe(true);
    expect(store.signInReason).toBeNull();
    expect(store.account).toEqual(ALICE);
  });

  it("resolves false when the form is closed", async () => {
    const store = fresh();
    const pending = store.ensureSignedIn("host");
    store.cancelSignIn();
    expect(await pending).toBe(false);
    expect(store.signInReason).toBeNull();
  });

  it("registers, which signs in", async () => {
    const store = fresh();
    const pending = store.ensureSignedIn("host");
    await store.register({
      email: "new@example.com",
      password: "another long password",
      displayName: "Newt",
    });
    expect(await pending).toBe(true);
    expect(store.account).toMatchObject({ displayName: "Newt" });
    await expect(
      store.register({
        email: "new@example.com",
        password: "x".repeat(10),
        displayName: "Again",
      }),
    ).rejects.toMatchObject({ code: "email_taken" });
  });
});

describe("useAccountStore: account changes", () => {
  it("changes the display name", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    await store.setDisplayName("Alicia");
    expect(store.account?.displayName).toBe("Alicia");
    expect(api.setDisplayName).toHaveBeenCalledWith("Alicia");
  });

  it("sets and clears the pronouns (#307)", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    await store.setPronouns("they/them");
    expect(store.account?.pronouns).toBe("they/them");
    expect(api.setPronouns).toHaveBeenCalledWith("they/them");
    await store.setPronouns("");
    expect(store.account?.pronouns).toBe("");
  });

  it("opens the account window on a field (#307)", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    store.openAccount({ focus: "pronouns" });
    expect(store.signInReason).toBe("account");
    expect(store.accountFocus).toBe("pronouns");
    store.closeAccount();
    store.openAccount();
    expect(store.accountFocus).toBeNull();
  });

  it("changes the password", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    await expect(
      store.changePassword({ currentPassword: "nope", newPassword: "x" }),
    ).rejects.toMatchObject({ status: 403 });
    await store.changePassword({
      currentPassword: "a long password",
      newPassword: "a new long password",
    });
  });

  it("signing out leaves a live game with signed_out", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    live.mode = "remote";
    await store.logout();
    expect(api.logout).toHaveBeenCalled();
    expect(store.signedIn).toBe(false);
    expect(live.leave).toHaveBeenCalledWith("signed_out");
  });

  it("deleting the account needs the password, then signs out of a live game", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    live.mode = "remote";
    await expect(store.deleteAccount("wrong")).rejects.toMatchObject({
      code: "invalid_credentials",
    });
    expect(store.signedIn).toBe(true);
    expect(live.leave).not.toHaveBeenCalled();

    await store.deleteAccount("a long password");
    expect(api.deleteAccount).toHaveBeenLastCalledWith("a long password");
    expect(store.signedIn).toBe(false);
    expect(live.leave).toHaveBeenCalledWith("account_deleted");
  });

  it("exports the account's data", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    expect(await store.exportData()).toMatchObject({ account: ALICE });
  });

  it("signing out in the offline grimoire leaves nothing", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    await store.logout();
    expect(live.leave).not.toHaveBeenCalled();
  });

  it("stillSignedIn checks the cookie again", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    expect(await store.stillSignedIn()).toBe(true);
    api.current = null; // signed out elsewhere (a password change)
    expect(await store.stillSignedIn()).toBe(false);
    // unreachable: keep trying
    api.failNext("me", new ApiError(0, "network", "offline"));
    expect(await store.stillSignedIn()).toBe(true);
  });
});

describe("resumeFromShareLink", () => {
  const session = (pending: { sessionId: string; role: string } | null) => ({
    pendingFromUrl: vi.fn(() => pending),
    resumeFromUrl: vi.fn(async () => {}),
    leave: vi.fn(async () => {}),
  });
  type FakeSession = ReturnType<typeof session>;
  const resume = (store: ReturnType<typeof fresh>, s: FakeSession) =>
    resumeFromShareLink(store, s as never);

  it("does nothing without a #session", async () => {
    const store = fresh();
    const s = session(null);
    await resume(store, s);
    expect(s.resumeFromUrl).not.toHaveBeenCalled();
    expect(store.signInReason).toBeNull();
  });

  it("joins at once when signed in", async () => {
    const store = fresh({ signedIn: ALICE });
    const s = session({ sessionId: "abc", role: "player" });
    await resume(store, s);
    expect(s.resumeFromUrl).toHaveBeenCalled();
  });

  it("asks a signed-out player to sign in, then joins", async () => {
    const store = fresh();
    const s = session({ sessionId: "abc", role: "player" });
    const done = resume(store, s);
    await vi.waitFor(() => expect(store.signInReason).toBe("join"));
    expect(s.resumeFromUrl).not.toHaveBeenCalled();
    await store.login({ email: ALICE.email, password: "a long password" });
    await done;
    expect(s.resumeFromUrl).toHaveBeenCalledOnce();
  });

  it("asks a returning host to sign in to host", async () => {
    const store = fresh();
    const s = session({ sessionId: "abc", role: "storyteller" });
    void resume(store, s);
    await vi.waitFor(() => expect(store.signInReason).toBe("host"));
  });

  it("stays in the offline grimoire if the form is closed", async () => {
    const store = fresh();
    const s = session({ sessionId: "abc", role: "player" });
    const done = resume(store, s);
    await vi.waitFor(() => expect(store.signInReason).toBe("join"));
    store.cancelSignIn();
    await done;
    expect(s.resumeFromUrl).not.toHaveBeenCalled();
  });

  it("says live games are unavailable on a server without accounts", async () => {
    const store = fresh({ unavailable: true });
    const s = session({ sessionId: "abc", role: "player" });
    await resume(store, s);
    expect(s.resumeFromUrl).not.toHaveBeenCalled();
    expect(s.leave).toHaveBeenCalledWith("accounts_unavailable");
  });
});

describe("createAccountApi", () => {
  function fetchReturning(
    status: number,
    body: unknown,
    headers: Record<string, string> = {},
  ) {
    return vi.fn<Fetch>(async () => ({
      status,
      ok: status >= 200 && status < 300,
      headers: { get: (name: string) => headers[name] ?? null },
      text: async () => (body === undefined ? "" : JSON.stringify(body)),
    }));
  }

  it("sends JSON to the same origin with the cookie", async () => {
    const fetch = fetchReturning(200, ALICE);
    const api = createAccountApi({ fetch });
    expect(await api.login({ email: ALICE.email, password: "pw" })).toEqual(
      ALICE,
    );
    expect(fetch).toHaveBeenCalledWith("/api/login", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email: ALICE.email, password: "pw" }),
    });
  });

  it("uploads an avatar as the request body, with an image Content-Type (#150)", async () => {
    const fetch = fetchReturning(200, ALICE);
    const api = createAccountApi({ fetch });
    const gif = new Blob([new Uint8Array([1])], { type: "image/gif" });
    await api.uploadAvatar(gif);
    expect(fetch).toHaveBeenLastCalledWith("/api/me/avatar", {
      method: "POST",
      credentials: "same-origin",
      headers: { "Content-Type": "image/gif" },
      body: gif,
    });
    // a file the browser can't type still gets an image type: the server
    // decides what it is by decoding it
    const unknown = new Blob([new Uint8Array([1])]);
    await api.uploadAvatar(unknown);
    expect(fetch.mock.lastCall?.[1]?.headers).toEqual({
      "Content-Type": "image/png",
    });
    await api.setBuiltinAvatar("fox");
    expect(fetch).toHaveBeenLastCalledWith("/api/me/avatar", {
      method: "PUT",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ builtin: "fox" }),
    });
    await api.removeAvatar();
    expect(fetch.mock.lastCall?.[1]).toMatchObject({
      method: "DELETE",
      body: "{}",
    });
  });

  it("exports with GET /api/me/export and deletes with DELETE /api/me", async () => {
    const data = { exportVersion: 1, account: ALICE, sessions: [], games: [] };
    const exportFetch = fetchReturning(200, data);
    expect(await createAccountApi({ fetch: exportFetch }).exportData()).toEqual(
      data,
    );
    expect(exportFetch).toHaveBeenCalledWith("/api/me/export", {
      method: "GET",
      credentials: "same-origin",
      headers: {},
      body: undefined,
    });

    const deleteFetch = fetchReturning(204, undefined);
    await createAccountApi({ fetch: deleteFetch }).deleteAccount("pw");
    expect(deleteFetch).toHaveBeenCalledWith("/api/me", {
      method: "DELETE",
      credentials: "same-origin",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ password: "pw" }),
    });
    await expect(
      createAccountApi({
        fetch: fetchReturning(403, { error: "invalid_credentials" }),
      }).deleteAccount("nope"),
    ).rejects.toMatchObject({ code: "invalid_credentials", status: 403 });
  });

  it("me() is null on 401, and throws other errors", async () => {
    expect(
      await createAccountApi({
        fetch: fetchReturning(401, { error: "not_logged_in" }),
      }).me(),
    ).toBeNull();
    await expect(
      createAccountApi({
        fetch: fetchReturning(503, { error: "accounts_unavailable" }),
      }).me(),
    ).rejects.toMatchObject({ code: "accounts_unavailable", status: 503 });
  });

  it("reads Retry-After and turns a failed fetch into a network error", async () => {
    const api = createAccountApi({
      fetch: fetchReturning(
        429,
        { error: "too_many_attempts", message: "Too many" },
        { "Retry-After": "90" },
      ),
    });
    await expect(
      api.login({ email: "a@b.c", password: "x" }),
    ).rejects.toMatchObject({ code: "too_many_attempts", retryAfter: 90 });
    const offline = createAccountApi({
      fetch: async () => {
        throw new TypeError("Failed to fetch");
      },
    });
    await expect(offline.logout()).rejects.toMatchObject({
      code: "network",
      status: 0,
    });
  });
});

describe("describeError", () => {
  const error = (
    code: string,
    message = "",
    retryAfter: number | null = null,
  ) => new ApiError(400, code, message, retryAfter);

  it("explains each API error in plain language", () => {
    expect(describeError(error("invalid_credentials"), "login")).toBe(
      "That email and password don't match an account.",
    );
    expect(describeError(error("invalid_credentials"), "password")).toBe(
      "Your current password is incorrect.",
    );
    expect(describeError(error("too_many_attempts", "", 90))).toBe(
      "Too many attempts. Try again in 2 minutes.",
    );
    expect(describeError(error("too_many_attempts", "", 30))).toBe(
      "Too many attempts. Try again in 30 seconds.",
    );
    expect(describeError(error("email_taken"))).toMatch(/already exists/);
    expect(describeError(error("accounts_unavailable"))).toMatch(
      /live games are off/,
    );
    expect(describeError(error("network"))).toMatch(/Couldn't reach/);
    expect(
      describeError(error("invalid_password", "This password is too common")),
    ).toBe("This password is too common.");
    expect(describeError(new Error("boom"))).toMatch(/Something went wrong/);
  });

  it("rounds waits up", () => {
    expect(waitText(1)).toBe("1 second");
    expect(waitText(0.2)).toBe("1 second");
    expect(waitText(60)).toBe("1 minute");
    expect(waitText(61)).toBe("2 minutes");
  });
});

describe("isServerDown", () => {
  const e = (status: number, code: string) => new ApiError(status, code, "x");
  it("counts no answer, idle, and proxy errors as down", () => {
    expect(isServerDown(e(0, "network"))).toBe(true);
    expect(isServerDown(e(503, "offline"))).toBe(true);
    expect(isServerDown(e(502, "http_502"))).toBe(true);
    expect(isServerDown(e(504, "http_504"))).toBe(true);
    expect(isServerDown(e(503, "http_503"))).toBe(true);
    expect(isServerDown(e(500, "http_500"))).toBe(true);
  });
  it("counts answers from a live server as up", () => {
    expect(isServerDown(e(503, "busy"))).toBe(false);
    expect(isServerDown(e(503, "accounts_unavailable"))).toBe(false);
    expect(isServerDown(e(500, "internal"))).toBe(false);
    expect(isServerDown(e(401, "not_logged_in"))).toBe(false);
    expect(isServerDown(e(429, "too_many_attempts"))).toBe(false);
    expect(isServerDown(new Error("x"))).toBe(false);
  });
  it("describes it", () => {
    expect(describeError(e(503, "offline"))).toContain("offline right now");
    expect(describeError(e(502, "http_502"))).toContain("offline right now");
  });
});

describe("useAccountStore: offline", () => {
  it("load sets offline when the server is down, clears it when it answers", async () => {
    const store = fresh({ offline: true });
    await store.load();
    expect(store).toMatchObject({ offline: true, signedIn: false });
    api.offline = false;
    await store.load();
    expect(store.offline).toBe(false);
  });

  it("keeps a signed-in account while the check fails", async () => {
    const store = fresh({ signedIn: ALICE });
    await store.load();
    api.offline = true;
    await store.load();
    expect(store).toMatchObject({ offline: true, signedIn: true });
  });

  it("stillSignedIn stays true while down, and tracks the flag", async () => {
    const store = fresh({ offline: true });
    expect(await store.stillSignedIn()).toBe(true);
    expect(store.offline).toBe(true);
    api.offline = false;
    expect(await store.stillSignedIn()).toBe(false); // 401: signed out
    expect(store.offline).toBe(false);
  });

  it("a 401 or busy answer is not offline", async () => {
    const store = fresh();
    api.failNext("me", new ApiError(503, "busy", "busy", 5));
    await store.load();
    expect(store.offline).toBe(false);
  });

  it("ensureSignedIn resolves false while still offline, opens the form after recovery", async () => {
    const store = fresh({ offline: true });
    await store.load();
    expect(await store.ensureSignedIn("host")).toBe(false);
    expect(store.signInReason).toBeNull();
    api.offline = false;
    const done = store.ensureSignedIn("host");
    await vi.waitFor(() => expect(store.signInReason).toBe("host"));
    expect(store.offline).toBe(false);
    store.cancelSignIn();
    expect(await done).toBe(false);
  });

  it("a share link leaves with server_offline", async () => {
    const store = fresh({ offline: true });
    const s = {
      pendingFromUrl: vi.fn(() => ({ sessionId: "abc", role: "player" })),
      resumeFromUrl: vi.fn(async () => {}),
      leave: vi.fn(async () => {}),
    };
    await resumeFromShareLink(store, s as never);
    expect(s.leave).toHaveBeenCalledWith("server_offline");
    expect(s.resumeFromUrl).not.toHaveBeenCalled();
    expect(store.signInReason).toBeNull();
  });
});
