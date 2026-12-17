import { describe, expect, it, vi } from "vitest";
import { defineComponent, h, nextTick, ref, withDirectives } from "vue";
import { mount } from "@vue/test-utils";
import { press } from "@/utils/press.ts";
import { pressesItself } from "@/utils/shortcuts.ts";

/** A div with v-press="on" that counts its clicks. */
function mountPressable(on = ref(true)) {
  const onClick = vi.fn();
  const Comp = defineComponent({
    setup: () => () =>
      withDirectives(h("div", { class: "target", onClick }, "x"), [
        [press, on.value],
      ]),
  });
  const wrapper = mount(Comp, { attachTo: document.body });
  return { wrapper, el: wrapper.find(".target"), onClick, on };
}

describe("v-press", () => {
  it("makes the element a focusable button", () => {
    const { el, wrapper } = mountPressable();
    expect(el.attributes("role")).toBe("button");
    expect(el.attributes("tabindex")).toBe("0");
    expect(el.attributes("data-press")).toBe("");
    wrapper.unmount();
  });

  it("clicks on Enter (keydown) and Space (keyup), as a <button>", async () => {
    const { el, onClick, wrapper } = mountPressable();
    await el.trigger("keydown", { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(1);
    // Space: nothing on keydown (which only stops the page scrolling)
    await el.trigger("keydown", { key: " " });
    expect(onClick).toHaveBeenCalledTimes(1);
    await el.trigger("keyup", { key: " " });
    expect(onClick).toHaveBeenCalledTimes(2);
    // other keys do nothing
    await el.trigger("keydown", { key: "a" });
    await el.trigger("keyup", { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(2);
    wrapper.unmount();
  });

  it("is off with a false value, and follows it", async () => {
    const on = ref(false);
    const { wrapper, onClick } = mountPressable(on);
    const el = () => wrapper.find(".target");
    expect(el().attributes("role")).toBeUndefined();
    expect(el().attributes("tabindex")).toBeUndefined();
    await el().trigger("keydown", { key: "Enter" });
    expect(onClick).not.toHaveBeenCalled();

    on.value = true;
    await nextTick();
    expect(el().attributes("role")).toBe("button");
    await el().trigger("keydown", { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(1);

    on.value = false;
    await nextTick();
    expect(el().attributes("tabindex")).toBeUndefined();
    await el().trigger("keydown", { key: "Enter" });
    expect(onClick).toHaveBeenCalledTimes(1);
    wrapper.unmount();
  });
});

describe("pressesItself", () => {
  it("is true on buttons and v-press controls, so Space isn't a raised hand", () => {
    const button = document.createElement("button");
    const icon = document.createElement("span");
    button.append(icon);
    const pressable = document.createElement("div");
    pressable.setAttribute("role", "button");
    expect(pressesItself(button)).toBe(true);
    expect(pressesItself(icon)).toBe(true);
    expect(pressesItself(pressable)).toBe(true);
    expect(pressesItself(document.createElement("div"))).toBe(false);
    expect(pressesItself(null)).toBe(false);
  });
});
