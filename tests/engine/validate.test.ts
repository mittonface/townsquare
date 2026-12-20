import { describe, it, expect } from "vitest";
import { apply, validateCommand } from "../../engine/index.ts";
import type { CommandOf, CommandType } from "../../engine/index.ts";
import { registry } from "../../engine/slices/index.ts";
import { MAX_SCRIPT_BYTES } from "../../engine/slices/script.ts";
import { editions, officialRoles } from "../../engine/reference/index.ts";
import rolesJSON from "../../engine/reference/roles.json" with { type: "json" };
import {
  array,
  boolean,
  integer,
  json,
  literal,
  nullable,
  object,
  optional,
  record,
  string,
  union,
  type Equal,
  type Infer,
} from "../../engine/validate.ts";
import { as, seatedGame, SYSTEM } from "./fixtures.ts";

const x = (n: number) => "x".repeat(n);
const MEMBER = `__s_${"A".repeat(43)}`; // a real member id's shape

describe("validator toolkit", () => {
  it("checks strings: type, length and pattern", () => {
    const v = string({ min: 1, max: 3, pattern: /^[a-z]+$/ });
    expect(v("abc")).toEqual({ ok: true, value: "abc" });
    expect(v("").ok).toBe(false);
    expect(v("abcd").ok).toBe(false);
    expect(v("AB").ok).toBe(false);
    expect(v(1).ok).toBe(false);
    expect(v(null).ok).toBe(false);
  });

  it("checks integers in range", () => {
    const v = integer({ min: 0, max: 2 });
    expect(v(0).ok && v(2).ok).toBe(true);
    for (const bad of [-1, 3, 1.5, NaN, Infinity, "1", null]) {
      expect(v(bad).ok).toBe(false);
    }
  });

  it("checks literals, booleans, nullable and unions", () => {
    expect(literal(0, 1, 2)(1).ok).toBe(true);
    expect(literal(0, 1, 2)("1").ok).toBe(false);
    expect(boolean(false).ok).toBe(true);
    expect(boolean(0).ok).toBe(false);
    expect(nullable(boolean)(null).ok).toBe(true);
    expect(nullable(boolean)(undefined).ok).toBe(false);
    const u = union(literal("a"), integer({ min: 0, max: 1 }));
    expect(u("a").ok && u(1).ok).toBe(true);
    expect(u("b")).toMatchObject({ ok: false });
  });

  it("checks arrays and their length", () => {
    const v = array(boolean, { max: 2 });
    expect(v([true, false])).toEqual({ ok: true, value: [true, false] });
    expect(v([true, true, true]).ok).toBe(false);
    expect(v([true, 1])).toMatchObject({
      ok: false,
      error: "[1]: must be true or false",
    });
    expect(v({ 0: true, length: 1 }).ok).toBe(false);
  });

  it("checks objects: required, optional and unknown fields", () => {
    const v = object({ a: boolean, b: optional(boolean) });
    expect(v({ a: true })).toEqual({ ok: true, value: { a: true } });
    expect(v({ a: true, b: false })).toEqual({
      ok: true,
      value: { a: true, b: false },
    });
    expect(v({})).toMatchObject({ ok: false, error: "a: is required" });
    expect(v({ a: true, c: 1 })).toMatchObject({
      ok: false,
      error: "unknown field c",
    });
    expect(v([]).ok).toBe(false);
    expect(v(null).ok).toBe(false);
    expect(v(new Date()).ok).toBe(false);
  });

  it("reports nested paths", () => {
    const v = object({ list: array(object({ n: boolean }), { max: 5 }) });
    expect(v({ list: [{ n: true }, { n: 2 }] })).toMatchObject({
      ok: false,
      error: "list[1].n: must be true or false",
    });
  });

  it("checks records: key count, keys and values", () => {
    const v = record(string({ max: 2 }), boolean, { maxKeys: 2 });
    expect(v({ a: true })).toEqual({ ok: true, value: { a: true } });
    expect(v({ a: true, b: true, c: true }).ok).toBe(false);
    expect(v({ abc: true }).ok).toBe(false);
    expect(v({ a: 1 })).toMatchObject({
      ok: false,
      error: "a: must be true or false",
    });
  });

  it("checks JSON values and their depth", () => {
    const v = json({ maxDepth: 2 });
    expect(v({ a: [1, "x", null, true] }).ok).toBe(true);
    expect(v({ a: [[1]] }).ok).toBe(false);
    expect(v(NaN).ok).toBe(false);
    expect(v({ f: () => 1 }).ok).toBe(false);
    expect(v(new Map()).ok).toBe(false);
  });

  it("returns copies, never the input itself", () => {
    const input = { list: [{ a: true }] };
    const v = object({ list: array(object({ a: boolean }), { max: 1 }) });
    const result = v(input);
    expect(result.ok && result.value).toEqual(input);
    expect(result.ok && result.value).not.toBe(input);
    expect(result.ok && result.value.list).not.toBe(input.list);
  });

  it("infers the type it checks", () => {
    // eslint-disable-next-line @typescript-eslint/no-unused-vars -- only its type is checked
    const v = object({
      a: literal("x", "y"),
      b: optional(nullable(integer({ min: 0, max: 1 }))),
      c: record(string({ max: 9 }), array(boolean, { max: 9 }), {
        maxKeys: 9,
      }),
    });
    type Expected = {
      a: "x" | "y";
      b?: number | null;
      c: Record<string, boolean[]>;
    };
    const same: Equal<Infer<typeof v>, Expected> = true;
    expect(same).toBe(true);
  });
});

describe("__proto__ and other prototype keys", () => {
  const polluted = () => Object.getOwnPropertyNames(Object.prototype).sort();

  it("records and objects refuse an own __proto__ key", () => {
    const evil = JSON.parse('{"__proto__": {"polluted": true}}');
    expect(Object.keys(evil)).toEqual(["__proto__"]);
    expect(
      record(string({ max: 99 }), json({ maxDepth: 3 }), { maxKeys: 9 })(evil)
        .ok,
    ).toBe(false);
    expect(object({ a: optional(boolean) })(evil).ok).toBe(false);
    expect(json({ maxDepth: 3 })({ nested: evil }).ok).toBe(false);
    expect(({} as Record<string, unknown>).polluted).toBeUndefined();
  });

  it("refuses __proto__ in every place a client can put it", () => {
    const st = as("st");
    const p1 = as("p1");
    const state = seatedGame();
    const before = polluted();
    const attempts: [ReturnType<typeof as>, unknown][] = [
      [p1, { type: "claimSeat", seat: "__proto__" }],
      [st, { type: "setDead", seat: "__proto__", isDead: true }],
      [SYSTEM, { type: "setMemberName", member: "__proto__", name: "x" }],
      [st, { type: "setSetting", key: "__proto__", value: true }],
      [st, { type: "assignRoles", roles: JSON.parse('{"__proto__":"imp"}') }],
      [
        st,
        JSON.parse('{"type":"sendCharacters","overrides":{"__proto__":"imp"}}'),
      ],
      [st, JSON.parse('{"type":"setPhase","time":"day","__proto__":{"x":1}}')],
      [
        st,
        {
          type: "setNightResponded",
          seat: "s1",
          roleId: "__proto__",
          responded: true,
        },
      ],
      [st, { type: "__proto__" }],
      [p1, { type: "toString" }],
      [p1, { type: "constructor" }],
      [p1, { type: "hasOwnProperty" }],
    ];
    for (const [actor, command] of attempts) {
      const result = apply(state, actor, command as never);
      expect(result.ok, JSON.stringify(command)).toBe(false);
    }
    expect(polluted()).toEqual(before);
    expect(({} as Record<string, unknown>).occupant).toBeUndefined();
    expect(({} as Record<string, unknown>).isDead).toBeUndefined();
  });

  it("treats inherited names as unknown seats and members", () => {
    const state = seatedGame();
    for (const name of ["constructor", "toString", "hasOwnProperty"]) {
      expect(apply(state, as("p1"), { type: "claimSeat", seat: name })).toEqual(
        {
          ok: false,
          error: `unknown seat ${name}`,
        },
      );
      expect(
        apply(state, SYSTEM, {
          type: "setMemberName",
          member: name,
          name: "x",
        }).ok,
      ).toBe(false);
    }
    expect(Object.hasOwn(Object, "occupant")).toBe(false);
  });
});

