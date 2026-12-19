// @vitest-environment node
// Pure parts of the accounts API: input rules, argon2 parameters and the
// hashing cap, throttle arithmetic and client keys. No database needed.
import { describe, expect, it } from "vitest";
import { createRequire } from "node:module";

const require = createRequire(import.meta.url);
const {
  normalizeEmail,
  normalizePassword,
  passwordProblem,
  normalizeDisplayName,
  normalizePronouns,
  shapeProblem,
} = require("../../../server/accounts/inputs.js");
const {
  ARGON2_PARAMS,
  HasherBusyError,
  createPasswordHasher,
  createSemaphore,
} = require("../../../server/accounts/passwords.js");
const {
  DEFAULT_LIMITS,
  stepBucket,
  stepEmail,
} = require("../../../server/accounts/throttle.js");
const {
  clientKey,
  clientNetwork,
  readCookie,
} = require("../../../server/accounts/api.js");

describe("normalizeEmail", () => {
  it("trims, NFC-normalises and lowercases", () => {
    expect(normalizeEmail("  Alice@Example.COM \n")).toEqual({
      email: "Alice@Example.COM",
      normalized: "alice@example.com",
    });
    // "é" typed as e + combining accent
    expect(normalizeEmail("Rémy@example.com").normalized).toBe(
      "rémy@example.com",
    );
  });

  it("keeps provider-specific forms distinct", () => {
    expect(normalizeEmail("a.b+tag@gmail.com").normalized).toBe(
      "a.b+tag@gmail.com",
    );
  });

  it.each([
    ["no at sign", "alice.example.com"],
    ["no dot in the domain", "alice@localhost"],
    ["two at signs", "a@b@example.com"],
    ["inner whitespace", "al ice@example.com"],
    ["empty domain label", "alice@example..com"],
    ["a control character", "ali\u0000ce@example.com"],
    ["empty", ""],
    ["too long", `${"a".repeat(250)}@example.com`],
  ])("rejects %s", (_, input) => {
    expect(normalizeEmail(input)).toBe(null);
  });

  it.each([[42], [null], [undefined], [{}], [["a@b.c"]]])(
    "rejects a non-string (%j)",
    (input) => {
      expect(normalizeEmail(input)).toBe(null);
    },
  );

  it("accepts 254 characters, not 255", () => {
    const at254 = `${"a".repeat(242)}@example.com`;
    expect(at254).toHaveLength(254);
    expect(normalizeEmail(at254)).not.toBe(null);
    expect(normalizeEmail(`a${at254}`)).toBe(null);
  });
});

describe("password rules", () => {
  it("NFC-normalises", () => {
    expect(normalizePassword("café au lait")).toBe("café au lait");
  });

  it("counts characters, not UTF-16 units, up to 128", () => {
    const emoji128 = "\u{1F600}".repeat(128);
    expect(normalizePassword(emoji128)).toBe(emoji128);
    expect(passwordProblem(emoji128)).toBe(null);
    expect(normalizePassword(emoji128 + "x")).toBe(null);
  });

  it("refuses non-strings and empty strings", () => {
    for (const bad of [undefined, null, 12345678, [], ""]) {
      expect(normalizePassword(bad)).toBe(null);
    }
  });

  it("needs 8 characters and no composition rules", () => {
    expect(passwordProblem("short12")).toMatch(/at least 8/);
    expect(passwordProblem("alllowercaseletters")).toBe(null);
    expect(passwordProblem("        tabs and spaces ")).toBe(null);
  });

  it("refuses common passwords, whatever their case", () => {
    expect(passwordProblem("password")).toMatch(/too common/);
    expect(passwordProblem("PassWord")).toMatch(/too common/);
    expect(passwordProblem("12345678")).toMatch(/too common/);
    expect(passwordProblem("qwertyuiop")).toMatch(/too common/);
  });

  it("refuses the email address as the password", () => {
    expect(passwordProblem("Bob@Example.com", "bob@example.com")).toMatch(
      /email/,
    );
  });
});

