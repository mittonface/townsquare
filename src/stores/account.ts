/**
 * The signed-in account (ADR 0002). Loaded from GET /api/me when the app
 * starts. Hosting or joining a live game needs an account: `ensureSignedIn()`
 * asks the person to sign in (or register) first. The offline grimoire never
 * needs one and works whatever this store says.
 */
import { defineStore } from "pinia";
import { computed, ref, shallowRef, watch } from "vue";
import {
  ApiError,
  createAccountApi,
  isServerDown,
  type Account,
  type AccountApi,
} from "../account/api.ts";
import { useSession } from "../game/session.ts";

/** Why the sign-in form is showing: what happens once signed in. */
export type SignInReason = "host" | "join" | "account";

interface SignInRequest {
  reason: SignInReason;
  /** The landing page shows the form on the page, so no window opens. */
  inline: boolean;
  resolve: (signedIn: boolean) => void;
}

let api: AccountApi = createAccountApi();

/** Use another API (tests). Affects stores created afterwards too. */
export function setAccountApi(next: AccountApi) {
  api = next;
}

export const useAccountStore = defineStore("account", () => {
  const account = ref<Account | null>(null);
  /** False until the first GET /api/me has answered (or failed). */
  const loaded = ref(false);
  /**
   * False when the server has no accounts database: live games are
   * unavailable there (503 accounts_unavailable).
   */
  const available = ref(true);
  /**
   * True while the game server is switched off or unreachable (the last
   * GET /api/me found it down). The offline grimoire is unaffected.
   */
  const offline = ref(false);
  /**
   * Whether the server emails password-reset links (#331): the sign-in
   * form's "Forgot password?" shows only then. Asked once, by
   * checkPasswordReset().
   */
  const passwordResetEnabled = ref(false);
  let passwordResetAsked: Promise<boolean> | null = null;
  /**
   * The token of the reset link the page was opened with (`#reset=...`),
   * until a new password is set with it: the landing page shows the
   * set-a-new-password form meanwhile.
   */
  const resetToken = ref<string | null>(null);
  /** The pending sign-in, while the form is open. */
  const request = shallowRef<SignInRequest | null>(null);

  const signedIn = computed(() => account.value !== null);
  /**
   * The field the account window should focus when it opens (#307: the
   * seat menu's Change Pronouns opens it on the pronouns), or null.
   */
  const accountFocus = ref<"pronouns" | null>(null);

  /**
   * Whether this account may host sandbox games with bots (#248): asked
   * whenever the signed-in account changes. The server checks again.
   */
  const sandboxAllowed = ref(false);
  watch(
    () => account.value?.id ?? null,
    async (id) => {
      sandboxAllowed.value = false;
      if (!id || !api.sandbox) return;
      try {
        const { allowed } = await api.sandbox();
        if (account.value?.id === id) sandboxAllowed.value = allowed === true;
      } catch {
        // not allowed, as far as we know
      }
    },
  );

  function noteUnavailable(error: unknown) {
    if (error instanceof ApiError && error.code === "accounts_unavailable") {
      available.value = false;
    }
  }

  /** GET /api/me. Never throws: a failure leaves us signed out. */
  async function load(): Promise<Account | null> {
    try {
      account.value = await api.me();
      available.value = true;
      offline.value = false;
    } catch (error) {
      noteUnavailable(error);
      offline.value = isServerDown(error);
      if (!offline.value) {
        account.value = null;
      }
    } finally {
      loaded.value = true;
    }
    return account.value;
  }

  /**
   * Whether the session cookie still works, for a live game whose socket
   * was refused (the server answers 401 to a signed-out upgrade). A network
   * failure counts as signed in, so the game keeps retrying.
   */
  async function stillSignedIn(): Promise<boolean> {
    try {
      account.value = await api.me();
      offline.value = false;
    } catch (error) {
      noteUnavailable(error);
      offline.value = isServerDown(error);
      // the server down or busy: keep retrying the game
      return available.value;
    }
    return account.value !== null;
  }

  function finish(signedInNow: boolean) {
    const pending = request.value;
    request.value = null;
    pending?.resolve(signedInNow);
  }

  /**
   * Resolve true once signed in: at once if already, else after the person
   * signs in or registers in the form (false if they close it). False
   * straight away when the server has no accounts.
   */
  function ensureSignedIn(
    reason: SignInReason = "account",
    inline = false,
  ): Promise<boolean> {
    if (account.value) return Promise.resolve(true);
    if (!available.value) return Promise.resolve(false);
    if (offline.value) {
      // re-check once: it may be back up
      return load().then(() =>
        offline.value ? false : openForm(reason, inline),
      );
    }
    return openForm(reason, inline);
  }

  function openForm(reason: SignInReason, inline: boolean): Promise<boolean> {
    if (account.value) return Promise.resolve(true);
    if (!available.value) return Promise.resolve(false);
    // a second request replaces the first, which counts as cancelled
    finish(false);
    return new Promise((resolve) => {
      request.value = { reason, inline, resolve };
    });
  }

  /** Close the sign-in form without signing in. */
  function cancelSignIn() {
    finish(false);
  }

  /**
   * Open the form for signing in or the account settings (menu); `focus`
   * names a field of the account settings to focus.
   */
  function openAccount(options: { focus?: "pronouns" } = {}) {
    accountFocus.value = options.focus ?? null;
    if (account.value) {
      request.value = { reason: "account", inline: false, resolve: () => {} };
    } else {
      void ensureSignedIn("account");
    }
  }

  async function register(input: {
    email: string;
    password: string;
    displayName: string;
  }) {
    try {
      account.value = await api.register(input);
    } catch (error) {
      noteUnavailable(error);
      throw error;
    }
    finish(true);
    return account.value;
  }

  async function login(input: { email: string; password: string }) {
    try {
      account.value = await api.login(input);
    } catch (error) {
      noteUnavailable(error);
      throw error;
    }
    finish(true);
    return account.value;
  }

  /**
   * Sign out: the server ends this auth session (and closes its sockets), and
   * a live game goes back to the offline grimoire with "signed_out".
   */
  async function logout() {
    try {
      await api.logout();
    } finally {
      account.value = null;
      const session = useSession();
      if (session.state.value.mode === "remote") {
        await session.leave("signed_out");
      }
    }
  }

  /** Change the display name; everyone in your live games sees it. */
  async function setDisplayName(displayName: string) {
    account.value = await api.setDisplayName(displayName);
    return account.value;
  }

  /** Set your pronouns (#307; "" clears them); your live games see them at once. */
  async function setPronouns(pronouns: string) {
    account.value = await api.setPronouns(pronouns);
    return account.value;
  }

  /** Upload an avatar (#150); everyone in your live games sees it at once. */
  async function uploadAvatar(image: Blob) {
    account.value = await api.uploadAvatar(image);
    return account.value;
  }

  /** Use a built-in avatar. */
  async function setBuiltinAvatar(id: string) {
    account.value = await api.setBuiltinAvatar(id);
    return account.value;
  }

  /** Remove the avatar: back to the default. */
  async function removeAvatar() {
    account.value = await api.removeAvatar();
    return account.value;
  }

  /** Change the password; your other devices are signed out. */
  async function changePassword(input: {
    currentPassword: string;
    newPassword: string;
  }) {
    await api.changePassword(input);
  }

  /** Everything the server holds about the account, for "Download my data". */
  async function exportData(): Promise<unknown> {
    return api.exportData();
  }

  /**
   * Delete the account (needs the current password). The server signs every
   * device out and removes the member from its live games; this browser goes
   * back to the offline grimoire with "account_deleted".
   */
  async function deleteAccount(password: string) {
    await api.deleteAccount(password);
    account.value = null;
    const session = useSession();
    if (session.state.value.mode === "remote") {
      await session.leave("account_deleted");
    }
  }

  /** Ask the server, once, whether it emails reset links. Never throws. */
  function checkPasswordReset(): Promise<boolean> {
    passwordResetAsked ??= (async () => {
      try {
        passwordResetEnabled.value =
          (await api.passwordReset?.())?.enabled === true;
      } catch {
        // a 404 (no SMTP settings), or no answer: no link
        passwordResetEnabled.value = false;
        passwordResetAsked = null;
      }
      return passwordResetEnabled.value;
    })();
    return passwordResetAsked;
  }

  /** Email a reset link to `email`, if an account has it. */
  async function requestPasswordReset(email: string) {
    if (!api.requestPasswordReset) throw new ApiError(404, "not_found", "");
    await api.requestPasswordReset(email);
  }

  /**
   * Set a new password with the page's reset link. The server signs the
   * account out everywhere, this browser included, so the person signs in
   * again with it.
   */
  async function confirmPasswordReset(password: string) {
    const token = resetToken.value;
    if (!token || !api.confirmPasswordReset) {
      throw new ApiError(400, "invalid_reset_token", "");
    }
    await api.confirmPasswordReset({ token, password });
    resetToken.value = null;
    await load();
  }

  return {
    account,
    loaded,
    available,
    offline,
    signedIn,
    sandboxAllowed,
    passwordResetEnabled,
    resetToken,
    checkPasswordReset,
    requestPasswordReset,
    confirmPasswordReset,
    /** Why the form is open, or null when it is closed. */
    signInReason: computed(() => request.value?.reason ?? null),
    /** The open form is the landing page's own, not a window. */
    signInInline: computed(() => request.value?.inline ?? false),
    load,
    stillSignedIn,
    ensureSignedIn,
    cancelSignIn,
    openAccount,
    accountFocus,
    closeAccount: () => finish(account.value !== null),
    register,
    login,
    logout,
    setDisplayName,
    setPronouns,
    uploadAvatar,
    setBuiltinAvatar,
    removeAvatar,
    changePassword,
    exportData,
    deleteAccount,
  };
});