/**
 * For every command: payloads that must pass (exactly as given) and
 * payloads that must fail validation. Typed so a new command can't be left
 * out, and checked against the registry at runtime too.
 */
type Cases = {
  [T in CommandType]: { valid: CommandOf<T>[]; invalid: object[] };
};

const roles20 = Object.fromEntries(
  Array.from({ length: 20 }, (_, i) => [`s${i}`, "imp"]),
);
const seats20 = Array.from({ length: 20 }, (_, i) => `s${i}`);

const emptyGrimoire = {
  roles: {},
  reminders: {},
  bluffs: [null, null, null] as [null, null, null],
  nightProgress: {},
};
const importSeat = (id: string) => ({
  id,
  label: "",
  pronouns: "",
  occupant: null,
  isDead: false,
  ghostVoteUsed: false,
  hasTwoVotes: false,
  handRaised: false,
});
const seatsN = (n: number) =>
  Array.from({ length: n }, (_, i) => importSeat(`s${i + 1}`));
/** An importGame command: an empty Trouble Brewing game, with changes. */
const importing = (change: object): CommandOf<"importGame"> => ({
  type: "importGame",
  script: { editionId: "tb" },
  npcs: [],
  seats: [],
  grimoire: emptyGrimoire,
  ...change,
});

const cases: Cases = {
  // membership
  addMember: {
    valid: [
      { type: "addMember", member: { id: MEMBER, kind: "player", name: "" } },
      {
        type: "addMember",
        member: { id: "st", kind: "storyteller", name: x(40) },
      },
      {
        type: "addMember",
        member: { id: "bot-1", kind: "player", name: "Bot 1", bot: true },
      },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", pronouns: "they/them" },
      },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", pronouns: null },
      },
    ],
    invalid: [
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", bot: false },
      },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", bot: "yes" },
      },
      { type: "addMember", member: { id: "st", kind: "admin", name: "x" } },
      { type: "addMember", member: { id: "a b", kind: "player", name: "x" } },
      { type: "addMember", member: { id: x(65), kind: "player", name: "x" } },
      { type: "addMember", member: { id: "p", kind: "player", name: x(41) } },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", connected: true },
      },
      { type: "addMember", member: "p" },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", pronouns: x(41) },
      },
      {
        type: "addMember",
        member: { id: "p", kind: "player", name: "x", pronouns: 1 },
      },
      {
        type: "addMember",
        member: {
          id: "p",
          kind: "player",
          name: "x",
          avatar: { src: "https://evil.example/a.png", still: "/x" },
        },
      },
    ],
  },
  setMemberPronouns: {
    valid: [
      { type: "setMemberPronouns", member: "p1", pronouns: "she/her" },
      { type: "setMemberPronouns", member: "p1", pronouns: "" },
      { type: "setMemberPronouns", member: "p1", pronouns: x(40) },
    ],
    invalid: [
      { type: "setMemberPronouns", member: "p1" },
      { type: "setMemberPronouns", member: "p1", pronouns: null },
      { type: "setMemberPronouns", member: "p1", pronouns: 7 },
      { type: "setMemberPronouns", member: "p1", pronouns: x(41) },
      { type: "setMemberPronouns", member: "a b", pronouns: "x" },
      { type: "setMemberPronouns", member: "p1", pronouns: "x", extra: 1 },
    ],
  },
  setMemberAvatar: {
    valid: [
      { type: "setMemberAvatar", member: "p1", avatar: null },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: `/avatars/${"0".repeat(32)}.webp`,
          still: `/avatars/${"0".repeat(32)}-still.webp`,
        },
      },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: "/static/avatars/owl.svg",
          still: "/static/avatars/owl.svg",
        },
      },
    ],
    invalid: [
      { type: "setMemberAvatar", member: "p1" },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: "/static/avatars/owl.svg",
      },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: "javascript:alert(1)",
          still: "/static/avatars/owl.svg",
        },
      },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: "//evil.example/avatars/x.webp",
          still: "/static/avatars/owl.svg",
        },
      },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: "/avatars/../api/me.webp",
          still: "/static/avatars/owl.svg",
        },
      },
      {
        type: "setMemberAvatar",
        member: "p1",
        avatar: {
          src: "/static/avatars/owl.svg",
          still: "/static/avatars/owl.svg",
          extra: 1,
        },
      },
    ],
  },
  setConnected: {
    valid: [{ type: "setConnected", member: "p1", connected: false }],
    invalid: [
      { type: "setConnected", member: "p1", connected: "no" },
      { type: "setConnected", member: "", connected: true },
    ],
  },
  removeMember: {
    valid: [{ type: "removeMember", member: "p1" }],
    invalid: [
      { type: "removeMember" },
      { type: "removeMember", member: "" },
      { type: "removeMember", member: "p 1" },
      { type: "removeMember", member: "x".repeat(65) },
    ],
  },
  assignListener: {
    valid: [
      { type: "assignListener", member: "spec", listener: "listener:abcd-123" },
    ],
    invalid: [
      { type: "assignListener", member: "spec" },
      { type: "assignListener", member: "spec", listener: "abcdefgh" },
      { type: "assignListener", member: "spec", listener: "listener:short" },
      {
        type: "assignListener",
        member: "spec",
        listener: "listener:a b c d e",
      },
      { type: "assignListener", member: "", listener: "listener:abcdefgh" },
    ],
  },
  pruneListeners: {
    valid: [{ type: "pruneListeners" }],
    invalid: [
      { type: "pruneListeners", member: "spec" },
      { type: "pruneListeners", listener: "listener:abcdefgh" },
    ],
  },
  setMemberName: {
    valid: [{ type: "setMemberName", member: "p1", name: "Al" }],
    invalid: [
      { type: "setMemberName", member: "p1", name: x(41) },
      { type: "setMemberName", member: "p 1", name: "Al" },
    ],
  },
  // seats
  addSeat: {
    valid: [
      { type: "addSeat" },
      { type: "addSeat", label: "" },
      { type: "addSeat", label: x(40) },
    ],
    invalid: [
      { type: "addSeat", count: 1 },
      { type: "addSeat", label: x(41) },
      { type: "addSeat", label: null },
    ],
  },
  addSeats: {
    valid: [
      { type: "addSeats", count: 1 },
      { type: "addSeats", count: 20 },
    ],
    invalid: [
      { type: "addSeats", count: 0 },
      { type: "addSeats", count: 21 },
      { type: "addSeats", count: 1.5 },
      { type: "addSeats", count: "3" },
      { type: "addSeats", count: 1e9 },
    ],
  },
  setSeatCount: {
    valid: [
      { type: "setSeatCount", count: 0 },
      { type: "setSeatCount", count: 20 },
    ],
    invalid: [
      { type: "setSeatCount", count: -1 },
      { type: "setSeatCount", count: 21 },
    ],
  },
  removeSeat: {
    valid: [
      { type: "removeSeat", seat: "s1" },
      { type: "removeSeat", seat: "s1", unseat: true },
      { type: "removeSeat", seat: "s1", unseat: false },
    ],
    invalid: [
      { type: "removeSeat", seat: null },
      { type: "removeSeat", seat: "s.1" },
      { type: "removeSeat", seat: "s1", unseat: "yes" },
      { type: "removeSeat", seat: "s1", force: true },
    ],
  },
  removeEmptySeat: {
    valid: [{ type: "removeEmptySeat" }],
    invalid: [
      { type: "removeEmptySeat", seat: "s1" },
      { type: "removeEmptySeat", count: 1 },
    ],
  },
  setSeatLabel: {
    valid: [
      { type: "setSeatLabel", seat: "s1", label: "" },
      { type: "setSeatLabel", seat: "s1", label: x(40) },
    ],
    invalid: [
      { type: "setSeatLabel", seat: "s1", label: x(41) },
      { type: "setSeatLabel", seat: "s1", label: null },
    ],
  },
  claimSeat: {
    valid: [
      { type: "claimSeat", seat: "s1" },
      { type: "claimSeat", seat: null },
    ],
    invalid: [{ type: "claimSeat" }, { type: "claimSeat", seat: 1 }],
  },
  setDead: {
    valid: [{ type: "setDead", seat: "s1", isDead: true }],
    invalid: [{ type: "setDead", seat: "s1", isDead: 1 }],
  },
  raiseHand: {
    valid: [{ type: "raiseHand", seat: "s1", raised: false }],
    invalid: [{ type: "raiseHand", seat: "s1" }],
  },
  moveSeat: {
    valid: [
      { type: "moveSeat", seat: "s1", toIndex: 0 },
      { type: "moveSeat", seat: "s1", toIndex: 19 },
    ],
    invalid: [
      { type: "moveSeat", seat: "s1", toIndex: 20 },
      { type: "moveSeat", seat: "s1", toIndex: -1 },
      { type: "moveSeat", seat: "s1", toIndex: "0" },
    ],
  },
  swapSeats: {
    valid: [{ type: "swapSeats", a: "s1", b: "s2" }],
    invalid: [{ type: "swapSeats", a: "s1", b: ["s2"] }],
  },
  randomizeSeats: {
    valid: [
      { type: "randomizeSeats", order: [] },
      { type: "randomizeSeats", order: seats20 },
    ],
    invalid: [
      { type: "randomizeSeats", order: [...seats20, "s20"] },
      { type: "randomizeSeats", order: "s1,s2" },
      { type: "randomizeSeats", order: [1, 2] },
    ],
  },
  clearSeats: {
    valid: [{ type: "clearSeats" }],
    invalid: [{ type: "clearSeats", all: true }],
  },
  setPronouns: {
    valid: [{ type: "setPronouns", seat: "s1", pronouns: "they/them" }],
    invalid: [{ type: "setPronouns", seat: "s1", pronouns: x(41) }],
  },
  setGhostVoteUsed: {
    valid: [{ type: "setGhostVoteUsed", seat: "s1", used: true }],
    invalid: [{ type: "setGhostVoteUsed", seat: "s1", used: null }],
  },
  restoreGhostVotes: {
    valid: [
      { type: "restoreGhostVotes", announce: true },
      { type: "restoreGhostVotes", announce: false },
    ],
    invalid: [
      { type: "restoreGhostVotes" },
      { type: "restoreGhostVotes", announce: "yes" },
    ],
  },
  setTwoVotes: {
    valid: [{ type: "setTwoVotes", seat: "s1", hasTwoVotes: true }],
    invalid: [{ type: "setTwoVotes", seat: "s1", hasTwoVotes: "yes" }],
  },
  setUgHat: {
    valid: [
      { type: "setUgHat", seat: null },
      { type: "setUgHat", seat: "s1" },
    ],
    invalid: [{ type: "setUgHat" }, { type: "setUgHat", seat: 3 }],
  },
  setBansheeKilled: {
    valid: [
      { type: "setBansheeKilled", seat: "s1", killed: true },
      { type: "setBansheeKilled", seat: "s1", killed: true, announce: false },
      { type: "setBansheeKilled", seat: "s1", killed: false },
    ],
    invalid: [
      { type: "setBansheeKilled", seat: "s1" },
      { type: "setBansheeKilled", seat: null, killed: true },
      { type: "setBansheeKilled", seat: "s1", killed: true, announce: "yes" },
    ],
  },
  markSeat: {
    valid: [
      { type: "markSeat", seat: null },
      { type: "markSeat", seat: "s1" },
    ],
    invalid: [{ type: "markSeat", seat: {} }],
  },
  unseat: {
    valid: [{ type: "unseat", seat: "s1" }],
    invalid: [
      { type: "unseat", seat: null },
      { type: "unseat", seat: "__proto__" },
      { type: "unseat" },
    ],
  },
  lowerHands: {
    valid: [{ type: "lowerHands" }],
    invalid: [{ type: "lowerHands", seat: "s1" }],
  },
  // grimoire
  assignRole: {
    valid: [
      { type: "assignRole", seat: "s1", roleId: "imp" },
      { type: "assignRole", seat: "s1", roleId: null },
      { type: "assignRole", seat: "s1", roleId: "imp", alignment: 0 },
      { type: "assignRole", seat: "s1", roleId: "imp", alignment: 2 },
    ],
    invalid: [
      { type: "assignRole", seat: "s1", roleId: "imp", alignment: 3 },
      { type: "assignRole", seat: "s1", roleId: "imp", alignment: "evil" },
      { type: "assignRole", seat: "s1", roleId: "imp", alignment: null },
      { type: "assignRole", seat: "s1", roleId: "" },
      { type: "assignRole", seat: "s1", roleId: x(65) },
      { type: "assignRole", seat: "s1", roleId: "<img>" },
    ],
  },
  addReminder: {
    valid: [
      {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "imp", text: "Dead" },
      },
      {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "custom", text: x(2000) },
      },
    ],
    invalid: [
      {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "imp", text: x(2001) },
      },
      { type: "addReminder", seat: "s1", reminder: { roleId: "imp" } },
      {
        type: "addReminder",
        seat: "s1",
        reminder: { roleId: "imp", text: "x", extra: 1 },
      },
    ],
  },
  removeReminder: {
    valid: [
      { type: "removeReminder", seat: "s1", index: 0 },
      { type: "removeReminder", seat: "s1", index: 49 },
    ],
    invalid: [
      { type: "removeReminder", seat: "s1", index: 50 },
      { type: "removeReminder", seat: "s1", index: -1 },
    ],
  },
  setAlignment: {
    valid: [
      { type: "setAlignment", seat: "s1", alignment: 0 },
      { type: "setAlignment", seat: "s1", alignment: 2 },
    ],
    invalid: [
      { type: "setAlignment", seat: "s1", alignment: 3 },
      { type: "setAlignment", seat: "s1", alignment: "evil" },
    ],
  },
  setBluff: {
    valid: [
      { type: "setBluff", index: 2, roleId: "imp" },
      { type: "setBluff", index: 0, roleId: null },
    ],
    invalid: [
      { type: "setBluff", index: 3, roleId: "imp" },
      { type: "setBluff", index: "0", roleId: "imp" },
    ],
  },
  setNightResponded: {
    valid: [
      { type: "setNightResponded", seat: "s1", roleId: "imp", responded: true },
    ],
    invalid: [
      { type: "setNightResponded", seat: "s1", roleId: null, responded: true },
    ],
  },
  clearRoles: {
    valid: [{ type: "clearRoles" }],
    invalid: [{ type: "clearRoles", x: 1 }],
  },
  assignRoles: {
    valid: [
      { type: "assignRoles", roles: {} },
      { type: "assignRoles", roles: roles20 },
    ],
    invalid: [
      { type: "assignRoles", roles: { ...roles20, s20: "imp" } },
      { type: "assignRoles", roles: { s1: null } },
      { type: "assignRoles", roles: { "s 1": "imp" } },
      { type: "assignRoles", roles: ["imp"] },
    ],
  },
  clearVoteHistory: {
    valid: [{ type: "clearVoteHistory" }],
    invalid: [{ type: "clearVoteHistory", index: 0 }],
  },
  // telling
  sendCharacters: {
    valid: [
      { type: "sendCharacters" },
      { type: "sendCharacters", overrides: { s1: "drunk", s2: null } },
    ],
    invalid: [
      { type: "sendCharacters", overrides: { s1: 5 } },
      { type: "sendCharacters", overrides: { ...roles20, s20: "imp" } },
      { type: "sendCharacters", overrides: null },
    ],
  },
  tellPlayer: {
    valid: [
      { type: "tellPlayer", member: "p1", roleId: "imp" },
      { type: "tellPlayer", member: "p1", roleId: null },
    ],
    invalid: [{ type: "tellPlayer", member: "p1" }],
  },
  clearTold: {
    valid: [{ type: "clearTold" }],
    invalid: [{ type: "clearTold", member: "p1" }],
  },
  showGrimoire: {
    valid: [{ type: "showGrimoire", seat: "s1" }],
    invalid: [
      { type: "showGrimoire" },
      { type: "showGrimoire", seat: "" },
      { type: "showGrimoire", seat: "__proto__" },
      { type: "showGrimoire", seat: "s1", member: "p1" },
    ],
  },
  hideGrimoire: {
    valid: [{ type: "hideGrimoire", seat: "s1" }],
    invalid: [{ type: "hideGrimoire" }, { type: "hideGrimoire", seat: 1 }],
  },
  closeGrimoire: {
    valid: [{ type: "closeGrimoire" }],
    invalid: [{ type: "closeGrimoire", member: "p2" }],
  },
  // phase
  setPhase: {
    valid: [
      { type: "setPhase", time: "day" },
      { type: "setPhase", time: "night" },
    ],
    invalid: [{ type: "setPhase", time: "dusk" }],
  },
  setSetting: {
    valid: [{ type: "setSetting", key: "secretVote", value: true }],
    invalid: [
      { type: "setSetting", key: "admin", value: true },
      { type: "setSetting", key: "secretVote", value: "true" },
    ],
  },
  setTimer: {
    valid: [
      { type: "setTimer", durationMs: 1_000, at: 0 },
      { type: "setTimer", durationMs: 3_600_000, at: 1_765_000_000_000 },
      { type: "setTimer", durationMs: 60_000, at: 10_000_000_000_000 },
    ],
    invalid: [
      { type: "setTimer", durationMs: 999, at: 0 },
      { type: "setTimer", durationMs: 3_600_001, at: 0 },
      { type: "setTimer", durationMs: 1.5e3 + 0.5, at: 0 },
      { type: "setTimer", durationMs: "60000", at: 0 },
      { type: "setTimer", durationMs: 60_000 },
      { type: "setTimer", durationMs: 60_000, at: -1 },
      { type: "setTimer", durationMs: 60_000, at: 10_000_000_000_001 },
      { type: "setTimer", durationMs: 60_000, at: 0, label: "x" },
    ],
  },
  clearTimer: {
    valid: [{ type: "clearTimer" }],
    invalid: [{ type: "clearTimer", x: 1 }],
  },
  // roshambo (#352)
  startRoshambo: {
    valid: [
      { type: "startRoshambo", a: "s1", b: "s2" },
      { type: "startRoshambo", a: x(64), b: "s1" },
    ],
    invalid: [
      { type: "startRoshambo", a: "s1" },
      { type: "startRoshambo", a: "s1", b: "" },
      { type: "startRoshambo", a: "s1", b: x(65) },
      { type: "startRoshambo", a: "__proto__", b: "s1" },
      { type: "startRoshambo", a: "s1", b: "s2", c: "s3" },
    ],
  },
  chooseRoshambo: {
    valid: [
      { type: "chooseRoshambo", choice: "rock" },
      { type: "chooseRoshambo", choice: "paper" },
      { type: "chooseRoshambo", choice: "scissors" },
    ],
    invalid: [
      { type: "chooseRoshambo", choice: "lizard" },
      { type: "chooseRoshambo", choice: "Rock" },
      { type: "chooseRoshambo" },
      { type: "chooseRoshambo", choice: "rock", seat: "s1" },
    ],
  },
  endRoshambo: {
    valid: [{ type: "endRoshambo" }],
    invalid: [{ type: "endRoshambo", x: 1 }],
  },
  // night wakes (#389)
  sendWake: {
    valid: [
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "card", card: "thisIsDemon" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "card", card: "thisIsDemon" }],
        seed: 2 ** 32 - 1,
      },
      {
        type: "sendWake",
        seats: ["s1", "s2", "s3"],
        message: [
          { kind: "reply", reply: "gotIt" },
          { kind: "reply", reply: "evil" },
          { kind: "number", value: 0 },
          { kind: "number", value: 999 },
          { kind: "seat", seat: "s2" },
          { kind: "character", role: "imp" },
          { kind: "text", text: "  a  " },
          { kind: "text", text: "x".repeat(200) },
          { kind: "card", card: "useAbility" },
          { kind: "card", card: "makeChoice" },
          { kind: "card", card: "notInPlay" },
          { kind: "card", card: "selectedYou" },
        ],
      },
    ],
    invalid: [
      { type: "sendWake", seats: [], message: [{ kind: "number", value: 1 }] },
      { type: "sendWake", seats: ["s1"], message: [] },
      {
        type: "sendWake",
        seats: ["s1", "s1"],
        message: [{ kind: "number", value: 1 }],
      },
      {
        type: "sendWake",
        seats: ["__proto__"],
        message: [{ kind: "number", value: 1 }],
      },
      {
        type: "sendWake",
        seats: Array.from({ length: 21 }, (_, i) => `s${i}`),
        message: [{ kind: "number", value: 1 }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: Array.from({ length: 13 }, () => ({
          kind: "number",
          value: 1,
        })),
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: -1 }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: 1000 }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: 1.5 }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "reply", reply: "maybe" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "card", card: "nope" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "text", text: "  " }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "text", text: "x".repeat(201) }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "text", text: "\u200b\u202e" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "seat", seat: "s1", name: "Bob" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "character", role: "" }],
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "html", html: "<b>" }],
      },
      { type: "sendWake", seats: ["s1"], message: "hello" },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: 1 }],
        seed: -1,
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: 1 }],
        seed: 2 ** 32,
      },
      {
        type: "sendWake",
        seats: ["s1"],
        message: [{ kind: "number", value: 1 }],
        seed: 0.5,
      },
      {
        type: "sendWake",
        seats: "s1",
        message: [{ kind: "number", value: 1 }],
      },
    ],
  },
  answerWake: {
    valid: [
      {
        type: "answerWake",
        id: 1,
        answer: [{ kind: "reply", reply: "gotIt" }],
      },
      {
        type: "answerWake",
        id: 42,
        answer: [
          { kind: "reply", reply: "yes" },
          { kind: "reply", reply: "no" },
          { kind: "seat", seat: "s1" },
          { kind: "character", role: "imp" },
          { kind: "text", text: "the Imp" },
        ],
      },
    ],
    invalid: [
      { type: "answerWake", id: 0, answer: [{ kind: "reply", reply: "yes" }] },
      {
        type: "answerWake",
        id: "1",
        answer: [{ kind: "reply", reply: "yes" }],
      },
      { type: "answerWake", id: 1, answer: [] },
      { type: "answerWake", id: 1, answer: [{ kind: "reply", reply: "evil" }] },
      { type: "answerWake", id: 1, answer: [{ kind: "number", value: 3 }] },
      { type: "answerWake", id: 1, answer: [{ kind: "card", card: "youAre" }] },
      { type: "answerWake", id: 1, answer: [{ kind: "text", text: "" }] },
      {
        type: "answerWake",
        id: 1,
        answer: Array.from({ length: 13 }, () => ({
          kind: "reply",
          reply: "yes",
        })),
      },
      { type: "answerWake" },
    ],
  },
  dismissWake: {
    valid: [{ type: "dismissWake", id: 1 }],
    invalid: [
      { type: "dismissWake", id: 0 },
      { type: "dismissWake", id: "1" },
      { type: "dismissWake" },
    ],
  },
  clearWakes: {
    valid: [{ type: "clearWakes" }],
    invalid: [{ type: "clearWakes", x: 1 }],
  },
  // the Wraith (#354)
  setWraithMode: {
    valid: [
      { type: "setWraithMode", mode: "closed" },
      { type: "setWraithMode", mode: "peek" },
      { type: "setWraithMode", mode: "open" },
      { type: "setWraithMode", mode: "open", seed: 12 },
    ],
    invalid: [
      { type: "setWraithMode", mode: "wide" },
      { type: "setWraithMode" },
      { type: "setWraithMode", mode: "open", member: "p2" },
      { type: "setWraithMode", mode: "open", seed: 1.5 },
    ],
  },
  setWraithCatchChance: {
    valid: [
      { type: "setWraithCatchChance", chance: 0 },
      { type: "setWraithCatchChance", chance: 7 },
      { type: "setWraithCatchChance", chance: 100 },
    ],
    invalid: [
      { type: "setWraithCatchChance", chance: -1 },
      { type: "setWraithCatchChance", chance: 101 },
      { type: "setWraithCatchChance", chance: 7.5 },
      { type: "setWraithCatchChance", chance: "7" },
      { type: "setWraithCatchChance" },
    ],
  },
  setWraithStyle: {
    valid: [
      { type: "setWraithStyle", style: "screen" },
      { type: "setWraithStyle", style: "voice" },
    ],
    invalid: [
      { type: "setWraithStyle", style: "video" },
      { type: "setWraithStyle" },
    ],
  },
  pullInWraith: {
    valid: [{ type: "pullInWraith", conversation: "c4", wraith: "p1" }],
    invalid: [
      { type: "pullInWraith", conversation: "c4" },
      { type: "pullInWraith", conversation: "__proto__ x", wraith: "p1" },
      { type: "pullInWraith", conversation: "c4", wraith: 1 },
    ],
  },
  // cameras
  setCamerasOff: {
    valid: [{ type: "setCamerasOff", off: true }],
    invalid: [{ type: "setCamerasOff", off: 1 }, { type: "setCamerasOff" }],
  },
  setCameraBlocked: {
    valid: [{ type: "setCameraBlocked", member: "p1", blocked: true }],
    invalid: [
      { type: "setCameraBlocked", member: "__proto__ x", blocked: true },
      { type: "setCameraBlocked", member: "p1" },
    ],
  },
  // character rules (#349)
  setCharacterRule: {
    valid: [
      { type: "setCharacterRule", rule: "matron", on: true },
      { type: "setCharacterRule", rule: "matron", on: false },
      { type: "setCharacterRule", rule: "voudon", on: true },
    ],
    invalid: [
      { type: "setCharacterRule", rule: "nosuchrule", on: true },
      { type: "setCharacterRule", rule: "__proto__", on: true },
      { type: "setCharacterRule", rule: "matron", on: "false" },
      { type: "setCharacterRule", rule: "matron" },
    ],
  },
  // voting
  nominate: {
    valid: [{ type: "nominate", nominator: "s1", nominee: "s2" }],
    invalid: [{ type: "nominate", nominator: "s1" }],
  },
  vote: {
    valid: [
      { type: "vote", seat: "s1", value: 0 },
      { type: "vote", seat: "s1", value: 1 },
      { type: "vote", seat: "s1", value: 2 },
    ],
    invalid: [
      { type: "vote", seat: "s1", value: "x" },
      { type: "vote", seat: "s1", value: 3 },
      { type: "vote", seat: "s1", value: -1 },
      { type: "vote", seat: "s1", value: 1.5 },
      { type: "vote", seat: "s1", value: true },
      { type: "vote", seat: "s1", value: null },
    ],
  },
  startVote: {
    valid: [{ type: "startVote", countdown: true }],
    invalid: [{ type: "startVote" }],
  },
  pauseVote: {
    valid: [{ type: "pauseVote" }],
    invalid: [{ type: "pauseVote", now: 1 }],
  },
  resumeVote: {
    valid: [{ type: "resumeVote" }],
    invalid: [{ type: "resumeVote", x: 1 }],
  },
  stopVote: {
    valid: [{ type: "stopVote" }],
    invalid: [{ type: "stopVote", x: 1 }],
  },
  setVotingSpeed: {
    valid: [
      { type: "setVotingSpeed", ms: 500 },
      { type: "setVotingSpeed", ms: 4000 },
    ],
    invalid: [
      { type: "setVotingSpeed", ms: 499 },
      { type: "setVotingSpeed", ms: 4001 },
    ],
  },
  tickVote: {
    valid: [{ type: "tickVote" }],
    invalid: [{ type: "tickVote", x: 1 }],
  },
  startPick: {
    valid: [
      { type: "startPick", kind: "boomdandy" },
      { type: "startPick", kind: "fiddler", contenders: ["s1", "s2"] },
      { type: "startPick", kind: "fiddler", contenders: [] },
    ],
    invalid: [
      { type: "startPick" },
      { type: "startPick", kind: "roshambo" },
      { type: "startPick", kind: "fiddler", contenders: ["s1", "s2", "s3"] },
      { type: "startPick", kind: "fiddler", contenders: ["__proto__"] },
      { type: "startPick", kind: "fiddler", contenders: "s1" },
      { type: "startPick", kind: "boomdandy", x: 1 },
    ],
  },
  pick: {
    valid: [
      { type: "pick", seat: "s1", target: "s2" },
      { type: "pick", seat: "s1", target: null },
    ],
    invalid: [
      { type: "pick", seat: "s1" },
      { type: "pick", seat: "s1", target: 2 },
      { type: "pick", seat: x(65), target: "s2" },
      { type: "pick", seat: "s1", target: "__proto__" },
    ],
  },
  tickPick: {
    valid: [{ type: "tickPick" }],
    invalid: [{ type: "tickPick", x: 1 }],
  },
  endPick: {
    valid: [{ type: "endPick" }],
    invalid: [{ type: "endPick", at: 1 }],
  },
  endNomination: {
    valid: [
      { type: "endNomination" },
      { type: "endNomination", at: 0, record: false },
      { type: "endNomination", at: 8.64e15, record: true },
    ],
    invalid: [
      { type: "endNomination", x: 1 },
      { type: "endNomination", at: -1 },
      { type: "endNomination", at: 8.64e15 + 1 },
      { type: "endNomination", at: 1.5 },
      { type: "endNomination", at: "2024-01-01" },
      { type: "endNomination", record: "yes" },
      { type: "endNomination", record: null },
    ],
  },
  // script
  setEdition: {
    valid: [{ type: "setEdition", editionId: "tb" }],
    invalid: [
      { type: "setEdition", editionId: 1 },
      { type: "setEdition", editionId: "" },
    ],
  },
  loadScript: {
    valid: [
      { type: "loadScript", roles: ["imp"], meta: {} },
      {
        type: "loadScript",
        roles: [{ id: "custom", name: "C", team: "townsfolk", ability: "x" }],
        meta: { name: "My script", firstNight: ["dusk"] },
      },
      { type: "loadScript", roles: Array(250).fill("imp"), meta: {} },
    ],
    invalid: [
      { type: "loadScript", roles: Array(251).fill("imp"), meta: {} },
      { type: "loadScript", roles: "imp", meta: {} },
      { type: "loadScript", roles: ["imp"], meta: null },
      { type: "loadScript", roles: ["imp"] },
      { type: "loadScript", roles: [x(101)], meta: {} },
      {
        type: "loadScript",
        roles: [{ id: "a", ability: x(MAX_SCRIPT_BYTES) }],
        meta: {},
      },
      {
        type: "loadScript",
        roles: [{ id: "a", n: [[[[[[[1]]]]]]] }],
        meta: {},
      },
      { type: "loadScript", roles: [{ id: "a", n: NaN }], meta: {} },
    ],
  },
  addNpc: {
    valid: [{ type: "addNpc", roleId: "djinn" }],
    invalid: [{ type: "addNpc", roleId: 7 }],
  },
  removeNpc: {
    valid: [{ type: "removeNpc", roleId: "djinn" }],
    invalid: [{ type: "removeNpc" }],
  },
  // endgame
  revealGrimoire: {
    valid: [{ type: "revealGrimoire" }],
    invalid: [{ type: "revealGrimoire", to: "p1" }],
  },
  revealSeat: {
    valid: [{ type: "revealSeat", seat: "s1" }],
    invalid: [
      { type: "revealSeat" },
      { type: "revealSeat", seat: 1 },
      { type: "revealSeat", seat: "" },
      { type: "revealSeat", seat: "__proto__ x" },
      { type: "revealSeat", seat: "s1", all: true },
    ],
  },
  endGame: {
    valid: [
      { type: "endGame", winner: "good" },
      { type: "endGame", winner: "evil" },
    ],
    invalid: [
      { type: "endGame" },
      { type: "endGame", winner: "neutral" },
      { type: "endGame", winner: 1 },
      { type: "endGame", winner: "good", x: 1 },
    ],
  },
  resetGame: {
    valid: [{ type: "resetGame" }],
    invalid: [{ type: "resetGame", x: 1 }],
  },
  // notebook
  saveNotebook: {
    valid: [
      {
        type: "saveNotebook",
        notebook: {
          roles: { s1: "imp" },
          reminders: { s1: [{ roleId: "imp", text: "Dead" }] },
          notes: x(10_000),
        },
      },
      {
        type: "saveNotebook",
        notebook: {
          roles: {},
          reminders: {},
          notes: "",
          alignments: Object.fromEntries(seats20.map((s) => [s, 2])),
          bluffs: ["imp", "chef", "drunk"],
        },
      },
      {
        type: "saveNotebook",
        notebook: {
          roles: {},
          reminders: {},
          notes: "",
          alignments: {},
          bluffs: [],
        },
      },
    ],
    invalid: [
      {
        type: "saveNotebook",
        notebook: { roles: {}, reminders: {}, notes: x(10_001) },
      },
      { type: "saveNotebook", notebook: { roles: {}, reminders: {} } },
      ...[
        { alignments: { s1: 3 } },
        { alignments: { s1: "evil" } },
        { alignments: { "s 1": 1 } },
        { alignments: JSON.parse('{"__proto__":1}') },
        {
          alignments: Object.fromEntries(
            [...seats20, "s20"].map((s) => [s, 1]),
          ),
        },
        { alignments: [] },
        { bluffs: ["imp", "chef", "drunk", "spy"] },
        { bluffs: [null] },
        { bluffs: ["<b>"] },
        { bluffs: "imp" },
      ].map((extra) => ({
        type: "saveNotebook",
        notebook: { roles: {}, reminders: {}, notes: "", ...extra },
      })),
      {
        // within each field's limit, but over the notebook's
        type: "saveNotebook",
        notebook: {
          roles: {},
          reminders: Object.fromEntries(
            seats20.map((s) => [
              s,
              Array(5).fill({ roleId: "x", text: x(2000) }),
            ]),
          ),
          notes: "",
        },
      },
    ],
  },
  // storytellers
  requestPromotion: {
    valid: [{ type: "requestPromotion", member: MEMBER }],
    invalid: [{ type: "requestPromotion", member: `${MEMBER}${x(30)}` }],
  },
  respondToPromotion: {
    valid: [{ type: "respondToPromotion", request: "r5", accept: true }],
    invalid: [{ type: "respondToPromotion", request: "r5", accept: "yes" }],
  },
  removeStoryteller: {
    valid: [{ type: "removeStoryteller", member: "st" }],
    invalid: [{ type: "removeStoryteller", member: 1 }],
  },
  stepDown: {
    valid: [{ type: "stepDown" }],
    invalid: [{ type: "stepDown", member: "st" }],
  },
  // conversations
  startConversation: {
    valid: [
      { type: "startConversation", with: ["p1"] },
      { type: "startConversation", with: [] }, // well-formed; the handler refuses it
      { type: "startConversation", with: Array(20).fill(MEMBER) },
      // the Wraith's rolls (#395): the server stamps its own
      { type: "startConversation", with: ["p1"], seed: 4294967295 },
    ],
    invalid: [
      { type: "startConversation", with: ["p1"], seed: -1 },
      { type: "startConversation", with: ["p1"], seed: 2 ** 32 },
      { type: "startConversation", with: Array(21).fill("p1") },
      { type: "startConversation", with: "p1" },
      { type: "startConversation", with: [""] },
      { type: "startConversation", with: ["__proto__"] },
      { type: "startConversation", with: [x(65)] },
      { type: "startConversation" },
    ],
  },
  inviteToConversation: {
    valid: [
      { type: "inviteToConversation", conversation: "c6", with: ["p1"] },
      { type: "inviteToConversation", conversation: "c6", with: [] }, // the handler refuses it
      {
        type: "inviteToConversation",
        conversation: "c6",
        with: Array(20).fill(MEMBER),
      },
    ],
    invalid: [
      {
        type: "inviteToConversation",
        conversation: "c6",
        with: Array(21).fill("p1"),
      },
      { type: "inviteToConversation", conversation: "c6", with: "p1" },
      { type: "inviteToConversation", conversation: "", with: ["p1"] },
      { type: "inviteToConversation", conversation: "__proto__", with: ["p1"] },
      { type: "inviteToConversation", conversation: "c6", with: [x(65)] },
      { type: "inviteToConversation", with: ["p1"] },
      { type: "inviteToConversation", conversation: "c6" },
    ],
  },
  respondToInvite: {
    valid: [{ type: "respondToInvite", invite: "i7", accept: false }],
    invalid: [
      { type: "respondToInvite", invite: "i7", accept: "yes" },
      { type: "respondToInvite", invite: 7, accept: true },
      { type: "respondToInvite", request: "i7", accept: true },
    ],
  },
  requestToJoin: {
    valid: [{ type: "requestToJoin", conversation: "c6" }],
    invalid: [
      { type: "requestToJoin", conversation: "" },
      { type: "requestToJoin", conversation: x(65) },
      { type: "requestToJoin" },
    ],
  },
  respondToJoinRequest: {
    valid: [{ type: "respondToJoinRequest", request: "j9", accept: true }],
    invalid: [
      { type: "respondToJoinRequest", request: "j9" },
      { type: "respondToJoinRequest", request: "j 9", accept: true },
    ],
  },
  enterConversation: {
    valid: [{ type: "enterConversation", conversation: "c6" }],
    invalid: [
      { type: "enterConversation", conversation: null },
      { type: "enterConversation", conversation: "__proto__" },
    ],
  },
  enterRoom: {
    valid: [
      { type: "enterRoom", room: "tower" },
      { type: "enterRoom", room: "potion-shop" },
    ],
    invalid: [
      { type: "enterRoom" },
      { type: "enterRoom", room: "c6" },
      { type: "enterRoom", room: "Tower" },
      { type: "enterRoom", room: "__proto__" },
    ],
  },
  leaveConversation: {
    valid: [{ type: "leaveConversation" }],
    invalid: [{ type: "leaveConversation", conversation: "c6" }],
  },
  recallToTownSquare: {
    valid: [{ type: "recallToTownSquare" }],
    invalid: [{ type: "recallToTownSquare", to: ["p1"] }],
  },
  openStorytellerClaims: {
    valid: [{ type: "openStorytellerClaims" }],
    invalid: [{ type: "openStorytellerClaims", open: true }],
  },
  closeStorytellerClaims: {
    valid: [{ type: "closeStorytellerClaims" }],
    invalid: [{ type: "closeStorytellerClaims", member: "st" }],
  },
  claimStoryteller: {
    valid: [{ type: "claimStoryteller" }],
    invalid: [{ type: "claimStoryteller", member: MEMBER }],
  },
  raiseStorytellerHand: {
    valid: [
      { type: "raiseStorytellerHand", raised: true },
      { type: "raiseStorytellerHand", raised: false },
    ],
    invalid: [
      { type: "raiseStorytellerHand" },
      { type: "raiseStorytellerHand", raised: "yes" },
      // only your own: there is no one else's to name
      { type: "raiseStorytellerHand", raised: true, member: MEMBER },
    ],
  },
  // chat
  sendMessage: {
    valid: [
      { type: "sendMessage", channel: "public", text: "hi" },
      { type: "sendMessage", channel: "public", text: x(500) },
      // trimmed before it's measured; code points, not UTF-16 units
      { type: "sendMessage", channel: "public", text: `  ${x(500)}\n ` },
      { type: "sendMessage", channel: "public", text: "😀".repeat(500) },
      { type: "sendMessage", channel: "neighbour", to: MEMBER, text: "<b>x" },
      { type: "sendMessage", channel: "storyteller", text: "a\nb" },
      { type: "sendMessage", channel: "spectators", text: "x" },
    ],
    invalid: [
      { type: "sendMessage", channel: "public", text: "" },
      { type: "sendMessage", channel: "public", text: " \n\t " },
      { type: "sendMessage", channel: "public", text: "\u0000\u0007" },
      { type: "sendMessage", channel: "public", text: x(501) },
      { type: "sendMessage", channel: "public", text: "😀".repeat(501) },
      { type: "sendMessage", channel: "public", text: x(2001) },
      { type: "sendMessage", channel: "public", text: 5 },
      { type: "sendMessage", channel: "public" },
      { type: "sendMessage", channel: "everyone", text: "x" },
      { type: "sendMessage", channel: "neighbour", to: "a b", text: "x" },
      { type: "sendMessage", channel: "neighbour", to: x(65), text: "x" },
      { type: "sendMessage", channel: "neighbour", to: null, text: "x" },
      { type: "sendMessage", channel: "public", text: "x", html: true },
    ],
  },
  deleteMessage: {
    valid: [
      { type: "deleteMessage", thread: "public", n: 1 },
      { type: "deleteMessage", thread: "spectators", n: 1_000_000_000 },
      { type: "deleteMessage", thread: `st:${MEMBER}`, n: 3 },
      { type: "deleteMessage", thread: `dm:${MEMBER}:${x(64)}`, n: 3 },
    ],
    invalid: [
      { type: "deleteMessage", thread: "public", n: 0 },
      { type: "deleteMessage", thread: "public", n: 1.5 },
      { type: "deleteMessage", thread: "public", n: 1_000_000_001 },
      { type: "deleteMessage", thread: "__proto__", n: 1 },
      { type: "deleteMessage", thread: "constructor", n: 1 },
      { type: "deleteMessage", thread: "st:", n: 1 },
      { type: "deleteMessage", thread: `st:${x(65)}`, n: 1 },
      { type: "deleteMessage", thread: "dm:a", n: 1 },
      { type: "deleteMessage", thread: "dm:a:b:c", n: 1 },
      { type: "deleteMessage", thread: "public", n: 1, text: "x" },
    ],
  },
  // game
  importGame: {
    valid: [
      importing({}),
      importing({
        script: {
          roles: [{ id: "custom", name: "C", team: "townsfolk", ability: "x" }],
          meta: { name: "My script" },
        },
        npcs: ["angel", "djinn"],
        seats: seatsN(20),
        grimoire: {
          roles: { s1: { roleId: "imp", alignment: 2 } },
          reminders: { s20: Array(50).fill({ roleId: "imp", text: "x" }) },
          bluffs: ["chef", null, "drunk"],
          nightProgress: { s1: { imp: true, poisoner: false } },
        },
      }),
      importing({ seats: [{ ...importSeat("s999999999"), label: x(40) }] }),
    ],
    invalid: [
      // the script, exactly as loadScript checks it
      ...[
        { editionId: "" },
        { editionId: "tb", roles: [] },
        { roles: Array(251).fill("imp"), meta: {} },
        { roles: ["imp"], meta: null },
        { roles: ["imp"] },
        { roles: [x(101)], meta: {} },
        { roles: [{ id: "a", ability: x(MAX_SCRIPT_BYTES) }], meta: {} },
        { roles: [{ id: "a", n: [[[[[[[1]]]]]]] }], meta: {} },
        { roles: [{ id: "a", n: NaN }], meta: {} },
        { roles: [JSON.parse('{"id":"a","__proto__":{"x":1}}')], meta: {} },
        "tb",
        null,
      ].map((script) => importing({ script })),
      // Fabled and Loric
      importing({ npcs: "angel" }),
      importing({ npcs: [null] }),
      importing({ npcs: Array(253).fill("angel") }),
      // seats
      importing({ seats: seatsN(21) }),
      importing({ seats: {} }),
      ...[
        { id: "s0" },
        { id: "s01" },
        { id: "s1000000000" },
        { id: "seat1" },
        { id: "__proto__" },
        { label: x(41) },
        { pronouns: 1 },
        { occupant: "" },
        { occupant: "a b" },
        { isDead: "no" },
        { ghostVoteUsed: null },
        { hasTwoVotes: 1 },
        { handRaised: undefined },
        { travellerRole: "bureaucrat" },
        { extra: true },
      ].map((change) =>
        importing({ seats: [{ ...importSeat("s1"), ...change }] }),
      ),
      // the grimoire
      ...[
        { roles: { s1: { roleId: "imp", alignment: 3 } } },
        { roles: { s1: { roleId: "imp" } } },
        { roles: { s1: "imp" } },
        { roles: { s0: { roleId: "imp", alignment: 0 } } },
        { roles: JSON.parse('{"__proto__":{"roleId":"imp","alignment":0}}') },
        { reminders: { s1: Array(51).fill({ roleId: "imp", text: "x" }) } },
        { reminders: { s1: [{ roleId: "imp", text: x(2001) }] } },
        { bluffs: [null, null] },
        { bluffs: [null, null, null, null] },
        { bluffs: ["", null, null] },
        { nightProgress: { s1: { imp: "yes" } } },
        {
          nightProgress: {
            s1: Object.fromEntries(seatsN(51).map((s) => [s.id, true])),
          },
        },
        { voteHistory: [] },
        { revealed: true },
      ].map((change) =>
        importing({ grimoire: { ...emptyGrimoire, ...change } }),
      ),
      importing({
        grimoire: { roles: {}, reminders: {}, bluffs: [null, null, null] },
      }),
      // the whole game is bounded
      importing({
        seats: seatsN(20),
        grimoire: {
          ...emptyGrimoire,
          reminders: Object.fromEntries(
            seatsN(20).map((s) => [
              s.id,
              Array(30).fill({ roleId: "x", text: x(2000) }),
            ]),
          ),
        },
      }),
      importing({ members: {} }),
    ],
  },
};