describe("normalizeDisplayName", () => {
  it("trims and allows 1 to 40 characters, emoji included", () => {
    expect(normalizeDisplayName("  Ann  ")).toBe("Ann");
    expect(normalizeDisplayName("x".repeat(40))).toBe("x".repeat(40));
    expect(normalizeDisplayName("x".repeat(41))).toBe(null);
    expect(normalizeDisplayName("\u{1F468}‍\u{1F469}")).not.toBe(null);
    expect(normalizeDisplayName("   ")).toBe(null);
  });

  it("refuses control characters and bidi overrides", () => {
    expect(normalizeDisplayName("a\nb")).toBe(null);
    expect(normalizeDisplayName("evil‮txt.exe")).toBe(null);
    expect(normalizeDisplayName("a⁦b")).toBe(null);
  });

  it.each([
    ["a zero-width space", "Ann\u200B"],
    ["a zero-width joiner between letters", "A\u200Dnn"],
    ["a zero-width non-joiner", "An\u200Cn"],
    ["a left-to-right mark", "\u200EAnn"],
    ["an Arabic letter mark", "Ann\u061C"],
    ["a word joiner", "A\u2060nn"],
    ["a byte order mark", "An\uFEFFn"],
    ["a soft hyphen", "An\u00ADn"],
    ["a tag character", "Ann\u{E0041}"],
    ["the Hangul filler", "\u3164"],
    ["a Hangul choseong filler", "Ann\u115F"],
    ["a Hangul jungseong filler", "\u1160Ann"],
    ["a braille blank", "\u2800"],
    ["a halfwidth Hangul filler", "Ann\uFFA0"],
  ])("refuses %s", (_, name) => {
    expect(normalizeDisplayName(name)).toBe(null);
  });

  it("needs at least one visible character", () => {
    // only spaces of other kinds, or a lone combining mark
    expect(normalizeDisplayName("\u3000\u2003")).toBe(null);
    expect(normalizeDisplayName("\u0301")).toBe(null);
    expect(normalizeDisplayName("\u00A0")).toBe(null);
    // fillers and blanks between spaces
    expect(normalizeDisplayName(" \u2800 \u3164 ")).toBe(null);
  });

  it("keeps names in other scripts and emoji sequences", () => {
    expect(normalizeDisplayName("김민준")).toBe("김민준");
    expect(normalizeDisplayName("محمد")).toBe("محمد");
    expect(normalizeDisplayName("José")).toBe("José");
    expect(normalizeDisplayName("Ann \u{1F3F3}\uFE0F\u200D\u{1F308}")).not.toBe(
      null,
    );
    expect(normalizeDisplayName("\u{1F469}\u{1F3FD}\u200D\u{1F4BB}")).not.toBe(
      null,
    );
  });
});

describe("normalizePronouns (#307)", () => {
  it("trims and NFC-normalises free text of up to 40 characters", () => {
    expect(normalizePronouns("  she/her  ")).toBe("she/her");
    expect(normalizePronouns("e\u0301l")).toBe("\u00e9l");
    expect(normalizePronouns("x".repeat(40))).toBe("x".repeat(40));
    expect(normalizePronouns("😀".repeat(40))).toBe("😀".repeat(40));
    expect(normalizePronouns("they 🏳️‍🌈")).toBe("they 🏳️‍🌈");
    expect(normalizePronouns("<img src=x onerror=alert(1)>")).toBe(
      "<img src=x onerror=alert(1)>",
    );
  });

  it("treats empty or blank as none", () => {
    expect(normalizePronouns("")).toBe("");
    expect(normalizePronouns(" \t ")).toBe("");
  });

  it("refuses too long, invisible, control and format characters", () => {
    expect(normalizePronouns("x".repeat(41))).toBe(null);
    expect(normalizePronouns("😀".repeat(41))).toBe(null);
    for (const bad of [
      "she\nher",
      "\u202Ehe/him",
      "he\u200B/him",
      "s\u200Dhe",
      "\u2800",
      "\u3164",
      "x\u0000",
      "\u00AD",
    ]) {
      expect(normalizePronouns(bad), JSON.stringify(bad)).toBe(null);
    }
    for (const notText of [null, undefined, 7, {}, ["she"]]) {
      expect(normalizePronouns(notText)).toBe(null);
    }
  });
});