export type AccountStore = ReturnType<typeof useAccountStore>;

/** A reset link's hash: `#reset=` and the 43-character token. */
const RESET_HASH = /^#reset=([A-Za-z0-9_-]{43})$/;

/**
 * On load: take the token of a password-reset link (`#reset=<token>`, #331)
 * into the store, and drop it from the address bar and history straight
 * away. The token is in the #fragment so browsers never send it to a server
 * or in a Referer. Returns whether there was one.
 */
export function takeResetToken(
  store: AccountStore,
  location: { hash: string; href: string } = window.location,
  replace: (url: string) => void = (url) =>
    window.history.replaceState(window.history.state, "", url),
): boolean {
  const match = RESET_HASH.exec(location.hash);
  if (!match) return false;
  store.resetToken = match[1];
  replace(location.href.split("#")[0]);
  return true;
}

/**
 * On load: join the session in the page's `#<session>` share link, signing
 * in first if needed. Nothing happens without a link; a link on a server
 * without accounts or while it is offline stays on the landing page.
 */
export async function resumeFromShareLink(
  store: AccountStore,
  session = useSession(),
): Promise<void> {
  const pending = session.pendingFromUrl();
  if (!pending) return;
  if (!store.loaded) await store.load();
  if (!store.available) {
    await session.leave("accounts_unavailable");
    return;
  }
  if (store.offline) {
    await session.leave("server_offline");
    return;
  }
  const reason = pending.role === "storyteller" ? "host" : "join";
  // the landing page shows the form, so it needn't open a window over it
  if (!(await store.ensureSignedIn(reason, true))) return;
  await session.resumeFromUrl();
}