describe("command validators", () => {
  it("covers every command", () => {
    expect(Object.keys(cases).sort()).toEqual(Object.keys(registry).sort());
    for (const { valid, invalid } of Object.values(cases)) {
      expect(valid.length).toBeGreaterThan(0);
      expect(invalid.length).toBeGreaterThan(0);
    }
  });

  for (const [type, { valid, invalid }] of Object.entries(cases)) {
    it(`${type}: accepts valid payloads unchanged`, () => {
      for (const command of valid) {
        expect(validateCommand(command)).toEqual({ ok: true, value: command });
      }
    });

    it(`${type}: refuses invalid payloads`, () => {
      for (const command of invalid) {
        const result = validateCommand(command);
        expect(result.ok, JSON.stringify(command).slice(0, 200)).toBe(false);
        expect(!result.ok && result.error).toMatch(
          new RegExp(`^invalid ${type}: `),
        );
      }
    });
  }

  it("refuses commands that aren't objects or have an unknown type", () => {
    for (const input of [
      null,
      undefined,
      1,
      "vote",
      [],
      {},
      { type: 1 },
      { type: "nope" },
    ]) {
      const result = validateCommand(input);
      expect(result.ok).toBe(false);
      expect(!result.ok && result.error).toMatch(/^unknown command /);
    }
  });

  it("keeps error messages short whatever the input", () => {
    const result = validateCommand({ type: x(10_000) });
    expect(!result.ok && result.error.length).toBeLessThan(100);
    const field = validateCommand({ type: "clearRoles", [x(10_000)]: 1 });
    expect(!field.ok && field.error.length).toBeLessThan(100);
  });

  it("validates before checking permissions", () => {
    // a spectator can't vote, but a malformed vote is reported as such
    expect(
      apply(seatedGame(), as("spec"), {
        type: "vote",
        seat: "s1",
        value: "x",
      } as never),
    ).toEqual({
      ok: false,
      error: "invalid vote: value: must be one of 0, 1, 2",
    });
  });
});