describe("shapeProblem", () => {
  it("wants a plain object with exactly the named string fields", () => {
    expect(shapeProblem({ a: "x" }, ["a"])).toBe(null);
    expect(shapeProblem([], ["a"])).toMatch(/object/);
    expect(shapeProblem(null, ["a"])).toMatch(/object/);
    expect(shapeProblem("a", ["a"])).toMatch(/object/);
    expect(shapeProblem({}, ["a"])).toMatch(/Missing/);
    expect(shapeProblem({ a: 1 }, ["a"])).toMatch(/string/);
    expect(shapeProblem({ a: "x", b: "y" }, ["a"])).toMatch(/Unknown/);
    expect(shapeProblem(JSON.parse('{"a":"x","__proto__":{}}'), ["a"])).toMatch(
      /Unknown/,
    );
  });

  it("takes optional fields: any non-empty subset of them (#307)", () => {
    const optional = ["a", "b"];
    expect(shapeProblem({ a: "x" }, [], optional)).toBe(null);
    expect(shapeProblem({ b: "" }, [], optional)).toBe(null);
    expect(shapeProblem({ a: "x", b: "y" }, [], optional)).toBe(null);
    expect(shapeProblem({}, [], optional)).toMatch(/at least one/);
    expect(shapeProblem({ a: 1 }, [], optional)).toMatch(/string/);
    expect(shapeProblem({ a: "x", c: "y" }, [], optional)).toMatch(/Unknown/);
    // with nothing optional, an empty body is still fine
    expect(shapeProblem({}, [])).toBe(null);
  });
});

describe("argon2id", () => {
  it("uses the ADR's parameters: m = 64 MiB, t = 3, p = 1, 32-byte tag", () => {
    expect(ARGON2_PARAMS).toEqual({
      memoryCost: 65536,
      timeCost: 3,
      parallelism: 1,
      hashLength: 32,
    });
  });

  it("makes PHC strings with those parameters and a 16-byte salt", async () => {
    const hasher = createPasswordHasher();
    const digest = await hasher.hash("correct horse battery staple");
    const [, id, version, params, salt, tag] = digest.split("$");
    expect([id, version, params]).toEqual([
      "argon2id",
      "v=19",
      "m=65536,t=3,p=1",
    ]);
    expect(Buffer.from(salt, "base64")).toHaveLength(16);
    expect(Buffer.from(tag, "base64")).toHaveLength(32);
    expect(await hasher.verify(digest, "correct horse battery staple")).toBe(
      true,
    );
    expect(await hasher.verify(digest, "wrong")).toBe(false);
    expect(hasher.needsRehash(digest)).toBe(false);
    // a hash with other parameters is upgraded on the next login
    const cheap = createPasswordHasher({
      params: { memoryCost: 1024, timeCost: 1 },
    });
    expect(hasher.needsRehash(await cheap.hash("x"))).toBe(true);
  });

  it("treats a malformed digest as a mismatch", async () => {
    const hasher = createPasswordHasher();
    expect(await hasher.verify("not a hash", "x")).toBe(false);
  });

  it("runs at most 4 hashes at once by default", async () => {
    const hasher = createPasswordHasher({
      params: { memoryCost: 1024, timeCost: 1 },
    });
    const all = Array.from({ length: 9 }, (_, i) => hasher.hash(`pw-${i}`));
    expect(hasher.semaphore.running).toBe(4);
    expect(hasher.semaphore.waiting).toBe(5);
    await Promise.all(all);
    expect(hasher.semaphore.running).toBe(0);
  });
});

describe("createSemaphore", () => {
  it("never runs more than max at once, and refuses past the queue", async () => {
    const semaphore = createSemaphore(2, 1);
    let active = 0;
    let peak = 0;
    const releases = [];
    const task = () =>
      new Promise((resolve) => {
        active++;
        peak = Math.max(peak, active);
        releases.push(() => {
          active--;
          resolve();
        });
      });
    const runs = [
      semaphore.run(task),
      semaphore.run(task),
      semaphore.run(task),
    ];
    await expect(semaphore.run(task)).rejects.toBeInstanceOf(HasherBusyError);
    while (releases.length || active) {
      await new Promise((r) => setTimeout(r, 1));
      releases.shift()?.();
    }
    await Promise.all(runs);
    expect(peak).toBe(2);
  });
});

