// Password resets by email in the app (#331): "Forgot password?" only when
// the server emails reset links, the request form, the reset link's token
// taken from the address bar, and the set-a-new-password form.
import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import SignInForm from "@/components/SignInForm.vue";
import ResetPasswordForm from "@/components/ResetPasswordForm.vue";
import Landing from "@/components/Landing.vue";
import DialogPlugin, { reset, state as dialogs } from "@/utils/dialog";
import { takeEmailLink, useAccountStore } from "@/stores/account";
import VerifyEmailNudge from "@/components/VerifyEmailNudge.vue";
import { mountWithGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";

const TOKEN = "A".repeat(20) + "b_-" + "9".repeat(20);

let api;
beforeEach(() => reset());

function mount(component, options = {}) {
  api = fakeAccountApi(options);
  const { wrapper } = mountWithGame(component, {
    mount: { global: { plugins: [DialogPlugin] } },
  });
  return { wrapper, account: useAccountStore() };
}

const field = (wrapper, name) => wrapper.find(`[data-test="${name}"]`);
const toasts = () => dialogs.toasts.map((t) => t.message);

describe("SignInForm: forgot password", () => {
  it("has no Forgot password? link when the server sends no email", async () => {
    const { wrapper } = mount(SignInForm);
    await flushPromises();
    expect(api.email).toHaveBeenCalledTimes(1);
    expect(field(wrapper, "to-forgot").exists()).toBe(false);
  });

  it("asks for a link, and says the same whatever the email", async () => {
    const { wrapper } = mount(SignInForm, { email: true });
    await flushPromises();
    await field(wrapper, "email").setValue(` ${ALICE.email} `);
    await field(wrapper, "to-forgot").trigger("click");
    expect(wrapper.find("h3").text()).toBe("Reset your password");
    // the email typed so far is kept
    expect(field(wrapper, "email").element.value).toBe(ALICE.email);
    await field(wrapper, "forgot-form").trigger("submit");
    await flushPromises();
    expect(api.requestPasswordReset).toHaveBeenCalledWith(ALICE.email);
    expect(api.resetTokens).toHaveLength(1);
    const sent = field(wrapper, "reset-sent").text();
    expect(sent).toMatch(/If an account has that email/);

    // an unknown email reads exactly the same
    await field(wrapper, "to-sign-in").trigger("click");
    await field(wrapper, "to-forgot").trigger("click");
    await field(wrapper, "email").setValue("nobody@example.com");
    await field(wrapper, "forgot-form").trigger("submit");
    await flushPromises();
    expect(api.resetTokens).toHaveLength(1);
    expect(field(wrapper, "reset-sent").text()).toBe(sent);

    // and back
    await field(wrapper, "to-sign-in").trigger("click");
    expect(field(wrapper, "sign-in-form").exists()).toBe(true);
  });

  it("explains throttling", async () => {
    const { wrapper } = mount(SignInForm, { email: true });
    await flushPromises();
    await field(wrapper, "to-forgot").trigger("click");
    await field(wrapper, "email").setValue(ALICE.email);
    const { ApiError } = await import("@/account/api");
    api.failNext(
      "requestPasswordReset",
      new ApiError(429, "too_many_attempts", "Too many", 1200),
    );
    await field(wrapper, "forgot-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "Too many attempts. Try again in 20 minutes.",
    );
  });
});

describe("emailed links", () => {
  const at = (hash) => ({
    hash,
    href: `https://play.example.com/${hash}`,
  });

  it("takes a reset token from the hash and clears it from the address bar", async () => {
    const { account } = mount(SignInForm);
    const replaced = [];
    const taken = takeEmailLink(account, {
      location: at(`#reset=${TOKEN}`),
      replace: (url) => replaced.push(url),
    });
    expect(taken.kind).toBe("reset");
    expect(account.resetToken).toBe(TOKEN);
    expect(replaced).toEqual(["https://play.example.com/"]);
  });

  it("confirms a verification link at once, and says so", async () => {
    const { account } = mount(SignInForm, { email: true, signedIn: ALICE });
    signIn();
    await account.resendVerification();
    const token = api.verifyTokens.at(-1);
    const notes = [];
    const replaced = [];
    const open = () =>
      takeEmailLink(account, {
        location: at(`#verify=${token}`),
        replace: (url) => replaced.push(url),
        notify: (message, error) => notes.push({ message, error }),
      });
    const taken = open();
    expect(taken.kind).toBe("verify");
    await taken.done;
    expect(api.confirmVerification).toHaveBeenCalledWith(token);
    expect(account.account.verified).toBe(true);
    expect(replaced).toEqual(["https://play.example.com/"]);

    // a used link says why it failed
    await open().done;
    expect(notes).toEqual([
      { message: "Your email address is confirmed.", error: undefined },
      {
        message:
          "This confirmation link has expired or has already been used. You can send a new one from your account.",
        error: true,
      },
    ]);
  });

  it("leaves share links and anything else alone", () => {
    const { account } = mount(SignInForm);
    const replaced = [];
    for (const hash of [
      "#abc123",
      "#reset=short",
      "",
      `#reset=${TOKEN}x`,
      `#other=${TOKEN}`,
    ]) {
      expect(
        takeEmailLink(account, {
          location: at(hash),
          replace: (url) => replaced.push(url),
        }),
      ).toBeNull();
    }
    expect(replaced).toEqual([]);
    expect(account.resetToken).toBeNull();
  });
});

describe("VerifyEmailNudge", () => {
  beforeEach(() => localStorage.clear());

  it("shows nothing when the server sends no email", async () => {
    const { wrapper, account } = mount(VerifyEmailNudge);
    signIn();
    await account.checkEmail();
    await flushPromises();
    expect(field(wrapper, "verify-nudge").exists()).toBe(false);
  });

  it("asks an unverified account to verify, and mails a new link", async () => {
    const { wrapper, account } = mount(VerifyEmailNudge, {
      email: true,
      signedIn: ALICE,
    });
    signIn();
    await account.checkEmail();
    await flushPromises();
    expect(field(wrapper, "verify-nudge").text()).toContain(ALICE.email);
    await field(wrapper, "verify-resend").trigger("click");
    await flushPromises();
    expect(api.resendVerification).toHaveBeenCalledTimes(1);
    expect(field(wrapper, "verify-nudge").text()).toMatch(
      /Sent: open the link/,
    );
  });

  it("is gone once verified", async () => {
    const { wrapper, account } = mount(VerifyEmailNudge, { email: true });
    signIn({ ...ALICE, verified: true });
    await account.checkEmail();
    await flushPromises();
    expect(field(wrapper, "verify-nudge").exists()).toBe(false);
  });

  it("can be closed, and stays closed for that account in this browser", async () => {
    const { wrapper, account } = mount(VerifyEmailNudge, { email: true });
    signIn();
    await account.checkEmail();
    await flushPromises();
    await field(wrapper, "verify-dismiss").trigger("click");
    expect(field(wrapper, "verify-nudge").exists()).toBe(false);
    expect(
      localStorage.getItem(`townsquare.verifyNudgeDismissed.${ALICE.id}`),
    ).toBe("1");
  });

  it("can't be closed in the account window", async () => {
    api = fakeAccountApi({ email: true });
    const { wrapper } = mountWithGame(VerifyEmailNudge, {
      props: { dismissible: false },
      mount: { global: { plugins: [DialogPlugin] } },
    });
    const account = useAccountStore();
    signIn();
    account.dismissVerifyNudge();
    await account.checkEmail();
    await flushPromises();
    expect(field(wrapper, "verify-nudge").exists()).toBe(true);
    expect(field(wrapper, "verify-dismiss").exists()).toBe(false);
  });
});

describe("ResetPasswordForm", () => {
  async function opened(options) {
    const mounted = mount(ResetPasswordForm, {
      email: true,
      ...options,
    });
    await mounted.account.requestPasswordReset(ALICE.email);
    mounted.account.resetToken = api.resetTokens.at(-1);
    return mounted;
  }

  async function submit(wrapper, password, again = password) {
    await field(wrapper, "new-password").setValue(password);
    await field(wrapper, "new-password-again").setValue(again);
    await field(wrapper, "reset-form").trigger("submit");
    await flushPromises();
  }

  it("needs the password twice", async () => {
    const { wrapper } = await opened();
    await submit(wrapper, "a new password", "a new passwort");
    expect(field(wrapper, "reset-error").text()).toBe(
      "The two passwords don't match.",
    );
    expect(api.confirmPasswordReset).not.toHaveBeenCalled();
  });

  it("shows the server's password rule", async () => {
    const { wrapper, account } = await opened();
    await submit(wrapper, "short");
    expect(field(wrapper, "reset-error").text()).toBe(
      "Password must be at least 8 characters.",
    );
    expect(account.resetToken).not.toBeNull();
  });

  it("sets the password, then the person signs in with it", async () => {
    const { wrapper, account } = await opened({ signedIn: ALICE });
    signIn();
    const token = account.resetToken;
    await submit(wrapper, "a new password");
    expect(api.confirmPasswordReset).toHaveBeenCalledWith({
      token,
      password: "a new password",
    });
    expect(account.resetToken).toBeNull();
    // signed out everywhere, this browser included
    expect(account.signedIn).toBe(false);
    expect(toasts()).toContain(
      "Your password is changed. Sign in with the new one.",
    );
    await account.login({ email: ALICE.email, password: "a new password" });
    expect(account.signedIn).toBe(true);
  });

  it("explains a used or expired link", async () => {
    const { wrapper, account } = await opened();
    account.resetToken = "z".repeat(43);
    await submit(wrapper, "a new password");
    expect(field(wrapper, "reset-error").text()).toBe(
      "This reset link has expired or has already been used. Ask for a new one.",
    );
    await field(wrapper, "reset-cancel").trigger("click");
    expect(account.resetToken).toBeNull();
  });
});

describe("Landing", () => {
  it("shows the set-a-new-password form for a reset link, signed in or not", async () => {
    const { wrapper, account } = mount(Landing, { email: true });
    signIn();
    await flushPromises();
    expect(field(wrapper, "landing-signed-in").exists()).toBe(true);
    account.resetToken = TOKEN;
    await flushPromises();
    expect(field(wrapper, "reset-password").exists()).toBe(true);
    account.resetToken = null;
    await flushPromises();
    expect(field(wrapper, "reset-password").exists()).toBe(false);
  });
});