describe("official reference data passes validation", () => {
  it("every edition, by id and as a custom script of its characters", () => {
    for (const edition of editions) {
      expect(
        validateCommand({ type: "setEdition", editionId: edition.id }).ok,
      ).toBe(true);
      const { id, name, author } = edition;
      const command = {
        type: "loadScript",
        roles: [...(edition.roles ?? [])],
        meta: { id, name, author },
      };
      expect(validateCommand(command).ok, id).toBe(true);
    }
  });

  it("the raw upstream character file, as one script", () => {
    const command = { type: "loadScript", roles: rolesJSON, meta: {} };
    expect(validateCommand(command).ok).toBe(true);
  });

  it("every official character, by id and as a full script entry", () => {
    const ids = officialRoles.map((r) => r.id);
    expect(ids.length).toBeLessThanOrEqual(250);
    const byId = { type: "loadScript", roles: ids, meta: { name: "All" } };
    expect(validateCommand(byId).ok).toBe(true);
    const full = {
      type: "loadScript",
      roles: structuredClone(officialRoles),
      meta: {},
    };
    expect(validateCommand(full).ok).toBe(true);
    const result = apply(seatedGame(), as("st"), full as never);
    expect(result.ok).toBe(true);
    for (const role of officialRoles) {
      const { id: roleId } = role;
      for (const text of [...role.reminders, ...(role.remindersGlobal ?? [])]) {
        const command = {
          type: "addReminder",
          seat: "s1",
          reminder: { roleId, text },
        };
        expect(validateCommand(command).ok).toBe(true);
      }
      for (const command of [
        { type: "assignRole", seat: "s1", roleId },
        { type: "setBluff", index: 0, roleId },
        { type: "tellPlayer", member: "p1", roleId },
        { type: "setNightResponded", seat: "s1", roleId, responded: true },
        { type: "addNpc", roleId },
      ]) {
        expect(validateCommand(command).ok).toBe(true);
      }
    }
  });
});
