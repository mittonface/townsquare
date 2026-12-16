import { beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import AccountModal from "@/components/modals/AccountModal.vue";
import DialogPlugin, { reset, state as dialogs } from "@/utils/dialog";
import { ApiError } from "@/account/api";
import { useAccountStore } from "@/stores/account";
import { mountWithGame } from "../../helpers/game.ts";
import { ALICE, fakeAccountApi, signIn } from "../../helpers/account.ts";

let api;
beforeEach(() => reset());

function mountModal({ signedIn = false, unavailable = false } = {}) {
  api = fakeAccountApi({ signedIn: signedIn ? ALICE : null, unavailable });
  const { wrapper } = mountWithGame(AccountModal, {
    mount: { global: { plugins: [DialogPlugin] } },
  });
  const account = useAccountStore();
  if (signedIn) signIn();
  return { wrapper, account };
}

const field = (wrapper, name) => wrapper.find(`[data-test="${name}"]`);
const toasts = () => dialogs.toasts.map((t) => t.message);

async function fill(wrapper, values) {
  for (const [name, value] of Object.entries(values)) {
    await field(wrapper, name).setValue(value);
  }
}

describe("AccountModal: signing in", () => {
  it("is closed until something asks to sign in, and says why", async () => {
    const { wrapper, account } = mountModal();
    expect(wrapper.find('[data-test="account"]').exists()).toBe(false);
    void account.ensureSignedIn("join");
    await flushPromises();
    expect(field(wrapper, "account-reason").text()).toContain(
      "Sign in to join the live game",
    );
  });

  it("signs in and continues what asked for it", async () => {
    const { wrapper, account } = mountModal();
    const pending = account.ensureSignedIn("host");
    await flushPromises();
    await fill(wrapper, { email: ALICE.email, password: "a long password" });
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(await pending).toBe(true);
    expect(api.login).toHaveBeenCalledWith({
      email: ALICE.email,
      password: "a long password",
    });
    expect(wrapper.find('[data-test="account"]').exists()).toBe(false);
    expect(toasts()).toContain("Signed in as Alice");
  });

  it("explains wrong credentials and throttling in plain language", async () => {
    const { wrapper, account } = mountModal();
    void account.ensureSignedIn("join");
    await flushPromises();
    await fill(wrapper, { email: ALICE.email, password: "not it" });
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "That email and password don't match an account.",
    );

    api.failNext(
      "login",
      new ApiError(429, "too_many_attempts", "Too many", 120),
    );
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "Too many attempts. Try again in 2 minutes.",
    );
    expect(account.signedIn).toBe(false);
  });

  it("registers with email, password and display name", async () => {
    const { wrapper, account } = mountModal();
    const pending = account.ensureSignedIn("join");
    await flushPromises();
    await field(wrapper, "to-register").trigger("click");
    await fill(wrapper, {
      email: ALICE.email,
      password: "a long password",
      "display-name": "Al",
    });
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "An account with this email already exists. Sign in instead.",
    );

    await fill(wrapper, { email: "pat@example.com" });
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(await pending).toBe(true);
    expect(account.account).toMatchObject({
      email: "pat@example.com",
      displayName: "Al",
    });
  });

  it("closing it cancels", async () => {
    const { wrapper, account } = mountModal();
    const pending = account.ensureSignedIn("join");
    await flushPromises();
    await wrapper.find(".modal-backdrop").trigger("click");
    expect(await pending).toBe(false);
  });

  it("keeps typing out of the app's keyboard shortcuts", async () => {
    const { wrapper, account } = mountModal();
    void account.ensureSignedIn("join");
    await flushPromises();
    const outer = vi.fn();
    wrapper.element.parentElement?.addEventListener("keyup", outer);
    await field(wrapper, "email").trigger("keyup", { key: "h" });
    expect(outer).not.toHaveBeenCalled();
  });
});

describe("AccountModal: settings", () => {
  async function openSettings() {
    const mounted = mountModal({ signedIn: true });
    mounted.account.openAccount();
    await flushPromises();
    return mounted;
  }

  it("changes the display name", async () => {
    const { wrapper, account } = await openSettings();
    expect(field(wrapper, "display-name").element.value).toBe("Alice");
    await fill(wrapper, { "display-name": "Alicia" });
    await field(wrapper, "name-form").trigger("submit");
    await flushPromises();
    expect(account.account.displayName).toBe("Alicia");
    expect(toasts()).toContain("Display name saved");
  });

  it("changes the password, explaining a wrong current one", async () => {
    const { wrapper } = await openSettings();
    await fill(wrapper, {
      "current-password": "wrong",
      "new-password": "a brand new password",
    });
    await field(wrapper, "password-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "Your current password is incorrect.",
    );
    await fill(wrapper, { "current-password": "a long password" });
    await field(wrapper, "password-form").trigger("submit");
    await flushPromises();
    expect(toasts()).toContain(
      "Password changed. Your other devices were signed out.",
    );
    expect(field(wrapper, "current-password").element.value).toBe("");
  });

  it("signs out", async () => {
    const { wrapper, account } = await openSettings();
    await field(wrapper, "sign-out").trigger("click");
    await flushPromises();
    expect(account.signedIn).toBe(false);
    expect(api.logout).toHaveBeenCalled();
    expect(wrapper.find('[data-test="account"]').exists()).toBe(false);
    expect(toasts()).toContain("Signed out");
  });
});

describe("AccountModal: no accounts on the server", () => {
  it("says live games are unavailable when the server answers 503", async () => {
    const { wrapper, account } = mountModal();
    void account.ensureSignedIn("host");
    await flushPromises();
    api.failNext(
      "login",
      new ApiError(503, "accounts_unavailable", "Accounts unavailable"),
    );
    await fill(wrapper, { email: ALICE.email, password: "a long password" });
    await field(wrapper, "sign-in-form").trigger("submit");
    await flushPromises();
    expect(account.available).toBe(false);
    expect(wrapper.text()).toContain("Live games aren't available");
    expect(field(wrapper, "sign-in-form").exists()).toBe(false);
  });
});
