import { describe, it, expect, vi, afterEach } from "vitest";
import { mount } from "@vue/test-utils";
import AppDialog from "@/components/AppDialog.vue";
import { dialog, state } from "@/utils/dialog";

let wrapper;

const mountDialog = () => {
  wrapper = mount(AppDialog, { attachTo: document.body });
  return wrapper;
};

afterEach(() => {
  wrapper?.unmount();
  wrapper = null;
});

const find = (name) => wrapper.find(`[data-test="dialog-${name}"]`);

/** Press and release a key on `target`, as a user would. */
const press = async (target, key) => {
  for (const type of ["keydown", "keyup"]) {
    target.dispatchEvent(new KeyboardEvent(type, { key, bubbles: true }));
  }
  await wrapper.vm.$nextTick();
};

/**
 * Open a dialog and wait for it to render. The answer promise is wrapped so
 * that awaiting this doesn't also wait for the dialog to be answered.
 */
const open = async (call) => {
  const answer = call();
  await wrapper.vm.$nextTick();
  await wrapper.vm.$nextTick();
  return { answer };
};

describe("AppDialog", () => {
  it("renders nothing until a dialog is opened", () => {
    mountDialog();
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false);
  });

  it("confirm resolves true on OK", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.confirm("Remove all players?"));
    expect(find("message").text()).toBe("Remove all players?");
    expect(document.activeElement).toBe(find("ok").element);
    await find("ok").trigger("click");
    await expect(answer).resolves.toBe(true);
    await wrapper.vm.$nextTick();
    expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false);
  });

  it("confirm resolves false on Cancel", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.confirm("Sure?"));
    await find("cancel").trigger("click");
    await expect(answer).resolves.toBe(false);
  });

  it("confirm resolves true on Enter", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.confirm("Sure?"));
    await press(find("ok").element, "Enter");
    await expect(answer).resolves.toBe(true);
  });

  it("prompt shows and returns the default value", async () => {
    mountDialog();
    const { answer } = await open(() =>
      dialog.prompt("Player name", "Player 3"),
    );
    const input = find("input");
    expect(input.element.value).toBe("Player 3");
    expect(document.activeElement).toBe(input.element);
    await find("ok").trigger("click");
    await expect(answer).resolves.toBe("Player 3");
  });

  it("prompt returns what was typed when Enter is pressed", async () => {
    mountDialog();
    const { answer } = await open(() =>
      dialog.prompt("Player name", "Player 3"),
    );
    await find("input").setValue("Alice");
    await press(find("input").element, "Enter");
    await expect(answer).resolves.toBe("Alice");
  });

  it("prompt resolves an empty string when OK is pressed on an empty input", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.prompt("Background URL"));
    await find("ok").trigger("click");
    await expect(answer).resolves.toBe("");
  });

  it("Escape cancels a prompt with null", async () => {
    mountDialog();
    const { answer } = await open(() =>
      dialog.prompt("Player name", "Player 3"),
    );
    await press(find("input").element, "Escape");
    await expect(answer).resolves.toBeNull();
  });

  it("Escape cancels a confirm with false", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.confirm("Sure?"));
    await press(find("ok").element, "Escape");
    await expect(answer).resolves.toBe(false);
  });

  it("ignores the release of a key that was pressed before it opened", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.confirm("Sure?"));
    find("ok").element.dispatchEvent(
      new KeyboardEvent("keyup", { key: "Enter", bubbles: true }),
    );
    await wrapper.vm.$nextTick();
    expect(state.queue).toHaveLength(1);
    await find("cancel").trigger("click");
    await expect(answer).resolves.toBe(false);
  });

  it("keeps keyboard shortcuts from reaching the app while open", async () => {
    mountDialog();
    const shortcut = vi.fn();
    document.body.addEventListener("keyup", shortcut);
    const { answer } = await open(() => dialog.prompt("Player name"));
    await press(find("input").element, "a");
    expect(shortcut).not.toHaveBeenCalled();
    await find("cancel").trigger("click");
    await answer;
    await wrapper.vm.$nextTick();
    document.body.dispatchEvent(
      new KeyboardEvent("keyup", { key: "a", bubbles: true }),
    );
    expect(shortcut).toHaveBeenCalledTimes(1);
    document.body.removeEventListener("keyup", shortcut);
  });

  it("alert has a single OK button and resolves when dismissed", async () => {
    mountDialog();
    const { answer } = await open(() => dialog.alert("Something went wrong"));
    expect(find("cancel").exists()).toBe(false);
    expect(find("message").text()).toBe("Something went wrong");
    await find("ok").trigger("click");
    await expect(answer).resolves.toBeUndefined();
  });

  it("shows queued dialogs one after another", async () => {
    mountDialog();
    const { answer: first } = await open(() => dialog.alert("first"));
    const second = dialog.confirm("second");
    expect(find("message").text()).toBe("first");
    await find("ok").trigger("click");
    await first;
    await wrapper.vm.$nextTick();
    expect(find("message").text()).toBe("second");
    await find("ok").trigger("click");
    await expect(second).resolves.toBe(true);
  });

  it("returns focus to where it was when closed", async () => {
    mountDialog();
    const button = document.createElement("button");
    document.body.appendChild(button);
    button.focus();
    const { answer } = await open(() => dialog.confirm("Sure?"));
    expect(document.activeElement).not.toBe(button);
    await find("ok").trigger("click");
    await answer;
    await wrapper.vm.$nextTick();
    expect(document.activeElement).toBe(button);
    button.remove();
  });
});

