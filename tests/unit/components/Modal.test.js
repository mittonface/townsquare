import { afterEach, describe, expect, it } from "vitest";
import { flushPromises, mount } from "@vue/test-utils";
import { nextTick } from "vue";
import Modal from "@/components/modals/Modal.vue";

// #169: the shared modal is a labelled, modal dialog with real buttons; it
// takes focus when it opens, keeps Tab inside, and gives focus back.

const mounted = [];
afterEach(() => {
  while (mounted.length) mounted.pop().unmount();
  document.body.innerHTML = "";
});

function open(
  slot = "<h3>Night order</h3><input data-test='a' /><button data-test='b'>B</button>",
  props = {},
) {
  const opener = document.createElement("button");
  opener.textContent = "open";
  document.body.append(opener);
  opener.focus();
  const wrapper = mount(Modal, {
    props: { show: false, ...props },
    slots: { default: slot },
    attachTo: document.body,
    global: { stubs: { "font-awesome-icon": { template: "<i />" } } },
  });
  mounted.push(wrapper);
  return { wrapper, opener };
}

const dialog = (wrapper) => wrapper.find('[role="dialog"]');

describe("Modal", () => {
  it("is a modal dialog named by its heading", async () => {
    const { wrapper } = open();
    await wrapper.setProps({ show: true });
    await flushPromises();
    const el = dialog(wrapper);
    expect(el.attributes("aria-modal")).toBe("true");
    const id = el.attributes("aria-labelledby");
    expect(id).toBeTruthy();
    expect(document.getElementById(id)?.textContent).toBe("Night order");
    // nothing points at an element that doesn't exist
    expect(el.attributes("aria-describedby")).toBeUndefined();
  });

  it("falls back to its label when it has no heading", async () => {
    const { wrapper } = open("<p>just text</p>", { label: "Characters" });
    await wrapper.setProps({ show: true });
    await flushPromises();
    expect(dialog(wrapper).attributes("aria-label")).toBe("Characters");
    expect(dialog(wrapper).attributes("aria-labelledby")).toBeUndefined();
  });

  it("has labelled buttons to close and maximise", async () => {
    const { wrapper } = open();
    await wrapper.setProps({ show: true });
    const close = wrapper.find('button[aria-label="Close"]');
    const maximise = wrapper.find('button[aria-label="Maximise"]');
    expect(maximise.attributes("aria-pressed")).toBe("false");
    await maximise.trigger("click");
    expect(maximise.attributes("aria-pressed")).toBe("true");
    await close.trigger("click");
    expect(wrapper.emitted("close")).toHaveLength(1);
  });

  it("takes focus, keeps Tab inside, and gives focus back when it closes", async () => {
    const { wrapper, opener } = open();
    await wrapper.setProps({ show: true });
    await flushPromises();
    const inside = () =>
      dialog(wrapper).element.contains(document.activeElement);
    expect(inside()).toBe(true);

    // Tab from the last focusable element wraps to the first, and back
    const buttons = dialog(wrapper).findAll("button, input");
    const first = buttons.at(0).element;
    const last = buttons.at(-1).element;
    last.focus();
    await dialog(wrapper).trigger("keydown", { key: "Tab" });
    expect(document.activeElement).toBe(first);
    await dialog(wrapper).trigger("keydown", { key: "Tab", shiftKey: true });
    expect(document.activeElement).toBe(last);

    await wrapper.setProps({ show: false });
    await nextTick();
    expect(document.activeElement).toBe(opener);
  });
});
