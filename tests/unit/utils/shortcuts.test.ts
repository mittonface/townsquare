import { afterEach, describe, expect, it } from "vitest";
import { shortcutBlocked } from "@/utils/shortcuts";

const none = { settings: false };
const el = (html: string) => {
  const host = document.createElement("div");
  host.innerHTML = html;
  document.body.append(host);
  return host.firstElementChild!;
};

afterEach(() => {
  document.body.innerHTML = "";
});

describe("shortcutBlocked: one guard for every key (#309)", () => {
  const div = () => el("<div></div>");

  it("lets a plain key through", () => {
    for (const key of ["q", "1", "Enter", " ", "Backspace", "ArrowUp"]) {
      expect(shortcutBlocked({ key, target: div() }, none)).toBe(false);
    }
  });

  it("blocks every key with any modifier held", () => {
    for (const mod of ["ctrlKey", "metaKey", "altKey", "shiftKey"]) {
      for (const key of ["q", "1", "Enter", " "]) {
        expect(shortcutBlocked({ key, target: div(), [mod]: true }, none)).toBe(
          true,
        );
      }
    }
  });

  it("blocks every key while typing", () => {
    for (const field of [
      "<input>",
      "<textarea></textarea>",
      "<select></select>",
    ]) {
      expect(shortcutBlocked({ key: "q", target: el(field) }, none)).toBe(true);
    }
    expect(
      shortcutBlocked(
        { key: "q", target: el("<p contenteditable></p>") },
        none,
      ),
    ).toBe(true);
  });

  it("blocks every key while a modal or a dialog is open", () => {
    expect(
      shortcutBlocked({ key: "q", target: div() }, { settings: true }),
    ).toBe(true);
    el('<div data-test="dialog"></div>');
    expect(shortcutBlocked({ key: "2", target: div() }, none)).toBe(true);
  });

  it("leaves Enter to a button or a link, and Space to what it presses", () => {
    const button = el("<button>x</button>");
    const link = el('<a href="#">x</a>');
    const tab = el('<div role="tab"></div>');
    expect(shortcutBlocked({ key: "Enter", target: button }, none)).toBe(true);
    expect(shortcutBlocked({ key: "Enter", target: link }, none)).toBe(true);
    expect(shortcutBlocked({ key: " ", target: button }, none)).toBe(true);
    expect(shortcutBlocked({ key: " ", target: tab }, none)).toBe(true);
    // a link isn't pressed by Space; a letter on a button is still a shortcut
    expect(shortcutBlocked({ key: " ", target: link }, none)).toBe(false);
    expect(shortcutBlocked({ key: "q", target: button }, none)).toBe(false);
  });
});
