import type { Directive } from "vue";

/**
 * `v-press`: keyboard access for something that acts on click but can't
 * simply be a `<button>`: an SVG icon or a positioned piece of a seat (the
 * shroud, a reminder token). It becomes a button for assistive technology
 * (`role="button"`), joins the tab order, and Enter (on keydown) or Space (on
 * keyup) clicks it, as they press a `<button>`. Give it an `aria-label`.
 *
 * `v-press="false"` turns all of that off, e.g. for a storyteller's control
 * on a player's screen, or one that is hidden just now: only what can be
 * clicked should be reachable with Tab.
 */

const PRESSABLE = "data-press";

function click(el: Element) {
  el.dispatchEvent(
    new MouseEvent("click", { bubbles: true, cancelable: true }),
  );
}

function onKeydown(event: Event) {
  const { key, currentTarget, target } = event as KeyboardEvent;
  if (target !== currentTarget || !(currentTarget instanceof Element)) return;
  if (key === "Enter") {
    event.preventDefault();
    click(currentTarget);
  } else if (key === " ") {
    // no page scroll; the click comes on keyup, as a <button>'s
    event.preventDefault();
  }
}

function onKeyup(event: Event) {
  const { key, currentTarget, target } = event as KeyboardEvent;
  if (target !== currentTarget || !(currentTarget instanceof Element)) return;
  if (key === " ") {
    event.preventDefault();
    click(currentTarget);
  }
}

function apply(el: Element, on: boolean) {
  const was = el.hasAttribute(PRESSABLE);
  if (on === was) return;
  if (on) {
    el.setAttribute(PRESSABLE, "");
    el.setAttribute("role", "button");
    el.setAttribute("tabindex", "0");
    el.addEventListener("keydown", onKeydown);
    el.addEventListener("keyup", onKeyup);
  } else {
    el.removeAttribute(PRESSABLE);
    el.removeAttribute("role");
    el.removeAttribute("tabindex");
    el.removeEventListener("keydown", onKeydown);
    el.removeEventListener("keyup", onKeyup);
  }
}

export const press: Directive<Element, boolean | undefined> = {
  mounted(el, { value }) {
    apply(el, value !== false);
  },
  updated(el, { value }) {
    apply(el, value !== false);
  },
  beforeUnmount(el) {
    apply(el, false);
  },
};