describe("toast", () => {
  it("shows a notice without blocking, and removes it after a while", async () => {
    vi.useFakeTimers();
    try {
      mountDialog();
      dialog.toast("Copied!", { duration: 1000 });
      await wrapper.vm.$nextTick();
      const toast = wrapper.find('[data-test="toast"]');
      expect(toast.text()).toBe("Copied!");
      expect(toast.attributes("role")).toBe("status");
      expect(wrapper.find('[data-test="dialog"]').exists()).toBe(false);
      vi.advanceTimersByTime(1000);
      await wrapper.vm.$nextTick();
      expect(wrapper.find('[data-test="toast"]').exists()).toBe(false);
    } finally {
      vi.useRealTimers();
    }
  });

  describe("form", () => {
    const confirmDelete = () =>
      dialog.form(
        "Delete your account?",
        [
          { name: "email", label: "Your email", expect: "Alice@Example.com" },
          { name: "password", label: "Your password", type: "password" },
        ],
        { ok: "Delete my account", danger: true },
      );

    it("shows its fields, focuses the first, and labels OK", async () => {
      mountDialog();
      await open(confirmDelete);
      const email = find("field-email");
      const password = find("field-password");
      expect(email.attributes("type")).toBe("text");
      expect(password.attributes("type")).toBe("password");
      expect(document.activeElement).toBe(email.element);
      expect(wrapper.text()).toContain("Your email");
      expect(find("ok").text()).toBe("Delete my account");
      expect(find("ok").classes()).toContain("demon");
    });

    it("can't be confirmed until every field is filled in and the email matches", async () => {
      mountDialog();
      const { answer } = await open(confirmDelete);
      const settled = vi.fn();
      answer.then(settled);
      const ok = find("ok");
      expect(ok.element.disabled).toBe(true);

      await find("field-email").setValue("bob@example.com");
      await find("field-password").setValue("a long password");
      expect(ok.element.disabled).toBe(true);
      // neither a click nor Enter gets past it
      ok.element.click();
      await press(find("field-password").element, "Enter");
      await Promise.resolve();
      expect(settled).not.toHaveBeenCalled();

      await find("field-email").setValue("  alice@example.COM ");
      await find("field-password").setValue("   ");
      expect(ok.element.disabled).toBe(true);
      await find("field-password").setValue("a long password");
      expect(ok.element.disabled).toBe(false);
      await press(find("field-password").element, "Enter");
      await expect(answer).resolves.toEqual({
        email: "  alice@example.COM ",
        password: "a long password",
      });
    });

    it("resolves null on Cancel or Escape", async () => {
      mountDialog();
      let { answer } = await open(confirmDelete);
      await find("field-password").setValue("typed already");
      await find("cancel").trigger("click");
      await expect(answer).resolves.toBeNull();
      ({ answer } = await open(confirmDelete));
      // the fields start empty again
      expect(find("field-password").element.value).toBe("");
      await press(find("field-email").element, "Escape");
      await expect(answer).resolves.toBeNull();
    });
  });

  it("announces errors as alerts", async () => {
    mountDialog();
    dialog.toast("Failed", { type: "error" });
    await wrapper.vm.$nextTick();
    const toast = wrapper.find('[data-test="toast"]');
    expect(toast.classes()).toContain("error");
    expect(toast.attributes("role")).toBe("alert");
  });
});
