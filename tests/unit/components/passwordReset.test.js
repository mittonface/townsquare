// Password resets by email in the app (#331): "Forgot password?" only when
// the server emails reset links, the request form, the reset link's token
// taken from the address bar, and the set-a-new-password form.
import { beforeEach, describe, expect, it } from "vitest";
import { flushPromises } from "@vue/test-utils";
import SignInForm from "@/components/SignInForm.vue";
import ResetPasswordForm from "@/components/ResetPasswordForm.vue";
import Landing from "@/components/Landing.vue";
import DialogPlugin, { reset, state as dialogs } from "@/utils/dialog";
import { takeResetToken, useAccountStore } from "@/stores/account";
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
    expect(api.passwordReset).toHaveBeenCalledTimes(1);
    expect(field(wrapper, "to-forgot").exists()).toBe(false);
  });

  it("asks for a link, and says the same whatever the email", async () => {
    const { wrapper } = mount(SignInForm, { passwordReset: true });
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
    const { wrapper } = mount(SignInForm, { passwordReset: true });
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

describe("the reset link", () => {
  it("takes the token from the hash and clears it from the address bar", () => {
    const { account } = mount(SignInForm);
    const replaced = [];
    const taken = takeResetToken(
      account,
      {
        hash: `#reset=${TOKEN}`,
        href: `https://play.example.com/#reset=${TOKEN}`,
      },
      (url) => replaced.push(url),
    );
    expect(taken).toBe(true);
    expect(account.resetToken).toBe(TOKEN);
    expect(replaced).toEqual(["https://play.example.com/"]);
  });

  it("leaves share links and anything else alone", () => {
    const { account } = mount(SignInForm);
    const replaced = [];
    for (const hash of ["#abc123", "#reset=short", "", `#reset=${TOKEN}x`]) {
      expect(
        takeResetToken(
          account,
          { hash, href: `https://play.example.com/${hash}` },
          (url) => replaced.push(url),
        ),
      ).toBe(false);
    }
    expect(replaced).toEqual([]);
    expect(account.resetToken).toBeNull();
  });
});

describe("ResetPasswordForm", () => {
  async function opened(options) {
    const mounted = mount(ResetPasswordForm, {
      passwordReset: true,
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
    const { wrapper, account } = mount(Landing, { passwordReset: true });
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