describe("throttle arithmetic", () => {
  const { loginIp, email } = DEFAULT_LIMITS;

  it("is 10 logins a minute with a burst of 20 per IP", () => {
    let row = { failures: 0, updatedAt: 0, lockedUntil: null };
    for (let i = 0; i < 20; i++) {
      row = stepBucket(row, 0, loginIp);
      expect(row.refused).toBeUndefined();
    }
    expect(stepBucket(row, 0, loginIp)).toEqual({
      refused: true,
      retryAfter: 6000,
    });
    // one drains every 6 s; partial intervals aren't lost
    expect(stepBucket(row, 5999, loginIp).refused).toBe(true);
    row = stepBucket(row, 9000, loginIp);
    expect(row).toEqual({ failures: 20, updatedAt: 6000, lockedUntil: null });
    expect(stepBucket(row, 11999, loginIp).refused).toBe(true);
    expect(stepBucket(row, 12000, loginIp).refused).toBeUndefined();
  });

  it("locks an email from the 5th failure, 1 min doubling to 15 min", () => {
    const locks = [];
    let row = { failures: 0, updatedAt: 0, lockedUntil: null };
    let t = 0;
    for (let i = 0; i < 10; i++) {
      row = stepEmail(row, t, email);
      locks.push(row.lockedUntil === null ? 0 : (row.lockedUntil - t) / 60000);
      t = row.lockedUntil ?? t;
    }
    expect(locks).toEqual([0, 0, 0, 0, 1, 2, 4, 8, 15, 15]);
  });

  it("refuses while locked, and forgets failures after a day", () => {
    const row = { failures: 4, updatedAt: 0, lockedUntil: 60000 };
    expect(stepEmail(row, 1000, email)).toEqual({
      refused: true,
      retryAfter: 59000,
    });
    const old = { failures: 9, updatedAt: 0, lockedUntil: null };
    expect(stepEmail(old, 25 * 3600 * 1000, email).failures).toBe(1);
  });
});

describe("clientNetwork", () => {
  it("is an IPv6 address's /48, and IPv4 as is", () => {
    expect(clientNetwork("2001:db8:aa:bb::1")).toBe("2001:db8:aa::/48");
    expect(clientNetwork("2001:DB8:AA:FFFF:1:2:3:4")).toBe("2001:db8:aa::/48");
    expect(clientNetwork("::1")).toBe("0:0:0::/48");
    expect(clientNetwork("203.0.113.9")).toBe("203.0.113.9");
    expect(clientNetwork("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(clientNetwork(undefined)).toBe("unknown");
  });
});

describe("clientKey", () => {
  it("keys IPv4 by address and IPv6 by /64", () => {
    expect(clientKey("203.0.113.9")).toBe("203.0.113.9");
    expect(clientKey("::ffff:203.0.113.9")).toBe("203.0.113.9");
    expect(clientKey("2001:db8:1:2:aaaa::1")).toBe("2001:db8:1:2::/64");
    expect(clientKey("2001:db8:1:2:ffff:ffff:ffff:ffff")).toBe(
      "2001:db8:1:2::/64",
    );
    expect(clientKey("2001:DB8::1")).toBe("2001:db8:0:0::/64");
    expect(clientKey("fe80::1%eth0")).toBe("fe80:0:0:0::/64");
    expect(clientKey("not an ip")).toBe("unknown");
    expect(clientKey(undefined)).toBe("unknown");
  });
});

describe("readCookie", () => {
  it("finds a cookie by exact name", () => {
    expect(
      readCookie("a=1; __Host-ts_session=tok; b=2", "__Host-ts_session"),
    ).toBe("tok");
    expect(readCookie("x__Host-ts_session=tok", "__Host-ts_session")).toBe(
      undefined,
    );
    expect(readCookie(undefined, "a")).toBe(undefined);
  });
});
