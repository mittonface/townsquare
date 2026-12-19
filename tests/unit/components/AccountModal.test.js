import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { flushPromises } from "@vue/test-utils";
import AccountModal from "@/components/modals/AccountModal.vue";
import DialogPlugin, { reset, settle, state as dialogs } from "@/utils/dialog";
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

  it("sets, changes and clears pronouns (#307)", async () => {
    const { wrapper, account } = await openSettings();
    expect(field(wrapper, "pronouns").element.value).toBe("");
    expect(field(wrapper, "pronouns").attributes("maxlength")).toBe("40");
    await fill(wrapper, { pronouns: " they/them " });
    await field(wrapper, "pronouns-form").trigger("submit");
    await flushPromises();
    expect(api.setPronouns).toHaveBeenCalledWith(" they/them ");
    expect(account.account.pronouns).toBe("they/them");
    expect(field(wrapper, "pronouns").element.value).toBe("they/them");
    expect(toasts()).toContain("Pronouns saved");
    // the display name is untouched
    expect(account.account.displayName).toBe("Alice");
    await fill(wrapper, { pronouns: "" });
    await field(wrapper, "pronouns-form").trigger("submit");
    await flushPromises();
    expect(account.account.pronouns).toBe("");
    expect(toasts()).toContain("Pronouns removed");
  });

  it("explains refused pronouns in the server's words (#307)", async () => {
    const { wrapper, account } = await openSettings();
    api.failNext(
      "setPronouns",
      new ApiError(
        400,
        "invalid_pronouns",
        "Pronouns must be at most 40 characters",
      ),
    );
    await fill(wrapper, { pronouns: "she/her" });
    await field(wrapper, "pronouns-form").trigger("submit");
    await flushPromises();
    expect(field(wrapper, "account-error").text()).toBe(
      "Pronouns must be at most 40 characters.",
    );
    expect(account.account.pronouns).toBe("");
  });

  it("focuses the pronouns when opened for them (#307: the seat menu)", async () => {
    const focus = vi.spyOn(HTMLElement.prototype, "focus");
    try {
      const { wrapper, account } = mountModal({ signedIn: true });
      account.openAccount({ focus: "pronouns" });
      await flushPromises();
      const input = field(wrapper, "pronouns").element;
      expect(focus.mock.contexts).toContain(input);
      // opened plainly, it doesn't
      account.closeAccount();
      await flushPromises();
      focus.mockClear();
      account.openAccount();
      await flushPromises();
      expect(focus.mock.contexts).not.toContain(
        field(wrapper, "pronouns").element,
      );
    } finally {
      focus.mockRestore();
    }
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

describe("AccountModal: avatar (#150)", () => {
  async function openSettings() {
    const mounted = mountModal({ signedIn: true });
    mounted.account.openAccount();
    await flushPromises();
    return mounted;
  }

  /** Pick `file` in the hidden file input. */
  async function pick(wrapper, file) {
    const input = field(wrapper, "avatar-file");
    Object.defineProperty(input.element, "files", {
      value: [file],
      configurable: true,
    });
    await input.trigger("change");
    await flushPromises();
  }

  const preview = (wrapper) => field(wrapper, "avatar-preview");

  it("shows the default, their initial, until an avatar is set", async () => {
    const { wrapper } = await openSettings();
    expect(preview(wrapper).find('[data-test="avatar-default"]').text()).toBe(
      "A",
    );
    expect(field(wrapper, "remove-avatar").exists()).toBe(false);
  });

  it("offers every built-in and picks one, marking it chosen", async () => {
    const { wrapper, account } = await openSettings();
    const buttons = wrapper.findAll(".builtin");
    expect(buttons.length).toBeGreaterThanOrEqual(6);
    for (const b of buttons) {
      expect(b.find("img").attributes("src")).toMatch(
        /^\/static\/avatars\/[a-z-]+\.svg$/,
      );
    }
    await field(wrapper, "builtin-owl").trigger("click");
    await flushPromises();
    expect(api.setBuiltinAvatar).toHaveBeenCalledWith("owl");
    expect(account.account.avatar).toMatchObject({
      kind: "builtin",
      id: "owl",
    });
    expect(field(wrapper, "builtin-owl").attributes("aria-pressed")).toBe(
      "true",
    );
    expect(field(wrapper, "builtin-fox").attributes("aria-pressed")).toBe(
      "false",
    );
    expect(preview(wrapper).find("img").attributes("src")).toBe(
      "/static/avatars/owl.svg",
    );
    expect(toasts()).toContain("Avatar saved");
  });

  it("uploads a picked image, previewing its first frame for reduced motion", async () => {
    const { wrapper, account } = await openSettings();
    expect(field(wrapper, "avatar-file").attributes("accept")).toBe(
      "image/png,image/jpeg,image/gif,image/webp",
    );
    const file = new File([new Uint8Array([1, 2, 3])], "me.gif", {
      type: "image/gif",
    });
    await pick(wrapper, file);
    expect(api.uploadAvatar).toHaveBeenCalledWith(file);
    const { src, still } = account.account.avatar;
    const picture = preview(wrapper).find("picture");
    expect(picture.find("img").attributes("src")).toBe(src);
    const source = picture.find("source");
    expect(source.attributes("media")).toBe("(prefers-reduced-motion: reduce)");
    expect(source.attributes("srcset")).toBe(still);
    expect(toasts()).toContain("Avatar saved");
  });

  it("refuses a file over 2 MB without uploading it", async () => {
    const { wrapper } = await openSettings();
    const big = new File([new Uint8Array(2 * 1024 * 1024 + 1)], "big.png", {
      type: "image/png",
    });
    await pick(wrapper, big);
    expect(api.uploadAvatar).not.toHaveBeenCalled();
    expect(field(wrapper, "account-error").text()).toBe(
      "Images must be 2 MB or smaller.",
    );
  });

  it("explains a refused image in the server's words", async () => {
    const { wrapper } = await openSettings();
    api.failNext(
      "uploadAvatar",
      new ApiError(
        400,
        "too_many_frames",
        "Animations may have at most 120 frames",
      ),
    );
    await pick(wrapper, new File([new Uint8Array([1])], "a.gif"));
    expect(field(wrapper, "account-error").text()).toBe(
      "Animations may have at most 120 frames.",
    );
  });

  it("removes the avatar", async () => {
    const { wrapper, account } = await openSettings();
    await field(wrapper, "builtin-cat").trigger("click");
    await flushPromises();
    await field(wrapper, "remove-avatar").trigger("click");
    await flushPromises();
    expect(api.removeAvatar).toHaveBeenCalled();
    expect(account.account.avatar).toBeNull();
    expect(preview(wrapper).find('[data-test="avatar-default"]').exists()).toBe(
      true,
    );
    expect(toasts()).toContain("Avatar removed");
  });
});

describe("AccountModal: your data", () => {
  async function openSettings() {
    const mounted = mountModal({ signedIn: true });
    mounted.account.openAccount();
    await flushPromises();
    return mounted;
  }

  describe("Download my data", () => {
    let saved;
    beforeEach(() => {
      saved = [];
      URL.createObjectURL = vi.fn((blob) => {
        saved.push(blob);
        return "blob:export";
      });
      URL.revokeObjectURL = vi.fn();
    });
    afterEach(() => {
      vi.restoreAllMocks();
      delete URL.createObjectURL;
      delete URL.revokeObjectURL;
    });

    it("saves the export as a JSON file", async () => {
      const clicked = [];
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        function () {
          clicked.push({ href: this.href, download: this.download });
        },
      );
      const { wrapper } = await openSettings();
      await field(wrapper, "download-data").trigger("click");
      await flushPromises();
      expect(api.exportData).toHaveBeenCalled();
      expect(clicked).toEqual([
        { href: "blob:export", download: "townsquare-account-data.json" },
      ]);
      expect(saved).toHaveLength(1);
      expect(saved[0].type).toBe("application/json");
      expect(JSON.parse(await saved[0].text())).toMatchObject({
        account: ALICE,
        games: [],
      });
      expect(toasts()).toContain("Your data was downloaded.");
      // the link is gone again
      expect(document.querySelector("a[download]")).toBeNull();
    });

    it("explains a failure and saves nothing", async () => {
      vi.spyOn(HTMLAnchorElement.prototype, "click").mockImplementation(
        () => {},
      );
      const { wrapper } = await openSettings();
      api.failNext("exportData", new ApiError(0, "network", "offline"));
      await field(wrapper, "download-data").trigger("click");
      await flushPromises();
      expect(field(wrapper, "account-error").text()).toMatch(
        /Couldn't reach the server/,
      );
      expect(saved).toEqual([]);
    });
  });

  describe("Delete account", () => {
    /** Click "Delete account"; resolves to the in-app dialog it opened. */
    async function startDeleting(wrapper) {
      await field(wrapper, "delete-account").trigger("click");
      await flushPromises();
      expect(dialogs.queue).toHaveLength(1);
      return dialogs.queue[0];
    }

    it("asks for the email and password in the in-app dialog", async () => {
      const { wrapper } = await openSettings();
      const dialog = await startDeleting(wrapper);
      expect(dialog.type).toBe("form");
      expect(dialog.message).toMatch(/can't be undone/);
      expect(dialog.danger).toBe(true);
      expect(dialog.fields).toEqual([
        expect.objectContaining({
          name: "email",
          type: "email",
          expect: ALICE.email,
        }),
        expect.objectContaining({ name: "password", type: "password" }),
      ]);
      settle(null);
    });

    it("does nothing when cancelled", async () => {
      const { wrapper, account } = await openSettings();
      await startDeleting(wrapper);
      settle(null);
      await flushPromises();
      expect(api.deleteAccount).not.toHaveBeenCalled();
      expect(account.signedIn).toBe(true);
    });

    it("refuses a wrong password, keeping the account", async () => {
      const { wrapper, account } = await openSettings();
      await startDeleting(wrapper);
      settle({ email: ALICE.email, password: "not my password" });
      await flushPromises();
      expect(api.deleteAccount).toHaveBeenCalledWith("not my password");
      expect(field(wrapper, "account-error").text()).toBe(
        "That password is incorrect, so your account was not deleted.",
      );
      expect(account.signedIn).toBe(true);
      expect(wrapper.find('[data-test="account"]').exists()).toBe(true);
    });

    it("deletes the account, signs out and says so", async () => {
      const { wrapper, account } = await openSettings();
      await startDeleting(wrapper);
      settle({ email: ALICE.email, password: "a long password" });
      await flushPromises();
      expect(api.deleteAccount).toHaveBeenCalledWith("a long password");
      expect(account.signedIn).toBe(false);
      expect(wrapper.find('[data-test="account"]').exists()).toBe(false);
      expect(toasts()).toContain(
        "Your account was deleted. You're signed out.",
      );
    });
  });
});

describe("AccountModal: server offline", () => {
  it("shows the offline notice instead of the form", async () => {
    const { wrapper, account } = mountModal();
    api.offline = true;
    void account.ensureSignedIn("host");
    await flushPromises();
    await account.load();
    account.openAccount();
    await flushPromises();
    expect(account.offline).toBe(true);
    expect(field(wrapper, "offline").text()).toContain("offline right now");
    expect(field(wrapper, "sign-in-form").exists()).toBe(false);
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
