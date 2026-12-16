import { describe, it, expect } from "vitest";
import formatNightReminder from "@/utils/formatNightReminder";
import cssUrl from "@/utils/cssUrl";

describe("formatNightReminder", () => {
  it("formats *bold* and :reminder: tokens", () => {
    expect(formatNightReminder("Wake *the Imp* and add :reminder:.")).toBe(
      'Wake <b>the Imp</b> and add <i class="reminder-token"></i>.',
    );
  });

  it("formats several bold runs", () => {
    expect(formatNightReminder("*a* and *b*")).toBe("<b>a</b> and <b>b</b>");
  });

  it("returns an empty string for undefined and null", () => {
    expect(formatNightReminder(undefined)).toBe("");
    expect(formatNightReminder(null)).toBe("");
  });

  it("renders <script> inert", () => {
    const out = formatNightReminder("<script>alert(1)</script>");
    expect(out).not.toContain("<script");
    expect(out).toBe("&lt;script&gt;alert(1)&lt;/script&gt;");
  });

  it("renders <img onerror> inert", () => {
    const out = formatNightReminder("<img src=x onerror=alert(1)>");
    expect(out).not.toContain("<img");
    expect(out).toBe("&lt;img src=x onerror=alert(1)&gt;");
  });

  it("escapes quotes and ampersands", () => {
    expect(formatNightReminder(`"><b onclick='x'>&amp;`)).toBe(
      "&quot;&gt;&lt;b onclick=&#39;x&#39;&gt;&amp;amp;",
    );
  });

  it("still formats inside escaped text, leaving no raw tags", () => {
    expect(formatNightReminder("*<i>hi</i>* :reminder:")).toBe(
      '<b>&lt;i&gt;hi&lt;/i&gt;</b> <i class="reminder-token"></i>',
    );
  });

  it("handles nested/unbalanced asterisks without throwing", () => {
    expect(formatNightReminder("*a *b* c*")).toBe("<b>a </b>b<b> c</b>");
    expect(formatNightReminder("*unclosed")).toBe("*unclosed");
  });
});

describe("cssUrl", () => {
  it("quotes a plain URL", () => {
    expect(cssUrl("https://x.test/a.png")).toBe('url("https://x.test/a.png")');
  });

  it("cannot be broken out of with quotes, parens or newlines", () => {
    expect(cssUrl('a.png"); background: red; /*\n')).toBe(
      'url("a.png\\"); background: red; /*\\a ")',
    );
  });

  it("escapes backslashes so they cannot escape the closing quote", () => {
    expect(cssUrl('a\\"')).toBe('url("a\\\\\\"")');
  });

  it("returns none for empty values", () => {
    expect(cssUrl(undefined)).toBe("none");
  });
});
